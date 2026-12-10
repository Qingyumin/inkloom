import { parseDocument as parseYamlDocument, isMap } from '../app/node_modules/yaml/browser/index.js';
import { buildVaultGraph, parseFrontMatter } from './vault-graph.mjs';
import { countNoteWords } from './research-notes.mjs';

const COMPLETED_STATUSES = new Set([
  '已完成',
  '已读',
  '已就绪',
  '持续演进',
  'done',
  'completed',
  'published',
  'ready',
]);

export const BASES_ROLLUP_AGGREGATIONS = [
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'list',
  'completion_rate',
  'task_progress',
];

export const BASES_ROLLUP_DIRECTIONS = ['backlinks', 'outlinks', 'both'];

export class DeclarativeBasesSyntaxError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'DeclarativeBasesSyntaxError';
    this.detail = detail;
  }
}

/**
 * Enforces PRIV-001 three-tier AI/aggregation privacy isolation:
 * confidential, private, secret, locked, aiAccess=deny/private/none, or AES-256-GCM encrypted notes
 * are strictly excluded from declarative Rollup aggregations and inline Bases queries.
 */
export function isNoteExcludedFromBases(note = {}) {
  if (!note || typeof note !== 'object') return true;
  const source = String(note.source || '');
  const fm = source.startsWith('---') || source.startsWith('\uFEFF---')
    ? parseFrontMatter(source)
    : { metadata: {}, entries: [] };
  const entryMap = {};
  for (const e of fm.entries || []) {
    if (e?.key) entryMap[String(e.key).toLowerCase()] = String(e.value ?? '').trim();
  }
  for (const p of Array.isArray(note.properties) ? note.properties : []) {
    if (p?.key) entryMap[String(p.key).toLowerCase()] = String(p.value ?? '').trim();
  }
  const rawPrivacy = String(
    note.metadata?.privacy || fm.metadata?.privacy || entryMap.privacy || '',
  ).trim().toLowerCase();
  const rawAiAccess = String(
    note.metadata?.aiAccess || entryMap.aiaccess || entryMap.ai_access || '',
  ).trim().toLowerCase();
  const encrypted = Boolean(
    note.encrypted
      || note.isEncrypted
      || entryMap.encrypted === 'true'
      || entryMap.inkloomencrypted === 'true'
      || rawPrivacy === 'encrypted'
      || /^@privacy:\s*locked\b/im.test(source)
      || /^---[\s\S]*?(?:inkloomEncrypted\s*:\s*true|private\s*:\s*true|confidential\s*:\s*true)[\s\S]*?---/i.test(source),
  );
  if (encrypted) return true;
  if (['private', 'secret', 'confidential', 'locked', 'deny', '机密'].includes(rawPrivacy)) return true;
  if (['private', 'none', 'deny', 'confidential', 'locked'].includes(rawAiAccess)) return true;
  return false;
}

function sanitizeIdentifierKey(raw = '', fallbackPrefix = 'col', index = 0) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^(?:formula|rollup):/i, '')
    .replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || `${fallbackPrefix}_${index + 1}`;
}

export function normalizeCustomFormulaDefs(rawDefs = []) {
  if (!Array.isArray(rawDefs)) return [];
  const seen = new Set();
  const out = [];
  for (const [idx, item] of rawDefs.entries()) {
    if (!item || typeof item !== 'object') continue;
    const shortId = sanitizeIdentifierKey(item.id || item.key || item.label, 'f', idx);
    const colKey = `formula:${shortId}`;
    if (seen.has(colKey)) continue;
    const expr = String(item.expr ?? item.formula ?? '').trim().slice(0, 320);
    if (!expr) continue;
    seen.add(colKey);
    out.push({
      id: shortId,
      key: colKey,
      label: String(item.label || item.name || shortId).replace(/[\r\n]+/g, ' ').trim().slice(0, 40) || shortId,
      expr,
      suffix: String(item.suffix || '').slice(0, 12),
      precision: Number.isInteger(Number(item.precision))
        ? Math.max(0, Math.min(4, Number(item.precision)))
        : 2,
    });
    if (out.length >= 16) break;
  }
  return out;
}

