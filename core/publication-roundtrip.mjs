import {
  parseFrontMatter,
  parseWikiLinkBody,
  purifyWikiLinksForExport,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { expandNoteEmbeds, rebaseEmbeddedImages } from './note-embeds.mjs';
import { executeDataviewQuery } from './vault-doctor.mjs';

export const CALLOUT_TYPE_LABELS = {
  NOTE: { icon: '📌', label: '提示' },
  INFO: { icon: 'ℹ️', label: '信息' },
  ABSTRACT: { icon: '📑', label: '摘要' },
  SUMMARY: { icon: '📑', label: '小结' },
  TLDR: { icon: '📑', label: '精要' },
  TODO: { icon: '☑️', label: '待办' },
  TIP: { icon: '💡', label: '技巧' },
  HINT: { icon: '💡', label: '启发' },
  IMPORTANT: { icon: '❗', label: '重要' },
  SUCCESS: { icon: '✅', label: '完成' },
  CHECK: { icon: '✅', label: '核验' },
  DONE: { icon: '✅', label: '已办' },
  QUESTION: { icon: '❓', label: '疑问' },
  HELP: { icon: '❓', label: '帮助' },
  FAQ: { icon: '❓', label: '问答' },
  WARNING: { icon: '⚠️', label: '警告' },
  CAUTION: { icon: '⚠️', label: '注意' },
  ATTENTION: { icon: '⚠️', label: '关注' },
  FAILURE: { icon: '⛔', label: '失败' },
  FAIL: { icon: '⛔', label: '未过' },
  MISSING: { icon: '⛔', label: '缺失' },
  DANGER: { icon: '🚨', label: '危险' },
  ERROR: { icon: '🚨', label: '错误' },
  BUG: { icon: '🐞', label: '缺陷' },
  EXAMPLE: { icon: '🧪', label: '示例' },
  QUOTE: { icon: '💬', label: '引述' },
  CITE: { icon: '💬', label: '文献' },
};

const IMAGE_EMBED_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg)$/i;

function transformOutsideInlineCode(lineText, fn) {
  let cursor = 0;
  let out = '';
  const codeRegex = /`+[^`]*`+/g;
  for (const match of lineText.matchAll(codeRegex)) {
    out += fn(lineText.slice(cursor, match.index));
    out += match[0];
    cursor = match.index + match[0].length;
  }
  out += fn(lineText.slice(cursor));
  return out;
}

/**
 * Strips Obsidian %%...%% comments (both inline and multi-line) while preserving
 * fenced code blocks and inline code spans untouched.
 */
export function stripObsidianCommentsOutsideCode(markdown = '') {
  const raw = String(markdown ?? '');
  if (!raw.includes('%%')) return { text: raw, strippedCount: 0 };

  const lines = raw.split('\n');
  const outLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inBlockComment = false;
  let strippedCount = 0;

  for (const rawLine of lines) {
    const hasCR = rawLine.endsWith('\r');
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;

    if (!inBlockComment) {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = fenceMatch[1].length;
        } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && line.slice(fenceMatch[0].length).trim() === '') {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
        outLines.push(rawLine);
        continue;
      }
    }

    if (inFence) {
      outLines.push(rawLine);
      continue;
    }

    let remaining = line;
    let built = '';
    let droppedWholeCommentLine = false;

    while (remaining.length > 0) {
      if (inBlockComment) {
        const closeIdx = remaining.indexOf('%%');
        if (closeIdx < 0) {
          remaining = '';
          droppedWholeCommentLine = built.trim() === '';
          break;
        }
        inBlockComment = false;
        remaining = remaining.slice(closeIdx + 2);
        if (!remaining && built.trim() === '') droppedWholeCommentLine = true;
        continue;
      }

      // Mask inline code spans so %% inside `code` is never treated as a comment
      let codeMatch = null;
      let commentIdx = -1;
      const masked = remaining.replace(/`+[^`]*`+/g, m => '\0'.repeat(m.length));
      commentIdx = masked.indexOf('%%');
      if (commentIdx < 0) {
        built += remaining;
        break;
      }

      built += remaining.slice(0, commentIdx);
      const afterOpen = remaining.slice(commentIdx + 2);
      const afterMasked = masked.slice(commentIdx + 2);
      const closeIdx = afterMasked.indexOf('%%');
      strippedCount++;
      if (closeIdx >= 0) {
        remaining = afterOpen.slice(closeIdx + 2);
        if (!remaining && built.trim() === '' && line.trim().startsWith('%%')) {
          droppedWholeCommentLine = true;
        }
      } else {
        inBlockComment = true;
        remaining = '';
        if (built.trim() === '') droppedWholeCommentLine = true;
      }
      void codeMatch;
    }

    if (droppedWholeCommentLine && built.trim() === '') {
      continue;
    }
    outLines.push(hasCR ? built + '\r' : built);
  }

  return { text: outLines.join('\n'), strippedCount };
}

