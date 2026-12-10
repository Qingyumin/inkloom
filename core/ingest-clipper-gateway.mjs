import { parse as parseHtml } from '../app/node_modules/parse5/dist/index.js';
import { stringify } from '../app/node_modules/yaml/browser/index.js';
import { computeSha256HexSync } from './crypto-sha256.mjs';
import { compileWebClipNoteMarkdown, sanitizeClipUrl, resolveUniqueVaultClipTitle } from './web-clipper.mjs';
import { normalizeReaderBbox, documentSourceLink, parseDocumentSourceLink } from './research-notes.mjs';
import { parseRawDocumentFileSync } from './raw-document-ingestor.mjs';
import {
  canAiAccessNote,
  compileRawDocumentToWikiBundle,
  appendWikiCompileLogMarkdown,
} from './karpathy-wiki-chronicle.mjs';
import { parseFrontMatter, parseWikiLinkBody, localDate } from './vault-graph.mjs';

export const DEFAULT_CLIPPER_GATEWAY_PORT = 17845;
export const MAX_CLIPPER_PAYLOAD_BYTES = 2 * 1024 * 1024;

function getAttr(node, name) {
  if (!node?.attrs) return '';
  const lower = String(name || '').toLowerCase();
  const found = node.attrs.find(a => a.name.toLowerCase() === lower);
  return found ? String(found.value || '') : '';
}

function walkNodes(node, visitor) {
  if (!node) return;
  visitor(node);
  for (const child of node.childNodes || []) {
    walkNodes(child, visitor);
  }
}

function collectNodeText(node) {
  if (!node) return '';
  if (node.nodeName === '#text') return node.value || '';
  if (node.nodeName === 'script' || node.nodeName === 'style' || node.nodeName === 'noscript') return '';
  let out = '';
  for (const child of node.childNodes || []) out += collectNodeText(child);
  return out;
}

export function constantTimeTokenEqual(a = '', b = '') {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || !strB || strA.length < 16) return false;
  const maxLen = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

export function generateClipperGatewayToken(entropyHex = '') {
  const seed = String(entropyHex || '').trim() ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID() + ':' + crypto.randomUUID()
      : `${Date.now()}:${Math.random()}`);
  return 'ikl_clip_' + computeSha256HexSync(seed).slice(0, 36);
}

export function isLoopbackHostHeader(hostHeader = '') {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith('[::1]')) {
    return /^\[::1\](?::\d{1,5})?$/.test(raw);
  }
  const [host, portStr, extra] = raw.split(':');
  if (extra !== undefined) return false;
  if (portStr !== undefined && (!/^\d{1,5}$/.test(portStr) || Number(portStr) < 1 || Number(portStr) > 65535)) {
    return false;
  }
  return host === '127.0.0.1' || host === 'localhost';
}

