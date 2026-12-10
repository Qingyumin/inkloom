import { parseFrontMatter, extractWikiLinks, nonCodeLineRanges, stripNumericPrefix, localDate, unescapeWikiLinksInMarkdown } from './vault-graph.mjs';

export function diagnoseVaultHealth(notes = [], { versions = new Map() } = {}) {
  const realNotes = (notes || []).filter(n => n && n.exists !== false && !n.ghost);
  const findings = [];
  const titleMap = new Map();
  const knownTargets = new Set();

  for (const note of realNotes) {
    const clean = stripNumericPrefix(note.cleanTitle || note.title || note.stem || '').toLocaleLowerCase();
    const raw = String(note.title || note.stem || '').toLocaleLowerCase();
    if (clean) {
      knownTargets.add(clean);
      if (!titleMap.has(clean)) titleMap.set(clean, []);
      titleMap.get(clean).push(note);
    }
    if (raw) knownTargets.add(raw);
    for (const alias of note.aliases || []) {
      if (alias) knownTargets.add(String(alias).trim().toLocaleLowerCase());
    }
  }

  for (const [cleanKey, list] of titleMap) {
    if (list.length > 1) {
      findings.push({
        id: `dup:${cleanKey}`,
        kind: 'duplicate-title',
        severity: 'warning',
        autoFixable: false,
        noteId: list[0].id,
        noteTitle: list[0].title,
        title: `同名或去前缀冲突：《${list.map(n => n.title).join('》与《')}》`,
        detail: `共有 ${list.length} 篇笔记共享归一化标题「${cleanKey}」，建议重命名或通过目录路径区分双链引用。`,
        version: versions.get(list[0].id) || '',
      });
    }
  }

  for (const note of realNotes) {
    if (note.metadata?.category === 'whiteboard') continue;
    const src = String(note.source || '');
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const bodyFrom = bom + fm.bodyFrom;
    const stem = stripNumericPrefix(note.cleanTitle || note.title || note.stem || '未命名');
    const ver = versions.get(note.id) || note.version || '';

    // 1. Check missing YAML Frontmatter
    if (fm.bodyFrom === 0 || !fm.metadata?.title) {
      findings.push({
        id: `fm:${note.id}`,
        kind: 'missing-frontmatter',
        severity: 'info',
        autoFixable: true,
        noteId: note.id,
        noteTitle: note.title || stem,
        title: `缺少标准 YAML Frontmatter：《${note.title || stem}》`,
        detail: '未检测到顶部 YAML 属性头或缺少 title 字段，支持一键补齐标准 YAML 头且不改动正文。',
        version: ver,
      });
    }

    // 2. Check unresolved ghost WikiLinks
    const links = extractWikiLinks(src, bodyFrom);
    for (const link of links) {
      const targetKey = stripNumericPrefix(link.target || '').toLocaleLowerCase();
      const rawKey = String(link.target || '').toLocaleLowerCase();
      if (targetKey && !knownTargets.has(targetKey) && !knownTargets.has(rawKey)) {
        findings.push({
          id: `ghost:${note.id}:${link.target}`,
          kind: 'unresolved-ghost',
          severity: 'info',
          autoFixable: false,
          ghostTarget: stripNumericPrefix(link.target) || link.target,
          noteId: note.id,
          noteTitle: note.title || stem,
          title: `待建双链节点 [[${link.target}]]（来自《${note.title || stem}》）`,
          detail: '该双链指向的目标笔记尚未创建，可点击跳转或创建对应卡片以闭合知识网络。',
          version: ver,
        });
      }
    }

    // 3. Check Obsidian-specific syntax compatibility (ECO-003) & escaped WikiLinks
    const bodyRanges = nonCodeLineRanges(src, bodyFrom);
    let hasObsidianComment = false;
    let hasObsidianHighlight = false;
    let hasEscapedWikiLink = false;
    for (const line of bodyRanges) {
      if (/%%[^%]+%%/.test(line.text)) hasObsidianComment = true;
      if (/==[^=\s][^=]*==/.test(line.text)) hasObsidianHighlight = true;
      if (/\\\[\\?\[/.test(line.text)) hasEscapedWikiLink = true;
    }
    const hasDataview = /```\s*dataview/i.test(src);

    if (hasObsidianComment || hasObsidianHighlight || hasDataview || hasEscapedWikiLink) {
      const tags = [];
      if (hasObsidianComment) tags.push('%%隐藏注释%%');
      if (hasObsidianHighlight) tags.push('==高亮语法==');
      if (hasDataview) tags.push('dataview 代码块');
      if (hasEscapedWikiLink) tags.push('转义双链 \\[[...]]');
      findings.push({
        id: `obsidian:${note.id}`,
        kind: 'obsidian-syntax',
        severity: 'info',
        autoFixable: hasObsidianComment || hasObsidianHighlight || hasEscapedWikiLink,
        noteId: note.id,
        noteTitle: note.title || stem,
        title: `检测到可扩展/待净化语法：《${note.title || stem}》`,
        detail: `包含 ${tags.join('、')}。支持一键将转义双链、%%注释%% 与 ==高亮== 规范化为标准 Markdown，保留正文兼容性。`,
        version: ver,
      });
    }
  }

  const penalty = findings.reduce((sum, f) => sum + (f.severity === 'warning' ? 6 : 3), 0);
  const healthScore = Math.max(40, Math.min(100, 100 - penalty));

  return {
    totalNotes: realNotes.length,
    healthScore,
    autoFixableCount: findings.filter(f => f.autoFixable).length,
    findings,
  };
}

export function normalizeNoteHealthAndObsidianSyntax(note, { today = localDate() } = {}) {
  if (!note || typeof note.source !== 'string') {
    return { source: note?.source || '', changed: false, actions: [] };
  }
  const hasBom = note.source.startsWith('\uFEFF');
  const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
  let body = (hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n');
  const actions = [];

  const fm = parseFrontMatter(body);
  let headerPart = body.slice(0, fm.bodyFrom);
  let contentPart = body.slice(fm.bodyFrom);

  const cleanTitle = stripNumericPrefix(note.cleanTitle || note.title || note.stem || (note.name || '').replace(/\.md$/i, '') || '未命名笔记');
  if (fm.bodyFrom === 0) {
    headerPart = [
      '---',
      `title: ${cleanTitle}`,
      'status: 进行中',
      `date: ${today}`,
      '---',
      '',
    ].join('\n');
    actions.push('补齐标准 YAML Frontmatter');
  } else if (!fm.metadata?.title) {
    headerPart = headerPart.replace(/^---\n/, `---\ntitle: ${cleanTitle}\n`);
    actions.push('补齐 YAML title 字段');
  }

  // Safely convert Obsidian %%comments%% and ==highlights== outside code blocks
  const lines = contentPart.split('\n');
  let inFence = false;
  let convertedSyntax = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(`{3,}|~{3,})/.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const before = lines[i];
    let after = before
      .replace(/%%\s*([^%]+?)\s*%%/g, '<!-- $1 -->')
      .replace(/==([^=\s][^=\n]*?)==/g, '**$1**');
    if (after !== before) {
      lines[i] = after;
      convertedSyntax = true;
    }
  }
  if (convertedSyntax) {
    contentPart = lines.join('\n');
    actions.push('转换 Obsidian %%注释%% / ==高亮== 语法');
  }
  const unescapedContent = unescapeWikiLinksInMarkdown(contentPart);
  if (unescapedContent !== contentPart) {
    contentPart = unescapedContent;
    actions.push('修复转义双链语法');
  }

  const nextNormalized = headerPart + contentPart;
  const changed = actions.length > 0;
  const formatted = newline === '\r\n' ? nextNormalized.replaceAll('\n', '\r\n') : nextNormalized;
  return {
    source: changed ? (hasBom ? '\uFEFF' : '') + formatted : note.source,
    changed,
    actions,
  };
}

/* ============================================================================
 * MAJOR-230 & REMED-360 (3.6.0): Obsidian Dataview DQL Tokenizer,
 * Recursive-Descent Boolean WHERE Evaluator & Multi-Source Migration Engine
 * ========================================================================== */

export class DataviewSyntaxError extends Error {
  constructor(message, { position = -1, query = '' } = {}) {
    super(message);
    this.name = 'DataviewSyntaxError';
    this.code = 'DATAVIEW_SYNTAX_ERROR';
    this.position = position;
    this.query = query;
  }
}

const SUPPORTED_DATAVIEW_FUNCTIONS = new Set([
  'contains',
  'icontains',
  'econtains',
  'startswith',
  'endswith',
  'lower',
  'upper',
  'length',
  'empty',
  'nonempty',
  'date',
  'number',
  'string',
  'round',
  'min',
  'max',
  'coalesce',
  'default',
  'regexmatch',
]);

function tokenizeDataviewExpr(expr = '', fullQuery = '') {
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
      const start = i++;
      let val = '';
      let closed = false;
      while (i < src.length) {
        const c = src[i++];
        if (c === '\\' && i < src.length) {
          const esc = src[i++];
          val += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
        } else if (c === quote) {
          closed = true;
          break;
        } else {
          val += c;
        }
      }
      if (!closed) {
        throw new DataviewSyntaxError(`字符串字面量未闭合（起始位置 ${start}）`, { position: start, query: fullQuery || src });
      }
      tokens.push({ type: 'string', value: val, pos: start });
      continue;
    }

    if (ch === '[' && src[i + 1] === '[') {
      const start = i;
      const closeIdx = src.indexOf(']]', i + 2);
      if (closeIdx < 0) {
        throw new DataviewSyntaxError(`双链字面量 [[...]] 未闭合（位置 ${start}）`, { position: start, query: fullQuery || src });
      }
      const inner = src.slice(i + 2, closeIdx).split('|')[0].split('#')[0].trim();
      tokens.push({ type: 'wikilink', value: inner, pos: start });
      i = closeIdx + 2;
      continue;
    }

    if (ch === '#') {
      const start = i++;
      let tag = '';
      while (i < src.length && /[A-Za-z0-9_/\u4e00-\u9fa5-]/.test(src[i])) {
        tag += src[i++];
      }
      if (!tag) {
        throw new DataviewSyntaxError(`标签字面量 # 后缺少标签名（位置 ${start}）`, { position: start, query: fullQuery || src });
      }
      tokens.push({ type: 'tag', value: tag, pos: start });
      continue;
    }

    // Check ISO date literal YYYY-MM-DD before plain number
    const isoMatch = /^(\d{4}-\d{2}-\d{2})(?![A-Za-z0-9_])/.exec(src.slice(i));
    if (isoMatch) {
      tokens.push({ type: 'date', value: isoMatch[1], pos: i });
      i += isoMatch[1].length;
      continue;
    }

    const numMatch = /^(\d+(?:\.\d+)?)/.exec(src.slice(i));
    if (numMatch) {
      tokens.push({ type: 'number', value: Number(numMatch[1]), pos: i });
      i += numMatch[1].length;
      continue;
    }

    // Multi-char & single-char operators (reject JS strict === / !== explicitly)
    if (src.startsWith('===', i) || src.startsWith('!==', i)) {
      throw new DataviewSyntaxError(
        `不支持运算符「${src.slice(i, i + 3)}」，Dataview DQL 请使用「=」或「!=」（位置 ${i}）`,
        { position: i, query: fullQuery || src },
      );
    }
    const twoChar = src.slice(i, i + 2);
    if (['>=', '<=', '!=', '<>', '==', '&&', '||'].includes(twoChar)) {
      tokens.push({ type: 'op', value: twoChar, pos: i });
      i += 2;
      continue;
    }
    if (['=', '>', '<', '!', '+', '-'].includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }
    if (['(', ')', '[', ']', ','].includes(ch)) {
      tokens.push({ type: 'punct', value: ch, pos: i });
      i++;
      continue;
    }

    const identMatch = /^([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_.\u4e00-\u9fa5-]*)/.exec(src.slice(i));
    if (identMatch) {
      const raw = identMatch[1];
      const upper = raw.toUpperCase();
      if (upper === 'AND' || upper === 'OR' || upper === 'NOT') {
        tokens.push({ type: 'kw', value: upper, pos: i });
      } else if (upper === 'TRUE' || upper === 'FALSE') {
        tokens.push({ type: 'boolean', value: upper === 'TRUE', pos: i });
      } else if (upper === 'NULL' || upper === 'NONE') {
        tokens.push({ type: 'null', value: null, pos: i });
      } else {
        tokens.push({ type: 'ident', value: raw, pos: i });
      }
      i += raw.length;
      continue;
    }

    throw new DataviewSyntaxError(`无法识别的字符「${ch}」（位置 ${i}）`, { position: i, query: fullQuery || src });
  }

  return tokens;
}