export function normalizeCustomRollupDefs(rawDefs = []) {
  if (!Array.isArray(rawDefs)) return [];
  const seen = new Set();
  const out = [];
  for (const [idx, item] of rawDefs.entries()) {
    if (!item || typeof item !== 'object') continue;
    const shortId = sanitizeIdentifierKey(item.id || item.key || item.label, 'r', idx);
    const colKey = `rollup:${shortId}`;
    if (seen.has(colKey)) continue;
    const direction = BASES_ROLLUP_DIRECTIONS.includes(item.direction) ? item.direction : 'backlinks';
    const agg = BASES_ROLLUP_AGGREGATIONS.includes(item.agg) ? item.agg : 'count';
    const targetField = String(item.field || item.targetField || 'wordCount').trim().slice(0, 48) || 'wordCount';
    seen.add(colKey);
    out.push({
      id: shortId,
      key: colKey,
      label: String(item.label || item.name || shortId).replace(/[\r\n]+/g, ' ').trim().slice(0, 40) || shortId,
      direction,
      agg,
      field: targetField,
      filterTag: String(item.filterTag || '').replace(/^#+/, '').trim().slice(0, 48),
      filterFolder: String(item.filterFolder || '').replace(/\\/g, '/').trim().slice(0, 120),
    });
    if (out.length >= 16) break;
  }
  return out;
}

// ============================================================================
// Pure Sandbox Formula Tokenizer + Recursive-Descent AST Compiler & Evaluator
// Zero eval / zero new Function / zero prototype access
// ============================================================================

function tokenizeFormula(expr = '') {
  const src = String(expr || '');
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      let closed = false;
      while (i < src.length) {
        if (src[i] === '\\' && i + 1 < src.length) {
          str += src[i + 1];
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          closed = true;
          i++;
          break;
        }
        str += src[i++];
      }
      if (!closed) {
        throw new DeclarativeBasesSyntaxError(`公式字符串缺少闭合引号 (${quote})`, { position: i });
      }
      tokens.push({ type: 'string', value: str });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let numStr = '';
      let dotSeen = false;
      while (i < src.length && (/[0-9]/.test(src[i]) || (!dotSeen && src[i] === '.'))) {
        if (src[i] === '.') dotSeen = true;
        numStr += src[i++];
      }
      const n = Number(numStr);
      if (!Number.isFinite(n)) {
        throw new DeclarativeBasesSyntaxError(`无效数字字面量: ${numStr}`, { position: i });
      }
      tokens.push({ type: 'number', value: n });
      continue;
    }
    const twoChar = src.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(twoChar)) {
      tokens.push({ type: 'op', value: twoChar });
      i += 2;
      continue;
    }
    if (['+', '-', '*', '/', '%', '>', '<', '=', '!', '?', ':', '(', ')', ','].includes(ch)) {
      tokens.push({ type: 'op', value: ch === '=' ? '==' : ch });
      i++;
      continue;
    }
    if (/[A-Za-z_\u4e00-\u9fa5]/.test(ch)) {
      let ident = '';
      while (i < src.length && /[A-Za-z0-9_:\u4e00-\u9fa5-]/.test(src[i])) {
        if (src[i] === '-' && !/[A-Za-z0-9_\u4e00-\u9fa5]/.test(src[i + 1] || '')) break;
        ident += src[i++];
      }
      const lower = ident.toLowerCase();
      if (lower === 'and') tokens.push({ type: 'op', value: '&&' });
      else if (lower === 'or') tokens.push({ type: 'op', value: '||' });
      else if (lower === 'not') tokens.push({ type: 'op', value: '!' });
      else if (lower === 'true') tokens.push({ type: 'boolean', value: true });
      else if (lower === 'false') tokens.push({ type: 'boolean', value: false });
      else if (lower === 'null') tokens.push({ type: 'null', value: null });
      else tokens.push({ type: 'ident', value: ident });
      continue;
    }
    throw new DeclarativeBasesSyntaxError(`公式包含不支持的字符 "${ch}"`, { position: i });
  }
  return tokens;
}

const ALLOWED_SAFE_FUNCTIONS = new Set([
  'if',
  'iff',
  'coalesce',
  'num',
  'number',
  'round',
  'floor',
  'ceil',
  'abs',
  'min',
  'max',
  'clamp',
  'len',
  'length',
  'empty',
  'contains',
  'lower',
  'upper',
  'concat',
  'datediff',
  'dayssince',
  'daysuntil',
  'taskratio',
  'taskprogress',
  'wordcount',
  'prop',
]);

const compiledAstCache = new Map();

