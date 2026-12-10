import {
  extractWikiLinks,
  headingSlug,
  localDate,
  parseFrontMatter,
  parseVaultNote,
  parseWikiLinkBody,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { buildNoteResolver } from './vault-index.mjs';
import { noteBlocks, selectNoteContent } from './note-embeds.mjs';
import { whiteboardFromMarkdown } from './whiteboard-document.mjs';
import { exportWhiteboardSceneToJsonCanvas } from './spatial-canvas-graph.mjs';
import { getNotePrivacyState } from './karpathy-wiki-chronicle.mjs';
import {
  validateGbnfGrammarSyntax,
  buildProviderSafeAiPayload,
} from './kiwi-gbnf-pulse.mjs';

const BLOCK_ID_SUFFIX_RE = /[ \t]+\^([A-Za-z0-9][A-Za-z0-9_-]{0,47})[ \t]*$/;
const STANDALONE_BLOCK_LINE_RE = /^\s*(?:>\s*)*\^([A-Za-z0-9][A-Za-z0-9_-]{0,47})[ \t]*$/;

function fnv1aHex(input = '') {
  let hash = 0x811c9dc5;
  const str = String(input || '');
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeContentFingerprint(source = '') {
  const normalized = String(source ?? '');
  return `${normalized.length}:${fnv1aHex(normalized)}`;
}

function normalizePath(p = '') {
  return String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function cleanDisplayTitle(note = {}) {
  const raw = String(note?.cleanTitle || note?.title || note?.stem || note?.name || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return stripNumericPrefix(raw) || raw || '未命名笔记';
}

function detectNewline(source = '') {
  return String(source || '').includes('\r\n') ? '\r\n' : '\n';
}

function offsetToLineNumber(source = '', offset = 0) {
  const clamped = Math.max(0, Math.min(source.length, Number(offset) || 0));
  let line = 1;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function slugifyFilePart(raw = '', fallback = 'canvas-draft') {
  const cleaned = stripNumericPrefix(String(raw || '').trim())
    .replace(/\.(canvas|excalidraw|md|markdown)$/i, '')
    .replace(/[\s_-]+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/* ============================================================================
 * PART 1: Live Bidirectional Synced Block Engine (`![[Note#^block]]` & `![[Note#Heading]]`)
 * ========================================================================== */

/**
 * Inspects a target note + fragment (`^block-id`, `Heading`, or whole body ``)
 * and resolves exact character bounds, line range, optimistic concurrency hash,
 * and PRIV-001 editability guardrails.
 */
export function resolveLiveSyncedBlockSlice(noteOrSource, fragment = '', options = {}) {
  const noteObj = typeof noteOrSource === 'string'
    ? { id: 'inline-note', name: 'Inline.md', source: noteOrSource }
    : (noteOrSource || {});
  const source = String(noteObj.source ?? '');
  const privacy = getNotePrivacyState(noteObj);
  const expectedFingerprint = computeContentFingerprint(source);

  if (privacy.isEncrypted) {
    return {
      ok: false,
      editable: false,
      reason: 'encrypted-note',
      privacyLevel: privacy.level,
      message: '目标笔记已使用 AES-256-GCM 加密锁定，需先解锁后方可原位同步编辑。',
      expectedFingerprint,
    };
  }

  if (privacy.level === 'confidential' && !options.allowConfidential) {
    return {
      ok: false,
      editable: false,
      reason: 'confidential-isolated',
      privacyLevel: privacy.level,
      message: '目标笔记受 PRIV-001 机密隔离保护，禁止跨笔记原位穿透覆写，请前往源笔记编辑。',
      expectedFingerprint,
    };
  }

  const trimmedFragment = String(fragment || '').trim();
  const selection = selectNoteContent({ source }, trimmedFragment);
  if (selection.status !== 'ready') {
    return {
      ok: false,
      editable: false,
      reason: selection.status,
      privacyLevel: privacy.level,
      message: `无法唯一定位目标同步片段（状态：${selection.status}）。`,
      expectedFingerprint,
    };
  }

  const kind = !trimmedFragment
    ? 'whole-body'
    : trimmedFragment.startsWith('^')
      ? 'block'
      : 'heading';

  let editableText = selection.source;
  let replaceFrom = selection.from;
  let replaceTo = selection.to;
  let blockId = '';
  let headingLine = '';

  if (kind === 'block') {
    blockId = trimmedFragment.slice(1);
    replaceFrom = selection.from;
    replaceTo = selection.to;
    editableText = source.slice(replaceFrom, replaceTo).trimEnd();
  } else if (kind === 'heading') {
    const rawSlice = source.slice(selection.from, selection.to);
    const firstBreak = rawSlice.indexOf('\n');
    if (firstBreak >= 0) {
      headingLine = rawSlice.slice(0, firstBreak).replace(/\r$/, '');
    } else {
      headingLine = rawSlice.replace(/\r$/, '');
    }
    editableText = rawSlice.replace(/\s+$/, '');
  } else {
    editableText = source.slice(selection.from, selection.to).replace(/\s+$/, '');
  }

  const startLine = offsetToLineNumber(source, replaceFrom);
  const endLine = offsetToLineNumber(source, Math.max(replaceFrom, replaceTo - 1));

  return {
    ok: true,
    editable: true,
    kind,
    fragment: trimmedFragment,
    blockId,
    headingLine,
    privacyLevel: privacy.level,
    from: replaceFrom,
    to: replaceTo,
    markerFrom: selection.markerFrom ?? replaceTo,
    markerTo: selection.markerTo ?? replaceTo,
    startLine,
    endLine,
    editableText,
    expectedSource: source,
    expectedFingerprint,
  };
}

function stripAccidentalDuplicateBlockSuffix(text = '', blockId = '') {
  if (!blockId) return text;
  const lines = String(text || '').split(/\r?\n/);
  if (!lines.length) return text;
  const lastIdx = lines.length - 1;
  const escaped = blockId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const standaloneRe = new RegExp(`^\\s*(?:>\\s*)*\\^${escaped}[ \\t]*$`);
  if (lines.length > 1 && standaloneRe.test(lines[lastIdx])) {
    lines.pop();
    return lines.join('\n').trimEnd();
  }
  const trailingRe = new RegExp(`[ \\t]+\\^${escaped}[ \\t]*$`);
  if (trailingRe.test(lines[lastIdx])) {
    lines[lastIdx] = lines[lastIdx].replace(trailingRe, '');
  } else if (BLOCK_ID_SUFFIX_RE.test(lines[lastIdx])) {
    const m = BLOCK_ID_SUFFIX_RE.exec(lines[lastIdx]);
    if (m && m[1] === blockId) {
      lines[lastIdx] = lines[lastIdx].slice(0, m.index);
    }
  } else if (STANDALONE_BLOCK_LINE_RE.test(lines[lastIdx])) {
    const m = STANDALONE_BLOCK_LINE_RE.exec(lines[lastIdx]);
    if (m && m[1] === blockId && lines.length > 1) {
      lines.pop();
    }
  }
  return lines.join('\n').trimEnd();
}

function detectEmbedCycleOnWrite({
  hostNoteId = '',
  targetNoteId = '',
  fragment = '',
  nextDraftText = '',
  rawNotes = [],
}) {
  const normalizedNotes = Array.isArray(rawNotes) && rawNotes.length
    ? rawNotes.map(n => (n.aliases && n.cleanTitle ? n : parseVaultNote(n)))
    : [];
  const resolveId = normalizedNotes.length ? buildNoteResolver(normalizedNotes) : null;

  const embedsInDraft = extractWikiLinks(nextDraftText).filter(link => link.embed);
  for (const link of embedsInDraft) {
    const linkedId = link.target
      ? (resolveId ? resolveId(link.target, targetNoteId) : link.target)
      : targetNoteId;
    const sameFragment = String(link.heading || '').trim().toLowerCase() === String(fragment || '').trim().toLowerCase();
    if (linkedId && targetNoteId && linkedId === targetNoteId && (!fragment || sameFragment || !link.heading)) {
      return {
        cycle: true,
        offendingRaw: link.raw,
        message: `检测到自引用死循环（${link.raw} 指向目标笔记自身同步块），已拒绝写入。`,
      };
    }
    if (linkedId && hostNoteId && linkedId === hostNoteId) {
      return {
        cycle: true,
        offendingRaw: link.raw,
        message: `检测到双向递归死循环（同步块试图反向嵌入当前宿主笔记 ${link.raw}），已拒绝写入。`,
      };
    }
  }
  return { cycle: false, offendingRaw: '', message: '' };
}

/**
 * Applies an optimistic-concurrency atomic patch to a synced block or section inside
 * `targetNote`, strictly preserving YAML frontmatter, sibling sections/blocks,
 * original CRLF/LF line endings, and trailing `^block-id` anchors.
 */
export function applyLiveSyncedBlockPatch({
  targetNote,
  fragment = '',
  nextContent = '',
  expectedFingerprint = '',
  expectedSource = undefined,
  hostNoteId = '',
  rawNotes = [],
  allowConfidential = false,
} = {}) {
  const noteObj = typeof targetNote === 'string'
    ? { id: 'target-note', name: 'Target.md', source: targetNote }
    : (targetNote || {});
  const currentSource = String(noteObj.source ?? '');
  const actualFingerprint = computeContentFingerprint(currentSource);

  if (expectedSource !== undefined && expectedSource !== currentSource) {
    return {
      ok: false,
      conflict: true,
      reason: 'optimistic-lock-conflict',
      message: '源笔记已在外部或其他视图发生修改（乐观锁版本不一致），已保留您的草稿，请刷新后再试。',
      actualFingerprint,
    };
  }

  if (expectedFingerprint && expectedFingerprint !== actualFingerprint) {
    return {
      ok: false,
      conflict: true,
      reason: 'optimistic-lock-conflict',
      message: '源笔记指纹已变化（乐观锁冲突），已保留当前编辑内容，绝不静默覆盖外部改动。',
      actualFingerprint,
    };
  }

  const slice = resolveLiveSyncedBlockSlice(noteObj, fragment, { allowConfidential });
  if (!slice.ok) {
    return {
      ok: false,
      conflict: false,
      reason: slice.reason,
      message: slice.message,
      actualFingerprint,
    };
  }

  const newline = detectNewline(currentSource);
  const normalizedInput = String(nextContent ?? '').replaceAll('\r\n', '\n');

  if (!normalizedInput.trim()) {
    return {
      ok: false,
      conflict: false,
      reason: 'empty-content',
      message: '同步块内容不能为空；如需移除引用，请在宿主笔记中删除 `![[...]]` 标记。',
      actualFingerprint,
    };
  }

  const cycleCheck = detectEmbedCycleOnWrite({
    hostNoteId,
    targetNoteId: noteObj.id || '',
    fragment: slice.fragment,
    nextDraftText: normalizedInput,
    rawNotes,
  });
  if (cycleCheck.cycle) {
    return {
      ok: false,
      conflict: false,
      reason: 'embed-cycle',
      message: cycleCheck.message,
      actualFingerprint,
    };
  }

  let replacementSegment = '';
  let finalAnchorFragment = slice.fragment;

  if (slice.kind === 'block') {
    const cleanedBlockBody = stripAccidentalDuplicateBlockSuffix(normalizedInput, slice.blockId);
    if (!cleanedBlockBody.trim()) {
      return {
        ok: false,
        conflict: false,
        reason: 'empty-content',
        message: '去除块标识后正文不能为空。',
        actualFingerprint,
      };
    }
    replacementSegment = cleanedBlockBody.split('\n').join(newline);
    // Ensure a space or newline separates content and `^block-id` if `source.slice(slice.to, slice.markerTo)` starts right at `^`
    const suffixInOriginal = currentSource.slice(slice.to, slice.markerTo);
    const beforeMarkerChar = slice.to > slice.from ? currentSource.slice(slice.to - 1, slice.to) : ' ';
    let separator = '';
    if (suffixInOriginal.startsWith('^')) {
      if (beforeMarkerChar === '\n') {
        separator = slice.to >= 2 && currentSource.slice(slice.to - 2, slice.to) === '\r\n' ? '\r\n' : '\n';
      } else {
        separator = ' ';
      }
    }
    const nextSource = currentSource.slice(0, slice.from)
      + replacementSegment
      + separator
      + currentSource.slice(slice.to);

    // Verify that the block anchor still resolves uniquely after patch!
    const verifyBlocks = noteBlocks(nextSource).filter(b => b.id === slice.blockId);
    if (verifyBlocks.length !== 1) {
      return {
        ok: false,
        conflict: false,
        reason: 'broken-block-anchor',
        message: '多段结构无法承载单行尾块锚点 `^' + slice.blockId + '`，请保持在同一段落、列表项或引用块内，或改用 `#章节标题` 同步。',
        actualFingerprint,
      };
    }

    const nextFingerprint = computeContentFingerprint(nextSource);
    return {
      ok: true,
      conflict: false,
      changed: nextSource !== currentSource,
      kind: slice.kind,
      noteId: noteObj.id || '',
      fragment: finalAnchorFragment,
      previousSource: currentSource,
      previousFingerprint: actualFingerprint,
      nextSource,
      nextFingerprint,
      undoRecord: {
        noteId: noteObj.id || '',
        path: noteObj.path || '',
        relativePath: noteObj.relativePath || '',
        fragment: finalAnchorFragment,
        previousSource: currentSource,
        previousFingerprint: actualFingerprint,
        appliedSource: nextSource,
        appliedFingerprint: nextFingerprint,
        createdAt: new Date().toISOString(),
      },
    };
  }

  if (slice.kind === 'heading') {
    let workingLines = normalizedInput.trimEnd().split('\n');
    // If user omitted the leading `# Heading` line while editing body, preserve the original heading line automatically
    if (slice.headingLine && !/^#{1,6}\s+\S/.test(workingLines[0] || '')) {
      workingLines = [slice.headingLine, '', ...workingLines];
    } else if (/^#{1,6}\s+(.+)$/.test(workingLines[0] || '')) {
      const m = /^#{1,6}\s+(.+)$/.exec(workingLines[0]);
      finalAnchorFragment = m[1].trim();
    }
    const hasTrailingBlank = slice.to < currentSource.length;
    replacementSegment = workingLines.join(newline) + (hasTrailingBlank ? newline + newline : newline);
    const nextSource = currentSource.slice(0, slice.from) + replacementSegment + currentSource.slice(slice.to);
    const verifySelection = selectNoteContent({ source: nextSource }, finalAnchorFragment);
    if (verifySelection.status !== 'ready') {
      return {
        ok: false,
        conflict: false,
        reason: 'broken-heading-anchor',
        message: `编辑后章节标题“${finalAnchorFragment}”不再唯一或无法解析，已阻止写入以保护双链结构。`,
        actualFingerprint,
      };
    }
    const nextFingerprint = computeContentFingerprint(nextSource);
    return {
      ok: true,
      conflict: false,
      changed: nextSource !== currentSource,
      kind: slice.kind,
      noteId: noteObj.id || '',
      fragment: finalAnchorFragment,
      previousSource: currentSource,
      previousFingerprint: actualFingerprint,
      nextSource,
      nextFingerprint,
      undoRecord: {
        noteId: noteObj.id || '',
        path: noteObj.path || '',
        relativePath: noteObj.relativePath || '',
        fragment: finalAnchorFragment,
        previousSource: currentSource,
        previousFingerprint: actualFingerprint,
        appliedSource: nextSource,
        appliedFingerprint: nextFingerprint,
        createdAt: new Date().toISOString(),
      },
    };
  }

  // Whole-body transclusion (`![[Note]]`): preserve YAML frontmatter untouched
  const strippedInput = normalizedInput.replace(/^\uFEFF?---\n[\s\S]*?\n---\n?/, '').trimEnd();
  replacementSegment = strippedInput.split('\n').join(newline) + newline;
  const nextSource = currentSource.slice(0, slice.from) + replacementSegment;
  const nextFingerprint = computeContentFingerprint(nextSource);

  return {
    ok: true,
    conflict: false,
    changed: nextSource !== currentSource,
    kind: slice.kind,
    noteId: noteObj.id || '',
    fragment: '',
    previousSource: currentSource,
    previousFingerprint: actualFingerprint,
    nextSource,
    nextFingerprint,
    undoRecord: {
      noteId: noteObj.id || '',
      path: noteObj.path || '',
      relativePath: noteObj.relativePath || '',
      fragment: '',
      previousSource: currentSource,
      previousFingerprint: actualFingerprint,
      appliedSource: nextSource,
      appliedFingerprint: nextFingerprint,
      createdAt: new Date().toISOString(),
    },
  };
}

/**
 * Verifies optimistic lock against `appliedFingerprint` and restores `previousSource` losslessly.
 */
export function buildLiveSyncedBlockRollback(currentNoteOrSource, undoRecord) {
  if (!undoRecord || typeof undoRecord.previousSource !== 'string') {
    return { ok: false, conflict: false, message: '暂无可回退的同步块历史快照。' };
  }
  const currentSource = typeof currentNoteOrSource === 'string'
    ? currentNoteOrSource
    : String(currentNoteOrSource?.source ?? '');
  const currentFp = computeContentFingerprint(currentSource);
  if (undoRecord.appliedFingerprint && currentFp !== undoRecord.appliedFingerprint) {
    return {
      ok: false,
      conflict: true,
      message: '目标笔记在同步回写后又发生了新改动，已拒绝强制覆盖，请手动核对。',
    };
  }
  return {
    ok: true,
    conflict: false,
    noteId: undoRecord.noteId || '',
    restoredSource: undoRecord.previousSource,
    restoredFingerprint: undoRecord.previousFingerprint || computeContentFingerprint(undoRecord.previousSource),
  };
}

/* ============================================================================
 * PART 2: Spatial Canvas / Whiteboard DAG Compiler (Topological Sort + Cycle Breaking)
 * ========================================================================== */

export const CANVAS_DAG_GBNF_GRAMMAR = [
  'root ::= "{" ws "\\"thesis\\":" ws "\\"" sentence "\\"" ws "," ws "\\"arcSummary\\":" ws "\\"" sentence "\\"" ws "," ws "\\"tags\\":" ws taglist ws "}" ws',
  'ws ::= [ \\t\\n]*',
  'leadchar ::= [A-Za-z0-9\\u4e00-\\u9fa5]',
  'char ::= [A-Za-z0-9 ,\':;()\\u4e00-\\u9fa5\\u3001\\uff0c\\uff1a\\uff1b\\uff08\\uff09-]',
  'sentence ::= leadchar char char char char+ ("." | "。" | "!" | "?" | "！" | "？")',
  'slugtag ::= [a-zA-Z0-9\\u4e00-\\u9fa5] [a-zA-Z0-9\\u4e00-\\u9fa5-]+',
  'taglist ::= "[" ws "\\"" slugtag "\\"" ("," ws "\\"" slugtag "\\"" )? ("," ws "\\"" slugtag "\\"" )? ws "]"',
].join('\n');

export function buildCanvasDagGbnfRequest(dagAnalysis, providerConfig = {}) {
  const check = validateGbnfGrammarSyntax(CANVAS_DAG_GBNF_GRAMMAR);
  if (!check.valid) {
    throw new Error(`Canvas DAG GBNF 语法自检失败: ${check.issues.join('; ')}`);
  }
  const orderedTitles = (dagAnalysis?.orderedNodes || [])
    .slice(0, 8)
    .map((n, idx) => `${idx + 1}. ${n.title}${n.incomingLabels?.length ? ` (承接: ${n.incomingLabels.join('/')})` : ''}`)
    .join('\n');
  const baseRequest = {
    ...providerConfig,
    maxTokens: 160,
    temperature: 0.15,
    repeatPenalty: 1.18,
    grammar: CANVAS_DAG_GBNF_GRAMMAR,
    systemPrompt: 'You are Inkloom Spatial Canvas DAG synthesizer. Output valid JSON with thesis, arcSummary, and tags strictly grounded in the topological chapter sequence.',
    userPrompt: `Canvas Title: "${dagAnalysis?.boardTitle || '空间白板推演'}"\nTopological Sequence:\n${orderedTitles || '1. 核心命题'}\nSynthesize overarching thesis and narrative arc in JSON.`,
  };
  return buildProviderSafeAiPayload(baseRequest);
}

function normalizeCanvasInputToGraph(canvasOrSceneOrMarkdown) {
  if (!canvasOrSceneOrMarkdown) return { nodes: [], edges: [], boardTitle: '空间白板' };

  if (typeof canvasOrSceneOrMarkdown === 'string') {
    const trimmed = canvasOrSceneOrMarkdown.trim();
    if (trimmed.startsWith('{')) {
      const parsedJson = JSON.parse(trimmed);
      return normalizeCanvasInputToGraph(parsedJson);
    }
    const fm = parseFrontMatter(canvasOrSceneOrMarkdown.replace(/^\uFEFF/, ''));
    const boardTitle = cleanDisplayTitle({ title: fm.metadata?.title || '空间白板' });
    const wb = whiteboardFromMarkdown(canvasOrSceneOrMarkdown);
    return {
      ...extractExcalidrawSceneGraphWithLabels(wb.scene),
      boardTitle,
    };
  }

  if (canvasOrSceneOrMarkdown.type === 'excalidraw' || Array.isArray(canvasOrSceneOrMarkdown.elements)) {
    return {
      ...extractExcalidrawSceneGraphWithLabels(canvasOrSceneOrMarkdown),
      boardTitle: cleanDisplayTitle({ title: canvasOrSceneOrMarkdown.title || '空间白板' }),
    };
  }

  if (Array.isArray(canvasOrSceneOrMarkdown.nodes)) {
    return {
      nodes: structuredClone(canvasOrSceneOrMarkdown.nodes || []),
      edges: structuredClone(canvasOrSceneOrMarkdown.edges || []),
      boardTitle: cleanDisplayTitle({ title: canvasOrSceneOrMarkdown.title || '空间白板' }),
    };
  }

  return { nodes: [], edges: [], boardTitle: '空间白板' };
}

function extractExcalidrawSceneGraphWithLabels(scene = {}) {
  const baseCanvas = exportWhiteboardSceneToJsonCanvas(scene);
  const active = (scene.elements || []).filter(el => el && !el.isDeleted);
  const textElements = active.filter(el => el.type === 'text' && el.text);
  const nodeRectIds = new Set(baseCanvas.nodes.map(n => n.id));

  // Attach arrow labels from bound text or midpoint nearby text elements
  const arrowLabelById = new Map();
  for (const arrow of active.filter(el => el.type === 'arrow')) {
    let label = '';
    if (Array.isArray(arrow.boundElements)) {
      const boundTextRef = arrow.boundElements.find(b => b && b.type === 'text');
      if (boundTextRef) {
        const tEl = textElements.find(t => t.id === boundTextRef.id);
        if (tEl?.text) label = String(tEl.text).trim();
      }
    }
    if (!label) {
      const containerText = textElements.find(t => t.containerId === arrow.id);
      if (containerText?.text) label = String(containerText.text).trim();
    }
    if (!label) {
      const pts = Array.isArray(arrow.points) && arrow.points.length >= 2
        ? arrow.points
        : [[0, 0], [arrow.width || 100, arrow.height || 0]];
      const midX = (arrow.x || 0) + (pts[0][0] + pts[pts.length - 1][0]) / 2;
      const midY = (arrow.y || 0) + (pts[0][1] + pts[pts.length - 1][1]) / 2;
      const nearText = textElements.find(t =>
        !nodeRectIds.has(t.id) &&
        Math.hypot((t.x || 0) - midX, (t.y || 0) - midY) <= 72,
      );
      if (nearText?.text) label = String(nearText.text).trim();
    }
    if (label) arrowLabelById.set(arrow.id, label);
  }

  // Remove free-floating midpoint edge-label texts from standalone `nodes` so they don't become spurious chapters
  const consumedEdgeLabelTexts = new Set(arrowLabelById.values());
  const filteredNodes = baseCanvas.nodes.filter(n => {
    if (n.type === 'group') return false;
    if (n.type === 'text' && consumedEdgeLabelTexts.has(String(n.text || '').trim()) && String(n.text || '').trim().length <= 24) {
      return false;
    }
    return true;
  });

  const enrichedEdges = baseCanvas.edges.map(e => ({
    ...e,
    label: arrowLabelById.get(e.id) || e.label || '',
  }));

  return {
    nodes: filteredNodes,
    edges: enrichedEdges,
  };
}

function extractFirstMeaningfulExcerpt(source = '', maxChars = 360) {
  const clean = String(source || '').replace(/^\uFEFF/, '');
  const fm = parseFrontMatter(clean);
  const body = clean.slice(fm.bodyFrom);
  const lines = body.split(/\r?\n/);
  const kept = [];
  let startLine = offsetToLineNumber(clean, fm.bodyFrom);
  let firstContentLine = null;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;
    if (firstContentLine === null) firstContentLine = startLine + i;
    kept.push(trimmed.replace(BLOCK_ID_SUFFIX_RE, ''));
    if (kept.join('\n').length >= maxChars) break;
  }

  const text = kept.join('\n\n').slice(0, maxChars).trim();
  return {
    excerpt: text,
    citeLine: firstContentLine || 1,
  };
}

/**
 * Analyzes an Obsidian `.canvas` JSON, Excalidraw scene, or Inkloom `.md` whiteboard into a
 * Cycle-Safe Directed Acyclic Graph (DAG):
 * - Resolves `file` / `[[Note#Heading]]` / `text` / `link` cards against `rawNotes`
 * - Enforces `PRIV-001` physical isolation: confidential / encrypted notes are excluded from compiled text
 * - Detects directed cycles via DFS back-edge discovery and deterministically breaks minimal feedback arcs
 *   (prioritizing spatial backward edges where `from.y > to.y` or `from.x > to.x`)
 * - Computes deterministic Kahn topological ordering with spatial `(y, x, id)` tie-breaking and longest-path `depth`
 */
export function analyzeCanvasDagTopology(canvasInput, rawNotes = [], options = {}) {
  const { nodes: rawNodes, edges: rawEdges, boardTitle } = normalizeCanvasInputToGraph(canvasInput);
  const parsedNotes = (rawNotes || []).map(n => (n.aliases && n.cleanTitle ? n : parseVaultNote(n)));
  const noteById = new Map(parsedNotes.map(n => [n.id, n]));
  const resolveId = buildNoteResolver(parsedNotes);

  const validNodes = [];
  const excludedPrivateNodes = [];

  for (const rawNode of rawNodes || []) {
    if (!rawNode || !rawNode.id || rawNode.type === 'group') continue;
    const x = Number.isFinite(rawNode.x) ? Number(rawNode.x) : 0;
    const y = Number.isFinite(rawNode.y) ? Number(rawNode.y) : 0;

    let linkedTarget = '';
    let linkedFragment = rawNode.subpath ? String(rawNode.subpath).replace(/^#/, '') : '';

    if (rawNode.type === 'file' && rawNode.file) {
      linkedTarget = String(rawNode.file).replace(/\.(md|markdown)$/i, '');
    } else if (rawNode.type === 'text' && typeof rawNode.text === 'string') {
      const firstWiki = /^\s*\[\[([^\][\n]+)\]\]/.exec(rawNode.text);
      if (firstWiki) {
        const parsedLink = parseWikiLinkBody(firstWiki[1]);
        linkedTarget = parsedLink.target;
        if (parsedLink.heading) linkedFragment = parsedLink.heading;
      }
    }

    let resolvedNote = null;
    if (linkedTarget) {
      const resolvedId = resolveId(linkedTarget);
      if (resolvedId && noteById.has(resolvedId)) {
        resolvedNote = noteById.get(resolvedId);
      }
    }

    if (resolvedNote) {
      const priv = getNotePrivacyState(resolvedNote);
      if (priv.isEncrypted || (priv.level === 'confidential' && !options.allowConfidential)) {
        excludedPrivateNodes.push({
          canvasNodeId: rawNode.id,
          noteId: resolvedNote.id,
          title: cleanDisplayTitle(resolvedNote),
          privacyLevel: priv.level,
          isEncrypted: priv.isEncrypted,
        });
        continue;
      }
      let bodyText = '';
      let citeLine = 1;
      if (linkedFragment) {
        const sel = selectNoteContent(resolvedNote, linkedFragment);
        if (sel.status === 'ready') {
          bodyText = sel.source.replace(BLOCK_ID_SUFFIX_RE, '').trim();
          citeLine = offsetToLineNumber(resolvedNote.source || '', sel.from);
        }
      }
      if (!bodyText) {
        const ex = extractFirstMeaningfulExcerpt(resolvedNote.source || '', options.maxExcerptChars || 420);
        bodyText = ex.excerpt;
        citeLine = ex.citeLine;
      }
      validNodes.push({
        id: String(rawNode.id),
        kind: 'vault-note',
        noteId: resolvedNote.id,
        relativePath: normalizePath(resolvedNote.relativePath || resolvedNote.name || ''),
        title: cleanDisplayTitle(resolvedNote) + (linkedFragment ? ` · ${linkedFragment}` : ''),
        baseTitle: cleanDisplayTitle(resolvedNote),
        fragment: linkedFragment,
        citeLine,
        bodyText: bodyText || `（详见原笔记 [[${cleanDisplayTitle(resolvedNote)}]]）`,
        privacyLevel: priv.level,
        x,
        y,
      });
      continue;
    }

    if (rawNode.type === 'link' && rawNode.url) {
      validNodes.push({
        id: String(rawNode.id),
        kind: 'external-link',
        noteId: '',
        relativePath: '',
        title: String(rawNode.label || rawNode.url).slice(0, 64),
        baseTitle: String(rawNode.url),
        fragment: '',
        citeLine: null,
        bodyText: `外部参考链接：${rawNode.url}`,
        privacyLevel: 'public',
        x,
        y,
      });
      continue;
    }

    const rawCardText = String(rawNode.text || rawNode.file || '').trim();
    if (!rawCardText) continue;
    const textLines = rawCardText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const firstLine = (textLines[0] || '画布卡片').replace(/^#{1,6}\s+/, '').replace(/^📄\s*/, '').slice(0, 56);
    const restBody = textLines.length > 1 ? textLines.slice(1).join('\n') : firstLine;

    validNodes.push({
      id: String(rawNode.id),
      kind: 'canvas-card',
      noteId: '',
      relativePath: '',
      title: firstLine || '画布节点',
      baseTitle: firstLine || '画布节点',
      fragment: '',
      citeLine: null,
      bodyText: restBody,
      privacyLevel: 'public',
      x,
      y,
    });
  }

  // Spatial comparator: top-to-bottom (with 36px row band tolerance), then left-to-right, then deterministic ID
  const spatialCompare = (a, b) => {
    const rowBandA = Math.round(a.y / 36);
    const rowBandB = Math.round(b.y / 36);
    if (rowBandA !== rowBandB) return rowBandA - rowBandB;
    if (a.x !== b.x) return a.x - b.x;
    return a.id.localeCompare(b.id);
  };

  validNodes.sort(spatialCompare);
  const nodeMap = new Map(validNodes.map(n => [n.id, n]));

  // Deduplicate parallel edges between same (from -> to)
  const dedupedEdges = [];
  const seenEdgePair = new Map();
  for (const e of rawEdges || []) {
    const fromId = String(e?.fromNode || e?.source || '');
    const toId = String(e?.toNode || e?.target || '');
    if (!fromId || !toId || fromId === toId || !nodeMap.has(fromId) || !nodeMap.has(toId)) continue;
    const pairKey = `${fromId}->${toId}`;
    const label = String(e?.label || '').trim();
    if (seenEdgePair.has(pairKey)) {
      const existing = seenEdgePair.get(pairKey);
      if (label && !existing.label.includes(label)) {
        existing.label = existing.label ? `${existing.label} / ${label}` : label;
      }
      continue;
    }
    const edgeObj = {
      id: String(e.id || pairKey),
      from: fromId,
      to: toId,
      label,
    };
    seenEdgePair.set(pairKey, edgeObj);
    dedupedEdges.push(edgeObj);
  }

  // Deterministic Cycle Detection & Feedback Arc Breaking:
  // Order outgoing edges forward spatially first so backward spatial edges (`to` is above/left of `from`)
  // are naturally classified as feedback back-edges when a cycle exists.
  const adjRaw = new Map(validNodes.map(n => [n.id, []]));
  for (const edge of dedupedEdges) {
    adjRaw.get(edge.from).push(edge);
  }
  for (const list of adjRaw.values()) {
    list.sort((e1, e2) => {
      const target1 = nodeMap.get(e1.to);
      const target2 = nodeMap.get(e2.to);
      return spatialCompare(target1, target2);
    });
  }

  const visitState = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const brokenCycleEdges = [];
  const brokenEdgeIds = new Set();

  const dfsBreakCycles = uId => {
    visitState.set(uId, 1);
    for (const edge of adjRaw.get(uId) || []) {
      const state = visitState.get(edge.to) || 0;
      if (state === 1) {
        brokenEdgeIds.add(edge.id);
        brokenCycleEdges.push({
          ...edge,
          fromTitle: nodeMap.get(edge.from)?.title || edge.from,
          toTitle: nodeMap.get(edge.to)?.title || edge.to,
        });
      } else if (state === 0) {
        dfsBreakCycles(edge.to);
      }
    }
    visitState.set(uId, 2);
  };

  for (const node of validNodes) {
    if (!visitState.get(node.id)) {
      dfsBreakCycles(node.id);
    }
  }

  const dagEdges = dedupedEdges.filter(e => !brokenEdgeIds.has(e.id));
  const inDegree = new Map(validNodes.map(n => [n.id, 0]));
  const outAdj = new Map(validNodes.map(n => [n.id, []]));
  const inEdgesByNode = new Map(validNodes.map(n => [n.id, []]));
  const depthByNode = new Map(validNodes.map(n => [n.id, 0]));

  for (const edge of dagEdges) {
    outAdj.get(edge.from).push(edge);
    inEdgesByNode.get(edge.to).push(edge);
    inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1);
  }

  // Kahn's Topological Sort with Priority Queue ordered by `spatialCompare`
  const readyQueue = validNodes.filter(n => (inDegree.get(n.id) || 0) === 0);
  readyQueue.sort(spatialCompare);

  const orderedNodes = [];
  while (readyQueue.length > 0) {
    const current = readyQueue.shift();
    const incoming = inEdgesByNode.get(current.id) || [];
    const outgoing = outAdj.get(current.id) || [];
    const depth = depthByNode.get(current.id) || 0;

    orderedNodes.push({
      ...current,
      orderIndex: orderedNodes.length + 1,
      depth,
      incomingEdges: incoming.map(e => ({
        fromId: e.from,
        fromTitle: nodeMap.get(e.from)?.title || e.from,
        label: e.label,
      })),
      incomingLabels: incoming.map(e => e.label).filter(Boolean),
      outgoingEdges: outgoing.map(e => ({
        toId: e.to,
        toTitle: nodeMap.get(e.to)?.title || e.to,
        label: e.label,
      })),
    });

    for (const edge of outgoing) {
      const nextDepth = Math.max(depthByNode.get(edge.to) || 0, depth + 1);
      depthByNode.set(edge.to, nextDepth);
      const nextDeg = (inDegree.get(edge.to) || 1) - 1;
      inDegree.set(edge.to, nextDeg);
      if (nextDeg === 0) {
        readyQueue.push(nodeMap.get(edge.to));
        readyQueue.sort(spatialCompare);
      }
    }
  }

  const maxDepth = orderedNodes.reduce((m, n) => Math.max(m, n.depth), 0);

  return {
    boardTitle: String(options.boardTitle || boardTitle || '空间白板推演').trim(),
    nodeCount: orderedNodes.length,
    edgeCount: dagEdges.length,
    cycleBrokenCount: brokenCycleEdges.length,
    brokenCycleEdges,
    excludedPrivateCount: excludedPrivateNodes.length,
    excludedPrivateNodes,
    maxDepth,
    orderedNodes,
    dagEdges,
  };
}

/**
 * Compiles a Canvas DAG topology into either:
 * - `manuscript` (structured multi-section Markdown draft with `#L` line provenance & cycle notes)
 * - `slides` (Marp/Reveal-compatible `---` slide deck outline)
 */
export function compileCanvasDagManuscript(canvasInput, rawNotes = [], options = {}) {
  const mode = options.mode === 'slides' ? 'slides' : 'manuscript';
  const today = options.today || localDate();
  const dag = options.precomputedDag || analyzeCanvasDagTopology(canvasInput, rawNotes, options);
  const title = String(options.title || `${dag.boardTitle} · ${mode === 'slides' ? '拓扑演示大纲' : '空间拓扑推演长稿'}`).trim();
  const slug = slugifyFilePart(dag.boardTitle, 'canvas-dag');
  const targetFolder = 'wiki/canvas';
  const targetFileName = `${today}-${slug}-${mode === 'slides' ? 'slides' : 'manuscript'}`;
  const targetRelativePath = `${targetFolder}/${targetFileName}.md`;

  const llmSummary = options.llmSynthesis && typeof options.llmSynthesis === 'object'
    ? options.llmSynthesis
    : null;

  const tags = Array.isArray(llmSummary?.tags) && llmSummary.tags.length
    ? llmSummary.tags.slice(0, 4)
    : ['canvas-dag', mode === 'slides' ? 'slide-deck' : 'manuscript', 'kiwi-compiled'];

  const fmLines = [
    '---',
    `title: "${title.replaceAll('"', '\\"')}"`,
    `date: ${today}`,
    `category: ${mode === 'slides' ? 'canvas-slides' : 'canvas-manuscript'}`,
    'status: draft',
    `dag_nodes: ${dag.nodeCount}`,
    `dag_edges: ${dag.edgeCount}`,
    `dag_cycles_broken: ${dag.cycleBrokenCount}`,
    `privacy_excluded: ${dag.excludedPrivateCount}`,
    `tags: [${tags.map(t => `"${String(t).replaceAll('"', '')}"`).join(', ')}]`,
    '---',
  ];

  if (mode === 'slides') {
    const slides = [];
    slides.push([
      `# ${title}`,
      '',
      `> 空间白板 DAG 拓扑演示大纲 · 共 **${dag.nodeCount}** 节 · 拓扑深度 **${dag.maxDepth + 1}** 层`,
      llmSummary?.thesis ? `\n**核心命题**：${llmSummary.thesis}` : '',
      llmSummary?.arcSummary ? `\n**推演脉络**：${llmSummary.arcSummary}` : '',
    ].filter(Boolean).join('\n'));

    for (const node of dag.orderedNodes) {
      const upstreamNote = node.incomingEdges.length
        ? `承接前置：${node.incomingEdges.map(e => `《${e.fromTitle}》${e.label ? `（${e.label}）` : ''}`).join('、')}`
        : '推演起点（入度为 0）';
      const citeToken = node.kind === 'vault-note' && node.relativePath
        ? `出处：[[${node.baseTitle}${node.fragment ? `#${node.fragment}` : ''}]]（\`${node.relativePath}#L${node.citeLine || 1}\`）`
        : '来源：画布原生推演卡片';

      slides.push([
        `## ${node.orderIndex}. ${node.title}`,
        '',
        `- **拓扑层级**：L${node.depth + 1} · ${upstreamNote}`,
        `- **核心论据**：${node.bodyText.replace(/\n+/g, '\n  ')}`,
        `- **可溯源锚点**：${citeToken}`,
      ].join('\n'));
    }

    if (dag.brokenCycleEdges.length > 0) {
      slides.push([
        '## 附录：环路反馈切断记录',
        '',
        ...dag.brokenCycleEdges.map(c => `- ↻ 反馈边已转为回环注记：《${c.fromTitle}》 → 《${c.toTitle}》${c.label ? `（${c.label}）` : ''}`),
      ].join('\n'));
    }

    const markdown = `${fmLines.join('\n')}\n\n${slides.join('\n\n---\n\n')}\n`;
    return {
      ok: true,
      mode,
      title,
      folder: targetFolder,
      fileName: targetFileName,
      relativePath: targetRelativePath,
      markdown,
      dag,
    };
  }

  // Manuscript mode: rich structured chapters with transition callouts & exact #L provenance
  const sections = [];
  sections.push(`# ${title}`);
  sections.push(
    `> 由空间白板 **《${dag.boardTitle}》** 经 Kahn 有向无环图（DAG）拓扑排序自动汇编：共纳入 **${dag.nodeCount}** 个节点、**${dag.edgeCount}** 条有向推导边`
    + (dag.cycleBrokenCount > 0 ? `，自动切断 **${dag.cycleBrokenCount}** 条回环反馈边` : '')
    + (dag.excludedPrivateCount > 0 ? `，并按 \`PRIV-001\` 物理隔离排除了 **${dag.excludedPrivateCount}** 篇机密笔记` : '')
    + '。',
  );

  if (llmSummary?.thesis || llmSummary?.arcSummary) {
    sections.push([
      '## 导言与全篇推演主线',
      '',
      llmSummary.thesis ? `- **核心论点**：${llmSummary.thesis}` : '',
      llmSummary.arcSummary ? `- **论证弧线**：${llmSummary.arcSummary}` : '',
    ].filter(Boolean).join('\n'));
  }

  const topoMapLines = dag.orderedNodes.map(n => {
    const indent = '  '.repeat(Math.min(4, n.depth));
    const via = n.incomingLabels.length ? ` _(${n.incomingLabels.join(', ')})_` : '';
    return `${indent}- **§${n.orderIndex}** ${n.title}${via}`;
  });
  if (topoMapLines.length > 0) {
    sections.push(['## 拓扑章节脉络图', '', ...topoMapLines].join('\n'));
  }

  for (const node of dag.orderedNodes) {
    const chLines = [`## ${node.orderIndex}. ${node.title}`];
    if (node.incomingEdges.length > 0) {
      const transitions = node.incomingEdges
        .map(e => `《${e.fromTitle}》${e.label ? ` — *${e.label}* →` : ' →'}`)
        .join(' ； ');
      chLines.push('', `> **逻辑承接（拓扑层 L${node.depth + 1}）**：${transitions}`);
    }
    chLines.push('', node.bodyText);
    if (node.kind === 'vault-note' && node.relativePath) {
      const wikiRef = `[[${node.baseTitle}${node.fragment ? `#${node.fragment}` : ''}]]`;
      chLines.push('', `*原文溯源：${wikiRef} · \`${node.relativePath}#L${node.citeLine || 1}\`*`);
    }
    sections.push(chLines.join('\n'));
  }

  if (dag.brokenCycleEdges.length > 0) {
    sections.push([
      '## 闭环反馈与辩证回溯说明',
      '',
      '以下白板连接构成双向或环形反馈回路，编译器已保留正向主干并在此记录反馈关系：',
      '',
      ...dag.brokenCycleEdges.map(
        c => `- **《${c.fromTitle}》 ↺ 《${c.toTitle}》**${c.label ? `（关系：${c.label}）` : ''}`,
      ),
    ].join('\n'));
  }

  const citationFootnotes = dag.orderedNodes
    .filter(n => n.kind === 'vault-note' && n.relativePath)
    .map((n, idx) => `${idx + 1}. [[${n.baseTitle}${n.fragment ? `#${n.fragment}` : ''}]] — \`${n.relativePath}#L${n.citeLine || 1}\``);
  if (citationFootnotes.length > 0) {
    sections.push(['## 参考文献与笔记溯源索引', '', ...citationFootnotes].join('\n'));
  }

  const markdown = `${fmLines.join('\n')}\n\n${sections.join('\n\n')}\n`;

  return {
    ok: true,
    mode,
    title,
    folder: targetFolder,
    fileName: targetFileName,
    relativePath: targetRelativePath,
    markdown,
    dag,
  };
}