export function compileDataviewWhereAst(expr = '', fullQuery = '') {
  const trimmed = String(expr || '').trim();
  if (!trimmed) return null;
  const tokens = tokenizeDataviewExpr(trimmed, fullQuery);
  if (!tokens.length) return null;

  let cursor = 0;
  const peek = () => tokens[cursor] || null;
  const consume = () => tokens[cursor++] || null;

  const failAt = (tok, msg) => {
    throw new DataviewSyntaxError(msg, { position: tok ? tok.pos : trimmed.length, query: fullQuery || trimmed });
  };

  function parseOr() {
    let left = parseAnd();
    while (peek() && ((peek().type === 'kw' && peek().value === 'OR') || (peek().type === 'op' && peek().value === '||'))) {
      consume();
      if (!peek()) failAt(null, '逻辑运算符 OR 后缺少右侧表达式');
      const right = parseAnd();
      left = { kind: 'logical', op: 'or', left, right };
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (peek() && ((peek().type === 'kw' && peek().value === 'AND') || (peek().type === 'op' && peek().value === '&&'))) {
      consume();
      if (!peek()) failAt(null, '逻辑运算符 AND 后缺少右侧表达式');
      const right = parseNot();
      left = { kind: 'logical', op: 'and', left, right };
    }
    return left;
  }

  function parseNot() {
    const t = peek();
    if (t && ((t.type === 'kw' && t.value === 'NOT') || (t.type === 'op' && t.value === '!'))) {
      consume();
      if (!peek()) failAt(t, '逻辑非运算符 NOT / ! 后缺少操作数');
      return { kind: 'not', operand: parseNot() };
    }
    return parseComparison();
  }

  function parseComparison() {
    const left = parseAdditive();
    const t = peek();
    if (t && t.type === 'op' && ['=', '==', '!=', '<>', '>', '>=', '<', '<='].includes(t.value)) {
      const opTok = consume();
      if (!peek()) failAt(opTok, `比较运算符「${opTok.value}」后缺少右侧比较值`);
      const right = parseAdditive();
      const next = peek();
      if (next && next.type === 'op' && ['=', '==', '!=', '<>', '>', '>=', '<', '<='].includes(next.value)) {
        failAt(next, `不支持连续比较运算符「${next.value}」，请使用 AND 连接多个条件`);
      }
      const normOp = opTok.value === '==' ? '=' : opTok.value === '<>' ? '!=' : opTok.value;
      return { kind: 'compare', op: normOp, left, right };
    }
    return left;
  }

  function parseAdditive() {
    let left = parseUnary();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const opTok = consume();
      if (!peek()) failAt(opTok, `算术运算符「${opTok.value}」后缺少右侧操作数`);
      const right = parseUnary();
      left = { kind: 'binary', op: opTok.value, left, right };
    }
    return left;
  }

  function parseUnary() {
    const t = peek();
    if (t && t.type === 'op' && t.value === '-') {
      consume();
      if (!peek()) failAt(t, '负号「-」后缺少数值或字段');
      return { kind: 'negate', operand: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();
    if (!t) failAt(null, '表达式不完整，缺少字段或字面量');

    if (t.type === 'punct' && t.value === '(') {
      consume();
      if (peek()?.type === 'punct' && peek()?.value === ')') {
        failAt(t, '空括号 () 不是有效的条件表达式');
      }
      const inner = parseOr();
      const close = consume();
      if (!close || close.type !== 'punct' || close.value !== ')') {
        failAt(t, '括号未闭合，缺少右括号「)」');
      }
      return inner;
    }

    if (t.type === 'punct' && t.value === '[') {
      consume();
      const items = [];
      if (!(peek()?.type === 'punct' && peek()?.value === ']')) {
        items.push(parseOr());
        while (peek()?.type === 'punct' && peek()?.value === ',') {
          consume();
          items.push(parseOr());
        }
      }
      const close = consume();
      if (!close || close.type !== 'punct' || close.value !== ']') {
        failAt(t, '数组字面量未闭合，缺少「]」');
      }
      return { kind: 'array', items };
    }

    if (['string', 'number', 'boolean', 'null', 'date', 'tag', 'wikilink'].includes(t.type)) {
      consume();
      return { kind: 'literal', dataType: t.type, value: t.value };
    }

    if (t.type === 'ident') {
      consume();
      if (peek()?.type === 'punct' && peek()?.value === '(') {
        consume(); // '('
        const fnName = t.value.toLowerCase();
        if (!SUPPORTED_DATAVIEW_FUNCTIONS.has(fnName)) {
          failAt(t, `不支持的 Dataview 函数「${t.value}()」`);
        }
        const args = [];
        if (!(peek()?.type === 'punct' && peek()?.value === ')')) {
          args.push(parseOr());
          while (peek()?.type === 'punct' && peek()?.value === ',') {
            consume();
            args.push(parseOr());
          }
        }
        const close = consume();
        if (!close || close.type !== 'punct' || close.value !== ')') {
          failAt(t, `函数调用「${t.value}(...」缺少闭合右括号「)」`);
        }
        validateFunctionArity(fnName, args, t, failAt);
        return { kind: 'call', name: fnName, args };
      }
      return { kind: 'field', name: t.value };
    }

    failAt(t, `意外的语法标记「${t.value}」`);
  }

  const ast = parseOr();
  if (cursor < tokens.length) {
    const leftover = tokens[cursor];
    failAt(leftover, `WHERE 子句存在无法解析的多余标记「${leftover.value}」（请检查是否遗漏运算符或引号）`);
  }
  return ast;
}

function validateFunctionArity(fnName, args, tok, failAt) {
  const twoArgFns = new Set(['contains', 'icontains', 'econtains', 'startswith', 'endswith', 'regexmatch', 'default']);
  const oneArgFns = new Set(['lower', 'upper', 'length', 'empty', 'nonempty', 'date', 'number', 'string']);
  if (twoArgFns.has(fnName) && args.length !== 2) {
    failAt(tok, `函数「${fnName}()」需要恰好 2 个参数，实际传入 ${args.length} 个`);
  }
  if (oneArgFns.has(fnName) && args.length !== 1) {
    failAt(tok, `函数「${fnName}()」需要恰好 1 个参数，实际传入 ${args.length} 个`);
  }
  if (fnName === 'round' && (args.length < 1 || args.length > 2)) {
    failAt(tok, `函数「round()」需要 1 至 2 个参数`);
  }
  if ((fnName === 'min' || fnName === 'max' || fnName === 'coalesce') && args.length < 1) {
    failAt(tok, `函数「${fnName}()」至少需要 1 个参数`);
  }
  if (fnName === 'regexmatch' && args[0]?.kind === 'literal' && args[0].dataType === 'string') {
    try {
      new RegExp(args[0].value, 'i');
    } catch (err) {
      failAt(tok, `函数「regexmatch()」中的正则表达式无效：${err.message}`);
    }
  }
}

function compileDataviewFromAst(fromExpr = '', fullQuery = '') {
  const trimmed = String(fromExpr || '').trim();
  if (!trimmed) return null;
  const tokens = tokenizeDataviewExpr(trimmed, fullQuery);
  if (!tokens.length) return null;

  let cursor = 0;
  const peek = () => tokens[cursor] || null;
  const consume = () => tokens[cursor++] || null;
  const failAt = (tok, msg) => {
    throw new DataviewSyntaxError(msg, { position: tok ? tok.pos : trimmed.length, query: fullQuery || trimmed });
  };

  function parseOr() {
    let left = parseAnd();
    while (peek() && ((peek().type === 'kw' && peek().value === 'OR') || (peek().type === 'op' && peek().value === '||'))) {
      consume();
      if (!peek()) failAt(null, 'FROM 子句 OR 后缺少来源条件');
      left = { kind: 'or', left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (peek() && ((peek().type === 'kw' && peek().value === 'AND') || (peek().type === 'op' && peek().value === '&&'))) {
      consume();
      if (!peek()) failAt(null, 'FROM 子句 AND 后缺少来源条件');
      left = { kind: 'and', left, right: parseNot() };
    }
    return left;
  }

  function parseNot() {
    const t = peek();
    if (t && ((t.type === 'kw' && t.value === 'NOT') || (t.type === 'op' && (t.value === '!' || t.value === '-')))) {
      consume();
      if (!peek()) failAt(t, 'FROM 子句否定符后缺少来源条件');
      return { kind: 'not', operand: parseNot() };
    }
    return parseAtom();
  }

  function parseAtom() {
    const t = peek();
    if (!t) failAt(null, 'FROM 子句缺少目录或 #标签');
    if (t.type === 'punct' && t.value === '(') {
      consume();
      const inner = parseOr();
      const close = consume();
      if (!close || close.type !== 'punct' || close.value !== ')') failAt(t, 'FROM 子句括号未闭合');
      return inner;
    }
    if (t.type === 'tag') {
      consume();
      return { kind: 'tag', tag: t.value.toLocaleLowerCase() };
    }
    if (t.type === 'string') {
      consume();
      return { kind: 'folder', folder: t.value.replace(/^\/+|\/+$/g, '').trim() };
    }
    if (t.type === 'wikilink') {
      consume();
      return { kind: 'link', target: t.value.toLocaleLowerCase() };
    }
    if (t.type === 'ident') {
      consume();
      let pathStr = t.value;
      // Allow unquoted folder/sub paths if present
      return { kind: 'folder', folder: pathStr.replace(/^\/+|\/+$/g, '').trim() };
    }
    failAt(t, `FROM 子句存在无效来源标记「${t.value}」`);
  }

  const ast = parseOr();
  if (cursor < tokens.length) {
    failAt(tokens[cursor], `FROM 子句存在多余标记「${tokens[cursor].value}」`);
  }
  return ast;
}

function splitTopLevelByComma(str = '') {
  const parts = [];
  let current = '';
  let depth = 0;
  let inQuote = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuote) {
      current += ch;
      if (ch === '\\' && i + 1 < str.length) {
        current += str[++i];
      } else if (ch === inQuote) {
        inQuote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      current += ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
      current += ch;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function findTopLevelClauses(body = '', fullQuery = '') {
  const clauseKeywords = new Set(['FROM', 'WHERE', 'SORT', 'LIMIT', 'FLATTEN', 'GROUP']);
  const hits = [];
  let depth = 0;
  let inQuote = '';
  let i = 0;

  while (i < body.length) {
    const ch = body[i];
    if (inQuote) {
      if (ch === '\\' && i + 1 < body.length) i += 2;
      else {
        if (ch === inQuote) inQuote = '';
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      i++;
      continue;
    }
    if (ch === '[' && body[i + 1] === '[') {
      const close = body.indexOf(']]', i + 2);
      i = close >= 0 ? close + 2 : body.length;
      continue;
    }
    if (ch === '(' || ch === '[') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      if (depth === 0) {
        throw new DataviewSyntaxError(`多余的右括号「${ch}」`, { position: i, query: fullQuery });
      }
      depth--;
      i++;
      continue;
    }

    if (depth === 0 && (i === 0 || /[\s)]/.test(body[i - 1]))) {
      const wordMatch = /^([A-Za-z]+)(?=$|[\s("'!#\[])/.exec(body.slice(i));
      if (wordMatch) {
        const upper = wordMatch[1].toUpperCase();
        if (clauseKeywords.has(upper)) {
          if (upper === 'FLATTEN' || upper === 'GROUP') {
            throw new DataviewSyntaxError(`当前声明式 Dataview DQL 暂不支持「${upper}」子句（支持 FROM / WHERE / SORT / LIMIT）`, {
              position: i,
              query: fullQuery,
            });
          }
          hits.push({ keyword: upper, start: i, contentStart: i + wordMatch[1].length });
          i += wordMatch[1].length;
          continue;
        }
      }
    }
    i++;
  }

  if (inQuote) {
    throw new DataviewSyntaxError('查询语句中存在未闭合的引号', { query: fullQuery });
  }
  if (depth > 0) {
    throw new DataviewSyntaxError('查询语句中存在未闭合的括号', { query: fullQuery });
  }
  return hits;
}

/**
 * Parse an Obsidian Dataview DQL query (`TABLE ...`, `LIST ...`, `TASK ...`) with strict validation.
 */
export function parseDataviewQuery(dql = '') {
  const cleaned = String(dql || '')
    .replace(/^```\s*dataview\b[^\n]*\n?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) {
    throw new DataviewSyntaxError('Dataview 查询语句不能为空', { query: String(dql || '') });
  }

  const modeMatch = /^(TABLE(?:\s+WITHOUT\s+ID)?|LIST(?:\s+WITHOUT\s+ID)?|TASK)(?=$|\s)([\s\S]*)$/i.exec(cleaned);
  if (!modeMatch) {
    throw new DataviewSyntaxError('不支持的 Dataview 查询类型（仅支持 TABLE / LIST / TASK 声明式查询）', { query: cleaned });
  }
  const rawMode = modeMatch[1].toUpperCase().replace(/\s+/g, ' ');
  const withoutId = rawMode.includes('WITHOUT ID');
  const mode = rawMode.startsWith('TABLE') ? 'TABLE' : rawMode.startsWith('LIST') ? 'LIST' : 'TASK';
  const body = modeMatch[2].trim();

  const hits = findTopLevelClauses(body, cleaned);
  const headSegment = hits.length > 0 ? body.slice(0, hits[0].start).trim() : body;

  const seenClauses = new Set();
  let fromSource = '';
  let whereExpr = '';
  let rawSort = '';
  let rawLimit = '';

  for (let idx = 0; idx < hits.length; idx++) {
    const cur = hits[idx];
    const nextStart = idx + 1 < hits.length ? hits[idx + 1].start : body.length;
    const content = body.slice(cur.contentStart, nextStart).trim();
    if (seenClauses.has(cur.keyword)) {
      throw new DataviewSyntaxError(`重复的「${cur.keyword}」子句`, { position: cur.start, query: cleaned });
    }
    seenClauses.add(cur.keyword);
    if (!content) {
      throw new DataviewSyntaxError(`「${cur.keyword}」子句内容不能为空`, { position: cur.start, query: cleaned });
    }
    if (cur.keyword === 'FROM') fromSource = content;
    else if (cur.keyword === 'WHERE') whereExpr = content;
    else if (cur.keyword === 'SORT') rawSort = content;
    else if (cur.keyword === 'LIMIT') rawLimit = content;
  }

  if (mode === 'TASK' && headSegment) {
    throw new DataviewSyntaxError(`TASK 查询后存在无法识别的子句「${headSegment}」`, { query: cleaned });
  }

  let listExprAst = null;
  if (mode === 'LIST' && headSegment) {
    listExprAst = compileDataviewWhereAst(headSegment, cleaned);
  }

  const fields = [];
  if (mode === 'TABLE' && headSegment) {
    const rawItems = splitTopLevelByComma(headSegment);
    for (const rawField of rawItems) {
      // Match trailing `AS "Label"` or `AS Label` outside parens
      const asMatch = /^([\s\S]+?)\s+AS\s+(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.\u4e00-\u9fa5-]+))\s*$/i.exec(rawField);
      const exprText = asMatch ? asMatch[1].trim() : rawField.trim();
      const label = asMatch ? (asMatch[2] ?? asMatch[3] ?? asMatch[4]).trim() : exprText;
      const ast = compileDataviewWhereAst(exprText, cleaned);
      fields.push({ key: exprText, label, ast });
    }
  }

  const resolvedFields = fields.length
    ? fields
    : mode === 'TABLE'
      ? [
          { key: 'status', label: 'status', ast: { kind: 'field', name: 'status' } },
          { key: 'date', label: 'date', ast: { kind: 'field', name: 'date' } },
          { key: 'tags', label: 'tags', ast: { kind: 'field', name: 'tags' } },
        ]
      : [];

  const fromAst = fromSource ? compileDataviewFromAst(fromSource, cleaned) : null;
  const whereAst = whereExpr ? compileDataviewWhereAst(whereExpr, cleaned) : null;

  let limit = 50;
  if (rawLimit) {
    if (!/^\d+$/.test(rawLimit)) {
      throw new DataviewSyntaxError(`LIMIT 必须为正整数，收到「${rawLimit}」`, { query: cleaned });
    }
    const parsedLimit = Number(rawLimit);
    if (parsedLimit < 1) {
      throw new DataviewSyntaxError('LIMIT 数值必须大于等于 1', { query: cleaned });
    }
    limit = Math.min(500, parsedLimit);
  }

  const sortSpecs = [];
  if (rawSort) {
    for (const part of splitTopLevelByComma(rawSort)) {
      const m = /^([\s\S]+?)(?:\s+(ASC|DESC|ASCENDING|DESCENDING))?$/i.exec(part.trim());
      if (!m || !m[1].trim()) {
        throw new DataviewSyntaxError(`无效的 SORT 排序项「${part}」`, { query: cleaned });
      }
      const fieldText = m[1].trim();
      const fieldAst = compileDataviewWhereAst(fieldText, cleaned);
      const dir = /^DESC/i.test(m[2] || '') ? 'desc' : 'asc';
      sortSpecs.push({ field: fieldText, ast: fieldAst, dir });
    }
  }

  return {
    mode,
    withoutId,
    fields: resolvedFields,
    listExprAst,
    fromSource,
    fromAst,
    whereExpr,
    whereAst,
    sortField: sortSpecs[0]?.field || '',
    sortDir: sortSpecs[0]?.dir || 'asc',
    sortSpecs,
    limit,
  };
}

function parseYamlRawValue(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (Array.isArray(rawVal)) return rawVal;
  const s = String(rawVal).trim();
  if (!s) return '';
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  }
  if (/^(?:true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  return s.replace(/^["']|["']$/g, '');
}

function isConfidentialNoteForDataview(note = {}, fm = {}) {
  const entryMap = Object.fromEntries((fm.entries || []).map(e => [String(e.key || '').toLowerCase(), String(e.value || '').trim()]));
  const privacy = String(note.metadata?.privacy || fm.metadata?.privacy || entryMap.privacy || '').trim().toLowerCase();
  const encrypted = Boolean(
    note.metadata?.encrypted ||
    fm.metadata?.encrypted ||
    entryMap.encrypted === 'true' ||
    String(note.source || '').includes('```inkloom-aes256gcm'),
  );
  return privacy === 'confidential' || privacy === 'secret' || privacy === 'locked' || encrypted;
}

function buildDataviewNoteContext(note = {}) {
  const src = String(note.source || '').replace(/^\uFEFF/, '');
  const fm = parseFrontMatter(src);
  const rel = String(note.relativePath || note.name || '').replace(/\\/g, '/');
  const folder = note.folder !== undefined
    ? (note.folder === '根目录' ? '' : String(note.folder))
    : (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const cleanTitle = stripNumericPrefix(note.cleanTitle || note.title || fm.metadata?.title || note.name || '未命名').replace(/\.(md|markdown)$/i, '');
  const rawTags = note.tags || fm.metadata?.tags || [];
  const tagList = (Array.isArray(rawTags) ? rawTags : String(rawTags).split(/[,\s]+/))
    .map(t => String(t || '').trim().replace(/^#+/, ''))
    .filter(Boolean);
  const rawAliases = note.aliases || fm.metadata?.aliases || [];
  const aliasList = (Array.isArray(rawAliases) ? rawAliases : [rawAliases])
    .map(a => String(a || '').trim())
    .filter(Boolean);
  const outlinks = extractWikiLinks(src, nonCodeLineRanges(src))
    .filter(l => !l.embed && l.target)
    .map(l => String(l.target).trim());

  const props = new Map();
  for (const [k, v] of Object.entries(fm.metadata || {})) {
    props.set(k.toLowerCase(), parseYamlRawValue(v));
  }
  for (const entry of fm.entries || []) {
    if (entry?.key && !props.has(entry.key.toLowerCase())) {
      props.set(entry.key.toLowerCase(), parseYamlRawValue(entry.value));
    }
  }
  for (const [k, v] of Object.entries(note.metadata || {})) {
    if (!props.has(k.toLowerCase())) props.set(k.toLowerCase(), parseYamlRawValue(v));
  }

  return {
    note,
    fm,
    src,
    rel,
    folder,
    cleanTitle,
    tagsLower: tagList.map(t => t.toLocaleLowerCase()),
    tagPrefixed: tagList.map(t => `#${t}`),
    aliasList,
    outlinks,
    outlinksLower: outlinks.map(l => l.toLocaleLowerCase()),
    sizeBytes: src.length,
    props,
    confidential: isConfidentialNoteForDataview(note, fm),
  };
}

function readTypedFieldFromContext(ctx, rawFieldName = '', taskRow = null) {
  const raw = String(rawFieldName || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (taskRow) {
    if (lower === 'completed' || lower === 'checked' || lower === 'fullycompleted') return Boolean(taskRow.done);
    if (lower === 'text') return taskRow.text;
    if (lower === 'task.status') return taskRow.statusChar;
    if (lower === 'status' && !raw.toLowerCase().startsWith('file.')) {
      return taskRow.done ? 'done' : (taskRow.statusChar === '/' ? 'in-progress' : 'open');
    }
  }

  const key = lower.startsWith('file.') ? lower.slice(5) : lower;
  if (key === 'name' || key === 'title') return ctx.cleanTitle;
  if (key === 'link') return `[[${ctx.cleanTitle}]]`;
  if (key === 'folder') return ctx.folder;
  if (key === 'path') return ctx.rel;
  if (key === 'size') return ctx.sizeBytes;
  if (key === 'tags' || key === 'etags') return ctx.tagPrefixed;
  if (key === 'aliases') return ctx.aliasList;
  if (key === 'outlinks') return ctx.outlinks;
  if (key === 'status') return ctx.note.status ?? ctx.props.get('status') ?? '';
  if (key === 'date' || key === 'day' || key === 'cday' || key === 'mday') {
    return ctx.note.date ?? ctx.props.get('date') ?? '';
  }
  if (key === 'category') return ctx.note.category ?? ctx.props.get('category') ?? '';

  if (ctx.props.has(key)) return ctx.props.get(key);
  return null;
}

function formatDataviewValueForCell(val) {
  if (val === null || val === undefined || val === '') return '';
  if (Array.isArray(val)) return val.map(v => formatDataviewValueForCell(v)).filter(Boolean).join(' ');
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

function isDataviewTruthy(val) {
  if (val === null || val === undefined || val === false || val === '') return false;
  if (typeof val === 'number') return val !== 0 && !Number.isNaN(val);
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'boolean' || val === null || val === undefined || Array.isArray(val)) return NaN;
  const s = String(val).trim();
  if (!s || !/^-?\d+(?:\.\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function extractIsoDatePrefix(val) {
  if (typeof val !== 'string') return '';
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(val.trim());
  return m ? m[1] : '';
}

function compareDataviewValues(left, right, op) {
  // Null / empty equality checks
  const leftEmpty = left === null || left === undefined || left === '';
  const rightEmpty = right === null || right === undefined || right === '';
  if (leftEmpty && rightEmpty) {
    return op === '=' || op === '>=' || op === '<=';
  }
  if ((left === null || right === null) && (op === '=' || op === '!=')) {
    const eq = leftEmpty === rightEmpty;
    return op === '=' ? eq : !eq;
  }

  // Boolean comparison
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    const bl = typeof left === 'boolean' ? left : String(left).toLowerCase() === 'true';
    const br = typeof right === 'boolean' ? right : String(right).toLowerCase() === 'true';
    if (op === '=') return bl === br;
    if (op === '!=') return bl !== br;
  }

  // Numeric comparison
  const nl = toFiniteNumber(left);
  const nr = toFiniteNumber(right);
  if (Number.isFinite(nl) && Number.isFinite(nr)) {
    if (op === '=') return Math.abs(nl - nr) < 1e-9;
    if (op === '!=') return Math.abs(nl - nr) >= 1e-9;
    if (op === '>') return nl > nr;
    if (op === '>=') return nl >= nr;
    if (op === '<') return nl < nr;
    if (op === '<=') return nl <= nr;
  }

  // ISO date comparison
  const dl = extractIsoDatePrefix(String(left ?? ''));
  const dr = extractIsoDatePrefix(String(right ?? ''));
  if (dl && dr) {
    if (op === '=') return dl === dr;
    if (op === '!=') return dl !== dr;
    if (op === '>') return dl > dr;
    if (op === '>=') return dl >= dr;
    if (op === '<') return dl < dr;
    if (op === '<=') return dl <= dr;
  }

  // String comparison (case-insensitive)
  const sl = formatDataviewValueForCell(left).trim().toLocaleLowerCase();
  const sr = formatDataviewValueForCell(right).trim().toLocaleLowerCase();
  if (op === '=') return sl === sr;
  if (op === '!=') return sl !== sr;
  if (leftEmpty || rightEmpty) return false;
  const cmp = sl.localeCompare(sr, 'zh-CN', { numeric: true });
  if (op === '>') return cmp > 0;
  if (op === '>=') return cmp >= 0;
  if (op === '<') return cmp < 0;
  if (op === '<=') return cmp <= 0;
  return false;
}

export function evaluateDataviewAst(ast, ctx, taskRow = null) {
  if (!ast) return true;

  switch (ast.kind) {
    case 'literal': {
      if (ast.dataType === 'tag') return `#${ast.value}`;
      return ast.value;
    }
    case 'array':
      return ast.items.map(item => evaluateDataviewAst(item, ctx, taskRow));
    case 'field':
      return readTypedFieldFromContext(ctx, ast.name, taskRow);
    case 'not':
      return !isDataviewTruthy(evaluateDataviewAst(ast.operand, ctx, taskRow));
    case 'negate': {
      const v = toFiniteNumber(evaluateDataviewAst(ast.operand, ctx, taskRow));
      return Number.isFinite(v) ? -v : 0;
    }
    case 'logical': {
      if (ast.op === 'and') {
        return isDataviewTruthy(evaluateDataviewAst(ast.left, ctx, taskRow)) &&
          isDataviewTruthy(evaluateDataviewAst(ast.right, ctx, taskRow));
      }
      return isDataviewTruthy(evaluateDataviewAst(ast.left, ctx, taskRow)) ||
        isDataviewTruthy(evaluateDataviewAst(ast.right, ctx, taskRow));
    }
    case 'binary': {
      const l = evaluateDataviewAst(ast.left, ctx, taskRow);
      const r = evaluateDataviewAst(ast.right, ctx, taskRow);
      const nl = toFiniteNumber(l);
      const nr = toFiniteNumber(r);
      if (Number.isFinite(nl) && Number.isFinite(nr)) {
        return ast.op === '+' ? nl + nr : nl - nr;
      }
      if (ast.op === '+') return `${formatDataviewValueForCell(l)}${formatDataviewValueForCell(r)}`;
      return 0;
    }
    case 'compare': {
      const l = evaluateDataviewAst(ast.left, ctx, taskRow);
      const r = evaluateDataviewAst(ast.right, ctx, taskRow);
      return compareDataviewValues(l, r, ast.op);
    }
    case 'call': {
      const fn = ast.name;
      if (fn === 'date') {
        const argNode = ast.args[0];
        if (argNode?.kind === 'field' && ['today', 'now'].includes(argNode.name.toLowerCase())) {
          return localDate();
        }
        const rawVal = String(evaluateDataviewAst(argNode, ctx, taskRow) ?? '').trim();
        if (rawVal.toLowerCase() === 'today' || rawVal.toLowerCase() === 'now') return localDate();
        return extractIsoDatePrefix(rawVal) || rawVal;
      }
      const evalArgs = ast.args.map(a => evaluateDataviewAst(a, ctx, taskRow));
      if (fn === 'contains' || fn === 'icontains' || fn === 'econtains') {
        const [hay, needleRaw] = evalArgs;
        const caseSensitive = fn === 'econtains';
        const needleStr = String(needleRaw ?? '').trim();
        const normNeedle = caseSensitive ? needleStr : needleStr.toLocaleLowerCase();
        const normNeedleNoHash = normNeedle.replace(/^#+/, '');
        if (Array.isArray(hay)) {
          return hay.some(item => {
            const itemStr = String(item ?? '').trim();
            const normItem = caseSensitive ? itemStr : itemStr.toLocaleLowerCase();
            const normItemNoHash = normItem.replace(/^#+/, '');
            if (fn === 'econtains') return normItem === normNeedle || normItemNoHash === normNeedleNoHash;
            return (
              normItem === normNeedle ||
              normItemNoHash === normNeedleNoHash ||
              normItemNoHash.startsWith(normNeedleNoHash + '/') ||
              normItem.includes(normNeedle)
            );
          });
        }
        const hayStr = formatDataviewValueForCell(hay);
        if (!hayStr) return needleStr === '';
        return caseSensitive ? hayStr.includes(needleStr) : hayStr.toLocaleLowerCase().includes(normNeedle);
      }
      if (fn === 'startswith') {
        const hay = formatDataviewValueForCell(evalArgs[0]).toLocaleLowerCase();
        const pre = String(evalArgs[1] ?? '').toLocaleLowerCase();
        return Boolean(pre) && hay.startsWith(pre);
      }
      if (fn === 'endswith') {
        const hay = formatDataviewValueForCell(evalArgs[0]).toLocaleLowerCase();
        const suf = String(evalArgs[1] ?? '').toLocaleLowerCase();
        return Boolean(suf) && hay.endsWith(suf);
      }
      if (fn === 'lower') return formatDataviewValueForCell(evalArgs[0]).toLocaleLowerCase();
      if (fn === 'upper') return formatDataviewValueForCell(evalArgs[0]).toLocaleUpperCase();
      if (fn === 'length') {
        const v = evalArgs[0];
        if (v === null || v === undefined) return 0;
        if (Array.isArray(v)) return v.length;
        return String(v).length;
      }
      if (fn === 'empty') return !isDataviewTruthy(evalArgs[0]);
      if (fn === 'nonempty') return isDataviewTruthy(evalArgs[0]);
      if (fn === 'number') {
        const n = toFiniteNumber(evalArgs[0]);
        return Number.isFinite(n) ? n : null;
      }
      if (fn === 'string') return formatDataviewValueForCell(evalArgs[0]);
      if (fn === 'round') {
        const n = toFiniteNumber(evalArgs[0]);
        if (!Number.isFinite(n)) return 0;
        const digits = evalArgs.length > 1 ? Math.max(0, Math.min(8, Math.floor(toFiniteNumber(evalArgs[1]) || 0))) : 0;
        const factor = 10 ** digits;
        return Math.round(n * factor) / factor;
      }
      if (fn === 'min' || fn === 'max') {
        const nums = evalArgs.map(toFiniteNumber).filter(Number.isFinite);
        if (!nums.length) return null;
        return fn === 'min' ? Math.min(...nums) : Math.max(...nums);
      }
      if (fn === 'coalesce' || fn === 'default') {
        for (const v of evalArgs) {
          if (isDataviewTruthy(v)) return v;
        }
        return evalArgs[evalArgs.length - 1] ?? null;
      }
      if (fn === 'regexmatch') {
        const pattern = String(evalArgs[0] ?? '');
        const text = formatDataviewValueForCell(evalArgs[1]);
        try {
          return new RegExp(pattern, 'i').test(text);
        } catch (err) {
          throw new DataviewSyntaxError(`函数「regexmatch()」正则表达式无效：${err.message}`);
        }
      }
      throw new DataviewSyntaxError(`不支持的 Dataview 函数「${fn}()」`);
    }
    default:
      return false;
  }
}

function evaluateDataviewFromAst(fromAst, ctx) {
  if (!fromAst) return true;
  switch (fromAst.kind) {
    case 'or':
      return evaluateDataviewFromAst(fromAst.left, ctx) || evaluateDataviewFromAst(fromAst.right, ctx);
    case 'and':
      return evaluateDataviewFromAst(fromAst.left, ctx) && evaluateDataviewFromAst(fromAst.right, ctx);
    case 'not':
      return !evaluateDataviewFromAst(fromAst.operand, ctx);
    case 'tag':
      return ctx.tagsLower.some(t => t === fromAst.tag || t.startsWith(fromAst.tag + '/'));
    case 'folder':
      if (!fromAst.folder) return true;
      return (
        ctx.folder.toLocaleLowerCase() === fromAst.folder.toLocaleLowerCase() ||
        ctx.rel.toLocaleLowerCase().startsWith(fromAst.folder.toLocaleLowerCase() + '/')
      );
    case 'link':
      return ctx.outlinksLower.some(target => {
        const cleanTarget = stripNumericPrefix(target.split('/').pop() || target).replace(/\.(md|markdown)$/i, '').toLocaleLowerCase();
        return cleanTarget === fromAst.target || target === fromAst.target;
      });
    default:
      return true;
  }
}

/**
 * Execute a parsed or raw Dataview DQL query against vault notes and return structured rows + Markdown.
 * Throws `DataviewSyntaxError` on any invalid query/WHERE syntax instead of silently returning all notes.
 */
export function executeDataviewQuery(notes = [], dql = '') {
  const spec = typeof dql === 'string'
    ? parseDataviewQuery(dql)
    : (dql && typeof dql === 'object'
        ? {
            ...dql,
            fromAst: dql.fromAst !== undefined ? dql.fromAst : (dql.fromSource ? compileDataviewFromAst(dql.fromSource) : null),
            whereAst: dql.whereAst !== undefined ? dql.whereAst : (dql.whereExpr ? compileDataviewWhereAst(dql.whereExpr) : null),
          }
        : parseDataviewQuery(''));

  const realNotes = (notes || []).filter(n => n && n.exists !== false && !n.ghost);
  const scoped = [];

  for (const note of realNotes) {
    const ctx = buildDataviewNoteContext(note);
    if (ctx.confidential) continue;
    if (spec.fromAst && !evaluateDataviewFromAst(spec.fromAst, ctx)) continue;
    if (spec.mode !== 'TASK' && spec.whereAst) {
      if (!isDataviewTruthy(evaluateDataviewAst(spec.whereAst, ctx, null))) continue;
    }
    scoped.push(ctx);
  }

  const sortSpecs = Array.isArray(spec.sortSpecs) && spec.sortSpecs.length
    ? spec.sortSpecs
    : (spec.sortField ? [{ field: spec.sortField, ast: compileDataviewWhereAst(spec.sortField), dir: spec.sortDir || 'asc' }] : []);

  if (sortSpecs.length && spec.mode !== 'TASK') {
    scoped.sort((a, b) => {
      for (const s of sortSpecs) {
        const va = evaluateDataviewAst(s.ast, a, null);
        const vb = evaluateDataviewAst(s.ast, b, null);
        const na = toFiniteNumber(va);
        const nb = toFiniteNumber(vb);
        let cmp = 0;
        if (Number.isFinite(na) && Number.isFinite(nb)) {
          cmp = na - nb;
        } else {
          cmp = formatDataviewValueForCell(va).localeCompare(formatDataviewValueForCell(vb), 'zh-CN', { numeric: true });
        }
        if (cmp !== 0) return s.dir === 'desc' ? -cmp : cmp;
      }
      return a.cleanTitle.localeCompare(b.cleanTitle, 'zh-CN');
    });
  }

  if (spec.mode === 'TASK') {
    const allTasks = [];
    for (const ctx of scoped) {
      for (const entry of nonCodeLineRanges(ctx.src, ctx.fm?.bodyFrom || 0)) {
        const m = /^\s*[-*]\s+\[([ xX/])\]\s+(.+)$/.exec(entry.text);
        if (!m) continue;
        const done = m[1].toLowerCase() === 'x';
        const taskRow = {
          noteId: ctx.note.id,
          noteTitle: ctx.cleanTitle,
          relativePath: ctx.rel,
          line: entry.lineNum,
          statusChar: m[1],
          done,
          text: m[2].trim(),
        };
        if (spec.whereAst && !isDataviewTruthy(evaluateDataviewAst(spec.whereAst, ctx, taskRow))) {
          continue;
        }
        allTasks.push({ ctx, taskRow });
      }
    }

    if (sortSpecs.length) {
      allTasks.sort((a, b) => {
        for (const s of sortSpecs) {
          const va = evaluateDataviewAst(s.ast, a.ctx, a.taskRow);
          const vb = evaluateDataviewAst(s.ast, b.ctx, b.taskRow);
          const cmp = formatDataviewValueForCell(va).localeCompare(formatDataviewValueForCell(vb), 'zh-CN', { numeric: true });
          if (cmp !== 0) return s.dir === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
    }

    const tasks = allTasks.slice(0, spec.limit).map(item => item.taskRow);
    const mdLines = [
      `### ☑️ Dataview TASK 查询结果（共 ${tasks.length} 项）`,
      '',
      ...(tasks.length
        ? tasks.map(t => `- [${t.statusChar}] ${t.text} （来自 [[${t.noteTitle}]]）`)
        : ['- _当前筛选条件下暂无匹配任务_']),
    ];
    return {
      mode: 'TASK',
      rowCount: tasks.length,
      rows: tasks,
      markdown: mdLines.join('\n'),
    };
  }

  const limited = scoped.slice(0, spec.limit);
  if (spec.mode === 'LIST') {
    const rows = limited.map(ctx => {
      const extraVal = spec.listExprAst
        ? formatDataviewValueForCell(evaluateDataviewAst(spec.listExprAst, ctx, null))
        : formatDataviewValueForCell(readTypedFieldFromContext(ctx, 'status'));
      return {
        noteId: ctx.note.id,
        title: ctx.cleanTitle,
        relativePath: ctx.rel,
        extra: extraVal,
      };
    });
    const mdLines = [
      `### 📋 Dataview LIST 查询结果（共 ${rows.length} 篇）`,
      '',
      ...(rows.length
        ? rows.map(r => spec.withoutId
            ? `- ${r.extra || r.title}`
            : `- [[${r.title}]]${r.extra ? ` · \`${r.extra}\`` : ''}`)
        : ['- _当前筛选条件下暂无匹配笔记_']),
    ];
    return {
      mode: 'LIST',
      withoutId: Boolean(spec.withoutId),
      rowCount: rows.length,
      rows,
      markdown: mdLines.join('\n'),
    };
  }

  const headers = spec.withoutId
    ? spec.fields.map(f => f.label)
    : ['笔记 (File)', ...spec.fields.map(f => f.label)];

  const rows = limited.map(ctx => {
    const cells = spec.fields.map(f => {
      const ast = f.ast || compileDataviewWhereAst(f.key);
      const val = formatDataviewValueForCell(evaluateDataviewAst(ast, ctx, null));
      return val || '—';
    });
    return {
      noteId: ctx.note.id,
      title: ctx.cleanTitle,
      relativePath: ctx.rel,
      cells,
    };
  });

  const mdTable = [
    `### 📊 Dataview TABLE 查询结果（共 ${rows.length} 篇）`,
    '',
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(r => {
      const escapedCells = r.cells.map(c => String(c).replace(/\|/g, '\\|'));
      const rowCells = spec.withoutId ? escapedCells : [`[[${r.title}]]`, ...escapedCells];
      return `| ${rowCells.join(' | ')} |`;
    }),
  ].join('\n');

  return {
    mode: 'TABLE',
    withoutId: Boolean(spec.withoutId),
    rowCount: rows.length,
    headers,
    rows,
    markdown: mdTable,
  };
}

/**
 * Convert Notion Export (.md with 32-hex UUIDs & top key-value header lines),
 * Logseq Outline (.md with `- ` bullets, `prop:: value`, `TODO`/`DOING`/`DONE`),
 * or Obsidian syntax into clean Inkloom Markdown while preserving UTF-8 BOM & CRLF.
 */
export function convertExternalVaultNoteToInkloom(rawSource = '', options = {}) {
  const raw = String(rawSource || '');
  const hasBom = raw.startsWith('\uFEFF');
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  const clean = (hasBom ? raw.slice(1) : raw).replace(/\r\n/g, '\n');
  const today = options.today || localDate();

  // Strip Notion 32-char hex UUID suffix from file name if provided
  const rawFileName = String(options.fileName || '').replace(/\.(md|markdown)$/i, '').trim();
  const cleanFileTitle = rawFileName
    .replace(/\s+[0-9a-f]{32}$/i, '')
    .replace(/^\d{4}_\d{2}_\d{2}$/, m => m.replace(/_/g, '-'))
    .trim();

  const actions = [];
  let work = clean;

  // 1. Detect and strip Notion 32-hex UUID suffixes on markdown links: [Title](Page%20Name%200123456789abcdef0123456789abcdef.md) -> [[Title]]
  const notionLinkRegex = /\[([^\]]+)\]\(([^)]+?)[%20\s]+[0-9a-f]{32}\.md\)/gi;
  if (notionLinkRegex.test(work)) {
    work = work.replace(notionLinkRegex, (_, label) => `[[${label.trim()}]]`);
    actions.push('剥离 Notion 导出链接 32 位 UUID 后缀并转为 [[双链]]');
  }

  // 2. Detect Notion top metadata lines right after `# Title` (e.g., `Status: In Progress\nTags: AI, PKM`)
  const notionHeaderMatch = /^#\s+([^\n]+)\n+((?:[A-Za-z\u4e00-\u9fa5 ]+:\s*[^\n]+\n)+)\n*/.exec(work);
  const extractedProps = {};
  if (notionHeaderMatch && !work.startsWith('---\n')) {
    const h1Title = notionHeaderMatch[1].replace(/\s+[0-9a-f]{32}$/i, '').trim();
    extractedProps.title = h1Title;
    const propBlock = notionHeaderMatch[2].trim().split('\n');
    for (const line of propBlock) {
      const kv = /^([A-Za-z\u4e00-\u9fa5 ]+):\s*(.+)$/.exec(line.trim());
      if (!kv) continue;
      const k = kv[1].trim().toLowerCase();
      const v = kv[2].trim();
      if (k === 'status' || k === '状态') extractedProps.status = v;
      else if (k === 'tags' || k === '标签') extractedProps.tags = v.split(/[,，]/).map(s => s.trim().replace(/^#+/, '')).filter(Boolean);
      else if (k === 'date' || k === 'created' || k === '日期') extractedProps.date = v.slice(0, 10);
      else extractedProps[k.replace(/\s+/g, '_')] = v;
    }
    work = `# ${h1Title}\n\n` + work.slice(notionHeaderMatch[0].length);
    actions.push('提取 Notion 顶部属性行转换为标准 YAML Frontmatter');
  }

  // 3. Detect Logseq inline properties (`key:: value`) and Logseq outline tasks (`- TODO `, `- DOING `, `- DONE `)
  const lines = work.split('\n');
  const bodyLines = [];
  let logseqPropsExtracted = false;
  let logseqOutlineNormalized = false;
  let logseqTasksConverted = false;

  for (const line of lines) {
    const propMatch = /^\s*(?:-\s+)?([A-Za-z0-9_\u4e00-\u9fa5-]+)::\s*(.+)$/.exec(line);
    if (propMatch) {
      const k = propMatch[1].trim().toLowerCase();
      const v = propMatch[2].trim();
      if (k === 'id' || k === 'collapsed') {
        logseqPropsExtracted = true;
        continue;
      }
      if (k === 'title') extractedProps.title = v;
      else if (k === 'tags') extractedProps.tags = v.split(/[,，\s]+/).map(s => s.replace(/^#+|\[\[|\]\]/g, '').trim()).filter(Boolean);
      else if (k === 'alias' || k === 'aliases') extractedProps.aliases = v.split(/[,，]/).map(s => s.replace(/^\[\[|\]\]$/g, '').trim()).filter(Boolean);
      else if (k === 'status') extractedProps.status = v;
      else extractedProps[k] = v;
      logseqPropsExtracted = true;
      continue;
    }

    let nextLine = line;
    // Convert Logseq `- # Heading` or `- ## Subheading` into standard Markdown headings
    if (/^\s*-\s+(#{1,6}\s+.+)$/.test(nextLine)) {
      nextLine = nextLine.replace(/^\s*-\s+(#{1,6}\s+.+)$/, '$1');
      logseqOutlineNormalized = true;
    }
    // Convert Logseq `- TODO `, `- DOING `, `- DONE `, `- LATER `, `- NOW `
    if (/^(\s*)-\s+(TODO|LATER)\s+(.+)$/.test(nextLine)) {
      nextLine = nextLine.replace(/^(\s*)-\s+(?:TODO|LATER)\s+(.+)$/, '$1- [ ] $2');
      logseqTasksConverted = true;
    } else if (/^(\s*)-\s+(DOING|NOW)\s+(.+)$/.test(nextLine)) {
      nextLine = nextLine.replace(/^(\s*)-\s+(?:DOING|NOW)\s+(.+)$/, '$1- [/] $2');
      logseqTasksConverted = true;
    } else if (/^(\s*)-\s+DONE\s+(.+)$/.test(nextLine)) {
      nextLine = nextLine.replace(/^(\s*)-\s+DONE\s+(.+)$/, '$1- [x] $2');
      logseqTasksConverted = true;
    }

    bodyLines.push(nextLine);
  }

  if (logseqPropsExtracted) actions.push('提取 Logseq `key:: value` 属性并剥离内部块 `id::`');
  if (logseqOutlineNormalized) actions.push('规范化 Logseq 大纲标题（`- # 标题` → `# 标题`）');
  if (logseqTasksConverted) actions.push('转换 Logseq `TODO / DOING / DONE` 为标准 Markdown 任务复选框');

  work = bodyLines.join('\n').trim();

  // 4. Ensure standard YAML Frontmatter with extracted properties
  const existingFm = parseFrontMatter(work);
  if (existingFm.bodyFrom === 0) {
    const titleVal = extractedProps.title || cleanFileTitle || '迁入笔记';
    const tagsArr = Array.isArray(extractedProps.tags) && extractedProps.tags.length ? extractedProps.tags : ['多源迁入'];
    const statusVal = extractedProps.status || '进行中';
    const dateVal = extractedProps.date || today;
    const yamlLines = [
      '---',
      `title: ${titleVal}`,
      `tags: [${tagsArr.join(', ')}]`,
      `status: ${statusVal}`,
      `date: ${dateVal}`,
    ];
    if (Array.isArray(extractedProps.aliases) && extractedProps.aliases.length) {
      yamlLines.push(`aliases: [${extractedProps.aliases.join(', ')}]`);
    }
    yamlLines.push('---', '');
    work = yamlLines.join('\n') + (work.startsWith('# ') ? work : `# ${titleVal}\n\n${work}`) + '\n';
    if (!actions.includes('提取 Notion 顶部属性行转换为标准 YAML Frontmatter')) {
      actions.push('生成标准 YAML Frontmatter');
    }
  }

  // 5. Run standard Obsidian syntax normalization (`%%comment%%`, `==highlight==`, escaped wikilinks)
  const finalNorm = normalizeNoteHealthAndObsidianSyntax(
    { title: extractedProps.title || cleanFileTitle || '迁入笔记', source: (hasBom ? '\uFEFF' : '') + work.replace(/\n/g, newline) },
    { today },
  );
  for (const act of finalNorm.actions) {
    if (!actions.includes(act)) actions.push(act);
  }

  return {
    source: finalNorm.source,
    changed: actions.length > 0 || finalNorm.changed,
    actions,
    extractedProperties: extractedProps,
  };
}

/* ============================================================================
 * MAJOR-310 (3.1.0): Vault-Wide Controlled Regex / Text Search & Replace
 * with Code-Block Isolation, WikiLink Target Protection, YAML Key Rename & Rollback
 * ========================================================================== */

function escapeRegExpLiteral(str = '') {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectProtectedLineSpans(lineText = '', { skipCodeBlocks = true, protectWikiLinkTargets = true } = {}) {
  const spans = [];
  if (skipCodeBlocks) {
    const runs = [...lineText.matchAll(/`+/g)];
    for (let i = 0; i < runs.length; i++) {
      const open = runs[i];
      const backslashes = lineText.slice(0, open.index).match(/\\+$/)?.[0].length || 0;
      if (backslashes % 2 === 1) continue;
      const closeIdx = runs.findIndex((r, pos) => pos > i && r[0].length === open[0].length);
      if (closeIdx >= 0) {
        spans.push([open.index, runs[closeIdx].index + runs[closeIdx][0].length]);
        i = closeIdx;
      }
    }
  }
  if (protectWikiLinkTargets) {
    const linkRe = /!?\[\[([^\][\n]+?)\]\]/g;
    for (const m of lineText.matchAll(linkRe)) {
      const start = m.index;
      const fullEnd = m.index + m[0].length;
      const prefixLen = m[0].startsWith('!') ? 3 : 2;
      const inner = m[1];
      const pipeIdx = inner.indexOf('|');
      if (pipeIdx >= 0) {
        // Protect `![[target#heading|` while allowing the display alias after `|` to be updated if matched
        spans.push([start, start + prefixLen + pipeIdx + 1]);
        spans.push([fullEnd - 2, fullEnd]);
      } else {
        spans.push([start, fullEnd]);
      }
    }
  }
  return spans;
}

function overlapsAnySpan(from, to, spans) {
  for (const [sFrom, sTo] of spans) {
    if (from < sTo && to > sFrom) return true;
  }
  return false;
}

function replaceLineWithProtection(lineText, searchRegex, replacement, protectionOpts) {
  const spans = collectProtectedLineSpans(lineText, protectionOpts);
  let count = 0;
  let result = '';
  let lastIndex = 0;
  searchRegex.lastIndex = 0;

  let match;
  while ((match = searchRegex.exec(lineText)) !== null) {
    if (match[0].length === 0) {
      searchRegex.lastIndex++;
      continue;
    }
    const mFrom = match.index;
    const mTo = mFrom + match[0].length;
    if (overlapsAnySpan(mFrom, mTo, spans)) {
      continue;
    }
    result += lineText.slice(lastIndex, mFrom);
    // Apply standard String.prototype.replace substitution ($1, $&, etc.) on the matched substring
    const singleRe = new RegExp(searchRegex.source, searchRegex.flags.replace('g', ''));
    result += match[0].replace(singleRe, replacement);
    lastIndex = mTo;
    count++;
  }

  if (count === 0) return { changed: false, count: 0, text: lineText };
  result += lineText.slice(lastIndex);
  return { changed: result !== lineText, count, text: result };
}

export function previewVaultSearchAndReplace(notes = [], {
  mode = 'text',
  query = '',
  replacement = '',
  useRegex = false,
  caseSensitive = false,
  folderPrefix = '',
  skipCodeBlocks = true,
  protectWikiLinkTargets = true,
  includeFrontMatter = false,
  createdAt = new Date().toISOString(),
} = {}) {
  const rawQuery = String(query ?? '');
  const rawReplacement = String(replacement ?? '');
  const normalizedFolder = String(folderPrefix || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim().toLocaleLowerCase();

  const realNotes = (notes || []).filter(n => {
    if (!n || n.exists === false || n.ghost || typeof n.source !== 'string') return false;
    if (n.metadata?.category === 'whiteboard') return false;
    if (n.source.includes('inkloom-encrypted-v1')) return false;
    if (normalizedFolder) {
      const rel = String(n.relativePath || n.folder || '').replaceAll('\\', '/').toLocaleLowerCase();
      if (!(rel === normalizedFolder || rel.startsWith(normalizedFolder + '/'))) return false;
    }
    return true;
  });

  if (mode === 'yaml-key') {
    const oldKey = rawQuery.trim();
    const newKey = rawReplacement.trim();
    const validKeyRe = /^[A-Za-z0-9_\u4e00-\u9fa5-]+$/;
    if (!oldKey || !validKeyRe.test(oldKey)) {
      throw new Error('原 YAML 属性键名无效（仅支持中英文、数字、下划线或连字符）');
    }
    if (!newKey || !validKeyRe.test(newKey)) {
      throw new Error('新 YAML 属性键名无效（仅支持中英文、数字、下划线或连字符）');
    }
    if (oldKey === newKey) {
      return {
        mode: 'yaml-key',
        totalScannedNotes: realNotes.length,
        matchedNoteCount: 0,
        totalReplacements: 0,
        notePlans: [],
        rollbackSnapshot: { id: `rollback-${createdAt}`, createdAt, entries: [] },
      };
    }

    const notePlans = [];
    let totalReplacements = 0;
    const oldKeyLineRe = new RegExp(`^(\\s*)${escapeRegExpLiteral(oldKey)}(\\s*:\\s*.*)$`);
    const newKeyCheckRe = new RegExp(`^\\s*${escapeRegExpLiteral(newKey)}\\s*:`, 'm');

    for (const note of realNotes) {
      const hasBom = note.source.startsWith('\uFEFF');
      const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
      const clean = (hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n');
      const fm = parseFrontMatter(clean);
      if (fm.bodyFrom === 0) continue;

      const yamlBlock = clean.slice(0, fm.bodyFrom);
      if (newKeyCheckRe.test(yamlBlock)) continue;

      const yamlLines = yamlBlock.split('\n');
      let changedInNote = 0;
      const lineDiffs = [];
      for (let idx = 0; idx < yamlLines.length; idx++) {
        const m = oldKeyLineRe.exec(yamlLines[idx]);
        if (m) {
          const beforeLine = yamlLines[idx];
          const afterLine = `${m[1]}${newKey}${m[2]}`;
          if (afterLine !== beforeLine) {
            yamlLines[idx] = afterLine;
            changedInNote++;
            lineDiffs.push({ lineNum: idx + 1, beforeLine, afterLine });
          }
        }
      }

      if (changedInNote > 0) {
        const nextClean = yamlLines.join('\n') + clean.slice(fm.bodyFrom);
        const nextSource = (hasBom ? '\uFEFF' : '') + (newline === '\r\n' ? nextClean.replaceAll('\n', '\r\n') : nextClean);
        totalReplacements += changedInNote;
        notePlans.push({
          noteId: note.id,
          title: note.cleanTitle || note.title || stripNumericPrefix(note.name || ''),
          relativePath: note.relativePath || note.name || '',
          replacementCount: changedInNote,
          originalSource: note.source,
          nextSource,
          lineDiffs,
        });
      }
    }

    return {
      mode: 'yaml-key',
      totalScannedNotes: realNotes.length,
      matchedNoteCount: notePlans.length,
      totalReplacements,
      notePlans,
      rollbackSnapshot: {
        id: `rollback-${createdAt}`,
        createdAt,
        entries: notePlans.map(p => ({
          noteId: p.noteId,
          title: p.title,
          relativePath: p.relativePath,
          originalSource: p.originalSource,
          afterSource: p.nextSource,
        })),
      },
    };
  }

  // Default mode: 'text' (plain text or regular expression)
  if (!rawQuery) {
    throw new Error('查找词不能为空');
  }
  const flags = caseSensitive ? 'gu' : 'giu';
  let searchRegex;
  try {
    searchRegex = new RegExp(useRegex ? rawQuery : escapeRegExpLiteral(rawQuery), flags);
  } catch (err) {
    throw new Error('正则表达式语法无效：' + err.message);
  }
  if (''.match(searchRegex)?.[0] === '') {
    throw new Error('正则表达式不允许匹配空字符串（避免无限零宽替换）');
  }

  const notePlans = [];
  let totalReplacements = 0;

  for (const note of realNotes) {
    const hasBom = note.source.startsWith('\uFEFF');
    const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
    const clean = (hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n');
    const fm = parseFrontMatter(clean);
    const fmLineCount = (!includeFrontMatter && fm.bodyFrom > 0)
      ? clean.slice(0, fm.bodyFrom).split('\n').length - 1
      : 0;

    const lines = clean.split('\n');
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    let noteReplacements = 0;
    const lineDiffs = [];

    for (let i = 0; i < lines.length; i++) {
      if (i < fmLineCount) continue;
      const rawLine = lines[i];
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(rawLine);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = fenceMatch[1].length;
        } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && rawLine.slice(fenceMatch[0].length).trim() === '') {
          inFence = false;
          fenceChar = '';
        }
        if (skipCodeBlocks) continue;
      }
      if (inFence && skipCodeBlocks) continue;

      const replaced = replaceLineWithProtection(rawLine, searchRegex, rawReplacement, {
        skipCodeBlocks,
        protectWikiLinkTargets,
      });
      if (replaced.changed && replaced.count > 0) {
        lines[i] = replaced.text;
        noteReplacements += replaced.count;
        if (lineDiffs.length < 12) {
          lineDiffs.push({
            lineNum: i + 1,
            beforeLine: rawLine,
            afterLine: replaced.text,
          });
        }
      }
    }

    if (noteReplacements > 0) {
      const nextClean = lines.join('\n');
      const nextSource = (hasBom ? '\uFEFF' : '') + (newline === '\r\n' ? nextClean.replaceAll('\n', '\r\n') : nextClean);
      if (nextSource !== note.source) {
        totalReplacements += noteReplacements;
        notePlans.push({
          noteId: note.id,
          title: note.cleanTitle || note.title || stripNumericPrefix(note.name || ''),
          relativePath: note.relativePath || note.name || '',
          replacementCount: noteReplacements,
          originalSource: note.source,
          nextSource,
          lineDiffs,
        });
      }
    }
  }

  return {
    mode: 'text',
    totalScannedNotes: realNotes.length,
    matchedNoteCount: notePlans.length,
    totalReplacements,
    notePlans,
    rollbackSnapshot: {
      id: `rollback-${createdAt}`,
      createdAt,
      entries: notePlans.map(p => ({
        noteId: p.noteId,
        title: p.title,
        relativePath: p.relativePath,
        originalSource: p.originalSource,
        afterSource: p.nextSource,
      })),
    },
  };
}