/**
 * Converts Obsidian image embeds ![[assets/foo.png|Caption]] into standard Markdown ![Caption](assets/foo.png)
 * before note embed expansion runs.
 */
export function convertWikiImageEmbedsToStandardMarkdown(markdown = '') {
  const lines = String(markdown ?? '').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  return lines.map(rawLine => {
    const hasCR = rawLine.endsWith('\r');
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = fenceMatch[1].length;
      } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && line.slice(fenceMatch[0].length).trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      return rawLine;
    }
    if (inFence) return rawLine;

    const converted = transformOutsideInlineCode(line, seg =>
      seg.replace(/!\[\[([^\][\n]+?)\]\]/g, (whole, inner) => {
        const parsed = parseWikiLinkBody(inner);
        if (!parsed.target || !IMAGE_EMBED_EXT_RE.test(parsed.target)) return whole;
        const alt = parsed.alias && !/^\d+(?:x\d+)?$/i.test(parsed.alias)
          ? parsed.alias
          : (parsed.target.split('/').pop() || '图片');
        return `![${alt}](${parsed.target})`;
      }),
    );
    return hasCR ? converted + '\r' : converted;
  }).join('\n');
}

/**
 * Strips trailing Obsidian ^block-id anchors on prose/heading lines outside fenced code blocks.
 */
export function stripTrailingBlockAnchorsOutsideCode(markdown = '') {
  const lines = String(markdown ?? '').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  const kept = [];

  for (const rawLine of lines) {
    const hasCR = rawLine.endsWith('\r');
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = fenceMatch[1].length;
      } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && line.slice(fenceMatch[0].length).trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      kept.push(rawLine);
      continue;
    }
    if (inFence) {
      kept.push(rawLine);
      continue;
    }
    if (/^\s*\^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\s*$/.test(line)) {
      continue;
    }
    const stripped = line.replace(/[ \t]+\^[A-Za-z0-9][A-Za-z0-9_-]{0,47}[ \t]*$/, '');
    kept.push(hasCR ? stripped + '\r' : stripped);
  }
  return kept.join('\n');
}

/**
 * Evaluates fenced ```dataview DQL blocks against vaultNotes into static Markdown snapshots.
 */
export function snapshotDataviewBlocksInMarkdown(markdown = '', vaultNotes = [], { purifyLinks = false } = {}) {
  const lines = String(markdown ?? '').split('\n');
  const out = [];
  let i = 0;
  let totalBlocks = 0;
  let evaluatedBlocks = 0;
  let errorBlocks = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const openMatch = /^(\s*)(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)\s*$/.exec(cleanLine);
    if (!openMatch) {
      out.push(rawLine);
      i++;
      continue;
    }

    const indent = openMatch[1] || '';
    const fenceSeq = openMatch[2];
    const fenceChar = fenceSeq[0];
    const fenceLen = fenceSeq.length;
    const lang = (openMatch[3] || '').toLowerCase();

    let closeIdx = i + 1;
    while (closeIdx < lines.length) {
      const cand = lines[closeIdx].endsWith('\r') ? lines[closeIdx].slice(0, -1) : lines[closeIdx];
      const closeMatch = new RegExp(`^\\s*\\${fenceChar}{${fenceLen},}\\s*$`).exec(cand);
      if (closeMatch) break;
      closeIdx++;
    }

    if (lang !== 'dataview' || closeIdx >= lines.length) {
      const end = Math.min(closeIdx, lines.length - 1);
      for (let k = i; k <= end; k++) out.push(lines[k]);
      i = end + 1;
      continue;
    }

    totalBlocks++;
    const dqlText = lines
      .slice(i + 1, closeIdx)
      .map(l => (l.endsWith('\r') ? l.slice(0, -1) : l))
      .join('\n')
      .trim();

    try {
      const result = executeDataviewQuery(vaultNotes, dqlText);
      let snapshotMd = String(result.markdown || '').trim();
      if (purifyLinks) {
        snapshotMd = purifyWikiLinksForExport(snapshotMd);
      }
      if (indent) {
        snapshotMd = snapshotMd.split('\n').map(l => indent + l).join('\n');
      }
      out.push(snapshotMd);
      evaluatedBlocks++;
    } catch (err) {
      errorBlocks++;
      out.push(`${indent}> **⚠️ Dataview 静态快照提示**：${String(err?.message || err).replace(/\r?\n/g, ' ')}`);
    }
    i = closeIdx + 1;
  }

  return {
    text: out.join('\n'),
    totalBlocks,
    evaluatedBlocks,
    errorBlocks,
  };
}

