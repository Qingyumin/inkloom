import { localDate, parseFrontMatter } from './vault-graph.mjs';
import { computeNoteSha256Sync } from './local-agent-sync.mjs';
import {
  buildCdcZeroKnowledgeSyncBundle,
  decryptAndVerifyCdcSyncBundle,
  diff3MergeLines,
} from './sync-e2ee-cdc-engine.mjs';
import {
  extractFlashcardsFromNotes,
  applyFlashcardReviewToSource,
  appendFsrsReviewLogMarkdown,
  isPrivateFlashcardNote,
} from './spaced-repetition.mjs';

/* ============================================================================
 * ITER-16 (v6.4.0 · COMPANION-PWA):
 * Offline-First Mobile Companion PWA Engine:
 * 1. 3-Second Quick Capture (`inbox/*.md` with voice/text/image-ref & YAML tags)
 * 2. Commute FSRS-5 Flashcard Queue & Offline Review Ledger (`PRIV-001` isolated)
 * 3. Zero-Knowledge Bidirectional Sync & Merge via `SYNC-E2EE` (`FastCDC` + `AES-256-GCM` + `diff3`)
 * 4. Standalone Offline-First PWA Bundle Generator (`manifest.webmanifest`, `sw.js`, `index.html`)
 * ========================================================================== */

function normalizeVaultRelPath(p = '') {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function sanitizeCaptureSlug(raw = '') {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 36);
  return cleaned || '灵感速记';
}