export function compileFormulaAst(expr = '') {
  const key = String(expr || '').trim();
  if (!key) {
    throw new DeclarativeBasesSyntaxError('公式表达式不能为空');
  }
  if (compiledAstCache.has(key)) return compiledAstCache.get(key);
  const tokens = tokenizeFormula(key);
  let pos = 0;

  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++] || null;
  const matchOp = (...ops) => {
    const t = peek();
    if (t && t.type === 'op' && ops.includes(t.value)) {
      pos++;
      return t.value;
    }
    return null;
  };

  function parseExpression() {
    return parseTernary();
  }

  function parseTernary() {
    const cond = parseOr();
    if (matchOp('?')) {
      const consequent = parseExpression();
      if (!matchOp(':')) {
        throw new DeclarativeBasesSyntaxError('三元表达式缺少 ":" 分支');
      }
      const alternate = parseExpression();
      return { kind: 'ternary', cond, consequent, alternate };
    }
    return cond;
  }

  function parseOr() {
    let left = parseAnd();
    while (matchOp('||')) {
      const right = parseAnd();
      left = { kind: 'binary', op: '||', left, right };
    }
    return left;
  }

  function parseAnd() {
    let left = parseEquality();
    while (matchOp('&&')) {
      const right = parseEquality();
      left = { kind: 'binary', op: '&&', left, right };
    }
    return left;
  }

  function parseEquality() {
    let left = parseComparison();
    let op;
    while ((op = matchOp('==', '!='))) {
      const right = parseComparison();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseComparison() {
    let left = parseAdditive();
    let op;
    while ((op = matchOp('>', '>=', '<', '<='))) {
      const right = parseAdditive();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    let op;
    while ((op = matchOp('+', '-'))) {
      const right = parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parseUnary();
    let op;
    while ((op = matchOp('*', '/', '%'))) {
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseUnary() {
    const op = matchOp('!', '-', '+');
    if (op) {
      return { kind: 'unary', op, argument: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) {
      throw new DeclarativeBasesSyntaxError('公式表达式意外结束');
    }
    if (matchOp('(')) {
      const inner = parseExpression();
      if (!matchOp(')')) {
        throw new DeclarativeBasesSyntaxError('公式缺少闭合右括号 ")"');
      }
      return inner;
    }
    if (tok.type === 'number' || tok.type === 'string' || tok.type === 'boolean' || tok.type === 'null') {
      consume();
      return { kind: 'literal', value: tok.value };
    }
    if (tok.type === 'ident') {
      consume();
      if (matchOp('(')) {
        const args = [];
        if (!matchOp(')')) {
          do {
            args.push(parseExpression());
          } while (matchOp(','));
          if (!matchOp(')')) {
            throw new DeclarativeBasesSyntaxError(`函数 ${tok.value}(...) 缺少闭合右括号`);
          }
        }
        if (!ALLOWED_SAFE_FUNCTIONS.has(tok.value.toLowerCase())) {
          throw new DeclarativeBasesSyntaxError(`不支持的公式安全函数: ${tok.value}()`);
        }
        return { kind: 'call', name: tok.value, args };
      }
      return { kind: 'identifier', name: tok.value };
    }
    throw new DeclarativeBasesSyntaxError(`无法识别的语法单元: ${tok.value}`);
  }

  const ast = parseExpression();
  if (pos < tokens.length) {
    throw new DeclarativeBasesSyntaxError(`公式尾部存在多余内容: "${tokens[pos].value}"`);
  }
  if (compiledAstCache.size > 256) compiledAstCache.clear();
  compiledAstCache.set(key, ast);
  return ast;
}

function toFiniteNumber(val, fallback = 0) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val == null) return fallback;
  const trimmed = String(val).replace(/%$/, '').trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : fallback;
}

function parseIsoDayMs(val) {
  const s = String(val ?? '').trim();
  if (!s) return NaN;
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const ts = Date.parse(s);
  return Number.isFinite(ts) ? ts : NaN;
}

function isTruthyValue(val) {
  if (val == null || val === false || val === 0 || val === '') return false;
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function resolveContextIdentifier(ctx, rawName = '') {
  if (!ctx) return '';
  const name = String(rawName || '').trim();
  if (name === '__proto__' || name === 'constructor' || name === 'prototype') return '';
  if (Object.prototype.hasOwnProperty.call(ctx.fields, name)) return ctx.fields[name];
  const lower = name.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ctx.lowerFields, lower)) return ctx.lowerFields[lower];
  return '';
}

function evaluateSafeFunction(fnName, args, ctx) {
  const lower = String(fnName || '').toLowerCase();
  switch (lower) {
    case 'if':
    case 'iff':
      return isTruthyValue(args[0]) ? (args[1] ?? '') : (args[2] ?? '');
    case 'coalesce': {
      for (const a of args) {
        if (a !== null && a !== undefined && String(a).trim() !== '') return a;
      }
      return '';
    }
    case 'num':
    case 'number':
      return toFiniteNumber(args[0], toFiniteNumber(args[1], 0));
    case 'round': {
      const digits = Math.max(0, Math.min(6, Math.trunc(toFiniteNumber(args[1], 0))));
      const factor = 10 ** digits;
      return Math.round(toFiniteNumber(args[0], 0) * factor) / factor;
    }
    case 'floor':
      return Math.floor(toFiniteNumber(args[0], 0));
    case 'ceil':
      return Math.ceil(toFiniteNumber(args[0], 0));
    case 'abs':
      return Math.abs(toFiniteNumber(args[0], 0));
    case 'min': {
      const nums = args.map(a => toFiniteNumber(a, NaN)).filter(Number.isFinite);
      return nums.length ? Math.min(...nums) : 0;
    }
    case 'max': {
      const nums = args.map(a => toFiniteNumber(a, NaN)).filter(Number.isFinite);
      return nums.length ? Math.max(...nums) : 0;
    }
    case 'clamp': {
      const v = toFiniteNumber(args[0], 0);
      const lo = toFiniteNumber(args[1], 0);
      const hi = toFiniteNumber(args[2], 100);
      return Math.min(hi, Math.max(lo, v));
    }
    case 'len':
    case 'length': {
      const v = args[0];
      if (Array.isArray(v)) return v.length;
      return String(v ?? '').length;
    }
    case 'empty': {
      const v = args[0];
      if (Array.isArray(v)) return v.length === 0;
      return String(v ?? '').trim() === '';
    }
    case 'contains': {
      const hay = Array.isArray(args[0]) ? args[0].join(' ') : String(args[0] ?? '');
      const needle = String(args[1] ?? '');
      return hay.toLocaleLowerCase().includes(needle.toLocaleLowerCase());
    }
    case 'lower':
      return String(args[0] ?? '').toLocaleLowerCase();
    case 'upper':
      return String(args[0] ?? '').toLocaleUpperCase();
    case 'concat':
      return args.map(a => String(a ?? '')).join('');
    case 'datediff': {
      const d1 = parseIsoDayMs(args[0]);
      const d2 = parseIsoDayMs(args[1] ?? ctx.nowIso);
      if (!Number.isFinite(d1) || !Number.isFinite(d2)) return '';
      const unit = String(args[2] || 'days').toLowerCase();
      const diffDays = (d1 - d2) / 86400000;
      if (unit.startsWith('week')) return Math.round((diffDays / 7) * 10) / 10;
      return Math.round(diffDays);
    }
    case 'dayssince': {
      const d = parseIsoDayMs(args[0] ?? ctx.fields.date);
      const nowMs = parseIsoDayMs(ctx.nowIso);
      if (!Number.isFinite(d) || !Number.isFinite(nowMs)) return '';
      return Math.round((nowMs - d) / 86400000);
    }
    case 'daysuntil': {
      const d = parseIsoDayMs(args[0] ?? ctx.fields.due ?? ctx.fields.deadline ?? ctx.fields.date);
      const nowMs = parseIsoDayMs(ctx.nowIso);
      if (!Number.isFinite(d) || !Number.isFinite(nowMs)) return '';
      return Math.round((d - nowMs) / 86400000);
    }
    case 'taskratio':
    case 'taskprogress': {
      const done = toFiniteNumber(ctx.fields.taskDone, 0);
      const total = toFiniteNumber(ctx.fields.taskCount, 0);
      return total > 0 ? Math.round((done / total) * 100) : 0;
    }
    case 'wordcount':
      return toFiniteNumber(ctx.fields.wordCount, 0);
    case 'prop':
      return resolveContextIdentifier(ctx, String(args[0] ?? ''));
    default:
      throw new DeclarativeBasesSyntaxError(`不支持的公式安全函数: ${fnName}()`);
  }
}

function evalAstNode(node, ctx, depth = 0) {
  if (depth > 32) throw new DeclarativeBasesSyntaxError('公式嵌套层级超限');
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'identifier':
      return resolveContextIdentifier(ctx, node.name);
    case 'unary': {
      const val = evalAstNode(node.argument, ctx, depth + 1);
      if (node.op === '!') return !isTruthyValue(val);
      if (node.op === '-') return -toFiniteNumber(val, 0);
      return toFiniteNumber(val, 0);
    }
    case 'ternary':
      return isTruthyValue(evalAstNode(node.cond, ctx, depth + 1))
        ? evalAstNode(node.consequent, ctx, depth + 1)
        : evalAstNode(node.alternate, ctx, depth + 1);
    case 'call': {
      const evaledArgs = node.args.map(a => evalAstNode(a, ctx, depth + 1));
      return evaluateSafeFunction(node.name, evaledArgs, ctx);
    }
    case 'binary': {
      if (node.op === '&&') {
        return isTruthyValue(evalAstNode(node.left, ctx, depth + 1))
          && isTruthyValue(evalAstNode(node.right, ctx, depth + 1));
      }
      if (node.op === '||') {
        return isTruthyValue(evalAstNode(node.left, ctx, depth + 1))
          || isTruthyValue(evalAstNode(node.right, ctx, depth + 1));
      }
      const l = evalAstNode(node.left, ctx, depth + 1);
      const r = evalAstNode(node.right, ctx, depth + 1);
      if (node.op === '+') {
        const lNum = typeof l === 'number' || (typeof l === 'string' && l.trim() !== '' && /^-?\d+(?:\.\d+)?$/.test(l.trim()));
        const rNum = typeof r === 'number' || (typeof r === 'string' && r.trim() !== '' && /^-?\d+(?:\.\d+)?$/.test(r.trim()));
        if (lNum && rNum) return toFiniteNumber(l, 0) + toFiniteNumber(r, 0);
        if ((l === '' || l == null) && rNum) return toFiniteNumber(r, 0);
        if (lNum && (r === '' || r == null)) return toFiniteNumber(l, 0);
        return String(l ?? '') + String(r ?? '');
      }
      if (node.op === '-') return toFiniteNumber(l, 0) - toFiniteNumber(r, 0);
      if (node.op === '*') return toFiniteNumber(l, 0) * toFiniteNumber(r, 0);
      if (node.op === '/') {
        const denom = toFiniteNumber(r, 0);
        return Math.abs(denom) < 1e-12 ? 0 : toFiniteNumber(l, 0) / denom;
      }
      if (node.op === '%') {
        const denom = toFiniteNumber(r, 0);
        return Math.abs(denom) < 1e-12 ? 0 : toFiniteNumber(l, 0) % denom;
      }
      const lNumber = toFiniteNumber(l, NaN);
      const rNumber = toFiniteNumber(r, NaN);
      const bothNumeric = String(l ?? '').trim() !== '' && String(r ?? '').trim() !== '' && Number.isFinite(lNumber) && Number.isFinite(rNumber);
      if (node.op === '==') {
        if (bothNumeric) return Math.abs(lNumber - rNumber) < 1e-9;
        return String(l ?? '').trim().toLocaleLowerCase() === String(r ?? '').trim().toLocaleLowerCase();
      }
      if (node.op === '!=') {
        if (bothNumeric) return Math.abs(lNumber - rNumber) >= 1e-9;
        return String(l ?? '').trim().toLocaleLowerCase() !== String(r ?? '').trim().toLocaleLowerCase();
      }
      if (bothNumeric) {
        if (node.op === '>') return lNumber > rNumber;
        if (node.op === '>=') return lNumber >= rNumber;
        if (node.op === '<') return lNumber < rNumber;
        if (node.op === '<=') return lNumber <= rNumber;
      }
      const cmp = String(l ?? '').localeCompare(String(r ?? ''), 'zh-CN', { numeric: true });
      if (node.op === '>') return cmp > 0;
      if (node.op === '>=') return cmp >= 0;
      if (node.op === '<') return cmp < 0;
      if (node.op === '<=') return cmp <= 0;
      return false;
    }
    default:
      return '';
  }
}

export function formatEvaluatedCellValue(rawVal, { precision = 2, suffix = '' } = {}) {
  if (rawVal == null || rawVal === '') return '';
  if (typeof rawVal === 'boolean') return rawVal ? 'true' : 'false';
  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal)) return '';
    const factor = 10 ** Math.max(0, Math.min(4, precision));
    const rounded = Math.round(rawVal * factor) / factor;
    return `${rounded}${suffix}`;
  }
  if (Array.isArray(rawVal)) return rawVal.join(', ');
  return `${rawVal}${suffix}`;
}