export function validateLoopbackClipRequest({
  method = 'POST',
  path = '/api/v1/clip',
  headers = {},
  remoteAddress = '127.0.0.1',
  expectedToken = '',
  rawBody = '',
} = {}) {
  const cleanRemote = String(remoteAddress || '').trim().toLowerCase();
  if (cleanRemote !== '127.0.0.1' && cleanRemote !== '::1' && cleanRemote !== '::ffff:127.0.0.1') {
    return { ok: false, status: 403, code: 'NON_LOOPBACK_REMOTE', error: '剪藏网关仅允许 127.0.0.1 本机环回套接字连接' };
  }

  const headerMap = {};
  for (const [k, v] of Object.entries(headers || {})) {
    headerMap[String(k).toLowerCase()] = String(v ?? '');
  }

  const hostHeader = headerMap.host || '';
  if (!isLoopbackHostHeader(hostHeader)) {
    return { ok: false, status: 403, code: 'INVALID_HOST_HEADER', error: '拒绝非 127.0.0.1 / localhost 的 Host 请求头（防 DNS 重绑定）' };
  }

  const upperMethod = String(method || '').toUpperCase();
  if (upperMethod === 'OPTIONS') {
    return { ok: true, status: 204, preflight: true };
  }
  if (path === '/api/v1/health' && upperMethod === 'GET') {
    return { ok: true, status: 200, healthCheck: true };
  }
  if (path !== '/api/v1/clip' || upperMethod !== 'POST') {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: '未知剪藏网关端点或 HTTP 方法（仅支持 POST /api/v1/clip 与 GET /api/v1/health，绝不暴露知识库读取接口）' };
  }

  const authHeader = headerMap.authorization || '';
  const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  const candidateToken = bearerMatch ? bearerMatch[1] : (headerMap['x-inkloom-clip-token'] || '').trim();
  if (!constantTimeTokenEqual(candidateToken, expectedToken)) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '剪藏网关鉴权口令无效或缺失（防跨站请求伪造 CSRF）' };
  }

  const bodyStr = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? {});
  const byteLen = new TextEncoder().encode(bodyStr).byteLength;
  if (byteLen === 0) {
    return { ok: false, status: 400, code: 'EMPTY_PAYLOAD', error: '剪藏载荷不能为空' };
  }
  if (byteLen > MAX_CLIPPER_PAYLOAD_BYTES) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: '单次剪藏载荷超过 2 MB 安全上限' };
  }

  let payload;
  try {
    payload = typeof rawBody === 'object' && rawBody !== null ? rawBody : JSON.parse(bodyStr);
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: '剪藏请求体不是有效的 JSON' };
  }

  const html = String(payload?.html || payload?.selectionHtml || '').trim();
  const text = String(payload?.text || payload?.markdown || '').trim();
  if (!html && !text) {
    return { ok: false, status: 400, code: 'EMPTY_CONTENT', error: '剪藏请求未包含网页 HTML 或选中文本' };
  }

  return {
    ok: true,
    status: 200,
    payload: {
      title: String(payload.title || '').trim().slice(0, 240),
      url: sanitizeClipUrl(payload.url || payload.sourceUrl || ''),
      html: html || text.split(/\r?\n\r?\n+/).map(p => `<p>${escapeHtml(p.trim())}</p>`).join('\n'),
      selectionOnly: Boolean(payload.selectionOnly),
      autoKiwiSummary: payload.autoKiwiSummary !== false,
      folder: String(payload.folder || 'raw').trim(),
    },
  };
}