/**
 * Converts Obsidian/GFM Callout blockquotes (including arbitrary nested > > [!WARNING]- headers)
 * into clean semantic CommonMark blockquotes with bold icon titles for HTML / DOCX / PDF export.
 */
export function normalizeNestedCalloutsForCommonMark(markdown = '') {
  const lines = String(markdown ?? '').split('\n');
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let calloutCount = 0;
  let maxDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const hasCR = rawLine.endsWith('\r');
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;

    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = fenceMatch[1].length;
      } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && line.slice(fenceMatch[0].length).trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      out.push(rawLine);
      continue;
    }
    if (inFence) {
      out.push(rawLine);
      continue;
    }

    const calloutMatch = /^(\s*(?:>\s*)+)\[!([A-Za-z]+)\]([+-])?[ \t]*(.*)$/.exec(line);
    if (!calloutMatch) {
      out.push(rawLine);
      continue;
    }

    const rawQuotePrefix = calloutMatch[1];
    const depth = (rawQuotePrefix.match(/>/g) || []).length;
    const normalizedPrefix = Array.from({ length: depth }, () => '>').join(' ') + ' ';
    const barePrefix = Array.from({ length: depth }, () => '>').join(' ');
    const kind = calloutMatch[2].toUpperCase();
    const customTitle = (calloutMatch[4] || '').trim();
    const meta = CALLOUT_TYPE_LABELS[kind] || { icon: '📌', label: kind };
    const headerText = customTitle ? `${meta.icon} ${meta.label} · ${customTitle}` : `${meta.icon} ${meta.label}`;

    calloutCount++;
    if (depth > maxDepth) maxDepth = depth;

    const eol = hasCR ? '\r' : '';
    out.push(`${normalizedPrefix}**${headerText}**${eol}`);

    // Ensure a blank quote separator line when followed immediately by body or nested callout at >= depth
    const nextRaw = i + 1 < lines.length ? lines[i + 1] : '';
    const nextClean = nextRaw.endsWith('\r') ? nextRaw.slice(0, -1) : nextRaw;
    const nextQuoteMatch = /^(\s*(?:>\s*)+)(.*)$/.exec(nextClean);
    if (nextQuoteMatch) {
      const nextDepth = (nextQuoteMatch[1].match(/>/g) || []).length;
      const nextRest = (nextQuoteMatch[2] || '').trim();
      if (nextDepth >= depth && nextRest !== '') {
        out.push(`${barePrefix}${eol}`);
      }
    }
  }

  return { text: out.join('\n'), calloutCount, maxDepth };
}

/**
 * Purifies WikiLinks (including escaped table-cell pipes [[target\|alias]]) and ==color:highlights==
 * into standard CommonMark prose for HTML / DOCX / PDF export without breaking wide Markdown tables.
 */
export function purifyExtendedInlineSyntaxForCommonMark(markdown = '') {
  const lines = String(markdown ?? '').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let wikiLinksPurified = 0;
  let highlightsNormalized = 0;

  const processed = lines.map(rawLine => {
    const hasCR = rawLine.endsWith('\r');
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = fenceMatch[1].length;
      } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen && line.slice(fenceMatch[0].length).trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      return rawLine;
    }
    if (inFence) return rawLine;

    const nextLine = transformOutsideInlineCode(line, seg => {
      let s = seg.replace(/(!?)\[\[([^\][\n]+?)\]\]/g, (_, _embed, inner) => {
        wikiLinksPurified++;
        const parsed = parseWikiLinkBody(inner);
        return (parsed.display || inner).replace(/\|/g, '·');
      });
      s = s.replace(/==(?!=)([^\r\n=]+?)==/g, (_, rawInner) => {
        highlightsNormalized++;
        const colorMatch = /^([a-zA-Z]{3,10}):([\s\S]+)$/.exec(rawInner);
        const content = colorMatch ? colorMatch[2].trim() : rawInner.trim();
        return content ? `**${content}**` : '';
      });
      return s;
    });
    return hasCR ? nextLine + '\r' : nextLine;
  });

  return {
    text: processed.join('\n'),
    wikiLinksPurified,
    highlightsNormalized,
  };
}