export function evaluateDeclarativeFormula(expr, rowContext, options = {}) {
  const ast = compileFormulaAst(expr);
  const rawResult = evalAstNode(ast, rowContext, 0);
  return {
    raw: rawResult,
    formatted: formatEvaluatedCellValue(rawResult, options),
  };
}

// ============================================================================
// Bi-Link Rollup Engine (Backlinks / Outlinks / Both with PRIV-001 Isolation)
// ============================================================================

export function buildNoteBasesRecord(note, graph = null) {
  const props = {};
  for (const entry of note.properties || []) {
    if (entry?.key) props[entry.key] = String(entry.value ?? '').trim();
  }
  const source = graph?.nodeMap?.get?.(note.id)?.source ?? note.source ?? '';
  if (source.startsWith('---') || source.startsWith('\uFEFF---')) {
    const fm = parseFrontMatter(source);
    for (const entry of fm.entries || []) {
      if (entry?.key && !(entry.key in props)) {
        props[entry.key] = String(entry.value ?? '').trim();
      }
    }
  }
  const tasks = Array.isArray(note.tasks) ? note.tasks : [];
  const taskCount = tasks.length;
  const taskDone = tasks.filter(t => t.done).length;
  const wordCount = typeof note.wordCount === 'number'
    ? note.wordCount
    : countNoteWords(source || note.excerpt || '');
  const status = String(note.status || props.status || '').trim();
  const date = String(note.date || props.date || '').trim();
  const folder = String(note.folder || '根目录').trim();
  const title = String(note.title || note.cleanTitle || note.name || '').trim();
  const tags = Array.isArray(note.tags) ? [...note.tags] : [];
  const degree = Number(note.degree ?? 0);
  const inDegree = Number(note.inDegree ?? graph?.backlinksByNote?.get?.(note.id)?.length ?? 0);
  const outDegree = Number(note.outDegree ?? graph?.outgoingByNote?.get?.(note.id)?.filter(e => !e.ghost && !e.isGhost).length ?? 0);

  const fields = {
    ...props,
    id: note.id,
    title,
    name: note.name || title,
    folder,
    status,
    date,
    tags,
    tagCount: tags.length,
    taskCount,
    taskDone,
    tasks: taskCount,
    taskProgress: taskCount > 0 ? Math.round((taskDone / taskCount) * 100) : 0,
    wordCount,
    words: wordCount,
    degree,
    inDegree,
    backlinks: inDegree,
    outDegree,
    outlinks: outDegree,
  };
  const lowerFields = {};
  for (const [k, v] of Object.entries(fields)) {
    lowerFields[k.toLowerCase()] = v;
  }
  return {
    note,
    props,
    fields,
    lowerFields,
  };
}

