import { parseFrontMatter, parseWikiLinkBody, stripNumericPrefix } from './vault-graph.mjs';
import { formatResearchCitation, parseDocumentSourceLink } from './research-notes.mjs';
import { getNotePrivacyState } from './karpathy-wiki-chronicle.mjs';

/**
 * Compute 1-based line numbers touched by any selection / cursor range.
 */
export function computeActiveLineNumbers(source = '', selectionRanges = []) {
  const text = String(source || '');
  const activeLines = new Set();
  if (!selectionRanges || !selectionRanges.length) return activeLines;

  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }

  const lineAtOffset = offset => {
    const clamped = Math.max(0, Math.min(text.length, Number(offset) || 0));
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= clamped) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  for (const range of selectionRanges) {
    if (!range) continue;
    const from = Math.min(range.from ?? range.anchor ?? 0, range.to ?? range.head ?? 0);
    const to = Math.max(range.from ?? range.anchor ?? 0, range.to ?? range.head ?? 0);
    const startLine = lineAtOffset(from);
    const endLine = lineAtOffset(to);
    for (let ln = startLine; ln <= endLine; ln++) activeLines.add(ln);
  }
  return activeLines;
}

function collectInlineCodeSpansOnLine(lineText = '') {
  const spans = [];
  let i = 0;
  while (i < lineText.length) {
    if (lineText.charCodeAt(i) !== 96) {
      i++;
      continue;
    }
    let tickLen = 1;
    while (i + tickLen < lineText.length && lineText.charCodeAt(i + tickLen) === 96) tickLen++;
    const fence = '`'.repeat(tickLen);
    const closeIdx = lineText.indexOf(fence, i + tickLen);
    if (closeIdx < 0) {
      i += tickLen;
      continue;
    }
    spans.push([i, closeIdx + tickLen]);
    i = closeIdx + tickLen;
  }
  return spans;
}

function overlapsInlineCode(spans, start, end) {
  for (const [s, e] of spans) {
    if (start < e && end > s) return true;
  }
  return false;
}

/**
 * Scan Markdown source for lightweight Live Preview decorations on non-active lines.
 * Skips YAML frontmatter, fenced code blocks, inline code spans, and active cursor lines.
 */