/**
 * Inspects source Markdown to inventory extended syntax constructs before compilation.
 */
export function inspectComplexSyntaxInventory(markdown = '') {
  const raw = String(markdown ?? '');
  const bom = raw.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(raw.slice(bom));
  const body = raw.slice(bom + fm.bodyFrom).replace(/\r\n/g, '\n');

  const lines = body.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let calloutCount = 0;
  let nestedCalloutCount = 0;
  let dataviewBlocks = 0;
  let blockMathCount = 0;
  let inlineMathCount = 0;
  let crossNoteEmbeds = 0;
  let wikiLinks = 0;
  let wideTables = 0;
  let highlights = 0;
  const obsidianComments = (body.match(/%%[\s\S]*?%%/g) || []).length;

  let inMathBlock = false;
  let prevLineWasTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = fenceMatch[1].length;
        if ((fenceMatch[2] || '').toLowerCase() === 'dataview') dataviewBlocks++;
      } else if (ch === fenceChar && fenceMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      prevLineWasTable = false;
      continue;
    }
    if (inFence) continue;

    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        blockMathCount++;
      } else if (!inMathBlock) {
        inMathBlock = true;
        blockMathCount++;
      } else {
        inMathBlock = false;
      }
      prevLineWasTable = false;
      continue;
    }
    if (inMathBlock) continue;

    const calloutMatch = /^(\s*(?:>\s*)+)\[!([A-Za-z]+)\][+-]?/.exec(line);
    if (calloutMatch) {
      calloutCount++;
      const depth = (calloutMatch[1].match(/>/g) || []).length;
      if (depth >= 2) nestedCalloutCount++;
    }

    if (/^\s*\|.+\|\s*$/.test(line)) {
      const colCount = line.trim().slice(1, -1).split(/(?<!\\)\|/).length;
      if (!prevLineWasTable && colCount >= 4) {
        wideTables++;
      }
      prevLineWasTable = true;
    } else {
      prevLineWasTable = false;
    }

    transformOutsideInlineCode(line, seg => {
      for (const m of seg.matchAll(/(!?)\[\[([^\][\n]+?)\]\]/g)) {
        if (m[1] === '!') {
          const parsed = parseWikiLinkBody(m[2]);
          if (!IMAGE_EMBED_EXT_RE.test(parsed.target || '')) crossNoteEmbeds++;
        } else {
          wikiLinks++;
        }
      }
      for (const _ of seg.matchAll(/(?<!\$)\$(?!\$)(?!\s)(?:\\.|[^$\r\n])+?(?<!\s)\$(?!\$)/g)) {
        inlineMathCount++;
      }
      for (const _ of seg.matchAll(/==(?!=)([^\r\n=]+?)==/g)) {
        highlights++;
      }
      return seg;
    });
  }

  return {
    calloutCount,
    nestedCalloutCount,
    dataviewBlocks,
    blockMathCount,
    inlineMathCount,
    crossNoteEmbeds,
    wikiLinks,
    wideTables,
    highlights,
    obsidianComments,
  };
}

/**
 * Unified pre-compiler for Inkloom extended Markdown syntax before 4-format publication.
 * - mode = 'commonmark': produces clean CommonMark for HTML / DOCX / PDF (vendor/inklet prepareExport & createWord)
 * - mode = 'ast': produces expanded & Dataview-snapshotted Markdown for EPUB 3.0 & Single-File Wiki HTML
 */