export function resolveNeighborIdsForRollup(graph, noteId, direction = 'backlinks') {
  const ids = new Set();
  if (!graph || !noteId) return [];
  if (direction === 'backlinks' || direction === 'both') {
    const incoming = graph.backlinksByNote?.get?.(noteId) || [];
    for (const edge of incoming) {
      const srcId = typeof edge === 'string' ? edge : (edge?.sourceId || edge?.source);
      if (srcId && srcId !== noteId) ids.add(srcId);
    }
  }
  if (direction === 'outlinks' || direction === 'both') {
    const outgoing = graph.outgoingByNote?.get?.(noteId) || [];
    for (const edge of outgoing) {
      if (edge?.ghost || edge?.isGhost) continue;
      const tgtId = typeof edge === 'string' ? edge : (edge?.targetId || edge?.target);
      if (tgtId && tgtId !== noteId && !String(tgtId).startsWith('ghost:')) ids.add(tgtId);
    }
  }
  if (!graph.backlinksByNote && Array.isArray(graph.edges)) {
    for (const edge of graph.edges) {
      if (edge?.ghost) continue;
      if ((direction === 'backlinks' || direction === 'both') && edge.target === noteId && edge.source !== noteId) {
        ids.add(edge.source);
      }
      if ((direction === 'outlinks' || direction === 'both') && edge.source === noteId && edge.target !== noteId && !String(edge.target).startsWith('ghost:')) {
        ids.add(edge.target);
      }
    }
  }
  return [...ids];
}

export function computeDeclarativeRollup(rollupDef, noteId, recordsById, graph) {
  const neighborIds = resolveNeighborIdsForRollup(graph, noteId, rollupDef.direction);
  const matchedRecords = [];
  const filterTagLower = String(rollupDef.filterTag || '').toLowerCase();
  const filterFolderLower = String(rollupDef.filterFolder || '').toLowerCase();

  for (const nId of neighborIds) {
    const rec = recordsById.get(nId);
    if (!rec) continue;
    // Strict PRIV-001 enforcement: never leak or aggregate confidential/encrypted neighbor notes
    if (isNoteExcludedFromBases(rec.note)) continue;
    if (filterTagLower) {
      const hasTag = (rec.fields.tags || []).some(t => String(t).toLowerCase() === filterTagLower);
      if (!hasTag) continue;
    }
    if (filterFolderLower) {
      const folderStr = String(rec.fields.folder || '').toLowerCase();
      if (folderStr !== filterFolderLower && !folderStr.startsWith(`${filterFolderLower}/`)) continue;
    }
    matchedRecords.push(rec);
  }

  const agg = rollupDef.agg || 'count';
  const field = rollupDef.field || 'wordCount';

  if (agg === 'count') {
    return { raw: matchedRecords.length, formatted: String(matchedRecords.length) };
  }
  if (agg === 'completion_rate') {
    if (!matchedRecords.length) return { raw: 0, formatted: '0%' };
    const done = matchedRecords.filter(r =>
      COMPLETED_STATUSES.has(String(r.fields.status || '').trim())
      || COMPLETED_STATUSES.has(String(r.fields.status || '').trim().toLowerCase()),
    ).length;
    const pct = Math.round((done / matchedRecords.length) * 100);
    return { raw: pct, formatted: `${pct}%` };
  }
  if (agg === 'task_progress') {
    let totalTasks = 0;
    let doneTasks = 0;
    for (const r of matchedRecords) {
      totalTasks += toFiniteNumber(r.fields.taskCount, 0);
      doneTasks += toFiniteNumber(r.fields.taskDone, 0);
    }
    const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
    return { raw: pct, formatted: `${pct}%` };
  }
  if (agg === 'list') {
    const items = matchedRecords
      .map(r => {
        if (field === 'wikilink' || field === 'link') return `[[${r.fields.title}]]`;
        const val = resolveContextIdentifier(r, field);
        return String(val || r.fields.title || '').trim();
      })
      .filter(Boolean);
    return { raw: items, formatted: items.join(', ') };
  }

  const nums = [];
  for (const r of matchedRecords) {
    const val = resolveContextIdentifier(r, field);
    const num = toFiniteNumber(val, NaN);
    if (String(val ?? '').trim() !== '' && Number.isFinite(num)) {
      nums.push(num);
    }
  }
  if (!nums.length) {
    return { raw: 0, formatted: '0' };
  }
  let value = 0;
  if (agg === 'sum') value = nums.reduce((a, b) => a + b, 0);
  else if (agg === 'avg') value = nums.reduce((a, b) => a + b, 0) / nums.length;
  else if (agg === 'min') value = Math.min(...nums);
  else if (agg === 'max') value = Math.max(...nums);
  const rounded = Math.round(value * 100) / 100;
  return { raw: rounded, formatted: String(rounded) };
}

