import { localDate, stripNumericPrefix } from './vault-graph.mjs';
import { computeSha256HexSync } from './crypto-sha256.mjs';
import { extractZipArchiveEntries } from './publication-roundtrip.mjs';

/**
 * OneNote Heterogeneous Rich-Media, Multi-Section Package, OMML Math,
 * Merged-Table & Byte-Exact Integrity Importer (ONENOTE-001 / MAJOR-210 / ONENOTE-420)
 *
 * Supports:
 * 1. Multi-level OneNote hierarchy (<one:Notebooks> -> nested <one:SectionGroup> -> <one:Section> -> <one:Page pageLevel="1..3">)
 * 2. Offline .zip / multi-file OneNote export packages with binary sidecar hydration
 * 3. OneNote exported .mht / .mhtml (Multipart MIME web archives with embedded images, equations & binary attachments)
 * 4. OneNote exported .html / .htm / .xml (2D coordinate Outline containers, OMML/MathML equations,
 *    colspan/rowspan merged tables, nested lists, <one:InkDrawing> vector SVG, SHA-256 asset deduplication,
 *    cross-page onenote:// WikiLink resolution, and strict byte-level & XML structural integrity gate)
 */

export const ONENOTE_MAX_SINGLE_ASSET_BYTES = 16 * 1024 * 1024; // 16 MiB (aligned with InkloomApp.cs)
export const ONENOTE_MAX_PACKAGE_BYTES = 64 * 1024 * 1024; // 64 MiB export archive cap

const MIME_BY_EXT = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  csv: 'text/csv',
  json: 'application/json',
  txt: 'text/plain',
  vsdx: 'application/vnd.ms-visio.drawing',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'tif', 'tiff']);
const PAGE_EXTENSIONS = new Set(['xml', 'mht', 'mhtml', 'html', 'htm']);
const ATTACHMENT_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|csv|vsdx|mp3|wav|m4a|json)$/i;