export function compileComplexMarkdownForPublication(source = '', options = {}) {
  const mode = options.mode === 'ast' ? 'ast' : 'commonmark';
  const vaultNotes = Array.isArray(options.vaultNotes) ? options.vaultNotes : [];
  const activeNoteId = String(options.activeNoteId || '');
  const rebaseImages = options.rebaseImages !== false;
  const inventory = inspectComplexSyntaxInventory(source);

  const raw = String(source ?? '');
  const hasBom = raw.startsWith('\uFEFF');
  const withoutBom = hasBom ? raw.slice(1) : raw;
  const fm = parseFrontMatter(withoutBom);
  const frontMatterPrefix = withoutBom.slice(0, fm.bodyFrom);
  let body = withoutBom.slice(fm.bodyFrom);

  // 1. Strip Obsidian %%...%% comments outside code blocks
  const commentStep = stripObsidianCommentsOutsideCode(body);
  body = commentStep.text;

  // 2. Convert ![[image.png|alt]] to ![alt](image.png) before note-embed expansion
  body = convertWikiImageEmbedsToStandardMarkdown(body);

  // 3. Expand cross-note ![[Note#Heading]] and ![[Note#^block-id]] embeds
  let embedReferences = [];
  if (vaultNotes.length > 0 && /!\[\[[^\][\n]+?\]\]/.test(body)) {
    const combinedInput = frontMatterPrefix + body;
    const expanded = expandNoteEmbeds(vaultNotes, combinedInput, activeNoteId, {
      rewriteSource: rebaseImages
        ? (embeddedSrc, targetNote) => rebaseEmbeddedImages(embeddedSrc, targetNote.path)
        : undefined,
    });
    embedReferences = expanded.references || [];
    if (options.strictEmbeds) {
      const unavailable = embedReferences.filter(r => r.status !== 'ready');
      if (unavailable.length) {
        throw new Error(
          '引用无法完整展开：' +
            unavailable.map(r => (r.path || '缺失笔记') + '#' + r.fragment + ' (' + r.status + ')').join('；'),
        );
      }
    }
    const expandedWithoutBom = expanded.source.startsWith('\uFEFF') ? expanded.source.slice(1) : expanded.source;
    body = expandedWithoutBom.slice(frontMatterPrefix.length);

    // Strip any %%...%% comments inside expanded embeds as well
    body = stripObsidianCommentsOutsideCode(body).text;
    body = convertWikiImageEmbedsToStandardMarkdown(body);
  }

  // 4. Strip trailing ^block-id anchors on paragraphs/headings
  body = stripTrailingBlockAnchorsOutsideCode(body);

  // 5. Evaluate ```dataview DQL blocks into static Markdown snapshots
  const dvStep = snapshotDataviewBlocksInMarkdown(body, vaultNotes, {
    purifyLinks: mode === 'commonmark',
  });
  body = dvStep.text;

  // 6. CommonMark-specific normalization for HTML / DOCX / PDF
  let calloutStats = { calloutCount: inventory.calloutCount, maxDepth: inventory.nestedCalloutCount > 0 ? 2 : (inventory.calloutCount > 0 ? 1 : 0) };
  let inlinePurifyStats = { wikiLinksPurified: 0, highlightsNormalized: 0 };

  if (mode === 'commonmark') {
    calloutStats = normalizeNestedCalloutsForCommonMark(body);
    body = calloutStats.text;
    inlinePurifyStats = purifyExtendedInlineSyntaxForCommonMark(body);
    body = inlinePurifyStats.text;
  }

  const finalText = (hasBom ? '\uFEFF' : '') + frontMatterPrefix + body;
  return {
    source: finalText,
    bodySource: body,
    mode,
    inventory,
    embedReferences,
    dataviewStats: {
      totalBlocks: dvStep.totalBlocks,
      evaluatedBlocks: dvStep.evaluatedBlocks,
      errorBlocks: dvStep.errorBlocks,
    },
    calloutStats: {
      calloutCount: calloutStats.calloutCount,
      maxDepth: calloutStats.maxDepth,
    },
    inlinePurifyStats,
    commentsStripped: commentStep.strippedCount,
  };
}

/**
 * Universal ZIP Central Directory reader supporting both Stored (0) and Deflate-Raw (8) entries
 * in Browser/WebView2 and Node.js 18+ using standard Web DecompressionStream.
 */
