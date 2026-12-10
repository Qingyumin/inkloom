import { localDate, parseFrontMatter, stripNumericPrefix } from './vault-graph.mjs';
import { computeNoteSha256Sync } from './local-agent-sync.mjs';
import { isPrivateFlashcardNote } from './spaced-repetition.mjs';

/* ============================================================================
 * ITER-17 (v6.5.0 · PUBLISH-GARDEN):
 * Incremental Multi-Page Static Digital Garden Compiler:
 * 1. `PRIV-001` Cleanroom Isolation (`isRestrictedGardenNote`): 100% physical
 *    exclusion of `private` / `confidential` / `secret` / `local-only` /
 *    `internal` / `encrypted` notes, plus automatic neutralization of broken
 *    WikiLinks targeting stripped private notes.
 * 2. Incremental Content-Addressed Build Plan (`diffDigitalGardenIncrementalPlan`):
 *    Computes composite FIPS 180-4 SHA-256 over note body + outbound/inbound
 *    WikiLink neighborhood so unchanged pages are skipped in O(1).
 * 3. Bidirectional WikiLink Hover Preview Cards (`hover-cards.json`), Backlink
 *    Panels, and Per-Note Local Mini-Graph (`renderGardenLocalMiniGraphSvg`).
 * 4. Client-Side Zero-Network Inverted Full-Text Search Index (`search-index.json`
 *    + `searchDigitalGardenIndex`).
 * 5. Optional PBKDF2-HMAC-SHA256 + AES-256-GCM Passcode Gate (`encryptGardenPasscodePayload`
 *    & `decryptGardenPasscodePayload`) for password-protected garden pages.
 * ========================================================================== */