export function slugifyOneNoteSegment(name = '', fallback = 'onenote-page') {
  return String(name || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || fallback;
}

function slugifyFileName(name = '') {
  return slugifyOneNoteSegment(name, 'onenote-page');
}

function inferMimeTypeFromFileName(fileName = '', fallback = 'application/octet-stream') {
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || fallback;
}

function inferImageExt(srcOrMime = '', fallback = 'png') {
  const lower = String(srcOrMime || '').toLowerCase();
  if (lower.includes('image/jpeg') || /\.jpe?g(?:$|[?#])/i.test(lower)) return 'jpg';
  if (lower.includes('image/svg') || /\.svg(?:$|[?#])/i.test(lower)) return 'svg';
  if (lower.includes('image/webp') || /\.webp(?:$|[?#])/i.test(lower)) return 'webp';
  if (lower.includes('image/gif') || /\.gif(?:$|[?#])/i.test(lower)) return 'gif';
  if (lower.includes('image/bmp') || /\.bmp(?:$|[?#])/i.test(lower)) return 'bmp';
  if (lower.includes('image/tiff') || /\.tiff?(?:$|[?#])/i.test(lower)) return 'tif';
  return fallback;
}

/**
 * Chunk-safe Uint8Array -> Base64 encoder that works identically in Browser & Node.js.
 */
export function encodeBytesToBase64(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
  if (!bytes.byteLength) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

/**
 * Strict Base64 decoder with alphabet/padding validation and byte-exact FIPS 180-4 SHA-256.
 * Never fabricates bytes when input is empty or corrupted.
 */
export function decodeStrictBase64ToBytes(rawBase64 = '') {
  const stripped = String(rawBase64 || '')
    .replace(/^data:[^,;]+;base64,/i, '')
    .replace(/[\r\n\t ]+/g, '');
  if (!stripped) {
    return {
      ok: false,
      empty: true,
      bytes: new Uint8Array(0),
      byteLength: 0,
      cleanBase64: '',
      sha256: '',
      error: '缺少原始 Base64 字节数据',
    };
  }
  if (stripped.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(stripped) || /=[^=]/.test(stripped) || /===/.test(stripped)) {
    return {
      ok: false,
      empty: false,
      bytes: new Uint8Array(0),
      byteLength: 0,
      cleanBase64: '',
      sha256: '',
      error: 'Base64 编码流损坏或被截断',
    };
  }
  const padded = stripped.length % 4 === 0 ? stripped : stripped + '='.repeat(4 - (stripped.length % 4));
  try {
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(padded);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      const buf = Buffer.from(padded, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    if (!bytes.byteLength) {
      return {
        ok: false,
        empty: true,
        bytes: new Uint8Array(0),
        byteLength: 0,
        cleanBase64: '',
        sha256: '',
        error: '解码后字节长度为 0',
      };
    }
    const sha256 = computeSha256HexSync(bytes);
    return {
      ok: true,
      empty: false,
      bytes,
      byteLength: bytes.byteLength,
      cleanBase64: padded,
      sha256,
      error: '',
    };
  } catch (err) {
    return {
      ok: false,
      empty: false,
      bytes: new Uint8Array(0),
      byteLength: 0,
      cleanBase64: '',
      sha256: '',
      error: err?.message || 'Base64 解码失败',
    };
  }
}

function decodeQuotedPrintableBytes(str = '') {
  const cleaned = String(str || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function decodeQuotedPrintable(str = '') {
  const bytes = decodeQuotedPrintableBytes(str);
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return String(str || '');
  }
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : '';
    });
}

function getXmlAttr(tagAttrs = '', attrName = '') {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\s|(?:[a-zA-Z0-9_-]+:))${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tagAttrs);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? '') : '';
}

/**
 * Linear-time balanced XML/HTML tag scanner supporting arbitrary nesting,
 * namespace prefixes (<one:SectionGroup>, <m:f>, etc.), CDATA, and comments.
 */
function findBalancedTagBlocks(source = '', localTagName = '') {
  const src = String(source || '');
  if (!src || !localTagName) return [];
  const escapedName = localTagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(
    `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<(/?)(?:[a-zA-Z0-9_-]+:)?${escapedName}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`,
    'gi',
  );
  const blocks = [];
  let depth = 0;
  let openStart = -1;
  let openInnerStart = -1;
  let openAttrs = '';
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    const full = match[0];
    if (full.startsWith('<!--') || full.startsWith('<![CDATA[')) continue;
    const isClosing = match[1] === '/';
    const rawAttrs = match[2] || '';
    const isSelfClosing = !isClosing && /\/\s*$/.test(rawAttrs);

    if (isSelfClosing) {
      if (depth === 0) {
        blocks.push({
          fullMatch: full,
          attrs: rawAttrs.replace(/\/\s*$/, '').trim(),
          inner: '',
          selfClosing: true,
          start: match.index,
          end: match.index + full.length,
        });
      }
      continue;
    }

    if (!isClosing) {
      if (depth === 0) {
        openStart = match.index;
        openInnerStart = match.index + full.length;
        openAttrs = rawAttrs.trim();
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && openStart >= 0) {
        const end = match.index + full.length;
        blocks.push({
          fullMatch: src.slice(openStart, end),
          attrs: openAttrs,
          inner: src.slice(openInnerStart, match.index),
          selfClosing: false,
          start: openStart,
          end,
        });
        openStart = -1;
        openInnerStart = -1;
        openAttrs = '';
      }
    }
  }
  return blocks;
}

function replaceBalancedTagBlocks(source = '', localTagName = '', replacer) {
  const src = String(source || '');
  const blocks = findBalancedTagBlocks(src, localTagName);
  if (!blocks.length) return src;
  let cursor = 0;
  let out = '';
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    out += src.slice(cursor, b.start);
    out += replacer(b, i);
    cursor = b.end;
  }
  out += src.slice(cursor);
  return out;
}

/**
 * Deterministic structural XML verifier for OneNote <one:Notebooks> / <one:Section> / <one:Page> documents.
 * Explicitly flags unclosed CDATA/comments, truncated tags, mismatched tag hierarchy,
 * and unhydrated <one:CallbackID> deferred binary nodes.
 */
export function verifyOneNoteXmlIntegrity(xmlString = '') {
  const src = String(xmlString || '');
  const issues = [];
  if (!src.trim()) {
    return { valid: false, issues: [{ code: 'EMPTY_XML', severity: 'error', tag: '', message: 'XML 内容为空', offset: 0 }] };
  }

  // Check unclosed CDATA or XML comments while scanning linearly
  let pos = 0;
  const stack = [];
  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt < 0) break;

    if (src.startsWith('<!--', lt)) {
      const endComment = src.indexOf('-->', lt + 4);
      if (endComment < 0) {
        issues.push({ code: 'UNCLOSED_XML_COMMENT', severity: 'error', tag: '!--', message: 'XML 注释未闭合 (缺少 -->)', offset: lt });
        break;
      }
      pos = endComment + 3;
      continue;
    }

    if (src.startsWith('<![CDATA[', lt)) {
      const endCdata = src.indexOf(']]>', lt + 9);
      if (endCdata < 0) {
        issues.push({ code: 'UNCLOSED_CDATA', severity: 'error', tag: 'CDATA', message: 'XML CDATA 节点被截断 (缺少 ]]>)', offset: lt });
        break;
      }
      pos = endCdata + 3;
      continue;
    }

    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
      const gt = src.indexOf('>', lt + 2);
      if (gt < 0) {
        issues.push({ code: 'UNCLOSED_DECLARATION', severity: 'error', tag: 'xml', message: 'XML 声明头未闭合', offset: lt });
        break;
      }
      pos = gt + 1;
      continue;
    }

    // Scan element tag respecting quotes
    let gt = -1;
    let quote = '';
    for (let i = lt + 1; i < src.length; i++) {
      const ch = src[i];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }
    if (gt < 0) {
      issues.push({ code: 'TRUNCATED_XML_TAG', severity: 'error', tag: src.slice(lt, lt + 24), message: 'XML 标签属性未闭合或文件被截断', offset: lt });
      break;
    }

    const rawTag = src.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!rawTag) continue;

    const isClosing = rawTag.startsWith('/');
    const isSelfClosing = !isClosing && rawTag.endsWith('/');
    const body = isClosing ? rawTag.slice(1).trim() : (isSelfClosing ? rawTag.slice(0, -1).trim() : rawTag);
    const nameMatch = /^([a-zA-Z_][\w.:-]*)/.exec(body);
    if (!nameMatch) {
      issues.push({ code: 'INVALID_XML_TAG', severity: 'error', tag: rawTag.slice(0, 24), message: `非法 XML 标签语法: <${rawTag.slice(0, 24)}>`, offset: lt });
      continue;
    }
    const qName = nameMatch[1];
    if (isSelfClosing) continue;

    if (!isClosing) {
      stack.push({ qName, offset: lt });
    } else {
      const top = stack[stack.length - 1];
      if (!top) {
        issues.push({ code: 'UNEXPECTED_CLOSING_TAG', severity: 'error', tag: qName, message: `多余的闭合标签 </${qName}>`, offset: lt });
      } else if (top.qName === qName) {
        stack.pop();
      } else {
        const matchIdx = stack.map(item => item.qName).lastIndexOf(qName);
        if (matchIdx >= 0) {
          const unclosed = stack.splice(matchIdx);
          for (let u = unclosed.length - 1; u >= 1; u--) {
            issues.push({
              code: 'UNCLOSED_XML_TAG',
              severity: 'error',
              tag: unclosed[u].qName,
              message: `XML 节点 <${unclosed[u].qName}> 未闭合（在 </${qName}> 之前截断）`,
              offset: unclosed[u].offset,
            });
          }
        } else {
          issues.push({
            code: 'MISMATCHED_XML_TAG',
            severity: 'error',
            tag: qName,
            message: `XML 标签不匹配：期望闭合 </${top.qName}>，实际遇到 </${qName}>`,
            offset: lt,
          });
        }
      }
    }
  }

  for (let i = stack.length - 1; i >= 0; i--) {
    issues.push({
      code: 'UNCLOSED_XML_TAG',
      severity: 'error',
      tag: stack[i].qName,
      message: `XML 节点 <${stack[i].qName}> 缺少闭合标签`,
      offset: stack[i].offset,
    });
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

/* ============================================================================
 * OMML (Office Math Markup Language) & MathML -> LaTeX Offline AST Converter
 * ========================================================================== */

const MATH_UNICODE_MAP = new Map([
  ['α', '\\alpha'], ['β', '\\beta'], ['γ', '\\gamma'], ['δ', '\\delta'], ['ε', '\\varepsilon'], ['ϵ', '\\epsilon'],
  ['ζ', '\\zeta'], ['η', '\\eta'], ['θ', '\\theta'], ['ϑ', '\\vartheta'], ['ι', '\\iota'], ['κ', '\\kappa'],
  ['λ', '\\lambda'], ['μ', '\\mu'], ['ν', '\\nu'], ['ξ', '\\xi'], ['π', '\\pi'], ['ρ', '\\rho'],
  ['σ', '\\sigma'], ['ς', '\\varsigma'], ['τ', '\\tau'], ['υ', '\\upsilon'], ['φ', '\\varphi'], ['ϕ', '\\phi'],
  ['χ', '\\chi'], ['ψ', '\\psi'], ['ω', '\\omega'],
  ['Γ', '\\Gamma'], ['Δ', '\\Delta'], ['Θ', '\\Theta'], ['Λ', '\\Lambda'], ['Ξ', '\\Xi'], ['Π', '\\Pi'],
  ['Σ', '\\Sigma'], ['Υ', '\\Upsilon'], ['Φ', '\\Phi'], ['Ψ', '\\Psi'], ['Ω', '\\Omega'],
  ['±', '\\pm'], ['∓', '\\mp'], ['×', '\\times'], ['÷', '\\div'], ['⋅', '\\cdot'], ['·', '\\cdot'],
  ['≤', '\\le'], ['≥', '\\ge'], ['≠', '\\ne'], ['≈', '\\approx'], ['≡', '\\equiv'], ['∼', '\\sim'], ['∝', '\\propto'],
  ['∞', '\\infty'], ['∂', '\\partial'], ['∇', '\\nabla'], ['√', '\\sqrt'],
  ['∈', '\\in'], ['∉', '\\notin'], ['⊂', '\\subset'], ['⊆', '\\subseteq'], ['⊃', '\\supset'], ['⊇', '\\supseteq'],
  ['∪', '\\cup'], ['∩', '\\cap'], ['∅', '\\emptyset'],
  ['∀', '\\forall'], ['∃', '\\exists'], ['¬', '\\neg'], ['∧', '\\land'], ['∨', '\\lor'],
  ['→', '\\to'], ['←', '\\leftarrow'], ['↔', '\\leftrightarrow'], ['⇒', '\\Rightarrow'], ['⇐', '\\Leftarrow'], ['⇔', '\\Leftrightarrow'], ['↦', '\\mapsto'],
  ['∑', '\\sum'], ['∏', '\\prod'], ['∫', '\\int'], ['∬', '\\iint'], ['∭', '\\iiint'], ['∮', '\\oint'],
  ['⊕', '\\oplus'], ['⊗', '\\otimes'], ['⊥', '\\perp'], ['∥', '\\parallel'], ['…', '\\dots'], ['⋯', '\\cdots'],
]);

const KNOWN_LATEX_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'sup', 'inf',
  'max', 'min', 'det', 'dim', 'ker', 'deg', 'gcd', 'Pr', 'arg',
]);

function normalizeUnicodeMathRuns(rawText = '') {
  const decoded = decodeHtmlEntities(rawText);
  let out = '';
  for (const ch of decoded) {
    const cp = ch.codePointAt(0);
    // Mathematical Alphanumeric Symbols: bold/italic A-Z, a-z (U+1D400..U+1D6A3)
    if (cp >= 0x1d434 && cp <= 0x1d44d) {
      out += String.fromCodePoint(0x41 + (cp - 0x1d434));
      continue;
    }
    if (cp >= 0x1d44e && cp <= 0x1d467) {
      out += String.fromCodePoint(0x61 + (cp - 0x1d44e));
      continue;
    }
    if (ch === 'ℎ') {
      out += 'h';
      continue;
    }
    if (MATH_UNICODE_MAP.has(ch)) {
      const mapped = MATH_UNICODE_MAP.get(ch);
      if (out && /[a-zA-Z]$/.test(out)) out += ' ';
      out += mapped + ' ';
      continue;
    }
    out += ch;
  }
  return out.replace(/\s+/g, ' ');
}

function wrapLatexAtom(expr = '') {
  const trimmed = String(expr || '').trim();
  if (/^[a-zA-Z0-9]$/.test(trimmed)) return trimmed;
  return `{${trimmed}}`;
}

function mapDelimiterToken(chr = '', isLeft = true) {
  const c = String(chr ?? '').trim();
  if (!c) return '.';
  if (c === '{') return '\\{';
  if (c === '}') return '\\}';
  if (c === '(' || c === ')' || c === '[' || c === ']' || c === '|' || c === '/') return c;
  if (c === '‖' || c === '||') return '\\|';
  if (c === '⌊') return '\\lfloor';
  if (c === '⌋') return '\\rfloor';
  if (c === '⌈') return '\\lceil';
  if (c === '⌉') return '\\rceil';
  if (c === '⟨' || c === '<') return '\\langle';
  if (c === '⟩' || c === '>') return '\\rangle';
  return isLeft ? '(' : ')';
}

function getOmmlPropVal(prXml = '', propLocalName = '') {
  const blocks = findBalancedTagBlocks(prXml, propLocalName);
  if (!blocks.length) return null;
  return getXmlAttr(blocks[0].attrs, 'val');
}

function extractFirstChildInner(xml = '', localTagName = '') {
  const blocks = findBalancedTagBlocks(xml, localTagName);
  return blocks.length ? blocks[0].inner : '';
}

const OMML_STRUCTURAL_TAGS = [
  'oMathPara', 'oMath', 'f', 'rad', 'sSup', 'sSub', 'sSubSup', 'sPre',
  'nary', 'd', 'm', 'eqArr', 'func', 'limLow', 'limUpp', 'acc', 'bar',
  'groupChr', 'borderBox', 'box', 'phant', 'r', 't',
];

function findTopLevelOmmlTokens(xml = '') {
  const src = String(xml || '');
  const tagAlt = OMML_STRUCTURAL_TAGS.join('|');
  const tokenRe = new RegExp(
    `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<(/?)(?:[a-zA-Z0-9_-]+:)?(${tagAlt})\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`,
    'gi',
  );
  const items = [];
  let depth = 0;
  let activeTag = '';
  let openStart = -1;
  let openInnerStart = -1;
  let openAttrs = '';
  let lastEnd = 0;
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    const full = match[0];
    if (full.startsWith('<!--') || full.startsWith('<![CDATA[')) continue;
    const isClosing = match[1] === '/';
    const tagLower = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const isSelfClosing = !isClosing && /\/\s*$/.test(rawAttrs);

    if (depth === 0) {
      const plainBefore = src.slice(lastEnd, match.index);
      if (plainBefore.replace(/<[^>]+>/g, '').trim()) {
        items.push({ kind: 'text', text: plainBefore.replace(/<[^>]+>/g, '') });
      }
      if (isSelfClosing) {
        items.push({ kind: 'node', tag: tagLower, attrs: rawAttrs.replace(/\/\s*$/, '').trim(), inner: '' });
        lastEnd = match.index + full.length;
      } else if (!isClosing) {
        depth = 1;
        activeTag = tagLower;
        openStart = match.index;
        openInnerStart = match.index + full.length;
        openAttrs = rawAttrs.trim();
      } else {
        lastEnd = match.index + full.length;
      }
    } else if (tagLower === activeTag) {
      if (!isClosing && !isSelfClosing) {
        depth++;
      } else if (isClosing) {
        depth--;
        if (depth === 0) {
          items.push({
            kind: 'node',
            tag: activeTag,
            attrs: openAttrs,
            inner: src.slice(openInnerStart, match.index),
          });
          lastEnd = match.index + full.length;
          activeTag = '';
          openStart = -1;
        }
      }
    }
  }

  if (depth === 0 && lastEnd < src.length) {
    const tail = src.slice(lastEnd).replace(/<[^>]+>/g, '');
    if (tail.trim()) items.push({ kind: 'text', text: tail });
  }
  return items;
}

function renderOmmlSequence(xml = '') {
  const tokens = findTopLevelOmmlTokens(xml);
  if (!tokens.length) {
    return normalizeUnicodeMathRuns(String(xml || '').replace(/<[^>]+>/g, '')).trim();
  }
  const parts = [];
  for (const tok of tokens) {
    if (tok.kind === 'text') {
      const cleaned = normalizeUnicodeMathRuns(tok.text).trim();
      if (cleaned) parts.push(cleaned);
      continue;
    }
    const rendered = renderOmmlNode(tok.tag, tok.inner);
    if (rendered) parts.push(rendered);
  }
  return parts
    .join(' ')
    .replace(/\s+([,.;:!?_^])/g, '$1')
    .replace(/(\^|_)\s+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function renderOmmlMatrix(matrixInner = '', envName = 'matrix') {
  const rows = findBalancedTagBlocks(matrixInner, 'mr').map(mr => {
    const cells = findBalancedTagBlocks(mr.inner, 'e').map(cell => renderOmmlSequence(cell.inner));
    return cells.join(' & ');
  });
  if (!rows.length) return '';
  return `\\begin{${envName}} ${rows.join(' \\\\ ')} \\end{${envName}}`;
}

function renderOmmlNode(tagLower, inner) {
  switch (tagLower) {
    case 'omathpara':
    case 'omath':
      return renderOmmlSequence(inner);
    case 'r': {
      const tBlocks = findBalancedTagBlocks(inner, 't');
      if (tBlocks.length) {
        return tBlocks.map(b => normalizeUnicodeMathRuns(b.inner)).join('');
      }
      return normalizeUnicodeMathRuns(inner.replace(/<[^>]+>/g, ''));
    }
    case 't':
      return normalizeUnicodeMathRuns(inner);
    case 'f': {
      const fPr = extractFirstChildInner(inner, 'fPr');
      const fType = (getOmmlPropVal(fPr, 'type') || 'bar').toLowerCase();
      const num = renderOmmlSequence(extractFirstChildInner(inner, 'num'));
      const den = renderOmmlSequence(extractFirstChildInner(inner, 'den'));
      if (fType === 'lin') return `${wrapLatexAtom(num)}/${wrapLatexAtom(den)}`;
      if (fType === 'nobar') return `\\binom{${num}}{${den}}`;
      return `\\frac{${num}}{${den}}`;
    }
    case 'rad': {
      const radPr = extractFirstChildInner(inner, 'radPr');
      const degHide = (getOmmlPropVal(radPr, 'degHide') || '').toLowerCase();
      const deg = renderOmmlSequence(extractFirstChildInner(inner, 'deg'));
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      if (deg && degHide !== '1' && degHide !== 'on' && degHide !== 'true') {
        return `\\sqrt[${deg}]{${base}}`;
      }
      return `\\sqrt{${base}}`;
    }
    case 'ssup': {
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const sup = renderOmmlSequence(extractFirstChildInner(inner, 'sup'));
      return `${wrapLatexAtom(base)}^{${sup}}`;
    }
    case 'ssub': {
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const sub = renderOmmlSequence(extractFirstChildInner(inner, 'sub'));
      return `${wrapLatexAtom(base)}_{${sub}}`;
    }
    case 'ssubsup': {
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const sub = renderOmmlSequence(extractFirstChildInner(inner, 'sub'));
      const sup = renderOmmlSequence(extractFirstChildInner(inner, 'sup'));
      return `${wrapLatexAtom(base)}_{${sub}}^{${sup}}`;
    }
    case 'spre': {
      const sub = renderOmmlSequence(extractFirstChildInner(inner, 'sub'));
      const sup = renderOmmlSequence(extractFirstChildInner(inner, 'sup'));
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      return `{}_{${sub}}^{${sup}}${wrapLatexAtom(base)}`;
    }
    case 'nary': {
      const naryPr = extractFirstChildInner(inner, 'naryPr');
      const chr = getOmmlPropVal(naryPr, 'chr') || '∫';
      const subHide = (getOmmlPropVal(naryPr, 'subHide') || '').toLowerCase();
      const supHide = (getOmmlPropVal(naryPr, 'supHide') || '').toLowerCase();
      const sub = renderOmmlSequence(extractFirstChildInner(inner, 'sub'));
      const sup = renderOmmlSequence(extractFirstChildInner(inner, 'sup'));
      const body = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const opMap = {
        '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod',
        '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint',
        '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge',
      };
      let op = opMap[chr] || normalizeUnicodeMathRuns(chr).trim() || '\\int';
      if (sub && subHide !== '1' && subHide !== 'on' && subHide !== 'true') op += `_{${sub}}`;
      if (sup && supHide !== '1' && supHide !== 'on' && supHide !== 'true') op += `^{${sup}}`;
      return `${op} ${body}`.trim();
    }
    case 'd': {
      const dPr = extractFirstChildInner(inner, 'dPr');
      const begVal = getOmmlPropVal(dPr, 'begChr');
      const endVal = getOmmlPropVal(dPr, 'endChr');
      const sepVal = getOmmlPropVal(dPr, 'sepChr');
      const begChr = begVal === null ? '(' : begVal;
      const endChr = endVal === null ? ')' : endVal;
      const sepChr = sepVal === null ? '|' : sepVal;
      const eBlocks = findBalancedTagBlocks(inner, 'e');

      if (eBlocks.length === 1) {
        const innerMat = findBalancedTagBlocks(eBlocks[0].inner, 'm');
        const stripped = eBlocks[0].inner.replace(/<(?:[a-zA-Z0-9_-]+:)?dPr[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?dPr>/gi, '').trim();
        if (innerMat.length === 1 && stripped.startsWith('<') && findTopLevelOmmlTokens(eBlocks[0].inner).length === 1) {
          if (begChr === '(' && endChr === ')') return renderOmmlMatrix(innerMat[0].inner, 'pmatrix');
          if (begChr === '[' && endChr === ']') return renderOmmlMatrix(innerMat[0].inner, 'bmatrix');
          if (begChr === '|' && endChr === '|') return renderOmmlMatrix(innerMat[0].inner, 'vmatrix');
          if (begChr === '{' && endChr === '') return renderOmmlMatrix(innerMat[0].inner, 'cases');
        }
        const innerEqArr = findBalancedTagBlocks(eBlocks[0].inner, 'eqArr');
        if (innerEqArr.length === 1 && begChr === '{' && endChr === '') {
          const lines = findBalancedTagBlocks(innerEqArr[0].inner, 'e').map(line => renderOmmlSequence(line.inner));
          return `\\begin{cases} ${lines.join(' \\\\ ')} \\end{cases}`;
        }
      }

      const sepLatex = sepChr === '|' ? ' \\mid ' : ` ${sepChr} `;
      const items = eBlocks.map(b => renderOmmlSequence(b.inner)).join(sepLatex);
      return `\\left${mapDelimiterToken(begChr, true)} ${items} \\right${mapDelimiterToken(endChr, false)}`;
    }
    case 'm':
      return renderOmmlMatrix(inner, 'matrix');
    case 'eqarr': {
      const lines = findBalancedTagBlocks(inner, 'e').map(b => renderOmmlSequence(b.inner));
      if (lines.length <= 1) return lines[0] || '';
      return `\\begin{aligned} ${lines.join(' \\\\ ')} \\end{aligned}`;
    }
    case 'func': {
      const rawFn = renderOmmlSequence(extractFirstChildInner(inner, 'fName')).replace(/^\\/, '').trim();
      const arg = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      if (/^lim_/i.test(rawFn) || rawFn.startsWith('lim')) {
        const normalizedFn = rawFn.startsWith('lim') ? `\\${rawFn}` : rawFn;
        return `${normalizedFn} ${arg}`.trim();
      }
      const fnLatex = KNOWN_LATEX_FUNCTIONS.has(rawFn) ? `\\${rawFn}` : `\\operatorname{${rawFn || 'f'}}`;
      return `${fnLatex} ${wrapLatexAtom(arg)}`;
    }
    case 'limlow': {
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e')).replace(/^\\/, '').trim();
      const lim = renderOmmlSequence(extractFirstChildInner(inner, 'lim'));
      if (KNOWN_LATEX_FUNCTIONS.has(base)) return `\\${base}_{${lim}}`;
      return `\\underset{${lim}}{${base}}`;
    }
    case 'limupp': {
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const lim = renderOmmlSequence(extractFirstChildInner(inner, 'lim'));
      return `\\overset{${lim}}{${base}}`;
    }
    case 'acc': {
      const accPr = extractFirstChildInner(inner, 'accPr');
      const chr = getOmmlPropVal(accPr, 'chr') || '̂';
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      const accMap = {
        '̂': '\\hat', '^': '\\hat',
        '̄': '\\bar', '¯': '\\bar',
        '̃': '\\tilde', '~': '\\tilde',
        '⃗': '\\vec', '→': '\\vec',
        '̇': '\\dot', '̈': '\\ddot',
        '̌': '\\check', '̆': '\\breve',
      };
      const cmd = accMap[chr] || '\\hat';
      return `${cmd}{${base}}`;
    }
    case 'bar': {
      const barPr = extractFirstChildInner(inner, 'barPr');
      const pos = (getOmmlPropVal(barPr, 'pos') || 'top').toLowerCase();
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      return pos === 'bot' ? `\\underline{${base}}` : `\\overline{${base}}`;
    }
    case 'groupchr': {
      const gPr = extractFirstChildInner(inner, 'groupChrPr');
      const pos = (getOmmlPropVal(gPr, 'pos') || 'bot').toLowerCase();
      const base = renderOmmlSequence(extractFirstChildInner(inner, 'e'));
      return pos === 'top' ? `\\overbrace{${base}}` : `\\underbrace{${base}}`;
    }
    case 'borderbox':
      return `\\boxed{${renderOmmlSequence(extractFirstChildInner(inner, 'e'))}}`;
    case 'box':
    case 'phant':
      return renderOmmlSequence(extractFirstChildInner(inner, 'e'));
    default:
      return renderOmmlSequence(inner);
  }
}

/**
 * Converts an Office Math Markup Language (<m:oMathPara> or <m:oMath>) XML fragment into LaTeX.
 */
export function convertOmmlToLatex(ommlXml = '', { display = null } = {}) {
  const raw = String(ommlXml || '').trim();
  if (!raw) return '';
  const isDisplay = display !== null ? Boolean(display) : /<(?:[a-zA-Z0-9_-]+:)?oMathPara\b/i.test(raw);
  const latexBody = renderOmmlSequence(raw)
    .replace(/\s+/g, ' ')
    .trim();
  if (!latexBody) return '';
  return isDisplay ? `$$\n${latexBody}\n$$` : `$${latexBody}$`;
}

const MATHML_STRUCTURAL_TAGS = [
  'math', 'mrow', 'mfrac', 'msqrt', 'mroot', 'msup', 'msub', 'msubsup',
  'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd', 'mfenced',
  'mi', 'mn', 'mo', 'mtext', 'mspace',
];

function findTopLevelMathMlTokens(xml = '') {
  const src = String(xml || '');
  const tagAlt = MATHML_STRUCTURAL_TAGS.join('|');
  const tokenRe = new RegExp(
    `<!--[\\s\\S]*?-->|<semantics\\b[^>]*>|<\\/semantics>|<annotation(?:-xml)?\\b[\\s\\S]*?<\\/annotation(?:-xml)?>|<(/?)(?:[a-zA-Z0-9_-]+:)?(${tagAlt})\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`,
    'gi',
  );
  const nodes = [];
  let depth = 0;
  let activeTag = '';
  let openInnerStart = -1;
  let openAttrs = '';
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    const full = match[0];
    if (!match[2]) continue;
    const isClosing = match[1] === '/';
    const tagLower = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const isSelfClosing = !isClosing && /\/\s*$/.test(rawAttrs);

    if (depth === 0) {
      if (isSelfClosing) {
        nodes.push({ tag: tagLower, attrs: rawAttrs.replace(/\/\s*$/, '').trim(), inner: '' });
      } else if (!isClosing) {
        depth = 1;
        activeTag = tagLower;
        openInnerStart = match.index + full.length;
        openAttrs = rawAttrs.trim();
      }
    } else if (tagLower === activeTag) {
      if (!isClosing && !isSelfClosing) depth++;
      else if (isClosing) {
        depth--;
        if (depth === 0) {
          nodes.push({ tag: activeTag, attrs: openAttrs, inner: src.slice(openInnerStart, match.index) });
          activeTag = '';
        }
      }
    }
  }
  return nodes;
}

function renderMathMlNode(node) {
  const children = findTopLevelMathMlTokens(node.inner);
  switch (node.tag) {
    case 'math':
    case 'mrow':
      return children.length
        ? children.map(renderMathMlNode).filter(Boolean).join(' ')
        : normalizeUnicodeMathRuns(node.inner.replace(/<[^>]+>/g, '')).trim();
    case 'mi': {
      const txt = normalizeUnicodeMathRuns(node.inner.replace(/<[^>]+>/g, '')).trim();
      return KNOWN_LATEX_FUNCTIONS.has(txt) ? `\\${txt}` : txt;
    }
    case 'mn':
    case 'mo':
      return normalizeUnicodeMathRuns(node.inner.replace(/<[^>]+>/g, '')).trim();
    case 'mtext':
      return `\\text{${decodeHtmlEntities(node.inner.replace(/<[^>]+>/g, '')).trim()}}`;
    case 'mfrac': {
      const [num, den] = children.map(renderMathMlNode);
      return `\\frac{${num || ''}}{${den || ''}}`;
    }
    case 'msqrt':
      return `\\sqrt{${children.map(renderMathMlNode).join(' ')}}`;
    case 'mroot': {
      const [base, deg] = children.map(renderMathMlNode);
      return deg ? `\\sqrt[${deg}]{${base || ''}}` : `\\sqrt{${base || ''}}`;
    }
    case 'msup': {
      const [base, sup] = children.map(renderMathMlNode);
      return `${wrapLatexAtom(base || '')}^{${sup || ''}}`;
    }
    case 'msub': {
      const [base, sub] = children.map(renderMathMlNode);
      return `${wrapLatexAtom(base || '')}_{${sub || ''}}`;
    }
    case 'msubsup':
    case 'munderover': {
      const [base, sub, sup] = children.map(renderMathMlNode);
      return `${wrapLatexAtom(base || '')}_{${sub || ''}}^{${sup || ''}}`;
    }
    case 'munder': {
      const [base, sub] = children.map(renderMathMlNode);
      return `${wrapLatexAtom(base || '')}_{${sub || ''}}`;
    }
    case 'mover': {
      const [base, sup] = children.map(renderMathMlNode);
      if (sup === '^' || sup === '\\hat') return `\\hat{${base || ''}}`;
      if (sup === '¯' || sup === '\\bar' || sup === '-') return `\\overline{${base || ''}}`;
      return `\\overset{${sup || ''}}{${base || ''}}`;
    }
    case 'mfenced': {
      const openChr = getXmlAttr(node.attrs, 'open') || '(';
      const closeChr = getXmlAttr(node.attrs, 'close') || ')';
      const sepChr = getXmlAttr(node.attrs, 'separators') || ',';
      return `\\left${mapDelimiterToken(openChr, true)} ${children.map(renderMathMlNode).join(`${sepChr} `)} \\right${mapDelimiterToken(closeChr, false)}`;
    }
    case 'mtable': {
      const rows = findBalancedTagBlocks(node.inner, 'mtr').map(mtr =>
        findBalancedTagBlocks(mtr.inner, 'mtd')
          .map(mtd => renderMathMlNode({ tag: 'mrow', attrs: mtd.attrs, inner: mtd.inner }))
          .join(' & '),
      );
      return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
    }
    default:
      return normalizeUnicodeMathRuns(node.inner.replace(/<[^>]+>/g, '')).trim();
  }
}

export function convertMathMlToLatex(mathMlXml = '', { display = null } = {}) {
  const raw = String(mathMlXml || '').trim();
  if (!raw) return '';
  // Prefer explicit TeX annotation when present
  const texAnnot = /<annotation\b[^>]*encoding=["']application\/x-tex["'][^>]*>([\s\S]*?)<\/annotation>/i.exec(raw);
  const mathOpen = /<(?:[a-zA-Z0-9_-]+:)?math\b([^>]*?)>/i.exec(raw);
  const isDisplay = display !== null
    ? Boolean(display)
    : (mathOpen ? getXmlAttr(mathOpen[1], 'display').toLowerCase() === 'block' : false);
  const latexBody = texAnnot
    ? decodeHtmlEntities(texAnnot[1]).trim()
    : findTopLevelMathMlTokens(raw).map(renderMathMlNode).join(' ').replace(/\s{2,}/g, ' ').trim();
  if (!latexBody) return '';
  return isDisplay ? `$$\n${latexBody}\n$$` : `$${latexBody}$`;
}

function replaceEquationsWithPlaceholders(input = '', mathStore = [], { enableMathLatex = true } = {}) {
  if (!enableMathLatex) return input;
  let work = String(input || '');
  // Unwrap MHT/Word conditional equation comments and drop fallback VML bitmap blocks
  work = work.replace(/<!--\[if\s+gte\s+msEquation\s+\d+\]>([\s\S]*?)<!\[endif\]-->/gi, '$1');
  work = work.replace(/<!\[if\s+!msEquation\]>[\s\S]*?<!\[endif\]>/gi, '');
  work = work.replace(/<!--\[if\s+!msEquation\]>[\s\S]*?<!\[endif\]-->/gi, '');

  const storeMath = (latex, isDisplay) => {
    if (!latex) return '';
    const idx = mathStore.length;
    mathStore.push({ latex, isDisplay });
    return isDisplay ? `\n\n@@ONENOTE_MATH_${idx}@@\n\n` : `@@ONENOTE_MATH_${idx}@@`;
  };

  work = replaceBalancedTagBlocks(work, 'oMathPara', block => storeMath(convertOmmlToLatex(block.fullMatch, { display: true }), true));
  work = replaceBalancedTagBlocks(work, 'oMath', block => storeMath(convertOmmlToLatex(block.fullMatch, { display: false }), false));
  work = replaceBalancedTagBlocks(work, 'math', block => {
    const isBlock = getXmlAttr(block.attrs, 'display').toLowerCase() === 'block';
    return storeMath(convertMathMlToLatex(block.fullMatch, { display: isBlock }), isBlock);
  });
  return work;
}

function restoreEquationPlaceholders(text = '', mathStore = []) {
  if (!mathStore.length) return text;
  return String(text || '').replace(/@@ONENOTE_MATH_(\d+)@@/g, (_, idxStr) => {
    const entry = mathStore[Number(idxStr)];
    return entry ? entry.latex : '';
  });
}

/* ============================================================================
 * 2D Grid Merged-Table & Alignment Normalizer (colspan / rowspan / align)
 * ========================================================================== */

function escapeMarkdownTableCell(cellText = '') {
  const raw = String(cellText ?? '')
    .replace(/\r?\n+/g, '<br>')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!raw) return '';
  // Escape unescaped '|' outside inline code `...` and inline math $...$
  let out = '';
  let inCode = false;
  let inMath = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '`' && !inMath) {
      inCode = !inCode;
      out += ch;
    } else if (ch === '$' && !inCode && raw[i - 1] !== '\\') {
      inMath = !inMath;
      out += ch;
    } else if (ch === '|' && !inCode && !inMath && raw[i - 1] !== '\\') {
      out += '\\|';
    } else {
      out += ch;
    }
  }
  return out;
}

function parseAlignFromAttrs(attrs = '') {
  const explicitAlign = getXmlAttr(attrs, 'align') || getXmlAttr(attrs, 'alignment');
  const style = getXmlAttr(attrs, 'style');
  const styleAlign = /text-align\s*:\s*(left|center|right)/i.exec(style)?.[1] || '';
  const val = (explicitAlign || styleAlign).toLowerCase();
  if (val === 'center' || val === 'middle') return 'center';
  if (val === 'right' || val === 'end') return 'right';
  if (val === 'left' || val === 'start') return 'left';
  return '';
}

/**
 * Normalizes a table specification (rows of `{ text, colspan, rowspan, align }`)
 * into a rectangular GFM Markdown table honoring 2D colspan/rowspan occupancy and column alignment.
 */
export function convertComplexTableToMarkdown(rowsSpec = [], {
  expandMergedCells = true,
  columnAlignHints = [],
} = {}) {
  if (!Array.isArray(rowsSpec) || !rowsSpec.length) {
    return { markdown: '', rowCount: 0, colCount: 0, mergedCellCount: 0, hasAlignment: false };
  }

  const grid = [];
  const alignVotes = [];
  let mergedCellCount = 0;

  const ensureRow = r => {
    while (grid.length <= r) grid.push([]);
    return grid[r];
  };

  for (let r = 0; r < rowsSpec.length; r++) {
    const rowCells = rowsSpec[r] || [];
    const targetRow = ensureRow(r);
    let colCursor = 0;

    for (const cell of rowCells) {
      while (targetRow[colCursor] !== undefined) colCursor++;
      const colspan = expandMergedCells ? Math.max(1, Math.min(32, Number(cell.colspan) || 1)) : 1;
      const rowspan = expandMergedCells ? Math.max(1, Math.min(64, Number(cell.rowspan) || 1)) : 1;
      if ((Number(cell.colspan) || 1) > 1 || (Number(cell.rowspan) || 1) > 1) {
        mergedCellCount++;
      }

      const formatted = escapeMarkdownTableCell(cell.text);
      const align = cell.align || '';

      for (let dr = 0; dr < rowspan; dr++) {
        const occRow = ensureRow(r + dr);
        for (let dc = 0; dc < colspan; dc++) {
          const cIdx = colCursor + dc;
          if (dr === 0 && dc === 0) {
            occRow[cIdx] = formatted;
          } else if (occRow[cIdx] === undefined) {
            occRow[cIdx] = '';
          }
          if (align) {
            if (!alignVotes[cIdx]) alignVotes[cIdx] = { left: 0, center: 0, right: 0 };
            alignVotes[cIdx][align] = (alignVotes[cIdx][align] || 0) + (r === 0 ? 2 : 1);
          }
        }
      }
      colCursor += colspan;
    }
  }

  const nonEmptyRows = grid.filter(row => row.length > 0);
  if (!nonEmptyRows.length) {
    return { markdown: '', rowCount: 0, colCount: 0, mergedCellCount, hasAlignment: false };
  }

  const colCount = Math.max(1, ...nonEmptyRows.map(row => row.length));
  const normRows = nonEmptyRows.map(row => Array.from({ length: colCount }, (_, i) => row[i] ?? ''));

  let hasAlignment = false;
  const colAligns = Array.from({ length: colCount }, (_, i) => {
    const hint = columnAlignHints[i] || '';
    if (hint === 'center' || hint === 'right' || hint === 'left') {
      hasAlignment = true;
      return hint;
    }
    const votes = alignVotes[i];
    if (!votes) return '';
    if (votes.right > votes.left && votes.right >= votes.center) {
      hasAlignment = true;
      return 'right';
    }
    if (votes.center > votes.left && votes.center > votes.right) {
      hasAlignment = true;
      return 'center';
    }
    if (votes.left > 0) {
      hasAlignment = true;
      return 'left';
    }
    return '';
  });

  const dividerTokens = colAligns.map(al => {
    if (!hasAlignment) return '---';
    if (al === 'center') return ':---:';
    if (al === 'right') return '---:';
    if (al === 'left') return ':---';
    return '---';
  });

  const header = `| ${normRows[0].join(' | ')} |`;
  const divider = `| ${dividerTokens.join(' | ')} |`;
  const body = normRows.slice(1).map(r => `| ${r.join(' | ')} |`).join('\n');
  return {
    markdown: `${header}\n${divider}${body ? '\n' + body : ''}`,
    rowCount: normRows.length,
    colCount,
    mergedCellCount,
    hasAlignment,
  };
}

/* ============================================================================
 * Cross-Page WikiLink Resolver & SHA-256 Asset Naming / Deduplication
 * ========================================================================== */

function resolveOneNoteInternalWikiLink(href = '', rawLabel = '', pageLookup = null) {
  const cleanLabel = String(rawLabel || '').replace(/<[^>]+>/g, '').trim();
  const pageIdMatch = /[?&]page-id=([^&#"'\s]+)/i.exec(href);
  const rawPageId = pageIdMatch ? decodeURIComponent(pageIdMatch[1]).trim() : '';
  const normalizedPageId = rawPageId.replace(/^\{|\}$/g, '').toUpperCase();
  const hashTitle = decodeURIComponent((/#([^&]+)/.exec(href)?.[1] || '')).trim();

  if (pageLookup instanceof Map) {
    const matched =
      (rawPageId && (pageLookup.get(rawPageId) || pageLookup.get(`{${normalizedPageId}}`) || pageLookup.get(normalizedPageId))) ||
      (hashTitle && pageLookup.get(`title:${hashTitle.toLowerCase()}`)) ||
      (cleanLabel && pageLookup.get(`title:${cleanLabel.toLowerCase()}`));
    if (matched) {
      const targetRef = matched.wikiTarget || matched.title;
      const displayLabel = cleanLabel || matched.title;
      if (displayLabel && displayLabel !== targetRef && displayLabel !== matched.title) {
        return `[[${targetRef}|${displayLabel}]]`;
      }
      if (targetRef.includes('/') && displayLabel === matched.title) {
        return `[[${targetRef}|${matched.title}]]`;
      }
      return `[[${targetRef}]]`;
    }
  }

  const fallbackTarget = cleanLabel || hashTitle || rawPageId.replace(/[{}\s]/g, '') || '关联笔记';
  return `[[${fallbackTarget}]]`;
}

function normalizeLookupKey(pathLike = '') {
  return decodeURIComponent(String(pathLike || ''))
    .replace(/^file:\/\/\/?/i, '')
    .replace(/^cid:/i, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim();
}

function lookupSidecarEntry(sidecarAssets, ref = '') {
  if (!(sidecarAssets instanceof Map) || !ref) return null;
  const norm = normalizeLookupKey(ref);
  if (!norm) return null;
  if (sidecarAssets.has(norm)) return sidecarAssets.get(norm);
  if (sidecarAssets.has(norm.toLowerCase())) return sidecarAssets.get(norm.toLowerCase());
  const baseName = norm.split('/').pop() || '';
  if (baseName && sidecarAssets.has(baseName)) return sidecarAssets.get(baseName);
  if (baseName && sidecarAssets.has(baseName.toLowerCase())) return sidecarAssets.get(baseName.toLowerCase());
  return null;
}

/* ============================================================================
 * Multipart MHT / HTML / XML Single-Page Converter
 * ========================================================================== */

export function parseMhtArchive(rawMht = '') {
  const text = String(rawMht || '');
  const boundaryMatch = /boundary="?([^"\r\n;]+)"?/i.exec(text);
  if (!boundaryMatch) {
    return { html: text, assets: new Map(), attachments: [], diagnostics: [] };
  }
  const boundary = boundaryMatch[1];
  const rawParts = text.split(`--${boundary}`);
  let html = '';
  const assets = new Map();
  const attachments = [];
  const diagnostics = [];

  for (const part of rawParts.slice(1)) {
    if (part.startsWith('--')) break;
    const sepIdx = part.search(/\r?\n\r?\n/);
    if (sepIdx < 0) continue;
    const headerBlock = part.slice(0, sepIdx);
    const bodyBlock = part.slice(sepIdx).replace(/^\r?\n\r?\n/, '').trim();

    const contentType = (/Content-Type:\s*([^\r\n;]+)/i.exec(headerBlock)?.[1] || '').trim().toLowerCase();
    const encoding = (/Content-Transfer-Encoding:\s*([^\r\n;]+)/i.exec(headerBlock)?.[1] || '').trim().toLowerCase();
    const location = (/Content-Location:\s*([^\r\n]+)/i.exec(headerBlock)?.[1] || '').trim();
    const contentId = (/Content-ID:\s*<?([^>\r\n]+)>?/i.exec(headerBlock)?.[1] || '').trim();
    const dispositionName =
      /filename="?([^"\r\n;]+)"?/i.exec(headerBlock)?.[1] ||
      /name="?([^"\r\n;]+)"?/i.exec(headerBlock)?.[1] ||
      '';

    if ((contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) && !html) {
      if (encoding === 'quoted-printable') html = decodeQuotedPrintable(bodyBlock);
      else if (encoding === 'base64') {
        const dec = decodeStrictBase64ToBytes(bodyBlock);
        html = dec.ok ? new TextDecoder('utf-8', { fatal: false }).decode(dec.bytes) : bodyBlock;
      } else {
        html = bodyBlock;
      }
      continue;
    }

    if (!contentType || contentType.startsWith('text/')) continue;

    let bytes = new Uint8Array(0);
    let base64Data = '';
    let sha256 = '';
    let decodeError = '';

    if (encoding === 'base64') {
      const dec = decodeStrictBase64ToBytes(bodyBlock);
      if (dec.ok) {
        bytes = dec.bytes;
        base64Data = dec.cleanBase64;
        sha256 = dec.sha256;
      } else {
        decodeError = dec.error;
      }
    } else if (encoding === 'quoted-printable') {
      bytes = decodeQuotedPrintableBytes(bodyBlock);
      if (bytes.byteLength > 0) {
        base64Data = encodeBytesToBase64(bytes);
        sha256 = computeSha256HexSync(bytes);
      } else {
        decodeError = 'Quoted-Printable 附件字节为空';
      }
    } else if (bodyBlock) {
      bytes = new TextEncoder().encode(bodyBlock);
      base64Data = encodeBytesToBase64(bytes);
      sha256 = computeSha256HexSync(bytes);
    } else {
      decodeError = 'MIME 附件段缺少正文数据';
    }

    const locKey = normalizeLookupKey(location || contentId);
    const baseName = dispositionName || locKey.split('/').pop() || `part-${assets.size + attachments.length + 1}`;

    if (contentType.startsWith('image/')) {
      const ext = inferImageExt(contentType, 'png');
      const finalName = /\.[a-z0-9]+$/i.test(baseName) ? baseName : `${baseName}.${ext}`;
      const record = {
        fileName: finalName,
        contentType,
        base64Data,
        byteLength: bytes.byteLength,
        sha256,
        dataUri: base64Data ? `data:${contentType};base64,${base64Data}` : '',
        decodeError,
      };
      if (location) assets.set(location, record);
      if (locKey) {
        assets.set(locKey, record);
        assets.set(locKey.toLowerCase(), record);
      }
      if (contentId) {
        assets.set(`cid:${contentId}`, record);
        assets.set(contentId, record);
      }
      assets.set(finalName, record);
      assets.set(finalName.toLowerCase(), record);
      if (decodeError) {
        diagnostics.push({
          code: 'CORRUPT_MHT_IMAGE',
          severity: 'error',
          target: finalName,
          message: `MHT 内嵌图片 ${finalName} 解码失败：${decodeError}`,
        });
      }
    } else {
      const attRecord = {
        fileName: baseName,
        contentType,
        base64Data,
        byteLength: bytes.byteLength,
        sizeEstimate: bytes.byteLength,
        sha256,
        targetPath: `attachments/onenote/${baseName}`,
        decodeError,
      };
      attachments.push(attRecord);
      if (location) assets.set(location, attRecord);
      if (locKey) {
        assets.set(locKey, attRecord);
        assets.set(locKey.toLowerCase(), attRecord);
      }
      if (contentId) assets.set(`cid:${contentId}`, attRecord);
      assets.set(baseName, attRecord);
      assets.set(baseName.toLowerCase(), attRecord);
      if (decodeError) {
        diagnostics.push({
          code: 'CORRUPT_MHT_ATTACHMENT',
          severity: 'error',
          target: baseName,
          message: `MHT 随页附件 ${baseName} 解码失败：${decodeError}`,
        });
      }
    }
  }

  return { html: html || text, assets, attachments, diagnostics };
}

/**
 * Sort OneNote 2D freeform canvas containers (<div style="position:absolute;top:...;left:..."> or <one:Outline>)
 * into natural top-to-bottom, left-to-right reading order using balanced tag scanning.
 */
function linearizeOneNoteCanvasContainers(html = '') {
  const divBlocks = findBalancedTagBlocks(html, 'div');
  const positionedBlocks = [];

  for (const b of divBlocks) {
    const topMatch = /(?:^|[;"'\s])top\s*:\s*(-?\d+(?:\.\d+)?)/i.exec(b.attrs);
    const leftMatch = /(?:^|[;"'\s])left\s*:\s*(-?\d+(?:\.\d+)?)/i.exec(b.attrs);
    if (topMatch || leftMatch) {
      positionedBlocks.push({
        top: topMatch ? parseFloat(topMatch[1]) : 0,
        left: leftMatch ? parseFloat(leftMatch[1]) : 0,
        inner: b.inner,
      });
    }
  }

  if (positionedBlocks.length < 2) {
    return { orderedHtml: html, containerCount: Math.max(1, positionedBlocks.length), reordered: false };
  }

  positionedBlocks.sort((a, b) => {
    if (Math.abs(a.top - b.top) > 24) return a.top - b.top;
    return a.left - b.left;
  });

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const headerHtml = titleMatch ? `<h1>${titleMatch[1]}</h1>\n` : '';
  return {
    orderedHtml: headerHtml + positionedBlocks.map(b => `<section class="onenote-canvas-block">\n${b.inner}\n</section>`).join('\n\n'),
    containerCount: positionedBlocks.length,
    reordered: true,
  };
}

function renderNestedHtmlLists(htmlFragment = '', convertInlineFn, depth = 0) {
  let out = String(htmlFragment || '');
  const processList = (block, ordered) => {
    const liBlocks = findBalancedTagBlocks(block.inner, 'li');
    if (!liBlocks.length) return '';
    const lines = [];
    let itemNum = Number(getXmlAttr(block.attrs, 'start')) || 1;
    for (const li of liBlocks) {
      let liInner = li.inner;
      const childLines = [];
      liInner = replaceBalancedTagBlocks(liInner, 'ul', sub => {
        const rendered = renderNestedHtmlLists(sub.fullMatch, convertInlineFn, depth + 1).trim();
        if (rendered) childLines.push(rendered);
        return '';
      });
      liInner = replaceBalancedTagBlocks(liInner, 'ol', sub => {
        const rendered = renderNestedHtmlLists(sub.fullMatch, convertInlineFn, depth + 1).trim();
        if (rendered) childLines.push(rendered);
        return '';
      });
      const checkboxMatch = /<input\b[^>]*type=["']checkbox["']([^>]*)>/i.exec(liInner);
      const isChecked = checkboxMatch ? /\bchecked\b/i.test(checkboxMatch[1] || checkboxMatch[0]) : null;
      const cleanItemText = convertInlineFn(liInner.replace(/<input\b[^>]*>/gi, '')).replace(/\s*\n+\s*/g, ' ').trim();
      const indent = '  '.repeat(depth);
      const bulletPrefix = isChecked !== null
        ? `- [${isChecked ? 'x' : ' '}]`
        : (ordered ? `${itemNum}.` : '-');
      itemNum++;
      if (cleanItemText) lines.push(`${indent}${bulletPrefix} ${cleanItemText}`);
      for (const child of childLines) lines.push(child);
    }
    return depth === 0 ? `\n\n${lines.join('\n')}\n\n` : lines.join('\n');
  };

  out = replaceBalancedTagBlocks(out, 'ul', block => processList(block, false));
  out = replaceBalancedTagBlocks(out, 'ol', block => processList(block, true));
  return out;
}

export function convertOneNoteToMarkdown(rawInput = '', {
  fileName = 'OneNote笔记.mht',
  targetFolder = 'onenote-imports',
  today = localDate(),
  enableMathLatex = true,
  expandMergedTables = true,
  deduplicateAssets = true,
  maxAssetBytes = ONENOTE_MAX_SINGLE_ASSET_BYTES,
  sidecarAssets = null,
  pageLookup = null,
} = {}) {
  const isMht = /MIME-Version:|multipart\/related|Content-Location:/i.test(rawInput);
  const parsedMht = isMht
    ? parseMhtArchive(rawInput)
    : { html: String(rawInput || ''), assets: new Map(), attachments: [], diagnostics: [] };

  const diagnostics = [...(parsedMht.diagnostics || [])];
  const { orderedHtml, containerCount, reordered } = linearizeOneNoteCanvasContainers(parsedMht.html);
  let work = orderedHtml;

  const rawTitle = decodeHtmlEntities((
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(work)?.[1] ||
    /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(work)?.[1] ||
    String(fileName).replace(/\.(mht|mhtml|html|htm|xml|one)$/i, '')
  ).replace(/<[^>]+>/g, '')).trim() || 'OneNote 迁入笔记';
  const cleanTitle = stripNumericPrefix(rawTitle);
  const pageSlug = slugifyFileName(cleanTitle);

  const mathStore = [];
  work = replaceEquationsWithPlaceholders(work, mathStore, { enableMathLatex });

  const extractedImages = [];
  const extractedAttachments = [];
  const seenAttachmentByName = new Map();
  const seenAssetPathByHash = new Map();
  let deduplicatedAssetCount = 0;
  let mergedTableCellCount = 0;
  let tableCount = 0;
  const convertedWikiLinks = [];

  const registerAttachment = ({ attName, contentType, mhtOrSidecar }) => {
    const cleanName = String(attName || `OneNote附件-${extractedAttachments.length + 1}.bin`).split(/[\\/]/).pop();
    const ext = cleanName.split('.').pop()?.toLowerCase() || 'bin';
    const mime = contentType && contentType !== 'application/octet-stream' && contentType !== 'application/attachment'
      ? contentType
      : inferMimeTypeFromFileName(cleanName, contentType || 'application/octet-stream');

    let base64Data = mhtOrSidecar?.base64Data || '';
    let byteLength = mhtOrSidecar?.byteLength || 0;
    let sha256 = mhtOrSidecar?.sha256 || '';

    if (base64Data && (!sha256 || !byteLength)) {
      const dec = decodeStrictBase64ToBytes(base64Data);
      if (dec.ok) {
        base64Data = dec.cleanBase64;
        byteLength = dec.byteLength;
        sha256 = dec.sha256;
      } else {
        base64Data = '';
        diagnostics.push({
          code: 'CORRUPT_BASE64',
          severity: 'error',
          pageTitle: cleanTitle,
          target: cleanName,
          message: `附件 ${cleanName} Base64 数据损坏：${dec.error}`,
        });
      }
    }

    const dedupKey = sha256 ? `${sha256}:${ext}` : '';
    let targetPath = `attachments/onenote/${pageSlug}-${cleanName}`;
    let deduplicated = false;
    if (deduplicateAssets && dedupKey && seenAssetPathByHash.has(dedupKey)) {
      targetPath = seenAssetPathByHash.get(dedupKey);
      deduplicated = true;
      deduplicatedAssetCount++;
    } else if (dedupKey) {
      seenAssetPathByHash.set(dedupKey, targetPath);
    }

    if (!base64Data) {
      diagnostics.push({
        code: 'MISSING_ATTACHMENT_BYTES',
        severity: 'error',
        pageTitle: cleanTitle,
        target: cleanName,
        message: `随页附件《${cleanName}》缺少原始二进制字节数据（禁止写入空壳占位附件）`,
      });
    } else if (byteLength > maxAssetBytes) {
      diagnostics.push({
        code: 'OVERSIZE_MEDIA',
        severity: 'error',
        pageTitle: cleanTitle,
        target: cleanName,
        message: `随页附件《${cleanName}》体积 (${(byteLength / (1024 * 1024)).toFixed(2)} MiB) 超过单文件上限 ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB`,
      });
    }

    if (!seenAttachmentByName.has(cleanName) || (sha256 && seenAttachmentByName.get(cleanName).sha256 !== sha256)) {
      if (seenAttachmentByName.has(cleanName) && sha256) {
        const stem = cleanName.replace(/\.[^.]+$/, '');
        targetPath = `attachments/onenote/${pageSlug}-${stem}-${sha256.slice(0, 8)}.${ext}`;
        seenAssetPathByHash.set(dedupKey, targetPath);
      }
      const record = {
        fileName: cleanName,
        contentType: mime,
        targetPath,
        base64Data,
        byteLength,
        sha256,
        deduplicated,
      };
      seenAttachmentByName.set(cleanName, record);
      extractedAttachments.push(record);
      return record;
    }
    return seenAttachmentByName.get(cleanName);
  };

  // Pre-seed standalone MHT MIME attachments if not referenced by <object>
  const resolveBinaryFromPools = ref =>
    parsedMht.assets.get(ref) ||
    lookupSidecarEntry(parsedMht.assets, ref) ||
    lookupSidecarEntry(sidecarAssets, ref);

  // 1. Extract OneNote embedded <object data-attachment="...">
  work = work.replace(/<object\b([^>]*?)>([\s\S]*?)<\/object>/gi, (_, attrs) => {
    const rawRef = getXmlAttr(attrs, 'data') || getXmlAttr(attrs, 'data-attachment');
    const attName =
      getXmlAttr(attrs, 'data-attachment') ||
      rawRef.split(/[\\/]/).pop() ||
      `OneNote附件-${extractedAttachments.length + 1}.pdf`;
    const attType = getXmlAttr(attrs, 'type') || 'application/octet-stream';
    const matched = resolveBinaryFromPools(rawRef) || resolveBinaryFromPools(attName);
    const rec = registerAttachment({ attName, contentType: attType, mhtOrSidecar: matched });
    return `\n\n> [!NOTE] 📎 OneNote 嵌入附件：${rec.fileName}\n> - 本地落盘路径：[📎 ${rec.fileName}](${rec.targetPath})\n\n`;
  });

  // Include any unreferenced MIME binary attachments from MHT
  for (const mhtAtt of parsedMht.attachments) {
    if (!seenAttachmentByName.has(mhtAtt.fileName)) {
      registerAttachment({
        attName: mhtAtt.fileName,
        contentType: mhtAtt.contentType,
        mhtOrSidecar: mhtAtt,
      });
    }
  }

  // 2. Convert onenote:/// or onenote:https:// internal links into [[WikiLinks]]
  work = work.replace(/<a\b([^>]*?)href="(onenote:[^"]+)"([^>]*?)>([\s\S]*?)<\/a>/gi, (_, _pre, href, _post, label) => {
    const cleanHref = decodeHtmlEntities(href);
    const wiki = resolveOneNoteInternalWikiLink(cleanHref, label, pageLookup);
    convertedWikiLinks.push({ from: cleanHref.slice(0, 64), to: wiki });
    return wiki;
  });

  // 3. Convert regular external or attachment <a href="..."> links
  work = work.replace(/<a\b[^>]*?href="([^"]+)"[^>]*?>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const cleanHref = decodeHtmlEntities(href);
    const textLabel = decodeHtmlEntities(label.replace(/<[^>]+>/g, '')).trim() || cleanHref;
    if (ATTACHMENT_EXT_RE.test(cleanHref) && !/^https?:/i.test(cleanHref)) {
      const attName = cleanHref.split(/[\\/]/).pop();
      const matched = resolveBinaryFromPools(cleanHref) || resolveBinaryFromPools(attName);
      const rec = registerAttachment({ attName, contentType: inferMimeTypeFromFileName(attName), mhtOrSidecar: matched });
      return `[📎 ${textLabel}](${rec.targetPath})`;
    }
    return `[${textLabel}](${cleanHref})`;
  });

  // 4. Extract <img> tags (data: URI, MHT Content-Location, or package sidecar path)
  work = work.replace(/<img\b([^>]*?)\/?>/gi, (_, attrs) => {
    const src = getXmlAttr(attrs, 'src');
    const alt = (getXmlAttr(attrs, 'alt') || `OneNote插图-${extractedImages.length + 1}`).trim();
    const idx = extractedImages.length + 1;
    const ext = inferImageExt(src, 'png');
    const matched = !src.startsWith('data:') ? resolveBinaryFromPools(src) : null;

    let base64Data = '';
    let byteLength = 0;
    let sha256 = '';
    let dataUri = '';

    if (src.startsWith('data:image/')) {
      const dec = decodeStrictBase64ToBytes(src);
      if (dec.ok) {
        base64Data = dec.cleanBase64;
        byteLength = dec.byteLength;
        sha256 = dec.sha256;
        dataUri = src;
      } else {
        diagnostics.push({
          code: 'CORRUPT_BASE64',
          severity: 'error',
          pageTitle: cleanTitle,
          target: alt,
          message: `内嵌图像《${alt}》Data URI 损坏：${dec.error}`,
        });
      }
    } else if (matched?.base64Data) {
      base64Data = matched.base64Data;
      byteLength = matched.byteLength || decodeStrictBase64ToBytes(base64Data).byteLength;
      sha256 = matched.sha256 || computeSha256HexSync(decodeStrictBase64ToBytes(base64Data).bytes);
      dataUri = matched.dataUri || `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64Data}`;
    } else {
      diagnostics.push({
        code: 'MISSING_IMAGE_BYTES',
        severity: 'error',
        pageTitle: cleanTitle,
        target: src || alt,
        message: `图像《${alt}》(${src || '无路径'}) 缺少原始二进制字节数据`,
      });
    }

    if (byteLength > maxAssetBytes) {
      diagnostics.push({
        code: 'OVERSIZE_MEDIA',
        severity: 'error',
        pageTitle: cleanTitle,
        target: alt,
        message: `图像《${alt}》体积 (${(byteLength / (1024 * 1024)).toFixed(2)} MiB) 超过上限 ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB`,
      });
    }

    const dedupKey = sha256 ? `img:${sha256}:${ext}` : '';
    let imgFileName = `${pageSlug}-img-${String(idx).padStart(2, '0')}.${ext}`;
    let targetPath = `assets/onenote/${imgFileName}`;
    let deduplicated = false;
    if (deduplicateAssets && dedupKey && seenAssetPathByHash.has(dedupKey)) {
      targetPath = seenAssetPathByHash.get(dedupKey);
      imgFileName = targetPath.split('/').pop();
      deduplicated = true;
      deduplicatedAssetCount++;
    } else if (dedupKey) {
      seenAssetPathByHash.set(dedupKey, targetPath);
    }

    extractedImages.push({
      index: idx,
      alt,
      fileName: imgFileName,
      originalSrc: src.slice(0, 80),
      targetPath,
      base64Data,
      byteLength,
      sha256,
      dataUri,
      deduplicated,
    });
    return `\n\n![${alt}](${targetPath})\n\n`;
  });

  const formatHtmlInline = frag => {
    const cleaned = String(frag || '')
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
      .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    return restoreEquationPlaceholders(decodeHtmlEntities(cleaned), mathStore);
  };

  // 5. Convert HTML tables (including colspan/rowspan & column alignment) via balanced tag scanning
  const convertHtmlTableRecursive = htmlChunk => replaceBalancedTagBlocks(htmlChunk, 'table', tbl => {
    const colAlignHints = [];
    for (const colMatch of tbl.inner.matchAll(/<col\b([^>]*?)\/?>/gi)) {
      const span = Math.max(1, Number(getXmlAttr(colMatch[1], 'span')) || 1);
      const al = parseAlignFromAttrs(colMatch[1]);
      for (let s = 0; s < span; s++) colAlignHints.push(al);
    }
    const trBlocks = findBalancedTagBlocks(tbl.inner, 'tr');
    const rowsSpec = [];
    for (const tr of trBlocks) {
      const cellRegex = /<(td|th)\b([^>]*?)>([\s\S]*?)<\/\1>/gi;
      const rowCells = [];
      let cMatch;
      while ((cMatch = cellRegex.exec(tr.inner)) !== null) {
        const cAttrs = cMatch[2] || '';
        const colspan = Number(getXmlAttr(cAttrs, 'colspan') || getXmlAttr(cAttrs, 'gridspan') || 1) || 1;
        const rowspan = Number(getXmlAttr(cAttrs, 'rowspan') || 1) || 1;
        const align = parseAlignFromAttrs(cAttrs);
        const cellInner = convertHtmlTableRecursive(cMatch[3] || '');
        const cellText = formatHtmlInline(cellInner)
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean)
          .join('<br>');
        rowCells.push({ text: cellText, colspan, rowspan, align });
      }
      if (rowCells.length) rowsSpec.push(rowCells);
    }
    const built = convertComplexTableToMarkdown(rowsSpec, {
      expandMergedCells: expandMergedTables,
      columnAlignHints: colAlignHints,
    });
    if (!built.markdown) return '';
    tableCount++;
    mergedTableCellCount += built.mergedCellCount;
    return `\n\n${built.markdown}\n\n`;
  });
  work = convertHtmlTableRecursive(work);

  // 6. Convert nested <ul>/<ol>/<li> lists preserving hierarchy & ordered indices
  work = renderNestedHtmlLists(work, formatHtmlInline, 0);

  // 7. Convert headings, formatting, paragraphs
  work = work
    .replace(/<title[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  work = restoreEquationPlaceholders(decodeHtmlEntities(work), mathStore);

  const bodyLines = work
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanedBody = bodyLines.replace(new RegExp(`^#\\s+${cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n+`), '');

  const attachmentSummarySection = extractedAttachments.length
    ? [
        '',
        '## 📎 随页迁入附件与外链清单',
        '',
        ...extractedAttachments.map(a => `- [📎 ${a.fileName}](${a.targetPath})（类型：\`${a.contentType}\`${a.sha256 ? ` · SHA-256：\`${a.sha256.slice(0, 12)}\`` : ''}）`),
      ].join('\n')
    : '';

  const markdown = [
    '---',
    `title: "${cleanTitle.replace(/"/g, '\\"')}"`,
    'tags: [OneNote迁入, 异构图文, 知识归档]',
    'category: onenote-import',
    'source_app: "Microsoft OneNote"',
    'status: 已迁入',
    `date: ${today}`,
    '---',
    '',
    `# ${cleanTitle}`,
    '',
    cleanedBody,
    attachmentSummarySection,
    '',
  ].filter(Boolean).join('\n');

  const result = {
    title: cleanTitle,
    notebookName: '导出文件',
    sectionName: String(fileName || '默认分区'),
    folder: targetFolder,
    relativePath: `${targetFolder}/${cleanTitle}.md`,
    markdown,
    stats: {
      canvasBlocksLinearized: containerCount,
      reordered2DCanvas: reordered,
      imageCount: extractedImages.length,
      inkDrawingCount: 0,
      attachmentCount: extractedAttachments.length,
      deduplicatedAssetCount,
      formulaCount: mathStore.length,
      tableCount,
      mergedTableCellCount,
      wikiLinkCount: convertedWikiLinks.length,
    },
    extractedImages,
    extractedInkDrawings: [],
    extractedAttachments,
    convertedWikiLinks,
    diagnostics,
  };
  result.fidelityAudit = auditOneNoteMigrationFidelity(result, { maxAssetBytes });
  return result;
}

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SAMPLE_XLSX_BASE64 = 'UEsDBBQAAAAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const SAMPLE_PDF_BASE64 = 'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyA+PgplbmRvYmoKdHJhaWxlcgo8PCAvUm9vdCAxIDAgUiA+PgplbmR4cmVmCjAKJSVFT0YK';

export function buildSampleOneNoteImportBundle() {
  return {
    fileName: '研发架构会议纪要与附件包.mht',
    rawContent: [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_OneNote_Inkloom"',
      '',
      '------=_NextPart_OneNote_Inkloom',
      'Content-Type: text/html; charset="utf-8"',
      '',
      '<html><head><title>OneNote迁入 · 研发架构会议与多维图文纪要</title></head><body>',
      '<div style="position:absolute;top:240px;left:420px;width:360px">',
      '<h2>二、 架构演进对比表与跨页双链</h2>',
      '<p>关联历史决议：<a href="onenote:https://d.docs.live.net/vault/架构组.one#双链笔记与卡片盒方法&section-id={A1}&page-id={B2}">双链笔记与卡片盒方法</a> 与 <a href="onenote:https://d.docs.live.net/vault/架构组.one#YAML属性与标签体系&section-id={A2}&page-id={B3}">YAML属性与标签体系</a>。</p>',
      '<table><tr><th>维度</th><th>OneNote 原始画布</th><th>Inkloom 迁入后形态</th></tr>',
      '<tr><td>多框自由排版</td><td>绝对坐标 Outline 浮动框</td><td>按 (Y, X) 坐标重排为结构化章节</td></tr>',
      '<tr><td>内嵌截图与手写</td><td>MHT/二进制内嵌流</td><td>提取至 assets/onenote/ 相对路径</td></tr>',
      '<tr><td>随页 Excel/PDF 附件</td><td>OLE/Object 二进制嵌入对象</td><td>解包至 attachments/onenote/ 并生成文件链接</td></tr></table>',
      '</div>',
      '<div style="position:absolute;top:40px;left:40px;width:360px">',
      '<h2>一、 异构画布图文与架构拓扑图</h2>',
      '<p>本页由 Microsoft OneNote 包含自由坐标浮动文本框、内嵌白板截图、内部页面链接及 2 份插入的原始办公附件自动转换生成。</p>',
      '<img src="cid:arch-diagram-01.png" alt="系统分层架构白板手绘图" />',
      '</div>',
      '<div style="position:absolute;top:480px;left:40px;width:680px">',
      '<h2>三、 随页内嵌工程附件（自动解包落盘）</h2>',
      '<object data-attachment="2026Q4-容量测算模型.xlsx" type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></object>',
      '<object data-attachment="接口安全评审规范-v2.pdf" type="application/pdf"></object>',
      '</div>',
      '</body></html>',
      '------=_NextPart_OneNote_Inkloom',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: cid:arch-diagram-01.png',
      '',
      SAMPLE_PNG_BASE64,
      '------=_NextPart_OneNote_Inkloom',
      'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Transfer-Encoding: base64',
      'Content-Location: 2026Q4-容量测算模型.xlsx',
      '',
      SAMPLE_XLSX_BASE64,
      '------=_NextPart_OneNote_Inkloom',
      'Content-Type: application/pdf',
      'Content-Transfer-Encoding: base64',
      'Content-Location: 接口安全评审规范-v2.pdf',
      '',
      SAMPLE_PDF_BASE64,
      '------=_NextPart_OneNote_Inkloom--',
    ].join('\n'),
  };
}

/* ============================================================================
 * Path B: Windows Native OneNote COM API & Multi-Level Export Package Parser
 * GetHierarchy(hsPages) + SectionGroups + Subpages + OMML + Merged Tables + Gate
 * ========================================================================== */

const SAMPLE_ATTACHMENT_BASE64 = SAMPLE_XLSX_BASE64;

export function buildDefaultOneNoteComHierarchyXml() {
  return [
    '<?xml version="1.0"?>',
    '<one:Notebooks xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote">',
    '  <one:Notebook name="研发架构与工程笔记本" ID="{NB-ARCH-001}" path="C:\\Users\\Local\\Documents\\OneNote Notebooks\\研发架构与工程笔记本">',
    '    <one:Section name="系统架构与容量规划" ID="{SEC-SYS-101}" path="系统架构与容量规划.one">',
    '      <one:Page ID="{PAGE-ARCH-2026}" name="研发架构会议与多维图文纪要" dateTime="2026-10-28T09:30:00.000Z" pageLevel="1" />',
    '      <one:Page ID="{PAGE-CANVAS-FLOW}" name="核心数据库读写分离与缓存拓扑" dateTime="2026-10-27T15:20:00.000Z" pageLevel="1" />',
    '    </one:Section>',
    '    <one:Section name="AI智能体与协议规范" ID="{SEC-MCP-102}" path="AI智能体与协议规范.one">',
    '      <one:Page ID="{PAGE-MCP-SPEC}" name="MCP受控工具安全边界与联调清单" dateTime="2026-10-28T11:00:00.000Z" pageLevel="1" />',
    '    </one:Section>',
    '  </one:Notebook>',
    '  <one:Notebook name="个人读书与方法论札记" ID="{NB-READ-002}" path="C:\\Users\\Local\\Documents\\OneNote Notebooks\\个人读书与方法论札记">',
    '    <one:Section name="卡片盒与知识编译" ID="{SEC-ZETTEL-201}" path="卡片盒与知识编译.one">',
    '      <one:Page ID="{PAGE-ZETTEL-NOTE}" name="卢曼卡片盒与Karpathy知识编译笔记" dateTime="2026-10-26T20:15:00.000Z" pageLevel="1" />',
    '    </one:Section>',
    '  </one:Notebook>',
    '</one:Notebooks>',
  ].join('\n');
}

export function getDefaultOneNotePageXml(pageId = '{PAGE-ARCH-2026}') {
  const pages = {
    '{PAGE-ARCH-2026}': [
      '<?xml version="1.0"?>',
      '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{PAGE-ARCH-2026}" name="研发架构会议与多维图文纪要" dateTime="2026-10-28T09:30:00.000Z">',
      '  <one:Title><one:OE><one:T><![CDATA[研发架构会议与多维图文纪要]]></one:T></one:OE></one:Title>',
      '  <one:Outline>',
      '    <one:Position x="420.0" y="220.0" z="1"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>二、 架构演进对比表与跨页双链</h2>]]></one:T></one:OE>',
      '      <one:OE><one:T><![CDATA[关联历史笔记：<a href="onenote:https://d.docs.live.net/vault/架构组.one#双链笔记与卡片盒方法&amp;section-id={SEC-SYS-101}&amp;page-id={PAGE-CANVAS-FLOW}">双链笔记与卡片盒方法</a> 与 <a href="onenote:https://d.docs.live.net/vault/架构组.one#YAML属性与标签体系&amp;section-id={SEC-MCP-102}&amp;page-id={PAGE-MCP-SPEC}">YAML属性与标签体系</a>。]]></one:T></one:OE>',
      '      <one:OE>',
      '        <one:Table>',
      '          <one:Row><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[维度]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[OneNote 原始画布]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[Inkloom Path B 迁入形态]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>',
      '          <one:Row><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[自由坐标画布]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[one:Outline (x, y) 浮动框]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[按 (Y, X) 坐标线性化为标准章节]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>',
      '          <one:Row><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[内嵌图片与手写]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[one:Image Base64 二进制流]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[落盘至 assets/onenote/ 并插入图片语法]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>',
      '          <one:Row><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[随页插入附件]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[one:InsertedFile 嵌入对象]]></one:T></one:OE></one:OEChildren></one:Cell><one:Cell><one:OEChildren><one:OE><one:T><![CDATA[落盘至 attachments/onenote/ 并生成文件链接]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>',
      '        </one:Table>',
      '      </one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '  <one:Outline>',
      '    <one:Position x="36.0" y="42.0" z="0"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>一、 异构画布图文与架构拓扑图</h2>]]></one:T></one:OE>',
      '      <one:OE><one:T><![CDATA[本页通过 Windows 本机 <b>OneNote.Application COM 接口 (GetHierarchy + GetPageContent)</b> 直接读取，包含多个二维自由坐标文本框、内嵌白板图像、待办标签及 2 份插入的办公附件。]]></one:T></one:OE>',
      '      <one:OE><one:Tag index="0" completed="true"/><one:T><![CDATA[完成 OneNote COM 层级树 (笔记本/分区/页面) 自动扫描]]></one:T></one:OE>',
      '      <one:OE><one:Tag index="0" completed="false"/><one:T><![CDATA[核对随页 Excel 容量模型与 PDF 规范附件落盘路径]]></one:T></one:OE>',
      '      <one:OE>',
      '        <one:Image format="png" alt="系统分层架构白板手绘图">',
      `          <one:Data>${SAMPLE_PNG_BASE64}</one:Data>`,
      '        </one:Image>',
      '      </one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '  <one:Outline>',
      '    <one:Position x="36.0" y="460.0" z="2"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>三、 随页内嵌工程附件（COM 自动解包落盘）</h2>]]></one:T></one:OE>',
      '      <one:OE>',
      '        <one:InsertedFile pathCache="C:\\Temp\\2026Q4-容量测算模型.xlsx" pathSource="C:\\Docs\\2026Q4-容量测算模型.xlsx" preferredName="2026Q4-容量测算模型.xlsx">',
      `          <one:Data>${SAMPLE_ATTACHMENT_BASE64}</one:Data>`,
      '        </one:InsertedFile>',
      '      </one:OE>',
      '      <one:OE>',
      '        <one:InsertedFile pathCache="C:\\Temp\\接口安全评审规范-v2.pdf" pathSource="C:\\Docs\\接口安全评审规范-v2.pdf" preferredName="接口安全评审规范-v2.pdf">',
      `          <one:Data>${SAMPLE_PDF_BASE64}</one:Data>`,
      '        </one:InsertedFile>',
      '      </one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '</one:Page>',
    ].join('\n'),
    '{PAGE-CANVAS-FLOW}': [
      '<?xml version="1.0"?>',
      '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{PAGE-CANVAS-FLOW}" name="核心数据库读写分离与缓存拓扑" dateTime="2026-10-27T15:20:00.000Z">',
      '  <one:Title><one:OE><one:T><![CDATA[核心数据库读写分离与缓存拓扑]]></one:T></one:OE></one:Title>',
      '  <one:Outline>',
      '    <one:Position x="40.0" y="50.0" z="0"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>一、 读写分离与多级缓存要点</h2>]]></one:T></one:OE>',
      '      <one:OE><one:T><![CDATA[主库承接事务写入，只读副本承接报表查询；参见 <a href="onenote:#研发架构会议与多维图文纪要&amp;page-id={PAGE-ARCH-2026}">研发架构会议与多维图文纪要</a>。]]></one:T></one:OE>',
      '      <one:OE><one:Image format="png" alt="读写分离拓扑图"><one:Data>' + SAMPLE_PNG_BASE64 + '</one:Data></one:Image></one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '</one:Page>',
    ].join('\n'),
    '{PAGE-MCP-SPEC}': [
      '<?xml version="1.0"?>',
      '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{PAGE-MCP-SPEC}" name="MCP受控工具安全边界与联调清单" dateTime="2026-10-28T11:00:00.000Z">',
      '  <one:Title><one:OE><one:T><![CDATA[MCP受控工具安全边界与联调清单]]></one:T></one:OE></one:Title>',
      '  <one:Outline>',
      '    <one:Position x="40.0" y="50.0" z="0"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>一、 外部 AI 工具直连安全门禁</h2>]]></one:T></one:OE>',
      '      <one:OE><one:Tag index="0" completed="true"/><one:T><![CDATA[所有 @privacy: locked 私密笔记在 MCP Server 层硬性拦截]]></one:T></one:OE>',
      '      <one:OE><one:InsertedFile pathSource="C:\\Docs\\MCP接口联调报告.pdf" preferredName="MCP接口联调报告.pdf"><one:Data>' + SAMPLE_PDF_BASE64 + '</one:Data></one:InsertedFile></one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '</one:Page>',
    ].join('\n'),
    '{PAGE-ZETTEL-NOTE}': [
      '<?xml version="1.0"?>',
      '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{PAGE-ZETTEL-NOTE}" name="卢曼卡片盒与Karpathy知识编译笔记" dateTime="2026-10-26T20:15:00.000Z">',
      '  <one:Title><one:OE><one:T><![CDATA[卢曼卡片盒与Karpathy知识编译笔记]]></one:T></one:OE></one:Title>',
      '  <one:Outline>',
      '    <one:Position x="40.0" y="50.0" z="0"/>',
      '    <one:OEChildren>',
      '      <one:OE><one:T><![CDATA[<h2>一、 从零散手记到 Wiki 概念晶体</h2>]]></one:T></one:OE>',
      '      <one:OE><one:T><![CDATA[关联墨图核心卡片：<a href="onenote:#双链笔记与卡片盒方法">双链笔记与卡片盒方法</a>。]]></one:T></one:OE>',
      '    </one:OEChildren>',
      '  </one:Outline>',
      '</one:Page>',
    ].join('\n'),
  };
  return pages[pageId] || pages['{PAGE-ARCH-2026}'];
}

function stripDirectChildSectionGroups(containerXml = '') {
  return replaceBalancedTagBlocks(containerXml, 'SectionGroup', () => '');
}

/**
 * Parses OneNote hierarchy XML supporting multi-level nested <one:SectionGroup>,
 * recycle-bin filtering, subpages (pageLevel 1..3 with parentPageId/parentPageTitle),
 * and inline embedded <one:Page> bodies in exported XML bundles.
 */
export function parseOneNoteHierarchyXml(xmlString = '', {
  includeRecycleBin = false,
} = {}) {
  const xml = String(xmlString || '').trim();
  if (!xml) {
    return {
      notebooks: [],
      totalNotebooks: 0,
      totalSectionGroups: 0,
      totalSections: 0,
      totalPages: 0,
      skippedRecycleBinSections: 0,
      xmlIntegrity: { valid: true, issues: [] },
      diagnostics: [],
    };
  }

  const xmlIntegrity = verifyOneNoteXmlIntegrity(xml);
  const diagnostics = xmlIntegrity.issues.map(iss => ({
    code: iss.code,
    severity: iss.severity || 'error',
    target: iss.tag || 'HierarchyXML',
    message: iss.message,
  }));

  const notebooks = [];
  let totalSectionGroups = 0;
  let totalSections = 0;
  let totalPages = 0;
  let skippedRecycleBinSections = 0;

  const parsePagesInSection = (secBody, { nbId, nbName, secId, secName, sectionGroupPath }) => {
    const pageBlocks = findBalancedTagBlocks(secBody, 'Page');
    const pages = [];
    const levelStack = [];

    for (const pBlock of pageBlocks) {
      const pAttrs = pBlock.attrs || '';
      const isDeleted = getXmlAttr(pAttrs, 'isInRecycleBin') === 'true' || getXmlAttr(pAttrs, 'isDeletedPages') === 'true';
      if (isDeleted && !includeRecycleBin) continue;

      const pId = getXmlAttr(pAttrs, 'ID') || `page-${totalPages + 1}`;
      const titleFromChild = /<(?:[a-zA-Z0-9_-]+:)?Title\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?T\b[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/(?:[a-zA-Z0-9_-]+:)?T>/i.exec(pBlock.inner)?.[1] || '';
      const rawName = getXmlAttr(pAttrs, 'name') || titleFromChild.replace(/<[^>]+>/g, '').trim() || `未命名页面 ${totalPages + 1}`;
      const dateTime = getXmlAttr(pAttrs, 'dateTime') || getXmlAttr(pAttrs, 'lastModifiedTime') || '';
      const pageLevel = Math.max(1, Math.min(5, Number(getXmlAttr(pAttrs, 'pageLevel') || '1') || 1));

      while (levelStack.length && levelStack[levelStack.length - 1].level >= pageLevel) {
        levelStack.pop();
      }
      const parent = levelStack.length ? levelStack[levelStack.length - 1] : null;
      levelStack.push({ level: pageLevel, id: pId, name: stripNumericPrefix(rawName) });

      const hasInlineContent = !pBlock.selfClosing && /<(?:[a-zA-Z0-9_-]+:)?(?:Outline|Title|InkDrawing|InsertedFile|Image)\b/i.test(pBlock.inner);
      pages.push({
        id: pId,
        name: rawName,
        notebookId: nbId,
        notebookName: nbName,
        sectionId: secId,
        sectionName: secName,
        sectionGroupPath: [...sectionGroupPath],
        dateTime: /^\d{4}-\d{2}-\d{2}/.test(dateTime) ? dateTime.slice(0, 10) : localDate(),
        pageLevel,
        parentPageId: parent ? parent.id : '',
        parentPageTitle: parent ? parent.name : '',
        inlinePageXml: hasInlineContent ? pBlock.fullMatch : '',
      });
      totalPages++;
    }
    return pages;
  };

  const parseContainerSections = (containerXml, { nbId, nbName, groupPath = [] }) => {
    const flatSections = [];
    const groupNodes = [];

    const withoutChildGroups = stripDirectChildSectionGroups(containerXml);
    const directSecBlocks = findBalancedTagBlocks(withoutChildGroups, 'Section');
    for (const secBlock of directSecBlocks) {
      const secAttrs = secBlock.attrs || '';
      const isDeleted = getXmlAttr(secAttrs, 'isInRecycleBin') === 'true' || getXmlAttr(secAttrs, 'isDeletedPages') === 'true';
      if (isDeleted && !includeRecycleBin) {
        skippedRecycleBinSections++;
        continue;
      }
      const secId = getXmlAttr(secAttrs, 'ID') || `sec-${totalSections + 1}`;
      const secName = getXmlAttr(secAttrs, 'name') || `分区 ${totalSections + 1}`;
      const pages = parsePagesInSection(secBlock.inner, {
        nbId,
        nbName,
        secId,
        secName,
        sectionGroupPath: groupPath,
      });
      if (pages.length) {
        const displayPath = [...groupPath, secName].join(' / ');
        flatSections.push({
          id: secId,
          name: secName,
          displayPath,
          notebookId: nbId,
          notebookName: nbName,
          sectionGroupPath: [...groupPath],
          pages,
        });
        totalSections++;
      }
    }

    const sgBlocks = findBalancedTagBlocks(containerXml, 'SectionGroup');
    for (const sgBlock of sgBlocks) {
      const sgAttrs = sgBlock.attrs || '';
      const sgName = getXmlAttr(sgAttrs, 'name') || `分区组 ${totalSectionGroups + 1}`;
      const isRecycleBin =
        getXmlAttr(sgAttrs, 'isRecycleBin') === 'true' ||
        /^onenote_recyclebin$/i.test(sgName);
      if (isRecycleBin && !includeRecycleBin) {
        const binSecs = findBalancedTagBlocks(sgBlock.inner, 'Section');
        skippedRecycleBinSections += Math.max(1, binSecs.length);
        continue;
      }
      totalSectionGroups++;
      const nextGroupPath = [...groupPath, sgName];
      const sub = parseContainerSections(sgBlock.inner, {
        nbId,
        nbName,
        groupPath: nextGroupPath,
      });
      if (sub.flatSections.length) {
        flatSections.push(...sub.flatSections);
        groupNodes.push({
          id: getXmlAttr(sgAttrs, 'ID') || `sg-${totalSectionGroups}`,
          name: sgName,
          sectionGroupPath: nextGroupPath,
          sections: sub.flatSections.filter(s => s.sectionGroupPath.length === nextGroupPath.length),
          sectionGroups: sub.groupNodes,
        });
      }
    }

    return { flatSections, groupNodes };
  };

  let nbBlocks = findBalancedTagBlocks(xml, 'Notebook');
  if (!nbBlocks.length && /<(?:[a-zA-Z0-9_-]+:)?(?:SectionGroup|Section)\b/i.test(xml)) {
    nbBlocks = [{
      attrs: 'ID="{NB-EXPORTED-SECTION}" name="OneNote 导出分区包"',
      inner: xml,
    }];
  }

  for (const nbBlock of nbBlocks) {
    const nbAttrs = nbBlock.attrs || '';
    const nbId = getXmlAttr(nbAttrs, 'ID') || `nb-${notebooks.length + 1}`;
    const nbName = getXmlAttr(nbAttrs, 'name') || `OneNote 笔记本 ${notebooks.length + 1}`;
    const nbPath = getXmlAttr(nbAttrs, 'path') || '';
    const parsed = parseContainerSections(nbBlock.inner, { nbId, nbName, groupPath: [] });
    if (parsed.flatSections.length) {
      notebooks.push({
        id: nbId,
        name: nbName,
        path: nbPath,
        sections: parsed.flatSections,
        sectionGroups: parsed.groupNodes,
      });
    }
  }

  return {
    notebooks,
    totalNotebooks: notebooks.length,
    totalSectionGroups,
    totalSections,
    totalPages,
    skippedRecycleBinSections,
    xmlIntegrity,
    diagnostics,
  };
}

/**
 * Convert a OneNote COM / Export <one:Page> XML document into Inkloom Markdown:
 * - Verifies XML tag balance & structural integrity
 * - Linearizes 2D <one:Outline> canvas containers by (y, x) coordinates
 * - Converts OMML (<m:oMathPara> / <m:oMath>) & MathML (<math>) equations to LaTeX ($...$ / $$...$$)
 * - Flattens/aligns complex <one:Table> with colSpan / rowSpan / column alignment
 * - Walks recursive <one:OEChildren> / <one:OE> nested lists (ordered, unordered, To-Do tags)
 * - Extracts & SHA-256 deduplicates <one:Image>, <one:InkDrawing> vector SVG, and <one:InsertedFile> binary streams
 */
export function convertOneNotePageXmlToMarkdown(pageXml = '', {
  notebookName = '研发架构与工程笔记本',
  sectionName = '系统架构与容量规划',
  sectionGroupPath = [],
  parentPageTitle = '',
  pageLevel = 1,
  targetRootFolder = 'OneNote迁入',
  today = localDate(),
  enableMathLatex = true,
  expandMergedTables = true,
  deduplicateAssets = true,
  maxAssetBytes = ONENOTE_MAX_SINGLE_ASSET_BYTES,
  sidecarAssets = null,
  pageLookup = null,
} = {}) {
  const xml = String(pageXml || '');
  const groupSegments = Array.isArray(sectionGroupPath) ? sectionGroupPath.filter(Boolean) : [];
  const computedFolder = [
    String(targetRootFolder || 'OneNote迁入').replace(/^\/+|\/+$/g, ''),
    slugifyFileName(notebookName),
    ...groupSegments.map(seg => slugifyFileName(seg)),
    slugifyFileName(sectionName),
  ].filter(Boolean).join('/');

  if (!/<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(xml)) {
    return convertOneNoteToMarkdown(xml, {
      fileName: 'OneNote页面.mht',
      targetFolder: computedFolder,
      today,
      enableMathLatex,
      expandMergedTables,
      deduplicateAssets,
      maxAssetBytes,
      sidecarAssets,
      pageLookup,
    });
  }

  const xmlIntegrity = verifyOneNoteXmlIntegrity(xml);
  const diagnostics = xmlIntegrity.issues.map(iss => ({
    code: iss.code,
    severity: iss.severity || 'error',
    target: iss.tag || 'PageXML',
    message: iss.message,
  }));

  const pageTagMatch = /<(?:[a-zA-Z0-9_-]+:)?Page\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(xml);
  const pageAttrs = pageTagMatch ? pageTagMatch[1] : '';
  const attrTitle = getXmlAttr(pageAttrs, 'name');
  const effectivePageLevel = Math.max(1, Number(pageLevel || getXmlAttr(pageAttrs, 'pageLevel') || 1) || 1);
  const titleBlockMatch = /<(?:[a-zA-Z0-9_-]+:)?Title\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?T\b[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/(?:[a-zA-Z0-9_-]+:)?T>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?Title>/i.exec(xml);
  const rawTitle = decodeHtmlEntities((titleBlockMatch?.[1] ?? titleBlockMatch?.[2] ?? attrTitle ?? 'OneNote 迁入笔记').replace(/<[^>]+>/g, '')).trim() || 'OneNote 迁入笔记';
  const cleanTitle = stripNumericPrefix(rawTitle);
  const pageSlug = slugifyFileName(cleanTitle);

  for (const diag of diagnostics) diag.pageTitle = cleanTitle;

  const mathStore = [];
  const extractedImages = [];
  const extractedInkDrawings = [];
  const extractedAttachments = [];
  const convertedWikiLinks = [];
  const seenAssetPathByHash = new Map();
  let deduplicatedAssetCount = 0;
  let tableCount = 0;
  let mergedTableCellCount = 0;

  const outlines = [];
  const xmlWithoutTitle = replaceBalancedTagBlocks(xml, 'Title', () => '');
  const outlineBlocks = findBalancedTagBlocks(xmlWithoutTitle, 'Outline');
  for (const ob of outlineBlocks) {
    const posMatch = /<(?:[a-zA-Z0-9_-]+:)?Position\b([^>]*?)\/?>/i.exec(ob.inner);
    const x = posMatch ? parseFloat(getXmlAttr(posMatch[1], 'x') || '0') : 0;
    const y = posMatch ? parseFloat(getXmlAttr(posMatch[1], 'y') || '0') : 0;
    outlines.push({ x, y, inner: ob.inner });
  }
  const xmlWithoutOutlines = replaceBalancedTagBlocks(xmlWithoutTitle, 'Outline', () => '');
  for (const inkB of findBalancedTagBlocks(xmlWithoutOutlines, 'InkDrawing')) {
    const posMatch = /<(?:[a-zA-Z0-9_-]+:)?Position\b([^>]*?)\/?>/i.exec(inkB.inner || inkB.attrs);
    const x = posMatch ? parseFloat(getXmlAttr(posMatch[1], 'x') || '0') : 0;
    const y = posMatch ? parseFloat(getXmlAttr(posMatch[1], 'y') || '200') : 200;
    outlines.push({ x, y, inner: `<one:OE>${inkB.fullMatch}</one:OE>` });
  }

  const reordered = outlines.length > 1;
  outlines.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 24) return a.y - b.y;
    return a.x - b.x;
  });

  const convertInlineRichText = (htmlFrag = '') => {
    let text = replaceEquationsWithPlaceholders(String(htmlFrag || ''), mathStore, { enableMathLatex });
    text = text.replace(/<a\b[^>]*?href="(onenote:[^"]+)"[^>]*?>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const cleanHref = decodeHtmlEntities(href);
      const wiki = resolveOneNoteInternalWikiLink(cleanHref, label, pageLookup);
      convertedWikiLinks.push({ from: cleanHref.slice(0, 64), to: wiki });
      return wiki;
    });
    text = text.replace(/<a\b[^>]*?href="([^"]+)"[^>]*?>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const cleanHref = decodeHtmlEntities(href);
      const cleanLabel = decodeHtmlEntities(label.replace(/<[^>]+>/g, '')).trim() || cleanHref;
      return `[${cleanLabel}](${cleanHref})`;
    });
    text = text
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1')
      .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '#### $1')
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
      .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<span\b[^>]*style="[^"]*font-weight\s*:\s*bold[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, '**$1**')
      .replace(/<span\b[^>]*style="[^"]*font-style\s*:\s*italic[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, '*$1*')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    return restoreEquationPlaceholders(decodeHtmlEntities(text), mathStore).trim();
  };

  const extractTBlockTexts = xmlChunk => {
    const tBlocks = findBalancedTagBlocks(xmlChunk, 'T');
    if (!tBlocks.length) return [];
    return tBlocks.map(tb => {
      const cdataItems = [...tb.inner.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(m => m[1]);
      const rawHtml = cdataItems.length ? cdataItems.join('') : decodeHtmlEntities(tb.inner);
      return convertInlineRichText(rawHtml);
    }).filter(Boolean);
  };

  const convertOneImageBlock = imgBlock => {
    const imgAttrs = imgBlock.attrs || '';
    const imgInner = imgBlock.inner || '';
    const fmt = inferImageExt(getXmlAttr(imgAttrs, 'format') || 'png', 'png');
    const alt = getXmlAttr(imgAttrs, 'alt') || `${cleanTitle}-插图-${extractedImages.length + 1}`;
    const dataMatch = /<(?:[a-zA-Z0-9_-]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Data>/i.exec(imgInner);
    const rawB64 = (dataMatch?.[1] || '').replace(/\s+/g, '');
    const callbackId = /<(?:[a-zA-Z0-9_-]+:)?CallbackID\b([^>]*?)\/?>/i.exec(imgInner);
    const pathRef = getXmlAttr(imgAttrs, 'pathCache') || getXmlAttr(imgAttrs, 'pathSource') || '';
    const sidecar = !rawB64 && pathRef ? lookupSidecarEntry(sidecarAssets, pathRef) : null;

    let base64Data = '';
    let byteLength = 0;
    let sha256 = '';

    if (rawB64) {
      const dec = decodeStrictBase64ToBytes(rawB64);
      if (dec.ok) {
        base64Data = dec.cleanBase64;
        byteLength = dec.byteLength;
        sha256 = dec.sha256;
      } else {
        diagnostics.push({
          code: 'CORRUPT_BASE64',
          severity: 'error',
          pageTitle: cleanTitle,
          target: alt,
          message: `内嵌图片《${alt}》Base64 数据损坏：${dec.error}`,
        });
      }
    } else if (sidecar?.base64Data) {
      base64Data = sidecar.base64Data;
      byteLength = sidecar.byteLength || decodeStrictBase64ToBytes(base64Data).byteLength;
      sha256 = sidecar.sha256 || computeSha256HexSync(decodeStrictBase64ToBytes(base64Data).bytes);
    } else {
      diagnostics.push({
        code: callbackId ? 'UNHYDRATED_CALLBACK' : 'MISSING_IMAGE_BYTES',
        severity: 'error',
        pageTitle: cleanTitle,
        target: alt,
        message: callbackId
          ? `内嵌图片《${alt}》仅含延迟 CallbackID 而未导出二进制 <one:Data>`
          : `内嵌图片《${alt}》缺少 <one:Data> 原始字节数据`,
      });
    }

    if (byteLength > maxAssetBytes) {
      diagnostics.push({
        code: 'OVERSIZE_MEDIA',
        severity: 'error',
        pageTitle: cleanTitle,
        target: alt,
        message: `内嵌图片《${alt}》体积 (${(byteLength / (1024 * 1024)).toFixed(2)} MiB) 超过单文件上限 ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB`,
      });
    }

    const idx = extractedImages.length + 1;
    const dedupKey = sha256 ? `img:${sha256}:${fmt}` : '';
    let fileName = `${pageSlug}-img-${String(idx).padStart(2, '0')}.${fmt}`;
    let targetPath = `assets/onenote/${fileName}`;
    let deduplicated = false;

    if (deduplicateAssets && dedupKey && seenAssetPathByHash.has(dedupKey)) {
      targetPath = seenAssetPathByHash.get(dedupKey);
      fileName = targetPath.split('/').pop();
      deduplicated = true;
      deduplicatedAssetCount++;
    } else if (dedupKey) {
      seenAssetPathByHash.set(dedupKey, targetPath);
    }

    extractedImages.push({
      index: idx,
      alt,
      fileName,
      targetPath,
      base64Data,
      byteLength,
      sha256,
      deduplicated,
      dataUri: base64Data ? `data:image/${fmt === 'jpg' ? 'jpeg' : fmt};base64,${base64Data}` : '',
    });
    return `![${alt}](${targetPath})`;
  };

  const convertOneInkBlock = inkBlock => {
    const inkAttrs = inkBlock.attrs || '';
    const inkInner = inkBlock.inner || '';
    const recognized = decodeHtmlEntities(
      getXmlAttr(inkAttrs, 'recognizedText') ||
      /<(?:[a-zA-Z0-9_-]+:)?RecognizedText\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?RecognizedText>/i.exec(inkInner)?.[1]?.trim() ||
      'OneNote 手写墨迹批注',
    );
    let strokeColor = getXmlAttr(inkAttrs, 'color') || '#1e293b';
    let strokeWidth = Number(getXmlAttr(inkAttrs, 'width')) || 2.2;
    const strokePolylines = [];
    for (const stBlock of findBalancedTagBlocks(inkInner, 'Stroke')) {
      const ptsAttr = getXmlAttr(stBlock.attrs, 'points') || stBlock.inner.replace(/<[^>]+>/g, '').trim();
      if (ptsAttr) strokePolylines.push(ptsAttr.replace(/\s+/g, ' ').trim());
      const stColor = getXmlAttr(stBlock.attrs, 'color');
      const stWidth = Number(getXmlAttr(stBlock.attrs, 'width'));
      if (stColor) strokeColor = stColor;
      if (stWidth > 0) strokeWidth = stWidth;
    }
    const attrPoints = getXmlAttr(inkAttrs, 'points');
    if (attrPoints) strokePolylines.push(attrPoints.replace(/\s+/g, ' ').trim());

    const rawInkDataMatch = /<(?:[a-zA-Z0-9_-]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Data>/i.exec(inkInner);
    const rawInkB64 = (rawInkDataMatch?.[1] || '').replace(/\s+/g, '');

    if (!strokePolylines.length && !rawInkB64) {
      diagnostics.push({
        code: 'EMPTY_INK_STROKES',
        severity: 'error',
        pageTitle: cleanTitle,
        target: recognized,
        message: `手写墨迹《${recognized}》既无 <one:Stroke> 坐标也无 <one:Data> 原始笔迹流`,
      });
      const inkIdx = extractedInkDrawings.length + 1;
      const imgIdx = extractedImages.length + 1;
      const fileName = `${pageSlug}-ink-${String(inkIdx).padStart(2, '0')}.svg`;
      const targetPath = `assets/onenote/${fileName}`;
      extractedInkDrawings.push({
        index: inkIdx,
        recognizedText: recognized,
        strokeCount: 0,
        fileName,
        targetPath,
        svgXml: '',
        base64Data: '',
        byteLength: 0,
        sha256: '',
        dataUri: '',
      });
      extractedImages.push({
        index: imgIdx,
        alt: `手写墨迹：${recognized}`,
        fileName,
        targetPath,
        base64Data: '',
        byteLength: 0,
        sha256: '',
        dataUri: '',
        isInkDrawing: true,
      });
      return `![手写墨迹：${recognized}](${targetPath})\n> ✍️ 手写墨迹识别：${recognized}`;
    }

    if (!strokePolylines.length && rawInkB64) {
      const dec = decodeStrictBase64ToBytes(rawInkB64);
      if (!dec.ok) {
        diagnostics.push({
          code: 'CORRUPT_BASE64',
          severity: 'error',
          pageTitle: cleanTitle,
          target: recognized,
          message: `手写墨迹《${recognized}》ISF Base64 数据损坏：${dec.error}`,
        });
      } else {
        const pts = [];
        for (let i = 0; i < Math.min(8, dec.bytes.length); i++) {
          const px = 20 + i * 36;
          const py = 24 + (dec.bytes[i] % 48);
          pts.push(`${px},${py}`);
        }
        strokePolylines.push(pts.length >= 2 ? pts.join(' ') : '20,48 160,48');
      }
    }

    const svgXml = strokePolylines.length
      ? renderOneNoteInkDrawingToSvg({
          strokes: strokePolylines,
          recognizedText: recognized,
          color: strokeColor,
          strokeWidth,
        })
      : '';
    const svgBytes = svgXml ? new TextEncoder().encode(svgXml) : new Uint8Array(0);
    const svgBase64 = svgBytes.byteLength ? encodeBytesToBase64(svgBytes) : '';
    const sha256 = svgBytes.byteLength ? computeSha256HexSync(svgBytes) : '';

    const inkIdx = extractedInkDrawings.length + 1;
    const imgIdx = extractedImages.length + 1;
    const dedupKey = sha256 ? `ink:${sha256}:svg` : '';
    let fileName = `${pageSlug}-ink-${String(inkIdx).padStart(2, '0')}.svg`;
    let targetPath = `assets/onenote/${fileName}`;
    let deduplicated = false;

    if (deduplicateAssets && dedupKey && seenAssetPathByHash.has(dedupKey)) {
      targetPath = seenAssetPathByHash.get(dedupKey);
      fileName = targetPath.split('/').pop();
      deduplicated = true;
      deduplicatedAssetCount++;
    } else if (dedupKey) {
      seenAssetPathByHash.set(dedupKey, targetPath);
    }

    const inkRecord = {
      index: inkIdx,
      recognizedText: recognized,
      strokeCount: strokePolylines.length,
      fileName,
      targetPath,
      svgXml,
      base64Data: svgBase64,
      byteLength: svgBytes.byteLength,
      sha256,
      deduplicated,
      dataUri: svgBase64 ? `data:image/svg+xml;base64,${svgBase64}` : '',
    };
    extractedInkDrawings.push(inkRecord);
    extractedImages.push({
      index: imgIdx,
      alt: `手写墨迹：${recognized}`,
      fileName,
      targetPath,
      base64Data: svgBase64,
      byteLength: svgBytes.byteLength,
      sha256,
      deduplicated,
      dataUri: inkRecord.dataUri,
      isInkDrawing: true,
    });
    return `![手写墨迹：${recognized}](${targetPath})\n> ✍️ 手写墨迹识别：${recognized}`;
  };

  const convertOneInsertedFileBlock = fileBlock => {
    const fileAttrs = fileBlock.attrs || '';
    const fileInner = fileBlock.inner || '';
    const pathCache = getXmlAttr(fileAttrs, 'pathCache');
    const pathSource = getXmlAttr(fileAttrs, 'pathSource');
    const preferredName = (
      getXmlAttr(fileAttrs, 'preferredName') ||
      pathSource.split(/[\\/]/).pop() ||
      pathCache.split(/[\\/]/).pop() ||
      `OneNote附件-${extractedAttachments.length + 1}.bin`
    ).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');

    const dataMatch = /<(?:[a-zA-Z0-9_-]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Data>/i.exec(fileInner);
    const rawB64 = (dataMatch?.[1] || '').replace(/\s+/g, '');
    const callbackId = /<(?:[a-zA-Z0-9_-]+:)?CallbackID\b([^>]*?)\/?>/i.exec(fileInner);
    const sidecar = !rawB64
      ? (lookupSidecarEntry(sidecarAssets, pathCache) ||
         lookupSidecarEntry(sidecarAssets, pathSource) ||
         lookupSidecarEntry(sidecarAssets, preferredName))
      : null;

    let base64Data = '';
    let byteLength = 0;
    let sha256 = '';

    if (rawB64) {
      const dec = decodeStrictBase64ToBytes(rawB64);
      if (dec.ok) {
        base64Data = dec.cleanBase64;
        byteLength = dec.byteLength;
        sha256 = dec.sha256;
      } else {
        diagnostics.push({
          code: 'CORRUPT_BASE64',
          severity: 'error',
          pageTitle: cleanTitle,
          target: preferredName,
          message: `随页附件《${preferredName}》Base64 数据损坏：${dec.error}`,
        });
      }
    } else if (sidecar?.base64Data) {
      base64Data = sidecar.base64Data;
      byteLength = sidecar.byteLength || decodeStrictBase64ToBytes(base64Data).byteLength;
      sha256 = sidecar.sha256 || computeSha256HexSync(decodeStrictBase64ToBytes(base64Data).bytes);
    } else {
      diagnostics.push({
        code: callbackId ? 'UNHYDRATED_CALLBACK' : 'MISSING_ATTACHMENT_BYTES',
        severity: 'error',
        pageTitle: cleanTitle,
        target: preferredName,
        message: callbackId
          ? `随页附件《${preferredName}》仅含延迟 CallbackID，缺少实际二进制内容`
          : `随页附件《${preferredName}》缺少原始字节数据（已阻断写入空附件）`,
      });
    }

    if (byteLength > maxAssetBytes) {
      diagnostics.push({
        code: 'OVERSIZE_MEDIA',
        severity: 'error',
        pageTitle: cleanTitle,
        target: preferredName,
        message: `随页附件《${preferredName}》体积 (${(byteLength / (1024 * 1024)).toFixed(2)} MiB) 超过单文件上限 ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB`,
      });
    }

    const ext = preferredName.split('.').pop()?.toLowerCase() || 'bin';
    const contentType = inferMimeTypeFromFileName(preferredName, 'application/octet-stream');
    const dedupKey = sha256 ? `att:${sha256}:${ext}` : '';
    let targetPath = `attachments/onenote/${pageSlug}-${preferredName}`;
    let deduplicated = false;

    if (deduplicateAssets && dedupKey && seenAssetPathByHash.has(dedupKey)) {
      targetPath = seenAssetPathByHash.get(dedupKey);
      deduplicated = true;
      deduplicatedAssetCount++;
    } else {
      if (sha256 && extractedAttachments.some(a => a.targetPath === targetPath && a.sha256 && a.sha256 !== sha256)) {
        const stem = preferredName.replace(/\.[^.]+$/, '');
        targetPath = `attachments/onenote/${pageSlug}-${stem}-${sha256.slice(0, 8)}.${ext}`;
      }
      if (dedupKey) seenAssetPathByHash.set(dedupKey, targetPath);
    }

    extractedAttachments.push({
      fileName: preferredName,
      contentType,
      targetPath,
      base64Data,
      byteLength,
      sha256,
      deduplicated,
    });
    return `> [!NOTE] 📎 随页嵌入附件：${preferredName}\n> - 本地落盘路径：[📎 ${preferredName}](${targetPath})`;
  };

  const convertOneTableBlock = tableBlock => {
    const tableInner = tableBlock.inner || '';
    const columnAlignHints = [];
    const columnsBlock = extractFirstChildInner(tableInner, 'Columns');
    if (columnsBlock) {
      for (const colMatch of columnsBlock.matchAll(/<(?:[a-zA-Z0-9_-]+:)?Column\b([^>]*?)\/?>/gi)) {
        const idx = Number(getXmlAttr(colMatch[1], 'index'));
        const al = parseAlignFromAttrs(colMatch[1]);
        if (Number.isFinite(idx) && idx >= 0 && al) columnAlignHints[idx] = al;
      }
    }

    const rowBlocks = findBalancedTagBlocks(tableInner, 'Row');
    const rowsSpec = [];

    for (const rBlock of rowBlocks) {
      const cellBlocks = findBalancedTagBlocks(rBlock.inner, 'Cell');
      const rowCells = [];
      for (const cBlock of cellBlocks) {
        const cAttrs = cBlock.attrs || '';
        const colspan = Number(
          getXmlAttr(cAttrs, 'colSpan') ||
          getXmlAttr(cAttrs, 'colspan') ||
          getXmlAttr(cAttrs, 'gridSpan') ||
          1,
        ) || 1;
        const rowspan = Number(
          getXmlAttr(cAttrs, 'rowSpan') ||
          getXmlAttr(cAttrs, 'rowspan') ||
          1,
        ) || 1;
        let cellAlign = parseAlignFromAttrs(cAttrs);

        let cInner = cBlock.inner || '';
        cInner = replaceEquationsWithPlaceholders(cInner, mathStore, { enableMathLatex });
        const oeBlocksInCell = findBalancedTagBlocks(cInner, 'OE');
        const cellLines = [];
        if (oeBlocksInCell.length) {
          for (const cellOe of oeBlocksInCell) {
            if (!cellAlign) cellAlign = parseAlignFromAttrs(cellOe.attrs);
            const texts = extractTBlockTexts(cellOe.inner);
            if (texts.length) cellLines.push(texts.join(' '));
          }
        } else {
          const texts = extractTBlockTexts(cInner);
          if (texts.length) cellLines.push(texts.join(' '));
        }

        const cellText = restoreEquationPlaceholders(cellLines.join('<br>'), mathStore).trim();
        rowCells.push({ text: cellText, colspan, rowspan, align: cellAlign });
      }
      if (rowCells.length) rowsSpec.push(rowCells);
    }

    const built = convertComplexTableToMarkdown(rowsSpec, {
      expandMergedCells: expandMergedTables,
      columnAlignHints,
    });
    if (!built.markdown) return '';
    tableCount++;
    mergedTableCellCount += built.mergedCellCount;
    return built.markdown;
  };

  const renderOeSequence = (containerXml = '', depth = 0) => {
    const oeBlocks = findBalancedTagBlocks(containerXml, 'OE');
    if (!oeBlocks.length) {
      const directChunks = [];
      for (const tbl of findBalancedTagBlocks(containerXml, 'Table')) {
        const md = convertOneTableBlock(tbl);
        if (md) directChunks.push({ type: 'block', text: md });
      }
      for (const img of findBalancedTagBlocks(containerXml, 'Image')) {
        directChunks.push({ type: 'block', text: convertOneImageBlock(img) });
      }
      for (const ink of findBalancedTagBlocks(containerXml, 'InkDrawing')) {
        directChunks.push({ type: 'block', text: convertOneInkBlock(ink) });
      }
      for (const att of findBalancedTagBlocks(containerXml, 'InsertedFile')) {
        directChunks.push({ type: 'block', text: convertOneInsertedFileBlock(att) });
      }
      return directChunks;
    }

    const items = [];
    let orderedCounter = 1;

    for (const oe of oeBlocks) {
      const childOeChildrenBlocks = findBalancedTagBlocks(oe.inner, 'OEChildren');
      const ownXml = replaceBalancedTagBlocks(oe.inner, 'OEChildren', () => '');

      const tableBlocks = findBalancedTagBlocks(ownXml, 'Table');
      const imageBlocks = findBalancedTagBlocks(ownXml, 'Image');
      const inkBlocks = findBalancedTagBlocks(ownXml, 'InkDrawing');
      const fileBlocks = findBalancedTagBlocks(ownXml, 'InsertedFile');

      let restOwnXml = ownXml;
      restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'Table', () => '');
      restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'Image', () => '');
      restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'InkDrawing', () => '');
      restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'InsertedFile', () => '');

      const directMathPieces = [];
      if (enableMathLatex) {
        restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'oMathPara', b => {
          const ltx = convertOmmlToLatex(b.fullMatch, { display: true });
          if (ltx) {
            mathStore.push({ latex: ltx, isDisplay: true });
            directMathPieces.push(ltx);
          }
          return '';
        });
        restOwnXml = replaceBalancedTagBlocks(restOwnXml, 'oMath', b => {
          const ltx = convertOmmlToLatex(b.fullMatch, { display: false });
          if (ltx) {
            mathStore.push({ latex: ltx, isDisplay: false });
            directMathPieces.push(ltx);
          }
          return '';
        });
      }

      const tagMatch = /<(?:[a-zA-Z0-9_-]+:)?Tag\b([^>]*?)\/?>/i.exec(restOwnXml);
      const listInner = extractFirstChildInner(restOwnXml, 'List');
      const hasNumberList = Boolean(listInner && /<(?:[a-zA-Z0-9_-]+:)?Number\b/i.test(listInner));
      const hasBulletList = Boolean(listInner && /<(?:[a-zA-Z0-9_-]+:)?Bullet\b/i.test(listInner));

      const lineParts = [...extractTBlockTexts(restOwnXml), ...directMathPieces].filter(Boolean);
      const lineText = lineParts.join(' ').trim();

      if (!hasNumberList) orderedCounter = 1;

      if (lineText) {
        const indent = '  '.repeat(depth);
        if (tagMatch) {
          const completed = getXmlAttr(tagMatch[1], 'completed') === 'true';
          items.push({ type: 'list', text: `${indent}- [${completed ? 'x' : ' '}] ${lineText}` });
        } else if (hasNumberList) {
          const numAttr = /<(?:[a-zA-Z0-9_-]+:)?Number\b([^>]*?)\/?>/i.exec(listInner);
          const rawNumText = numAttr ? getXmlAttr(numAttr[1], 'text') : '';
          const parsedNum = /^(\d+)/.exec(rawNumText)?.[1];
          const numLabel = parsedNum ? Number(parsedNum) : orderedCounter;
          orderedCounter = numLabel + 1;
          items.push({ type: 'list', text: `${indent}${numLabel}. ${lineText}` });
        } else if (hasBulletList || (depth > 0 && !lineText.startsWith('#') && !lineText.startsWith('$$'))) {
          items.push({ type: 'list', text: `${indent}- ${lineText}` });
        } else {
          items.push({ type: 'block', text: lineText });
        }
      }

      for (const tbl of tableBlocks) {
        const md = convertOneTableBlock(tbl);
        if (md) items.push({ type: 'block', text: md });
      }
      for (const img of imageBlocks) {
        items.push({ type: 'block', text: convertOneImageBlock(img) });
      }
      for (const ink of inkBlocks) {
        items.push({ type: 'block', text: convertOneInkBlock(ink) });
      }
      for (const att of fileBlocks) {
        items.push({ type: 'block', text: convertOneInsertedFileBlock(att) });
      }

      for (const childOeChildren of childOeChildrenBlocks) {
        const nestedItems = renderOeSequence(childOeChildren.inner, depth + 1);
        items.push(...nestedItems);
      }
    }

    return items;
  };

  const renderedBlocks = [];
  for (const outline of (outlines.length ? outlines : [{ x: 0, y: 0, inner: xmlWithoutTitle }])) {
    const topOeChildren = findBalancedTagBlocks(outline.inner, 'OEChildren');
    const seqItems = topOeChildren.length
      ? topOeChildren.flatMap(oec => renderOeSequence(oec.inner, 0))
      : renderOeSequence(outline.inner, 0);

    let idx = 0;
    while (idx < seqItems.length) {
      if (seqItems[idx].type === 'list') {
        const listLines = [];
        while (idx < seqItems.length && seqItems[idx].type === 'list') {
          listLines.push(seqItems[idx].text);
          idx++;
        }
        renderedBlocks.push(listLines.join('\n'));
      } else {
        if (seqItems[idx].text?.trim()) renderedBlocks.push(seqItems[idx].text.trim());
        idx++;
      }
    }
  }

  const sectionTrail = [...groupSegments, sectionName].filter(Boolean).join(' / ');
  const provenanceParts = [`\`${notebookName} / ${sectionTrail}\``];
  if (effectivePageLevel > 1 && parentPageTitle) {
    provenanceParts.push(`上级页面：[[${parentPageTitle}]]（L${effectivePageLevel} 子页）`);
  }

  const attachmentSummarySection = extractedAttachments.length
    ? [
        '',
        '## 📎 随页迁入附件与外链清单',
        '',
        ...extractedAttachments.map(a => `- [📎 ${a.fileName}](${a.targetPath})（类型：\`${a.contentType}\`${a.sha256 ? ` · SHA-256：\`${a.sha256.slice(0, 12)}\`` : ''}）`),
      ].join('\n')
    : '';

  const yamlLines = [
    '---',
    `title: "${cleanTitle.replace(/"/g, '\\"')}"`,
    `notebook: "${notebookName.replace(/"/g, '\\"')}"`,
    ...(groupSegments.length ? [`section_group: "${groupSegments.join('/').replace(/"/g, '\\"')}"`] : []),
    `section: "${sectionName.replace(/"/g, '\\"')}"`,
    ...(effectivePageLevel > 1 ? [`page_level: ${effectivePageLevel}`] : []),
    ...(effectivePageLevel > 1 && parentPageTitle ? [`parent_page: "[[${parentPageTitle.replace(/"/g, '\\"')}]]"`] : []),
    'tags: [OneNote迁入, 异构图文, COM整本同步]',
    'category: onenote-import',
    'source_app: "Microsoft OneNote (COM Hierarchy)"',
    'status: 已迁入',
    `date: ${today}`,
    '---',
  ];

  const markdown = [
    yamlLines.join('\n'),
    '',
    `# ${cleanTitle}`,
    '',
    `> [!TIP] OneNote 层级来源：${provenanceParts.join(' · ')}`,
    '',
    renderedBlocks.join('\n\n'),
    attachmentSummarySection,
    '',
  ].filter(Boolean).join('\n');

  const result = {
    title: cleanTitle,
    notebookName,
    sectionGroupPath: groupSegments,
    sectionName,
    pageLevel: effectivePageLevel,
    parentPageTitle,
    folder: computedFolder,
    relativePath: `${computedFolder}/${cleanTitle}.md`,
    markdown,
    stats: {
      canvasBlocksLinearized: Math.max(1, outlines.length),
      reordered2DCanvas: reordered,
      imageCount: extractedImages.length,
      inkDrawingCount: extractedInkDrawings.length,
      attachmentCount: extractedAttachments.length,
      deduplicatedAssetCount,
      formulaCount: mathStore.length,
      tableCount,
      mergedTableCellCount,
      wikiLinkCount: convertedWikiLinks.length,
    },
    extractedImages,
    extractedInkDrawings,
    extractedAttachments,
    convertedWikiLinks,
    xmlIntegrity,
    diagnostics,
  };
  result.fidelityAudit = auditOneNoteMigrationFidelity(result, { maxAssetBytes });
  return result;
}