export function scanSourceLivePreviewTokens(source = '', {
  selectionRanges = [],
  visibleRanges = null,
  bodyFrom = undefined,
  resolveTarget = null,
} = {}) {
  const text = String(source || '');
  if (!text) return [];

  const effectiveBodyFrom = Number.isInteger(bodyFrom)
    ? bodyFrom
    : (parseFrontMatter(text).bodyFrom || 0);
  const activeLines = computeActiveLineNumbers(text, selectionRanges);

  const isVisible = (lineFrom, lineTo) => {
    if (!Array.isArray(visibleRanges) || !visibleRanges.length) return true;
    for (const vr of visibleRanges) {
      if (lineTo >= vr.from && lineFrom <= vr.to) return true;
    }
    return false;
  };

  const tokens = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let lineNumber = 0;
  let cursor = 0;

  while (cursor <= text.length) {
    lineNumber++;
    const nextLf = text.indexOf('\n', cursor);
    const rawLineEnd = nextLf < 0 ? text.length : nextLf;
    const lineEnd = rawLineEnd > cursor && text.charCodeAt(rawLineEnd - 1) === 13
      ? rawLineEnd - 1
      : rawLineEnd;
    const lineFrom = cursor;
    const lineText = text.slice(lineFrom, lineEnd);

    if (lineFrom >= effectiveBodyFrom) {
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(lineText);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        if (!inFence) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(lineText)) {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
        if (nextLf < 0) break;
        cursor = nextLf + 1;
        continue;
      }

      if (!inFence && !activeLines.has(lineNumber) && isVisible(lineFrom, lineEnd) && lineText.length > 0) {
        const codeSpans = collectInlineCodeSpansOnLine(lineText);

        // 1. Task list item: - [ ] / * [x] / 1. [ ]
        const taskMatch = /^(\s*(?:[-*+]|\d+\.)\s+)(\[([ xX])\])(\s+)(.*)$/.exec(lineText);
        if (taskMatch) {
          const prefixLen = taskMatch[1].length;
          const boxFrom = lineFrom + prefixLen;
          const boxTo = boxFrom + taskMatch[2].length;
          const checked = taskMatch[3].toLowerCase() === 'x';
          const textFrom = boxTo + taskMatch[4].length;
          const textTo = lineEnd;
          tokens.push({
            kind: 'task',
            lineNumber,
            lineFrom,
            lineTo: lineEnd,
            boxFrom,
            boxTo,
            checked,
            textFrom,
            textTo,
          });
        }

        // 2. Inline WikiLinks / Embeds: [[Target#Heading|Alias]] or ![[Target]] (supports escaped \| in GFM tables)
        const wikiSpans = [];
        const wikiRe = /(!?)\[\[((?:\\.|[^\[\]\r\n])+)\]\]/g;
        for (const m of lineText.matchAll(wikiRe)) {
          const relStart = m.index;
          const relEnd = relStart + m[0].length;
          if (overlapsInlineCode(codeSpans, relStart, relEnd)) continue;
          wikiSpans.push([relStart, relEnd]);

          const embed = m[1] === '!';
          const inner = m[2];
          const parsed = parseWikiLinkBody(inner);
          const rawFrom = lineFrom + relStart;
          const rawTo = lineFrom + relEnd;
          const openLen = embed ? 3 : 2;
          const pipeMatch = /\\?\|/.exec(inner);

          let openSyntaxTo = rawFrom + openLen;
          let labelFrom = rawFrom + openLen;
          const labelTo = rawTo - 2;
          if (pipeMatch && pipeMatch.index + pipeMatch[0].length < inner.length) {
            openSyntaxTo = rawFrom + openLen + pipeMatch.index + pipeMatch[0].length;
            labelFrom = openSyntaxTo;
          }
          if (labelFrom >= labelTo) continue;

          const resolved = typeof resolveTarget === 'function'
            ? resolveTarget(parsed.target, parsed.heading)
            : { exists: true, noteId: null };

          tokens.push({
            kind: 'wikilink',
            lineNumber,
            embed,
            rawFrom,
            rawTo,
            openSyntaxFrom: rawFrom,
            openSyntaxTo,
            labelFrom,
            labelTo,
            closeSyntaxFrom: rawTo - 2,
            closeSyntaxTo: rawTo,
            target: parsed.target || '',
            heading: parsed.heading || '',
            alias: parsed.alias || '',
            display: parsed.display || inner,
            exists: resolved ? Boolean(resolved.exists) : true,
            noteId: resolved?.noteId || null,
          });
        }

        // 3. Inline Highlights: ==highlighted text==
        const highlightRe = /==([^\s=](?:[^=\r\n]*?[^\s=])?)==/g;
        for (const m of lineText.matchAll(highlightRe)) {
          const relStart = m.index;
          const relEnd = relStart + m[0].length;
          if (overlapsInlineCode(codeSpans, relStart, relEnd) || overlapsInlineCode(wikiSpans, relStart, relEnd)) continue;
          const rawFrom = lineFrom + relStart;
          const rawTo = lineFrom + relEnd;
          tokens.push({
            kind: 'highlight',
            lineNumber,
            rawFrom,
            rawTo,
            openFrom: rawFrom,
            openTo: rawFrom + 2,
            contentFrom: rawFrom + 2,
            contentTo: rawTo - 2,
            closeFrom: rawTo - 2,
            closeTo: rawTo,
          });
        }

        // 4. Trailing Block Reference Anchor: ^block-id
        const blockCheckLine = /^\s*\|/.test(lineText) ? lineText.replace(/\s*\|\s*$/, '') : lineText;
        const blockMatch = /(?:^|[ \t])(\^([A-Za-z0-9][A-Za-z0-9_-]{0,47}))[ \t]*$/.exec(blockCheckLine);
        if (blockMatch) {
          const relStart = blockMatch.index + (blockMatch[0].startsWith('^') ? 0 : 1);
          const relEnd = relStart + blockMatch[1].length;
          if (!overlapsInlineCode(codeSpans, relStart, relEnd) && !overlapsInlineCode(wikiSpans, relStart, relEnd)) {
            tokens.push({
              kind: 'block-id',
              lineNumber,
              markerFrom: lineFrom + relStart,
              markerTo: lineFrom + relEnd,
              id: blockMatch[2],
            });
          }
        }
      }
    }

    if (nextLf < 0) break;
    cursor = nextLf + 1;
  }

  return tokens;
}

/**
 * Deterministically compute the minimal replacement for toggling a Markdown task checkbox `[ ]` <-> `[x]`.
 */