export async function extractZipArchiveEntries(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('无效的 ZIP 归档字节头（缺少 PK 签名）');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (0x06054b50) from the tail of the archive
  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65557);
  for (let pos = bytes.length - 22; pos >= minSearch; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('未找到 ZIP 中央目录结束记录 (EOCD)');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();

  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= cdEnd; idx++) {
    const sig = view.getUint32(cursor, true);
    if (sig !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const fileName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`ZIP 本地文件头损坏：${fileName}`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let dataBytes;
    if (compressionMethod === 0) {
      dataBytes = rawSlice;
    } else if (compressionMethod === 8) {
      if (typeof DecompressionStream !== 'function') {
        throw new Error('当前环境缺少 DecompressionStream("deflate-raw") 支持');
      }
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      void writer.write(rawSlice);
      void writer.close();
      const ab = await new Response(ds.readable).arrayBuffer();
      dataBytes = new Uint8Array(ab);
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (${compressionMethod})：${fileName}`);
    }

    entries.set(fileName, {
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize: dataBytes.length || uncompressedSize,
      localHeaderOffset,
      bytes: dataBytes,
      text: () => decoder.decode(dataBytes),
    });
  }

  return entries;
}

const VOID_HTML_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/**
 * Deterministic strict XHTML / XML tag-balance and boolean-attribute verifier for EPUB 3.0 & OpenXML.
 */
export function verifyXmlWellFormedness(xmlText = '', { isXhtml = true } = {}) {
  const src = String(xmlText ?? '');
  // Remove XML declaration, DOCTYPE, comments, and CDATA before scanning element tags
  const cleaned = src
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  const stack = [];
  const tagRegex = /<\/?([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;
  let match;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    const full = match[0];
    const tagName = match[1];
    const attrs = match[2] || '';
    const explicitSelfClose = match[3] === '/';
    const isClosing = full.startsWith('</');

    // In strict XHTML/XML, unquoted boolean attributes like `checked` or `disabled` without `=` are invalid XML
    if (!isClosing && /\s(?:checked|disabled|selected|readonly|multiple)(?=\s|\/|>|$)/i.test(attrs)) {
      return {
        valid: false,
        error: `XHTML 存在未赋值的裸布尔属性 (<${tagName}${attrs}>)`,
      };
    }

    if (isClosing) {
      if (!stack.length) {
        return { valid: false, error: `多余的闭合标签 </${tagName}>` };
      }
      const top = stack.pop();
      if (top !== tagName) {
        return { valid: false, error: `XML 标签嵌套不匹配：期望 </${top}>，实际遇到 </${tagName}>` };
      }
    } else if (!explicitSelfClose) {
      if (isXhtml && VOID_HTML_TAGS.has(tagName.toLowerCase())) {
        return { valid: false, error: `XHTML 空元素 <${tagName}> 未采用自闭合写法` };
      }
      stack.push(tagName);
    }
  }

  if (stack.length > 0) {
    return { valid: false, error: `存在未闭合的 XML 标签：<${stack.join('>, <')}>` };
  }
  return { valid: true, error: '' };
}

/**
 * Verifies an EPUB 3.0 archive (.epub bytes) for OCF mimetype rules, OPF manifest, nav.xhtml,
 * and strict XHTML well-formedness + complex syntax rendering across all chapter files.
 */
export async function verifyEpub3ArchiveRoundTrip(epubBytes) {
  const bytes = epubBytes instanceof Uint8Array ? epubBytes : new Uint8Array(epubBytes);
  const entries = await extractZipArchiveEntries(bytes);
  const mimeEntry = entries.get('mimetype');
  if (!mimeEntry || mimeEntry.compressionMethod !== 0 || mimeEntry.localHeaderOffset !== 0 || mimeEntry.text() !== 'application/epub+zip') {
    return { passed: false, error: 'EPUB 3.0 缺少首项无压缩 mimetype (application/epub+zip)' };
  }

  for (const required of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx']) {
    const entry = entries.get(required);
    if (!entry) return { passed: false, error: `EPUB 3.0 缺少必需结构文件：${required}` };
    const xmlCheck = verifyXmlWellFormedness(entry.text(), { isXhtml: required.endsWith('.xhtml') });
    if (!xmlCheck.valid) return { passed: false, error: `${required} XML 校验失败：${xmlCheck.error}` };
  }

  const chapterEntries = [...entries.values()].filter(e => /^OEBPS\/chapter-\d+\.xhtml$/.test(e.fileName));
  if (!chapterEntries.length) {
    return { passed: false, error: 'EPUB 3.0 未包含任何章节 XHTML 文件' };
  }

  let combinedXhtml = '';
  for (const ch of chapterEntries) {
    const text = ch.text();
    const xmlCheck = verifyXmlWellFormedness(text);
    if (!xmlCheck.valid) {
      return { passed: false, error: `${ch.fileName} XHTML 校验失败：${xmlCheck.error}` };
    }
    const proseOnly = text.replace(/<(?:pre|code|style)[\s\S]*?<\/(?:pre|code|style)>/gi, '');
    if (/%%[\s\S]+?%%/.test(proseOnly) || proseOnly.includes('```dataview') || proseOnly.includes('![[')) {
      return { passed: false, error: `${ch.fileName} 残留未编译的扩展语法标记` };
    }
    combinedXhtml += '\n' + text;
  }

  return {
    passed: true,
    archiveBytes: bytes.length,
    chapterCount: chapterEntries.length,
    hasCalloutAside: combinedXhtml.includes('class="pub-callout'),
    hasNestedCallout: combinedXhtml.includes('data-callout-depth="2"'),
    hasMathMarkup: combinedXhtml.includes('pub-math-inline') || combinedXhtml.includes('pub-math-block'),
    hasTableMarkup: combinedXhtml.includes('<table class="pub-table"'),
    hasHighlightMark: combinedXhtml.includes('pub-highlight-mark'),
  };
}

/**
 * Verifies an OpenXML Word (.docx bytes) archive for [Content_Types].xml, word/document.xml,
 * tables (<w:tbl>), quote callouts (InkletQuote), embedded PNG math/diagram media, and zero syntax residue.
 */
export async function verifyDocxArchiveRoundTrip(docxBytes) {
  const bytes = docxBytes instanceof Uint8Array ? docxBytes : new Uint8Array(docxBytes);
  const entries = await extractZipArchiveEntries(bytes);
  const contentTypes = entries.get('[Content_Types].xml');
  const docXmlEntry = entries.get('word/document.xml');
  if (!contentTypes || !docXmlEntry) {
    return { passed: false, error: 'DOCX 缺少 [Content_Types].xml 或 word/document.xml' };
  }
  const docXml = docXmlEntry.text();
  const xmlCheck = verifyXmlWellFormedness(docXml, { isXhtml: false });
  if (!xmlCheck.valid) {
    return { passed: false, error: `word/document.xml XML 结构异常：${xmlCheck.error}` };
  }
  if (docXml.includes('```dataview') || docXml.includes('![[') || /\[\!(?:NOTE|WARNING|TIP)\]/i.test(docXml)) {
    return { passed: false, error: 'word/document.xml 残留未净化的扩展语法标记' };
  }
  const mediaPngCount = [...entries.keys()].filter(k => /^word\/media\/.+\.png$/i.test(k)).length;
  const tableCount = (docXml.match(/<w:tbl[\s>]/g) || []).length;
  const quoteParaCount = (docXml.match(/InkletQuote/g) || []).length;

  return {
    passed: true,
    archiveBytes: bytes.length,
    tableCount,
    quoteParaCount,
    mediaPngCount,
    documentXmlLength: docXml.length,
  };
}

/**
 * Verifies standalone exported HTML for CSP policy, sanitized markup, tables, blockquotes,
 * rasterized math/diagram graphics, and zero raw syntax residue.
 */
export function verifyStandaloneHtmlRoundTrip(htmlText = '') {
  const html = String(htmlText ?? '');
  if (!html.includes('<!doctype html>') && !html.includes('<!DOCTYPE html>')) {
    return { passed: false, error: 'HTML 缺少标准 DOCTYPE 声明' };
  }
  if (!html.includes('Content-Security-Policy')) {
    return { passed: false, error: 'HTML 缺少离线安全 CSP 头' };
  }
  if (/<script[\s>]/i.test(html)) {
    return { passed: false, error: '单篇导出 HTML 不应包含可执行 <script> 标签' };
  }
  const proseHtml = html.replace(/<(?:pre|code|style)[\s\S]*?<\/(?:pre|code|style)>/gi, '');
  if (proseHtml.includes('```dataview') || proseHtml.includes('![[') || /\[\!(?:NOTE|WARNING|TIP)\]/i.test(proseHtml) || /%%[\s\S]+?%%/.test(proseHtml)) {
    return { passed: false, error: '导出 HTML 残留未编译或未净化的扩展语法标记' };
  }
  return {
    passed: true,
    byteLength: new TextEncoder().encode(html).length,
    tableCount: (html.match(/<table[\s>]/g) || []).length,
    blockquoteCount: (html.match(/<blockquote[\s>]/g) || []).length,
    graphicCount: (html.match(/class="export-graphic"/g) || []).length,
  };
}

/**
 * Verifies exported PDF binary bytes for valid PDF 1.x header, page dictionary, and EOF trailer.
 */
export function verifyPdfBinaryRoundTrip(pdfBytes) {
  const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  if (bytes.length < 128) {
    return { passed: false, error: 'PDF 字节长度过短' };
  }
  const head = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (!head.startsWith('%PDF-1.')) {
    return { passed: false, error: `PDF 文件头签名无效：${head}` };
  }
  const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 1024)));
  if (!tail.includes('%%EOF')) {
    return { passed: false, error: 'PDF 缺少标准 %%EOF 尾部标记' };
  }
  const fullLatin = new TextDecoder('latin1').decode(bytes);
  const pageMatches = (fullLatin.match(/\/Type\s*\/Page\b/g) || []).length;
  if (pageMatches < 1) {
    return { passed: false, error: 'PDF 未包含有效的 /Type /Page 页面对象' };
  }
  return {
    passed: true,
    byteLength: bytes.length,
    pageCount: pageMatches,
  };
}