function escapeHtml(text = '') {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function extractArxivMetadata(rawHtml = '', sourceUrl = '') {
  const cleanUrl = sanitizeClipUrl(sourceUrl);
  let arxivId = '';
  const urlMatch = /(?:arxiv\.org\/(?:abs|pdf|html)\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i.exec(cleanUrl);
  if (urlMatch) {
    arxivId = urlMatch[1];
  }

  let title = '';
  const authors = [];
  let publishedDate = '';
  let pdfUrl = '';
  let abstractText = '';
  let primarySubject = '';
  let doi = '';

  if (typeof rawHtml === 'string' && rawHtml.trim()) {
    const ast = parseHtml(rawHtml);
    walkNodes(ast, node => {
      if (node.nodeName === 'meta') {
        const name = (getAttr(node, 'name') || getAttr(node, 'property')).toLowerCase().trim();
        const content = getAttr(node, 'content').replace(/\s+/g, ' ').trim();
        if (!name || !content) return;
        if (name === 'citation_arxiv_id' && !arxivId) arxivId = content;
        else if (name === 'citation_title' && !title) title = content;
        else if (name === 'citation_author') {
          if (authors.length < 24 && !authors.includes(content)) authors.push(content);
        } else if ((name === 'citation_date' || name === 'citation_online_date') && !publishedDate) {
          const dm = /((?:19|20)\d{2})[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])/.exec(content);
          if (dm) publishedDate = `${dm[1]}-${dm[2]}-${dm[3]}`;
        } else if (name === 'citation_pdf_url' && !pdfUrl) {
          pdfUrl = sanitizeClipUrl(content, cleanUrl || 'https://arxiv.org');
        } else if (name === 'citation_abstract' && !abstractText) {
          abstractText = content;
        } else if (name === 'citation_doi' && !doi) {
          doi = content;
        }
      } else if (node.nodeName === 'blockquote') {
        const cls = getAttr(node, 'class').toLowerCase();
        if (cls.includes('abstract') && !abstractText) {
          abstractText = collectNodeText(node).replace(/^\s*Abstract:\s*/i, '').replace(/\s+/g, ' ').trim();
        }
      } else if (node.nodeName === 'span') {
        const cls = getAttr(node, 'class').toLowerCase();
        if (cls.includes('primary-subject') && !primarySubject) {
          primarySubject = collectNodeText(node).replace(/\s+/g, ' ').trim();
        }
      } else if (node.nodeName === 'h1') {
        const cls = getAttr(node, 'class').toLowerCase();
        if (cls.includes('title') && !title) {
          title = collectNodeText(node).replace(/^\s*Title:\s*/i, '').replace(/\s+/g, ' ').trim();
        }
      }
    });
  }

  if (!arxivId && !authors.length && !pdfUrl) {
    return null;
  }
  const canonicalUrl = arxivId ? `https://arxiv.org/abs/${arxivId}` : cleanUrl;
  const resolvedPdfUrl = pdfUrl || (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : '');
  return {
    isArxiv: Boolean(arxivId || /arxiv\.org/i.test(cleanUrl)),
    arxivId,
    title,
    authors,
    publishedDate,
    canonicalUrl,
    pdfUrl: resolvedPdfUrl,
    abstractText,
    primarySubject,
    doi,
  };
}

export function compileCleanroomIngestBundle(input = {}, options = {}) {
  const mergedOpts = { ...input, ...options };
  const today = String(mergedOpts.today || mergedOpts.clippedAt || localDate());
  const rawHtml = String(input.html || '').trim();
  const plainText = String(input.plainText || input.text || '').trim();
  const effectiveHtml = rawHtml || (plainText ? plainText.split(/\r?\n\r?\n+/).map(p => `<p>${escapeHtml(p.trim())}</p>`).join('\n') : '');
  const sourceUrl = sanitizeClipUrl(input.url || input.sourceUrl || '');
  const existingNotes = Array.isArray(mergedOpts.existingNotes) ? mergedOpts.existingNotes : [];
  const existingRawFiles = Array.isArray(mergedOpts.existingRawFiles) ? mergedOpts.existingRawFiles : [];

  const arxivMeta = extractArxivMetadata(effectiveHtml, sourceUrl);
  const customTitle = String(input.customTitle || input.title || arxivMeta?.title || '').trim();
  const effectiveUrl = arxivMeta?.canonicalUrl || sourceUrl;
  const authorStr = arxivMeta?.authors?.length ? arxivMeta.authors.join(', ') : '';

  const baseClipped = compileWebClipNoteMarkdown(effectiveHtml, {
    customTitle,
    sourceUrl: effectiveUrl,
    author: authorStr,
    folder: 'raw',
    clippedAt: today,
    tags: arxivMeta?.isArxiv ? ['arxiv', 'paper', 'raw-clip'] : ['web-clip', 'raw-clip'],
    existingNotes,
  });

  const safeFileStem = String(
    arxivMeta?.arxivId
      ? `arxiv-${arxivMeta.arxivId.replace(/[/:]+/g, '-')}-${baseClipped.title}`
      : `clip-${today}-${baseClipped.title}`,
  )
    .replace(/[\\/:*?"<>|#\[\]]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 76) || `clip-${today}`;

  const occupiedRaw = new Set([
    ...existingRawFiles.map(r => String(r?.relativePath || '').replaceAll('\\', '/').toLowerCase()),
    ...existingNotes.map(n => String(n?.relativePath || '').replaceAll('\\', '/').toLowerCase()),
  ]);
  let candidateStem = safeFileStem;
  let seq = 2;
  while (occupiedRaw.has(`raw/${candidateStem}.md`.toLowerCase()) && seq < 500) {
    candidateStem = `${safeFileStem}-${seq}`;
    seq++;
  }
  const rawFileName = `${candidateStem}.md`;
  const rawRelativePath = `raw/${rawFileName}`;

  const extraArxivBlock = arxivMeta?.isArxiv
    ? [
        '',
        '> [!TIP] arXiv 学术预印本题录元数据',
        ...(arxivMeta.arxivId ? [`> - **arXiv 编号**：\`${arxivMeta.arxivId}\`（[摘要页](<${arxivMeta.canonicalUrl}>)${arxivMeta.pdfUrl ? ` · [PDF 全文](<${arxivMeta.pdfUrl}>)` : ''}）`] : []),
        ...(arxivMeta.authors.length ? [`> - **作者列表**：${arxivMeta.authors.join(' · ')}`] : []),
        ...(arxivMeta.primarySubject ? [`> - **学科分类**：${arxivMeta.primarySubject}`] : []),
        ...(arxivMeta.doi ? [`> - **DOI**：\`${arxivMeta.doi}\``] : []),
        ...(arxivMeta.abstractText && !baseClipped.bodyMarkdown.includes(arxivMeta.abstractText.slice(0, 48))
          ? ['', '## Abstract（论文摘要）', '', arxivMeta.abstractText]
          : []),
      ].join('\n')
    : '';

  const rawFrontmatter = {
    title: baseClipped.title,
    category: arxivMeta?.isArxiv ? 'arxiv-clip' : 'web-clip',
    privacy: 'public',
    ...(effectiveUrl ? { source_url: effectiveUrl } : {}),
    ...(arxivMeta?.arxivId ? { arxiv_id: arxivMeta.arxivId } : {}),
    ...(arxivMeta?.pdfUrl ? { pdf_url: arxivMeta.pdfUrl } : {}),
    ...(baseClipped.author ? { author: baseClipped.author } : {}),
    ...(arxivMeta?.publishedDate || baseClipped.publishedDate
      ? { published_date: arxivMeta?.publishedDate || baseClipped.publishedDate }
      : {}),
    clipped_at: today,
    ingest_channel: options.channel || 'loopback-127.0.0.1',
    status: '已入库',
    tags: arxivMeta?.isArxiv ? ['raw-source', 'arxiv', 'paper'] : ['raw-source', 'clipping'],
  };

  const rawMarkdown = [
    '---',
    stringify(rawFrontmatter).trimEnd(),
    '---',
    '',
    `# ${baseClipped.title}`,
    '',
    `> [!NOTE] 净室剪藏溯源（Cleanroom Provenance）`,
    `> 入库路径：\`${rawRelativePath}\`${effectiveUrl ? ` · 原始链接：[${effectiveUrl}](<${effectiveUrl}>)` : ''} · 剪藏日期：${today}`,
    ...(extraArxivBlock ? [extraArxivBlock] : []),
    '',
    baseClipped.bodyMarkdown,
    '',
  ].join('\n');

  const rawSha256 = computeSha256HexSync(rawMarkdown);

  // Build KIWI summary card (`wiki/sources/<stem>.md` + entity cards + log) if enabled
  let kiwiBundle = null;
  if (mergedOpts.autoKiwiSummary !== false) {
    const parsedRaw = parseRawDocumentFileSync({
      name: rawFileName,
      relativePath: rawRelativePath,
      source: rawMarkdown,
      sha256: rawSha256,
    });
    const safeAccessibleNotes = existingNotes.filter(n => canAiAccessNote(n));
    const wikiCompiled = compileRawDocumentToWikiBundle(parsedRaw, safeAccessibleNotes, {
      customWikiTitle: arxivMeta?.isArxiv
        ? `论文精要 · ${baseClipped.title}`
        : `剪藏摘要 · ${baseClipped.title}`,
      today,
    });
    const existingLogNote = safeAccessibleNotes.find(n => String(n?.relativePath || '').toLowerCase() === 'wiki/log.md');
    const nextLogMarkdown = appendWikiCompileLogMarkdown(existingLogNote?.source || '', {
      operation: 'CLIPPER_INGEST',
      compiledTitles: [
        wikiCompiled.sourcePage.title,
        ...wikiCompiled.entityPages.map(e => e.title),
      ],
      rawFilesProcessed: [rawRelativePath],
      sourceNoteCount: safeAccessibleNotes.length,
      tensionCount: 0,
      holeCount: 0,
      today,
    });
    const patches = [
      {
        kind: 'summary',
        title: wikiCompiled.sourcePage.title,
        relativePath: wikiCompiled.sourcePage.relativePath,
        source: wikiCompiled.sourcePage.markdown,
      },
      ...wikiCompiled.entityPages.map(ep => ({
        kind: 'entity',
        title: ep.title,
        relativePath: ep.relativePath,
        source: ep.markdown,
      })),
      {
        kind: 'log',
        title: 'Karpathy Wiki 编译日志 (log.md)',
        relativePath: 'wiki/log.md',
        source: nextLogMarkdown,
      },
    ];
    kiwiBundle = {
      summaryPage: wikiCompiled.sourcePage,
      entityPages: wikiCompiled.entityPages,
      vaultConnections: wikiCompiled.vaultConnections,
      logUpdate: {
        relativePath: 'wiki/log.md',
        previousSource: existingLogNote?.source ?? null,
        existedBefore: Boolean(existingLogNote),
        nextSource: nextLogMarkdown,
      },
      patches,
    };
  }

  return {
    title: baseClipped.title,
    sourceUrl: effectiveUrl,
    isArxiv: Boolean(arxivMeta?.isArxiv),
    arxivMeta,
    arxiv: arxivMeta,
    rawFileName,
    rawRelativePath,
    rawSha256,
    rawMarkdown,
    rawFile: {
      fileName: rawFileName,
      relativePath: rawRelativePath,
      sha256: rawSha256,
      markdown: rawMarkdown,
    },
    stats: baseClipped.stats,
    kiwiBundle,
  };
}

export function buildBookmarkletSnippet({ port = DEFAULT_CLIPPER_GATEWAY_PORT, token = '' } = {}) {
  const cleanPort = Number.isInteger(Number(port)) && Number(port) >= 1024 && Number(port) <= 65535
    ? Number(port)
    : DEFAULT_CLIPPER_GATEWAY_PORT;
  const cleanToken = String(token || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const endpoint = `http://127.0.0.1:${cleanPort}/api/v1/clip`;
  const jsBody = `(function(){var s=window.getSelection&&window.getSelection();var h='';if(s&&s.rangeCount>0&&!s.isCollapsed){var d=document.createElement('div');for(var i=0;i<s.rangeCount;i++)d.appendChild(s.getRangeAt(i).cloneContents());h=d.innerHTML;}if(!h)h=document.documentElement.outerHTML;fetch(${JSON.stringify(endpoint)},{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+${JSON.stringify(cleanToken)}},body:JSON.stringify({title:document.title,url:location.href,html:h,selectionOnly:Boolean(s&&!s.isCollapsed),autoKiwiSummary:true})}).then(function(r){return r.json();}).then(function(j){alert(j.ok?'已剪藏入墨图 raw/：'+j.rawRelativePath:'剪藏失败：'+(j.error||'未知错误'));}).catch(function(e){alert('无法连接墨图 127.0.0.1 剪藏网关：'+e.message);});})();`;
  return `javascript:${encodeURIComponent(jsBody)}`;
}

export function buildSampleArxivClipHtml() {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <title>[2604.01928] Grammar-Constrained Local Small Language Models for Verifiable Zettelkasten Synthesis</title>',
    '  <meta name="citation_arxiv_id" content="2604.01928v1">',
    '  <meta name="citation_title" content="Grammar-Constrained Local Small Language Models for Verifiable Zettelkasten Synthesis">',
    '  <meta name="citation_author" content="Lin, Mei">',
    '  <meta name="citation_author" content="Karpathy, A.">',
    '  <meta name="citation_date" content="2026/04/12">',
    '  <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2604.01928v1.pdf">',
    '  <meta name="citation_doi" content="10.48550/arXiv.2604.01928">',
    '  <script>window.__ANALYTICS_PIXEL__ = "https://tracker.invalid/pixel.gif";</script>',
    '</head>',
    '<body>',
    '  <div id="content">',
    '    <h1 class="title mathjax"><span class="descriptor">Title:</span>Grammar-Constrained Local Small Language Models for Verifiable Zettelkasten Synthesis</h1>',
    '    <div class="subheader"><span class="primary-subject">Computation and Language (cs.CL)</span></div>',
    '    <blockquote class="abstract mathjax"><span class="descriptor">Abstract:</span>We demonstrate that 0.5B-3B local quantized language models constrained by context-free GBNF grammars achieve zero structural hallucination when compiling raw research papers into bidirectional Markdown Wiki cards, while preserving cryptographic SHA-256 provenance links to PDF bounding boxes.</blockquote>',
    '    <h2>1. Key Empirical Findings</h2>',
    '    <ul>',
    '      <li><strong>100% Schema Conformance</strong>: Deterministic token masking eliminates broken YAML frontmatter and malformed WikiLinks.</li>',
    '      <li><strong>Loopback Zero-Exfiltration</strong>: Binding strictly to 127.0.0.1 prevents cross-network leakage of private reading corpora.</li>',
    '    </ul>',
    '  </div>',
    '  <iframe src="https://ads.invalid/frame"></iframe>',
    '</body>',
    '</html>',
  ].join('\n');
}

/* ============================================================================
 * 2. Bidirectional PDF Page & Bounding-Box (BBox) Coordinate Deep Links
 * ========================================================================== */

export function parsePdfWikiLinkLocator(target = '', heading = '', fallbackSourceHash = '') {
  const rawTarget = String(target || '').replaceAll('\\', '/').trim();
  const rawHeading = String(heading || '').trim();
  if (!rawTarget || !/\.pdf$/i.test(rawTarget)) return null;

  const normalizedPath = rawTarget.startsWith('raw/') ? rawTarget : `raw/${rawTarget.replace(/^\/+/, '')}`;
  if (normalizedPath.split('/').some(seg => !seg || seg === '.' || seg === '..')) return null;

  let page = 1;
  let bbox = null;
  let bboxString = '';

  if (rawHeading) {
    const queryLike = rawHeading.replace(/^[#?]+/, '');
    const params = new URLSearchParams(queryLike.replace(/;/g, '&'));
    const pageParam = params.get('page') || params.get('p');
    if (pageParam && /^\d+$/.test(pageParam.trim())) {
      page = Math.max(1, Math.min(1000000, Number(pageParam.trim())));
    } else {
      const mPage = /(?:^|&)page=(\d+)/i.exec(queryLike) || /^p(?:age)?[-_:\s]?(\d+)$/i.exec(queryLike);
      if (mPage) page = Math.max(1, Math.min(1000000, Number(mPage[1])));
    }
    const bboxParam = params.get('bbox') || params.get('rect');
    if (bboxParam) {
      const norm = normalizeReaderBbox(bboxParam);
      if (norm) {
        bbox = { x: norm.x, y: norm.y, w: norm.w, h: norm.h };
        bboxString = norm.bboxString;
      }
    }
    const hashParam = params.get('hash');
    if (hashParam && /^[a-f0-9]{64}$/i.test(hashParam.trim())) {
      fallbackSourceHash = hashParam.trim().toLowerCase();
    }
  }

  return {
    relativePath: normalizedPath,
    page,
    ...(bbox ? { bbox, bboxString } : {}),
    ...(fallbackSourceHash && /^[a-f0-9]{64}$/i.test(fallbackSourceHash)
      ? { sourceHash: fallbackSourceHash.toLowerCase() }
      : {}),
  };
}

export function formatPdfBboxWikiLink({
  relativePath = '',
  page = 1,
  bbox = null,
  alias = '',
  title = '',
} = {}) {
  const cleanRel = String(relativePath || '').replaceAll('\\', '/').trim();
  if (!/^raw\/.+\.pdf$/i.test(cleanRel) || cleanRel.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
    throw new Error('PDF 双链路径必须位于 raw/ 目录且为 .pdf 文件');
  }
  const cleanPage = Math.max(1, Math.floor(Number(page) || 1));
  const normBbox = bbox ? normalizeReaderBbox(bbox) : null;
  const fragment = normBbox
    ? `page=${cleanPage}&bbox=${normBbox.bboxString}`
    : `page=${cleanPage}`;
  const defaultAlias = alias || (
    title
      ? `${title} · P.${cleanPage}${normBbox ? ` ${normBbox.label}` : ''}`
      : `${cleanRel.split('/').pop()} · P.${cleanPage}${normBbox ? ` ${normBbox.label}` : ''}`
  );
  const safeAlias = String(defaultAlias).replace(/[\[\]|#\r\n]+/g, ' ').trim();
  return `[[${cleanRel}#${fragment}|${safeAlias}]]`;
}

export function computeLineOffsetInSource(source = '', lineNumber = 1) {
  const text = String(source || '');
  const targetLine = Math.max(1, Math.floor(Number(lineNumber) || 1));
  if (targetLine === 1) return 0;
  let currentLine = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      currentLine++;
      if (currentLine === targetLine) return i + 1;
    }
  }
  return text.length;
}

function bboxOverlapsOrMatches(a, b) {
  if (!a || !b) return false;
  if (a.bboxString && b.bboxString && a.bboxString === b.bboxString) return true;
  const xOverlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const interArea = xOverlap * yOverlap;
  const minArea = Math.max(0.0001, Math.min(a.w * a.h, b.w * b.h));
  return interArea / minArea >= 0.5;
}

export function scanPdfCitationsInVault(notes = [], pdfRelativePath = '', options = {}) {
  const targetRel = String(pdfRelativePath || '').replaceAll('\\', '/').trim().toLowerCase();
  if (!targetRel || !targetRel.endsWith('.pdf')) return [];
  const filterPage = Number.isInteger(options.page) ? options.page : null;
  const filterBbox = options.bbox ? normalizeReaderBbox(options.bbox) : null;

  const citations = [];
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || note.ghost || note.exists === false) continue;
    const source = String(note.source || '');
    if (!source) continue;
    const fm = parseFrontMatter(source);
    const noteTitle = String(
      note.title ||
      fm.metadata?.title ||
      String(note.name || note.relativePath || '未命名').replace(/\.md$/i, ''),
    ).trim();
    const lines = source.split(/\r?\n/);
    let charCursor = 0;
    const seenLineKeys = new Set();

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNum = idx + 1;
      const lineOffset = charCursor;
      charCursor += line.length + 1;

      // 1. Scan [[raw/xxx.pdf#page=N&bbox=...]] WikiLinks on this line
      for (const wm of line.matchAll(/!?\[\[([^\][\n]+?)\]\]/g)) {
        const parsedWl = parseWikiLinkBody(wm[1]);
        const pdfLoc = parsePdfWikiLinkLocator(parsedWl.target, parsedWl.heading);
        if (!pdfLoc || pdfLoc.relativePath.toLowerCase() !== targetRel) continue;
        if (filterPage !== null && pdfLoc.page !== filterPage) continue;
        if (filterBbox && (!pdfLoc.bbox || !bboxOverlapsOrMatches(filterBbox, normalizeReaderBbox(pdfLoc.bbox)))) continue;
        const dedupeKey = `${lineNum}:${pdfLoc.page}:${pdfLoc.bboxString || ''}`;
        if (seenLineKeys.has(dedupeKey)) continue;
        seenLineKeys.add(dedupeKey);
        citations.push({
          noteId: note.id,
          noteTitle,
          relativePath: note.relativePath || '',
          lineNum,
          offset: lineOffset + wm.index,
          charOffset: lineOffset + wm.index,
          page: pdfLoc.page,
          bbox: pdfLoc.bbox || null,
          bboxString: pdfLoc.bboxString || '',
          linkSyntax: 'wikilink',
          snippet: line.replace(/^\s*[-*>+]+\s*/, '').trim().slice(0, 140),
        });
      }

      // 2. Scan (#inkloom-reader?file=raw%2Fxxx.pdf&page=N&bbox=...) Markdown links on this line
      for (const rm of line.matchAll(/#inkloom-reader\?([^\s)>"]+)/g)) {
        let parsedRef = null;
        try {
          parsedRef = parseDocumentSourceLink('#inkloom-reader?' + rm[1]);
        } catch {
          parsedRef = null;
        }
        if (!parsedRef || String(parsedRef.relativePath || '').toLowerCase() !== targetRel) continue;
        const refPage = Number(parsedRef.page) || 1;
        if (filterPage !== null && refPage !== filterPage) continue;
        if (filterBbox && (!parsedRef.bbox || !bboxOverlapsOrMatches(filterBbox, normalizeReaderBbox(parsedRef.bbox)))) continue;
        const dedupeKey = `${lineNum}:${refPage}:${parsedRef.bboxString || ''}`;
        if (seenLineKeys.has(dedupeKey)) continue;
        seenLineKeys.add(dedupeKey);
        citations.push({
          noteId: note.id,
          noteTitle,
          relativePath: note.relativePath || '',
          lineNum,
          offset: lineOffset + rm.index,
          charOffset: lineOffset + rm.index,
          page: refPage,
          bbox: parsedRef.bbox || null,
          bboxString: parsedRef.bboxString || '',
          linkSyntax: 'reader-uri',
          snippet: line.replace(/^\s*[-*>+]+\s*/, '').trim().slice(0, 140),
        });
      }
    }
  }

  citations.sort((a, b) => a.page - b.page || a.noteTitle.localeCompare(b.noteTitle, 'zh-CN') || a.lineNum - b.lineNum);
  return citations;
}

export { documentSourceLink };