export function renderOneNoteInkDrawingToSvg({
  strokes = [],
  recognizedText = '手写墨迹',
  color = '#1e293b',
  strokeWidth = 2.2,
} = {}) {
  const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const polylines = (strokes.length ? strokes : ['18,62 56,34 98,66 146,30 198,58'])
    .map(pts => `<polyline fill="none" stroke="${esc(color)}" stroke-width="${Number(strokeWidth) || 2.2}" stroke-linecap="round" stroke-linejoin="round" points="${esc(pts)}"/>`)
    .join('');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="108" viewBox="0 0 320 108">',
    '  <rect width="320" height="108" rx="6" fill="#f8fafc" stroke="#cbd5e1"/>',
    `  <g>${polylines}</g>`,
    `  <text x="12" y="96" font-family="sans-serif" font-size="10.5" fill="#475569">✍️ ${esc(String(recognizedText).slice(0, 36))}</text>`,
    '</svg>',
  ].join('\n');
}

export function auditOneNoteMigrationFidelity(converted = {}, {
  maxAssetBytes = ONENOTE_MAX_SINGLE_ASSET_BYTES,
} = {}) {
  const images = Array.isArray(converted.extractedImages) ? converted.extractedImages : [];
  const inks = Array.isArray(converted.extractedInkDrawings) ? converted.extractedInkDrawings : [];
  const attachments = Array.isArray(converted.extractedAttachments) ? converted.extractedAttachments : [];
  const diagnostics = Array.isArray(converted.diagnostics) ? converted.diagnostics : [];

  const xmlIssues = diagnostics.filter(d =>
    d.code === 'UNCLOSED_XML_TAG' ||
    d.code === 'MISMATCHED_XML_TAG' ||
    d.code === 'TRUNCATED_XML_TAG' ||
    d.code === 'UNCLOSED_CDATA' ||
    d.code === 'UNCLOSED_XML_COMMENT' ||
    d.code === 'INVALID_XML_TAG' ||
    d.code === 'UNEXPECTED_CLOSING_TAG',
  );
  const corruptBase64Issues = diagnostics.filter(d =>
    d.code === 'CORRUPT_BASE64' || d.code === 'CORRUPT_MHT_IMAGE' || d.code === 'CORRUPT_MHT_ATTACHMENT',
  );
  const missingImages = images.filter(img => !img.base64Data && !img.dataUri);
  const missingAttachments = attachments.filter(att => !att.base64Data);
  const oversizeAssets = [...images, ...attachments].filter(asset => (asset.byteLength || 0) > maxAssetBytes);
  const brokenInks = inks.filter(ink => !ink.svgXml || !ink.base64Data);

  const missingAssetCount = missingImages.length + missingAttachments.length;
  const corruptXmlCount = xmlIssues.length;
  const oversizeAssetCount = oversizeAssets.length;
  const blockingDiagnostics = diagnostics.filter(d => (d.severity || 'error') === 'error');

  const checks = [
    {
      id: 'xml-well-formed',
      label: `XML 节点结构完整性 (${corruptXmlCount === 0 ? '无损坏' : `${corruptXmlCount} 处损坏`})`,
      passed: corruptXmlCount === 0 && corruptBase64Issues.length === 0,
    },
    {
      id: 'outline-order',
      label: '二维自由坐标画布 (Y,X) 线性化',
      passed: (converted.stats?.canvasBlocksLinearized || 0) >= 1,
    },
    {
      id: 'images-integrity',
      label: `内嵌图像真字节校验 (${images.length - missingImages.length}/${images.length})`,
      passed: missingImages.length === 0,
    },
    {
      id: 'ink-vectorized',
      label: `手写墨迹矢量化还原 (${inks.length - brokenInks.length}/${inks.length} 处 SVG)`,
      passed: brokenInks.length === 0,
    },
    {
      id: 'attachments-integrity',
      label: `随页附件原字节与 SHA-256 校验 (${attachments.length - missingAttachments.length}/${attachments.length})`,
      passed: missingAttachments.length === 0,
    },
    {
      id: 'media-size-limit',
      label: `单媒体体积门禁 (≤ ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB)`,
      passed: oversizeAssetCount === 0,
    },
  ];

  const passedCount = checks.filter(c => c.passed).length;
  const passed =
    missingAssetCount === 0 &&
    corruptXmlCount === 0 &&
    oversizeAssetCount === 0 &&
    brokenInks.length === 0 &&
    blockingDiagnostics.length === 0 &&
    passedCount === checks.length;

  let blockReason = '';
  if (!passed) {
    const reasons = [];
    if (corruptXmlCount > 0) reasons.push(`${corruptXmlCount} 处损坏 XML 节点`);
    if (corruptBase64Issues.length > 0) reasons.push(`${corruptBase64Issues.length} 项损坏编码流`);
    if (missingAssetCount > 0) reasons.push(`${missingAssetCount} 项附件或图像缺少原始字节数据`);
    if (brokenInks.length > 0) reasons.push(`${brokenInks.length} 处空笔迹节点`);
    if (oversizeAssetCount > 0) reasons.push(`${oversizeAssetCount} 项超限媒体 (> ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB)`);
    blockReason = reasons.join(' · ') || blockingDiagnostics[0]?.message || '字节完整性门禁未通过';
  }

  return {
    passed,
    blocked: !passed,
    score: Math.round((passedCount / checks.length) * 100),
    missingAssetCount,
    corruptXmlCount,
    oversizeAssetCount,
    blockingDiagnostics,
    checks,
    summaryText: passed
      ? `✓ 全保真校验通过（画布 ${converted.stats?.canvasBlocksLinearized || 1} 框 · 图片 ${images.length} · 墨迹 ${inks.length} · 附件 ${attachments.length}${converted.stats?.formulaCount ? ` · 公式 ${converted.stats.formulaCount}` : ''}）`
      : `⚠ 保真门禁阻断：${blockReason}`,
  };
}