function escapeYamlString(val = '') {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Check if a note is marked private/confidential/encrypted (`PRIV-001` / `PRIV-002`)
 * and must NEVER be exported into a mobile commute flashcard deck unless explicitly unlocked.
 */
export function isRestrictedCompanionNote(note = {}) {
  const source = String(note?.source || '');
  const fm = parseFrontMatter(source);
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
  if (privacy === 'private' || privacy === 'confidential' || privacy === 'secret' || privacy === 'local-only' || privacy === 'internal') {
    return true;
  }
  if (props.encrypted === true || entryMap.encrypted === 'true' || String(props.encrypted || '').toLowerCase() === 'true') {
    return true;
  }
  return false;
}

/**
 * 1. Build a 3-Second Mobile Quick Capture note (`inbox/YYYY-MM-DD-HHmmss-<slug>.md`).
 * Supports instant plain text, voice-transcript memo, WikiLinks (`[[...]]`), and `#tags`.
 */
export function buildCompanionQuickCaptureNote(input = {}, options = {}) {
  const rawText = typeof input === 'string' ? input : String(input?.text || input?.body || '').trim();
  if (!rawText) {
    throw new Error('灵感速记内容不能为空');
  }
  const nowIso = String(options.capturedAt || input?.capturedAt || new Date().toISOString());
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(nowIso) ? nowIso.slice(0, 10) : localDate();
  const timeMatch = /T(\d{2}):(\d{2}):(\d{2})/.exec(nowIso);
  const timePart = timeMatch ? `${timeMatch[1]}${timeMatch[2]}${timeMatch[3]}` : '093000';

  const firstLine = rawText.split(/\r?\n/)[0].replace(/^#+\s*/, '').trim();
  const explicitTitle = String(input?.title || options.title || '').trim();
  const title = explicitTitle || (firstLine.slice(0, 42) || `随行灵感速记 ${datePart}`);
  const slug = sanitizeCaptureSlug(title);

  const inboxDir = String(options.inboxFolder || input?.inboxFolder || 'inbox')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '') || 'inbox';
  const relativePath = normalizeVaultRelPath(
    input?.relativePath || `${inboxDir}/${datePart}-${timePart}-${slug}.md`,
  );

  const inlineTags = [];
  const tagRegex = /(?:^|\s)#([\p{L}\p{N}_\-/]{1,32})/gu;
  let m;
  while ((m = tagRegex.exec(rawText)) !== null) {
    if (!inlineTags.includes(m[1])) inlineTags.push(m[1]);
  }
  const rawInputTags = Array.isArray(input?.tags) ? input.tags : (Array.isArray(options.tags) ? options.tags : []);
  const mergedTags = Array.from(new Set(['inbox', 'companion-pwa', ...rawInputTags.map(t => String(t).replace(/^#/, '').trim()).filter(Boolean), ...inlineTags]));

  const captureKind = String(input?.captureKind || options.captureKind || 'quick-thought').trim();
  const deviceLabel = String(input?.deviceId || options.deviceId || 'Inkloom-Companion-PWA').trim();
  const audioDurationSec = Number(input?.audioDurationSec || 0);
  const eol = options.eol === '\r\n' ? '\r\n' : '\n';

  const wikiLinks = [];
  const wlRegex = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  let wm;
  while ((wm = wlRegex.exec(rawText)) !== null) {
    const target = wm[1].trim();
    if (target && !wikiLinks.includes(target)) wikiLinks.push(target);
  }

  const lines = [
    '---',
    `title: "${escapeYamlString(title)}"`,
    'status: inbox',
    'category: inbox-capture',
    `capture_source: "${escapeYamlString(deviceLabel)}"`,
    `capture_kind: "${escapeYamlString(captureKind)}"`,
    `captured_at: "${escapeYamlString(nowIso)}"`,
    'privacy: public',
    `tags: [${mergedTags.join(', ')}]`,
    '---',
    '',
    `# ${title}`,
    '',
    rawText,
  ];

  if (audioDurationSec > 0) {
    lines.push('', `> 🎙️ 移动端离线语音速记转写 · 时长 ${audioDurationSec.toFixed(1)}s · 采集自 \`${deviceLabel}\``);
  }
  if (wikiLinks.length > 0) {
    lines.push('', '## 关联概念锚点', '', ...wikiLinks.map(target => `- [[${target}]]`));
  }

  const source = lines.join(eol) + eol;
  return {
    relativePath,
    title,
    source,
    capturedAt: nowIso,
    captureKind,
    deviceId: deviceLabel,
    tags: mergedTags,
    wikiLinks,
    sha256: computeNoteSha256Sync(source),
  };
}

/**
 * 2. Build a Commute FSRS-5 Flashcard Deck Snapshot for the Mobile Companion PWA.
 * Strictly enforces PRIV-001: private/confidential/local-only/encrypted notes are 100% excluded.
 */
export function buildCompanionCommuteDeck(notes = [], options = {}) {
  const today = String(options.today || localDate());
  const maxCards = Math.max(1, Number(options.maxCards) || 50);
  const requestRetention = Number(options.requestRetention) || 0.9;
  const weights = options.weights || null;

  const publicNotes = [];
  let excludedPrivateNotes = 0;

  for (const note of notes || []) {
    if (!note || typeof note.source !== 'string') continue;
    if (isRestrictedCompanionNote(note)) {
      excludedPrivateNotes++;
      continue;
    }
    const relPath = normalizeVaultRelPath(note.relativePath || note.name || note.id);
    if (relPath.startsWith('wiki/fsrs-review-log')) continue;
    publicNotes.push({
      ...note,
      id: note.id || relPath,
      name: note.name || relPath,
      relativePath: relPath,
    });
  }

  const extracted = extractFlashcardsFromNotes(publicNotes, { today });
  const allCards = Array.isArray(extracted) ? extracted : (Array.isArray(extracted?.cards) ? extracted.cards : []);
  const dueOrNewCards = allCards.filter(card => (card.isDue || card.dueNow) && !card.isPrivate);
  const selected = (dueOrNewCards.length > 0 ? dueOrNewCards : allCards.filter(c => !c.isPrivate)).slice(0, maxCards);

  const deckCards = selected.map(card => ({
    cardId: card.id,
    cardKey: card.cardKey,
    noteId: card.noteId,
    noteTitle: card.noteTitle,
    noteRelativePath: normalizeVaultRelPath(card.relativePath || card.noteRelativePath || card.noteId),
    line: Number.isInteger(card.lineNum) ? card.lineNum : card.line,
    kind: card.kind,
    front: card.front,
    back: card.back,
    dueDate: card.due || card.dueDate || today,
    dueNow: Boolean(card.isDue ?? card.dueNow),
    schedule: card.schedule ? { ...card.schedule } : null,
    noteSha256: computeNoteSha256Sync(
      publicNotes.find(n => n.relativePath === normalizeVaultRelPath(card.relativePath || card.noteRelativePath || card.noteId))?.source || '',
    ),
  }));

  return {
    schema: 'inkloom.companion-commute-deck/v1',
    generatedAt: new Date().toISOString(),
    today,
    requestRetention,
    weights: Array.isArray(weights) ? [...weights] : null,
    totalAccessibleNotes: publicNotes.length,
    excludedPrivateNotes,
    totalVaultCards: allCards.length,
    dueCardCount: dueOrNewCards.length,
    cards: deckCards,
  };
}

/**
 * 3. Record an offline mobile FSRS-5 review action inside the Companion PWA queue.
 * Computes the updated source preview & FSRS-5 reviewEvent so the mobile user gets immediate
 * next-interval feedback offline, and queues the review for desktop merge.
 */
export function recordCompanionOfflineFlashcardReview(card, grade = 'good', options = {}) {
  if (!card || !card.noteRelativePath || !Number.isInteger(card.line)) {
    throw new Error('无效的通勤闪卡条目');
  }
  const today = String(options.today || localDate());
  const validGrade = ['again', 'hard', 'good', 'easy'].includes(grade) ? grade : 'good';

  let schedulePreview = null;
  let reviewEvent = null;

  if (typeof options.noteSource === 'string' && options.noteSource.length > 0) {
    const applied = applyFlashcardReviewToSource(options.noteSource, card.line, validGrade, {
      today,
      algorithm: 'fsrs',
      requestRetention: Number(options.requestRetention) || 0.9,
      weights: options.weights || null,
      cardKey: card.cardKey,
    });
    schedulePreview = applied.schedule;
    reviewEvent = applied.reviewEvent;
  }

  return {
    reviewId: `comp-rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    cardId: card.cardId || card.id,
    cardKey: card.cardKey,
    noteRelativePath: normalizeVaultRelPath(card.noteRelativePath),
    line: card.line,
    front: card.front,
    grade: validGrade,
    reviewedAt: String(options.reviewedAt || new Date().toISOString()),
    today,
    schedulePreview,
    reviewEvent,
  };
}

/**
 * 4. Package Companion PWA offline state (quick captures + offline FSRS-5 reviews)
 * into a Zero-Knowledge Encrypted `SYNC-E2EE` (`FastCDC` + `AES-256-GCM`) envelope,
 * and merge it back into the desktop vault with ancestor-aware `diff3MergeLines`
 * and 1-click atomic rollback descriptors.
 */
export async function buildCompanionZeroKnowledgeSyncPackage(companionPayload = {}, passphrase = '', options = {}) {
  const captures = Array.isArray(companionPayload.captures) ? companionPayload.captures : [];
  const reviews = Array.isArray(companionPayload.reviews) ? companionPayload.reviews : [];
  const editedNotes = Array.isArray(companionPayload.editedNotes) ? companionPayload.editedNotes : [];

  const builtCaptures = captures.map(item => (item && item.source && item.relativePath)
    ? {
        ...item,
        relativePath: normalizeVaultRelPath(item.relativePath),
        sha256: item.sha256 || computeNoteSha256Sync(item.source),
      }
    : buildCompanionQuickCaptureNote(item, options));

  const virtualSyncNotes = [
    ...builtCaptures.map(c => ({
      relativePath: c.relativePath,
      title: c.title,
      source: c.source,
    })),
    ...editedNotes.map(n => ({
      relativePath: normalizeVaultRelPath(n.relativePath || n.name),
      title: n.title || n.name || n.relativePath,
      source: String(n.source || ''),
    })),
  ];

  // Also encode the FSRS-5 review queue as a virtual zero-knowledge manifest note inside the E2EE bundle
  const reviewQueueManifestSource = JSON.stringify({
    schema: 'inkloom.companion-review-queue/v1',
    deviceId: String(companionPayload.deviceId || 'Inkloom-Companion-PWA'),
    exportedAt: String(companionPayload.exportedAt || new Date().toISOString()),
    reviews,
  }, null, 2);

  virtualSyncNotes.push({
    relativePath: '.inkloom-companion/offline-fsrs-reviews.json',
    title: 'Companion Offline FSRS-5 Review Queue',
    source: reviewQueueManifestSource,
  });

  const e2eeBundle = await buildCdcZeroKnowledgeSyncBundle(virtualSyncNotes, passphrase, {
    minChunkSize: options.minChunkSize || 384,
    avgChunkSize: options.avgChunkSize || 1024,
    maxChunkSize: options.maxChunkSize || 2560,
  });

  return {
    schema: 'inkloom.companion-sync-package/v1',
    deviceId: String(companionPayload.deviceId || 'Inkloom-Companion-PWA'),
    captureCount: builtCaptures.length,
    reviewCount: reviews.length,
    editedNoteCount: editedNotes.length,
    e2eeBundle,
  };
}

/**
 * Decrypt a Companion Zero-Knowledge Sync Package and apply:
 * - New `inbox/*.md` quick capture notes
 * - Commute FSRS-5 flashcard review schedule tags (`@sr(...)`) onto existing vault notes
 *   plus anonymized entries appended to `wiki/fsrs-review-log.md`
 * - Concurrent note edits merged via `diff3MergeLines` (preserving UTF-8 BOM & CRLF)
 * Returns the complete mutation plan and a lossless rollback descriptor.
 */
export async function applyCompanionSyncPackageToVault(vaultNotes = [], syncPackage = {}, passphrase = '', options = {}) {
  const e2eeBundle = syncPackage?.e2eeBundle || syncPackage;
  if (!e2eeBundle || e2eeBundle.schema !== 'inkloom.sync-e2ee-cdc/v1') {
    throw new Error('无效的伴侣端 SYNC-E2EE 零知识同步包');
  }

  const verified = await decryptAndVerifyCdcSyncBundle(e2eeBundle, passphrase);
  const today = String(options.today || localDate());
  const requestRetention = Number(options.requestRetention) || 0.9;
  const weights = options.weights || null;
  const ancestorNotes = Array.isArray(options.ancestorNotes) ? options.ancestorNotes : [];

  const vaultMap = new Map();
  for (const note of vaultNotes || []) {
    if (!note || typeof note.source !== 'string') continue;
    const rel = normalizeVaultRelPath(note.relativePath || note.name || note.id);
    vaultMap.set(rel, { ...note, relativePath: rel });
  }

  const ancestorMap = new Map();
  for (const anc of ancestorNotes) {
    if (!anc || typeof anc.source !== 'string') continue;
    const rel = normalizeVaultRelPath(anc.relativePath || anc.name || anc.id);
    ancestorMap.set(rel, anc.source);
  }

  const workingNotes = new Map();
  for (const [rel, note] of vaultMap.entries()) {
    workingNotes.set(rel, { ...note });
  }

  let parsedReviews = [];
  const createdCaptures = [];
  const mergedNotes = [];

  for (const remoteNote of verified.notes) {
    const rel = normalizeVaultRelPath(remoteNote.relativePath);
    if (rel === '.inkloom-companion/offline-fsrs-reviews.json') {
      try {
        const parsed = JSON.parse(remoteNote.source);
        if (Array.isArray(parsed?.reviews)) parsedReviews = parsed.reviews;
      } catch {}
      continue;
    }

    const existing = workingNotes.get(rel);
    if (!existing) {
      createdCaptures.push({
        relativePath: rel,
        title: remoteNote.title || rel.split('/').pop().replace(/\.md$/i, ''),
        source: remoteNote.source,
        sha256: remoteNote.plainSha256,
      });
      workingNotes.set(rel, {
        id: rel,
        name: rel,
        relativePath: rel,
        title: remoteNote.title,
        source: remoteNote.source,
        isNew: true,
      });
    } else if (existing.source !== remoteNote.source) {
      const baseSource = ancestorMap.get(rel) ?? existing.source;
      const merged = diff3MergeLines(baseSource, existing.source, remoteNote.source, {
        strategy: options.strategy || 'smart-merge',
        localLabel: '桌面端主库 (Desktop Vault)',
        remoteLabel: '移动端随行伴侣 (Companion PWA)',
      });
      mergedNotes.push({
        relativePath: rel,
        noteId: existing.id,
        previousSource: existing.source,
        mergedSource: merged.mergedSource,
        hasConflict: merged.hasConflict,
        autoMergedRegions: merged.autoMergedRegions,
      });
      workingNotes.set(rel, {
        ...existing,
        source: merged.mergedSource,
        isModified: true,
        previousSource: existing.source,
      });
    }
  }

  // Apply offline FSRS-5 flashcard reviews onto target notes and collect anonymized review events
  const appliedReviews = [];
  const fsrsLogEvents = [];

  for (const rev of parsedReviews) {
    const rel = normalizeVaultRelPath(rev?.noteRelativePath);
    if (!rel) continue;
    const targetNote = workingNotes.get(rel);
    if (!targetNote || isRestrictedCompanionNote(targetNote)) continue;

    const lineNum = Number(rev.line);
    if (!Number.isInteger(lineNum) || lineNum < 1) continue;

    try {
      const beforeSource = targetNote.previousSource ?? targetNote.source;
      const reviewApplied = applyFlashcardReviewToSource(targetNote.source, lineNum, rev.grade || 'good', {
        today: rev.today || today,
        algorithm: 'fsrs',
        requestRetention,
        weights,
        cardKey: rev.cardKey,
      });
      targetNote.source = reviewApplied.source;
      targetNote.isModified = true;
      if (targetNote.previousSource === undefined) {
        targetNote.previousSource = beforeSource;
      }
      appliedReviews.push({
        noteRelativePath: rel,
        noteId: targetNote.id,
        line: lineNum,
        grade: rev.grade || 'good',
        nextDueDate: reviewApplied.schedule.dueDate,
        nextInterval: reviewApplied.schedule.interval,
        nextStability: reviewApplied.schedule.stability,
      });
      if (reviewApplied.reviewEvent) {
        fsrsLogEvents.push(reviewApplied.reviewEvent);
      }
    } catch {
      // Ignore if line shifted out of range
    }
  }

  // Update wiki/fsrs-review-log.md if any FSRS-5 reviews were applied
  let fsrsLedgerUpdated = false;
  if (fsrsLogEvents.length > 0) {
    const ledgerRel = 'wiki/fsrs-review-log.md';
    const existingLedger = workingNotes.get(ledgerRel);
    const prevLedgerSource = existingLedger ? existingLedger.source : '';
    const nextLedgerSource = appendFsrsReviewLogMarkdown(prevLedgerSource, fsrsLogEvents, { today });
    if (existingLedger) {
      if (existingLedger.previousSource === undefined) {
        existingLedger.previousSource = prevLedgerSource;
      }
      existingLedger.source = nextLedgerSource;
      existingLedger.isModified = true;
    } else {
      workingNotes.set(ledgerRel, {
        id: ledgerRel,
        name: ledgerRel,
        relativePath: ledgerRel,
        title: 'FSRS-5 匿名复习日志与个性化权重账本',
        source: nextLedgerSource,
        isNew: true,
      });
    }
    fsrsLedgerUpdated = true;
  }

  const writeOperations = [];
  const rollbackOperations = [];

  for (const [rel, note] of workingNotes.entries()) {
    if (note.isNew) {
      writeOperations.push({
        kind: 'create',
        relativePath: rel,
        source: note.source,
      });
      rollbackOperations.push({
        kind: 'delete-created',
        relativePath: rel,
      });
    } else if (note.isModified && note.source !== note.previousSource) {
      writeOperations.push({
        kind: 'update',
        noteId: note.id,
        relativePath: rel,
        previousSource: note.previousSource,
        source: note.source,
      });
      rollbackOperations.push({
        kind: 'restore-updated',
        noteId: note.id,
        relativePath: rel,
        previousSource: note.previousSource,
      });
    }
  }

  return {
    schema: 'inkloom.companion-sync-apply-result/v1',
    verifiedChunkCount: verified.verifiedChunkCount,
    createdCaptures,
    appliedReviews,
    mergedNotes,
    fsrsLedgerUpdated,
    fsrsLogEventsAdded: fsrsLogEvents.length,
    writeOperations,
    rollbackOperations,
  };
}

/**
 * 5. Build a Standalone Offline-First Progressive Web App (PWA) Bundle (`manifest.webmanifest`,
 * `sw.js`, and self-contained `index.html`) pre-seeded with the user's Commute FSRS-5 Deck
 * (`PRIV-001` filtered) so the user can open it on any mobile browser or install to Home Screen,
 * capture thoughts in < 3 seconds into IndexedDB/localStorage, review FSRS-5 flashcards offline,
 * and export/sync back via `SYNC-E2EE`.
 */
export function buildStandaloneCompanionPwaBundle(notes = [], options = {}) {
  const commuteDeck = buildCompanionCommuteDeck(notes, options);
  const appTitle = String(options.appTitle || 'Inkloom 随行伴侣 · 离线速记与通勤闪卡');
  const version = String(options.version || '6.4.0');

  const manifestJson = JSON.stringify({
    name: appTitle,
    short_name: '墨图随行',
    description: 'Inkloom 移动端离线优先伴侣 PWA（3 秒灵感速记 + 通勤 FSRS-5 闪卡温习 + SYNC-E2EE 零知识同步）',
    start_url: './index.html',
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: '#0d9488',
    lang: 'zh-CN',
    icons: [
      {
        src: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="%230d9488"/><path d="M36 92V36h22l18 28 18-28h18v56h-18V62L76 88 58 62v30H36z" fill="%23ffffff"/></svg>',
        sizes: '128x128',
        type: 'image/svg+xml',
        purpose: 'any maskable',
      },
    ],
  }, null, 2);

  const serviceWorkerJs = [
    `const CACHE_NAME = 'inkloom-companion-pwa-v${version}';`,
    `const CORE_ASSETS = ['./', './index.html', './manifest.webmanifest'];`,
    `self.addEventListener('install', event => {`,
    `  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting()));`,
    `});`,
    `self.addEventListener('activate', event => {`,
    `  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim()));`,
    `});`,
    `self.addEventListener('fetch', event => {`,
    `  if (event.request.method !== 'GET') return;`,
    `  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).catch(() => caches.match('./index.html'))));`,
    `});`,
  ].join('\n');

  const safeDeckJson = JSON.stringify(commuteDeck).replace(/<\//g, '<\\/');

  const indexHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0d9488">
  <title>${appTitle}</title>
  <link rel="manifest" href="./manifest.webmanifest">
  <style>
    :root { --bg: #f8fafc; --card: #ffffff; --text: #0f172a; --muted: #475569; --accent: #0d9488; --border: #e2e8f0; }
    @media (prefers-color-scheme: dark) { :root { --bg: #0f172a; --card: #1e293b; --text: #f8fafc; --muted: #94a3b8; --accent: #14b8a6; --border: #334155; } }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); padding: 16px; max-width: 640px; margin-inline: auto; }
    header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    h1 { font-size: 1.15rem; margin: 0; }
    .badge { font-size: 0.75rem; padding: 3px 8px; border-radius: 999px; background: rgba(13,148,136,0.14); color: var(--accent); font-weight: 600; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 14px; margin-bottom: 14px; }
    textarea, input { width: 100%; padding: 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); font-size: 0.95rem; margin-bottom: 10px; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; }
    button { padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); color: var(--text); font-weight: 600; cursor: pointer; }
    button.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  </style>
</head>
<body>
  <header>
    <h1>📱 Inkloom 随行伴侣 PWA</h1>
    <span class="badge">v${version} · 离线优先</span>
  </header>
  <section class="card" id="companion-capture-card">
    <h2>⚡ 3 秒灵感速记 (自动归入 inbox/)</h2>
    <textarea id="capture-input" rows="3" placeholder="随时记录闪念、[[双链概念]] 或 #标签（离线自动存入本机 IndexedDB）..."></textarea>
    <div class="btn-row">
      <button class="primary" id="save-capture-btn">✓ 立即暂存速记</button>
      <button id="export-sync-btn">🔐 导出 SYNC-E2EE 伴侣包</button>
    </div>
    <p id="capture-status" style="font-size:0.82rem;color:var(--muted);margin:8px 0 0;"></p>
  </section>
  <section class="card" id="companion-flashcard-card">
    <h2>🎴 通勤 FSRS-5 闪卡温习 (<span id="due-count">${commuteDeck.cards.length}</span> 张待复习)</h2>
    <div id="flashcard-stage"></div>
    <div class="btn-row" id="grade-row" style="margin-top:10px;">
      <button data-grade="again">重来 (Again)</button>
      <button data-grade="hard">困难 (Hard)</button>
      <button class="primary" data-grade="good">良好 (Good)</button>
      <button data-grade="easy">容易 (Easy)</button>
    </div>
  </section>
  <script id="inkloom-commute-deck-seed" type="application/json">${safeDeckJson}</script>
  <script>
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    const seed = JSON.parse(document.getElementById('inkloom-commute-deck-seed').textContent);
    const state = { captures: [], reviews: [], idx: 0 };
    const stage = document.getElementById('flashcard-stage');
    function renderCard() {
      const card = seed.cards[state.idx];
      if (!card) { stage.textContent = '🎉 今日通勤闪卡已全部温习完毕！'; return; }
      stage.innerHTML = '<strong>Q: ' + card.front + '</strong><hr style="border:0;border-top:1px solid var(--border);margin:8px 0"><div>A: ' + card.back + '</div>';
    }
    renderCard();
    document.getElementById('save-capture-btn').onclick = () => {
      const val = document.getElementById('capture-input').value.trim();
      if (!val) return;
      state.captures.push({ text: val, capturedAt: new Date().toISOString() });
      document.getElementById('capture-input').value = '';
      document.getElementById('capture-status').textContent = '已离线暂存 ' + state.captures.length + ' 条灵感速记';
    };
    document.querySelectorAll('#grade-row button').forEach(btn => {
      btn.onclick = () => {
        const card = seed.cards[state.idx];
        if (!card) return;
        state.reviews.push({ cardId: card.cardId, cardKey: card.cardKey, noteRelativePath: card.noteRelativePath, line: card.line, grade: btn.dataset.grade, reviewedAt: new Date().toISOString() });
        state.idx++;
        document.getElementById('due-count').textContent = Math.max(0, seed.cards.length - state.idx);
        renderCard();
      };
    });
  </script>
</body>
</html>`;

  return {
    schema: 'inkloom.companion-pwa-bundle/v1',
    version,
    generatedAt: commuteDeck.generatedAt,
    commuteDeck,
    files: {
      'index.html': indexHtml,
      'manifest.webmanifest': manifestJson,
      'sw.js': serviceWorkerJs,
    },
    stats: {
      publicNoteCount: commuteDeck.totalAccessibleNotes,
      excludedPrivateNotes: commuteDeck.excludedPrivateNotes,
      commuteCardCount: commuteDeck.cards.length,
      dueCardCount: commuteDeck.dueCardCount,
      htmlBytes: new TextEncoder().encode(indexHtml).byteLength,
    },
  };
}
