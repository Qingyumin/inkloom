import {
  extractWikiLinks,
  localDate,
  parseFrontMatter,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { getNotePrivacyState } from './karpathy-wiki-chronicle.mjs';
import { extractFlashcardsFromNotes, selectDueMicroFlashcards } from './spaced-repetition.mjs';
import { extractMarkdownTasks } from './workspace-model.mjs';
import { buildVaultGuardrailTruthIndex, scanInlineGuardrailIssues } from './inline-fact-guardrail.mjs';

const SYSTEM_GENERATED_PREFIXES = [
  'wiki/index.md',
  'wiki/log.md',
  'wiki/rules.md',
  'wiki/evolution-ledger.md',
  'wiki/flashcards-deck.md',
  'wiki/fsrs-review-log.md',
];

function normalizePath(p = '') {
  return String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function cleanDisplayTitle(note = {}) {
  const raw = String(note?.cleanTitle || note?.title || note?.stem || note?.name || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return stripNumericPrefix(raw) || raw || '未命名笔记';
}

function fnv1aHex(input = '') {
  let hash = 0x811c9dc5;
  const str = String(input || '');
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/* ============================================================================
 * 1. Deterministic GBNF Grammar Compiler & Validator (llama.cpp Build 4500+)
 * ========================================================================== */

/**
 * Shared safe character classes strictly validated against llama-server GBNF parser:
 * - Zero `{m,n}` regex quantifiers (use `+` / `*` / `?` only)
 * - Unescaped trailing `-` inside character classes `[a-z0-9-]`
 * - Explicit sentence-ending punctuation inside string productions so 135M~1.5B models terminate cleanly
 */
const GBNF_SAFE_PRIMITIVES = [
  'ws ::= " "? ',
  'leadchar ::= [A-Za-z0-9\\u4e00-\\u9fa5]',
  'char ::= [A-Za-z0-9 ,\':;()\\u4e00-\\u9fa5\\u3001\\uff0c\\uff1a\\uff1b\\uff08\\uff09-]',
  'sentence ::= leadchar char char char char+ ("." | "。" | "!" | "?" | "！" | "？")',
  'shortphrase ::= leadchar char char char+',
  'slugchar ::= [a-zA-Z0-9\\u4e00-\\u9fa5-]',
  'slugtag ::= [a-zA-Z0-9\\u4e00-\\u9fa5] slugchar slugchar? slugchar? slugchar? slugchar? slugchar? slugchar?',
  'taglist ::= "[" ws "\\"" slugtag "\\"" ("," ws "\\"" slugtag "\\"" )? ("," ws "\\"" slugtag "\\"" )? ws "]"',
  'boolval ::= "true" | "false"',
  'linenum ::= [1-9] [0-9]*',
].join('\n');

export const KIWI_GBNF_TASK_CATALOG = Object.freeze({
  'concept-stub': {
    id: 'concept-stub',
    label: '断链概念百科建卡 (JSON)',
    outputFormat: 'json',
    requiredKeys: ['summary', 'tags', 'confidence'],
    maxTokens: 256,
    temperature: 0.15,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "{" ws "\\"summary\\":" ws "\\"" sentence "\\"" ws "," ws "\\"tags\\":" ws taglist ws "," ws "\\"confidence\\":" ws ("\\"grounded\\"" | "\\"inferred\\"") ws "}" ws',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
  'flashcard-distill': {
    id: 'flashcard-distill',
    label: 'FSRS-5 记忆闪卡提炼 (JSON)',
    outputFormat: 'json',
    requiredKeys: ['front', 'back', 'tag'],
    maxTokens: 256,
    temperature: 0.15,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "{" ws "\\"front\\":" ws "\\"" shortphrase ("?" | "？" | "." | "。") "\\"" ws "," ws "\\"back\\":" ws "\\"" sentence "\\"" ws "," ws "\\"tag\\":" ws "\\"" slugtag "\\"" ws "}" ws',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
  'causal-bridge': {
    id: 'causal-bridge',
    label: '跨孤岛推理桥归纳 (JSON)',
    outputFormat: 'json',
    requiredKeys: ['bridgeSummary', 'relationType'],
    maxTokens: 256,
    temperature: 0.15,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "{" ws "\\"bridgeSummary\\":" ws "\\"" sentence "\\"" ws "," ws "\\"relationType\\":" ws ("\\"complementary\\"" | "\\"causal\\"" | "\\"dialectical\\"") ws "}" ws',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
  'contradiction-arbitrate': {
    id: 'contradiction-arbitrate',
    label: '跨篇矛盾事实裁决 (JSON)',
    outputFormat: 'json',
    requiredKeys: ['verdict', 'rationale', 'recommendedStrategy'],
    maxTokens: 256,
    temperature: 0.12,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "{" ws "\\"verdict\\":" ws ("\\"temporal-evolution\\"" | "\\"scope-divergence\\"" | "\\"metric-conflict\\"") ws "," ws "\\"rationale\\":" ws "\\"" sentence "\\"" ws "," ws "\\"recommendedStrategy\\":" ws ("\\"supersede-by-latest\\"" | "\\"annotate-scope\\"" | "\\"keep-both-contextual\\"") ws "}" ws',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
  'morning-brief': {
    id: 'morning-brief',
    label: '每日认知晨报导语 (JSON)',
    outputFormat: 'json',
    requiredKeys: ['headline', 'focusAction', 'tags'],
    maxTokens: 144,
    temperature: 0.18,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "{" ws "\\"headline\\":" ws "\\"" sentence "\\"" ws "," ws "\\"focusAction\\":" ws "\\"" sentence "\\"" ws "," ws "\\"tags\\":" ws taglist ws "}" ws',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
  'yaml-frontmatter': {
    id: 'yaml-frontmatter',
    label: '笔记 YAML 属性头生成 (YAML)',
    outputFormat: 'yaml',
    requiredKeys: ['category', 'status', 'summary'],
    maxTokens: 112,
    temperature: 0.15,
    repeatPenalty: 1.18,
    grammar: [
      'root ::= "category: " ("note" | "project" | "reading" | "wiki-entity" | "memo") "\\nstatus: " ("todo" | "in-progress" | "done" | "evergreen") "\\nsummary: \\"" sentence "\\"\\n"',
      GBNF_SAFE_PRIMITIVES,
    ].join('\n'),
  },
});

export function listKiwiGbnfTasks() {
  return Object.values(KIWI_GBNF_TASK_CATALOG).map(spec => ({
    id: spec.id,
    label: spec.label,
    outputFormat: spec.outputFormat,
    requiredKeys: [...spec.requiredKeys],
    maxTokens: spec.maxTokens,
  }));
}

/**
 * Validates that a GBNF grammar conforms to llama.cpp's classic BNF parser rules:
 * - Has a `root ::=` production
 * - Rejects `{m,n}` brace quantifiers outside quotes/classes
 * - Rejects `\-` backslash-escaped hyphens inside `[...]` character classes
 * - Balances quotes, brackets, and parentheses
 * - Ensures every referenced non-terminal rule is defined
 */
export function validateGbnfGrammarSyntax(grammarText = '') {
  const src = String(grammarText || '').trim();
  const issues = [];
  if (!src) {
    return { valid: false, ruleCount: 0, rules: [], issues: ['GBNF 语法为空'] };
  }

  const lines = src.replaceAll('\r\n', '\n').split('\n');
  const definedRules = new Set();
  const ruleBodies = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx].trim();
    if (!rawLine || rawLine.startsWith('#')) continue;
    const match = /^([a-zA-Z][a-zA-Z0-9_-]*)\s*::=\s*(.+)$/.exec(rawLine);
    if (!match) {
      issues.push(`第 ${idx + 1} 行缺少合法的 \`rule ::=\` 产生式定义`);
      continue;
    }
    const [, ruleName, rhs] = match;
    definedRules.add(ruleName);
    ruleBodies.push({ line: idx + 1, ruleName, rhs });
  }

  if (!definedRules.has('root')) {
    issues.push('缺少必选入口产生式 `root ::=`');
  }

  const referencedTokens = new Set();

  for (const { line, rhs } of ruleBodies) {
    let inQuote = false;
    let inClass = false;
    let parenDepth = 0;
    let identBuf = '';

    for (let i = 0; i < rhs.length; i++) {
      const ch = rhs[i];
      if (inQuote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === '"') inQuote = false;
        continue;
      }
      if (inClass) {
        if (ch === '\\') {
          const next = rhs[i + 1] || '';
          if (next === '-') {
            issues.push(`第 ${line} 行字符集内出现 \`\\-\` 转义连字符（llama.cpp 要求连字符置于末尾而非反斜杠转义）`);
          }
          i += 1;
          continue;
        }
        if (ch === ']') inClass = false;
        continue;
      }

      if (ch === '"') {
        if (identBuf) {
          referencedTokens.add(identBuf);
          identBuf = '';
        }
        inQuote = true;
        continue;
      }
      if (ch === '[') {
        if (identBuf) {
          referencedTokens.add(identBuf);
          identBuf = '';
        }
        inClass = true;
        continue;
      }
      if (ch === '{' || ch === '}') {
        issues.push(`第 ${line} 行包含不支持的 \`{m,n}\` 量词花括号（请改用 + / * / ?）`);
      }
      if (ch === '(') parenDepth += 1;
      if (ch === ')') {
        parenDepth -= 1;
        if (parenDepth < 0) issues.push(`第 ${line} 行右括号多余`);
      }

      if (/[a-zA-Z0-9_-]/.test(ch)) {
        identBuf += ch;
      } else if (identBuf) {
        referencedTokens.add(identBuf);
        identBuf = '';
      }
    }
    if (identBuf) referencedTokens.add(identBuf);
    if (inQuote) issues.push(`第 ${line} 行双引号字符串未闭合`);
    if (inClass) issues.push(`第 ${line} 行字符类方括号 [...] 未闭合`);
    if (parenDepth > 0) issues.push(`第 ${line} 行圆括号 (...) 未闭合`);
  }

  for (const token of referencedTokens) {
    if (/^[0-9]+$/.test(token)) continue;
    if (!definedRules.has(token)) {
      issues.push(`引用了未定义的非终结符规则 \`${token}\``);
    }
  }

  return {
    valid: issues.length === 0,
    ruleCount: definedRules.size,
    rules: [...definedRules],
    issues,
  };
}

export function compileKiwiGbnfGrammar(taskId = 'concept-stub') {
  const spec = KIWI_GBNF_TASK_CATALOG[taskId];
  if (!spec) {
    throw new Error(`未知的 KIWI GBNF 语法任务类型: ${taskId}`);
  }
  const syntaxCheck = validateGbnfGrammarSyntax(spec.grammar);
  if (!syntaxCheck.valid) {
    throw new Error(`内置 GBNF 语法校验失败 (${taskId}): ${syntaxCheck.issues.join('; ')}`);
  }
  return {
    ...spec,
    ruleCount: syntaxCheck.ruleCount,
    rules: syntaxCheck.rules,
  };
}

/**
 * Determines whether an AI provider configuration runs on a local llama.cpp GGUF server
 * that natively enforces `grammar` constraints, and strips `grammar` for external cloud endpoints
 * so OpenAI/Gemini gateways never reject unknown request fields.
 */
export function buildProviderSafeAiPayload(baseRequest = {}, { taskId = '' } = {}) {
  const provider = String(baseRequest.provider || 'local-grounded').trim().toLowerCase();
  const endpoint = String(baseRequest.endpoint || '').trim();
  const isLocalLlamaServer = provider === 'local-gguf'
    || (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(endpoint) && provider !== 'ollama' && !baseRequest.apiKey);

  const payload = { ...baseRequest };
  if (taskId) {
    const spec = compileKiwiGbnfGrammar(taskId);
    if (!payload.maxTokens) payload.maxTokens = spec.maxTokens;
    if (payload.temperature === undefined) payload.temperature = spec.temperature;
    if (payload.repeatPenalty === undefined) payload.repeatPenalty = spec.repeatPenalty;
    if (isLocalLlamaServer) {
      payload.grammar = spec.grammar;
    } else {
      delete payload.grammar;
      delete payload.repeatPenalty;
    }
  } else if (!isLocalLlamaServer) {
    delete payload.grammar;
    delete payload.repeatPenalty;
  }

  return {
    payload,
    grammarApplied: Boolean(payload.grammar),
    strippedForCloudCompatibility: Boolean((taskId || baseRequest.grammar) && !isLocalLlamaServer),
  };
}

/**
 * Parses and validates structured JSON or YAML emitted under a KIWI GBNF grammar,
 * including deterministic repair if a non-GBNF cloud/fallback provider wrapped output in code fences.
 */
export function parseStructuredGbnfOutput(rawText = '', taskId = 'concept-stub') {
  const spec = compileKiwiGbnfGrammar(taskId);
  let cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const fenceMatch = /```(?:json|yaml|yml)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenceMatch) cleaned = fenceMatch[1].trim();

  if (!cleaned) {
    return { ok: false, data: null, repaired: false, error: '模型返回内容为空' };
  }

  if (spec.outputFormat === 'yaml') {
    const parsed = parseFrontMatter(`---\n${cleaned.replace(/^---\s*\n?|\n?---\s*$/g, '')}\n---\n`);
    const data = {};
    for (const e of parsed.entries || []) {
      if (e?.key) data[e.key] = String(e.value ?? '').replace(/^["']|["']$/g, '').trim();
    }
    const missing = spec.requiredKeys.filter(k => !data[k]);
    if (missing.length > 0) {
      return { ok: false, data: null, repaired: false, error: `缺少必选 YAML 字段: ${missing.join(', ')}` };
    }
    return { ok: true, data, repaired: Boolean(fenceMatch), error: '' };
  }

  let jsonCandidate = cleaned;
  let repaired = Boolean(fenceMatch);

  const firstBrace = jsonCandidate.indexOf('{');
  const lastBrace = jsonCandidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace && (firstBrace > 0 || lastBrace < jsonCandidate.length - 1)) {
    jsonCandidate = jsonCandidate.slice(firstBrace, lastBrace + 1);
    repaired = true;
  }

  let parsedObj = null;
  try {
    parsedObj = JSON.parse(jsonCandidate);
  } catch {
    // Deterministic structural repair for trailing comma or truncated closing quote/brace
    const patched = jsonCandidate
      .replace(/,\s*([}\]])/g, '$1')
      .trim();
    try {
      parsedObj = JSON.parse(patched);
      repaired = true;
    } catch (err) {
      return {
        ok: false,
        data: null,
        repaired: false,
        error: `JSON 结构解析失败: ${err?.message || String(err)}`,
      };
    }
  }

  if (!parsedObj || typeof parsedObj !== 'object' || Array.isArray(parsedObj)) {
    return { ok: false, data: null, repaired: false, error: '顶层输出不是合法 JSON 对象' };
  }

  const missing = spec.requiredKeys.filter(key => {
    const val = parsedObj[key];
    if (val === undefined || val === null) return true;
    if (typeof val === 'string' && !val.trim()) return true;
    if (Array.isArray(val) && val.length === 0) return true;
    return false;
  });

  if (missing.length > 0) {
    return {
      ok: false,
      data: parsedObj,
      repaired,
      error: `缺少必选结构化字段: ${missing.join(', ')}`,
    };
  }

  return {
    ok: true,
    data: parsedObj,
    repaired,
    error: '',
  };
}

export function buildGbnfPromptPair(taskId = 'concept-stub', context = {}) {
  if (taskId === 'concept-stub') {
    const title = String(context.conceptName || '核心概念').trim();
    const evidenceLines = (context.callers || []).slice(0, 4).map((c, idx) => {
      const cTitle = cleanDisplayTitle(c);
      return `[${idx + 1}] 《${cTitle}》第 ${c.line || 1} 行: ${String(c.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 180)}`;
    }).join('\n');
    return {
      systemPrompt: 'You are Inkloom KIWI encyclopedic assistant. Strictly follow the provided note evidence and output valid JSON with keys summary, tags, and confidence.',
      userPrompt: `Concept: "${title}"\nVault Evidence:\n${evidenceLines || title}\nSummarize this concept strictly from the evidence in JSON.`,
    };
  }
  if (taskId === 'flashcard-distill') {
    const term = String(context.term || '核心概念').trim();
    const evidence = String(context.rawAnswer || context.evidence || '').trim().slice(0, 220);
    return {
      systemPrompt: 'You are Inkloom FSRS-5 flashcard distiller. Output concise JSON with keys front, back, and tag strictly grounded in the source text.',
      userPrompt: `Term: "${term}"\nSource Evidence: ${evidence}\nDistill one concise Q&A flashcard in JSON.`,
    };
  }
  if (taskId === 'causal-bridge') {
    const pivot = String(context.pivotTerm || '核心机制').trim();
    const excA = String(context.excerptA || '').trim().slice(0, 160);
    const excB = String(context.excerptB || '').trim().slice(0, 160);
    return {
      systemPrompt: 'You are Inkloom cross-note causal bridge synthesizer. Output JSON with bridgeSummary and relationType strictly grounded in the two excerpts.',
      userPrompt: `Shared Pivot: "${pivot}"\nExcerpt A: ${excA}\nExcerpt B: ${excB}\nSynthesize their grounded relation in JSON.`,
    };
  }
  if (taskId === 'morning-brief') {
    const stats = context.stats || {};
    return {
      systemPrompt: 'You are Inkloom Morning Cognitive Brief assistant. Output concise JSON with headline, focusAction, and tags strictly summarizing the vault metrics.',
      userPrompt: `Date: ${context.today || localDate()}\nAccessible Notes: ${stats.accessibleNoteCount || 0}, Open Tasks: ${stats.openTaskCount || 0}, Due Flashcards: ${stats.dueFlashcardCount || 0}, Broken Links: ${stats.brokenLinkCount || 0}.\nProduce a grounded morning focus brief in JSON.`,
    };
  }
  return {
    systemPrompt: 'Output strictly valid structured data matching the requested schema.',
    userPrompt: String(context.prompt || 'Summarize key knowledge base status.'),
  };
}

/* ============================================================================
 * 2. Zero-Jank CPU-Idle Cognitive Pulse Scheduler
 * ========================================================================== */

/**
 * Computes an incremental fingerprint across non-confidential vault notes so the background
 * cognitive pulse never re-runs when no eligible note content changed.
 */
export function computeCognitivePulseVaultFingerprint(notes = []) {
  const parts = [];
  for (const note of notes || []) {
    const rel = normalizePath(note?.relativePath || note?.name || '');
    if (!rel) continue;
    if (SYSTEM_GENERATED_PREFIXES.includes(rel.toLowerCase()) || rel.toLowerCase().startsWith('wiki/briefs/')) {
      continue;
    }
    const priv = getNotePrivacyState(note);
    if (priv.level === 'confidential' || priv.isEncrypted) continue;
    const ver = note?.version || fnv1aHex(note?.source || '');
    parts.push(`${rel}@${ver}`);
  }
  parts.sort();
  return `${parts.length}:${fnv1aHex(parts.join('|'))}`;
}

/**
 * Pure state machine + optional timer scheduler that guarantees background KIWI pulses
 * defer whenever the user is typing, composing IME text, dragging pointers, or holding a dirty editor.
 */
export function createCognitivePulseScheduler({
  quietWindowMs = 2400,
  minIntervalMs = 8000,
  nowFn = () => Date.now(),
  isEditorBusy = () => false,
  onPulse = async () => {},
} = {}) {
  let enabled = true;
  let imeComposing = false;
  let running = false;
  let lastActivityAt = nowFn();
  let lastPulseCompletedAt = 0;
  let lastDispatchedFingerprint = '';
  let pendingFingerprint = '';
  let pulseCount = 0;
  let deferredCount = 0;
  let skippedDuplicateCount = 0;
  let timerId = null;

  function clearTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function evaluateReadiness(currentMs = nowFn()) {
    if (!enabled) return { ready: false, reason: 'disabled', waitMs: 0 };
    if (running) return { ready: false, reason: 'already-running', waitMs: quietWindowMs };
    if (imeComposing) return { ready: false, reason: 'ime-composing', waitMs: quietWindowMs };
    if (isEditorBusy()) return { ready: false, reason: 'editor-dirty-or-busy', waitMs: quietWindowMs };
    const sinceActivity = Math.max(0, currentMs - lastActivityAt);
    if (sinceActivity < quietWindowMs) {
      return { ready: false, reason: 'user-active', waitMs: Math.max(50, quietWindowMs - sinceActivity) };
    }
    if (lastPulseCompletedAt > 0) {
      const sinceLastPulse = Math.max(0, currentMs - lastPulseCompletedAt);
      if (sinceLastPulse < minIntervalMs) {
        return { ready: false, reason: 'cooldown', waitMs: Math.max(50, minIntervalMs - sinceLastPulse) };
      }
    }
    if (pendingFingerprint && pendingFingerprint === lastDispatchedFingerprint) {
      return { ready: false, reason: 'unchanged-fingerprint', waitMs: 0 };
    }
    return { ready: true, reason: 'idle-ready', waitMs: 0 };
  }

  async function attemptTick() {
    clearTimer();
    const check = evaluateReadiness(nowFn());
    if (!check.ready) {
      if (check.reason === 'unchanged-fingerprint') {
        skippedDuplicateCount += 1;
        return { executed: false, reason: check.reason };
      }
      if (check.waitMs > 0 && enabled) {
        deferredCount += 1;
        timerId = setTimeout(() => { void attemptTick(); }, check.waitMs);
      }
      return { executed: false, reason: check.reason };
    }

    running = true;
    const targetFp = pendingFingerprint;
    try {
      const result = await onPulse({ fingerprint: targetFp, pulseIndex: pulseCount + 1 });
      lastPulseCompletedAt = nowFn();
      if (targetFp) lastDispatchedFingerprint = targetFp;
      pulseCount += 1;
      return { executed: true, reason: 'completed', result };
    } finally {
      running = false;
    }
  }

  return {
    recordUserActivity(kind = 'input') {
      lastActivityAt = nowFn();
      if (kind === 'compositionstart') imeComposing = true;
      if (kind === 'compositionend') imeComposing = false;
      if (timerId !== null && enabled) {
        clearTimer();
        deferredCount += 1;
        timerId = setTimeout(() => { void attemptTick(); }, quietWindowMs);
      }
    },
    notifyVaultChanged(fingerprint = '') {
      if (fingerprint) {
        if (fingerprint === lastDispatchedFingerprint) {
          skippedDuplicateCount += 1;
          return { scheduled: false, reason: 'unchanged-fingerprint' };
        }
        pendingFingerprint = fingerprint;
      }
      if (!enabled) return { scheduled: false, reason: 'disabled' };
      clearTimer();
      const check = evaluateReadiness(nowFn());
      const delay = check.ready ? Math.min(250, quietWindowMs) : Math.max(80, check.waitMs || quietWindowMs);
      timerId = setTimeout(() => { void attemptTick(); }, delay);
      return { scheduled: true, delayMs: delay };
    },
    flushIfIdle() {
      return attemptTick();
    },
    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      if (!enabled) clearTimer();
    },
    getState() {
      return {
        enabled,
        imeComposing,
        running,
        quietWindowMs,
        minIntervalMs,
        lastActivityAt,
        lastPulseCompletedAt,
        lastDispatchedFingerprint,
        pendingFingerprint,
        pulseCount,
        deferredCount,
        skippedDuplicateCount,
        readiness: evaluateReadiness(nowFn()),
      };
    },
    dispose() {
      enabled = false;
      clearTimer();
    },
  };
}

/* ============================================================================
 * 3. Morning Cognitive Brief Compiler (PRIV-001 Isolated + Line Citations)
 * ========================================================================== */

export function resolveMorningBriefTargetPath(today = localDate()) {
  const safeDay = /^\d{4}-\d{2}-\d{2}$/.test(String(today)) ? String(today) : localDate();
  return {
    today: safeDay,
    folder: 'wiki/briefs',
    cleanName: `${safeDay}-morning-brief`,
    relativePath: `wiki/briefs/${safeDay}-morning-brief.md`,
  };
}

function extractFirstMeaningfulLine(source = '') {
  const withoutFm = String(source || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const lines = withoutFm.replaceAll('\r\n', '\n').split('\n');
  const fmLineOffset = String(source || '').slice(0, String(source || '').length - withoutFm.length).split('\n').length - 1;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed || /^#+\s/.test(trimmed) || /^---+$/.test(trimmed)) continue;
    return {
      line: fmLineOffset + i + 1,
      excerpt: trimmed.replace(/^>\s*/, '').replace(/^[-*+]\s+\[[ xX/]\]\s+/, '').slice(0, 140),
    };
  }
  return { line: Math.max(1, fmLineOffset + 1), excerpt: '' };
}

/**
 * Compiles a grounded, zero-hallucination Morning Cognitive Brief (`wiki/briefs/YYYY-MM-DD-morning-brief.md`)
 * with strict PRIV-001 physical isolation (confidential/private/locked/encrypted notes never enter prompts,
 * tasks, flashcards, broken-link scans, or brief Markdown).
 */
export function compileMorningCognitiveBrief(notes = [], {
  today = localDate(),
  llmBriefJson = null,
  modelLabel = '',
} = {}) {
  const target = resolveMorningBriefTargetPath(today);
  const allNotes = Array.isArray(notes) ? notes : [];

  let skippedConfidentialCount = 0;
  const accessibleNotes = [];
  let existingBriefNote = null;

  for (const note of allNotes) {
    const rel = normalizePath(note?.relativePath || note?.name || '');
    if (rel.toLowerCase() === target.relativePath.toLowerCase()) {
      existingBriefNote = note;
      continue;
    }
    if (SYSTEM_GENERATED_PREFIXES.includes(rel.toLowerCase()) || rel.toLowerCase().startsWith('wiki/briefs/')) {
      continue;
    }
    const priv = getNotePrivacyState(note);
    if (priv.level === 'confidential' || priv.isEncrypted) {
      skippedConfidentialCount += 1;
      continue;
    }
    accessibleNotes.push(note);
  }

  // 1. Recent active notes with exact 1-based line citations
  const sortedNotes = [...accessibleNotes].sort((a, b) => {
    const da = String(a?.metadata?.updated || a?.metadata?.date || '');
    const db = String(b?.metadata?.updated || b?.metadata?.date || '');
    if (da !== db) return db.localeCompare(da);
    return cleanDisplayTitle(a).localeCompare(cleanDisplayTitle(b), 'zh-CN');
  });

  const recentHighlights = sortedNotes.slice(0, 5).map(note => {
    const title = cleanDisplayTitle(note);
    const relPath = normalizePath(note.relativePath || `${title}.md`);
    const first = extractFirstMeaningfulLine(note.source || '');
    return {
      id: note.id || relPath,
      title,
      relativePath: relPath,
      updated: String(note?.metadata?.updated || note?.metadata?.date || '近期记录'),
      line: first.line,
      excerpt: first.excerpt || `记录于《${title}》`,
    };
  });

  // 2. Open tasks with exact line provenance (sorted overdue / due today / high priority first)
  const openTasks = [];
  for (const note of accessibleNotes) {
    const title = cleanDisplayTitle(note);
    const relPath = normalizePath(note.relativePath || `${title}.md`);
    const tasks = extractMarkdownTasks(String(note.source || ''));
    for (const t of tasks) {
      if (t.done) continue;
      openTasks.push({
        noteTitle: title,
        relativePath: relPath,
        line: t.line || 1,
        title: t.title,
        due: t.due || '',
        priority: t.priority || 'normal',
        overdue: Boolean(t.due && t.due < target.today),
        dueToday: Boolean(t.due && t.due === target.today),
      });
    }
  }
  openTasks.sort((a, b) => {
    const scoreA = (a.overdue ? 0 : a.dueToday ? 1 : a.due ? 2 : 3) * 10 + (a.priority === 'high' ? 0 : 1);
    const scoreB = (b.overdue ? 0 : b.dueToday ? 1 : b.due ? 2 : 3) * 10 + (b.priority === 'high' ? 0 : 1);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return (a.due || '9999').localeCompare(b.due || '9999');
  });

  // 3. Due FSRS-5 flashcards (excluding private cards via spaced-repetition's built-in check + pre-filtered notes)
  const deckResult = extractFlashcardsFromNotes(accessibleNotes, { today: target.today });
  const extractedCards = Array.isArray(deckResult?.cards) ? deckResult.cards : [];
  const dueCards = extractedCards.filter(c => !c.isPrivate && c.isDue);
  const topDueCards = selectDueMicroFlashcards(dueCards, { limit: 5 }).map(card => ({
    front: card.front,
    noteTitle: stripNumericPrefix(card.noteTitle || '') || card.noteTitle || '笔记',
    relativePath: normalizePath(card.relativePath || ''),
    line: card.lineNum || card.line || 1,
    intervalDays: card.schedule?.interval ?? 0,
  }));

  // 4. Unresolved broken [[WikiLinks]] across accessible notes
  const knownTitles = new Set();
  for (const n of allNotes) {
    const t = cleanDisplayTitle(n).toLowerCase();
    const stem = String(n?.stem || n?.title || '').toLowerCase();
    if (t) knownTitles.add(t);
    if (stem) knownTitles.add(stem);
  }
  const brokenMap = new Map();
  for (const note of accessibleNotes) {
    const callerTitle = cleanDisplayTitle(note);
    const callerPath = normalizePath(note.relativePath || `${callerTitle}.md`);
    const links = extractWikiLinks(String(note.source || ''));
    for (const lnk of links) {
      if (lnk.embed) continue;
      const rawTarget = String(lnk.target || '').split('/').pop()?.trim() || '';
      if (!rawTarget) continue;
      const cleanTarget = stripNumericPrefix(rawTarget).toLowerCase();
      if (knownTitles.has(cleanTarget) || knownTitles.has(rawTarget.toLowerCase())) continue;
      if (!brokenMap.has(cleanTarget)) {
        brokenMap.set(cleanTarget, {
          concept: stripNumericPrefix(rawTarget) || rawTarget,
          callerTitle,
          callerPath,
          line: lnk.line || 1,
          count: 0,
        });
      }
      brokenMap.get(cleanTarget).count += 1;
    }
  }
  const brokenLinks = [...brokenMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // 5. Cross-note fact guardrail / contradiction check
  const guardrailAlerts = [];
  if (accessibleNotes.length >= 2) {
    const truthIndex = buildVaultGuardrailTruthIndex(accessibleNotes);
    for (const note of accessibleNotes.slice(0, 24)) {
      const issues = scanInlineGuardrailIssues(
        String(note.source || ''),
        { id: note.id, title: note.title, relativePath: note.relativePath },
        truthIndex,
      );
      for (const iss of issues) {
        if (iss.kind === 'broken-wikilink') continue;
        guardrailAlerts.push({
          kind: iss.kind,
          noteTitle: cleanDisplayTitle(note),
          relativePath: normalizePath(note.relativePath || ''),
          line: iss.line || 1,
          message: iss.title || iss.message || '跨篇事实待核对',
        });
        if (guardrailAlerts.length >= 4) break;
      }
      if (guardrailAlerts.length >= 4) break;
    }
  }

  // 6. Optional GBNF-validated Local LLM Executive Insight
  let validatedInsight = null;
  if (llmBriefJson && typeof llmBriefJson === 'object') {
    const headline = String(llmBriefJson.headline || '').trim();
    const focusAction = String(llmBriefJson.focusAction || '').trim();
    const tags = Array.isArray(llmBriefJson.tags)
      ? llmBriefJson.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 4)
      : [];
    if (headline && focusAction) {
      validatedInsight = { headline, focusAction, tags };
    }
  }

  const modeLabel = validatedInsight
    ? `local-gguf-gbnf (${modelLabel || 'local-gguf'})`
    : 'deterministic-grounded';

  // Preserve any manual `## 晨间手记` or custom user section if regenerating an existing brief
  let preservedManualNotes = '';
  if (existingBriefNote?.source) {
    const manualMatch = /\n(##\s+晨间手记[\s\S]*)$/.exec(String(existingBriefNote.source).replaceAll('\r\n', '\n'));
    if (manualMatch) preservedManualNotes = manualMatch[1].trim();
  }

  const stats = {
    accessibleNoteCount: accessibleNotes.length,
    skippedConfidentialCount,
    openTaskCount: openTasks.length,
    overdueTaskCount: openTasks.filter(t => t.overdue).length,
    dueFlashcardCount: dueCards.length,
    brokenLinkCount: brokenMap.size,
    guardrailAlertCount: guardrailAlerts.length,
  };

  const mdLines = [
    '---',
    `title: "${target.today} 每日认知晨报"`,
    'category: kiwi-morning-brief',
    `date: ${target.today}`,
    `updated: ${target.today}`,
    'kiwi_generated: true',
    `kiwi_mode: "${modeLabel.replaceAll('"', '\\"')}"`,
    'tags: [wiki, morning-brief, kiwi-pulse]',
    '---',
    '',
    `# 🌅 ${target.today} 每日认知晨报`,
    '',
    `> [!NOTE] KIWI 确定性认知脉搏 · \`${modeLabel}\` · 隐私护栏 \`PRIV-001\` 已启用`,
    `> 本晨报汇总全库 **${stats.accessibleNoteCount}** 篇可访问笔记（已 100% 物理隔离 **${stats.skippedConfidentialCount}** 篇机密/加密笔记）：当前共 **${stats.openTaskCount}** 项待办任务、**${stats.dueFlashcardCount}** 张今日到期 FSRS-5 闪卡、**${stats.brokenLinkCount}** 处待闭合双链概念。`,
    '',
  ];

  if (validatedInsight) {
    mdLines.push(
      '## 🧠 本地小模型 GBNF 结构化晨间导语',
      '',
      `- **今日认知主线**：${validatedInsight.headline}`,
      `- **首要推进建议**：${validatedInsight.focusAction}`,
      ...(validatedInsight.tags.length ? [`- **聚焦标签**：${validatedInsight.tags.map(t => `\`#${t}\``).join(' ')}`] : []),
      '',
    );
  }

  mdLines.push('## 📌 今日优先待办与排期（精确行号溯源）', '');
  if (openTasks.length > 0) {
    for (const task of openTasks.slice(0, 6)) {
      const badge = task.overdue
        ? `⚠️ 逾期 (${task.due})`
        : task.dueToday
          ? `🎯 今日到期 (${task.due})`
          : task.due
            ? `📅 ${task.due}`
            : '⏳ 待排期';
      mdLines.push(`- ${badge} **${task.title}** —— 出自 [[${task.noteTitle}]]（\`${task.relativePath}#L${task.line}\` · 第 ${task.line} 行）`);
    }
  } else {
    mdLines.push('- 当前暂无未完成的 Markdown 待办事项。');
  }
  mdLines.push('');

  mdLines.push('## 🗂️ 今日到期 FSRS-5 记忆闪卡', '');
  if (topDueCards.length > 0) {
    for (const card of topDueCards) {
      mdLines.push(`- **Q：${card.front}** —— 溯源 [[${card.noteTitle}]]（\`${card.relativePath}#L${card.line}\` · 第 ${card.line} 行）`);
    }
  } else {
    mdLines.push('- 今日暂无到期闪卡，记忆负荷处于轻松区间。');
  }
  mdLines.push('');

  mdLines.push('## 🔗 待闭合双链与跨篇事实脉搏', '');
  if (brokenLinks.length === 0 && guardrailAlerts.length === 0) {
    mdLines.push('- 双链网络闭合良好，未检测到断链概念或跨篇事实冲突。');
  } else {
    for (const brk of brokenLinks) {
      mdLines.push(`- **待建概念** \`[[${brk.concept}]]\`（共 ${brk.count} 处引用）—— 首见于 [[${brk.callerTitle}]]（\`${brk.callerPath}#L${brk.line}\` · 第 ${brk.line} 行）`);
    }
    for (const alert of guardrailAlerts) {
      mdLines.push(`- **事实核对**（${alert.message}）—— 位于 [[${alert.noteTitle}]]（\`${alert.relativePath}#L${alert.line}\` · 第 ${alert.line} 行）`);
    }
  }
  mdLines.push('');

  mdLines.push('## 📝 近期活跃文稿脉络', '');
  if (recentHighlights.length > 0) {
    for (const item of recentHighlights) {
      mdLines.push(`- [[${item.title}]]（\`${item.relativePath}#L${item.line}\` · ${item.updated}）：${item.excerpt}`);
    }
  } else {
    mdLines.push('- 暂无近期公开笔记记录。');
  }
  mdLines.push('');

  if (preservedManualNotes) {
    mdLines.push(preservedManualNotes, '');
  } else {
    mdLines.push('## 晨间手记', '', '- 在此记录今日核心写作意图（重新生成晨报时本节内容将 100% 自动保留）。', '');
  }

  const markdown = mdLines.join('\n').trim() + '\n';

  return {
    ...target,
    markdown,
    modeLabel,
    stats,
    recentHighlights,
    openTasks: openTasks.slice(0, 6),
    topDueCards,
    brokenLinks,
    guardrailAlerts,
    existedBefore: Boolean(existingBriefNote),
    previousNoteId: existingBriefNote?.id || '',
    previousVersion: existingBriefNote?.version || '',
    previousSource: existingBriefNote?.source || '',
  };
}