export async function parseOneNoteExportPackage(packageInput, {
  packageName = 'OneNote导出包',
  maxPackageBytes = ONENOTE_MAX_PACKAGE_BYTES,
  maxAssetBytes = ONENOTE_MAX_SINGLE_ASSET_BYTES,
} = {}) {
  const virtualFiles = [];
  const packageDiagnostics = [];
  let totalBytes = 0;

  if (packageInput instanceof Uint8Array || packageInput instanceof ArrayBuffer) {
    const zipBytes = packageInput instanceof Uint8Array ? packageInput : new Uint8Array(packageInput);
    totalBytes = zipBytes.byteLength;
    if (totalBytes > maxPackageBytes) {
      throw new Error(`OneNote 导出包体积 (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB) 超过上限 ${(maxPackageBytes / (1024 * 1024)).toFixed(0)} MiB，已阻断读取。`);
    }
    const entries = await extractZipArchiveEntries(zipBytes);
    for (const [entryPath, entry] of entries.entries()) {
      const normPath = String(entryPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!normPath || normPath.endsWith('/')) continue;
      if (normPath.split('/').some(seg => seg === '..')) {
        throw new Error(`ZIP 导出包含越界路径段 (Zip-Slip 拦截)：${entryPath}`);
      }
      totalBytes += entry.bytes.byteLength;
      if (totalBytes > maxPackageBytes * 2) {
        throw new Error('OneNote 导出包解压后总字节超过安全上限，已阻断解压。');
      }
      virtualFiles.push({
        name: normPath.split('/').pop(),
        relativePath: normPath,
        bytes: entry.bytes,
      });
    }
  } else if (Array.isArray(packageInput)) {
    for (const item of packageInput) {
      if (!item) continue;
      const bytes = item.bytes instanceof Uint8Array
        ? item.bytes
        : (typeof item.text === 'string' ? new TextEncoder().encode(item.text) : new Uint8Array(0));
      totalBytes += bytes.byteLength;
      if (totalBytes > maxPackageBytes) {
        throw new Error(`选择的多文件总大小超过 ${(maxPackageBytes / (1024 * 1024)).toFixed(0)} MiB 上限。`);
      }
      const rel = String(item.relativePath || item.webkitRelativePath || item.name || 'page.xml')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (rel.split('/').some(seg => seg === '..')) {
        throw new Error(`导入文件包含非法越界路径：${rel}`);
      }
      virtualFiles.push({
        name: item.name || rel.split('/').pop(),
        relativePath: rel,
        bytes,
      });
    }
  } else {
    throw new Error('不支持的 OneNote 导出包输入类型');
  }

  const sidecarAssets = new Map();
  const docFiles = [];
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

  for (const vf of virtualFiles) {
    const ext = vf.name.split('.').pop()?.toLowerCase() || '';
    if (PAGE_EXTENSIONS.has(ext)) {
      docFiles.push({
        ...vf,
        ext,
        text: utf8Decoder.decode(vf.bytes),
      });
    } else {
      const byteLength = vf.bytes.byteLength;
      const sha256 = byteLength > 0 ? computeSha256HexSync(vf.bytes) : '';
      const base64Data = byteLength > 0 ? encodeBytesToBase64(vf.bytes) : '';
      const contentType = inferMimeTypeFromFileName(vf.name);
      const record = {
        fileName: vf.name,
        relativePath: vf.relativePath,
        bytes: vf.bytes,
        byteLength,
        sha256,
        base64Data,
        contentType,
        dataUri: IMAGE_EXTENSIONS.has(ext) && base64Data ? `data:${contentType};base64,${base64Data}` : '',
      };
      if (byteLength === 0) {
        packageDiagnostics.push({
          code: 'EMPTY_BINARY_ASSET',
          severity: 'error',
          target: vf.relativePath,
          message: `导出包内二进制附件《${vf.relativePath}》为 0 字节空文件`,
        });
      } else if (byteLength > maxAssetBytes) {
        packageDiagnostics.push({
          code: 'OVERSIZE_MEDIA',
          severity: 'error',
          target: vf.relativePath,
          message: `导出包内媒体《${vf.relativePath}》(${(byteLength / (1024 * 1024)).toFixed(2)} MiB) 超过单文件 ${(maxAssetBytes / (1024 * 1024)).toFixed(0)} MiB 上限`,
        });
      }
      sidecarAssets.set(vf.relativePath, record);
      sidecarAssets.set(vf.relativePath.toLowerCase(), record);
      if (!sidecarAssets.has(vf.name)) sidecarAssets.set(vf.name, record);
      if (!sidecarAssets.has(vf.name.toLowerCase())) sidecarAssets.set(vf.name.toLowerCase(), record);
    }
  }

  const pageSourceById = new Map();

  const manifestDoc = docFiles.find(d => d.ext === 'xml' && /<(?:[a-zA-Z0-9_-]+:)?Notebooks\b/i.test(d.text));
  if (manifestDoc) {
    const hierarchy = parseOneNoteHierarchyXml(manifestDoc.text);
    packageDiagnostics.push(...(hierarchy.diagnostics || []));
    const otherDocs = docFiles.filter(d => d !== manifestDoc);

    for (const nb of hierarchy.notebooks) {
      for (const sec of nb.sections) {
        for (const page of sec.pages) {
          if (page.inlinePageXml) {
            pageSourceById.set(page.id, { kind: 'xml', content: page.inlinePageXml, fileName: `${page.name}.xml` });
            continue;
          }
          const cleanId = page.id.replace(/^\{|\}$/g, '').toLowerCase();
          const matchedDoc = otherDocs.find(d => {
            const stem = d.name.replace(/\.[^.]+$/, '');
            return (
              stem === page.name ||
              slugifyFileName(stem) === slugifyFileName(page.name) ||
              (cleanId && d.name.toLowerCase().includes(cleanId)) ||
              (d.ext === 'xml' && getXmlAttr(/<(?:[a-zA-Z0-9_-]+:)?Page\b([^>]*?)>/i.exec(d.text)?.[1] || '', 'ID') === page.id)
            );
          });
          if (matchedDoc) {
            pageSourceById.set(page.id, {
              kind: matchedDoc.ext === 'xml' ? 'xml' : 'archive',
              content: matchedDoc.text,
              fileName: matchedDoc.name,
            });
          } else {
            packageDiagnostics.push({
              code: 'MISSING_PAGE_SOURCE',
              severity: 'error',
              pageTitle: page.name,
              target: page.id,
              message: `层级清单声明的页面《${page.name}》在导出包中缺少对应的页面正文文件`,
            });
          }
        }
      }
    }

    return {
      hierarchy,
      pageSourceById,
      sidecarAssets,
      diagnostics: packageDiagnostics,
    };
  }

  const defaultNbName = String(packageName || 'OneNote导出包').replace(/\.(zip|xml|mht|mhtml|html|htm)$/i, '') || 'OneNote导出包';
  const notebooksMap = new Map();
  let totalSectionGroups = 0;
  let totalSections = 0;
  let totalPages = 0;

  const ensureSectionBucket = (nbName, groupPath, secName) => {
    if (!notebooksMap.has(nbName)) {
      notebooksMap.set(nbName, {
        id: `nb-${notebooksMap.size + 1}`,
        name: nbName,
        path: nbName,
        sections: [],
        sectionGroups: [],
        _secMap: new Map(),
      });
    }
    const nb = notebooksMap.get(nbName);
    const key = [...groupPath, secName].join('::');
    if (!nb._secMap.has(key)) {
      totalSections++;
      if (groupPath.length) totalSectionGroups += groupPath.length;
      const secObj = {
        id: `sec-${totalSections}`,
        name: secName,
        displayPath: [...groupPath, secName].join(' / '),
        notebookId: nb.id,
        notebookName: nbName,
        sectionGroupPath: [...groupPath],
        pages: [],
      };
      nb._secMap.set(key, secObj);
      nb.sections.push(secObj);
    }
    return nb._secMap.get(key);
  };

  for (const doc of docFiles) {
    if (doc.ext === 'xml' && /<(?:[a-zA-Z0-9_-]+:)?(?:Section|SectionGroup)\b/i.test(doc.text) && !/<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(doc.text.slice(0, 120))) {
      const subH = parseOneNoteHierarchyXml(doc.text);
      packageDiagnostics.push(...(subH.diagnostics || []));
      for (const subNb of subH.notebooks) {
        const nbLabel = subNb.name === 'OneNote 导出分区包' ? defaultNbName : subNb.name;
        for (const sec of subNb.sections) {
          const bucket = ensureSectionBucket(nbLabel, sec.sectionGroupPath || [], sec.name);
          for (const p of sec.pages) {
            totalPages++;
            const pageEntry = {
              ...p,
              notebookId: bucket.notebookId,
              notebookName: nbLabel,
              sectionId: bucket.id,
            };
            bucket.pages.push(pageEntry);
            if (p.inlinePageXml) {
              pageSourceById.set(p.id, { kind: 'xml', content: p.inlinePageXml, fileName: `${p.name}.xml` });
            }
          }
        }
      }
      continue;
    }

    const segments = doc.relativePath.split('/').filter(Boolean);
    const fileBase = segments.pop() || doc.name;
    let nbName = defaultNbName;
    let secName = '默认分区';
    let groupPath = [];

    if (segments.length === 1) {
      secName = segments[0];
    } else if (segments.length >= 2) {
      nbName = segments[0];
      secName = segments[segments.length - 1];
      groupPath = segments.slice(1, -1);
    }

    const bucket = ensureSectionBucket(nbName, groupPath, secName);
    totalPages++;
    let pageId = `{PKG-PAGE-${totalPages}}`;
    let pageTitle = fileBase.replace(/\.[^.]+$/, '');
    let pageLevel = 1;
    let dateTime = localDate();

    if (doc.ext === 'xml' && /<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(doc.text)) {
      const xmlCheck = verifyOneNoteXmlIntegrity(doc.text);
      if (!xmlCheck.valid) {
        for (const iss of xmlCheck.issues) {
          packageDiagnostics.push({
            code: iss.code,
            severity: iss.severity || 'error',
            pageTitle,
            target: doc.relativePath,
            message: iss.message,
          });
        }
      }
      const pTag = /<(?:[a-zA-Z0-9_-]+:)?Page\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(doc.text);
      if (pTag) {
        pageId = getXmlAttr(pTag[1], 'ID') || pageId;
        pageTitle = getXmlAttr(pTag[1], 'name') || pageTitle;
        pageLevel = Math.max(1, Number(getXmlAttr(pTag[1], 'pageLevel') || 1) || 1);
        const dt = getXmlAttr(pTag[1], 'dateTime');
        if (/^\d{4}-\d{2}-\d{2}/.test(dt)) dateTime = dt.slice(0, 10);
      }
    }

    const pageEntry = {
      id: pageId,
      name: pageTitle,
      notebookId: bucket.notebookId,
      notebookName: nbName,
      sectionId: bucket.id,
      sectionName: secName,
      sectionGroupPath: [...groupPath],
      dateTime,
      pageLevel,
      parentPageId: '',
      parentPageTitle: '',
      inlinePageXml: doc.ext === 'xml' ? doc.text : '',
    };
    bucket.pages.push(pageEntry);
    pageSourceById.set(pageId, {
      kind: doc.ext === 'xml' ? 'xml' : 'archive',
      content: doc.text,
      fileName: doc.name,
    });
  }

  const notebooks = [...notebooksMap.values()].map(({ _secMap, ...rest }) => rest);
  return {
    hierarchy: {
      notebooks,
      totalNotebooks: notebooks.length,
      totalSectionGroups,
      totalSections,
      totalPages,
      skippedRecycleBinSections: 0,
      xmlIntegrity: { valid: packageDiagnostics.every(d => d.severity !== 'error'), issues: [] },
      diagnostics: packageDiagnostics,
    },
    pageSourceById,
    sidecarAssets,
    diagnostics: packageDiagnostics,
  };
}