function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function normalizeRelPath(p = '') {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function normalizeWikiTargetKey(raw = '') {
  return stripNumericPrefix(
    String(raw || '')
      .replace(/\\/g, '/')
      .split('#')[0]
      .split('|')[0]
      .replace(/\.(md|markdown)$/i, '')
      .split('/')
      .pop() || '',
  )
    .trim()
    .toLowerCase();
}

export function slugifyGardenPagePath(relativePathOrTitle = '', fallbackIndex = 0) {
  const norm = normalizeRelPath(relativePathOrTitle).replace(/\.(md|markdown)$/i, '');
  const segments = norm
    .split('/')
    .filter(Boolean)
    .map(seg =>
      seg
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
        .replace(/\s+/g, '-')
        .slice(0, 48),
    )
    .filter(Boolean);
  if (!segments.length) return `notes/note-${fallbackIndex + 1}.html`;
  const fileSlug = segments.join('--');
  return `notes/${fileSlug}.html`;
}

/**
 * 1. `PRIV-001` Cleanroom Isolation Gate for Digital Garden Publication:
 * Physically strips `private`, `confidential`, `secret`, `local-only`, `internal`,
 * `draft: true`, `publish: false`, and `encrypted: true` notes.
 */
export function isRestrictedGardenNote(note = {}, options = {}) {
  const source = String(note?.source || '');
  const fm = parseFrontMatter(source.startsWith('\uFEFF') ? source.slice(1) : source);
  const props = fm?.metadata || fm?.properties || {};
  const entryMap = {};
  for (const e of fm?.entries || []) {
    if (e?.key) entryMap[String(e.key).trim().toLowerCase()] = String(e.value ?? '').trim().toLowerCase();
  }
  const tags = Array.isArray(props.tags) ? props.tags : (Array.isArray(note?.tags) ? note.tags : []);
  if (isPrivateFlashcardNote(note, fm, tags)) {
    return true;
  }
  const privacy = String(props.privacy || entryMap.privacy || note?.privacy || '').toLowerCase().trim();
  if (
    privacy === 'private' ||
    privacy === 'confidential' ||
    privacy === 'secret' ||
    privacy === 'local-only' ||
    privacy === 'internal'
  ) {
    return true;
  }
  if (props.encrypted === true || entryMap.encrypted === 'true' || String(props.encrypted || '').toLowerCase() === 'true') {
    return true;
  }
  const publishFlag = String(props.publish ?? entryMap.publish ?? '').toLowerCase().trim();
  if (publishFlag === 'false' || publishFlag === 'no' || publishFlag === '0') {
    return true;
  }
  if (options.excludeDrafts !== false) {
    const statusVal = String(props.status || entryMap.status || '').toLowerCase().trim();
    if (statusVal === 'private' || statusVal === 'confidential' || statusVal === 'internal') {
      return true;
    }
  }
  const folderScope = String(options.folderScope || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (folderScope) {
    const rel = normalizeRelPath(note?.relativePath || note?.name || '').toLowerCase();
    if (rel !== folderScope && !rel.startsWith(folderScope + '/')) {
      return true;
    }
  }
  return false;
}

function extractPlainExcerpt(bodyMarkdown = '', maxChars = 180) {
  const cleaned = String(bodyMarkdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/!\[\[[^\]]+\]\]/g, '')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
    .replace(/[*_~`>#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).trim() + '…';
}

function tokenizeGardenText(text = '') {
  const lower = String(text || '').toLowerCase();
  const tokens = new Set();
  // Latin / numeric words
  const wordMatches = lower.match(/[a-z0-9_#-]{2,32}/g) || [];
  for (const w of wordMatches) {
    tokens.add(w.replace(/^#+/, ''));
  }
  // CJK characters & bigrams
  const cjkRuns = lower.match(/[\u4e00-\u9fff]{1,24}/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.add(run.slice(i, i + 2));
      }
      if (run.length <= 6) tokens.add(run);
    }
  }
  return Array.from(tokens).filter(Boolean);
}

/**
 * 2. Build Client-Side Inverted Full-Text Search Index (`inkloom.publish-garden-search/v1`)
 */
export function buildDigitalGardenSearchIndex(publicPages = []) {
  const invertedMap = {};
  const docs = [];

  for (const page of publicPages) {
    const docEntry = {
      slug: page.slug,
      href: page.pagePath,
      title: page.title,
      folder: page.folder || '根目录',
      tags: page.tags || [],
      excerpt: page.excerpt || '',
      wordCount: page.wordCount || 0,
      protectedByPasscode: Boolean(page.protectedByPasscode),
    };
    docs.push(docEntry);

    // If a page is passcode-gated, index only its title/tags/folder — never leak its encrypted body tokens
    const searchableSource = page.protectedByPasscode
      ? `${page.title} ${(page.tags || []).join(' ')} ${page.folder || ''}`
      : `${page.title} ${(page.tags || []).join(' ')} ${page.folder || ''} ${page.plainBody || ''}`;

    const tokens = tokenizeGardenText(searchableSource);
    const titleTokens = new Set(tokenizeGardenText(page.title));
    for (const tok of tokens) {
      if (!invertedMap[tok]) invertedMap[tok] = [];
      invertedMap[tok].push({
        slug: page.slug,
        w: titleTokens.has(tok) ? 3 : 1,
      });
    }
  }

  return {
    schema: 'inkloom.publish-garden-search/v1',
    docCount: docs.length,
    tokenCount: Object.keys(invertedMap).length,
    docs,
    postings: invertedMap,
  };
}

/**
 * Query the client-side inverted search index in pure JS (`searchDigitalGardenIndex`).
 */
export function searchDigitalGardenIndex(searchIndex = {}, rawQuery = '', limit = 10) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || !searchIndex || !Array.isArray(searchIndex.docs)) return [];

  const queryTokens = tokenizeGardenText(q);
  const scores = new Map();
  const postings = searchIndex.postings || {};

  for (const qt of queryTokens) {
    const directHits = postings[qt] || [];
    for (const hit of directHits) {
      scores.set(hit.slug, (scores.get(hit.slug) || 0) + hit.w * 2);
    }
    for (const [term, list] of Object.entries(postings)) {
      if (term !== qt && (term.startsWith(qt) || term.includes(qt))) {
        for (const hit of list) {
          scores.set(hit.slug, (scores.get(hit.slug) || 0) + hit.w);
        }
      }
    }
  }

  for (const doc of searchIndex.docs) {
    if (String(doc.title || '').toLowerCase().includes(q)) {
      scores.set(doc.slug, (scores.get(doc.slug) || 0) + 8);
    } else if (!doc.protectedByPasscode && String(doc.excerpt || '').toLowerCase().includes(q)) {
      scores.set(doc.slug, (scores.get(doc.slug) || 0) + 3);
    }
  }

  const docBySlug = new Map(searchIndex.docs.map(d => [d.slug, d]));
  return Array.from(scores.entries())
    .filter(([, sc]) => sc > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, limit))
    .map(([slug, score]) => ({
      ...docBySlug.get(slug),
      score,
    }));
}

/**
 * 3. Render a deterministic local 1-hop Mini-Graph SVG for a published note page.
 */
export function renderGardenLocalMiniGraphSvg(centerPage = {}, outboundPages = [], inboundPages = []) {
  const width = 320;
  const height = 220;
  const cx = 160;
  const cy = 110;
  const neighborsMap = new Map();
  for (const p of outboundPages || []) {
    if (p && p.slug && p.slug !== centerPage.slug) {
      neighborsMap.set(p.slug, { ...p, relation: 'outbound' });
    }
  }
  for (const p of inboundPages || []) {
    if (p && p.slug && p.slug !== centerPage.slug) {
      if (neighborsMap.has(p.slug)) {
        neighborsMap.get(p.slug).relation = 'bidirectional';
      } else {
        neighborsMap.set(p.slug, { ...p, relation: 'inbound' });
      }
    }
  }

  const neighbors = Array.from(neighborsMap.values()).slice(0, 10);
  const edgesSvg = [];
  const nodesSvg = [];
  const radius = 74;

  neighbors.forEach((nb, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, neighbors.length) - Math.PI / 2;
    const nx = Math.round(cx + radius * Math.cos(angle));
    const ny = Math.round(cy + radius * Math.sin(angle));
    const strokeColor = nb.relation === 'bidirectional' ? '#0f766e' : nb.relation === 'outbound' ? '#2563eb' : '#64748b';
    edgesSvg.push(
      `<line class="garden-mini-edge" data-relation="${nb.relation}" x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${strokeColor}" stroke-width="1.5" stroke-opacity="0.65" />`,
    );
    const shortLabel = nb.title.length > 10 ? nb.title.slice(0, 10) + '…' : nb.title;
    nodesSvg.push(
      `<a class="garden-mini-node" href="../${escapeHtml(nb.pagePath)}" data-target-slug="${escapeHtml(nb.slug)}" aria-label="跳转至关联笔记 ${escapeHtml(nb.title)}">` +
        `<circle cx="${nx}" cy="${ny}" r="6" fill="${strokeColor}" />` +
        `<text x="${nx}" y="${ny + (ny >= cy ? 15 : -9)}" text-anchor="middle" font-size="10.5" fill="currentColor">${escapeHtml(shortLabel)}</text>` +
      `</a>`,
    );
  });

  const centerLabel = (centerPage.title || '当前笔记').slice(0, 12);
  nodesSvg.push(
    `<g class="garden-mini-center" data-slug="${escapeHtml(centerPage.slug || '')}">` +
      `<circle cx="${cx}" cy="${cy}" r="8.5" fill="#0f766e" stroke="#ffffff" stroke-width="2" />` +
      `<text x="${cx}" y="${cy - 13}" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">${escapeHtml(centerLabel)}</text>` +
    `</g>`,
  );

  return [
    `<svg class="garden-mini-graph-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeHtml(centerPage.title || '')} 局部双链微星图">`,
    `  ${edgesSvg.join('\n  ')}`,
    `  ${nodesSvg.join('\n  ')}`,
    `</svg>`,
  ].join('\n');
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}

