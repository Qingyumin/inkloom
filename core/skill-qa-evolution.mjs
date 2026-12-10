import { stringify } from '../app/node_modules/yaml/browser/index.js';
import {
  extractWikiLinks,
  localDate,
  parseFrontMatter,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { computeEmbedding, cosineSimilarity } from './ai-retrieval.mjs';
import { noteReference } from './research-notes.mjs';
import { evaluateSkillNote, normalizeSkillSlug } from './ai-skills.mjs';
import {
  computeNoteContentFingerprint,
  extractPreservedUserAnnotations,
  getNotePrivacyState,
} from './karpathy-wiki-chronicle.mjs';

const SYSTEM_WIKI_PATHS = new Set([
  'wiki/index.md',
  'wiki/log.md',
  'wiki/rules.md',
  'wiki/evolution-ledger.md',
  'wiki/flashcards-deck.md',
  'wiki/fsrs-review-log.md',
]);

const STANDARD_SKILL_SECTIONS = new Set([
  '适用场景与说明',
  '来源依据',
  '执行步骤',
  '约束与失败边界',
  '评测用例',
]);

function normalizePath(p = '') {
  return String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function sanitizeFileStem(raw = '') {
  const cleaned = stripNumericPrefix(String(raw || '').trim())
    .replace(/[\\/:*?"<>|#^\[\]]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^-+|-+$/g, '')
    .trim();
  return cleaned || '未命名主题';
}

function cleanDisplayTitle(note) {
  const raw = String(note?.cleanTitle || note?.title || note?.stem || note?.name || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return stripNumericPrefix(raw) || raw || '未命名笔记';
}

export function isNotePrivacyRestrictedForEvolution(noteOrSource) {
  if (!noteOrSource) return false;
  const src = typeof noteOrSource === 'string'
    ? noteOrSource
    : String(noteOrSource?.source || '');
  const privacy = getNotePrivacyState(noteOrSource);
  const rawPrivate = /^---[\s\S]*?(?:aiAccess\s*:\s*["']?(?:private|none|deny|confidential)["']?|privacy\s*:\s*["']?(?:confidential|private|locked|secret|机密)["']?|private\s*:\s*true|confidential\s*:\s*true|inkloomEncrypted\s*:\s*true)[\s\S]*?---/i.test(src);
  const bodyTagPrivate = /(?:^|\s)#(?:private|confidential|机密|私密)(?=$|\s|[，。！？、])/m.test(src);
  return Boolean(
    privacy.level === 'confidential' ||
    privacy.level === 'private' ||
    privacy.isEncrypted ||
    privacy.encrypted ||
    rawPrivate ||
    bodyTagPrivate,
  );
}

/* ============================================================================
 * 1. Revision Trajectory Recording & Preference Distillation (ALGO-013 Part A)
 * ========================================================================== */

function extractLexicalTokens(text = '') {
  const cleaned = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, ' $1 $2 ');
  const tokens = [];
  for (const m of cleaned.matchAll(/[\u4e00-\u9fa5]{2,8}|[A-Za-z][A-Za-z0-9_-]{2,24}/g)) {
    const tok = m[0].trim();
    if (tok.length >= 2) tokens.push(tok);
  }
  return tokens;
}

export function recordRevisionTrajectoryEvent(existingLedger = [], {
  noteId = '',
  noteTitle = '',
  relativePath = '',
  noteSourceBefore = '',
  noteSourceAfter = '',
  mode = 'manual-diff',
  instruction = '',
  timestamp = new Date().toISOString(),
  maxEntries = 48,
} = {}) {
  const safeLedger = Array.isArray(existingLedger) ? existingLedger.filter(Boolean) : [];
  if (
    isNotePrivacyRestrictedForEvolution(noteSourceBefore) ||
    isNotePrivacyRestrictedForEvolution(noteSourceAfter)
  ) {
    return {
      recorded: false,
      skippedReason: 'privacy-restricted',
      ledger: safeLedger,
    };
  }

  const before = String(noteSourceBefore || '').replaceAll('\r\n', '\n');
  const after = String(noteSourceAfter || '').replaceAll('\r\n', '\n');
  if (!before.trim() || !after.trim() || before === after) {
    return {
      recorded: false,
      skippedReason: 'unchanged',
      ledger: safeLedger,
    };
  }

  const beforeFm = parseFrontMatter(before.replace(/^\uFEFF/, ''));
  const afterFm = parseFrontMatter(after.replace(/^\uFEFF/, ''));
  const beforeBody = before.replace(/^\uFEFF/, '').slice(beforeFm.bodyFrom);
  const afterBody = after.replace(/^\uFEFF/, '').slice(afterFm.bodyFrom);

  const beforeLines = beforeBody.split('\n').map(s => s.trim()).filter(Boolean);
  const afterLines = afterBody.split('\n').map(s => s.trim()).filter(Boolean);
  const beforeSet = new Set(beforeLines);
  const afterSet = new Set(afterLines);

  const removedLines = beforeLines.filter(l => !afterSet.has(l));
  const addedLines = afterLines.filter(l => !beforeSet.has(l));

  // Extract structural signals (zero raw private content stored if we keep concise structural stats + public provenance)
  const calloutMatch = addedLines.map(l => /^>\s*\[!([A-Z]+)\]\s*(.*)$/.exec(l)).find(Boolean);
  const addedChecklistCount = addedLines.filter(l => /^[-*+]\s+\[[ xX]\]\s+\S+/.test(l)).length;
  const addedBulletCount = addedLines.filter(l => /^[-*+]\s+(?!\[[ xX]\])\S+/.test(l)).length;
  const addedWikiLinkCount = addedLines.reduce((acc, l) => acc + ([...l.matchAll(/\[\[[^\]]+\]\]/g)].length), 0);
  const addedHeadings = addedLines
    .map(l => /^#{2,3}\s+(.+)$/.exec(l)?.[1]?.trim())
    .filter(Boolean)
    .slice(0, 4);

  // Detect aligned 1-to-1 terminology replacement across modified prose lines
  const termReplacements = [];
  if (removedLines.length > 0 && addedLines.length > 0) {
    const proseAdded = addedLines.filter(l => !/^(?:>|#{1,6}\s|[-*+]\s+\[[ xX]\]|```|\|)/.test(l));
    for (const rLine of removedLines.slice(0, 6)) {
      if (/^(?:>|#{1,6}\s|[-*+]\s+\[[ xX]\]|```|\|)/.test(rLine)) continue;
      let bestMatch = null;
      for (const aLine of proseAdded) {
        let pre = 0;
        const minLen = Math.min(rLine.length, aLine.length);
        while (pre < minLen && rLine[pre] === aLine[pre]) pre++;
        let suf = 0;
        while (
          suf < minLen - pre &&
          rLine[rLine.length - 1 - suf] === aLine[aLine.length - 1 - suf]
        ) {
          suf++;
        }
        // Expand boundaries outward if a shared CJK character split an adjacent compound word (e.g. 大模型 -> 本地小模型 sharing 模型)
        const COMMON_COMPOUND_TAILS = /^(?:模型|型|接口|口|引擎|擎|网关|关|索引|引|架构|构|检索|索|缓存|存|协议|议|管线|线|机制|制|规范|范)/;
        while (
          suf > 4 &&
          /[\u4e00-\u9fa5]/.test(rLine[rLine.length - suf]) &&
          (
            rLine.length - pre - suf < 2 ||
            aLine.length - pre - suf < 2 ||
            COMMON_COMPOUND_TAILS.test(rLine.slice(rLine.length - suf))
          )
        ) {
          suf--;
        }
        const sharedLen = pre + suf;
        if (sharedLen < 4 || sharedLen < Math.min(rLine.length, aLine.length) * 0.45) continue;
        const fromSpan = rLine.slice(pre, rLine.length - suf).trim();
        const toSpan = aLine.slice(pre, aLine.length - suf).trim();
        if (
          fromSpan.length >= 2 &&
          fromSpan.length <= 18 &&
          toSpan.length >= 2 &&
          toSpan.length <= 24 &&
          fromSpan !== toSpan &&
          !/[\[\]#`>|]/.test(fromSpan + toSpan)
        ) {
          bestMatch = { from: fromSpan, to: toSpan, sharedLen };
          break;
        }
      }
      if (bestMatch) {
        termReplacements.push({ from: bestMatch.from, to: bestMatch.to });
      }
    }
  }

  const event = {
    id: `rev-${Date.now().toString(36)}-${safeLedger.length + 1}`,
    timestamp,
    noteId: String(noteId || ''),
    noteTitle: stripNumericPrefix(String(noteTitle || '').trim()) || '未命名笔记',
    relativePath: normalizePath(relativePath),
    mode: String(mode || 'manual-diff'),
    instruction: String(instruction || '').trim().slice(0, 80),
    beforeChars: beforeBody.length,
    afterChars: afterBody.length,
    calloutType: calloutMatch ? calloutMatch[1] : '',
    calloutTitle: calloutMatch ? String(calloutMatch[2] || '').trim().slice(0, 28) : '',
    addedChecklistCount,
    addedBulletCount,
    addedWikiLinkCount,
    addedHeadings,
    termReplacements,
  };

  const nextLedger = [...safeLedger, event].slice(-Math.max(8, maxEntries));
  return {
    recorded: true,
    event,
    ledger: nextLedger,
  };
}

export function distillRevisionTrajectorySkill(trajectoryEvents = [], publicNotes = [], {
  versions = new Map(),
  minSupportCount = 2,
  customSkillName = '',
  today = localDate(),
} = {}) {
  const validEvents = (Array.isArray(trajectoryEvents) ? trajectoryEvents : []).filter(ev => ev && typeof ev === 'object');
  if (validEvents.length < minSupportCount) {
    return {
      ready: false,
      reason: `当前已记录公开笔记修订轨迹 ${validEvents.length} 次（满 ${minSupportCount} 次重复模式即可蒸馏个人方法卡）`,
      eventCount: validEvents.length,
      patterns: [],
      skillCandidate: null,
    };
  }

  const publicById = new Map();
  const publicByPath = new Map();
  for (const note of publicNotes || []) {
    if (!note || note.ghost || note.exists === false || isNotePrivacyRestrictedForEvolution(note)) continue;
    if (note.id) publicById.set(note.id, note);
    if (note.relativePath) publicByPath.set(normalizePath(note.relativePath).toLocaleLowerCase(), note);
  }

  const safeEvents = validEvents.filter(ev => {
    const matched = (ev.noteId && publicById.get(ev.noteId)) ||
      (ev.relativePath && publicByPath.get(normalizePath(ev.relativePath).toLocaleLowerCase()));
    if (!matched && (ev.noteId || ev.relativePath)) {
      // If note existed in vault, verify it wasn't later marked private; allow pure synthetic test events only when publicNotes is empty
      if ((publicNotes || []).length > 0) return false;
    }
    return true;
  });

  if (safeEvents.length < minSupportCount) {
    return {
      ready: false,
      reason: `排除机密/不存在笔记后剩余有效公开修订轨迹 ${safeEvents.length} 次（需至少 ${minSupportCount} 次）`,
      eventCount: safeEvents.length,
      patterns: [],
      skillCandidate: null,
    };
  }

  const patterns = [];
  const calloutEvents = safeEvents.filter(e => e.calloutType || e.mode === 'summary-callout');
  if (calloutEvents.length >= minSupportCount) {
    const dominantType = calloutEvents[0]?.calloutType || 'NOTE';
    const dominantTitle = calloutEvents.find(e => e.calloutTitle)?.calloutTitle || '要点提炼';
    patterns.push({
      id: 'callout-digest-first',
      support: calloutEvents.length,
      step: `在正文一级标题下方优先插入 \`> [!${dominantType}] ${dominantTitle}\` 提示块，用 1~2 句话先行归纳核心结论。`,
      promptRule: `结构偏好：正文开头优先给出 \`> [!${dominantType}] ${dominantTitle}\` 核心结论提示块`,
    });
  }

  const checklistEvents = safeEvents.filter(e => e.addedChecklistCount > 0 || e.mode === 'action-checklist' || e.mode === 'todo');
  if (checklistEvents.length >= minSupportCount) {
    const preferredHeading = checklistEvents.flatMap(e => e.addedHeadings || []).find(Boolean) || '下一步行动';
    patterns.push({
      id: 'closing-action-checklist',
      support: checklistEvents.length,
      step: `在文末固定追加 \`## ${preferredHeading}\` 章节，并将后续验证事项转化为 \`- [ ]\` 可执行任务清单。`,
      promptRule: `收尾规范：文末补充 \`## ${preferredHeading}\` 与 \`- [ ]\` 可执行核查项`,
    });
  }

  const conciseEvents = safeEvents.filter(e =>
    e.mode === 'concise' ||
    (e.beforeChars > 40 && e.afterChars < e.beforeChars * 0.85 && e.addedBulletCount >= 1),
  );
  if (conciseEvents.length >= minSupportCount) {
    patterns.push({
      id: 'concise-bullet-density',
      support: conciseEvents.length,
      step: '压缩冗余过渡套话，将长自然段拆分为高信息密度的无序列表要点（每条聚焦单一可核验事实）。',
      promptRule: '行文风格：去除空洞过渡寒暄，优先采用高信息密度分点列表',
    });
  }

  const wikilinkEvents = safeEvents.filter(e => Number(e.addedWikiLinkCount || 0) > 0);
  if (wikilinkEvents.length >= minSupportCount) {
    patterns.push({
      id: 'explicit-wikilink-anchoring',
      support: wikilinkEvents.length,
      step: '首次提及核心概念或引据源卡片时显式使用 `[[概念名称]]` 双链锚定，保持跨笔记双向可追溯。',
      promptRule: '引用规范：关键领域概念与依据出处使用 `[[双链]]` 显式锚定',
    });
  }

  const termCounts = new Map();
  for (const ev of safeEvents) {
    for (const pair of ev.termReplacements || []) {
      if (!pair?.from || !pair?.to) continue;
      const key = `${pair.from}→${pair.to}`;
      termCounts.set(key, (termCounts.get(key) || 0) + 1);
    }
  }
  for (const [pairKey, count] of termCounts.entries()) {
    if (count >= minSupportCount) {
      const [fromTerm, toTerm] = pairKey.split('→');
      patterns.push({
        id: `term-${fromTerm}-${toTerm}`,
        support: count,
        step: `统一领域术语口径：将草稿中的「${fromTerm}」规范化替换为「${toTerm}」。`,
        promptRule: `术语统一：优先使用「${toTerm}」替代「${fromTerm}」`,
      });
    }
  }

  if (!patterns.length) {
    // Fallback structural synthesis when >= minSupportCount revisions share instructions/headings
    patterns.push({
      id: 'structured-revision-guard',
      support: safeEvents.length,
      step: '先提炼段落核心论点，再逐项对齐既有双链卡片中的术语与数值口径，确认差异后再落盘。',
      promptRule: '写作约束：结论先行、术语与既有双链笔记保持口径一致',
    });
  }

  // Gather provenance notes from publicNotes
  const provenanceNotes = [];
  const seenProvIds = new Set();
  for (const ev of safeEvents) {
    const matched = (ev.noteId && publicById.get(ev.noteId)) ||
      (ev.relativePath && publicByPath.get(normalizePath(ev.relativePath).toLocaleLowerCase()));
    if (matched && !seenProvIds.has(matched.id)) {
      seenProvIds.add(matched.id);
      provenanceNotes.push(matched);
    }
  }
  if (!provenanceNotes.length && (publicNotes || []).length > 0) {
    const fallbackPublic = publicNotes.find(n => n && !n.ghost && n.exists !== false && !isNotePrivacyRestrictedForEvolution(n));
    if (fallbackPublic) provenanceNotes.push(fallbackPublic);
  }

  const cleanName = String(customSkillName || '').trim() || '个人修订轨迹偏好方法卡';
  const skillId = normalizeSkillSlug(`kiwi-pref-${cleanName}`);
  const provenanceEntries = provenanceNotes.length
    ? provenanceNotes.slice(0, 5).map(n => ({
        id: String(n.id || ''),
        title: cleanDisplayTitle(n),
        relativePath: normalizePath(n.relativePath || n.name || ''),
        version: String(versions.get(n.id) || n.version || computeNoteContentFingerprint(n.source || '')),
        fingerprint: computeNoteContentFingerprint(n.source || ''),
        reference: noteReference(n.relativePath || n.title || n.name || '笔记'),
      }))
    : safeEvents.slice(0, 3).map((ev, idx) => ({
        id: ev.noteId || `traj-${idx + 1}`,
        title: ev.noteTitle || '公开修订样本',
        relativePath: ev.relativePath || `${ev.noteTitle || '公开修订样本'}.md`,
        version: 'trajectory-v1',
        fingerprint: 'trajectory-v1',
        reference: `[[${ev.noteTitle || '公开修订样本'}]]`,
      }));

  const steps = patterns.map(p => p.step);
  if (steps.length < 2) {
    steps.push('对未在授权公开笔记中出现的数值与结论保持拒答或显式标注待核实边界。');
  }
  const boundaries = [
    '仅作用于已授权公开笔记（`PRIV-001` 机密与加密笔记严禁提取轨迹或注入外部上下文）。',
    '注入本地小模型或受控修订时仅规范排版结构与术语口径，绝不编造原文未出现的事实数据。',
  ];
  const promptRules = patterns.map(p => p.promptRule).slice(0, 4);

  const metadata = {
    title: cleanName,
    category: 'skill',
    skill_id: skillId,
    skill_origin: 'kiwi-revision-trajectory',
    skill_enabled: true,
    skill_version: '1.0.0',
    status: '已就绪',
    updated: today,
    trajectory_support: safeEvents.length,
    prompt_rules: promptRules,
    source_notes: provenanceEntries.map(p => p.id).filter(Boolean),
    source_versions: provenanceEntries.map(p => `${p.id}:${String(p.version).slice(0, 16)}`).filter(Boolean),
    source_fingerprints: provenanceEntries
      .filter(p => p.relativePath && p.fingerprint)
      .map(p => `${p.relativePath}@${p.fingerprint}`),
    tags: ['skill', 'KIWI自进化', '写作偏好'],
  };

  const description = `从 ${safeEvents.length} 次公开笔记受控修订轨迹中自动蒸馏的个人写作结构与术语规范（启用后自动注入本地小模型与修订提案）。`;
  const markdown = '---\n' + stringify(metadata) + '---\n\n'
    + `# ${cleanName}\n\n`
    + `## 适用场景与说明\n\n${description}\n\n`
    + `## 来源依据\n\n` + provenanceEntries.map(p => `- ${p.reference}（《${p.title}》 · 修订偏好样本）`).join('\n') + '\n\n'
    + `## 执行步骤\n\n` + steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n') + '\n\n'
    + `## 约束与失败边界\n\n` + boundaries.map(b => `- ${b}`).join('\n') + '\n\n'
    + `## 评测用例\n\n`
    + `- **典型用例**：对《${provenanceEntries[0]?.title || '目标笔记'}》执行本地小模型问答或受控润色时，自动遵循上述 ${steps.length} 条个人结构与术语偏好。\n`
    + `- **拒绝边界**：当目标笔记标记为 \`privacy: private / confidential\` 或缺少原文依据时，立即跳过偏好蒸馏并拒绝虚构内容。\n`;

  return {
    ready: true,
    eventCount: safeEvents.length,
    patterns,
    promptRules,
    skillCandidate: {
      skillId,
      title: cleanName,
      cleanName: sanitizeFileStem(cleanName),
      folder: 'skills',
      targetPath: `skills/${sanitizeFileStem(cleanName)}.md`,
      description,
      provenance: provenanceEntries,
      markdown,
    },
  };
}

/* ============================================================================
 * 2. Active Skill Parsing, Toggle Mutation & Prompt Injection
 * ========================================================================== */

export function parseSkillRuntimeProfile(note) {
  const source = String(note?.source || '');
  const fm = parseFrontMatter(source.replace(/^\uFEFF/, ''));
  const props = Object.fromEntries((fm.entries || []).map(entry => [entry.key, entry.value]));
  const meta = { ...props, ...(fm.metadata || {}), ...(note?.metadata || {}) };

  const rawEnabled = meta.skill_enabled ?? meta.enabled;
  const enabled = !(
    rawEnabled === false ||
    String(rawEnabled).trim().toLocaleLowerCase() === 'false' ||
    String(meta.status || '').trim() === '已停用'
  );

  let promptRules = [];
  if (Array.isArray(meta.prompt_rules) && meta.prompt_rules.length > 0) {
    promptRules = meta.prompt_rules.map(r => String(r || '').trim()).filter(Boolean);
  } else {
    // Extract concise numbered steps under ## 执行步骤
    const stepSectionMatch = /^##\s+执行步骤\s*$([\s\S]*?)(?=^##\s+|\Z)/m.exec(source);
    const stepBlock = stepSectionMatch ? stepSectionMatch[1] : source;
    for (const line of stepBlock.split(/\r?\n/)) {
      const m = /^\s*(?:\d+[.)]|[-*])\s+(.+)$/.exec(line);
      if (m) {
        promptRules.push(m[1].trim().slice(0, 90));
        if (promptRules.length >= 3) break;
      }
    }
  }

  return {
    id: String(note?.id || ''),
    skillId: String(meta.skill_id || ''),
    title: cleanDisplayTitle(note),
    origin: String(meta.skill_origin || 'manual'),
    enabled,
    promptRules,
  };
}

export function setSkillEnabledInMarkdown(source = '', enabled = true) {
  const raw = String(source || '');
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  const clean = bom ? raw.slice(1) : raw;
  const fm = parseFrontMatter(clean);
  const nextFlag = Boolean(enabled);

  if (fm.bodyFrom > 0) {
    const front = clean.slice(0, fm.bodyFrom);
    const body = clean.slice(fm.bodyFrom);
    let updatedFront = front;
    if (/^skill_enabled\s*:/m.test(updatedFront)) {
      updatedFront = updatedFront.replace(/^skill_enabled\s*:.*$/m, `skill_enabled: ${nextFlag}`);
    } else {
      updatedFront = updatedFront.replace(/\r?\n---\s*(\r?\n)?$/, `${newline}skill_enabled: ${nextFlag}${newline}---$1`);
    }
    if (/^status\s*:/m.test(updatedFront)) {
      updatedFront = updatedFront.replace(/^status\s*:.*$/m, `status: ${nextFlag ? '已就绪' : '已停用'}`);
    }
    return bom + updatedFront + body;
  }

  return `${bom}---${newline}category: skill${newline}skill_enabled: ${nextFlag}${newline}status: ${nextFlag ? '已就绪' : '已停用'}${newline}---${newline}${newline}${clean}`;
}

export function buildActiveSkillPromptDirective(skillItems = [], { maxSkills = 3, maxChars = 360 } = {}) {
  const active = (Array.isArray(skillItems) ? skillItems : [])
    .filter(s => s && s.enabled !== false && (!s.evaluation || s.evaluation.passed !== false))
    .slice(0, maxSkills);

  if (!active.length) {
    return {
      activeCount: 0,
      activeTitles: [],
      directiveBlock: '',
      calloutHeadingHint: '',
      checklistHeadingHint: '',
    };
  }

  const lines = [];
  let calloutHeadingHint = '';
  let checklistHeadingHint = '';
  for (const s of active) {
    const rules = Array.isArray(s.promptRules) && s.promptRules.length
      ? s.promptRules
      : [];
    const ruleSummary = rules.slice(0, 2).join('；') || `遵循《${s.title}》结构化输出步骤`;
    lines.push(`- [${s.title}] ${ruleSummary}`);
    for (const r of rules) {
      const cMatch = /\[!([A-Z]+)\]\s*([^`\n，。；]+)/.exec(r);
      if (!calloutHeadingHint && cMatch) calloutHeadingHint = `[!${cMatch[1]}] ${cMatch[2].trim()}`;
      const hMatch = /##\s+([^`\n，。；\s]+)/.exec(r);
      if (!checklistHeadingHint && hMatch) checklistHeadingHint = hMatch[1].trim();
    }
  }

  const joined = lines.join('\n').slice(0, maxChars);
  return {
    activeCount: active.length,
    activeTitles: active.map(s => s.title),
    directiveBlock: `\n\n【已启用个人方法卡约束（共 ${active.length} 项，严禁违背原文事实）】：\n${joined}`,
    calloutHeadingHint,
    checklistHeadingHint,
  };
}

/* ============================================================================
 * 3. Grounded Q&A Evolution Value Scoring & KIWI Feedback Bundle (ALGO-013 Part B)
 * ========================================================================== */

export function evaluateGroundedAnswerEvolutionValue(response = {}, existingNotes = [], {
  question = '',
  remoteModelAnswer = '',
} = {}) {
  if (!response || response.status !== 'grounded' || !Array.isArray(response.citations) || !response.citations.length) {
    return {
      eligible: false,
      recommended: false,
      compositeScore: 0,
      uniqueSourceCount: 0,
      citationCount: 0,
      graphHopCount: 0,
      noveltyScore: 0,
      badgeText: '',
      reason: '当前回答未命中足够原文出处，不触发百科反哺。',
    };
  }

  const publicCitations = response.citations.filter(cite => {
    if (!cite?.noteId) return false;
    const matched = (existingNotes || []).find(n => n && n.id === cite.noteId);
    if (matched && isNotePrivacyRestrictedForEvolution(matched)) return false;
    return true;
  });

  if (!publicCitations.length) {
    return {
      eligible: false,
      recommended: false,
      compositeScore: 0,
      uniqueSourceCount: 0,
      citationCount: 0,
      graphHopCount: 0,
      noveltyScore: 0,
      badgeText: '',
      reason: '命中段落均属于隐私受限笔记（PRIV-001），已阻断百科反哺。',
    };
  }

  const uniqueNoteIds = new Set(publicCitations.map(c => c.noteId));
  const uniqueSourceCount = uniqueNoteIds.size;
  const citationCount = publicCitations.length;
  const graphHopCount = publicCitations.filter(c => Number(c.graphHop || 0) > 0).length;

  // Compute novelty against existing wiki/ notes
  const combinedAnswerText = [
    question || response.question || '',
    response.executiveSummary || '',
    remoteModelAnswer || '',
    ...publicCitations.map(c => c.snippet || ''),
  ].join('\n');
  const queryVec = computeEmbedding(combinedAnswerText);

  let maxWikiCosine = 0;
  let closestWikiTitle = '';
  for (const n of existingNotes || []) {
    if (!n || n.ghost || n.exists === false || isNotePrivacyRestrictedForEvolution(n)) continue;
    const rel = normalizePath(n.relativePath).toLocaleLowerCase();
    if (!rel.startsWith('wiki/') || SYSTEM_WIKI_PATHS.has(rel)) continue;
    const vec = computeEmbedding(`${n.title || ''}\n${String(n.source || '').slice(0, 1200)}`);
    const sim = cosineSimilarity(queryVec, vec);
    if (sim > maxWikiCosine) {
      maxWikiCosine = sim;
      closestWikiTitle = cleanDisplayTitle(n);
    }
  }

  const noveltyScore = Math.round(Math.max(0, 1 - maxWikiCosine) * 1000) / 1000;
  const breadthNorm = Math.min(1, uniqueSourceCount / 3);
  const densityNorm = Math.min(1, citationCount / 4);
  const hopBonus = graphHopCount > 0 ? 0.12 : 0;
  const compositeScore = Math.round(
    Math.min(1, 0.38 * breadthNorm + 0.24 * densityNorm + 0.26 * noveltyScore + hopBonus) * 1000,
  ) / 1000;

  const recommended = (uniqueSourceCount >= 2 && noveltyScore >= 0.18) || (citationCount >= 2 && compositeScore >= 0.52);
  const badgeText = recommended
    ? `🧬 高价值跨篇问答（聚合 ${uniqueSourceCount} 篇源笔记 · 百科新颖度 ${noveltyScore.toFixed(2)}）`
    : `聚合 ${uniqueSourceCount} 篇源笔记 · 百科新颖度 ${noveltyScore.toFixed(2)}`;

  return {
    eligible: true,
    recommended,
    compositeScore,
    uniqueSourceCount,
    citationCount,
    graphHopCount,
    noveltyScore,
    maxWikiCosine: Math.round(maxWikiCosine * 1000) / 1000,
    closestWikiTitle,
    badgeText,
    reason: recommended
      ? `综合 ${uniqueSourceCount} 篇公开笔记（${citationCount} 处行级引文${graphHopCount > 0 ? `，含 ${graphHopCount} 处多跳激活` : ''}），与既有 Wiki 最大余弦重叠 ${maxWikiCosine.toFixed(2)}，建议一键反哺双链百科与方法卡。`
      : `已核对 ${uniqueSourceCount} 篇公开笔记（${citationCount} 处引文），可按需存入笔记或反哺双链百科。`,
  };
}

/* ============================================================================
 * 4. KIWI Auto-Distillation & Stale Skill Lossless Recompute (ALGO-013 Part C)
 * ========================================================================== */

function extractPreservedSkillUserSections(existingSource = '') {
  const src = String(existingSource || '').replace(/^\uFEFF/, '');
  if (!src.trim()) return '';
  const fm = parseFrontMatter(src);
  const body = src.slice(fm.bodyFrom);
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const preservedBlocks = [];
  let currentHeading = '';
  let buffer = [];

  const flush = () => {
    if (currentHeading && !STANDARD_SKILL_SECTIONS.has(currentHeading)) {
      const text = buffer.join('\n').trim();
      if (text) preservedBlocks.push(text);
    }
    buffer = [];
  };

  for (const line of lines) {
    const hMatch = /^##\s+(.+?)\s*$/.exec(line);
    if (hMatch) {
      flush();
      currentHeading = hMatch[1].trim();
      buffer.push(line);
    } else if (currentHeading) {
      buffer.push(line);
    }
  }
  flush();
  return preservedBlocks.join('\n\n');
}

function extractActionableStepsFromNotes(sourceNotes = []) {
  const steps = [];
  const seen = new Set();
  for (const note of sourceNotes) {
    const src = String(note?.source || '');
    const fm = parseFrontMatter(src.replace(/^\uFEFF/, ''));
    const body = src.replace(/^\uFEFF/, '').slice(fm.bodyFrom);
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('```') || line.startsWith('|')) continue;
      if (/^(?:\d+[.)]|[-*])\s+\S+/.test(line)) {
        const cleaned = line
          .replace(/^(?:\d+[.)]|[-*])\s+(\[[ xX]\]\s*)?/, '')
          .replace(/\s*@sr\([^)]*\)\s*$/, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleaned.length >= 8 && cleaned.length <= 140) {
          const normKey = cleaned.slice(0, 24).toLocaleLowerCase();
          if (!seen.has(normKey)) {
            seen.add(normKey);
            steps.push(cleaned);
            if (steps.length >= 6) return steps;
          }
        }
      }
    }
  }
  if (steps.length < 3) {
    for (const note of sourceNotes) {
      const title = cleanDisplayTitle(note);
      const src = String(note?.source || '');
      const fm = parseFrontMatter(src.replace(/^\uFEFF/, ''));
      const headings = [...src.replace(/^\uFEFF/, '').slice(fm.bodyFrom).matchAll(/^#{2,3}\s+(.+)$/gm)]
        .map(m => m[1].trim())
        .filter(h => h.length >= 3 && h.length <= 48 && !/^(?:关联|参考|延伸)/.test(h));
      for (const h of headings) {
        const stepLine = `核对《${title}》中关于「${h}」的定义与前置约束`;
        if (!seen.has(stepLine)) {
          seen.add(stepLine);
          steps.push(stepLine);
          if (steps.length >= 5) return steps;
        }
      }
    }
  }
  return steps.length
    ? steps
    : [
        '界定问题涉及的核心概念与检索范围，定位对应双链源笔记',
        '逐段核对源笔记行级原文与最新版本号，拒绝跨期过期口径',
        '输出结构化结论并在末尾附带可点击的 [[双链]] 出处锚点',
      ];
}

export function synthesizeKiwiEvolvedSkillMarkdown({
  skillTitle = '',
  topicName = '',
  origin = 'kiwi-qa-cluster',
  sourceNotes = [],
  versions = new Map(),
  existingSource = '',
  enabled = undefined,
  llmSteps = [],
  modelLabel = '',
  today = localDate(),
} = {}) {
  const safeSources = (sourceNotes || []).filter(n => n && !isNotePrivacyRestrictedForEvolution(n));
  if (!safeSources.length) {
    throw new Error('构建自进化 Skill 至少需要 1 篇非机密公开来源笔记');
  }

  const baseTopic = sanitizeFileStem(topicName || skillTitle || cleanDisplayTitle(safeSources[0]));
  const finalTitle = String(skillTitle || '').trim() || `方法卡 · ${baseTopic}`;
  const existingFm = existingSource ? parseFrontMatter(String(existingSource).replace(/^\uFEFF/, '')) : null;
  const existingProps = existingFm ? Object.fromEntries((existingFm.entries || []).map(e => [e.key, e.value])) : {};
  const existingMeta = existingFm ? { ...existingProps, ...(existingFm.metadata || {}) } : {};

  const skillId = existingMeta.skill_id && /^[a-z0-9][a-z0-9-]{1,47}$/.test(String(existingMeta.skill_id))
    ? String(existingMeta.skill_id)
    : normalizeSkillSlug(`kiwi-skill-${baseTopic}`);

  const resolvedEnabled = typeof enabled === 'boolean'
    ? enabled
    : existingMeta.skill_enabled !== undefined
      ? !(existingMeta.skill_enabled === false || String(existingMeta.skill_enabled).toLowerCase() === 'false')
      : true;

  const prevVerMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(existingMeta.skill_version || '1.0.0').trim());
  const nextSkillVersion = existingSource && prevVerMatch
    ? `${prevVerMatch[1]}.${Number(prevVerMatch[2]) + 1}.0`
    : '1.0.0';

  const provenance = safeSources.map(n => {
    const ver = String(versions.get(n.id) || n.version || computeNoteContentFingerprint(n.source || ''));
    const fp = computeNoteContentFingerprint(n.source || '');
    const rel = normalizePath(n.relativePath || n.name || `${cleanDisplayTitle(n)}.md`);
    return {
      id: String(n.id || ''),
      title: cleanDisplayTitle(n),
      relativePath: rel,
      version: ver,
      fingerprint: fp,
      reference: `[[${cleanDisplayTitle(n)}]]`,
    };
  });

  const cleanLlmSteps = (Array.isArray(llmSteps) ? llmSteps : [])
    .map(s => String(s || '').replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim())
    .filter(s => s.length >= 6 && s.length <= 150);
  const extractedSteps = cleanLlmSteps.length >= 2 ? cleanLlmSteps.slice(0, 6) : extractActionableStepsFromNotes(safeSources);
  const promptRules = extractedSteps.slice(0, 3).map(s => s.slice(0, 72));

  const metadata = {
    title: finalTitle,
    category: 'skill',
    skill_id: skillId,
    skill_origin: origin,
    skill_enabled: resolvedEnabled,
    skill_version: nextSkillVersion,
    status: resolvedEnabled ? '已就绪' : '已停用',
    updated: today,
    ...(modelLabel ? { refined_by: modelLabel } : {}),
    prompt_rules: promptRules,
    source_notes: provenance.map(p => p.id).filter(Boolean),
    source_versions: provenance.map(p => `${p.id}:${p.version.slice(0, 16)}`).filter(Boolean),
    source_fingerprints: provenance.map(p => `${p.relativePath}@${p.fingerprint}`),
    tags: ['skill', 'KIWI自进化', origin === 'kiwi-qa-feedback' ? '问答反哺' : '专题方法卡'],
  };

  const summaryDesc = origin === 'kiwi-qa-feedback'
    ? `由高价值循证问答结晶反哺提炼的可复用方法卡（聚合 ${provenance.map(p => `《${p.title}》`).slice(0, 3).join('、')} 等 ${provenance.length} 篇公开依据，启用后自动赋能本地小模型推理）。`
    : `从知识库成熟专题/问答结晶（${provenance.map(p => `《${p.title}》`).slice(0, 3).join('、')}）自动内化的结构化方法卡，随上游笔记修订支持无损增量重算。`;

  const boundaries = [
    '严格遵循有据作答边界：仅在上下文命中相关双链依据时激活本方法步骤，缺失依据时明确说明。',
    '严格执行 `PRIV-001` 隐私红线：绝不读取或拼入标记为 `privacy: private / confidential` 或已加密的笔记原文。',
  ];

  const preservedUserNotes = extractPreservedSkillUserSections(existingSource) || extractPreservedUserAnnotations(existingSource);
  const baseMd = '---\n' + stringify(metadata) + '---\n\n'
    + `# ${finalTitle}\n\n`
    + `## 适用场景与说明\n\n${summaryDesc}\n\n`
    + `## 来源依据\n\n` + provenance.map(p => `- ${p.reference}（路径：\`${p.relativePath}\` · 指纹 \`${p.fingerprint.slice(0, 8)}\`）`).join('\n') + '\n\n'
    + `## 执行步骤\n\n` + extractedSteps.map((step, i) => `${i + 1}. ${step}`).join('\n') + '\n\n'
    + `## 约束与失败边界\n\n` + boundaries.map(b => `- ${b}`).join('\n') + '\n\n'
    + `## 评测用例\n\n`
    + `- **典型用例**：围绕「${baseTopic}」发起本地小模型问答或段落扩写时，按上述 ${extractedSteps.length} 步输出带 ${provenance[0]?.reference || '[[双链]]'} 出处的结构化解答。\n`
    + `- **拒绝边界**：当提问超出知识库已记载事实或触及机密隔离笔记时，拒绝编造数据并提示缺失依据。\n`;

  const finalMd = preservedUserNotes
    ? `${baseMd.trimEnd()}\n\n${preservedUserNotes.trim()}\n`
    : baseMd;

  return {
    skillId,
    title: finalTitle,
    cleanName: sanitizeFileStem(finalTitle),
    folder: 'skills',
    targetPath: `skills/${sanitizeFileStem(finalTitle)}.md`,
    skillVersion: nextSkillVersion,
    preservedAnnotations: Boolean(preservedUserNotes),
    provenance,
    markdown: finalMd,
  };
}

export function buildGroundedQaWikiFeedbackBundle({
  question = '',
  customTitle = '',
  response = {},
  remoteModelAnswer = '',
  publicNotes = [],
  versions = new Map(),
  distillMethodSkill = true,
  today = localDate(),
} = {}) {
  const q = String(question || response?.question || '专题洞察').trim();
  const cleanTopic = sanitizeFileStem(
    String(customTitle || '').replace(/^(?:Wiki|智识洞察|问答专页)\s*·\s*/i, '').trim() ||
    q.replace(/[？?！!。，,\/\\|:：\[\]#]/g, '').trim().slice(0, 24) ||
    `问答洞察-${today}`,
  );
  const wikiTitle = `Wiki · ${cleanTopic}`;
  const wikiFolder = 'wiki/qa';
  const wikiPath = `${wikiFolder}/${cleanTopic}.md`;

  const noteById = new Map((publicNotes || []).map(n => [n.id, n]));
  const linkedNotes = [];
  const seenIds = new Set();
  for (const cite of response?.citations || []) {
    if (!cite?.noteId || seenIds.has(cite.noteId)) continue;
    const srcNote = noteById.get(cite.noteId);
    if (srcNote && isNotePrivacyRestrictedForEvolution(srcNote)) continue;
    seenIds.add(cite.noteId);
    const cleanTitle = stripNumericPrefix(cite.cleanTitle || srcNote?.cleanTitle || cite.title || srcNote?.title || '');
    const relPath = normalizePath(cite.relativePath || srcNote?.relativePath || `${cleanTitle}.md`);
    const fp = srcNote ? computeNoteContentFingerprint(srcNote.source || '') : String(cite.version || '').slice(0, 12);
    linkedNotes.push({
      noteId: cite.noteId,
      title: cite.title || cleanTitle,
      cleanTitle: cleanTitle || cite.title,
      relativePath: relPath,
      fingerprint: fp,
      citation: `[[${cleanTitle || cite.title}]]`,
      heading: cite.heading || '核心段落',
      lineFrom: cite.lineFrom || 1,
      lineTo: cite.lineTo || 1,
      graphHop: Number(cite.graphHop || 0),
      graphVia: cite.graphVia || '',
      snippet: String(cite.snippet || '').trim(),
      sourceNote: srcNote || null,
    });
  }

  if (!linkedNotes.length) {
    throw new Error('没有可用于百科反哺的公开笔记引文（机密笔记已被 PRIV-001 隔离）');
  }

  const execSummary = String(response?.executiveSummary || '').trim() || `围绕「${q}」聚合 ${linkedNotes.length} 篇公开笔记形成的循证百科综合页。`;
  const wikiMetadata = {
    title: wikiTitle,
    category: 'wiki-qa',
    status: '已结晶',
    query_origin: q,
    phi_order: 0.82,
    date: today,
    updated: today,
    source_notes: linkedNotes.map(n => n.relativePath),
    source_fingerprints: linkedNotes.filter(n => n.fingerprint).map(n => `${n.relativePath}@${n.fingerprint}`),
    tags: ['Wiki晶体', 'Karpathy编译', '问答反哺', 'KIWI自进化'],
    summary: execSummary.slice(0, 92).replace(/[\r\n]/g, ' '),
  };

  const wikiLines = [
    '---\n' + stringify(wikiMetadata).trimEnd(),
    '---',
    '',
    `# ${wikiTitle}`,
    '',
    `> [!TIP] KIWI 循证问答反哺百科专页（Query → Wiki · 聚合 ${linkedNotes.length} 篇源笔记）`,
    `> **原始提问**：${q}`,
    `> **核心结论**：${execSummary}`,
    '',
    '## 综合推演与结构化解答',
    '',
  ];

  if (remoteModelAnswer && remoteModelAnswer.trim()) {
    wikiLines.push(remoteModelAnswer.trim(), '');
  }
  for (const blk of Array.isArray(response?.modelSynthesisBlocks) ? response.modelSynthesisBlocks : []) {
    wikiLines.push(`### ${blk.title}`, '', blk.content, '');
  }
  if (!remoteModelAnswer?.trim() && !(response?.modelSynthesisBlocks?.length)) {
    wikiLines.push(execSummary, '');
  }

  wikiLines.push('## 行级溯源证据链 (`source_fingerprints` 守护)', '');
  for (const item of linkedNotes) {
    const hopTag = item.graphHop > 0 ? ` · ${item.graphHop}-Hop 经由《${item.graphVia || '双链邻域'}》` : '';
    wikiLines.push(`- **${item.citation}**（${item.heading} · 第 ${item.lineFrom}–${item.lineTo} 行${hopTag}）：${item.snippet}`);
  }

  let skillBundle = null;
  if (distillMethodSkill) {
    const skillSourceNotes = linkedNotes
      .map(item => item.sourceNote || {
        id: item.noteId,
        title: item.cleanTitle,
        cleanTitle: item.cleanTitle,
        relativePath: item.relativePath,
        source: `# ${item.cleanTitle}\n\n- ${item.snippet}\n`,
      });
    skillBundle = synthesizeKiwiEvolvedSkillMarkdown({
      skillTitle: `方法卡 · ${cleanTopic}`,
      topicName: cleanTopic,
      origin: 'kiwi-qa-feedback',
      sourceNotes: skillSourceNotes,
      versions,
      today,
    });
  }

  wikiLines.push(
    '',
    '## 关联脉络与衍生方法卡',
    '',
    `- **上游证据双链**：${linkedNotes.map(n => n.citation).join(' · ')}`,
    ...(skillBundle ? [`- **同步沉淀方法卡**：[[${skillBundle.title}]]（路径：\`${skillBundle.targetPath}\`）`] : []),
    '- **所属总目录**：[[Karpathy Wiki 知识晶体总目录 (index.md)|📚 返回 Wiki 总目录 (wiki/index.md)]]',
    '',
  );

  return {
    question: q,
    cleanTopic,
    wikiPage: {
      title: wikiTitle,
      cleanName: cleanTopic,
      folder: wikiFolder,
      targetPath: wikiPath,
      markdown: wikiLines.join('\n'),
    },
    linkedNotes,
    skillBundle,
  };
}

export function scanKiwiSkillEvolutionCandidates(publicNotes = [], allNotes = [], {
  clusters = [],
  versions = new Map(),
  maxCandidates = 3,
  today = localDate(),
} = {}) {
  const safePublic = (publicNotes || []).filter(n => n && !n.ghost && n.exists !== false && !isNotePrivacyRestrictedForEvolution(n));
  const noteById = new Map(safePublic.map(n => [n.id, n]));
  const noteByPath = new Map(safePublic.map(n => [normalizePath(n.relativePath).toLocaleLowerCase(), n]));

  const existingSkills = (allNotes || []).filter(n =>
    n &&
    !n.ghost &&
    n.exists !== false &&
    (n.metadata?.category === 'skill' || normalizePath(n.relativePath).toLocaleLowerCase().startsWith('skills/')),
  );

  // 1. Scan stale existing skills whose upstream source_versions or source_fingerprints drifted
  const staleSkills = [];
  const coveredSourceIds = new Set();
  const coveredTopics = new Set();

  for (const sk of existingSkills) {
    if (isNotePrivacyRestrictedForEvolution(sk)) continue;
    const fm = parseFrontMatter(String(sk.source || '').replace(/^\uFEFF/, ''));
    const props = Object.fromEntries((fm.entries || []).map(e => [e.key, e.value]));
    const meta = { ...props, ...(fm.metadata || {}), ...(sk.metadata || {}) };
    const cleanSkillTitle = cleanDisplayTitle(sk);
    coveredTopics.add(cleanSkillTitle.replace(/^方法卡\s*·\s*/, '').trim().toLocaleLowerCase());

    const srcIds = Array.isArray(meta.source_notes)
      ? meta.source_notes.map(String)
      : String(meta.source_notes || '').split(/[,，;；]/).map(s => s.trim()).filter(Boolean);
    for (const id of srcIds) coveredSourceIds.add(id);

    const evalRes = evaluateSkillNote(sk, versions);
    let fpDrifted = false;
    const driftedTitles = [];
    const recordedFps = Array.isArray(meta.source_fingerprints)
      ? meta.source_fingerprints
      : String(meta.source_fingerprints || '').split(/[,，]/).map(s => s.trim()).filter(Boolean);

    const resolvedSourceNotes = [];
    for (const id of srcIds) {
      const n = noteById.get(id);
      if (n) resolvedSourceNotes.push(n);
    }

    for (const entry of recordedFps) {
      const atIdx = String(entry).lastIndexOf('@');
      if (atIdx <= 0) continue;
      const p = normalizePath(String(entry).slice(0, atIdx)).toLocaleLowerCase();
      const oldFp = String(entry).slice(atIdx + 1).trim();
      const srcNote = noteByPath.get(p);
      if (srcNote) {
        if (!resolvedSourceNotes.some(x => x.id === srcNote.id)) resolvedSourceNotes.push(srcNote);
        const curFp = computeNoteContentFingerprint(srcNote.source || '');
        if (oldFp && curFp !== oldFp) {
          fpDrifted = true;
          driftedTitles.push(cleanDisplayTitle(srcNote));
        }
      }
    }

    if ((evalRes.needsReview || fpDrifted) && resolvedSourceNotes.length > 0) {
      const recomputed = synthesizeKiwiEvolvedSkillMarkdown({
        skillTitle: cleanSkillTitle,
        topicName: cleanSkillTitle.replace(/^方法卡\s*·\s*/, ''),
        origin: String(meta.skill_origin || 'kiwi-recomputed'),
        sourceNotes: resolvedSourceNotes,
        versions,
        existingSource: sk.source || '',
        today,
      });
      staleSkills.push({
        skillNote: sk,
        noteId: sk.id,
        targetPath: normalizePath(sk.relativePath),
        folder: sk.folder || 'skills',
        cleanName: sk.stem || recomputed.cleanName,
        skillTitle: cleanSkillTitle,
        driftedCount: Math.max(evalRes.staleSources || 0, driftedTitles.length || 1),
        driftedTitles,
        sourceNotes: resolvedSourceNotes,
        previousSource: sk.source || '',
        nextSource: recomputed.markdown,
        preservedAnnotations: recomputed.preservedAnnotations,
      });
    }
  }

  // 2. Discover new Skill candidates from QA Wiki pages (wiki/qa/*.md or query_origin) & high-order ready clusters
  const newSkillCandidates = [];

  // 2a. Crystallized Q&A Wiki pages without a corresponding Skill card
  const qaWikiNotes = safePublic.filter(n => {
    const rel = normalizePath(n.relativePath).toLocaleLowerCase();
    const cat = String(n.metadata?.category || '').toLocaleLowerCase();
    return rel.startsWith('wiki/qa/') || cat === 'wiki-qa' || Boolean(n.metadata?.query_origin);
  });

  for (const qaNote of qaWikiNotes) {
    if (newSkillCandidates.length >= maxCandidates) break;
    const topic = cleanDisplayTitle(qaNote).replace(/^(?:Wiki|智识洞察)\s*·\s*/i, '').trim();
    if (!topic || coveredTopics.has(topic.toLocaleLowerCase()) || coveredSourceIds.has(qaNote.id)) continue;

    // Include cited upstream notes so the skill has rich provenance
    const upstreamNotes = [qaNote];
    for (const wl of extractWikiLinks(qaNote.source || '', qaNote.bodyFrom || 0)) {
      const targetKey = stripNumericPrefix(String(wl.target || '').trim()).toLocaleLowerCase();
      if (!targetKey || targetKey.includes('index.md')) continue;
      const hit = safePublic.find(cand =>
        cand.id !== qaNote.id &&
        cleanDisplayTitle(cand).toLocaleLowerCase() === targetKey &&
        !SYSTEM_WIKI_PATHS.has(normalizePath(cand.relativePath).toLocaleLowerCase()),
      );
      if (hit && !upstreamNotes.some(u => u.id === hit.id)) {
        upstreamNotes.push(hit);
        if (upstreamNotes.length >= 4) break;
      }
    }

    const built = synthesizeKiwiEvolvedSkillMarkdown({
      skillTitle: `方法卡 · ${topic}`,
      topicName: topic,
      origin: 'kiwi-qa-feedback',
      sourceNotes: upstreamNotes,
      versions,
      today,
    });
    coveredTopics.add(topic.toLocaleLowerCase());
    newSkillCandidates.push({
      kind: 'qa-wiki-to-skill',
      topic,
      skillTitle: built.title,
      cleanName: built.cleanName,
      folder: 'skills',
      targetPath: built.targetPath,
      sourceNotes: upstreamNotes,
      markdown: built.markdown,
      reason: `循证问答专页《${cleanDisplayTitle(qaNote)}》已沉淀成熟结论与 ${upstreamNotes.length} 篇溯源双链，可自动提炼为本地小模型可调用的 SOP 方法卡。`,
    });
  }

  // 2b. Ready Karpathy clusters with procedural steps not yet distilled into skills/
  for (const cl of (clusters || []).filter(c => c && c.phaseState === 'ready')) {
    if (newSkillCandidates.length >= maxCandidates) break;
    const topic = sanitizeFileStem(cl.name || cl.wikiTitle || '');
    if (!topic || coveredTopics.has(topic.toLocaleLowerCase())) continue;
    const clNotes = (cl.notes || [])
      .map(cn => noteById.get(cn.id) || noteByPath.get(normalizePath(cn.relativePath || '').toLocaleLowerCase()))
      .filter(Boolean);
    if (clNotes.length < 2) continue;

    // Require procedural density (headings or numbered/bulleted steps)
    const proceduralLines = clNotes.reduce((sum, n) => {
      const matches = String(n.source || '').match(/^\s*(?:\d+[.)]|[-*])\s+\S+/gm);
      return sum + (matches ? matches.length : 0);
    }, 0);
    if (proceduralLines < 3) continue;

    const built = synthesizeKiwiEvolvedSkillMarkdown({
      skillTitle: `方法卡 · ${topic}`,
      topicName: topic,
      origin: 'kiwi-topic-cluster',
      sourceNotes: clNotes.slice(0, 4),
      versions,
      today,
    });
    coveredTopics.add(topic.toLocaleLowerCase());
    newSkillCandidates.push({
      kind: 'cluster-to-skill',
      topic,
      skillTitle: built.title,
      cleanName: built.cleanName,
      folder: 'skills',
      targetPath: built.targetPath,
      sourceNotes: clNotes.slice(0, 4),
      markdown: built.markdown,
      reason: `成熟专题簇「${topic}」（渗流序参量 Φ = ${cl.phi}，聚合 ${clNotes.length} 篇源笔记）具备明确执行步骤，可内化为 7/7 合规的本地小模型方法卡。`,
    });
  }

  return {
    staleSkills: staleSkills.slice(0, maxCandidates),
    newSkillCandidates: newSkillCandidates.slice(0, maxCandidates),
  };
}

export function buildLocalLlmKiwiSkillPrompt(topicName = '', sourceNotes = []) {
  const contextLines = (sourceNotes || []).slice(0, 3).map((n, idx) => {
    const snippet = String(n.source || '')
      .replace(/^---[\s\S]*?---/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    return `[${idx + 1}] 《${cleanDisplayTitle(n)}》：${snippet}`;
  }).join('\n');

  return {
    systemPrompt: '你是 Inkloom 墨图 KIWI 方法卡提炼引擎。仅依据提供的笔记原文提炼 3~4 条简洁、可执行的方法步骤（每行以 `1. `、`2. ` 开头），严禁编造原文未出现的数据或寒暄。',
    userPrompt: `专题名称：${topicName}\n\n来源依据：\n${contextLines}\n\n请直接输出 3~4 条编号执行步骤：`,
  };
}
