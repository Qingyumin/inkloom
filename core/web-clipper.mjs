import { parse as parseHtml } from '../app/node_modules/parse5/dist/index.js';
import { stringify } from '../app/node_modules/yaml/browser/index.js';
import { countNoteWords } from './research-notes.mjs';

const NOISE_TAG_NAMES = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'canvas',
  'form',
  'nav',
  'footer',
  'button',
  'select',
  'dialog',
  'menuitem',
]);

const NOISE_TOKEN_REGEX = /(?:^|[-_\s])(?:ad|ads|advert|advertisement|banner-ad|sponsor|sponsored|cookie-banner|cookie-consent|gdpr|popup|modal-backdrop|newsletter-signup|share-bar|social-share|sidebar-nav|breadcrumb|breadcrumbs|comment-form|comments-area|related-posts|recommended-posts)(?:$|[-_\s])/i;

function getAttr(node, name) {
  if (!node?.attrs) return '';
  const lower = name.toLowerCase();
  const found = node.attrs.find(attr => attr.name.toLowerCase() === lower);
  return found ? String(found.value || '') : '';
}

function hasAttr(node, name) {
  if (!node?.attrs) return false;
  const lower = name.toLowerCase();
  return node.attrs.some(attr => attr.name.toLowerCase() === lower);
}

export function sanitizeClipUrl(rawUrl = '', baseUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || /^(?:javascript|vbscript|file|data):/i.test(trimmed)) return '';
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (!['http:', 'https:'].includes(resolved.protocol)) return '';
    if (resolved.username || resolved.password) return '';
    return resolved.href;
  } catch {
    return '';
  }
}

export function sanitizeClipImageUrl(rawUrl = '', baseUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,/i.test(trimmed) && trimmed.length <= 262144) {
    return trimmed;
  }
  return sanitizeClipUrl(trimmed, baseUrl);
}

export function extractClipboardHtmlPayload(rawInput = '') {
  const text = String(rawInput || '');
  if (!text.trim()) return { html: '', clipboardSourceUrl: '' };

  let clipboardSourceUrl = '';
  const cfSourceMatch = /^SourceURL:\s*(\S+)\s*$/im.exec(text);
  if (cfSourceMatch) {
    clipboardSourceUrl = sanitizeClipUrl(cfSourceMatch[1]);
  }

  const startMarker = '<!--StartFragment-->';
  const endMarker = '<!--EndFragment-->';
  const startIdx = text.indexOf(startMarker);
  const endIdx = text.indexOf(endMarker);

  // Strip raw CF_HTML byte-offset header lines if present before <!DOCTYPE / <html
  const htmlStartMatch = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]/i.exec(text);
  if (htmlStartMatch && /^Version:\d+\.\d+/i.test(text.trimStart())) {
    return {
      html: text.slice(htmlStartMatch.index),
      clipboardSourceUrl,
    };
  }
  if (startIdx !== -1 && endIdx > startIdx && !htmlStartMatch) {
    return {
      html: text.slice(startIdx + startMarker.length, endIdx),
      clipboardSourceUrl,
    };
  }
  return { html: text, clipboardSourceUrl };
}

function collectPlainText(node) {
  if (!node) return '';
  if (node.nodeName === '#text') return node.value || '';
  if (NOISE_TAG_NAMES.has(node.nodeName)) return '';
  let out = '';
  for (const child of node.childNodes || []) {
    out += collectPlainText(child);
  }
  return out;
}

function walkNodes(node, visitor) {
  if (!node) return;
  visitor(node);
  for (const child of node.childNodes || []) {
    walkNodes(child, visitor);
  }
}