/**
 * Runs a pre-export 4-format (HTML / DOCX / PDF / EPUB 3.0) complex extended-syntax round-trip readiness audit.
 */
export async function auditComplexSyntaxPublicationRoundTrip(
  source = '',
  { vaultNotes = [], activeNoteId = '', title = '当前笔记', epubCompiler = null } = {},
) {
  const cmCompiled = compileComplexMarkdownForPublication(source, {
    mode: 'commonmark',
    vaultNotes,
    activeNoteId,
    strictEmbeds: false,
  });
  const astCompiled = compileComplexMarkdownForPublication(source, {
    mode: 'ast',
    vaultNotes,
    activeNoteId,
    strictEmbeds: false,
  });

  const unresolvedEmbeds = cmCompiled.embedReferences.filter(r => r.status !== 'ready');
  const cmBody = cmCompiled.bodySource;

  // Verify zero raw syntax leakage in CommonMark target (used by HTML, DOCX, PDF)
  const hasRawLeakInCommonMark =
    cmBody.includes('```dataview') ||
    /!\[\[[^\][\n]+?\]\]/.test(cmBody) ||
    /\[\!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION|DANGER|EXAMPLE|QUOTE)\]/i.test(cmBody) ||
    /%%[\s\S]*?%%/.test(cmBody);

  let epubCheck = { passed: true, chapterCount: 1, archiveBytes: 0 };
  if (typeof epubCompiler === 'function') {
    const pkg = epubCompiler([{ id: activeNoteId || 'audit-note', title, name: `${title}.md`, source }], {
      bookTitle: stripNumericPrefix(title) || '四格式预检样书',
      vaultNotes,
    });
    epubCheck = await verifyEpub3ArchiveRoundTrip(pkg.bytes);
  }

  const inv = cmCompiled.inventory;
  const passed =
    !hasRawLeakInCommonMark &&
    unresolvedEmbeds.length === 0 &&
    cmCompiled.dataviewStats.errorBlocks === 0 &&
    Boolean(epubCheck.passed);

  const summaryParts = [
    `Callout ${inv.calloutCount} 处（嵌套 ${inv.nestedCalloutCount}）`,
    `公式 ${inv.inlineMathCount + inv.blockMathCount} 处`,
    `内嵌展开 ${cmCompiled.embedReferences.length} 处`,
    `Dataview 快照 ${cmCompiled.dataviewStats.evaluatedBlocks} 处`,
    `宽表 ${inv.wideTables} 张`,
    `双链净化 ${cmCompiled.inlinePurifyStats.wikiLinksPurified} 处`,
  ];

  return {
    passed,
    inventory: inv,
    unresolvedEmbeds,
    dataviewStats: cmCompiled.dataviewStats,
    formats: {
      html: { ready: !hasRawLeakInCommonMark && unresolvedEmbeds.length === 0 },
      docx: { ready: !hasRawLeakInCommonMark && unresolvedEmbeds.length === 0 },
      pdf: { ready: !hasRawLeakInCommonMark && unresolvedEmbeds.length === 0 },
      epub3: epubCheck,
    },
    summaryText: `${passed ? '✅ 四格式预检全部就绪' : '⚠️ 存在待核查项'} · ${summaryParts.join(' · ')}`,
  };
}