// ============================================================================
// Declarative `inkloom-query` YAML Block Parser & Live Query Executor
// ============================================================================

export function parseInkloomQuerySpec(rawQueryText = '') {
  const trimmed = String(rawQueryText || '').trim();
  if (!trimmed) {
    return {
      title: '动态关系视图',
      view: 'table',
      from: { folder: '', tag: '', status: '', linksTo: '', linkedFrom: '' },
      where: '',
      rollups: [],
      formulas: [],
      columns: ['status', 'date', 'wordCount'],
      editable: true,
      sortBy: 'title',
      sortDir: 'asc',
      groupBy: '',
      limit: 50,
    };
  }
  const doc = parseYamlDocument(trimmed, { prettyErrors: false, uniqueKeys: false });
  if (doc.errors?.length) {
    throw new DeclarativeBasesSyntaxError(`inkloom-query YAML 语法错误：${doc.errors[0].message}`);
  }
  if (!isMap(doc.contents)) {
    throw new DeclarativeBasesSyntaxError('inkloom-query 顶层必须是键值映射（如 view / from / formulas / rollups / columns）');
  }
  const obj = doc.toJS({ maxAliasCount: 25 }) || {};

  const view = ['table', 'cards', 'board'].includes(String(obj.view || 'table').toLowerCase())
    ? String(obj.view || 'table').toLowerCase()
    : 'table';

  let folder = '';
  let tag = '';
  let status = '';
  let linksTo = '';
  let linkedFrom = '';
  if (typeof obj.from === 'string') {
    const fStr = obj.from.trim();
    if (fStr.startsWith('#')) tag = fStr.replace(/^#+/, '').trim();
    else if (/^\[\[([^\]]+)\]\]$/.test(fStr)) linkedFrom = fStr.slice(2, -2).trim();
    else folder = fStr.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  } else if (obj.from && typeof obj.from === 'object') {
    folder = String(obj.from.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
    tag = String(obj.from.tag || '').replace(/^#+/, '').trim();
    status = String(obj.from.status || '').trim();
    linksTo = String(obj.from.linksTo || obj.from.outlinksTo || '').replace(/^\[\[|\]\]$/g, '').trim();
    linkedFrom = String(obj.from.linkedFrom || obj.from.backlinksFrom || '').replace(/^\[\[|\]\]$/g, '').trim();
  }
  if (obj.folder && !folder) folder = String(obj.folder).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
  if (obj.tag && !tag) tag = String(obj.tag).replace(/^#+/, '').trim();
  if (obj.status && !status) status = String(obj.status).trim();

  const rawRollups = [];
  if (Array.isArray(obj.rollups || obj.rollup)) {
    rawRollups.push(...(obj.rollups || obj.rollup));
  } else if ((obj.rollups || obj.rollup) && typeof (obj.rollups || obj.rollup) === 'object') {
    for (const [key, val] of Object.entries(obj.rollups || obj.rollup)) {
      if (typeof val === 'string') {
        // Shorthand: "backlinks.sum(target_words)" or "outlinks.count()"
        const m = /^(backlinks|outlinks|both)\.([a-z_]+)\(([^)]*)\)$/i.exec(val.trim());
        if (!m) {
          throw new DeclarativeBasesSyntaxError(`Rollup 简写格式无效 (${key}: ${val})，示例: backlinks.sum(target_words)`);
        }
        rawRollups.push({
          id: key,
          label: key,
          direction: m[1].toLowerCase(),
          agg: m[2].toLowerCase(),
          field: m[3].trim() || 'wordCount',
        });
      } else if (val && typeof val === 'object') {
        rawRollups.push({ id: key, label: val.label || key, ...val });
      }
    }
  }
  const rollups = normalizeCustomRollupDefs(rawRollups);

  const rawFormulas = [];
  if (Array.isArray(obj.formulas || obj.formula)) {
    rawFormulas.push(...(obj.formulas || obj.formula));
  } else if ((obj.formulas || obj.formula) && typeof (obj.formulas || obj.formula) === 'object') {
    for (const [key, val] of Object.entries(obj.formulas || obj.formula)) {
      if (typeof val === 'string') {
        rawFormulas.push({ id: key, label: key, expr: val });
      } else if (val && typeof val === 'object') {
        rawFormulas.push({ id: key, label: val.label || key, ...val });
      }
    }
  }
  const formulas = normalizeCustomFormulaDefs(rawFormulas);
  // Pre-compile every formula AST now so syntax errors fail fast with clear diagnostics
  for (const f of formulas) {
    compileFormulaAst(f.expr);
  }

  const where = typeof obj.where === 'string' ? obj.where.trim() : '';
  if (where) {
    compileFormulaAst(where);
  }

  let sortBy = 'title';
  let sortDir = 'asc';
  if (typeof obj.sort === 'string') {
    const parts = obj.sort.trim().split(/\s+/);
    if (parts[0]) sortBy = parts[0];
    if (parts[1] && /^desc$/i.test(parts[1])) sortDir = 'desc';
  } else if (obj.sort && typeof obj.sort === 'object') {
    sortBy = String(obj.sort.by || obj.sort.field || 'title').trim();
    sortDir = /^desc$/i.test(String(obj.sort.dir || obj.sort.order || 'asc')) ? 'desc' : 'asc';
  }

  const defaultCols = [
    'status',
    ...rollups.map(r => r.key),
    ...formulas.map(f => f.key),
  ];
  const rawCols = Array.isArray(obj.columns || obj.select)
    ? (obj.columns || obj.select)
    : (defaultCols.length > 1 ? defaultCols : ['status', 'date', 'wordCount']);

  const columns = rawCols.map(col => {
    if (typeof col === 'string') {
      const trimmedCol = col.trim();
      const matchedFormula = formulas.find(f => f.id === trimmedCol || f.key === trimmedCol);
      if (matchedFormula) return { key: matchedFormula.key, label: matchedFormula.label, kind: 'formula', editable: false };
      const matchedRollup = rollups.find(r => r.id === trimmedCol || r.key === trimmedCol);
      if (matchedRollup) return { key: matchedRollup.key, label: matchedRollup.label, kind: 'rollup', editable: false };
      const isReadonlyBuiltin = [
        'id', 'title', 'name', 'folder', 'degree', 'inDegree', 'outDegree',
        'backlinks', 'outlinks', 'wordCount', 'words', 'taskCount', 'taskDone', 'tasks', 'taskProgress', 'tags',
      ].includes(trimmedCol) || trimmedCol.startsWith('formula:') || trimmedCol.startsWith('rollup:');
      return {
        key: trimmedCol,
        label: trimmedCol,
        kind: isReadonlyBuiltin ? 'builtin' : 'property',
        editable: obj.editable !== false && !isReadonlyBuiltin,
      };
    }
    if (col && typeof col === 'object') {
      const rawKey = String(col.key || col.field || '').trim();
      const matchedFormula = formulas.find(f => f.id === rawKey || f.key === rawKey);
      const matchedRollup = rollups.find(r => r.id === rawKey || r.key === rawKey);
      const resolvedKey = matchedFormula?.key || matchedRollup?.key || rawKey;
      const isReadonly = Boolean(matchedFormula || matchedRollup)
        || ['id', 'title', 'name', 'folder', 'degree', 'wordCount', 'taskCount', 'taskDone', 'taskProgress', 'tags'].includes(resolvedKey)
        || resolvedKey.startsWith('formula:')
        || resolvedKey.startsWith('rollup:');
      return {
        key: resolvedKey,
        label: String(col.label || matchedFormula?.label || matchedRollup?.label || resolvedKey).trim(),
        kind: matchedFormula ? 'formula' : matchedRollup ? 'rollup' : isReadonly ? 'builtin' : 'property',
        editable: obj.editable !== false && col.editable !== false && !isReadonly,
      };
    }
    return null;
  }).filter(c => c && c.key);

  const limit = Math.max(1, Math.min(200, Math.trunc(toFiniteNumber(obj.limit, 50))));
  const groupBy = typeof obj.groupBy === 'string' ? obj.groupBy.trim() : '';

  return {
    title: String(obj.title || 'Bases 关系视图').replace(/[\r\n]+/g, ' ').trim().slice(0, 60),
    view,
    from: { folder, tag, status, linksTo, linkedFrom },
    where,
    rollups,
    formulas,
    columns,
    editable: obj.editable !== false,
    sortBy,
    sortDir,
    groupBy,
    limit,
  };
}

export function executeInkloomQuery(notesOrGraph, rawQueryText = '', {
  activeNoteId = '',
  nowIso = new Date().toISOString().slice(0, 10),
} = {}) {
  const spec = typeof rawQueryText === 'string' ? parseInkloomQuerySpec(rawQueryText) : rawQueryText;
  const graph = notesOrGraph && Array.isArray(notesOrGraph.notes) && notesOrGraph.nodeMap
    ? notesOrGraph
    : buildVaultGraph(Array.isArray(notesOrGraph) ? notesOrGraph : []);

  const recordsById = new Map();
  for (const note of graph.notes || []) {
    if (isNoteExcludedFromBases(note)) continue;
    recordsById.set(note.id, buildNoteBasesRecord(note, graph));
  }

  const resolveNoteSelectorId = selector => {
    if (!selector) return '';
    if ( selector === 'this' || selector === '@self' ) return activeNoteId || '';
    const lower = selector.toLowerCase().replace(/\.(md|markdown)$/i, '');
    for (const [id, rec] of recordsById.entries()) {
      if (
        id.toLowerCase() === lower
        || rec.fields.title.toLowerCase() === lower
        || String(rec.note.relativePath || '').toLowerCase().replace(/\.(md|markdown)$/i, '') === lower
      ) {
        return id;
      }
    }
    return '';
  };

  const linksToTargetId = resolveNoteSelectorId(spec.from.linksTo);
  const linkedFromSourceId = resolveNoteSelectorId(spec.from.linkedFrom);
  const linkedFromTargets = linkedFromSourceId
    ? new Set(resolveNeighborIdsForRollup(graph, linkedFromSourceId, 'outlinks'))
    : null;
  const linksToSources = linksToTargetId
    ? new Set(resolveNeighborIdsForRollup(graph, linksToTargetId, 'backlinks'))
    : null;

  const candidateRows = [];
  for (const [noteId, rec] of recordsById.entries()) {
    if (spec.from.folder) {
      const fLower = spec.from.folder.toLowerCase();
      const noteFolder = String(rec.fields.folder || '').toLowerCase();
      if (noteFolder !== fLower && !noteFolder.startsWith(`${fLower}/`)) continue;
    }
    if (spec.from.tag) {
      const tLower = spec.from.tag.toLowerCase();
      if (!(rec.fields.tags || []).some(t => String(t).toLowerCase() === tLower)) continue;
    }
    if (spec.from.status) {
      if (String(rec.fields.status || '').toLowerCase() !== spec.from.status.toLowerCase()) continue;
    }
    if (linksToSources && !linksToSources.has(noteId)) continue;
    if (linkedFromTargets && !linkedFromTargets.has(noteId)) continue;

    // 1. Evaluate cross-bilink Rollups first so Formulas and WHERE can reference them!
    const cellRaw = {};
    const cellFormatted = {};
    const evalFields = { ...rec.fields };
    const evalLower = { ...rec.lowerFields };

    for (const rDef of spec.rollups) {
      const rVal = computeDeclarativeRollup(rDef, noteId, recordsById, graph);
      cellRaw[rDef.key] = rVal.raw;
      cellFormatted[rDef.key] = rVal.formatted;
      evalFields[rDef.key] = rVal.raw;
      evalFields[rDef.id] = rVal.raw;
      evalLower[rDef.key.toLowerCase()] = rVal.raw;
      evalLower[rDef.id.toLowerCase()] = rVal.raw;
    }

    const rowCtx = {
      fields: evalFields,
      lowerFields: evalLower,
      nowIso,
    };

    // 2. Evaluate Sandbox Formulas (can chain earlier formulas and rollups)
    for (const fDef of spec.formulas) {
      const fVal = evaluateDeclarativeFormula(fDef.expr, rowCtx, {
        precision: fDef.precision,
        suffix: fDef.suffix,
      });
      cellRaw[fDef.key] = fVal.raw;
      cellFormatted[fDef.key] = fVal.formatted;
      evalFields[fDef.key] = fVal.raw;
      evalFields[fDef.id] = fVal.raw;
      evalLower[fDef.key.toLowerCase()] = fVal.raw;
      evalLower[fDef.id.toLowerCase()] = fVal.raw;
    }

    // 3. Apply declarative WHERE predicate if present
    if (spec.where) {
      const matched = evaluateDeclarativeFormula(spec.where, rowCtx);
      if (!isTruthyValue(matched.raw)) continue;
    }

    const cells = {};
    for (const col of spec.columns) {
      if (col.key in cellFormatted) {
        cells[col.key] = cellFormatted[col.key];
      } else {
        const val = resolveContextIdentifier(rowCtx, col.key);
        cells[col.key] = Array.isArray(val) ? val.join(', ') : String(val ?? '');
      }
    }

    candidateRows.push({
      noteId,
      title: rec.fields.title,
      folder: rec.fields.folder,
      status: rec.fields.status,
      tags: rec.fields.tags,
      cells,
      rawValues: { ...evalFields, ...cellRaw },
    });
  }

  // 4. Sort rows deterministically
  const sortField = spec.sortBy || 'title';
  const dirMul = spec.sortDir === 'desc' ? -1 : 1;
  candidateRows.sort((a, b) => {
    const av = a.rawValues[sortField] ?? a.rawValues[`formula:${sortField}`] ?? a.rawValues[`rollup:${sortField}`] ?? a.cells[sortField] ?? '';
    const bv = b.rawValues[sortField] ?? b.rawValues[`formula:${sortField}`] ?? b.rawValues[`rollup:${sortField}`] ?? b.cells[sortField] ?? '';
    const an = toFiniteNumber(av, NaN);
    const bn = toFiniteNumber(bv, NaN);
    if (String(av ?? '').trim() !== '' && String(bv ?? '').trim() !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
      if (Math.abs(an - bn) > 1e-9) return (an - bn) * dirMul;
    } else {
      const cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'zh-CN', { numeric: true });
      if (cmp !== 0) return cmp * dirMul;
    }
    return a.title.localeCompare(b.title, 'zh-CN');
  });

  const limitedRows = candidateRows.slice(0, spec.limit);

  // 5. Compute column footer summaries (Sum / Avg for numeric columns)
  const columnSummaries = {};
  for (const col of spec.columns) {
    const nums = [];
    for (const r of limitedRows) {
      const rawV = r.rawValues[col.key];
      const n = toFiniteNumber(rawV, NaN);
      if (String(rawV ?? '').trim() !== '' && !Array.isArray(rawV) && typeof rawV !== 'boolean' && Number.isFinite(n)) {
        nums.push(n);
      }
    }
    if (nums.length > 0) {
      const sum = Math.round(nums.reduce((acc, v) => acc + v, 0) * 100) / 100;
      const avg = Math.round((sum / nums.length) * 100) / 100;
      columnSummaries[col.key] = { count: nums.length, sum, avg };
    }
  }

  return {
    spec,
    totalMatched: candidateRows.length,
    rowCount: limitedRows.length,
    columns: spec.columns,
    rows: limitedRows,
    columnSummaries,
  };
}
