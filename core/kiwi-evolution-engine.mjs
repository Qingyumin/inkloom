import {
  extractWikiLinks,
  localDate,
  nonCodeLineRanges,
  parseFrontMatter,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { computeEmbedding, cosineSimilarity } from './ai-retrieval.mjs';
import { applyOrphanWeaveLink } from './knowledge-synthesis.mjs';
import { diagnoseVaultHealth } from './vault-doctor.mjs';
import {
  appendDialecticalTensionToWikiMarkdown,
  compileRawDocumentToWikiBundle,
  computeNoteContentFingerprint,
  defaultWikiRulesConfig,
  extractPreservedUserAnnotations,
  getNotePrivacyState,
  recomputeInvalidatedWikiPage,
  runKarpathyWikiCompiler,
} from './karpathy-wiki-chronicle.mjs';
import { formatSrMetadata, parseFsrsReviewLog, isCustomFsrsWeights } from './spaced-repetition.mjs';
import { scanKiwiSkillEvolutionCandidates } from './skill-qa-evolution.mjs';

const SYSTEM_WIKI_PATHS = new Set([
  'wiki/index.md',
  'wiki/log.md',
  'wiki/rules.md',
  'wiki/evolution-ledger.md',
  'wiki/flashcards-deck.md',
  'wiki/fsrs-review-log.md',
]);

function normalizePath(p = '') {
  return String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function sanitizeEntityFileStem(raw = '') {
  const cleaned = stripNumericPrefix(String(raw || '').trim())
    .replace(/[\\/:*?"<>|#^\[\]]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^-+|-+$/g, '')
    .trim();
  return cleaned || '未命名概念';
}

function cleanDisplayTitle(note) {
  const raw = String(note?.cleanTitle || note?.title || note?.stem || note?.name || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return stripNumericPrefix(raw) || raw || '未命名笔记';
}

export function computeLineDiffSummary(beforeText = '', afterText = '') {
  const beforeLines = String(beforeText || '').replaceAll('\r\n', '\n').split('\n');
  const afterLines = String(afterText || '').replaceAll('\r\n', '\n').split('\n');
  const beforeCounts = new Map();
  for (const line of beforeLines) {
    beforeCounts.set(line, (beforeCounts.get(line) || 0) + 1);
  }
  let unchanged = 0;
  const addedSamples = [];
  for (const line of afterLines) {
    const c = beforeCounts.get(line) || 0;
    if (c > 0) {
      beforeCounts.set(line, c - 1);
      unchanged += 1;
    } else if (line.trim() && addedSamples.length < 4) {
      addedSamples.push(`+ ${line.trim().slice(0, 96)}`);
    }
  }
  const removedSamples = [];
  for (const [line, rem] of beforeCounts.entries()) {
    if (rem > 0 && line.trim() && removedSamples.length < 3) {
      removedSamples.push(`- ${line.trim().slice(0, 96)}`);
    }
  }
  const addedLines = Math.max(0, afterLines.length - unchanged);
  const removedLines = Math.max(0, beforeLines.length - unchanged);
  return {
    changed: addedLines > 0 || removedLines > 0,
    addedLines,
    removedLines,
    unchangedLines: unchanged,
    previewLines: [...removedSamples, ...addedSamples],
  };
}

export function synthesizeKiwiConceptStubMarkdown(conceptName, callerContexts = [], {
  existingSource = '',
  llmSummary = '',
  modelLabel = '',
  today = localDate(),
} = {}) {
  const title = sanitizeEntityFileStem(conceptName);
  const preserved = extractPreservedUserAnnotations(existingSource);
  const callers = Array.isArray(callerContexts) ? callerContexts : [];
  const uniqueCallers = [];
  const seenCallerIds = new Set();
  for (const c of callers) {
    const callerTitle = stripNumericPrefix(String(c.cleanTitle || c.title || c.noteTitle || '').trim()) || '关联笔记';
    const key = c.noteId || c.id || callerTitle;
    if (!key || seenCallerIds.has(key)) continue;
    seenCallerIds.add(key);
    uniqueCallers.push({ ...c, cleanTitle: callerTitle });
  }

  const fingerprints = uniqueCallers
    .map(c => `${normalizePath(c.relativePath || c.noteTitle)}@${c.fingerprint || '00000000'}`)
    .slice(0, 12);

  const sanitizedLlm = sanitizeLocalLlmKiwiSummary(llmSummary);
  const modeTag = sanitizedLlm ? `local-llm-grounded (${modelLabel || 'local-gguf'})` : 'deterministic-grounded';

  const summaryParagraph = sanitizedLlm
    ? sanitizedLlm
    : uniqueCallers.length > 0
      ? `「${title}」在当前知识库中共被 ${uniqueCallers.length} 篇笔记显式双链引用（涵盖 ${uniqueCallers.map(c => `[[${c.cleanTitle}]]`).join('、')}）。以下定义与上下文脉络由 KIWI 自进化引擎严格依据库内真实引用原句聚合生成，零外部虚构补充。`
      : `「${title}」为知识库双链网络中的待闭合概念节点。`;

  const evidenceLines = uniqueCallers.map(c => {
    const snippet = String(c.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    const loc = c.line ? `第 ${c.line} 行` : '正文引用';
    return `- 来自 [[${c.cleanTitle}]]（\`${normalizePath(c.relativePath || c.cleanTitle)}\` · ${loc}）：\n  > ${snippet || `提及概念 [[${title}]]`}`;
  });

  const relatedLinks = uniqueCallers.map(c => `- [[${c.cleanTitle}]]（上游引用源）`);

  const lines = [
    '---',
    `title: "${title.replaceAll('"', '\\"')}"`,
    'category: wiki-entity',
    'kiwi_generated: true',
    `kiwi_mode: "${modeTag.replaceAll('"', '\\"')}"`,
    `updated: ${today}`,
    'tags: [wiki, entity, kiwi-auto]',
    `source_fingerprints: [${fingerprints.map(f => `"${f.replaceAll('"', '')}"`).join(', ')}]`,
    '---',
    '',
    `# ${title}`,
    '',
    `> [!NOTE] KIWI 自写概念百科桩 · ${modeTag}`,
    `> 本页由 KIWI 自进化引擎根据库内 ${uniqueCallers.length} 处真实 \`[[${title}]]\` 断链上下文自动补全闭合。人工新增的 \`##\` 章节将在后续增量重算中 100% 无损保留。`,
    '',
    '## 概念脉络综述',
    '',
    summaryParagraph,
    '',
    '## 全库引用证据溯源',
    '',
    ...(evidenceLines.length ? evidenceLines : ['- 暂无显式上下文摘录。']),
    '',
    '## 关联脉络',
    '',
    ...(relatedLinks.length ? relatedLinks : ['- [[index|返回 Wiki 总目录]]']),
  ];

  if (preserved) {
    lines.push('', preserved.trim());
  }

  return lines.join('\n').trim() + '\n';
}

export function buildLocalLlmKiwiConceptPrompt(conceptName, callerContexts = []) {
  const title = sanitizeEntityFileStem(conceptName);
  const evidenceText = (callerContexts || [])
    .slice(0, 5)
    .map((c, idx) => {
      const cTitle = stripNumericPrefix(String(c.cleanTitle || c.title || c.noteTitle || '').trim()) || '关联笔记';
      return `[证据${idx + 1} · 《${cTitle}》第 ${c.line || 1} 行]: ${String(c.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`;
    })
    .join('\n');
  return {
    systemPrompt: '你是 Inkloom 本地知识库 KIWI 百科编纂助手。请严格且仅根据用户提供的笔记原文证据，用简洁准确的中文写出 2~3 句话的概念脉络综述（不超过 140 字）。严禁编造证据之外的事实，不要输出 Markdown 标题或代码块。',
    userPrompt: `待补全双链概念：「${title}」\n库内引用原文证据：\n${evidenceText}\n\n请基于上述证据写出「${title}」在知识库中的核心定位与关联综述：`,
  };
}

export function sanitizeLocalLlmKiwiSummary(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '\n')
    .replace(/```[a-z0-9_-]*\s*([\s\S]*?)```/gi, '\n$1\n')
    .replace(/^#+\s+.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 12) return '';
  return cleaned.slice(0, 320);
}

export function buildLocalLlmKiwiFlashcardPrompt(candidate = {}) {
  const term = String(candidate.term || '核心概念').trim();
  const sourceTitle = String(candidate.sourceTitle || '源笔记').trim();
  const rawEvidence = String(candidate.rawAnswer || candidate.evidence || '').trim();
  return {
    systemPrompt: '你是 Inkloom 本地知识库 KIWI 记忆闪卡提炼助手。请严格且仅依据给定的笔记原文证据，将概念答案凝练为一句清晰、易回忆的中文核心释义（20~90字）。严禁编造证据以外的事实，不要包含“答：”前缀、标题或代码块。',
    userPrompt: `概念：「${term}」（出自《${sourceTitle}》）\n原文证据：${rawEvidence}\n\n请写出凝练准确的闪卡背面释义：`,
  };
}

export function sanitizeLocalLlmKiwiFlashcardAnswer(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '\n')
    .replace(/```[a-z0-9_-]*\s*([\s\S]*?)```/gi, '\n$1\n')
    .replace(/^#+\s+.*$/gm, '')
    .trim()
    .replace(/^(?:A|答)\s*[:：]\s*/i, '')
    .replace(/\s*@sr\([^)]*\)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 10) return '';
  return cleaned.slice(0, 180);
}

export function buildLocalLlmKiwiBridgePrompt(bridge = {}) {
  const pivot = String(bridge.pivotTerm || '核心机制').trim();
  const titleA = String(bridge.noteACleanTitle || bridge.noteATitle || '笔记A').trim();
  const titleB = String(bridge.noteBCleanTitle || bridge.noteBTitle || '笔记B').trim();
  const excerptA = String(bridge.excerptA || '').trim();
  const excerptB = String(bridge.excerptB || '').trim();
  return {
    systemPrompt: '你是 Inkloom 本地知识库 KIWI 图谱推理桥助手。请严格且仅依据给定的两段跨孤岛笔记原文摘录，用两句简洁严谨的中文说明二者围绕共享枢纽概念构成的隐含因果或机制互补关系（40~140字）。严禁编造摘录以外的事实或百分比置信度，不要输出标题或代码块。',
    userPrompt: `共享枢纽概念：「${pivot}」\n孤岛 A《${titleA}》（第 ${bridge.lineA || 1} 行）：${excerptA}\n孤岛 B《${titleB}》（第 ${bridge.lineB || 1} 行）：${excerptB}\n\n请归纳这两处跨孤岛证据之间的隐含因果或机制传导链：`,
  };
}

export function sanitizeLocalLlmKiwiBridgeSummary(rawText = '') {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '\n')
    .replace(/```[a-z0-9_-]*\s*([\s\S]*?)```/gi, '\n$1\n')
    .replace(/^#+\s+.*$/gm, '')
    .replace(/\b\d{1,3}(?:\.\d+)?%\s*(?:置信度|准确率|概率|把握)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 16) return '';
  return cleaned.slice(0, 240);
}

function normalizeFlashcardConceptKey(raw = '') {
  return stripNumericPrefix(String(raw || ''))
    .replace(/[「」『』《》"'"`*?？!！:：()（）\[\]]+/g, '')
    .replace(/^(?:什么是|在双链百科中|文献百科|枢纽笔记)/, '')
    .replace(/(?:的核心定义与出处是什么|提炼的核心论点是什么|的核心要点与关联脉络是什么|的核心要点是什么)$/, '')
    .replace(/\s+/g, '')
    .toLocaleLowerCase();
}

function collectExistingVaultFlashcardKeys(notes = []) {
  const seenQuestions = new Set();
  const seenConcepts = new Set();
  for (const note of notes || []) {
    if (!note || note.exists === false || note.ghost || typeof note.source !== 'string') continue;
    const lines = note.source.replaceAll('\r\n', '\n').split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const qMatch = /^(?:Q|问)\s*[:：]\s*(.+)$/i.exec(line);
      if (qMatch) {
        const qText = qMatch[1].trim();
        seenQuestions.add(qText.toLocaleLowerCase());
        const key = normalizeFlashcardConceptKey(qText);
        if (key) seenConcepts.add(key);
        continue;
      }
      const sepMatch = /^([^:`#>\[\]]{2,80}?)\s*::\s*(.+)$/.exec(line);
      if (sepMatch && !/https?:$/i.test(sepMatch[1])) {
        const key = normalizeFlashcardConceptKey(sepMatch[1]);
        if (key) seenConcepts.add(key);
      }
    }
  }
  return { seenQuestions, seenConcepts };
}

function extractFirstGroundedProse(markdownBody = '') {
  const lines = String(markdownBody || '').replaceAll('\r\n', '\n').split('\n');
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(?:#|>|```|---|\||!\[|- \[[ xX]\]|@sr\(|Q:|A:|问：|答：)/i.test(trimmed)) continue;
    const cleaned = trimmed
      .replace(/^[-*+]\s+/, '')
      .replace(/\s*@sr\([^)]*\)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 14) {
      return cleaned.slice(0, 160);
    }
  }
  return '';
}

export function discoverKiwiFlashcardDistillations(publicNotes = [], allNotes = [], {
  today = localDate(),
  maxNewCards = 12,
} = {}) {
  const { seenQuestions, seenConcepts } = collectExistingVaultFlashcardKeys(allNotes.length ? allNotes : publicNotes);
  const candidates = [];

  const tryPushCandidate = ({ term, question, rawAnswer, provenanceLinks = [], sourceNote }) => {
    if (candidates.length >= maxNewCards) return false;
    const cleanQ = String(question || '').trim();
    const cleanA = String(rawAnswer || '').replace(/\s*@sr\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
    const conceptKey = normalizeFlashcardConceptKey(term || cleanQ);
    if (!cleanQ || !cleanA || cleanA.length < 10 || !conceptKey) return false;
    if (seenQuestions.has(cleanQ.toLocaleLowerCase()) || seenConcepts.has(conceptKey)) return false;

    seenQuestions.add(cleanQ.toLocaleLowerCase());
    seenConcepts.add(conceptKey);

    const uniqueProv = [...new Set(
      provenanceLinks
        .map(p => stripNumericPrefix(String(p || '').trim()))
        .filter(Boolean),
    )].slice(0, 3);
    const provSuffix = uniqueProv.length
      ? `（溯源：${uniqueProv.map(t => `[[${t}]]`).join(' · ')}）`
      : '';
    const initialTag = formatSrMetadata({
      due: today,
      interval: 1,
      ease: 2.5,
      reps: 0,
      stability: 3.17,
      difficulty: 5.28,
      lapses: 0,
      algorithm: 'fsrs',
    });

    candidates.push({
      term: String(term || '').trim(),
      question: cleanQ,
      rawAnswer: cleanA,
      provenanceLinks: uniqueProv,
      provenanceSuffix: provSuffix,
      sourceNoteId: sourceNote?.id || '',
      sourceTitle: cleanDisplayTitle(sourceNote),
      sourcePath: normalizePath(sourceNote?.relativePath || sourceNote?.name || ''),
      initialTag,
      markdownBlock: `Q: ${cleanQ}\nA: ${cleanA}${provSuffix ? ` ${provSuffix}` : ''} ${initialTag}`,
    });
    return true;
  };

  // Pass 1: KIWI entity pages (wiki/entities/*.md) & literature summaries (wiki/sources/*.md)
  for (const note of publicNotes || []) {
    if (candidates.length >= maxNewCards) break;
    const rel = normalizePath(note?.relativePath || '').toLocaleLowerCase();
    if (!rel.startsWith('wiki/entities/') && !rel.startsWith('wiki/sources/')) continue;
    const src = String(note.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const body = src.slice(bom + fm.bodyFrom);
    const title = cleanDisplayTitle(note);
    const bodyLinks = extractWikiLinks(src, bom + fm.bodyFrom)
      .filter(l => !l.embed)
      .map(l => stripNumericPrefix(String(l.target || '').split('#')[0].split('^')[0].trim()))
      .filter(t => t && t.toLocaleLowerCase() !== 'index' && t !== title);

    const prose = extractFirstGroundedProse(body);
    if (!prose) continue;

    if (rel.startsWith('wiki/entities/')) {
      tryPushCandidate({
        term: title,
        question: `在双链百科中，「${title}」的核心定义与脉络是什么？`,
        rawAnswer: prose,
        provenanceLinks: [title, ...bodyLinks.slice(0, 2)],
        sourceNote: note,
      });
    } else {
      const cleanLitTitle = title.replace(/^文献解析\s*[·:：-]\s*/, '').trim() || title;
      tryPushCandidate({
        term: cleanLitTitle,
        question: `文献百科《${cleanLitTitle}》提炼的核心论点是什么？`,
        rawAnswer: prose,
        provenanceLinks: [title, ...bodyLinks.slice(0, 1)],
        sourceNote: note,
      });
    }
  }

  const prioritizeUserNotes = list => [...(list || [])].sort((a, b) => {
    const relA = normalizePath(a?.relativePath || '').toLocaleLowerCase();
    const relB = normalizePath(b?.relativePath || '').toLocaleLowerCase();
    const baseA = (relA.split('/').pop() || '');
    const baseB = (relB.split('/').pop() || '');
    const isTutorialA = relA.startsWith('inkloom使用方法/') || /^\d{2}-/.test(baseA);
    const isTutorialB = relB.startsWith('inkloom使用方法/') || /^\d{2}-/.test(baseB);
    if (isTutorialA !== isTutorialB) return isTutorialA ? 1 : -1;
    return 0;
  });
  const orderedPublicNotes = prioritizeUserNotes(publicNotes);

  // Pass 2: Bold concept definitions (**Term**：Definition) across public non-system notes
  for (const note of orderedPublicNotes) {
    if (candidates.length >= maxNewCards) break;
    const rel = normalizePath(note?.relativePath || '').toLocaleLowerCase();
    if (SYSTEM_WIKI_PATHS.has(rel) || rel.startsWith('chronicles/')) continue;
    if (note.metadata?.category === 'whiteboard' || note.metadata?.category === 'skill') continue;

    const src = String(note.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const body = src.slice(bom + fm.bodyFrom).replace(/\n##\s+记忆闪卡[\s\S]*$/, '');
    const noteTitle = cleanDisplayTitle(note);

    let perNoteCount = 0;
    for (const match of body.matchAll(/\*\*([^*\n]{2,32})\*\*\s*[：:]\s*([^\n]{10,220})/g)) {
      const term = match[1].trim();
      if (/^(?:驱动引擎|执行前健康度|隐私隔离|核心指标|同步日期|状态|标签|更新时间)$/.test(term)) continue;
      const def = match[2].replace(/\s*@sr\([^)]*\)\s*$/, '').trim();
      if (tryPushCandidate({
        term,
        question: `什么是「${term}」？`,
        rawAnswer: def,
        provenanceLinks: [noteTitle],
        sourceNote: note,
      })) {
        perNoteCount += 1;
        if (perNoteCount >= 2 || candidates.length >= maxNewCards) break;
      }
    }
  }

  // Pass 3: High-connectivity public hub notes (>= 2 outgoing WikiLinks) without flashcards yet
  for (const note of orderedPublicNotes) {
    if (candidates.length >= maxNewCards) break;
    const rel = normalizePath(note?.relativePath || '').toLocaleLowerCase();
    if (SYSTEM_WIKI_PATHS.has(rel) || rel.startsWith('wiki/') || rel.startsWith('chronicles/')) continue;
    if (note.metadata?.category === 'whiteboard' || note.metadata?.category === 'skill') continue;

    const src = String(note.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const bodyFrom = bom + fm.bodyFrom;
    const outLinks = extractWikiLinks(src, bodyFrom)
      .filter(l => !l.embed)
      .map(l => stripNumericPrefix(String(l.target || '').split('#')[0].split('^')[0].trim()))
      .filter(Boolean);
    const uniqueLinks = [...new Set(outLinks)];
    if (uniqueLinks.length < 2) continue;

    const noteTitle = cleanDisplayTitle(note);
    const prose = extractFirstGroundedProse(src.slice(bodyFrom));
    if (!prose) continue;

    tryPushCandidate({
      term: noteTitle,
      question: `枢纽笔记《${noteTitle}》的核心观点与双链脉络是什么？`,
      rawAnswer: prose,
      provenanceLinks: [noteTitle, ...uniqueLinks.slice(0, 2)],
      sourceNote: note,
    });
  }

  return candidates;
}

export function synthesizeKiwiFlashcardsDeckMarkdown(existingSource = '', newCards = [], {
  today = localDate(),
  modeTag = 'deterministic-grounded',
} = {}) {
  const preserved = extractPreservedUserAnnotations(existingSource);
  const existingQABlocks = [];
  if (existingSource) {
    const cleanExisting = String(existingSource).replaceAll('\r\n', '\n');
    const lines = cleanExisting.split('\n');
    for (let i = 0; i < lines.length - 1; i++) {
      const qLine = lines[i].trim();
      const aLine = lines[i + 1].trim();
      if (/^(?:Q|问)\s*[:：]\s*.+/i.test(qLine) && /^(?:A|答)\s*[:：]\s*.+/i.test(aLine)) {
        existingQABlocks.push(`${qLine}\n${aLine}`);
        i += 1;
      }
    }
  }

  const appendedBlocks = (newCards || []).map(card => {
    if (card.refinedAnswer) {
      return `Q: ${card.question}\nA: ${card.refinedAnswer}${card.provenanceSuffix ? ` ${card.provenanceSuffix}` : ''} ${card.initialTag}`;
    }
    return card.markdownBlock;
  });

  const allBlocks = [...existingQABlocks, ...appendedBlocks];
  const lines = [
    '---',
    'title: "KIWI 知识内化闪卡牌组"',
    'category: wiki-flashcards',
    'kiwi_generated: true',
    `kiwi_mode: "${String(modeTag || 'deterministic-grounded').replaceAll('"', '\\"')}"`,
    `updated: ${today}`,
    'tags: [wiki, flashcards, kiwi-auto, fsrs]',
    '---',
    '',
    '# KIWI 知识内化闪卡牌组 (wiki/flashcards-deck.md)',
    '',
    `> [!NOTE] KIWI 概念内化闭环 · FSRS-5 记忆衰减自适应排程`,
    `> 本牌组由 KIWI 自进化引擎从库内公开概念百科、文献摘要与双链枢纽自动提炼（共 ${allBlocks.length} 张有据问答卡，每张均附 \`[[出处双链]]\`）。已有闪卡的 \`@sr(...)\` 记忆稳定度与复习进度在增量更新时 100% 无损保留；所有标记为私密或加密的笔记均被严格隔离。`,
    '',
    '## 记忆闪卡',
    '',
    ...(allBlocks.length ? [allBlocks.join('\n\n')] : ['_当前暂无待新增概念闪卡。_']),
  ];

  if (preserved) {
    lines.push('', preserved.trim());
  }

  return lines.join('\n').trim() + '\n';
}

export function scanUnresolvedBrokenLinks(publicNotes = [], allNotes = []) {
  const knownTargets = new Set();
  for (const note of allNotes) {
    if (!note || note.exists === false || note.ghost) continue;
    const clean = stripNumericPrefix(note.cleanTitle || note.title || note.stem || '').toLocaleLowerCase();
    const raw = String(note.title || note.stem || '').toLocaleLowerCase();
    const relNoExt = normalizePath(note.relativePath || '').replace(/\.md$/i, '').toLocaleLowerCase();
    const baseNoExt = relNoExt.split('/').pop() || '';
    for (const k of [clean, raw, relNoExt, baseNoExt]) {
      if (k) knownTargets.add(k);
    }
    for (const alias of note.aliases || []) {
      const ak = String(alias || '').trim().toLocaleLowerCase();
      if (ak) knownTargets.add(ak);
    }
  }

  const conceptMap = new Map();
  for (const note of publicNotes) {
    if (note.metadata?.category === 'whiteboard' || note.metadata?.category === 'skill') continue;
    const relPath = normalizePath(note.relativePath || note.name || '');
    if (SYSTEM_WIKI_PATHS.has(relPath.toLocaleLowerCase())) continue;

    const src = String(note.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const bodyFrom = bom + fm.bodyFrom;
    const links = extractWikiLinks(src, bodyFrom);
    if (!links.length) continue;

    const lineRanges = nonCodeLineRanges(src, bodyFrom);
    const fingerprint = computeNoteContentFingerprint(src);
    const cleanTitle = cleanDisplayTitle(note);

    for (const link of links) {
      if (link.embed) continue;
      const rawTarget = String(link.target || '').split('#')[0].split('^')[0].trim();
      if (!rawTarget || rawTarget.length < 2 || rawTarget.length > 64) continue;
      if (/^(https?:|mailto:|#)/i.test(rawTarget)) continue;
      if (/\.(png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|pptx?|mp3|wav|mp4)$/i.test(rawTarget)) continue;

      const cleanKey = stripNumericPrefix(rawTarget).toLocaleLowerCase();
      const rawKey = rawTarget.toLocaleLowerCase();
      const leafKey = rawTarget.split('/').pop().toLocaleLowerCase();
      if (!cleanKey || knownTargets.has(cleanKey) || knownTargets.has(rawKey) || knownTargets.has(leafKey)) {
        continue;
      }

      const hitLine = lineRanges.find(r => link.from >= r.from && link.from <= r.to + 1);
      const lineNum = hitLine ? hitLine.number : 1;
      const snippet = hitLine ? hitLine.text.trim() : `参见 [[${rawTarget}]]`;
      const conceptStem = sanitizeEntityFileStem(rawTarget.split('/').pop() || rawTarget);
      const mapKey = conceptStem.toLocaleLowerCase();

      if (!conceptMap.has(mapKey)) {
        conceptMap.set(mapKey, {
          conceptKey: mapKey,
          conceptName: conceptStem,
          targetWikiPath: `wiki/entities/${conceptStem}.md`,
          callers: [],
        });
      }
      const bucket = conceptMap.get(mapKey);
      if (!bucket.callers.some(c => c.noteId === note.id && c.line === lineNum)) {
        bucket.callers.push({
          noteId: note.id,
          title: note.title || cleanTitle,
          noteTitle: note.title || cleanTitle,
          cleanTitle,
          relativePath: relPath,
          line: lineNum,
          snippet,
          fingerprint,
        });
      }
    }
  }

  return [...conceptMap.values()]
    .filter(item => item.callers.length >= 1)
    .map(item => ({
      ...item,
      callerCount: item.callers.length,
    }))
    .sort((a, b) => b.callerCount - a.callerCount || a.conceptName.localeCompare(b.conceptName, 'zh-CN'));
}

function extractInlineTags(note) {
  const tags = new Set((note?.tags || []).map(t => String(t).replace(/^#+/, '').toLocaleLowerCase()).filter(Boolean));
  const src = String(note?.source || '');
  for (const m of src.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{2,24})/gu)) {
    tags.add(m[1].toLocaleLowerCase());
  }
  return [...tags];
}

function extractContentBigrams(text = '') {
  const set = new Set();
  const clean = String(text || '').toLocaleLowerCase();
  for (const m of clean.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const word = m[0];
    for (let i = 0; i <= word.length - 2; i++) {
      set.add(word.slice(i, i + 2));
    }
  }
  for (const m of clean.matchAll(/[a-z0-9]{3,}/g)) {
    set.add(m[0]);
  }
  return set;
}

export function discoverGroundedOrphanWeaves(publicNotes = [], {
  versions = new Map(),
  minCosine = 0.24,
} = {}) {
  const candidates = publicNotes.filter(n => {
    if (!n || n.exists === false || n.ghost) return false;
    if (n.metadata?.category === 'whiteboard' || n.metadata?.category === 'skill') return false;
    const rel = normalizePath(n.relativePath || n.name || '').toLocaleLowerCase();
    return !SYSTEM_WIKI_PATHS.has(rel);
  });

  // Compute link degrees directly if raw notes do not have pre-hydrated inDegree/outDegree
  const computedIn = new Map();
  const computedOut = new Map();
  const titleToId = new Map();
  for (const n of candidates) {
    titleToId.set(cleanDisplayTitle(n).toLocaleLowerCase(), n.id);
  }
  for (const n of candidates) {
    const src = String(n.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const links = extractWikiLinks(src, bom + fm.bodyFrom).filter(l => !l.embed);
    computedOut.set(n.id, links.length);
    for (const l of links) {
      const targetKey = stripNumericPrefix(String(l.target || '').split('#')[0].split('^')[0].trim()).toLocaleLowerCase();
      const tid = titleToId.get(targetKey);
      if (tid && tid !== n.id) {
        computedIn.set(tid, (computedIn.get(tid) || 0) + 1);
      }
    }
  }

  const getDegree = n => {
    const inDeg = typeof n.inDegree === 'number' ? n.inDegree : (computedIn.get(n.id) || 0);
    const outDeg = typeof n.outDegree === 'number' ? n.outDegree : (computedOut.get(n.id) || 0);
    return { inDeg, outDeg, total: inDeg + outDeg };
  };

  const orphans = candidates.filter(n => {
    if (n.orphan === true) return true;
    if (n.orphan === false) return false;
    const d = getDegree(n);
    return d.total === 0;
  });
  const hubs = candidates.filter(n => !orphans.some(o => o.id === n.id));
  const targetPool = hubs.length ? hubs : candidates;

  const hubProfiles = targetPool.map(hub => {
    const cleanTitle = cleanDisplayTitle(hub);
    const tags = extractInlineTags(hub);
    const bodySlice = String(hub.source || hub.excerpt || '').slice(0, 1600);
    return {
      note: hub,
      cleanTitle,
      lowerTitle: cleanTitle.toLocaleLowerCase(),
      vector: computeEmbedding(`${cleanTitle} ${tags.join(' ')} ${(hub.aliases || []).join(' ')} ${bodySlice}`),
      bigrams: extractContentBigrams(`${cleanTitle} ${bodySlice}`),
      tagSet: new Set(tags),
      degree: getDegree(hub).total,
    };
  });

  const results = [];
  for (const orphan of orphans) {
    const orphanTitle = cleanDisplayTitle(orphan);
    const orphanBody = String(orphan.source || orphan.excerpt || '');
    const orphanLower = orphanBody.toLocaleLowerCase();
    const orphanTags = extractInlineTags(orphan);
    const orphanVec = computeEmbedding(`${orphanTitle} ${orphanTags.join(' ')} ${orphanBody.slice(0, 1600)}`);
    const orphanBigrams = extractContentBigrams(`${orphanTitle} ${orphanBody.slice(0, 1600)}`);
    let best = null;

    for (const profile of hubProfiles) {
      if (profile.note.id === orphan.id) continue;
      const cosine = Math.max(0, Math.round(cosineSimilarity(orphanVec, profile.vector) * 100) / 100);
      const sharedTags = orphanTags.filter(t => profile.tagSet.has(t));
      const directTitleMention = profile.lowerTitle.length >= 2 && orphanLower.includes(profile.lowerTitle);
      let sharedBigrams = 0;
      for (const bg of orphanBigrams) {
        if (profile.bigrams.has(bg)) {
          sharedBigrams += 1;
          if (sharedBigrams >= 3) break;
        }
      }

      // Strict anti-hallucination gate: hash collisions alone cannot trigger weaving without lexical overlap, shared tag, or direct title mention!
      const hasSemanticAndLexicalEvidence = cosine >= minCosine && sharedBigrams >= 1;
      if (!hasSemanticAndLexicalEvidence && sharedTags.length === 0 && !directTitleMention) {
        continue;
      }

      const score = Math.min(
        0.99,
        Math.round((cosine * 0.62 + Math.min(0.24, sharedTags.length * 0.12) + (directTitleMention ? 0.22 : 0) + Math.min(0.1, profile.degree * 0.02)) * 100) / 100,
      );
      if (!best || score > best.score) {
        const evidenceParts = [];
        if (directTitleMention) evidenceParts.push(`正文直接提及「${profile.cleanTitle}」`);
        if (sharedTags.length) evidenceParts.push(`共享标签 #${sharedTags.join(' #')}`);
        if (cosine > 0) evidenceParts.push(`语义余弦 ${cosine}`);
        best = {
          hubId: profile.note.id,
          hubTitle: profile.note.title || profile.cleanTitle,
          hubCleanTitle: profile.cleanTitle,
          hubPath: normalizePath(profile.note.relativePath || profile.note.name || ''),
          cosine,
          sharedTags,
          directTitleMention,
          score,
          reason: evidenceParts.join(' · '),
        };
      }
    }

    if (best) {
      const woven = applyOrphanWeaveLink(
        String(orphan.source || ''),
        best.hubCleanTitle,
        `KIWI 自检织网 · ${best.reason}`,
      );
      if (woven.changed) {
        results.push({
          orphanId: orphan.id,
          orphanTitle: orphan.title || orphanTitle,
          orphanCleanTitle: orphanTitle,
          orphanPath: normalizePath(orphan.relativePath || orphan.name || ''),
          version: versions.get(orphan.id) || orphan.version || '',
          previousSource: String(orphan.source || ''),
          nextSource: woven.source,
          diff: computeLineDiffSummary(orphan.source || '', woven.source),
          ...best,
        });
      }
    }
  }

  return results.sort((a, b) => b.score - a.score || a.orphanCleanTitle.localeCompare(b.orphanCleanTitle, 'zh-CN'));
}

const CAUSAL_CUE_RE = /(?:因此|因而|所以|导致|致使|驱动|促使|使得|决定|取决于|依赖|源于|归因|从而|进而|触发|制约|限制|抑制|增强|强化|提升|降低|加速|减缓|演化|转化|支撑|闭环|机制|因果|正反馈|负反馈|because|therefore|thus|hence|causes?|caused by|drives?|leads? to|results? in|depends? on|enables?|triggers?|constrains?)/i;

const GENERIC_BRIDGE_STOPWORDS = new Set([
  '未命名笔记', '灵感速记', '使用指南', '使用教程', '墨图核心', '双链笔记', '知识图谱', '方法论',
  '持续演进', '已就绪', '草稿', '核心机制', '核心要点', '关联脉络', '本节交互', '实操沙盒',
  '返回总目录', '章节导航', '概念脉络', '人工批注', '记忆闪卡', '演化总账',
  'notes', 'wiki', 'tags', 'draft', 'todo', 'status', 'title', 'category', 'inkloom', 'markdown',
]);

const CJK_PARTICLE_SPLIT_RE = /(?:因此|因而|所以|从而|进而|通过|由于|因为|如果|虽然|但是|然而|而且|并且|或者|以及|可以|能够|需要|进行|实现|使用|提供|支持|包含|具有|作为|成为|处于|对于|关于|围绕|基于|根据|按照|当|在|从|向|到|把|被|让|给|对|于|为|以|将|与|和|及|或|的|了|着|过|是|有|都|也|就|还|又|更|最|很|太|不|未|无|非|中|内|外|前|后|上|下|里|间|时|后|前|呈)+/g;

function isTutorialManualNote(note) {
  const rel = normalizePath(note?.relativePath || note?.name || '');
  if (/^Inkloom使用方法\//i.test(rel)) return true;
  if (/^00-Inkloom使用方法总目录\.md$/i.test(rel)) return true;
  if (String(note?.metadata?.category || '').trim() === '使用教程') return true;
  return false;
}

function normalizeAnchorCandidate(raw = '') {
  const cleaned = stripNumericPrefix(String(raw || ''))
    .replace(/^[#*\-\s>+`"'「」『』《》()（）\[\]【】]+|[#*\-\s>+`"'「」『』《》()（）\[\]【】：:，,。.!！?？;；]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const lower = cleaned.toLocaleLowerCase();
  if (GENERIC_BRIDGE_STOPWORDS.has(lower) || GENERIC_BRIDGE_STOPWORDS.has(cleaned)) return '';
  if (/^\d+(?:[.-]\d+)*$/.test(cleaned)) return '';
  const isCjk = /[\u4e00-\u9fff]/.test(cleaned);
  if (isCjk && (cleaned.length < 2 || cleaned.length > 14)) return '';
  if (!isCjk && (cleaned.length < 4 || cleaned.length > 28)) return '';
  return cleaned;
}

function extractExplicitDomainAnchors(note, bodyText = '') {
  const map = new Map(); // lowerKey -> displayForm
  const addTerm = raw => {
    const norm = normalizeAnchorCandidate(raw);
    if (!norm) return;
    const key = norm.toLocaleLowerCase();
    if (!map.has(key)) map.set(key, norm);
  };

  for (const alias of note?.aliases || []) addTerm(alias);
  for (const tag of extractInlineTags(note)) addTerm(tag);

  for (const m of bodyText.matchAll(/\*\*([^*\n]{2,18})\*\*/g)) addTerm(m[1]);
  for (const m of bodyText.matchAll(/[「『]([^」』\n]{2,16})[」』]/g)) addTerm(m[1]);
  for (const m of bodyText.matchAll(/^#{2,4}\s+(?:[一二三四五六七八九十\d]+[、.\s]+)?([^\n#]{2,16})$/gm)) addTerm(m[1]);
  for (const m of bodyText.matchAll(/\b([a-zA-Z][a-zA-Z0-9_-]{3,22})\b/g)) {
    const tok = m[1];
    if (!/^(?:http|https|true|false|null|this|that|with|from|into|have|will|your|note|wiki|line)$/i.test(tok)) {
      addTerm(tok);
    }
  }
  return map;
}

function extractCjkDomainChunks(bodyText = '') {
  const chunks = new Set();
  for (const run of String(bodyText || '').matchAll(/[\u4e00-\u9fff]{3,28}/g)) {
    const parts = run[0].split(CJK_PARTICLE_SPLIT_RE);
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length < 3) continue;
      if (trimmed.length <= 10) {
        const norm = normalizeAnchorCandidate(trimmed);
        if (norm) chunks.add(norm);
      }
      // Also add 3..6 char sub-compounds for compound phrase matching (e.g. "长期记忆稳定度" -> "记忆稳定度")
      const maxWindow = Math.min(6, trimmed.length);
      for (let len = maxWindow; len >= 3; len--) {
        for (let i = 0; i <= trimmed.length - len; i++) {
          const sub = trimmed.slice(i, i + len);
          if (!GENERIC_BRIDGE_STOPWORDS.has(sub)) {
            chunks.add(sub);
          }
        }
      }
    }
  }
  return chunks;
}

function selectSharedDomainAnchors(profA, profB) {
  const shared = new Map(); // lower -> displayForm
  for (const [k, display] of profA.explicitAnchors.entries()) {
    if (profB.explicitAnchors.has(k) || profB.lowerBody.includes(k)) {
      shared.set(k, display);
    }
  }
  for (const [k, display] of profB.explicitAnchors.entries()) {
    if (!shared.has(k) && profA.lowerBody.includes(k)) {
      shared.set(k, display);
    }
  }
  for (const chunk of profA.cjkChunks) {
    if (profB.cjkChunks.has(chunk)) {
      const k = chunk.toLocaleLowerCase();
      if (!shared.has(k)) shared.set(k, chunk);
    }
  }

  // Prefer longer, more specific non-redundant terms (drop substrings of longer matched anchors)
  const sorted = [...shared.values()].sort((a, b) => b.length - a.length || a.localeCompare(b, 'zh-CN'));
  const pruned = [];
  for (const term of sorted) {
    const lower = term.toLocaleLowerCase();
    if (pruned.some(longer => longer.toLocaleLowerCase().includes(lower) && longer.length > term.length)) {
      continue;
    }
    pruned.push(term);
    if (pruned.length >= 6) break;
  }
  return pruned;
}

function pickBestCausalEvidenceLine(lineRanges = [], sharedAnchors = []) {
  let best = null;
  for (const row of lineRanges) {
    const raw = String(row.text || '').trim();
    if (!raw || raw.length < 10) continue;
    if (/^(?:#|---|```|\||!\[|@sr\()/i.test(raw)) continue;
    const cleaned = raw
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\d+[.)、]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 10) continue;
    const lower = cleaned.toLocaleLowerCase();
    const matchedAnchors = sharedAnchors.filter(a => lower.includes(a.toLocaleLowerCase()));
    const hasCausal = CAUSAL_CUE_RE.test(cleaned);
    if (!matchedAnchors.length && !hasCausal) continue;
    const score = matchedAnchors.length * 4 + (hasCausal ? 3 : 0) + Math.min(1.5, cleaned.length / 80);
    if (!best || score > best.score) {
      best = {
        line: row.number || 1,
        text: cleaned.slice(0, 180),
        hasCausal,
        matchedAnchors,
        score,
      };
    }
  }
  return best;
}

export function synthesizeKiwiCausalBridgeMarkdown(bridge = {}, {
  existingSource = '',
  llmSummary = '',
  modelLabel = '',
  today = localDate(),
} = {}) {
  const preserved = extractPreservedUserAnnotations(existingSource || '');
  const pivotTerm = String(bridge.pivotTerm || '核心机制').trim();
  const titleA = String(bridge.noteACleanTitle || bridge.noteATitle || '笔记A').trim();
  const titleB = String(bridge.noteBCleanTitle || bridge.noteBTitle || '笔记B').trim();
  const pathA = normalizePath(bridge.noteAPath || `${titleA}.md`);
  const pathB = normalizePath(bridge.noteBPath || `${titleB}.md`);
  const fpA = String(bridge.fingerprintA || '');
  const fpB = String(bridge.fingerprintB || '');
  const sizeA = Math.max(1, Number(bridge.islandASize || 1));
  const sizeB = Math.max(1, Number(bridge.islandBSize || 1));
  const cosine = Number(bridge.cosine || 0).toFixed(2);
  const anchors = Array.isArray(bridge.sharedAnchors) && bridge.sharedAnchors.length
    ? bridge.sharedAnchors
    : [pivotTerm];

  const cleanLlm = sanitizeLocalLlmKiwiBridgeSummary(llmSummary);
  const modeTag = cleanLlm
    ? `local-llm-grounded (${modelLabel || 'local-gguf'})`
    : 'deterministic-grounded';

  const islandALinks = (bridge.islandATitles || [titleA]).slice(0, 4).map(t => `[[${t}]]`).join(' · ');
  const islandBLinks = (bridge.islandBTitles || [titleB]).slice(0, 4).map(t => `[[${t}]]`).join(' · ');

  const lines = [
    '---',
    `title: "推理桥 · ${pivotTerm.replaceAll('"', '\\"')}（${titleA.replaceAll('"', '\\"')} ⇄ ${titleB.replaceAll('"', '\\"')}）"`,
    'category: wiki-causal-bridge',
    'kiwi_generated: true',
    'verification: pending-human-review',
    `kiwi_mode: "${modeTag.replaceAll('"', '\\"')}"`,
    `bridge_pivot: "${pivotTerm.replaceAll('"', '\\"')}"`,
    `island_sizes: [${sizeA}, ${sizeB}]`,
    `cosine_score: ${cosine}`,
    `source_notes: ["${pathA}", "${pathB}"]`,
    `source_fingerprints: ["${pathA}@${fpA}", "${pathB}@${fpB}"]`,
    `updated: ${today}`,
    'tags: [wiki, causal-bridge, kiwi-auto]',
    '---',
    '',
    `# 推理桥 · ${pivotTerm}（${titleA} ⇄ ${titleB}）`,
    '',
    '> [!TIP] KIWI 跨孤岛隐含因果推理桥（规则候选推断 · 待人工核查）',
    `> 知识簇 A（含 ${sizeA} 篇笔记，代表节点 [[${titleA}]]）与知识簇 B（含 ${sizeB} 篇笔记，代表节点 [[${titleB}]]）此前在显式 \`[[双链]]\` 图谱中互不连通（最短路径 $\\infty$）。KIWI 自检发现两簇围绕共享枢纽概念 **「${pivotTerm}」** 存在跨孤岛因果/机制互补证据（原始语义余弦 \`${cosine}\`，此数值为未校准向量相似度而非置信概率）。`,
    '',
    '## 跨孤岛因果链推演',
    '',
    ...(cleanLlm
      ? [
          `${cleanLlm}（基于下方双端原文摘录由本地模型 \`${modelLabel || 'local-gguf'}\` 归纳，待作者核查）`,
          '',
        ]
      : [
          `围绕共享枢纽概念 **「${pivotTerm}」**，[[${titleA}]] 阐述了上游条件或内在机制，而 [[${titleB}]] 记录了与之呼应的下游效应或实践规则；建立本桥接页后，两座独立知识孤岛可通过二跳双链相互贯通。`,
          '',
        ]),
    `- **簇 A 机制证据**（[[${titleA}]] · \`${pathA}\` 第 ${bridge.lineA || 1} 行）：`,
    `  > ${String(bridge.excerptA || '').trim()}`,
    `- **共享枢纽锚点**：${anchors.map(a => `\`${a}\``).join(' · ')}`,
    `- **簇 B 传导证据**（[[${titleB}]] · \`${pathB}\` 第 ${bridge.lineB || 1} 行）：`,
    `  > ${String(bridge.excerptB || '').trim()}`,
    '',
    '## 连通拓扑影响',
    '',
    `- **连通簇 A（${sizeA} 篇）**：${islandALinks}`,
    `- **连通簇 B（${sizeB} 篇）**：${islandBLinks}`,
    `- **桥接双链路径**：[[${titleA}]] ──► 本推理桥（\`${normalizePath(bridge.targetPath || `wiki/bridges/${bridge.cleanName || pivotTerm}.md`)}\`）──► [[${titleB}]]`,
  ];

  if (preserved) {
    lines.push('', preserved.trim());
  }

  return lines.join('\n').trim() + '\n';
}

export function discoverKiwiCausalBridges(publicNotes = [], {
  minBridgeCosine = 0.16,
  maxBridges = 6,
  includeTutorialNotes = false,
} = {}) {
  const graphNodes = (publicNotes || []).filter(n => {
    if (!n || n.exists === false || n.ghost) return false;
    if (n.metadata?.category === 'whiteboard' || n.metadata?.category === 'skill') return false;
    const rel = normalizePath(n.relativePath || n.name || '').toLocaleLowerCase();
    if (SYSTEM_WIKI_PATHS.has(rel) || rel.startsWith('raw/')) return false;
    return true;
  });
  if (graphNodes.length < 2) return [];

  // Map titles, stems, relativePaths, and aliases -> node id for undirected connected-component analysis
  const keyToId = new Map();
  for (const n of graphNodes) {
    const clean = cleanDisplayTitle(n).toLocaleLowerCase();
    const raw = String(n.title || n.stem || '').trim().toLocaleLowerCase();
    const relNoExt = normalizePath(n.relativePath || '').replace(/\.(md|markdown)$/i, '').toLocaleLowerCase();
    const leaf = relNoExt.split('/').pop() || '';
    for (const k of [clean, raw, relNoExt, leaf]) {
      if (k && !keyToId.has(k)) keyToId.set(k, n.id);
    }
    for (const alias of n.aliases || []) {
      const ak = String(alias || '').trim().toLocaleLowerCase();
      if (ak && !keyToId.has(ak)) keyToId.set(ak, n.id);
    }
  }

  const adj = new Map(graphNodes.map(n => [n.id, new Set()]));
  for (const n of graphNodes) {
    const src = String(n.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const links = extractWikiLinks(src, bom + fm.bodyFrom).filter(l => !l.embed);
    for (const l of links) {
      const rawTarget = String(l.target || '').split('#')[0].split('^')[0].trim();
      if (!rawTarget) continue;
      const tid = keyToId.get(rawTarget.toLocaleLowerCase())
        || keyToId.get(stripNumericPrefix(rawTarget).toLocaleLowerCase())
        || keyToId.get((rawTarget.split('/').pop() || '').toLocaleLowerCase());
      if (tid && tid !== n.id && adj.has(tid)) {
        adj.get(n.id).add(tid);
        adj.get(tid).add(n.id);
      }
    }
  }

  // Connected components via BFS (note: existing wiki/bridges/*.md participate in graphNodes, so bridged islands merge automatically!)
  const componentOf = new Map();
  const componentMembers = new Map();
  let compSeq = 0;
  for (const n of graphNodes) {
    if (componentOf.has(n.id)) continue;
    compSeq += 1;
    const queue = [n.id];
    const members = [];
    componentOf.set(n.id, compSeq);
    while (queue.length > 0) {
      const cur = queue.shift();
      members.push(cur);
      for (const nb of adj.get(cur) || []) {
        if (!componentOf.has(nb)) {
          componentOf.set(nb, compSeq);
          queue.push(nb);
        }
      }
    }
    componentMembers.set(compSeq, members);
  }

  if (compSeq < 2) return [];

  const nodeById = new Map(graphNodes.map(n => [n.id, n]));
  const endpointNotes = graphNodes.filter(n => {
    const rel = normalizePath(n.relativePath || n.name || '').toLocaleLowerCase();
    if (rel.startsWith('wiki/bridges/') || rel.startsWith('wiki/arbitrations/')) return false;
    if (!includeTutorialNotes && isTutorialManualNote(n)) return false;
    return true;
  });
  if (endpointNotes.length < 2) return [];

  const profiles = endpointNotes.map(n => {
    const src = String(n.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const bodyFrom = bom + fm.bodyFrom;
    const bodyText = src.slice(bodyFrom);
    const cleanTitle = cleanDisplayTitle(n);
    const tags = extractInlineTags(n);
    const lineRanges = nonCodeLineRanges(src, bodyFrom);
    return {
      note: n,
      id: n.id,
      compId: componentOf.get(n.id),
      cleanTitle,
      relativePath: normalizePath(n.relativePath || n.name || `${cleanTitle}.md`),
      fingerprint: computeNoteContentFingerprint(src),
      lowerBody: `${cleanTitle}\n${bodyText}`.toLocaleLowerCase(),
      hasCausalInBody: CAUSAL_CUE_RE.test(bodyText),
      explicitAnchors: extractExplicitDomainAnchors(n, bodyText),
      cjkChunks: extractCjkDomainChunks(`${cleanTitle} ${bodyText.slice(0, 2400)}`),
      tagSet: new Set(tags),
      vector: computeEmbedding(`${cleanTitle} ${tags.join(' ')} ${(n.aliases || []).join(' ')} ${bodyText.slice(0, 1800)}`),
      lineRanges,
      degree: (adj.get(n.id)?.size || 0),
    };
  });

  const bestByCompPair = new Map();
  const usedSlugs = new Set();

  for (let i = 0; i < profiles.length; i++) {
    const profA = profiles[i];
    for (let j = i + 1; j < profiles.length; j++) {
      const profB = profiles[j];
      if (profA.compId === profB.compId) continue;

      const sizeA = componentMembers.get(profA.compId)?.length || 1;
      const sizeB = componentMembers.get(profB.compId)?.length || 1;

      // Require causal/mechanistic cues in BOTH islands so only genuine reasoning chains qualify
      if (!profA.hasCausalInBody || !profB.hasCausalInBody) continue;

      const sharedAnchors = selectSharedDomainAnchors(profA, profB);
      if (sharedAnchors.length === 0) continue;

      // If BOTH endpoints are single 0-degree orphans (which weave-orphan already handles), require >= 2 shared domain anchors so bridges focus on multi-note islands or rich causal chains
      if (sizeA === 1 && sizeB === 1 && sharedAnchors.length < 2) continue;

      const cosine = Math.max(0, Math.round(cosineSimilarity(profA.vector, profB.vector) * 100) / 100);
      const sharedTags = [...profA.tagSet].filter(t => profB.tagSet.has(t) && !GENERIC_BRIDGE_STOPWORDS.has(t));
      if (cosine < minBridgeCosine && sharedAnchors.length < 2 && sharedTags.length === 0) continue;

      const evA = pickBestCausalEvidenceLine(profA.lineRanges, sharedAnchors);
      const evB = pickBestCausalEvidenceLine(profB.lineRanges, sharedAnchors);
      if (!evA || !evB) continue;
      if (!evA.hasCausal && !evB.hasCausal) continue;

      const pivotTerm = (evA.matchedAnchors.find(a => evB.matchedAnchors.includes(a)))
        || evA.matchedAnchors[0]
        || evB.matchedAnchors[0]
        || sharedAnchors[0];

      const multiIslandBonus = (sizeA >= 2 && sizeB >= 2) ? 0.18 : (sizeA >= 2 || sizeB >= 2) ? 0.09 : 0;
      const dualCausalBonus = (evA.hasCausal && evB.hasCausal) ? 0.12 : 0.05;
      const anchorBonus = Math.min(0.26, sharedAnchors.length * 0.08 + Math.min(0.08, pivotTerm.length * 0.015));
      const score = Math.min(0.99, Math.round((cosine * 0.44 + multiIslandBonus + dualCausalBonus + anchorBonus) * 100) / 100);

      const compPairKey = profA.compId < profB.compId
        ? `${profA.compId}::${profB.compId}`
        : `${profB.compId}::${profA.compId}`;
      const prev = bestByCompPair.get(compPairKey);
      if (!prev || score > prev.score) {
        // Order A -> B deterministically (larger island or lexical order, or cause-first)
        const [firstProf, secondProf, firstEv, secondEv, firstSize, secondSize] =
          profA.cleanTitle.localeCompare(profB.cleanTitle, 'zh-CN') <= 0
            ? [profA, profB, evA, evB, sizeA, sizeB]
            : [profB, profA, evB, evA, sizeB, sizeA];

        const islandATitles = (componentMembers.get(firstProf.compId) || [])
          .map(id => nodeById.get(id))
          .filter(Boolean)
          .map(n => cleanDisplayTitle(n));
        const islandBTitles = (componentMembers.get(secondProf.compId) || [])
          .map(id => nodeById.get(id))
          .filter(Boolean)
          .map(n => cleanDisplayTitle(n));

        bestByCompPair.set(compPairKey, {
          compPairKey,
          pivotTerm,
          sharedAnchors,
          sharedTags,
          cosine,
          score,
          noteAId: firstProf.id,
          noteATitle: firstProf.note.title || firstProf.cleanTitle,
          noteACleanTitle: firstProf.cleanTitle,
          noteAPath: firstProf.relativePath,
          fingerprintA: firstProf.fingerprint,
          lineA: firstEv.line,
          excerptA: firstEv.text,
          islandASize: firstSize,
          islandATitles,
          noteBId: secondProf.id,
          noteBTitle: secondProf.note.title || secondProf.cleanTitle,
          noteBCleanTitle: secondProf.cleanTitle,
          noteBPath: secondProf.relativePath,
          fingerprintB: secondProf.fingerprint,
          lineB: secondEv.line,
          excerptB: secondEv.text,
          islandBSize: secondSize,
          islandBTitles,
        });
      }
    }
  }

  return [...bestByCompPair.values()]
    .sort((a, b) => b.score - a.score || a.pivotTerm.localeCompare(b.pivotTerm, 'zh-CN'))
    .slice(0, maxBridges)
    .map(item => {
      let baseSlug = sanitizeEntityFileStem(`${item.pivotTerm}-推理桥`).slice(0, 36);
      if (usedSlugs.has(baseSlug.toLocaleLowerCase())) {
        baseSlug = sanitizeEntityFileStem(`${item.pivotTerm}-${item.noteACleanTitle.slice(0, 6)}-${item.noteBCleanTitle.slice(0, 6)}-推理桥`).slice(0, 42);
      }
      usedSlugs.add(baseSlug.toLocaleLowerCase());
      const targetPath = `wiki/bridges/${baseSlug}.md`;
      return {
        ...item,
        cleanName: baseSlug,
        folder: 'wiki/bridges',
        targetPath,
        reason: `跨孤岛簇（${item.islandASize} 篇 ⇄ ${item.islandBSize} 篇，显式距离 ∞）共享「${item.pivotTerm}」及双端因果证据（原始余弦 ${item.cosine.toFixed(2)}）`,
      };
    });
}

// ============================================================================
// KIWI-480 / ALGO-009: Cross-Note Implicit Contradiction & Stale-Claim Arbitrator
// ============================================================================

const CONTRADICTION_UNIT_TABLE = new Map([
  ['ms', { family: 'time-ms', scale: 1, display: 'ms' }],
  ['毫秒', { family: 'time-ms', scale: 1, display: 'ms' }],
  ['s', { family: 'time-ms', scale: 1000, display: 's' }],
  ['sec', { family: 'time-ms', scale: 1000, display: 's' }],
  ['秒', { family: 'time-ms', scale: 1000, display: '秒' }],
  ['min', { family: 'time-ms', scale: 60000, display: 'min' }],
  ['分钟', { family: 'time-ms', scale: 60000, display: '分钟' }],
  ['h', { family: 'time-ms', scale: 3600000, display: 'h' }],
  ['hr', { family: 'time-ms', scale: 3600000, display: 'h' }],
  ['小时', { family: 'time-ms', scale: 3600000, display: '小时' }],
  ['d', { family: 'time-day', scale: 1, display: '天' }],
  ['day', { family: 'time-day', scale: 1, display: '天' }],
  ['days', { family: 'time-day', scale: 1, display: '天' }],
  ['天', { family: 'time-day', scale: 1, display: '天' }],
  ['日', { family: 'time-day', scale: 1, display: '日' }],
  ['周', { family: 'time-day', scale: 7, display: '周' }],
  ['kb', { family: 'bytes-kb', scale: 1, display: 'KB' }],
  ['mb', { family: 'bytes-kb', scale: 1024, display: 'MB' }],
  ['gb', { family: 'bytes-kb', scale: 1048576, display: 'GB' }],
  ['%', { family: 'percent', scale: 1, display: '%' }],
  ['百分比', { family: 'percent', scale: 1, display: '%' }],
  ['token', { family: 'tokens', scale: 1, display: 'tokens' }],
  ['tokens', { family: 'tokens', scale: 1, display: 'tokens' }],
  ['词元', { family: 'tokens', scale: 1, display: '词元' }],
  ['元', { family: 'cny', scale: 1, display: '元' }],
  ['rmb', { family: 'cny', scale: 1, display: 'RMB' }],
  ['cny', { family: 'cny', scale: 1, display: 'CNY' }],
  ['次', { family: 'count-times', scale: 1, display: '次' }],
  ['个', { family: 'count-units', scale: 1, display: '个' }],
  ['条', { family: 'count-rows', scale: 1, display: '条' }],
  ['路', { family: 'count-channels', scale: 1, display: '路' }],
  ['篇', { family: 'count-notes', scale: 1, display: '篇' }],
  ['项', { family: 'count-items', scale: 1, display: '项' }],
  ['维', { family: 'count-dim', scale: 1, display: '维' }],
]);

export function normalizeContradictionUnit(rawUnit = '') {
  const cleaned = String(rawUnit || '').trim().toLocaleLowerCase();
  if (!cleaned) return { family: 'scalar', scale: 1, display: '' };
  const hit = CONTRADICTION_UNIT_TABLE.get(cleaned);
  if (hit) return hit;
  return { family: `unit:${cleaned}`, scale: 1, display: String(rawUnit || '').trim() };
}

const GENERIC_SUBJECT_STOPWORDS = new Set([
  '当前', '我们', '系统', '本文', '本篇', '本章', '此处', '其中', '如果', '当在', '因此', '所以', '默认', '所有', '每个', '该项', '这个', '目前',
]);

function normalizeClaimSubject(raw = '') {
  return stripNumericPrefix(String(raw || '').replace(/^\[\[|\]\]$/g, '').split('|')[0].split('#')[0].trim())
    .replace(/^[·•\-*\s]+|[·•\-*\s]+$/g, '')
    .replace(/^(?:关于|针对|在|对于)/, '')
    .trim();
}

function normalizeClaimAttribute(raw = '') {
  return String(raw || '')
    .replace(/^[\s·:：的之]+|[\s·:：]+$/g, '')
    .replace(/(?:设定|设置|配置|规定|定义|调整|固定|保持|限制|控制)$/, '')
    .trim();
}

function parseIsoDayMs(rawDate = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(rawDate || '').trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

function readFrontMatterScalar(fm, key) {
  const fromMeta = fm?.metadata?.[key];
  if (fromMeta !== undefined && fromMeta !== null && !Array.isArray(fromMeta)) {
    return String(fromMeta).replace(/^["'\s]+|["'\s]+$/g, '').trim();
  }
  const entryVal = fm?.entries?.find(e => e.key === key)?.value;
  return entryVal !== undefined ? String(entryVal).replace(/^["'\s]+|["'\s]+$/g, '').trim() : '';
}

function readFrontMatterList(fm, key) {
  const fromMeta = fm?.metadata?.[key];
  if (Array.isArray(fromMeta) && fromMeta.length > 0) {
    return fromMeta.map(v => String(v || '').replace(/^["'[\]\s]+|["'[\]\s]+$/g, '').trim()).filter(Boolean);
  }
  const entryVal = fm?.entries?.find(e => e.key === key)?.value || '';
  if (!entryVal) return [];
  return String(entryVal)
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map(s => s.replace(/^["'\s]+|["'\s]+$/g, '').trim())
    .filter(Boolean);
}

export function extractStructuredClaimsFromNote(note) {
  if (!note || note.ghost || note.exists === false) return [];
  const rel = normalizePath(note.relativePath || note.name || '');
  const relLower = rel.toLocaleLowerCase();
  if (SYSTEM_WIKI_PATHS.has(relLower) || relLower.startsWith('wiki/bridges/') || relLower.startsWith('wiki/arbitrations/')) {
    return [];
  }

  const src = String(note.source || '');
  const privacy = getNotePrivacyState(note);
  const rawPrivate = /^---[\s\S]*?(?:aiAccess\s*:\s*["']?(?:private|none|deny|confidential)["']?|privacy\s*:\s*["']?(?:confidential|private|locked|secret|机密)["']?|private\s*:\s*true|confidential\s*:\s*true|inkloomEncrypted\s*:\s*true)[\s\S]*?---/i.test(src);
  if (privacy.level === 'confidential' || privacy.level === 'private' || privacy.isEncrypted || privacy.encrypted || rawPrivate) {
    return [];
  }

  const bom = src.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(src.slice(bom));
  const bodyFrom = bom + fm.bodyFrom;
  const entryMap = {};
  for (const entry of fm.entries || []) {
    if (entry?.key) entryMap[String(entry.key).trim().toLowerCase()] = entry.value;
  }

  const noteDate = String(
    note.date || fm.metadata?.date || entryMap.date || fm.metadata?.updated || entryMap.updated || '',
  ).trim().slice(0, 10);
  const statusStr = String(
    note.metadata?.status || fm.metadata?.status || entryMap.status || '',
  ).trim().toLocaleLowerCase();
  const isDeprecated = /^(?:deprecated|outdated|obsolete|archived|superseded|已废弃|已过期|旧版|归档)$/.test(statusStr);

  const noteTitle = cleanDisplayTitle(note);
  const fingerprint = computeNoteContentFingerprint(src);
  const ranges = nonCodeLineRanges(src, bodyFrom);
  const claims = [];
  let sectionWikiSubject = '';

  for (const r of ranges) {
    const rawLine = String(r.text || '').trim();
    if (!rawLine || rawLine.length < 5 || rawLine.length > 320) continue;
    if (/^[-*_]{3,}$/.test(rawLine) || rawLine.startsWith('|---') || rawLine.startsWith('<!--')) continue;
    if (/^>\s*\[!(?:WARNING|CAUTION|TIP)\]\s*KIWI/.test(rawLine)) continue;
    if (/(?:历史归档口径|历史口径归档|已演进替代|@deprecated-claim)/i.test(rawLine)) continue;

    const headingMatch = /^#{1,6}\s+(.+?)$/.exec(rawLine);
    if (headingMatch) {
      const hLink = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/.exec(headingMatch[1]);
      sectionWikiSubject = hLink ? normalizeClaimSubject(hLink[1]) : normalizeClaimSubject(headingMatch[1]);
      continue;
    }

    const cleanLine = rawLine
      .replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.、]\s+)/, '')
      .replace(/^>\s*/, '')
      .replace(/\*\*/g, '')
      .trim();

    const wikiSpans = [];
    let lastWikiIdx = 0;
    let linePlain = '';
    const wikiStripRe = /\[\[([^\]|#]+)(?:\|([^\]]+))?(?:#[^\]]*)?\]\]/g;
    let wm;
    while ((wm = wikiStripRe.exec(cleanLine)) !== null) {
      linePlain += cleanLine.slice(lastWikiIdx, wm.index);
      const display = wm[2] || wm[1];
      const subj = normalizeClaimSubject(wm[1]);
      if (subj) {
        wikiSpans.push({ subj, start: linePlain.length, end: linePlain.length + display.length });
      }
      linePlain += display;
      lastWikiIdx = wm.index + wm[0].length;
    }
    linePlain += cleanLine.slice(lastWikiIdx);
    const resolvePrecedingWikiSubject = (matchEnd) => {
      for (let i = wikiSpans.length - 1; i >= 0; i--) {
        if (wikiSpans[i].start < matchEnd) return wikiSpans[i].subj;
      }
      return '';
    };

    // 1. Quantitative Claim Pattern A: "[[Subject]]的<Attr>设定为/上限为/为/等于 123 unit" or "<Subject>的<Attr>为 123 unit"
    const quantProseRe = /(?:^|[，。；、：:\s])([\u4e00-\u9fa5A-Za-z0-9_-]{2,20}?)(?:的|之)?([\u4e00-\u9fa5A-Za-z0-9_-]{2,16}?(?:上限|下限|阈值|窗口|周期|延迟|容量|权重|比例|预算|并发|间隔|超时|大小|保留期|留存率|维度|步长|温度|时长|频率|次数|限额))(?:统一|默认|应当|均)?(?:设定?为|设置为|定为|固定为|调整为|更新为|不超过|上限为|下限为|等于|为|是|[:：=])\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z%]+|毫秒|秒|分钟|小时|天|日|周|词元|百分比|元|次|个|条|路|篇|项|维)?/g;
    let qMatch;
    let matchedQuantOnLine = false;
    while ((qMatch = quantProseRe.exec(linePlain)) !== null) {
      const explicitWikiSubject = resolvePrecedingWikiSubject(qMatch.index + qMatch[0].length);
      const candSubj = explicitWikiSubject || normalizeClaimSubject(qMatch[1]) || sectionWikiSubject || noteTitle;
      let rawAttr = qMatch[2];
      if (explicitWikiSubject) {
        const combined = `${qMatch[1]}${qMatch[2]}`;
        if (combined.startsWith(explicitWikiSubject)) {
          const tail = combined.slice(explicitWikiSubject.length).replace(/^[的之\s·]+/, '');
          if (tail.length >= 2) rawAttr = tail;
        }
      }
      const candAttr = normalizeClaimAttribute(rawAttr);
      const numVal = Number(qMatch[3]);
      if (!candSubj || GENERIC_SUBJECT_STOPWORDS.has(candSubj) || !candAttr || !Number.isFinite(numVal)) continue;
      const unitInfo = normalizeContradictionUnit(qMatch[4] || '');
      claims.push({
        claimType: 'quantitative',
        subject: candSubj,
        subjectKey: candSubj.toLocaleLowerCase(),
        attribute: candAttr,
        attrKey: candAttr.toLocaleLowerCase(),
        numericValue: numVal,
        canonicalValue: numVal * unitInfo.scale,
        unitFamily: unitInfo.family,
        unitDisplay: unitInfo.display || (qMatch[4] || ''),
        valueDisplay: `${qMatch[3]}${qMatch[4] ? ' ' + qMatch[4].trim() : ''}`,
        polarity: 0,
        hasExplicitLink: Boolean(explicitWikiSubject),
        noteId: note.id,
        noteTitle,
        relativePath: rel,
        fingerprint,
        noteDate,
        isDeprecated,
        line: r.lineNum || r.lineNumber || 1,
        snippet: rawLine.slice(0, 180),
      });
      matchedQuantOnLine = true;
    }

    // 1b. Quantitative Key-Value Bullet Pattern: "<Subject> · <Attr>：123 unit" or "<Attr>：123 unit" (with explicit [[Subject]] or section subject)
    if (!matchedQuantOnLine) {
      const kvRe = /^([\u4e00-\u9fa5A-Za-z0-9_·\s-]{2,28})\s*[：:=]\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z%]+|毫秒|秒|分钟|小时|天|日|周|词元|百分比|元|次|个|条|路|篇|项|维)?(?:\s*[（(].*[)）])?$/;
      const kvMatch = kvRe.exec(linePlain);
      if (kvMatch) {
        const explicitWikiSubject = resolvePrecedingWikiSubject(kvMatch.index + kvMatch[1].length + 1);
        const keyPart = kvMatch[1].trim();
        let candSubj = explicitWikiSubject || sectionWikiSubject || noteTitle;
        let candAttr = keyPart;
        if (keyPart.includes('·')) {
          const [sPart, aPart] = keyPart.split('·');
          if (normalizeClaimSubject(sPart)) candSubj = normalizeClaimSubject(sPart);
          if (normalizeClaimAttribute(aPart)) candAttr = normalizeClaimAttribute(aPart);
        }
        candAttr = normalizeClaimAttribute(candAttr);
        const numVal = Number(kvMatch[2]);
        if (candSubj && !GENERIC_SUBJECT_STOPWORDS.has(candSubj) && candAttr.length >= 2 && Number.isFinite(numVal)) {
          const unitInfo = normalizeContradictionUnit(kvMatch[3] || '');
          claims.push({
            claimType: 'quantitative',
            subject: candSubj,
            subjectKey: candSubj.toLocaleLowerCase(),
            attribute: candAttr,
            attrKey: candAttr.toLocaleLowerCase(),
            numericValue: numVal,
            canonicalValue: numVal * unitInfo.scale,
            unitFamily: unitInfo.family,
            unitDisplay: unitInfo.display || (kvMatch[3] || ''),
            valueDisplay: `${kvMatch[2]}${kvMatch[3] ? ' ' + kvMatch[3].trim() : ''}`,
            polarity: 0,
            hasExplicitLink: Boolean(explicitWikiSubject),
            noteId: note.id,
            noteTitle,
            relativePath: rel,
            fingerprint,
            noteDate,
            isDeprecated,
            line: r.lineNum || r.lineNumber || 1,
            snippet: rawLine.slice(0, 180),
          });
        }
      }
    }

    // 2. Normative / Operational Polarity Claim Pattern:
    // Affirmative: 必须 / 强制要求 / 强制 / 默认开启 / 默认启用 / 原生支持
    // Negative:    严禁 / 禁止 / 绝不允许 / 默认关闭 / 默认禁用 / 不支持
    const polarityRe = /(?:^|[，。；\s])([\u4e00-\u9fa5A-Za-z0-9_-]{2,20}?)(?:在[\u4e00-\u9fa5A-Za-z0-9_-]{1,12}?(?:阶段|模式下|期间|时))?(必须|强制要求|强制|默认开启|默认启用|原生支持|严禁|禁止|绝不允许|默认关闭|默认禁用|不支持)([\u4e00-\u9fa5A-Za-z0-9_-]{2,18})/;
    const polMatch = polarityRe.exec(linePlain);
    if (polMatch) {
      const explicitWikiSubject = resolvePrecedingWikiSubject(polMatch.index + polMatch[0].length);
      const candSubj = explicitWikiSubject || normalizeClaimSubject(polMatch[1]) || sectionWikiSubject;
      const modal = polMatch[2];
      let predicate = polMatch[3]
        .replace(/(?:功能|机制|策略|开关|选项|操作|行为)$/, m => m)
        .replace(/[，。；！？].*$/, '')
        .trim();
      // Normalize "默认开启X" vs "默认关闭X" onto canonical action "开启X"
      if ((modal === '默认开启' || modal === '默认关闭') && predicate) {
        predicate = `默认开关·${predicate}`;
      } else if ((modal === '默认启用' || modal === '默认禁用') && predicate) {
        predicate = `默认启用·${predicate}`;
      } else if ((modal === '原生支持' || modal === '不支持') && predicate) {
        predicate = `支持性·${predicate}`;
      } else {
        predicate = predicate.replace(/^(?:开启|启用|执行|使用|调用)/, m => m);
      }
      const isPositive = modal === '必须' || modal === '强制要求' || modal === '强制' || modal === '默认开启' || modal === '默认启用' || modal === '原生支持';
      if (candSubj && !GENERIC_SUBJECT_STOPWORDS.has(candSubj) && predicate.length >= 2) {
        claims.push({
          claimType: 'polarity',
          subject: candSubj,
          subjectKey: candSubj.toLocaleLowerCase(),
          attribute: predicate,
          attrKey: predicate.toLocaleLowerCase(),
          numericValue: null,
          canonicalValue: null,
          unitFamily: 'polarity',
          unitDisplay: '',
          valueDisplay: `${modal}${polMatch[3]}`,
          polarity: isPositive ? 1 : -1,
          hasExplicitLink: Boolean(explicitWikiSubject),
          noteId: note.id,
          noteTitle,
          relativePath: rel,
          fingerprint,
          noteDate,
          isDeprecated,
          line: r.lineNum || r.lineNumber || 1,
          snippet: rawLine.slice(0, 180),
        });
      }
    }
  }

  return claims;
}

export function scanKiwiCrossNoteContradictions(publicNotes = [], {
  maxFindings = 6,
  includeTutorialNotes = false,
  ignoreExistingArbitrations = false,
} = {}) {
  const realPublic = (publicNotes || []).filter(n => n && !n.ghost && n.exists !== false);
  if (realPublic.length < 2) return [];

  const fingerprintByPath = new Map();
  for (const n of realPublic) {
    fingerprintByPath.set(normalizePath(n.relativePath || n.name || '').toLocaleLowerCase(), computeNoteContentFingerprint(n.source || ''));
  }

  // Track already-arbitrated pairs whose upstream fingerprints remain unchanged (100% idempotency)
  const resolvedPairKeys = new Set();
  const usedSlugs = new Set();
  if (!ignoreExistingArbitrations) {
    for (const n of realPublic) {
      const rel = normalizePath(n.relativePath || '').toLocaleLowerCase();
      if (!rel.startsWith('wiki/arbitrations/')) continue;
      const stem = rel.split('/').pop()?.replace(/\.(md|markdown)$/i, '') || '';
      if (stem) usedSlugs.add(stem);
      const fm = parseFrontMatter(String(n.source || '').slice(String(n.source || '').startsWith('\uFEFF') ? 1 : 0));
      const subjKey = readFrontMatterScalar(fm, 'contradiction_subject').toLocaleLowerCase();
      const srcNotes = readFrontMatterList(fm, 'source_notes');
      const srcFps = readFrontMatterList(fm, 'source_fingerprints');
      const allFresh = srcFps.length >= 2 && srcFps.every(fpEntry => {
        const [p, hash] = String(fpEntry || '').split('@');
        if (!p || !hash) return false;
        return fingerprintByPath.get(normalizePath(p).toLocaleLowerCase()) === hash;
      });
      if (allFresh && srcNotes.length >= 2) {
        const sortedPair = srcNotes.map(p => normalizePath(p).toLocaleLowerCase()).sort().join('||');
        resolvedPairKeys.add(`${sortedPair}::${subjKey}`);
      }
    }
  }

  const candidateNotes = realPublic.filter(n => {
    const rel = normalizePath(n.relativePath || n.name || '').toLocaleLowerCase();
    if (SYSTEM_WIKI_PATHS.has(rel) || rel.startsWith('wiki/bridges/') || rel.startsWith('wiki/arbitrations/')) return false;
    if (!includeTutorialNotes && isTutorialManualNote(n)) return false;
    return true;
  });

  const claimsByGroup = new Map();
  for (const note of candidateNotes) {
    for (const claim of extractStructuredClaimsFromNote(note)) {
      const gKey = `${claim.claimType}::${claim.subjectKey}::${claim.attrKey}`;
      if (!claimsByGroup.has(gKey)) claimsByGroup.set(gKey, []);
      claimsByGroup.get(gKey).push(claim);
    }
  }

  const rawFindings = [];
  const seenConflictKeys = new Set();

  for (const group of claimsByGroup.values()) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (a.noteId === b.noteId) continue;

        let isConflict = false;
        let magnitudeRatio = 0;

        if (a.claimType === 'quantitative') {
          if (a.unitFamily !== b.unitFamily) continue;
          const maxAbs = Math.max(Math.abs(a.canonicalValue), Math.abs(b.canonicalValue), 1e-6);
          const diffAbs = Math.abs(a.canonicalValue - b.canonicalValue);
          magnitudeRatio = diffAbs / maxAbs;
          if (diffAbs > 1e-6 && magnitudeRatio >= 0.05) {
            isConflict = true;
          }
        } else if (a.claimType === 'polarity') {
          if (a.polarity * b.polarity < 0) {
            isConflict = true;
            magnitudeRatio = 1;
          }
        }

        if (!isConflict) continue;

        const sortedPaths = [a.relativePath.toLocaleLowerCase(), b.relativePath.toLocaleLowerCase()].sort().join('||');
        const subjAttrKey = `${a.subjectKey}::${a.attrKey}`;
        const dedupKey = `${sortedPaths}::${subjAttrKey}`;
        if (seenConflictKeys.has(dedupKey) || resolvedPairKeys.has(dedupKey)) continue;
        seenConflictKeys.add(dedupKey);

        // Order older -> newer when valid dates exist to detect temporal supersession (stale-claim-conflict)
        let first = a;
        let second = b;
        const msA = parseIsoDayMs(a.noteDate);
        const msB = parseIsoDayMs(b.noteDate);
        let daysDelta = 0;
        let isStaleSupersession = false;

        if (msA !== null && msB !== null && msA !== msB) {
          if (msA > msB) {
            first = b;
            second = a;
          }
          daysDelta = Math.round(Math.abs(msB - msA) / 86400000);
          if (daysDelta >= 7) isStaleSupersession = true;
        } else if (a.isDeprecated !== b.isDeprecated) {
          first = a.isDeprecated ? a : b;
          second = a.isDeprecated ? b : a;
          isStaleSupersession = true;
        }

        const contradictionKind = isStaleSupersession
          ? 'stale-claim-conflict'
          : (a.claimType === 'quantitative' ? 'quantitative-conflict' : 'polarity-conflict');

        const kindLabel = contradictionKind === 'stale-claim-conflict'
          ? '新旧口径演进待归档'
          : contradictionKind === 'quantitative-conflict'
            ? '跨篇数值指标冲突'
            : '跨篇规范极性冲突';

        const severityScore =
          (first.hasExplicitLink || second.hasExplicitLink ? 1.2 : 0.7) +
          (isStaleSupersession ? 0.65 : 0.35) +
          Math.min(1.0, magnitudeRatio);

        rawFindings.push({
          contradictionKind,
          baseClaimType: a.claimType,
          kindLabel,
          subject: first.subject,
          attribute: first.attribute,
          contradictionSubjectKey: `${first.subject}::${first.attribute}`,
          isStaleSupersession,
          daysDelta,
          severityScore: Math.round(severityScore * 1000) / 1000,
          noteAId: first.noteId,
          noteACleanTitle: first.noteTitle,
          noteAPath: first.relativePath,
          fingerprintA: first.fingerprint,
          noteADate: first.noteDate,
          noteADeprecated: first.isDeprecated,
          lineA: first.line,
          valueA: first.valueDisplay,
          excerptA: first.snippet,
          noteBId: second.noteId,
          noteBCleanTitle: second.noteTitle,
          noteBPath: second.relativePath,
          fingerprintB: second.fingerprint,
          noteBDate: second.noteDate,
          noteBDeprecated: second.isDeprecated,
          lineB: second.line,
          valueB: second.valueDisplay,
          excerptB: second.snippet,
        });
      }
    }
  }

  return rawFindings
    .sort((a, b) => b.severityScore - a.severityScore || a.subject.localeCompare(b.subject, 'zh-CN'))
    .slice(0, Math.max(1, maxFindings))
    .map(item => {
      let baseSlug = sanitizeEntityFileStem(`${item.subject}-${item.attribute}-冲突裁决`).slice(0, 38);
      if (usedSlugs.has(baseSlug.toLocaleLowerCase())) {
        baseSlug = sanitizeEntityFileStem(`${item.subject}-${item.noteACleanTitle.slice(0, 6)}-${item.noteBCleanTitle.slice(0, 6)}-冲突裁决`).slice(0, 44);
      }
      usedSlugs.add(baseSlug.toLocaleLowerCase());
      const targetPath = `wiki/arbitrations/${baseSlug}.md`;
      const summary = item.isStaleSupersession
        ? `《${item.noteACleanTitle}》（${item.noteADate || '旧版'}，第 ${item.lineA} 行：${item.valueA}）与较新《${item.noteBCleanTitle}》（${item.noteBDate || '新版'}，第 ${item.lineB} 行：${item.valueB}）围绕「${item.subject}·${item.attribute}」存在演进口径差`
        : `《${item.noteACleanTitle}》（第 ${item.lineA} 行：${item.valueA}）与《${item.noteBCleanTitle}》（第 ${item.lineB} 行：${item.valueB}）围绕「${item.subject}·${item.attribute}」存在跨篇分歧`;
      return {
        ...item,
        cleanName: baseSlug,
        folder: 'wiki/arbitrations',
        targetPath,
        summary,
      };
    });
}

export function buildLocalLlmKiwiArbitrationPrompt(conflict = {}) {
  const subj = String(conflict.subject || '核心概念').trim();
  const attr = String(conflict.attribute || '关键口径').trim();
  const titleA = String(conflict.noteACleanTitle || '笔记A').trim();
  const titleB = String(conflict.noteBCleanTitle || '笔记B').trim();
  return [
    '你是 Inkloom 离线双链知识库的「KIWI 自检冲突仲裁助手」。请严格依据下方提供的两处真实笔记原文摘录，撰写一段 90～220 字的客观冲突对账与合并建议：',
    `- 冲突对象：「${subj}」的「${attr}」（类型：${conflict.kindLabel || conflict.contradictionKind || '跨篇口径冲突'}）`,
    `- 出处 A：《${titleA}》（${conflict.noteADate ? `日期 ${conflict.noteADate} · ` : ''}第 ${conflict.lineA || 1} 行）原文：「${conflict.excerptA || conflict.valueA || ''}」`,
    `- 出处 B：《${titleB}》（${conflict.noteBDate ? `日期 ${conflict.noteBDate} · ` : ''}第 ${conflict.lineB || 1} 行）原文：「${conflict.excerptB || conflict.valueB || ''}」`,
    '硬性要求：1) 严禁编造原文未出现的数值或外部事实；2) 若两篇存在明确日期先后，指出哪一篇为较新演进口径，并建议用户核实是否将旧口径标注为已演进替代；3) 纯正文输出，不要思维链标签或寒暄。',
  ].join('\n');
}

export function synthesizeKiwiContradictionArbitrationMarkdown(conflict = {}, {
  existingSource = '',
  llmSummary = '',
  modelLabel = '',
  today = localDate(),
} = {}) {
  const preserved = extractPreservedUserAnnotations(existingSource || '');
  const subj = String(conflict.subject || '核心实体').trim();
  const attr = String(conflict.attribute || '关键属性').trim();
  const titleA = String(conflict.noteACleanTitle || '笔记A').trim();
  const titleB = String(conflict.noteBCleanTitle || '笔记B').trim();
  const pathA = normalizePath(conflict.noteAPath || `${titleA}.md`);
  const pathB = normalizePath(conflict.noteBPath || `${titleB}.md`);
  const fpA = String(conflict.fingerprintA || '');
  const fpB = String(conflict.fingerprintB || '');
  const kind = String(conflict.contradictionKind || 'quantitative-conflict');
  const kindLabel = String(conflict.kindLabel || '跨篇口径冲突');

  const cleanLlm = sanitizeLocalLlmKiwiSummary(llmSummary);
  const modeTag = cleanLlm
    ? `local-llm-grounded (${modelLabel || 'local-gguf'})`
    : 'deterministic-grounded';

  const defaultDiagnosis = conflict.isStaleSupersession
    ? `经 KIWI 跨笔记自检比对，[[${titleA}]]（${conflict.noteADate ? `标注日期 \`${conflict.noteADate}\`` : '早期版本'}${conflict.noteADeprecated ? ' · 状态已标旧版' : ''}）将「${subj} · ${attr}」记为 **${conflict.valueA}**，而相隔 ${conflict.daysDelta || '若干'} 天后的 [[${titleB}]]（${conflict.noteBDate ? `标注日期 \`${conflict.noteBDate}\`` : '更新版本'}）将其记为 **${conflict.valueB}**。该差异具有典型的时间演进特征，建议人工核查是否以较新笔记 [[${titleB}]] 为现行基准，并在旧文补充演进说明以防检索混淆。`
    : `经 KIWI 跨笔记自检比对，[[${titleA}]] 与 [[${titleB}]] 均针对「${subj} · ${attr}」给出明确断言（分别为 **${conflict.valueA}** 与 **${conflict.valueB}**），但未声明各自适用的前提边界或版本先后。在未获人工确认前，KIWI 绝不单方面覆盖任一源笔记正文，特生成本对账备忘供审校裁决。`;

  const lines = [
    '---',
    `title: "冲突裁决 · ${subj.replaceAll('"', '\\"')}（${attr.replaceAll('"', '\\"')}）"`,
    'category: wiki-arbitration',
    'kiwi_generated: true',
    'verification: pending-human-review',
    `kiwi_mode: "${modeTag.replaceAll('"', '\\"')}"`,
    `contradiction_kind: "${kind}"`,
    `contradiction_subject: "${`${subj}::${attr}`.replaceAll('"', '\\"')}"`,
    `source_notes: ["${pathA}", "${pathB}"]`,
    `source_fingerprints: ["${pathA}@${fpA}", "${pathB}@${fpB}"]`,
    `updated: ${today}`,
    'tags: [wiki, arbitration, kiwi-self-check]',
    '---',
    '',
    `# 冲突裁决 · ${subj}（${attr}）`,
    '',
    `> [!WARNING] KIWI 跨笔记自检备忘 · ${kindLabel}（pending-human-review）`,
    `> 本备忘由 KIWI 自检仲裁引擎基于库内逐行原文对账自动生成（引擎模式：\`${modeTag}\`），**绝不未经确认篡改源笔记**。人工在下方新增的自定义 \`##\` 章节将在后续增量重算中 100% 无损保留。`,
    '',
    '## 原文逐行对账证据',
    '',
    `- **口径 A** — [[${titleA}]]（\`${pathA}\` · 第 ${conflict.lineA || 1} 行${conflict.noteADate ? ` · 日期 ${conflict.noteADate}` : ''} · 断言值：**${conflict.valueA || '见摘录'}**）：`,
    `  > ${String(conflict.excerptA || '').replace(/\r?\n/g, ' ').trim()}`,
    `- **口径 B** — [[${titleB}]]（\`${pathB}\` · 第 ${conflict.lineB || 1} 行${conflict.noteBDate ? ` · 日期 ${conflict.noteBDate}` : ''} · 断言值：**${conflict.valueB || '见摘录'}**）：`,
    `  > ${String(conflict.excerptB || '').replace(/\r?\n/g, ' ').trim()}`,
    '',
    '## 冲突成因与演进研判',
    '',
    cleanLlm || defaultDiagnosis,
    '',
    '## 人工核查与收敛动作清单',
    '',
    `- [ ] **方案一（演进替代）**：确认 [[${titleB}]] 的「${conflict.valueB}」为最新有效口径，在 [[${titleA}]] 第 ${conflict.lineA || 1} 行旁附注历史版本说明。`,
    `- [ ] **方案二（场景拆分）**：若「${conflict.valueA}」与「${conflict.valueB}」分别适用于不同环境或子模式，补充显式限定词消除歧义。`,
    `- [ ] **方案三（保留回溯）**：核查完毕后可将上方 \`verification\` 属性更新为 \`verified\`。`,
  ];

  if (preserved) {
    lines.push('', preserved);
  }
  lines.push('');
  return lines.join('\n');
}

// ============================================================================
// KIWI-490 / ALGO-011: Controlled Arbitration-to-Source Diff Resolution &
// Closed-Loop Archiver (unify-to-b | annotate-a-superseded | unify-to-a)
// ============================================================================

function escapeRegexLiteral(text = '') {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNotePrivacyBlocked(note) {
  if (!note) return true;
  const privacy = getNotePrivacyState(note);
  const src = String(note.source || '');
  const rawPrivate = /^---[\s\S]*?(?:aiAccess\s*:\s*["']?(?:private|none|deny|confidential)["']?|privacy\s*:\s*["']?(?:confidential|private|locked|secret|机密)["']?|private\s*:\s*true|confidential\s*:\s*true|inkloomEncrypted\s*:\s*true)[\s\S]*?---/i.test(src);
  return Boolean(
    privacy.level === 'confidential' ||
    privacy.level === 'private' ||
    privacy.isEncrypted ||
    privacy.encrypted ||
    rawPrivate,
  );
}

function rewriteVerifiedConflictLine(rawLine = '', {
  claimType = 'quantitative',
  fromValue = '',
  toValue = '',
  strategy = 'unify-to-b',
  otherTitle = '',
  arbCleanName = '',
} = {}) {
  const lineStr = String(rawLine || '');
  const fromStr = String(fromValue || '').trim();
  const toStr = String(toValue || '').trim();

  if (strategy === 'annotate-a-superseded') {
    if (/(?:历史归档口径|历史口径归档|已演进替代|@deprecated-claim)/i.test(lineStr)) {
      return { ok: false, reason: 'already-annotated' };
    }
    const refPart = arbCleanName
      ? `详见 [[${otherTitle}]] 与 [[${arbCleanName}]]`
      : `详见 [[${otherTitle}]]`;
    const suffix = `（历史归档口径：现行基准已演进为 ${toStr}，${refPart}）`;
    const trimmedRight = lineStr.replace(/\s+$/, '');
    const trailingWs = lineStr.slice(trimmedRight.length);
    return {
      ok: true,
      nextLine: `${trimmedRight}${suffix}${trailingWs}`,
    };
  }

  if (!fromStr || !toStr || fromStr === toStr) {
    return { ok: false, reason: 'identical-or-empty-values' };
  }

  if (claimType === 'quantitative') {
    const qParts = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(fromStr);
    if (qParts) {
      const numEsc = escapeRegexLiteral(qParts[1]);
      const unitEsc = qParts[2] ? `\\s*${escapeRegexLiteral(qParts[2].trim())}` : '';
      // Prefer replacing right after a claim cue so unrelated numbers earlier on the line (e.g. "第 2 章") are never touched
      const cueAnchoredRe = new RegExp(
        `((?:设定?为|设置为|定为|固定为|调整为|更新为|不超过|上限为|下限为|等于|为|是|[:：=])\\s*(?:\\*\\*)?)${numEsc}${unitEsc}((?:\\*\\*)?)(?![0-9A-Za-z])`,
      );
      if (cueAnchoredRe.test(lineStr)) {
        return {
          ok: true,
          nextLine: lineStr.replace(cueAnchoredRe, `$1${toStr}$2`),
        };
      }
      const unanchoredRe = new RegExp(`((?:\\*\\*)?)${numEsc}${unitEsc}((?:\\*\\*)?)(?![0-9A-Za-z])`);
      if (unanchoredRe.test(lineStr)) {
        return {
          ok: true,
          nextLine: lineStr.replace(unanchoredRe, `$1${toStr}$2`),
        };
      }
    }
  }

  if (claimType === 'polarity') {
    const modalMatch = /^(必须|强制要求|强制|默认开启|默认启用|原生支持|严禁|禁止|绝不允许|默认关闭|默认禁用|不支持)(.+)$/.exec(fromStr);
    if (modalMatch) {
      const modalEsc = escapeRegexLiteral(modalMatch[1]);
      const predEsc = escapeRegexLiteral(modalMatch[2].trim());
      const polRe = new RegExp(`(?:\\*\\*)?${modalEsc}(?:\\*\\*)?\\s*${predEsc}`);
      if (polRe.test(lineStr)) {
        return {
          ok: true,
          nextLine: lineStr.replace(polRe, toStr),
        };
      }
    }
  }

  const lastIdx = lineStr.lastIndexOf(fromStr);
  if (lastIdx >= 0) {
    return {
      ok: true,
      nextLine: `${lineStr.slice(0, lastIdx)}${toStr}${lineStr.slice(lastIdx + fromStr.length)}`,
    };
  }

  return { ok: false, reason: 'value-pattern-not-found' };
}

function applyVerifiedSingleLineNoteMutation(note, {
  expectedLine = 1,
  expectedExcerpt = '',
  claimType = 'quantitative',
  fromValue = '',
  toValue = '',
  strategy = 'unify-to-b',
  otherTitle = '',
  arbCleanName = '',
} = {}) {
  const fullRaw = String(note?.source || '');
  if (!fullRaw) return { ok: false, reason: 'empty-source' };
  const hasBom = fullRaw.startsWith('\uFEFF');
  const bodyRaw = hasBom ? fullRaw.slice(1) : fullRaw;
  const eol = bodyRaw.includes('\r\n') ? '\r\n' : '\n';
  const lines = bodyRaw.split(/\r?\n/);

  const fm = parseFrontMatter(bodyRaw);
  const minLineIndex = fm.bodyFrom > 0
    ? bodyRaw.slice(0, fm.bodyFrom).split(/\r?\n/).length - 1
    : 0;

  const cleanExpected = String(expectedExcerpt || '').trim();
  let targetIdx = -1;
  const directIdx = Math.max(0, Number(expectedLine || 1) - 1);
  if (
    directIdx >= minLineIndex &&
    directIdx < lines.length &&
    (!cleanExpected || lines[directIdx].trim() === cleanExpected || lines[directIdx].trim().includes(cleanExpected.slice(0, 24)))
  ) {
    targetIdx = directIdx;
  } else if (cleanExpected) {
    for (let idx = Math.max(0, minLineIndex); idx < lines.length; idx++) {
      if (lines[idx].trim() === cleanExpected) {
        targetIdx = idx;
        break;
      }
    }
  }

  if (targetIdx < 0) {
    return { ok: false, reason: 'source-line-drifted' };
  }

  const beforeLine = lines[targetIdx];
  const rw = rewriteVerifiedConflictLine(beforeLine, {
    claimType,
    fromValue,
    toValue,
    strategy,
    otherTitle,
    arbCleanName,
  });
  if (!rw.ok || rw.nextLine === beforeLine) {
    return { ok: false, reason: rw.reason || 'unchanged' };
  }

  const nextLines = [...lines];
  nextLines[targetIdx] = rw.nextLine;
  const nextSource = (hasBom ? '\uFEFF' : '') + nextLines.join(eol);
  return {
    ok: true,
    lineNumber: targetIdx + 1,
    beforeLine,
    afterLine: rw.nextLine,
    previousSource: fullRaw,
    nextSource,
  };
}

export function synthesizeKiwiResolvedArbitrationMarkdown(conflict = {}, {
  existingSource = '',
  strategy = 'unify-to-b',
  strategyLabel = '',
  mutatedPath = '',
  mutatedTitle = '',
  mutatedLine = 1,
  beforeLine = '',
  afterLine = '',
  postFingerprintA = '',
  postFingerprintB = '',
  today = localDate(),
} = {}) {
  const preserved = extractPreservedUserAnnotations(existingSource || '');
  const subj = String(conflict.subject || '核心实体').trim();
  const attr = String(conflict.attribute || '关键属性').trim();
  const titleA = String(conflict.noteACleanTitle || '笔记A').trim();
  const titleB = String(conflict.noteBCleanTitle || '笔记B').trim();
  const pathA = normalizePath(conflict.noteAPath || `${titleA}.md`);
  const pathB = normalizePath(conflict.noteBPath || `${titleB}.md`);
  const fpA = String(postFingerprintA || conflict.fingerprintA || '');
  const fpB = String(postFingerprintB || conflict.fingerprintB || '');
  const kind = String(conflict.contradictionKind || 'quantitative-conflict');
  const resolvedLabel = strategyLabel || (
    strategy === 'unify-to-a'
      ? `统一采纳《${titleA}》口径`
      : strategy === 'annotate-a-superseded'
        ? `保留《${titleA}》原值并标注历史归档口径`
        : `统一采纳《${titleB}》口径`
  );

  const check1 = strategy === 'annotate-a-superseded' ? 'x' : ' ';
  const check2 = strategy === 'unify-to-b' || strategy === 'unify-to-a' ? 'x' : ' ';

  const lines = [
    '---',
    `title: "冲突裁决 · ${subj.replaceAll('"', '\\"')}（${attr.replaceAll('"', '\\"')}）"`,
    'category: wiki-arbitration',
    'kiwi_generated: true',
    'verification: resolved',
    `resolution_strategy: "${strategy}"`,
    `resolved_at: ${today}`,
    'kiwi_mode: "deterministic-grounded"',
    `contradiction_kind: "${kind}"`,
    `contradiction_subject: "${`${subj}::${attr}`.replaceAll('"', '\\"')}"`,
    `source_notes: ["${pathA}", "${pathB}"]`,
    `source_fingerprints: ["${pathA}@${fpA}", "${pathB}@${fpB}"]`,
    `updated: ${today}`,
    'tags: [wiki, arbitration, kiwi-self-check, resolved]',
    '---',
    '',
    `# 冲突裁决 · ${subj}（${attr}）`,
    '',
    `> [!TIP] KIWI 跨笔记冲突已受控裁决闭环 · ${resolvedLabel}（resolved · ${today}）`,
    `> 本裁决已由人工审校确认执行受控回写，源笔记指纹已对齐闭环，人工新增的自定义 \`##\` 批注章节已 100% 无损保留，且支持在知识编译器一键字节级回滚。`,
    '',
    '## 原文逐行对账证据',
    '',
    `- **裁决前口径 A** — [[${titleA}]]（\`${pathA}\` · 第 ${conflict.lineA || 1} 行${conflict.noteADate ? ` · 日期 ${conflict.noteADate}` : ''} · 断言值：**${conflict.valueA || '见摘录'}**）：`,
    `  > ${String(conflict.excerptA || '').replace(/\r?\n/g, ' ').trim()}`,
    `- **裁决前口径 B** — [[${titleB}]]（\`${pathB}\` · 第 ${conflict.lineB || 1} 行${conflict.noteBDate ? ` · 日期 ${conflict.noteBDate}` : ''} · 断言值：**${conflict.valueB || '见摘录'}**）：`,
    `  > ${String(conflict.excerptB || '').replace(/\r?\n/g, ' ').trim()}`,
    '',
    '## 裁决执行与闭环记录',
    '',
    `- **确认策略**：\`${strategy}\`（${resolvedLabel}）`,
    `- **受控回写目标**：[[${mutatedTitle || titleA}]]（\`${normalizePath(mutatedPath || pathA)}\` · 第 ${mutatedLine} 行）`,
    `- **行级变更留痕**：`,
    '```diff',
    `- ${String(beforeLine || '').trim()}`,
    `+ ${String(afterLine || '').trim()}`,
    '```',
    '',
    '## 人工核查与收敛动作清单',
    '',
    `- [${check1}] **方案一（演进替代）**：保留旧文数值并在 [[${titleA}]] 第 ${conflict.lineA || 1} 行旁附注历史归档口径说明。`,
    `- [${check2}] **方案二（口径统一）**：将跨篇分歧统一对齐至确认的权威基准值并同步源指纹。`,
    '- [x] **方案三（闭环归档）**：已完成受控回写并将 `verification` 更新为 `resolved`。',
  ];

  if (preserved) {
    lines.push('', preserved);
  }
  lines.push('');
  return lines.join('\n');
}

export function planKiwiArbitrationResolution(conflict = {}, {
  noteA = null,
  noteB = null,
  existingArbitrationSource = '',
  existingArbitrationId = '',
  strategy = 'unify-to-b',
  today = localDate(),
} = {}) {
  if (!conflict || !noteA || !noteB) {
    return { ok: false, reason: 'missing-notes' };
  }
  if (isNotePrivacyBlocked(noteA) || isNotePrivacyBlocked(noteB)) {
    return { ok: false, reason: 'privacy-blocked' };
  }

  const normalizedStrategy =
    strategy === 'unify-to-a' || strategy === 'annotate-a-superseded'
      ? strategy
      : 'unify-to-b';

  const titleA = String(conflict.noteACleanTitle || cleanDisplayTitle(noteA));
  const titleB = String(conflict.noteBCleanTitle || cleanDisplayTitle(noteB));
  const pathA = normalizePath(conflict.noteAPath || noteA.relativePath || `${titleA}.md`);
  const pathB = normalizePath(conflict.noteBPath || noteB.relativePath || `${titleB}.md`);
  const cleanName = String(
    conflict.cleanName ||
    sanitizeEntityFileStem(`${conflict.subject || '实体'}-${conflict.attribute || '属性'}-冲突裁决`).slice(0, 38),
  );
  const arbTargetPath = normalizePath(conflict.targetPath || `wiki/arbitrations/${cleanName}.md`);
  const claimType = conflict.baseClaimType || (conflict.contradictionKind === 'polarity-conflict' ? 'polarity' : 'quantitative');

  const mutatingNoteA = normalizedStrategy === 'unify-to-b' || normalizedStrategy === 'annotate-a-superseded';
  const targetNote = mutatingNoteA ? noteA : noteB;
  const targetNoteTitle = mutatingNoteA ? titleA : titleB;
  const targetNotePath = mutatingNoteA ? pathA : pathB;
  const otherTitle = mutatingNoteA ? titleB : titleA;
  const expectedLine = mutatingNoteA ? conflict.lineA : conflict.lineB;
  const expectedExcerpt = mutatingNoteA ? conflict.excerptA : conflict.excerptB;
  const fromValue = mutatingNoteA ? conflict.valueA : conflict.valueB;
  const toValue = mutatingNoteA ? conflict.valueB : conflict.valueA;

  const mutation = applyVerifiedSingleLineNoteMutation(targetNote, {
    expectedLine,
    expectedExcerpt,
    claimType,
    fromValue,
    toValue,
    strategy: normalizedStrategy,
    otherTitle,
    arbCleanName: cleanName,
  });

  if (!mutation.ok) {
    return { ok: false, reason: mutation.reason };
  }

  const nextSourceA = mutatingNoteA ? mutation.nextSource : String(noteA.source || '');
  const nextSourceB = mutatingNoteA ? String(noteB.source || '') : mutation.nextSource;
  const postFpA = computeNoteContentFingerprint(nextSourceA);
  const postFpB = computeNoteContentFingerprint(nextSourceB);

  const strategyLabel = normalizedStrategy === 'unify-to-b'
    ? `采纳《${titleB}》口径回写《${titleA}》（${conflict.valueA} → ${conflict.valueB}）`
    : normalizedStrategy === 'annotate-a-superseded'
      ? `保留《${titleA}》原值并附注历史归档口径`
      : `采纳《${titleA}》口径回写《${titleB}》（${conflict.valueB} → ${conflict.valueA}）`;

  const resolvedArbitrationMarkdown = synthesizeKiwiResolvedArbitrationMarkdown(conflict, {
    existingSource: existingArbitrationSource,
    strategy: normalizedStrategy,
    strategyLabel,
    mutatedPath: targetNotePath,
    mutatedTitle: targetNoteTitle,
    mutatedLine: mutation.lineNumber,
    beforeLine: mutation.beforeLine,
    afterLine: mutation.afterLine,
    postFingerprintA: postFpA,
    postFingerprintB: postFpB,
    today,
  });

  const noteDiff = computeLineDiffSummary(mutation.previousSource, mutation.nextSource);
  const arbDiff = computeLineDiffSummary(existingArbitrationSource, resolvedArbitrationMarkdown);
  const combinedPreviewLines = [
    `@@ 源笔记回写：${targetNotePath}（第 ${mutation.lineNumber} 行） @@`,
    `- ${mutation.beforeLine.trim()}`,
    `+ ${mutation.afterLine.trim()}`,
    `@@ 裁决单闭环：${arbTargetPath}（verification: resolved） @@`,
    ...arbDiff.previewLines.slice(0, 8),
  ];

  return {
    ok: true,
    strategy: normalizedStrategy,
    strategyLabel,
    mutatedNoteId: targetNote.id || '',
    mutatedNoteTitle: targetNoteTitle,
    mutatedNotePath: targetNotePath,
    mutatedLine: mutation.lineNumber,
    beforeLine: mutation.beforeLine,
    afterLine: mutation.afterLine,
    previousNoteSource: mutation.previousSource,
    nextNoteSource: mutation.nextSource,
    arbitrationTargetPath: arbTargetPath,
    arbitrationFolder: 'wiki/arbitrations',
    arbitrationCleanName: cleanName,
    arbitrationNoteId: existingArbitrationId || '',
    previousArbitrationSource: existingArbitrationSource,
    resolvedArbitrationMarkdown,
    postFingerprintA: postFpA,
    postFingerprintB: postFpB,
    diff: {
      addedLines: noteDiff.addedLines + arbDiff.addedLines,
      removedLines: noteDiff.removedLines + arbDiff.removedLines,
      previewLines: combinedPreviewLines,
    },
  };
}

export function buildKiwiArbitrationResolutionBundle(conflict = {}, {
  noteA = null,
  noteB = null,
  existingArbitrationSource = '',
  existingArbitrationId = '',
  today = localDate(),
} = {}) {
  const strategies = {};
  for (const st of ['unify-to-b', 'annotate-a-superseded', 'unify-to-a']) {
    const plan = planKiwiArbitrationResolution(conflict, {
      noteA,
      noteB,
      existingArbitrationSource,
      existingArbitrationId,
      strategy: st,
      today,
    });
    if (plan.ok) {
      strategies[st] = plan;
    }
  }
  const defaultStrategy = conflict?.isStaleSupersession && strategies['annotate-a-superseded']
    ? 'unify-to-b'
    : (strategies['unify-to-b'] ? 'unify-to-b' : Object.keys(strategies)[0] || '');
  return {
    defaultStrategy,
    strategies,
    hasValidResolution: Object.keys(strategies).length > 0,
  };
}

export function scanPendingKiwiArbitrationMemos(publicNotes = [], {
  maxFindings = 6,
  today = localDate(),
} = {}) {
  const realPublic = (publicNotes || []).filter(n => n && !n.ghost && n.exists !== false && !isNotePrivacyBlocked(n));
  if (realPublic.length < 2) return [];

  const noteByPathLower = new Map();
  for (const n of realPublic) {
    noteByPathLower.set(normalizePath(n.relativePath || n.name || '').toLocaleLowerCase(), n);
  }

  const pendingItems = [];
  for (const arbNote of realPublic) {
    const rel = normalizePath(arbNote.relativePath || '').toLocaleLowerCase();
    if (!rel.startsWith('wiki/arbitrations/')) continue;
    const raw = String(arbNote.source || '');
    const fm = parseFrontMatter(raw.slice(raw.startsWith('\uFEFF') ? 1 : 0));
    const verification = readFrontMatterScalar(fm, 'verification').toLocaleLowerCase();
    if (verification !== 'pending-human-review') continue;

    const srcPaths = readFrontMatterList(fm, 'source_notes');
    if (srcPaths.length < 2) continue;
    const noteA = noteByPathLower.get(normalizePath(srcPaths[0]).toLocaleLowerCase());
    const noteB = noteByPathLower.get(normalizePath(srcPaths[1]).toLocaleLowerCase());
    if (!noteA || !noteB) continue; // Missing or became private/confidential -> strictly skip

    const subjAttrRaw = readFrontMatterScalar(fm, 'contradiction_subject');
    const pairConflicts = scanKiwiCrossNoteContradictions([noteA, noteB], {
      maxFindings: 16,
      includeTutorialNotes: true,
      ignoreExistingArbitrations: true,
    });
    const cleanStem = normalizePath(arbNote.relativePath || '').split('/').pop()?.replace(/\.(md|markdown)$/i, '') || '';
    const matchedConflict =
      pairConflicts.find(c => c.contradictionSubjectKey.toLocaleLowerCase() === subjAttrRaw.toLocaleLowerCase()) ||
      pairConflicts[0];
    if (!matchedConflict) continue;

    const enrichedConflict = {
      ...matchedConflict,
      cleanName: cleanStem || matchedConflict.cleanName,
      targetPath: normalizePath(arbNote.relativePath || matchedConflict.targetPath),
      folder: 'wiki/arbitrations',
    };
    const bundle = buildKiwiArbitrationResolutionBundle(enrichedConflict, {
      noteA,
      noteB,
      existingArbitrationSource: raw,
      existingArbitrationId: arbNote.id || '',
      today,
    });
    if (!bundle.hasValidResolution) continue;

    pendingItems.push({
      arbitrationNoteId: arbNote.id || '',
      arbitrationPath: enrichedConflict.targetPath,
      cleanName: enrichedConflict.cleanName,
      conflict: enrichedConflict,
      defaultStrategy: bundle.defaultStrategy,
      strategies: bundle.strategies,
    });
    if (pendingItems.length >= Math.max(1, maxFindings)) break;
  }

  return pendingItems;
}

export function planKiwiEvolutionCycle(notes = [], {
  rawFiles = [],
  rulesConfig = defaultWikiRulesConfig(),
  versions = new Map(),
  today = localDate(),
  maxActionsPerKind = 6,
  minOrphanCosine = 0.24,
} = {}) {
  const realNotes = (notes || []).filter(n => n && n.exists !== false && !n.ghost);
  const publicNotes = [];
  let skippedPrivateCount = 0;

  for (const note of realNotes) {
    const privacy = getNotePrivacyState(note);
    const src = String(note.source || '');
    const rawPrivate = /^---[\s\S]*?(?:aiAccess\s*:\s*["']?(?:private|none|deny|confidential)["']?|privacy\s*:\s*["']?(?:confidential|private|locked|secret|机密)["']?|inkloomEncrypted\s*:\s*true)[\s\S]*?---/i.test(src);
    if (privacy.level === 'confidential' || privacy.level === 'private' || privacy.isEncrypted || privacy.encrypted || rawPrivate) {
      skippedPrivateCount += 1;
      continue;
    }
    publicNotes.push(note);
  }

  // Track genuinely present raw/ files so synthetic starter samples are NEVER auto-ingested
  const realRawPaths = new Set();
  for (const rf of Array.isArray(rawFiles) ? rawFiles : []) {
    const rel = normalizePath(rf?.relativePath || (rf?.name ? `raw/${rf.name}` : '')).toLocaleLowerCase();
    if (rel) realRawPaths.add(rel);
  }
  for (const n of publicNotes) {
    const rel = normalizePath(n?.relativePath || '').toLocaleLowerCase();
    if (rel.startsWith('raw/')) realRawPaths.add(rel);
  }

  const compilerState = runKarpathyWikiCompiler(publicNotes, {
    rulesConfig,
    rawFiles,
    today,
  });
  const doctorReport = diagnoseVaultHealth(publicNotes, { versions });

  const actions = [];

  // 1. Un-ingested or modified REAL raw/ documents -> self-write wiki/sources/
  const realPendingRawDocs = (compilerState.wikiLint?.pendingRawDocs || []).filter(pDoc =>
    realRawPaths.has(normalizePath(pDoc.relativePath).toLocaleLowerCase()),
  );
  for (const pDoc of realPendingRawDocs.slice(0, maxActionsPerKind)) {
    const rawHit = (compilerState.rawDocuments || []).find(d => d.relativePath === pDoc.relativePath);
    if (!rawHit || !rawHit.sourcePage) continue;
    const sp = rawHit.sourcePage;
    const targetPath = normalizePath(sp.relativePath || sp.targetPath || `${sp.folder || 'wiki/sources'}/${sp.cleanName}.md`);
    const existingSummary = publicNotes.find(n => normalizePath(n.relativePath) === targetPath);
    const entityList = Array.isArray(rawHit.entityPages) ? rawHit.entityPages : [];
    actions.push({
      id: `ingest-raw:${pDoc.relativePath}`,
      kind: 'ingest-raw',
      safeAutoApply: true,
      badge: '新资料自写百科',
      badgeTone: 'amber',
      title: `摄取原始资料《${pDoc.title}》→ 生成 ${targetPath}`,
      targetPath,
      folder: sp.folder || 'wiki/sources',
      cleanName: sp.cleanName,
      sourcePath: pDoc.relativePath,
      reason: `检测到 ${pDoc.relativePath} 尚未同步至 wiki/sources/（含 ${entityList.length} 张关联概念页）。`,
      previousSource: existingSummary?.source || '',
      nextSource: sp.markdown,
      entityPages: entityList.map(ep => ({
        cleanName: ep.cleanName,
        folder: ep.folder || 'wiki/entities',
        targetPath: normalizePath(ep.relativePath || ep.targetPath || `wiki/entities/${ep.cleanName}.md`),
        markdown: ep.markdown,
      })),
      diff: computeLineDiffSummary(existingSummary?.source || '', sp.markdown),
    });
  }

  // 2. Invalidated wiki/ pages -> lossless incremental recompute preserving user ## annotations
  for (const inv of (compilerState.wikiLint?.invalidatedWikiPages || []).slice(0, maxActionsPerKind)) {
    const existingNote = publicNotes.find(n => n.id === inv.wikiId || normalizePath(n.relativePath) === normalizePath(inv.wikiPath));
    let recomputed;
    if (inv.category === 'wiki-causal-bridge' && existingNote) {
      const fm = parseFrontMatter(existingNote.source || '');
      const srcList = readFrontMatterList(fm, 'source_notes');
      const pivotTerm = readFrontMatterScalar(fm, 'bridge_pivot') || String(inv.cleanName || '核心机制').trim();
      const noteA = srcList[0] ? publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(srcList[0]).toLocaleLowerCase()) : null;
      const noteB = srcList[1] ? publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(srcList[1]).toLocaleLowerCase()) : null;
      if (noteA && noteB) {
        const srcA = String(noteA.source || '');
        const srcB = String(noteB.source || '');
        const fmA = parseFrontMatter(srcA.slice(srcA.startsWith('\uFEFF') ? 1 : 0));
        const fmB = parseFrontMatter(srcB.slice(srcB.startsWith('\uFEFF') ? 1 : 0));
        const evA = pickBestCausalEvidenceLine(nonCodeLineRanges(srcA, fmA.bodyFrom), [pivotTerm]) || { line: 1, text: extractFirstGroundedProse(srcA.slice(fmA.bodyFrom)) };
        const evB = pickBestCausalEvidenceLine(nonCodeLineRanges(srcB, fmB.bodyFrom), [pivotTerm]) || { line: 1, text: extractFirstGroundedProse(srcB.slice(fmB.bodyFrom)) };
        const cleanFileStem = normalizePath(inv.wikiPath).split('/').pop().replace(/\.(md|markdown)$/i, '');
        const nextBridgeMd = synthesizeKiwiCausalBridgeMarkdown({
          pivotTerm,
          sharedAnchors: [pivotTerm],
          cosine: Number(fm.metadata?.cosine_score || 0.35),
          noteACleanTitle: cleanDisplayTitle(noteA),
          noteAPath: normalizePath(noteA.relativePath),
          fingerprintA: computeNoteContentFingerprint(srcA),
          lineA: evA.line || 1,
          excerptA: evA.text || '',
          islandASize: 1,
          islandATitles: [cleanDisplayTitle(noteA)],
          noteBCleanTitle: cleanDisplayTitle(noteB),
          noteBPath: normalizePath(noteB.relativePath),
          fingerprintB: computeNoteContentFingerprint(srcB),
          lineB: evB.line || 1,
          excerptB: evB.text || '',
          islandBSize: 1,
          islandBTitles: [cleanDisplayTitle(noteB)],
          cleanName: cleanFileStem,
          targetPath: normalizePath(inv.wikiPath),
        }, {
          existingSource: existingNote.source || '',
          today,
        });
        recomputed = {
          folder: 'wiki/bridges',
          cleanName: cleanFileStem,
          preservedAnnotations: Boolean(extractPreservedUserAnnotations(existingNote.source || '')),
          markdown: nextBridgeMd,
        };
      }
    } else if (inv.category === 'wiki-arbitration' && existingNote) {
      const fm = parseFrontMatter(existingNote.source || '');
      const srcList = readFrontMatterList(fm, 'source_notes');
      const subjRaw = readFrontMatterScalar(fm, 'contradiction_subject') || '核心概念::关键口径';
      const kindRaw = readFrontMatterScalar(fm, 'contradiction_kind') || 'quantitative-conflict';
      const [subjPart, attrPart] = subjRaw.includes('::') ? subjRaw.split('::') : [subjRaw, '关键口径'];
      const noteA = srcList[0] ? publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(srcList[0]).toLocaleLowerCase()) : null;
      const noteB = srcList[1] ? publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(srcList[1]).toLocaleLowerCase()) : null;
      if (noteA && noteB) {
        const claimsA = extractStructuredClaimsFromNote(noteA);
        const claimsB = extractStructuredClaimsFromNote(noteB);
        const hitA = claimsA.find(c => c.subjectKey === subjPart.trim().toLocaleLowerCase() && c.attrKey === attrPart.trim().toLocaleLowerCase()) || claimsA[0];
        const hitB = claimsB.find(c => c.subjectKey === subjPart.trim().toLocaleLowerCase() && c.attrKey === attrPart.trim().toLocaleLowerCase()) || claimsB[0];
        const cleanFileStem = normalizePath(inv.wikiPath).split('/').pop().replace(/\.(md|markdown)$/i, '');
        const nextArbMd = synthesizeKiwiContradictionArbitrationMarkdown({
          contradictionKind: kindRaw,
          kindLabel: kindRaw === 'stale-claim-conflict' ? '新旧口径演进待归档' : '跨篇口径冲突',
          isStaleSupersession: kindRaw === 'stale-claim-conflict',
          subject: subjPart.trim(),
          attribute: attrPart.trim(),
          noteACleanTitle: cleanDisplayTitle(noteA),
          noteAPath: normalizePath(noteA.relativePath),
          fingerprintA: computeNoteContentFingerprint(noteA.source || ''),
          noteADate: hitA?.noteDate || '',
          lineA: hitA?.line || 1,
          valueA: hitA?.valueDisplay || '见原文',
          excerptA: hitA?.snippet || extractFirstGroundedProse(String(noteA.source || '')),
          noteBCleanTitle: cleanDisplayTitle(noteB),
          noteBPath: normalizePath(noteB.relativePath),
          fingerprintB: computeNoteContentFingerprint(noteB.source || ''),
          noteBDate: hitB?.noteDate || '',
          lineB: hitB?.line || 1,
          valueB: hitB?.valueDisplay || '见原文',
          excerptB: hitB?.snippet || extractFirstGroundedProse(String(noteB.source || '')),
        }, {
          existingSource: existingNote.source || '',
          today,
        });
        recomputed = {
          folder: 'wiki/arbitrations',
          cleanName: cleanFileStem,
          preservedAnnotations: Boolean(extractPreservedUserAnnotations(existingNote.source || '')),
          markdown: nextArbMd,
        };
      }
    }
    if (!recomputed) {
      recomputed = recomputeInvalidatedWikiPage(
        inv,
        publicNotes,
        compilerState.rawDocuments || [],
        compilerState.clusters || [],
        compilerState.tensions || [],
        rulesConfig,
        today,
      );
    }
    actions.push({
      id: `recompute-wiki:${inv.wikiPath}`,
      kind: 'recompute-stale-wiki',
      safeAutoApply: true,
      badge: '失效百科自愈',
      badgeTone: 'rose',
      title: `无损增量重算《${inv.wikiTitle}》（100% 保留人工批注节）`,
      targetPath: normalizePath(inv.wikiPath),
      noteId: existingNote?.id || inv.wikiId || '',
      folder: recomputed.folder || inv.folder || 'wiki/topics',
      cleanName: recomputed.cleanName,
      preservedAnnotations: Boolean(recomputed.preservedAnnotations),
      reason: inv.reason || '上游源笔记或原始资料指纹已变更，需刷新溯源快照。',
      previousSource: existingNote?.source || '',
      nextSource: recomputed.markdown,
      diff: computeLineDiffSummary(existingNote?.source || '', recomputed.markdown),
    });
  }

  // 3. Broken [[Concept]] WikiLinks -> KIWI grounded concept entity stub self-writing
  const brokenConcepts = scanUnresolvedBrokenLinks(publicNotes, realNotes);
  for (const item of brokenConcepts.slice(0, maxActionsPerKind)) {
    const existingEntity = publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === item.targetWikiPath.toLocaleLowerCase());
    const stubMarkdown = synthesizeKiwiConceptStubMarkdown(item.conceptName, item.callers, {
      existingSource: existingEntity?.source || '',
      today,
    });
    actions.push({
      id: `heal-broken-link:${item.conceptKey}`,
      kind: 'heal-broken-link',
      safeAutoApply: true,
      badge: '断链概念自写',
      badgeTone: 'teal',
      conceptName: item.conceptName,
      callerCount: item.callers.length,
      callers: item.callers,
      title: `自写断链概念卡《${item.conceptName}》（闭合 ${item.callers.length} 处 [[${item.conceptName}]] 引用）`,
      targetPath: item.targetWikiPath,
      folder: 'wiki/entities',
      cleanName: item.conceptName,
      reason: `被 ${item.callers.map(c => `《${c.cleanTitle}》`).join('、')} 显式双链引用但尚未建卡。`,
      previousSource: existingEntity?.source || '',
      nextSource: stubMarkdown,
      diff: computeLineDiffSummary(existingEntity?.source || '', stubMarkdown),
    });
  }

  // 4. Grounded Orphan Weaving -> bidirectional backlink injection into ## 关联脉络
  const orphanWeaves = discoverGroundedOrphanWeaves(publicNotes, {
    versions,
    minCosine: minOrphanCosine,
  });
  for (const w of orphanWeaves.slice(0, maxActionsPerKind)) {
    actions.push({
      id: `weave-orphan:${w.orphanId}`,
      kind: 'weave-orphan',
      safeAutoApply: true,
      badge: '孤岛双链反哺',
      badgeTone: 'indigo',
      noteId: w.orphanId,
      version: w.version,
      targetPath: w.orphanPath,
      hubTitle: w.hubCleanTitle,
      score: w.score,
      title: `织入孤岛笔记《${w.orphanCleanTitle}》──► [[${w.hubCleanTitle}]]`,
      reason: `${w.reason}（关联评分 ${w.score.toFixed(2)}）`,
      previousSource: w.previousSource,
      nextSource: w.nextSource,
      diff: w.diff,
    });
  }

  // 5. Cross-note dialectical tensions -> structured boundary section in wiki/
  for (const t of (compilerState.tensions || []).slice(0, Math.min(3, maxActionsPerKind))) {
    const cleanTopic = sanitizeEntityFileStem(`${t.noteATitle}与${t.noteBTitle}边界辨析`).slice(0, 36);
    const targetWikiPath = `wiki/${cleanTopic}.md`;
    const existingWiki = publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === targetWikiPath.toLocaleLowerCase());
    const nextMd = appendDialecticalTensionToWikiMarkdown(existingWiki?.source || '', t, today);
    actions.push({
      id: `resolve-tension:${t.id || cleanTopic}`,
      kind: 'resolve-tension',
      safeAutoApply: false, // Requires human review or explicit click since conceptual tension framing is interpretive
      badge: '跨篇张力辨析',
      badgeTone: 'amber',
      title: `跨篇矛盾辨析：《${t.noteATitle}》⚡《${t.noteBTitle}》`,
      targetPath: targetWikiPath,
      folder: 'wiki',
      cleanName: cleanTopic,
      tension: t,
      reason: t.summary || `${t.kindLabel || '跨篇表述差异'}（极性反差 ${t.polarityDelta ?? '显著'}）`,
      previousSource: existingWiki?.source || '',
      nextSource: nextMd,
      diff: computeLineDiffSummary(existingWiki?.source || '', nextMd),
    });
  }

  // 6. KIWI Knowledge Internalization -> Grounded FSRS-5 Concept Flashcards into wiki/flashcards-deck.md
  const flashcardCandidates = discoverKiwiFlashcardDistillations(publicNotes, realNotes, {
    today,
    maxNewCards: Math.max(8, maxActionsPerKind * 2),
  });
  if (flashcardCandidates.length > 0) {
    const targetDeckPath = 'wiki/flashcards-deck.md';
    const existingDeck = publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === targetDeckPath);
    const nextDeckMd = synthesizeKiwiFlashcardsDeckMarkdown(existingDeck?.source || '', flashcardCandidates, {
      today,
      modeTag: 'deterministic-grounded',
    });
    actions.push({
      id: `distill-kiwi-flashcards:${targetDeckPath}`,
      kind: 'distill-kiwi-flashcards',
      safeAutoApply: true,
      badge: '概念闪卡内化',
      badgeTone: 'amber',
      title: `提炼 ${flashcardCandidates.length} 张有据概念闪卡 → 写入 ${targetDeckPath}（FSRS-5 排程）`,
      targetPath: targetDeckPath,
      noteId: existingDeck?.id || '',
      folder: 'wiki',
      cleanName: 'flashcards-deck',
      newCardCount: flashcardCandidates.length,
      candidateCards: flashcardCandidates,
      reason: `从公开双链百科与概念定义中识别出 ${flashcardCandidates.length} 个尚未建卡的核心概念（含 ${flashcardCandidates.slice(0, 3).map(c => `「${c.term}」`).join('、')}），均附原始 [[双链出处]]。`,
      previousSource: existingDeck?.source || '',
      nextSource: nextDeckMd,
      diff: computeLineDiffSummary(existingDeck?.source || '', nextDeckMd),
    });
  }

  // 7. KIWI Graph Reasoning Bridge -> Cross-Island Implicit Causal Chain Synthesis into wiki/bridges/<slug>.md
  const causalBridges = discoverKiwiCausalBridges(publicNotes, {
    maxBridges: maxActionsPerKind,
  });
  for (const br of causalBridges) {
    const existingBridge = publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === br.targetPath.toLocaleLowerCase());
    const bridgeMd = synthesizeKiwiCausalBridgeMarkdown(br, {
      existingSource: existingBridge?.source || '',
      today,
    });
    actions.push({
      id: `weave-kiwi-causal-bridge:${br.cleanName}`,
      kind: 'weave-kiwi-causal-bridge',
      safeAutoApply: true,
      badge: '跨孤岛推理桥',
      badgeTone: 'indigo',
      title: `架设跨孤岛因果推理桥《${br.pivotTerm}》（贯通《${br.noteACleanTitle}》⇄《${br.noteBCleanTitle}》）`,
      targetPath: br.targetPath,
      noteId: existingBridge?.id || '',
      folder: 'wiki/bridges',
      cleanName: br.cleanName,
      pivotTerm: br.pivotTerm,
      bridge: br,
      reason: br.reason,
      previousSource: existingBridge?.source || '',
      nextSource: bridgeMd,
      diff: computeLineDiffSummary(existingBridge?.source || '', bridgeMd),
    });
  }

  // 8. KIWI Self-Checking Arbitrator (ALGO-009) -> Cross-Note Implicit Contradictions & Stale Claims into wiki/arbitrations/<slug>.md
  const contradictions = scanKiwiCrossNoteContradictions(publicNotes, {
    maxFindings: maxActionsPerKind,
  });
  for (const cf of contradictions) {
    const existingArb = publicNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === cf.targetPath.toLocaleLowerCase());
    const arbMd = synthesizeKiwiContradictionArbitrationMarkdown(cf, {
      existingSource: existingArb?.source || '',
      today,
    });
    const srcNoteA = publicNotes.find(n => n.id === cf.noteAId || normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(cf.noteAPath).toLocaleLowerCase());
    const srcNoteB = publicNotes.find(n => n.id === cf.noteBId || normalizePath(n.relativePath).toLocaleLowerCase() === normalizePath(cf.noteBPath).toLocaleLowerCase());
    const resolutionBundle = buildKiwiArbitrationResolutionBundle(cf, {
      noteA: srcNoteA || null,
      noteB: srcNoteB || null,
      existingArbitrationSource: existingArb?.source || '',
      existingArbitrationId: existingArb?.id || '',
      today,
    });
    actions.push({
      id: `arbitrate-kiwi-contradiction:${cf.cleanName}`,
      kind: 'arbitrate-kiwi-contradiction',
      safeAutoApply: false, // Requires explicit user review/confirmation before writing conflict arbitration memo
      badge: cf.isStaleSupersession ? '过期口径自检' : '跨篇冲突裁决',
      badgeTone: 'rose',
      title: `冲突自检对账《${cf.subject}·${cf.attribute}》（《${cf.noteACleanTitle}》⚡《${cf.noteBCleanTitle}》）`,
      targetPath: cf.targetPath,
      noteId: existingArb?.id || '',
      folder: 'wiki/arbitrations',
      cleanName: cf.cleanName,
      conflict: cf,
      resolutionBundle,
      reason: cf.summary,
      previousSource: existingArb?.source || '',
      nextSource: arbMd,
      diff: computeLineDiffSummary(existingArb?.source || '', arbMd),
    });
  }

  // 9. KIWI Controlled Arbitration-to-Source Diff Resolution (ALGO-011) -> Close pending wiki/arbitrations/*.md memos
  const pendingArbitrations = scanPendingKiwiArbitrationMemos(publicNotes, {
    maxFindings: maxActionsPerKind,
    today,
  });
  for (const pa of pendingArbitrations) {
    const cf = pa.conflict;
    const defPlan = pa.strategies[pa.defaultStrategy] || Object.values(pa.strategies)[0];
    if (!defPlan) continue;
    actions.push({
      id: `resolve-kiwi-arbitration:${pa.cleanName}`,
      kind: 'resolve-kiwi-arbitration',
      safeAutoApply: false, // Never silently mutates source notes without explicit strategy confirmation
      badge: '待裁决回写闭环',
      badgeTone: 'amber',
      title: `受控裁决回写《${cf.subject}·${cf.attribute}》（闭环《${pa.cleanName}》）`,
      targetPath: pa.arbitrationPath,
      noteId: pa.arbitrationNoteId,
      folder: 'wiki/arbitrations',
      cleanName: pa.cleanName,
      conflict: cf,
      defaultStrategy: pa.defaultStrategy,
      resolutionBundle: {
        defaultStrategy: pa.defaultStrategy,
        strategies: pa.strategies,
        hasValidResolution: true,
      },
      reason: `待审裁决单 \`${pa.arbitrationPath}\` 尚未闭环；确认策略后将受控更新源笔记并将裁决单标记为 resolved`,
      previousSource: defPlan.previousArbitrationSource || '',
      nextSource: defPlan.resolvedArbitrationMarkdown,
      diff: defPlan.diff,
    });
  }

  // 10. KIWI Skill Method-Card Auto-Distillation & Stale Skill Self-Healing (ALGO-013)
  const skillEvolution = scanKiwiSkillEvolutionCandidates(publicNotes, realNotes, {
    clusters: compilerState.clusters || [],
    versions,
    maxCandidates: maxActionsPerKind,
    today,
  });

  for (const staleSk of skillEvolution.staleSkills) {
    actions.push({
      id: `recompute-kiwi-skill:${staleSk.targetPath}`,
      kind: 'recompute-kiwi-skill',
      safeAutoApply: true,
      badge: '过期方法卡自愈',
      badgeTone: 'teal',
      title: `无损重算个人方法卡《${staleSk.skillTitle}》（上游 ${staleSk.driftedCount} 篇源笔记已演进）`,
      targetPath: staleSk.targetPath,
      noteId: staleSk.noteId,
      folder: staleSk.folder || 'skills',
      cleanName: staleSk.cleanName,
      preservedAnnotations: staleSk.preservedAnnotations,
      sourceNotes: (staleSk.sourceNotes || []).map(n => ({
        id: n.id,
        title: cleanDisplayTitle(n),
        relativePath: normalizePath(n.relativePath),
      })),
      reason: `来源笔记${staleSk.driftedTitles.length ? `《${staleSk.driftedTitles.slice(0, 2).join('》《')}》` : ''}指纹已更新；将同步升级 Skill 步骤与哈希锚点${staleSk.preservedAnnotations ? '（完整保留个人实战批注）' : ''}`,
      previousSource: staleSk.previousSource || '',
      nextSource: staleSk.nextSource,
      diff: computeLineDiffSummary(staleSk.previousSource || '', staleSk.nextSource),
    });
  }

  for (const candSk of skillEvolution.newSkillCandidates) {
    actions.push({
      id: `distill-kiwi-skill:${candSk.targetPath}`,
      kind: 'distill-kiwi-skill',
      safeAutoApply: true,
      badge: '方法卡内化',
      badgeTone: 'indigo',
      title: `从${candSk.kind === 'qa-wiki-to-skill' ? '循证问答专页' : '成熟专题簇'}内化《${candSk.skillTitle}》`,
      targetPath: candSk.targetPath,
      noteId: '',
      folder: 'skills',
      cleanName: candSk.cleanName,
      topicName: candSk.topic,
      sourceNotes: (candSk.sourceNotes || []).map(n => ({
        id: n.id,
        title: cleanDisplayTitle(n),
        relativePath: normalizePath(n.relativePath),
      })),
      reason: candSk.reason,
      previousSource: '',
      nextSource: candSk.markdown,
      diff: computeLineDiffSummary('', candSk.markdown),
    });
  }

  const safeActionCount = actions.filter(a => a.safeAutoApply).length;
  const existingLedger = realNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === 'wiki/evolution-ledger.md');
  const existingFsrsLogNote = realNotes.find(n => normalizePath(n.relativePath).toLocaleLowerCase() === 'wiki/fsrs-review-log.md');
  const parsedFsrsLog = parseFsrsReviewLog(existingFsrsLogNote?.source || '');

  return {
    status: 'ready',
    generatedAt: new Date().toISOString(),
    today,
    stats: {
      totalNotes: realNotes.length,
      inspectedNotes: publicNotes.length,
      skippedPrivateCount,
      healthScore: doctorReport.healthScore ?? 100,
      totalActions: actions.length,
      safeActionCount,
      pendingRawCount: realPendingRawDocs.length,
      invalidatedWikiCount: (compilerState.wikiLint?.invalidatedWikiPages || []).length,
      brokenConceptCount: brokenConcepts.length,
      orphanWeaveCount: orphanWeaves.length,
      causalBridgeCount: causalBridges.length,
      contradictionCount: contradictions.length,
      pendingArbitrationCount: pendingArbitrations.length,
      tensionCount: (compilerState.tensions || []).length,
      flashcardDistillCount: flashcardCandidates.length,
      skillEvolutionCount: skillEvolution.staleSkills.length + skillEvolution.newSkillCandidates.length,
      fsrsReviewCount: parsedFsrsLog.entries.length,
      fsrsCustomWeightsActive: isCustomFsrsWeights(parsedFsrsLog.optimizedWeights),
    },
    actions,
    indexMarkdown: compilerState.indexMarkdown,
    logMarkdown: compilerState.logMarkdown,
    existingLedgerMarkdown: existingLedger?.source || '',
  };
}

export function createKiwiRollbackBatch({
  batchId = `kiwi-${Date.now().toString(36)}`,
  createdAt = new Date().toISOString(),
  modelUsed = 'deterministic-grounded',
  entries = [],
} = {}) {
  return {
    batchId,
    createdAt,
    modelUsed,
    entries: entries.map(e => ({
      relativePath: normalizePath(e.relativePath),
      noteId: e.noteId || '',
      folder: e.folder || '',
      cleanName: e.cleanName || '',
      actionKind: e.actionKind || '',
      existedBefore: Boolean(e.existedBefore),
      previousSource: String(e.previousSource || ''),
      previousFingerprint: computeNoteContentFingerprint(e.previousSource || ''),
      appliedFingerprint: computeNoteContentFingerprint(e.appliedSource || ''),
    })),
  };
}

export function appendKiwiEvolutionLedgerMarkdown(existingSource = '', {
  batchId = '',
  timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19),
  modelUsed = '确定性有据规则引擎 (deterministic-grounded)',
  healthBefore = 100,
  appliedActions = [],
  skippedPrivateCount = 0,
  isRollback = false,
} = {}) {
  const header = [
    '---',
    'title: "KIWI 自进化演进总账"',
    'category: wiki-evolution-ledger',
    `updated: ${timestamp.slice(0, 10)}`,
    'tags: [wiki, kiwi, evolution-ledger]',
    '---',
    '',
    '# KIWI 自写 · 自检 · 自进化演进总账 (wiki/evolution-ledger.md)',
    '',
    '> 记录每一次 KIWI 自检巡航、断链概念桩自写、失效百科无损重算、孤岛双链反哺及一键回滚的完整可追溯账本。所有标记为 `aiAccess: private` 或加密的私密笔记均被严格排除在外。',
    '',
    '## 演进记录流水',
    '',
  ].join('\n');

  let base = String(existingSource || '').trim();
  if (!base || !base.includes('## 演进记录流水')) {
    base = header;
  }

  const titleVerb = isRollback ? '↩ 回滚撤销自进化批次' : '⚡ 执行 KIWI 自进化批次';
  const bulletLines = (appliedActions || []).map(a =>
    `- **[${a.badge || a.kind}]** \`${normalizePath(a.targetPath || a.relativePath)}\` — ${a.title || a.summary || '已完成更新'}`,
  );

  const entryBlock = [
    `### ${timestamp} · ${titleVerb} (\`${batchId || 'manual'}\`)`,
    '',
    `- **驱动引擎**：${modelUsed}`,
    `- **执行前健康度**：${healthBefore} 分 · **变更项数**：${appliedActions.length} 项 · **隐私隔离跳过**：${skippedPrivateCount} 篇`,
    ...(bulletLines.length ? bulletLines : ['- 本轮无文件变更。']),
    '',
  ].join('\n');

  return base.trimEnd() + '\n\n' + entryBlock;
}