function extractValidDatePrefix(raw = '') {
  const m = /(?:^|[^\d])((?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?![0-9])/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function extractDocumentMetadata(docAst, fallbackSourceUrl = '') {
  let titleTag = '';
  let ogTitle = '';
  let twitterTitle = '';
  let firstH1 = '';
  let canonicalUrl = '';
  let ogUrl = '';
  let baseHref = '';
  let author = '';
  let publishedDate = '';
  let siteName = '';
  let description = '';

  walkNodes(docAst, node => {
    const tag = node.nodeName;
    if (tag === 'title' && !titleTag) {
      titleTag = collectPlainText(node).replace(/\s+/g, ' ').trim();
    } else if (tag === 'base' && !baseHref) {
      baseHref = sanitizeClipUrl(getAttr(node, 'href'));
    } else if (tag === 'link') {
      const rel = getAttr(node, 'rel').toLowerCase().split(/\s+/);
      if (rel.includes('canonical') && !canonicalUrl) {
        canonicalUrl = getAttr(node, 'href').trim();
      }
    } else if (tag === 'meta') {
      const name = (getAttr(node, 'name') || getAttr(node, 'property') || getAttr(node, 'itemprop')).toLowerCase().trim();
      const content = getAttr(node, 'content').replace(/\s+/g, ' ').trim();
      if (!name || !content) return;
      if (name === 'og:title' && !ogTitle) ogTitle = content;
      else if (name === 'twitter:title' && !twitterTitle) twitterTitle = content;
      else if (name === 'og:url' && !ogUrl) ogUrl = content;
      else if ((name === 'author' || name === 'article:author' || name === 'dc.creator' || name === 'byl') && !author) {
        if (!/^https?:\/\//i.test(content)) author = content.slice(0, 160);
      } else if ((name === 'article:published_time' || name === 'datepublished' || name === 'pubdate' || name === 'dc.date') && !publishedDate) {
        publishedDate = extractValidDatePrefix(content);
      } else if (name === 'og:site_name' && !siteName) {
        siteName = content.slice(0, 80);
      } else if ((name === 'description' || name === 'og:description') && !description) {
        description = content.slice(0, 300);
      }
    } else if (tag === 'time' && !publishedDate) {
      publishedDate = extractValidDatePrefix(getAttr(node, 'datetime'));
    } else if (tag === 'h1' && !firstH1) {
      firstH1 = collectPlainText(node).replace(/\s+/g, ' ').trim();
    }
  });

  const effectiveBase = sanitizeClipUrl(fallbackSourceUrl) || baseHref || sanitizeClipUrl(canonicalUrl) || sanitizeClipUrl(ogUrl);
  const resolvedSourceUrl =
    sanitizeClipUrl(fallbackSourceUrl) ||
    sanitizeClipUrl(canonicalUrl, effectiveBase) ||
    sanitizeClipUrl(ogUrl, effectiveBase);

  const rawTitle = ogTitle || firstH1 || titleTag || twitterTitle || '';
  const cleanTitle = rawTitle.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);

  return {
    title: cleanTitle,
    firstH1,
    sourceUrl: resolvedSourceUrl,
    baseUrl: effectiveBase || resolvedSourceUrl,
    author,
    publishedDate,
    siteName,
    description,
  };
}

function isHiddenOrNoiseElement(node) {
  if (!node || !node.nodeName || node.nodeName.startsWith('#')) return false;
  const tag = node.nodeName.toLowerCase();
  if (NOISE_TAG_NAMES.has(tag)) return true;
  if (tag === 'aside' && getAttr(node, 'role').toLowerCase() !== 'note' && !/callout|alert|tip|note/i.test(getAttr(node, 'class'))) {
    return true;
  }
  if (hasAttr(node, 'hidden')) return true;
  if (getAttr(node, 'aria-hidden').toLowerCase() === 'true') return true;
  const inlineStyle = getAttr(node, 'style');
  if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(inlineStyle)) return true;
  const role = getAttr(node, 'role').toLowerCase();
  if (['navigation', 'banner', 'Search', 'search', 'complementary', 'contentinfo', 'menubar', 'toolbar'].includes(role)) {
    if (tag !== 'article' && tag !== 'main') return true;
  }
  const classAndId = `${getAttr(node, 'class')} ${getAttr(node, 'id')}`.trim();
  if (classAndId && tag !== 'body' && tag !== 'html' && tag !== 'main' && tag !== 'article' && NOISE_TOKEN_REGEX.test(classAndId)) {
    return true;
  }
  return false;
}

function selectContentRoot(docAst, preferMainArticle = true) {
  let bodyNode = null;
  const articleNodes = [];
  const mainNodes = [];

  walkNodes(docAst, node => {
    if (node.nodeName === 'body' && !bodyNode) bodyNode = node;
    else if (node.nodeName === 'article') articleNodes.push(node);
    else if (node.nodeName === 'main' || getAttr(node, 'role').toLowerCase() === 'main') mainNodes.push(node);
  });

  if (preferMainArticle) {
    const bestArticle = articleNodes
      .filter(n => !isHiddenOrNoiseElement(n))
      .map(n => ({ node: n, len: collectPlainText(n).trim().length }))
      .sort((a, b) => b.len - a.len)[0];
    if (bestArticle && bestArticle.len >= 40) return bestArticle.node;

    const bestMain = mainNodes
      .filter(n => !isHiddenOrNoiseElement(n))
      .map(n => ({ node: n, len: collectPlainText(n).trim().length }))
      .sort((a, b) => b.len - a.len)[0];
    if (bestMain && bestMain.len >= 40) return bestMain.node;
  }

  return bodyNode || docAst;
}

function detectCodeLanguage(node) {
  const candidates = [
    getAttr(node, 'data-lang'),
    getAttr(node, 'data-language'),
    getAttr(node, 'lang'),
    getAttr(node, 'class'),
  ];
  for (const child of node.childNodes || []) {
    if (child.nodeName === 'code') {
      candidates.unshift(
        getAttr(child, 'data-lang'),
        getAttr(child, 'data-language'),
        getAttr(child, 'class')
      );
    }
  }
  for (const raw of candidates) {
    if (!raw) continue;
    const m = /(?:language-|lang-|brush:\s*)([a-z0-9_+#-]{1,24})/i.exec(raw);
    if (m) return m[1].toLowerCase();
    if (/^[a-z0-9_+#-]{1,16}$/i.test(raw.trim()) && !/^(?:hljs|code|pre|source|highlight|line-numbers)$/i.test(raw.trim())) {
      return raw.trim().toLowerCase();
    }
  }
  return '';
}

function collectPreformattedText(node) {
  if (!node) return '';
  if (node.nodeName === '#text') return node.value || '';
  if (node.nodeName === 'br') return '\n';
  if (isHiddenOrNoiseElement(node)) return '';
  let out = '';
  for (const child of node.childNodes || []) {
    out += collectPreformattedText(child);
  }
  return out;
}

function wrapInlineCode(raw = '') {
  const cleaned = String(raw || '').replace(/\r?\n/g, ' ').trim();
  if (!cleaned) return '';
  const maxRun = Math.max(0, ...(cleaned.match(/`+/g) || []).map(s => s.length));
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = cleaned.startsWith('`') || cleaned.endsWith('`');
  return needsPad ? `${fence} ${cleaned} ${fence}` : `${fence}${cleaned}${fence}`;
}

function escapeTableCell(raw = '') {
  return String(raw || '')
    .replace(/\r?\n+/g, '<br>')
    .replace(/\|/g, '\\|')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function cleanAndConvertHtmlToMarkdown(rawHtml = '', options = {}) {
  const { html, clipboardSourceUrl } = extractClipboardHtmlPayload(rawHtml);
  if (!html.trim()) {
    throw new Error('请粘贴网页富文本或选择非空的 .html 文件');
  }
  if (html.length > 5 * 1024 * 1024) {
    throw new Error('单次剪藏 HTML 内容超过 5 MB 安全上限');
  }

  const wrappedHtml = /<(?:html|head|body)\b/i.test(html)
    ? html
    : `<!DOCTYPE html><html><body>${html}</body></html>`;
  const docAst = parseHtml(wrappedHtml);
  const meta = extractDocumentMetadata(docAst, options.sourceUrl || clipboardSourceUrl || '');
  const rootNode = selectContentRoot(docAst, options.preferMainArticle !== false);
  const effectiveTitle = String(options.customTitle || meta.title || '').replace(/[\r\n]+/g, ' ').trim();

  const stats = {
    headingCount: 0,
    codeBlockCount: 0,
    tableCount: 0,
    linkCount: 0,
    imageCount: 0,
    strippedNoiseNodes: 0,
  };

  let skippedDuplicateTopH1 = false;

  // Count noise nodes across body for transparency
  let bodyForAudit = null;
  walkNodes(docAst, n => {
    if (n.nodeName === 'body' && !bodyForAudit) bodyForAudit = n;
  });
  const countNoiseInSubtree = node => {
    if (!node || !node.nodeName || node.nodeName.startsWith('#')) return;
    if (isHiddenOrNoiseElement(node)) {
      stats.strippedNoiseNodes++;
      return;
    }
    for (const child of node.childNodes || []) countNoiseInSubtree(child);
  };
  countNoiseInSubtree(bodyForAudit || docAst);

  function renderInlineChildren(nodes = []) {
    let acc = '';
    for (const child of nodes) {
      acc += renderInline(child);
    }
    return acc;
  }

  function renderInline(node) {
    if (!node) return '';
    if (node.nodeName === '#text') {
      return String(node.value || '').replace(/[ \t\r\n]+/g, ' ');
    }
    if (node.nodeName.startsWith('#')) return '';
    if (isHiddenOrNoiseElement(node)) return '';

    const tag = node.nodeName.toLowerCase();
    if (tag === 'br') return '  \n';
    if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
      return wrapInlineCode(collectPlainText(node));
    }
    if (tag === 'strong' || tag === 'b') {
      const inner = renderInlineChildren(node.childNodes).trim();
      return inner ? `**${inner}**` : '';
    }
    if (tag === 'em' || tag === 'i') {
      const inner = renderInlineChildren(node.childNodes).trim();
      return inner ? `*${inner}*` : '';
    }
    if (tag === 'del' || tag === 's' || tag === 'strike') {
      const inner = renderInlineChildren(node.childNodes).trim();
      return inner ? `~~${inner}~~` : '';
    }
    if (tag === 'mark') {
      const inner = renderInlineChildren(node.childNodes).replace(/==/g, '').trim();
      return inner ? `==${inner}==` : '';
    }
    if (tag === 'a') {
      const label = renderInlineChildren(node.childNodes).replace(/\s+/g, ' ').trim();
      const rawHref = getAttr(node, 'href').trim();
      if (rawHref.startsWith('#') && rawHref.length > 1 && label) {
        return `[${label}](${rawHref})`;
      }
      const safeHref = sanitizeClipUrl(rawHref, meta.baseUrl);
      if (!safeHref) return label;
      stats.linkCount++;
      const display = label || safeHref;
      return `[${display.replace(/[\[\]]/g, '\\$&')}](<${safeHref}>)`;
    }
    if (tag === 'img') {
      const w = Number(getAttr(node, 'width'));
      const h = Number(getAttr(node, 'height'));
      if ((w === 1 && h === 1) || (w === 0 && h === 0 && hasAttr(node, 'width'))) return '';
      const rawSrc =
        getAttr(node, 'data-original') ||
        getAttr(node, 'data-actualsrc') ||
        getAttr(node, 'data-src') ||
        getAttr(node, 'src');
      const safeSrc = sanitizeClipImageUrl(rawSrc, meta.baseUrl);
      if (!safeSrc) return '';
      stats.imageCount++;
      const alt = getAttr(node, 'alt').replace(/[\r\n\[\]]+/g, ' ').trim() || '剪藏配图';
      return `![${alt}](${safeSrc})`;
    }
    if (tag === 'q') {
      const inner = renderInlineChildren(node.childNodes).trim();
      return inner ? `「${inner}」` : '';
    }
    return renderInlineChildren(node.childNodes);
  }

  function renderTable(tableNode) {
    const rows = [];
    function collectRows(container, isHeaderSection = false) {
      for (const child of container.childNodes || []) {
        if (!child || child.nodeName.startsWith('#') || isHiddenOrNoiseElement(child)) continue;
        const t = child.nodeName.toLowerCase();
        if (t === 'thead') collectRows(child, true);
        else if (t === 'tbody' || t === 'tfoot') collectRows(child, false);
        else if (t === 'tr') {
          const cells = [];
          let hasTh = isHeaderSection;
          for (const cell of child.childNodes || []) {
            if (!cell || cell.nodeName.startsWith('#')) continue;
            const ct = cell.nodeName.toLowerCase();
            if (ct === 'th' || ct === 'td') {
              if (ct === 'th') hasTh = true;
              cells.push(escapeTableCell(renderInlineChildren(cell.childNodes)));
            }
          }
          if (cells.length) rows.push({ cells, hasTh });
        }
      }
    }
    collectRows(tableNode, false);
    if (!rows.length) return '';
    const colCount = Math.max(...rows.map(r => r.cells.length));
    if (colCount === 0) return '';

    stats.tableCount++;
    const padRow = arr => {
      const copy = [...arr];
      while (copy.length < colCount) copy.push('');
      return `| ${copy.join(' | ')} |`;
    };
    const headerCells = rows[0].cells;
    const bodyRows = rows.slice(1);
    const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
    const lines = [padRow(headerCells), separator, ...bodyRows.map(r => padRow(r.cells))];
    return `\n\n${lines.join('\n')}\n\n`;
  }

  function renderList(listNode, depth = 0) {
    const ordered = listNode.nodeName.toLowerCase() === 'ol';
    const startNum = Math.max(1, Number.parseInt(getAttr(listNode, 'start'), 10) || 1);
    const lines = [];
    let idx = 0;

    for (const li of listNode.childNodes || []) {
      if (!li || li.nodeName.toLowerCase() !== 'li' || isHiddenOrNoiseElement(li)) continue;
      idx++;
      const indent = '  '.repeat(depth);
      let checkboxPrefix = '';
      const inlineParts = [];
      const nestedLists = [];

      for (const child of li.childNodes || []) {
        if (!child || isHiddenOrNoiseElement(child)) continue;
        const ct = child.nodeName.toLowerCase();
        if (ct === 'input' && getAttr(child, 'type').toLowerCase() === 'checkbox' && !checkboxPrefix) {
          checkboxPrefix = hasAttr(child, 'checked') ? '[x] ' : '[ ] ';
        } else if (ct === 'ul' || ct === 'ol') {
          nestedLists.push(renderList(child, depth + 1).trimEnd());
        } else if (ct === 'p' || ct === 'div') {
          inlineParts.push(renderInlineChildren(child.childNodes).trim());
        } else {
          inlineParts.push(renderInline(child));
        }
      }

      const itemText = inlineParts.join('').replace(/\s+/g, ' ').trim();
      const bullet = checkboxPrefix
        ? `- ${checkboxPrefix}`
        : ordered
          ? `${startNum + idx - 1}. `
          : '- ';
      if (itemText || checkboxPrefix) {
        lines.push(`${indent}${bullet}${itemText}`);
      }
      for (const nested of nestedLists) {
        if (nested.trim()) lines.push(nested.replace(/^\n+/, ''));
      }
    }
    return lines.length ? `\n\n${lines.join('\n')}\n\n` : '';
  }

  function renderBlockChildren(nodes = []) {
    let out = '';
    for (const child of nodes) {
      out += renderBlock(child);
    }
    return out;
  }

  function renderBlock(node) {
    if (!node) return '';
    if (node.nodeName === '#text') {
      const txt = String(node.value || '').replace(/[ \t\r\n]+/g, ' ');
      return txt.trim() ? txt : '';
    }
    if (node.nodeName.startsWith('#')) return '';
    if (isHiddenOrNoiseElement(node)) return '';

    const tag = node.nodeName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const headingText = renderInlineChildren(node.childNodes).replace(/\s+/g, ' ').trim();
      if (!headingText) return '';
      if (
        level === 1 &&
        !skippedDuplicateTopH1 &&
        options.dedupeTopH1 !== false &&
        effectiveTitle &&
        headingText.toLowerCase() === effectiveTitle.toLowerCase()
      ) {
        skippedDuplicateTopH1 = true;
        return '';
      }
      stats.headingCount++;
      return `\n\n${'#'.repeat(level)} ${headingText}\n\n`;
    }
    if (tag === 'p') {
      const text = renderInlineChildren(node.childNodes).replace(/[ \t]+\n/g, '  \n').trim();
      return text ? `\n\n${text}\n\n` : '';
    }
    if (tag === 'hr') {
      return '\n\n---\n\n';
    }
    if (tag === 'pre') {
      const lang = detectCodeLanguage(node);
      const codeRaw = collectPreformattedText(node).replace(/^\r?\n+|\r?\n+$/g, '');
      if (!codeRaw.trim()) return '';
      stats.codeBlockCount++;
      const maxTicks = Math.max(2, ...(codeRaw.match(/`+/g) || []).map(s => s.length));
      const fence = '`'.repeat(Math.max(3, maxTicks + 1));
      return `\n\n${fence}${lang}\n${codeRaw}\n${fence}\n\n`;
    }
    if (tag === 'blockquote' || (tag === 'aside' && !isHiddenOrNoiseElement(node))) {
      const inner = renderBlockChildren(node.childNodes).trim();
      if (!inner) return '';
      const cls = getAttr(node, 'class').toLowerCase();
      let calloutPrefix = '';
      if (/warning|caution/i.test(cls)) calloutPrefix = '> [!WARNING]\n';
      else if (/tip|hint/i.test(cls)) calloutPrefix = '> [!TIP]\n';
      else if (/important/i.test(cls)) calloutPrefix = '> [!IMPORTANT]\n';
      else if (tag === 'aside' || /callout|note|alert/i.test(cls)) calloutPrefix = '> [!NOTE]\n';
      const quoted = inner
        .split(/\r?\n/)
        .map(line => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `\n\n${calloutPrefix}${quoted}\n\n`;
    }
    if (tag === 'ul' || tag === 'ol') {
      return renderList(node, 0);
    }
    if (tag === 'table') {
      return renderTable(node);
    }
    if (tag === 'figure') {
      let mediaMd = '';
      let captionText = '';
      for (const child of node.childNodes || []) {
        if (!child || child.nodeName.startsWith('#')) continue;
        if (child.nodeName.toLowerCase() === 'figcaption') {
          captionText = renderInlineChildren(child.childNodes).replace(/\s+/g, ' ').trim();
        } else {
          mediaMd += renderBlock(child);
        }
      }
      const cleanMedia = mediaMd.trim();
      if (!cleanMedia && !captionText) return '';
      return `\n\n${[cleanMedia, captionText ? `*${captionText}*` : ''].filter(Boolean).join('\n\n')}\n\n`;
    }
    if (tag === 'dl') {
      const dlLines = [];
      let currentTerm = '';
      for (const child of node.childNodes || []) {
        if (!child || child.nodeName.startsWith('#')) continue;
        const ct = child.nodeName.toLowerCase();
        if (ct === 'dt') {
          currentTerm = renderInlineChildren(child.childNodes).replace(/\s+/g, ' ').trim();
        } else if (ct === 'dd') {
          const def = renderInlineChildren(child.childNodes).replace(/\s+/g, ' ').trim();
          if (currentTerm && def) dlLines.push(`- **${currentTerm}**：${def}`);
          else if (def) dlLines.push(`- ${def}`);
        }
      }
      return dlLines.length ? `\n\n${dlLines.join('\n')}\n\n` : '';
    }
    if (['strong', 'b', 'em', 'i', 'code', 'a', 'img', 'mark', 'del', 's', 'span', 'small', 'sub', 'sup'].includes(tag)) {
      return renderInline(node);
    }
    // Block container (div, section, article, main, header, details, etc.)
    const hasBlockChild = (node.childNodes || []).some(c =>
      c && !c.nodeName.startsWith('#') &&
      /^(?:p|div|section|article|main|h[1-6]|ul|ol|table|pre|blockquote|figure|dl|hr|aside)$/i.test(c.nodeName)
    );
    if (!hasBlockChild) {
      const inlineText = renderInlineChildren(node.childNodes).trim();
      return inlineText ? `\n\n${inlineText}\n\n` : '';
    }
    return `\n\n${renderBlockChildren(node.childNodes)}\n\n`;
  }

  const rawBody = renderBlock(rootNode)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!rawBody && !effectiveTitle) {
    throw new Error('净化后未提取到有效正文，请检查 HTML 内容是否仅包含脚本或空白节点');
  }

  const finalTitle = effectiveTitle || rawBody.split('\n')[0].replace(/^#+\s*/, '').slice(0, 64).trim() || '网页剪藏笔记';
  stats.wordCount = countNoteWords(rawBody);

  return {
    title: finalTitle,
    sourceUrl: meta.sourceUrl,
    author: meta.author,
    publishedDate: meta.publishedDate,
    siteName: meta.siteName,
    description: meta.description,
    bodyMarkdown: rawBody,
    stats,
  };
}

export function resolveUniqueVaultClipTitle(baseTitle = '', folder = 'clips', existingNotes = []) {
  const cleanedBase = String(baseTitle || '网页剪藏笔记')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\/:*?"<>|#\[\]]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72) || '网页剪藏笔记';
  const cleanFolder = String(folder || '')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  const occupied = new Set(
    (Array.isArray(existingNotes) ? existingNotes : [])
      .map(n => String(n?.relativePath || '').replaceAll('\\', '/').toLowerCase())
      .filter(Boolean)
  );
  let candidate = cleanedBase;
  let suffix = 2;
  while (suffix < 500) {
    const relPath = cleanFolder ? `${cleanFolder}/${candidate}.md` : `${candidate}.md`;
    if (!occupied.has(relPath.toLowerCase())) return candidate;
    candidate = `${cleanedBase} (${suffix})`;
    suffix++;
  }
  return `${cleanedBase} ${Date.now()}`;
}

export function compileWebClipNoteMarkdown(rawHtml = '', options = {}) {
  const converted = cleanAndConvertHtmlToMarkdown(rawHtml, options);
  const clippedAt = extractValidDatePrefix(options.clippedAt) || new Date().toISOString().slice(0, 10);
  const cleanFolder = String(options.folder ?? 'clips')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (cleanFolder.split('/').some(seg => seg === '.' || seg === '..')) {
    throw new Error('剪藏保存目录不能包含相对越界路径');
  }

  const finalAuthor = String(options.author || converted.author || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
  const finalSourceUrl = sanitizeClipUrl(options.sourceUrl || converted.sourceUrl);
  const customTags = Array.isArray(options.tags)
    ? options.tags.map(t => String(t || '').replace(/^#+/, '').trim()).filter(Boolean)
    : [];
  const mergedTags = [...new Set(['clipping', ...customTags])];

  const frontmatter = {
    title: converted.title,
    category: 'clipping',
    ...(finalSourceUrl ? { source_url: finalSourceUrl } : {}),
    ...(finalAuthor ? { author: finalAuthor } : {}),
    ...(converted.publishedDate ? { published_date: converted.publishedDate } : {}),
    clipped_at: clippedAt,
    status: '待整理',
    tags: mergedTags,
  };

  const provenanceParts = [];
  if (finalSourceUrl) {
    let hostLabel = finalSourceUrl;
    try {
      hostLabel = new URL(finalSourceUrl).hostname || finalSourceUrl;
    } catch {}
    provenanceParts.push(`原文来源：[${converted.siteName || hostLabel}](<${finalSourceUrl}>)`);
  }
  if (finalAuthor) provenanceParts.push(`作者：${finalAuthor}`);
  if (converted.publishedDate) provenanceParts.push(`发布日期：${converted.publishedDate}`);
  provenanceParts.push(`剪藏日期：${clippedAt}`);

  const suggestedTitle = resolveUniqueVaultClipTitle(converted.title, cleanFolder, options.existingNotes || []);
  const markdown = [
    '---',
    stringify(frontmatter).trimEnd(),
    '---',
    '',
    `# ${converted.title}`,
    '',
    `> [!NOTE] 剪藏溯源`,
    `> ${provenanceParts.join(' · ')}`,
    '',
    converted.bodyMarkdown,
    '',
  ].join('\n');

  return {
    title: converted.title,
    suggestedTitle,
    folder: cleanFolder,
    sourceUrl: finalSourceUrl,
    author: finalAuthor,
    publishedDate: converted.publishedDate,
    clippedAt,
    bodyMarkdown: converted.bodyMarkdown,
    markdown,
    stats: converted.stats,
  };
}

export function buildSampleWebClipHtml() {
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <title>本地优先软件架构与双链卡片盒实践</title>',
    '  <link rel="canonical" href="https://inkloom.example.org/articles/local-first-zettelkasten">',
    '  <meta name="author" content="Martin Kleppmann & Inkloom Research">',
    '  <meta property="article:published_time" content="2026-11-10T09:00:00Z">',
    '  <meta property="og:site_name" content="Local-First Systems Journal">',
    '  <script>window.__AD_TRACKER__ = true;</script>',
    '  <style>.cookie-banner { position: fixed; }</style>',
    '</head>',
    '<body>',
    '  <nav class="site-nav"><a href="/home">首页</a><a href="/pricing">订阅广告</a></nav>',
    '  <div class="cookie-banner">本网站使用 Cookie 追踪偏好设置</div>',
    '  <article>',
    '    <h1>本地优先软件架构与双链卡片盒实践</h1>',
    '    <p>在个人知识管理（PKM）工具演进中，<strong>本地纯文本 Markdown</strong> 与 <mark>可溯源双链图谱</mark> 构成了长期知识资产抗腐化的两大支柱。参考 <a href="/specs/crdt-overview">增量索引架构说明</a>。</p>',
    '    <h2>核心存储对比矩阵</h2>',
    '    <table>',
    '      <thead><tr><th>架构模式</th><th>断网可用性</th><th>数据主权</th></tr></thead>',
    '      <tbody>',
    '        <tr><td>专有云数据库</td><td>受限</td><td>依赖厂商导出</td></tr>',
    '        <tr><td>Local-First 纯文本</td><td>100% 离线读写</td><td>本地文件夹真源</td></tr>',
    '      </tbody>',
    '    </table>',
    '    <h2>增量哈希校验示例</h2>',
    '    <pre><code class="language-js">export function shouldReparseNote(prevHash, nextHash) {\n  return prevHash !== nextHash;\n}</code></pre>',
    '    <blockquote>真正的卡片盒不是静态档案馆，而是能够与作者对话的思考伙伴。</blockquote>',
    '    <ul>',
    '      <li><input type="checkbox" checked> 剥离网页广告横幅与追踪脚本</li>',
    '      <li><input type="checkbox"> 整理核心概念双链与题录引用</li>',
    '    </ul>',
    '  </article>',
    '  <aside class="advertisement">限时促销广告横幅</aside>',
    '  <footer>Copyright 2026</footer>',
    '</body>',
    '</html>',
  ].join('\n');
}