function rewriteMarkdownAssetPath(markdown = '', oldPath = '', newPath = '') {
  if (!oldPath || !newPath || oldPath === newPath) return markdown;
  const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(markdown || '').replace(new RegExp(`\\(${escaped}\\)`, 'g'), `(${newPath})`);
}

export function compileOneNoteBatchMigration(pages = [], {
  getPageSource,
  targetRootFolder = 'OneNote迁入',
  enableMathLatex = true,
  expandMergedTables = true,
  deduplicateAssets = true,
  maxAssetBytes = ONENOTE_MAX_SINGLE_ASSET_BYTES,
  sidecarAssets = null,
  packageDiagnostics = [],
} = {}) {
  const pageItems = Array.isArray(pages) ? pages : [];
  const rootClean = String(targetRootFolder || 'OneNote迁入').replace(/^\/+|\/+$/g, '');

  const titleCounts = new Map();
  for (const p of pageItems) {
    const clean = stripNumericPrefix(String(p.name || '')).toLowerCase();
    titleCounts.set(clean, (titleCounts.get(clean) || 0) + 1);
  }

  const pageLookup = new Map();
  for (const p of pageItems) {
    const clean = stripNumericPrefix(String(p.name || 'OneNote 迁入笔记'));
    const groupSegs = Array.isArray(p.sectionGroupPath) ? p.sectionGroupPath.filter(Boolean) : [];
    const folder = [
      rootClean,
      slugifyFileName(p.notebookName || '笔记本'),
      ...groupSegs.map(slugifyFileName),
      slugifyFileName(p.sectionName || '默认分区'),
    ].filter(Boolean).join('/');
    const isDuplicateTitle = (titleCounts.get(clean.toLowerCase()) || 0) > 1;
    const wikiTarget = isDuplicateTitle ? `${folder}/${clean}` : clean;
    const info = { id: p.id, title: clean, folder, wikiTarget };
    if (p.id) {
      pageLookup.set(p.id, info);
      pageLookup.set(p.id.replace(/^\{|\}$/g, '').toUpperCase(), info);
      pageLookup.set(`{${p.id.replace(/^\{|\}$/g, '').toUpperCase()}}`, info);
    }
    if (!isDuplicateTitle) {
      pageLookup.set(`title:${clean.toLowerCase()}`, info);
    }
  }

  const conversions = [];
  const seenDiagKeys = new Set();
  const batchDiagnostics = [];
  const pushDiag = d => {
    const key = `${d.code}:${d.pageTitle || ''}:${d.target || ''}:${d.message}`;
    if (!seenDiagKeys.has(key)) {
      seenDiagKeys.add(key);
      batchDiagnostics.push(d);
    }
  };
  for (const d of Array.isArray(packageDiagnostics) ? packageDiagnostics : []) pushDiag(d);

  for (const pageItem of pageItems) {
    const srcSpec = typeof getPageSource === 'function' ? getPageSource(pageItem) : pageItem.sourceSpec;
    if (!srcSpec || !srcSpec.content) {
      pushDiag({
        code: 'MISSING_PAGE_SOURCE',
        severity: 'error',
        pageTitle: pageItem.name,
        target: pageItem.id,
        message: `页面《${pageItem.name}》未读取到源内容，禁止以空白或示例内容替代`,
      });
      continue;
    }

    const groupSegs = Array.isArray(pageItem.sectionGroupPath) ? pageItem.sectionGroupPath.filter(Boolean) : [];
    let converted;
    if (srcSpec.kind === 'archive' && !/<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(srcSpec.content)) {
      const folder = [
        rootClean,
        slugifyFileName(pageItem.notebookName || '导出文件'),
        ...groupSegs.map(slugifyFileName),
        slugifyFileName(pageItem.sectionName || srcSpec.fileName || '默认分区'),
      ].filter(Boolean).join('/');
      converted = convertOneNoteToMarkdown(srcSpec.content, {
        fileName: srcSpec.fileName || `${pageItem.name}.mht`,
        targetFolder: folder,
        today: pageItem.dateTime || localDate(),
        enableMathLatex,
        expandMergedTables,
        deduplicateAssets,
        maxAssetBytes,
        sidecarAssets,
        pageLookup,
      });
    } else {
      converted = convertOneNotePageXmlToMarkdown(srcSpec.content, {
        notebookName: pageItem.notebookName || '外部导入笔记本',
        sectionName: pageItem.sectionName || '默认分区',
        sectionGroupPath: groupSegs,
        parentPageTitle: pageItem.parentPageTitle || '',
        pageLevel: pageItem.pageLevel || 1,
        targetRootFolder: rootClean,
        today: pageItem.dateTime || localDate(),
        enableMathLatex,
        expandMergedTables,
        deduplicateAssets,
        maxAssetBytes,
        sidecarAssets,
        pageLookup,
      });
    }
    conversions.push(converted);
    for (const d of converted.diagnostics || []) pushDiag(d);
  }

  const canonicalByHashKey = new Map();
  const occupiedPaths = new Map();
  const uniqueBinaryAssets = [];
  let totalDeduplicatedCount = 0;

  for (const conv of conversions) {
    const processAssetList = (list, kindPrefix) => {
      for (const asset of list || []) {
        const b64 = asset.base64Data || (asset.dataUri?.includes(';base64,') ? asset.dataUri.split(';base64,')[1] : '');
        if (!b64) continue;
        if (!asset.sha256 || !asset.byteLength) {
          const dec = decodeStrictBase64ToBytes(b64);
          if (dec.ok) {
            asset.base64Data = dec.cleanBase64;
            asset.byteLength = dec.byteLength;
            asset.sha256 = dec.sha256;
          }
        }
        if (!asset.sha256) continue;
        const ext = (asset.targetPath.split('.').pop() || 'bin').toLowerCase();
        const hashKey = `${kindPrefix}:${asset.sha256}:${ext}`;

        if (deduplicateAssets && canonicalByHashKey.has(hashKey)) {
          const canonicalPath = canonicalByHashKey.get(hashKey);
          if (asset.targetPath !== canonicalPath) {
            conv.markdown = rewriteMarkdownAssetPath(conv.markdown, asset.targetPath, canonicalPath);
            asset.targetPath = canonicalPath;
          }
          asset.deduplicated = true;
          totalDeduplicatedCount++;
          continue;
        }

        let finalPath = asset.targetPath;
        if (occupiedPaths.has(finalPath) && occupiedPaths.get(finalPath) !== asset.sha256) {
          const dotIdx = finalPath.lastIndexOf('.');
          finalPath = dotIdx > 0
            ? `${finalPath.slice(0, dotIdx)}-${asset.sha256.slice(0, 8)}${finalPath.slice(dotIdx)}`
            : `${finalPath}-${asset.sha256.slice(0, 8)}`;
          conv.markdown = rewriteMarkdownAssetPath(conv.markdown, asset.targetPath, finalPath);
          asset.targetPath = finalPath;
        }

        canonicalByHashKey.set(hashKey, finalPath);
        occupiedPaths.set(finalPath, asset.sha256);
        uniqueBinaryAssets.push({
          kind: kindPrefix === 'img' ? 'image' : 'attachment',
          fileName: asset.fileName || finalPath.split('/').pop(),
          relativePath: finalPath,
          base64Data: asset.base64Data || b64,
          byteLength: asset.byteLength,
          sha256: asset.sha256,
          contentType: asset.contentType || inferMimeTypeFromFileName(finalPath),
        });
      }
    };

    processAssetList(conv.extractedImages, 'img');
    processAssetList(conv.extractedAttachments, 'att');
  }

  const blockingDiagnostics = batchDiagnostics.filter(d => (d.severity || 'error') === 'error');
  const allPagesPassed = conversions.length === pageItems.length && conversions.every(c => c.fidelityAudit?.passed);
  const passed = pageItems.length > 0 && blockingDiagnostics.length === 0 && allPagesPassed;

  return {
    passed,
    blocked: !passed,
    conversions,
    uniqueBinaryAssets,
    diagnostics: batchDiagnostics,
    blockingDiagnostics,
    stats: {
      selectedPageCount: pageItems.length,
      convertedPageCount: conversions.length,
      uniqueImageWrites: uniqueBinaryAssets.filter(a => a.kind === 'image').length,
      uniqueAttachmentWrites: uniqueBinaryAssets.filter(a => a.kind === 'attachment').length,
      deduplicatedAssetCount: totalDeduplicatedCount,
      totalFormulaCount: conversions.reduce((s, c) => s + (c.stats?.formulaCount || 0), 0),
      totalMergedTableCells: conversions.reduce((s, c) => s + (c.stats?.mergedTableCellCount || 0), 0),
      totalWikiLinks: conversions.reduce((s, c) => s + (c.stats?.wikiLinkCount || 0), 0),
    },
  };
}