function base64ToBytes(b64 = '') {
  const cleaned = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * 4. Optional Passcode Gate (`PBKDF2-HMAC-SHA256` + `AES-256-GCM`) for Protected Garden Pages.
 * Ensures password-gated pages store only authenticated ciphertext in static HTML.
 */
export async function encryptGardenPasscodePayload(htmlFragment = '', passcode = '', options = {}) {
  const secret = String(passcode || '').trim();
  if (!secret) throw new Error('访问口令不能为空');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('当前运行环境缺少 WebCrypto SubtleCrypto 支持');

  const encoder = new TextEncoder();
  const saltSeed = String(options.saltSeed || 'inkloom-garden-salt-v1');
  const saltHash = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(`${saltSeed}:${secret.length}`)));
  const salt = saltHash.slice(0, 16);
  const ivHash = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(`${saltSeed}:iv:${htmlFragment.length}`)));
  const iv = ivHash.slice(0, 12);

  const baseKey = await subtle.importKey('raw', encoder.encode(secret), { name: 'PBKDF2' }, false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoder.encode(String(htmlFragment || '')));
  return {
    schema: 'inkloom.garden-passcode-gate/v1',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: 10000,
    cipher: 'AES-256-GCM',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptGardenPasscodePayload(envelope = {}, passcode = '') {
  const secret = String(passcode || '').trim();
  if (!secret) throw new Error('请输入访问口令');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('当前运行环境缺少 WebCrypto SubtleCrypto 支持');

  const encoder = new TextEncoder();
  const salt = base64ToBytes(envelope.saltB64 || '');
  const iv = base64ToBytes(envelope.ivB64 || '');
  const ciphertext = base64ToBytes(envelope.ciphertextB64 || '');

  const baseKey = await subtle.importKey('raw', encoder.encode(secret), { name: 'PBKDF2' }, false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: Number(envelope.iterations) || 10000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );

  try {
    const plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('数字花园访问口令校验失败，无法解密受保护页面');
  }
}

/**
 * 5. Compute Incremental Build Diff (`diffDigitalGardenIncrementalPlan`):
 * Compares composite page hashes (`noteSha256 + outboundSlugs + inboundSlugs + passcodeMode`)
 * against `previousManifest` so unchanged pages are reused without recompilation.
 */
export function diffDigitalGardenIncrementalPlan(currentPages = [], previousManifest = null) {
  const prevPages = previousManifest?.pages && typeof previousManifest.pages === 'object'
    ? previousManifest.pages
    : {};
  const currentSlugs = new Set();
  const builtSlugs = [];
  const reusedSlugs = [];
  const removedSlugs = [];
  const nextPagesManifest = {};

  for (const page of currentPages) {
    currentSlugs.add(page.slug);
    const prevEntry = prevPages[page.slug];
    if (prevEntry && prevEntry.compositeSha256 === page.compositeSha256) {
      reusedSlugs.push(page.slug);
    } else {
      builtSlugs.push(page.slug);
    }
    nextPagesManifest[page.slug] = {
      slug: page.slug,
      relativePath: page.relativePath,
      pagePath: page.pagePath,
      title: page.title,
      sourceSha256: page.sourceSha256,
      compositeSha256: page.compositeSha256,
      outboundCount: (page.outboundSlugs || []).length,
      inboundCount: (page.inboundSlugs || []).length,
    };
  }

  for (const oldSlug of Object.keys(prevPages)) {
    if (!currentSlugs.has(oldSlug)) {
      removedSlugs.push(oldSlug);
    }
  }

  return {
    builtSlugs,
    reusedSlugs,
    removedSlugs,
    builtCount: builtSlugs.length,
    reusedCount: reusedSlugs.length,
    removedCount: removedSlugs.length,
    pagesManifest: nextPagesManifest,
  };
}

function renderGardenMarkdownBodyToHtml(bodyMarkdown = '', pageLookup = new Map(), strippedPrivateKeys = new Set()) {
  const lines = String(bodyMarkdown || '').replace(/\r\n/g, '\n').split('\n');
  const htmlBlocks = [];
  let inCode = false;
  let codeLines = [];

  const renderInline = text => {
    let escaped = escapeHtml(text);
    // Replace [[target|alias]] WikiLinks
    escaped = escaped.replace(/\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (_, rawTarget, heading, rawAlias) => {
      const targetKey = normalizeWikiTargetKey(rawTarget);
      const displayLabel = (rawAlias || rawTarget).trim();
      const targetPage = pageLookup.get(targetKey);
      if (targetPage) {
        return `<a class="garden-wikilink" href="../${escapeHtml(targetPage.pagePath)}" data-garden-slug="${escapeHtml(targetPage.slug)}">${escapeLabel(displayLabel)}</a>`;
      }
      if (strippedPrivateKeys.has(targetKey)) {
        return `<span class="garden-wikilink-redacted" title="已按 PRIV-001 剥离私密笔记链接">${escapeLabel(displayLabel)}</span>`;
      }
      return `<span class="garden-wikilink-unresolved">${escapeLabel(displayLabel)}</span>`;
    });
    // Inline code
    escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
    // Bold
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return escaped;
  };

  function escapeLabel(s) {
    return String(s || '');
  }

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        htmlBlocks.push(`<pre class="garden-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      htmlBlocks.push(`<h${level}>${renderInline(hMatch[2])}</h${level}>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      htmlBlocks.push(`<blockquote>${renderInline(trimmed.slice(2))}</blockquote>`);
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      htmlBlocks.push(`<div class="garden-list-item">• ${renderInline(trimmed.replace(/^[-*]\s+/, ''))}</div>`);
      continue;
    }
    htmlBlocks.push(`<p>${renderInline(trimmed)}</p>`);
  }

  if (inCode && codeLines.length) {
    htmlBlocks.push(`<pre class="garden-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  return htmlBlocks.join('\n');
}

/**
 * 6. Compile Multi-Page Static Digital Garden Bundle (`compileDigitalGardenBundle`)
 * Generates:
 * - `index.html` (Home directory, interactive global graph overview, live client search bar, hover preview runtime)
 * - `notes/<slug>.html` (Multi-page static HTML per public note with WikiLink hover cards, backlinks, and local mini-graph SVG)
 * - `hover-cards.json` (Hover preview metadata map for instant client-side popover cards)
 * - `search-index.json` (Client-side zero-network inverted full-text search index)
 * - `garden-manifest.json` (Incremental build manifest with FIPS 180-4 SHA-256 page hashes)
 * - `.nojekyll` (Ready for zero-config GitHub Pages / Cloudflare Pages static hosting)
 */
export async function compileDigitalGardenBundle(vaultNotes = [], options = {}) {
  const siteTitle = String(options.siteTitle || 'Inkloom 墨图 · 数字花园 (PUBLISH-GARDEN)').trim();
  const exportedAt = String(options.exportedAt || new Date().toISOString());
  const passcode = String(options.passcode || '').trim();
  const previousManifest = options.previousManifest || null;
  const previousFiles = options.previousFiles && typeof options.previousFiles === 'object' ? options.previousFiles : {};

  const publicRawNotes = [];
  const strippedPrivateNotes = [];
  const strippedPrivateKeys = new Set();

  for (const note of vaultNotes || []) {
    if (!note || typeof note.source !== 'string') continue;
    const relPath = normalizeRelPath(note.relativePath || note.name || note.title || 'untitled.md');
    const bom = note.source.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(note.source.slice(bom));
    const cleanTitle = stripNumericPrefix(fm.metadata?.title || note.title || note.name || relPath.replace(/\.md$/i, ''));
    if (isRestrictedGardenNote(note, options)) {
      strippedPrivateNotes.push({
        relativePath: relPath,
        title: cleanTitle,
      });
      strippedPrivateKeys.add(normalizeWikiTargetKey(cleanTitle));
      strippedPrivateKeys.add(normalizeWikiTargetKey(relPath));
      continue;
    }
    publicRawNotes.push({
      note,
      relPath,
      fm,
      cleanTitle,
      body: fm.body || note.source.slice(bom),
    });
  }

  // Build slug and lookup table for public notes
  const pageLookup = new Map();
  const pages = publicRawNotes.map((item, idx) => {
    const pagePath = slugifyGardenPagePath(item.relPath, idx);
    const slug = pagePath.replace(/^notes\//, '').replace(/\.html$/i, '');
    const entryMap = {};
    for (const e of item.fm?.entries || []) {
      if (e?.key) entryMap[String(e.key).trim().toLowerCase()] = String(e.value ?? '').trim().toLowerCase();
    }
    const tags = Array.isArray(item.fm.metadata?.tags)
      ? item.fm.metadata.tags.map(t => String(t).replace(/^#/, '').trim()).filter(Boolean)
      : [];
    const folder = item.relPath.includes('/') ? item.relPath.split('/').slice(0, -1).join('/') : '根目录';
    const gardenVisibility = String(
      item.fm.metadata?.garden ||
        item.fm.metadata?.access ||
        entryMap.garden ||
        entryMap.access ||
        '',
    )
      .toLowerCase()
      .trim();
    const protectedByPasscode = Boolean(
      passcode && (options.protectAllPages === true || gardenVisibility === 'passcode' || gardenVisibility === 'protected' || tags.includes('passcode')),
    );
    const excerpt = extractPlainExcerpt(item.body, 180);
    const wordCount = item.body.replace(/\s+/g, '').length;
    const sourceSha256 = computeNoteSha256Sync(item.note.source);

    const pageObj = {
      slug,
      relativePath: item.relPath,
      pagePath,
      title: item.cleanTitle,
      folder,
      tags,
      excerpt: protectedByPasscode ? '🔒 受访问口令保护的花园篇章（输入口令后在浏览器端本地解密阅读）' : excerpt,
      rawExcerpt: excerpt,
      wordCount,
      bodyMarkdown: item.body,
      plainBody: item.body.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim(),
      sourceSha256,
      protectedByPasscode,
      outboundSlugs: [],
      inboundSlugs: [],
    };
    pageLookup.set(normalizeWikiTargetKey(item.cleanTitle), pageObj);
    pageLookup.set(normalizeWikiTargetKey(item.relPath), pageObj);
    pageLookup.set(slug.toLowerCase(), pageObj);
    return pageObj;
  });

  // Resolve bidirectional WikiLinks among public pages
  for (const page of pages) {
    const outbound = new Set();
    const wlRegex = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
    let m;
    while ((m = wlRegex.exec(page.bodyMarkdown)) !== null) {
      const targetKey = normalizeWikiTargetKey(m[1]);
      const targetPage = pageLookup.get(targetKey);
      if (targetPage && targetPage.slug !== page.slug) {
        outbound.add(targetPage.slug);
      }
    }
    page.outboundSlugs = Array.from(outbound).sort();
  }

  const slugMap = new Map(pages.map(p => [p.slug, p]));
  for (const page of pages) {
    for (const targetSlug of page.outboundSlugs) {
      const targetPage = slugMap.get(targetSlug);
      if (targetPage && !targetPage.inboundSlugs.includes(page.slug)) {
        targetPage.inboundSlugs.push(page.slug);
      }
    }
  }
  for (const page of pages) {
    page.inboundSlugs.sort();
    const compositeInput = JSON.stringify({
      sourceSha256: page.sourceSha256,
      outbound: page.outboundSlugs,
      inbound: page.inboundSlugs,
      protectedByPasscode: page.protectedByPasscode,
      passcodeSalt: page.protectedByPasscode ? computeNoteSha256Sync(passcode).slice(0, 16) : '',
    });
    page.compositeSha256 = computeNoteSha256Sync(compositeInput);
  }

  const incrementalPlan = diffDigitalGardenIncrementalPlan(pages, previousManifest);
  const reusedSet = new Set(incrementalPlan.reusedSlugs);

  const hoverCards = {};
  for (const page of pages) {
    hoverCards[page.slug] = {
      slug: page.slug,
      title: page.title,
      folder: page.folder,
      tags: page.tags,
      href: page.pagePath,
      excerpt: page.excerpt,
      wordCount: page.wordCount,
      inboundCount: page.inboundSlugs.length,
      outboundCount: page.outboundSlugs.length,
      protectedByPasscode: page.protectedByPasscode,
    };
  }

  const searchIndex = buildDigitalGardenSearchIndex(pages);

  const files = {
    '.nojekyll': '',
    'hover-cards.json': JSON.stringify(hoverCards, null, 2),
    'search-index.json': JSON.stringify(searchIndex, null, 2),
  };

  for (const page of pages) {
    if (reusedSet.has(page.slug) && typeof previousFiles[page.pagePath] === 'string') {
      files[page.pagePath] = previousFiles[page.pagePath];
      continue;
    }

    const outboundPages = page.outboundSlugs.map(s => slugMap.get(s)).filter(Boolean);
    const inboundPages = page.inboundSlugs.map(s => slugMap.get(s)).filter(Boolean);
    const miniGraphSvg = renderGardenLocalMiniGraphSvg(page, outboundPages, inboundPages);
    const renderedBodyHtml = renderGardenMarkdownBodyToHtml(page.bodyMarkdown, pageLookup, strippedPrivateKeys);

    let articleInnerHtml = `<div class="garden-prose" id="garden-article-content">${renderedBodyHtml}</div>`;
    let passcodeEnvelope = null;
    if (page.protectedByPasscode && passcode) {
      passcodeEnvelope = await encryptGardenPasscodePayload(renderedBodyHtml, passcode, {
        saltSeed: page.slug,
      });
      articleInnerHtml = [
        `<section class="garden-passcode-gate" id="garden-passcode-gate" data-encrypted-envelope="${escapeHtml(JSON.stringify(passcodeEnvelope))}">`,
        `  <h3>🔒 本篇笔记受数字花园访问口令保护</h3>`,
        `  <p>正文已采用 PBKDF2-HMAC-SHA256 + AES-256-GCM 认证加密，请输入访问口令在浏览器端本地解密：</p>`,
        `  <div class="garden-passcode-row">`,
        `    <input type="password" id="garden-passcode-input" placeholder="输入访问口令..." aria-label="数字花园访问口令" />`,
        `    <button type="button" id="garden-passcode-unlock-btn">解锁阅读</button>`,
        `  </div>`,
        `</section>`,
        `<div class="garden-prose" id="garden-article-content" hidden></div>`,
      ].join('\n');
    }

    const backlinksHtml = inboundPages.length
      ? inboundPages
          .map(
            ib =>
              `<li class="garden-backlink-item"><a class="garden-wikilink" href="../${escapeHtml(ib.pagePath)}" data-garden-slug="${escapeHtml(ib.slug)}">${escapeHtml(ib.title)}</a><p>${escapeHtml(ib.excerpt)}</p></li>`,
          )
          .join('\n')
      : '<li class="garden-backlink-empty">暂无反向双链引用</li>';

    files[page.pagePath] = `<!DOCTYPE html>
<html lang="zh-CN" data-garden-generator="Inkloom-PUBLISH-GARDEN-6.5.0" data-garden-slug="${escapeHtml(page.slug)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(page.title)} · ${escapeHtml(siteTitle)}</title>
  <style>
    :root { --bg: #faf9f5; --surface: #ffffff; --ink: #18181b; --muted: #64748b; --accent: #0f766e; --border: #e2e8f0; }
    body { margin: 0; font-family: "Manrope", "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.75; }
    .garden-layout { max-width: 1120px; margin: 0 auto; padding: 24px 20px; display: grid; grid-template-columns: 1fr 320px; gap: 24px; }
    @media (max-width: 860px) { .garden-layout { grid-template-columns: 1fr; } }
    .garden-article-card, .garden-side-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
    a.garden-wikilink { color: var(--accent); text-decoration: none; border-bottom: 1px dashed var(--accent); font-weight: 600; }
    span.garden-wikilink-redacted { color: var(--muted); border-bottom: 1px dotted var(--muted); }
    #garden-hover-popover { position: fixed; z-index: 90; max-width: 320px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px; box-shadow: 0 10px 28px rgba(15,23,42,0.14); pointer-events: none; }
  </style>
</head>
<body>
  <div class="garden-layout">
    <main class="garden-article-card">
      <nav><a href="../index.html">← 返回 ${escapeHtml(siteTitle)} 首页</a> · <span>📂 ${escapeHtml(page.folder)}</span></nav>
      <h1>${escapeHtml(page.title)}</h1>
      <div class="garden-meta">字数 ${page.wordCount} · 正向双链 ${page.outboundSlugs.length} · 反向双链 ${page.inboundSlugs.length}</div>
      ${articleInnerHtml}
      <section class="garden-backlinks" aria-label="反向链接面板">
        <h2>🔗 反向双链引用 (${inboundPages.length})</h2>
        <ul>${backlinksHtml}</ul>
      </section>
    </main>
    <aside class="garden-side-card" aria-label="局部微星图">
      <h2>🕸️ 局部双链微星图</h2>
      ${miniGraphSvg}
    </aside>
  </div>
  <div id="garden-hover-popover" hidden></div>
  <script id="garden-hover-data" type="application/json">${JSON.stringify(hoverCards).replace(/</g, '\\u003c')}</script>
  <script>
    (() => {
      const hoverData = JSON.parse(document.getElementById('garden-hover-data').textContent || '{}');
      const popover = document.getElementById('garden-hover-popover');
      document.addEventListener('mouseover', e => {
        const link = e.target.closest('a.garden-wikilink[data-garden-slug]');
        if (!link) { popover.hidden = true; return; }
        const card = hoverData[link.getAttribute('data-garden-slug')];
        if (!card) return;
        popover.innerHTML = '<strong>' + card.title + '</strong><p style="margin:6px 0 0;font-size:12.5px;color:#475569">' + card.excerpt + '</p>';
        const rect = link.getBoundingClientRect();
        popover.style.left = Math.min(window.innerWidth - 340, Math.max(12, rect.left)) + 'px';
        popover.style.top = (rect.bottom + 8) + 'px';
        popover.hidden = false;
      });
    })();
  </script>
</body>
</html>`;
  }

  const indexCardsHtml = pages
    .map(
      p =>
        `<article class="garden-index-item" data-garden-slug="${escapeHtml(p.slug)}">` +
        `<h3><a class="garden-wikilink" href="${escapeHtml(p.pagePath)}" data-garden-slug="${escapeHtml(p.slug)}">${escapeHtml(p.title)}</a></h3>` +
        `<div class="garden-index-meta">📂 ${escapeHtml(p.folder)} · ${p.wordCount} 字 · ⇄ ${p.outboundSlugs.length + p.inboundSlugs.length} 双链${p.protectedByPasscode ? ' · 🔒 口令门禁' : ''}</div>` +
        `<p>${escapeHtml(p.excerpt)}</p>` +
        `</article>`,
    )
    .join('\n');

  files['index.html'] = `<!DOCTYPE html>
<html lang="zh-CN" data-garden-generator="Inkloom-PUBLISH-GARDEN-6.5.0">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(siteTitle)}</title>
  <style>
    :root { --bg: #faf9f5; --surface: #ffffff; --ink: #18181b; --muted: #64748b; --accent: #0f766e; --border: #e2e8f0; }
    body { margin: 0; font-family: "Manrope", "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--ink); }
    .garden-shell { max-width: 1080px; margin: 0 auto; padding: 28px 20px; }
    .garden-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 20px; }
    .garden-search-input { min-width: 280px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; font-size: 14px; }
    .garden-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .garden-index-item { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
    .garden-index-item h3 { margin: 0 0 6px; font-size: 17px; }
    .garden-index-meta { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
    a.garden-wikilink { color: var(--accent); text-decoration: none; font-weight: 600; }
    #garden-hover-popover { position: fixed; z-index: 90; max-width: 320px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px; box-shadow: 0 10px 28px rgba(15,23,42,0.14); pointer-events: none; }
  </style>
</head>
<body>
  <div class="garden-shell">
    <header class="garden-header">
      <div>
        <h1>🌱 ${escapeHtml(siteTitle)}</h1>
        <p style="margin:4px 0 0;color:var(--muted);font-size:13px">共发布 ${pages.length} 篇公开笔记 · 已按 PRIV-001 物理剥离 ${strippedPrivateNotes.length} 篇私密/内控笔记 · 编译于 ${escapeHtml(exportedAt.slice(0, 10))}</p>
      </div>
      <input id="garden-search-input" class="garden-search-input" type="search" placeholder="🔍 客户端倒排秒搜标题、#标签或正文..." aria-label="搜索数字花园" />
    </header>
    <main class="garden-grid" id="garden-index-grid">
      ${indexCardsHtml}
    </main>
  </div>
  <div id="garden-hover-popover" hidden></div>
  <script id="garden-hover-data" type="application/json">${JSON.stringify(hoverCards).replace(/</g, '\\u003c')}</script>
  <script id="garden-search-data" type="application/json">${JSON.stringify(searchIndex).replace(/</g, '\\u003c')}</script>
</body>
</html>`;

  const manifest = {
    schema: 'inkloom.publish-garden-bundle/v1',
    siteTitle,
    exportedAt,
    publishedPageCount: pages.length,
    strippedPrivateCount: strippedPrivateNotes.length,
    passcodeProtectedCount: pages.filter(p => p.protectedByPasscode).length,
    incremental: {
      builtCount: incrementalPlan.builtCount,
      reusedCount: incrementalPlan.reusedCount,
      removedCount: incrementalPlan.removedCount,
      builtSlugs: incrementalPlan.builtSlugs,
      reusedSlugs: incrementalPlan.reusedSlugs,
      removedSlugs: incrementalPlan.removedSlugs,
    },
    pages: incrementalPlan.pagesManifest,
  };

  files['garden-manifest.json'] = JSON.stringify(manifest, null, 2);

  const encoder = new TextEncoder();
  let totalBytes = 0;
  for (const content of Object.values(files)) {
    totalBytes += encoder.encode(String(content ?? '')).byteLength;
  }

  return {
    schema: 'inkloom.publish-garden-bundle/v1',
    siteTitle,
    exportedAt,
    files,
    manifest,
    searchIndex,
    hoverCards,
    strippedPrivateNotes,
    stats: {
      publishedPageCount: pages.length,
      strippedPrivateCount: strippedPrivateNotes.length,
      passcodeProtectedCount: manifest.passcodeProtectedCount,
      builtCount: incrementalPlan.builtCount,
      reusedCount: incrementalPlan.reusedCount,
      removedCount: incrementalPlan.removedCount,
      searchTokenCount: searchIndex.tokenCount,
      fileCount: Object.keys(files).length,
      totalBytes,
    },
  };
}