export function toggleMarkdownTaskAtOffset(source = '', boxFrom = 0) {
  const text = String(source || '');
  const pos = Math.max(0, Number(boxFrom) || 0);
  const slice = text.slice(pos, pos + 3);
  if (!/^\[[ xX]\]$/.test(slice)) {
    return { changed: false, from: pos, to: pos, insert: '', nextChecked: false, nextSource: text };
  }
  const wasChecked = slice[1].toLowerCase() === 'x';
  const insert = wasChecked ? '[ ]' : '[x]';
  const nextSource = text.slice(0, pos) + insert + text.slice(pos + 3);
  return {
    changed: true,
    from: pos,
    to: pos + 3,
    insert,
    nextChecked: !wasChecked,
    nextSource,
  };
}

/**
 * Extract literature sources and traceable excerpts for the non-modal Right Companion Dock.
 * Strictly honors 3-state privacy (excludes encrypted / confidential notes) and never fabricates missing fields.
 */
export function collectVaultCompanionSources(notes = [], {
  query = '',
  activeNoteId = '',
  limit = 20,
} = {}) {
  const q = String(query || '').trim().toLowerCase();
  const items = [];

  for (const note of notes || []) {
    if (!note || note.id === activeNoteId) continue;
    const priv = getNotePrivacyState(note);
    if (priv.isEncrypted || priv.level === 'confidential') continue;

    const fm = parseFrontMatter(note.source || '');
    const entryMap = Object.fromEntries((fm.entries || []).map(e => [e.key, e.value]));
    const meta = {
      ...entryMap,
      ...fm.metadata,
      ...(note.metadata || {}),
    };
    const rel = String(note.relativePath || note.name || '').replaceAll('\\', '/');
    const folder = String(note.folder || (rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '')).toLowerCase();
    const category = String(meta.category || '').toLowerCase();
    const citeKey = String(meta.cite_key || meta.citeKey || '').trim();
    const isSource =
      category === 'source' ||
      folder === 'sources' ||
      folder.startsWith('sources/') ||
      Boolean(citeKey || meta.doi || meta.author || meta.source_type);
    const isExcerpt =
      category === 'excerpt' ||
      folder === 'excerpts' ||
      folder.startsWith('excerpts/');

    if (!isSource && !isExcerpt) continue;

    const cleanTitle = stripNumericPrefix(note.cleanTitle || note.title || meta.title || note.name || '未命名文献');
    const author = String(meta.author || '').trim();
    const year = String(meta.year || '').trim();
    const sourceRef = String(meta.source_reference || meta.sourceReference || '').trim();
    let parsedReaderLoc = null;
    if (sourceRef.startsWith('#inkloom-reader?')) {
      try { parsedReaderLoc = parseDocumentSourceLink(sourceRef); } catch { parsedReaderLoc = null; }
    }
    const rawFile = String(meta.source_file || meta.sourceFile || '').trim() || (parsedReaderLoc?.relativePath || '');

    const bodyText = String((note.source || '').slice(note.bodyFrom ?? parseFrontMatter(note.source || '').bodyFrom ?? 0))
      .replace(/^#+\s+.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    const snippet = bodyText.slice(0, 140);

    const record = {
      noteId: note.id,
      kind: isExcerpt ? 'excerpt' : 'source',
      title: cleanTitle,
      sourceTitle: String(meta.source_title || cleanTitle).trim(),
      relativePath: rel,
      citeKey,
      author,
      year,
      journal: String(meta.journal || '').trim(),
      publisher: String(meta.publisher || '').trim(),
      volume: String(meta.volume || '').trim(),
      issue: String(meta.issue || '').trim(),
      pages: String(meta.pages || meta.source_page || '').trim(),
      doi: String(meta.doi || '').trim(),
      locator: String(meta.locator || '').trim(),
      sourceType: String(meta.source_type || meta.kind || 'paper').trim(),
      sourceReference: sourceRef,
      sourceChapter: String(meta.source_chapter || '').trim(),
      rawFile,
      snippet,
    };

    if (q) {
      const hay = [
        record.title,
        record.sourceTitle,
        record.citeKey,
        record.author,
        record.year,
        record.doi,
        record.snippet,
        record.relativePath,
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) continue;
    }

    let inlineCitation = `[[${rel.replace(/\.(md|markdown)$/i, '')}]]`;
    let gbtCitation = `${cleanTitle}[Z].`;
    try {
      inlineCitation = record.citeKey
        ? `[@${record.citeKey}]`
        : formatResearchCitation(record, 'wikilink');
      gbtCitation = formatResearchCitation(record, 'gbt7714');
    } catch {}

    items.push({
      ...record,
      readerPage: parsedReaderLoc?.page,
      readerCfi: parsedReaderLoc?.cfi,
      inlineCitation,
      gbtCitation,
    });
  }

  items.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'source' ? -1 : 1;
    return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
  });

  return items.slice(0, Math.max(1, limit));
}

