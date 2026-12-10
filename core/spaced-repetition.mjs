import { parseFrontMatter, nonCodeLineRanges, stripNumericPrefix, localDate, parseWikiLinkBody, unescapeWikiLinksInMarkdown } from './vault-graph.mjs';
import { buildStoredZipBytes, unpackZipEntries, base64ToUint8Array, uint8ArrayToBase64 } from './raw-document-ingestor.mjs';
import { buildAnkiCollectionSqliteBytes, parseAnkiCollectionSqliteBytes } from './anki-sqlite.mjs';
import { computeSha256HexSync } from './crypto-sha256.mjs';

export const ANKI_IMAGE_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);
export const ANKI_AUDIO_EXTENSIONS = Object.freeze(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.opus', '.webm']);
const ANKI_IMAGE_EXT_SET = new Set(ANKI_IMAGE_EXTENSIONS);
const ANKI_AUDIO_EXT_SET = new Set(ANKI_AUDIO_EXTENSIONS);
const ANKI_MEDIA_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
});

function detectAnkiMediaKindByPath(rawPath = '') {
  const clean = String(rawPath || '').split(/[?#]/)[0].trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = clean.slice(dot);
  if (ANKI_IMAGE_EXT_SET.has(ext)) return { kind: 'image', ext, mimeType: ANKI_MEDIA_MIME_BY_EXT[ext] || 'image/png' };
  if (ANKI_AUDIO_EXT_SET.has(ext)) return { kind: 'audio', ext, mimeType: ANKI_MEDIA_MIME_BY_EXT[ext] || 'audio/mpeg' };
  return null;
}

export function resolveFlashcardVaultAssetPath(rawRef = '', noteRelativePath = '') {
  let cleaned = String(rawRef || '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  const titleIdx = cleaned.search(/\s+["']/);
  if (titleIdx > 0) cleaned = cleaned.slice(0, titleIdx).trim();
  cleaned = cleaned.split(/[?#]/)[0].trim();
  if (!cleaned || /^(?:https?:|mailto:|javascript:|vbscript:|data:|file:|\/\/)/i.test(cleaned)) {
    return '';
  }
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {}
  cleaned = cleaned.replaceAll('\\', '/');
  if (cleaned.includes(':') || /[\x00-\x1f]/.test(cleaned)) return '';

  const normalizeStack = segments => {
    const stack = [];
    for (const seg of segments) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (!stack.length) return '';
        stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return stack.join('/');
  };

  if (cleaned.startsWith('/')) {
    return normalizeStack(cleaned.slice(1).split('/'));
  }
  if (/^(?:assets|attachments|\.inkloom-assets|\.inklet-assets)\//i.test(cleaned)) {
    return normalizeStack(cleaned.split('/'));
  }
  const noteParts = String(noteRelativePath || '').replaceAll('\\', '/').split('/').filter(Boolean);
  if (noteParts.length > 0) noteParts.pop();
  const combined = noteParts.length > 0 ? `${noteParts.join('/')}/${cleaned}` : cleaned;
  const resolved = normalizeStack(combined.split('/'));
  if (!resolved) return '';
  if (!cleaned.includes('/') && !noteParts.length) {
    return `assets/anki-media/${resolved}`;
  }
  return resolved;
}

function sanitizeAnkiMediaFileName(rawName = '', fallbackExt = '.bin') {
  const base = String(rawName || '').replaceAll('\\', '/').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  const rawStem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80) || 'media';
  const rawExt = (dot >= 0 ? base.slice(dot) : fallbackExt).toLowerCase();
  const safeExt = /^\.[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : fallbackExt;
  return { stem: rawStem, ext: safeExt, fileName: `${rawStem}${safeExt}` };
}

export function computeNoteRelativeMediaLink(noteRelativePath = '', vaultAssetRelativePath = '') {
  const cleanAsset = resolveFlashcardVaultAssetPath(vaultAssetRelativePath, '');
  if (!cleanAsset) return '';
  const cleanNote = String(noteRelativePath || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
  if (!cleanNote) return `/${cleanAsset}`;
  const noteSegs = cleanNote.split('/').filter(Boolean);
  noteSegs.pop();
  const assetSegs = cleanAsset.split('/').filter(Boolean);
  let common = 0;
  while (
    common < noteSegs.length &&
    common < assetSegs.length &&
    noteSegs[common].toLowerCase() === assetSegs[common].toLowerCase()
  ) {
    common++;
  }
  const upMoves = Array.from({ length: noteSegs.length - common }, () => '..');
  const downMoves = assetSegs.slice(common);
  const rel = [...upMoves, ...downMoves].join('/');
  return rel.includes(' ') ? `<${rel}>` : rel;
}

function normalizeMediaBytesRecord(rawVal) {
  if (!rawVal) return null;
  if (rawVal instanceof Uint8Array) return rawVal;
  if (rawVal instanceof ArrayBuffer) return new Uint8Array(rawVal);
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(rawVal)) return new Uint8Array(rawVal);
  if (typeof rawVal === 'string') return base64ToUint8Array(rawVal.trim());
  if (typeof rawVal === 'object') {
    if (rawVal.bytes instanceof Uint8Array) return rawVal.bytes;
    if (rawVal.bytes instanceof ArrayBuffer) return new Uint8Array(rawVal.bytes);
    if (typeof rawVal.base64Data === 'string' && rawVal.base64Data.trim()) {
      return base64ToUint8Array(rawVal.base64Data.trim());
    }
  }
  return null;
}

function buildMediaAssetsLookup(mediaAssets) {
  const map = new Map();
  if (!mediaAssets) return map;
  const register = (rawKey, rawVal) => {
    const normKey = resolveFlashcardVaultAssetPath(rawKey, '');
    const bytes = normalizeMediaBytesRecord(rawVal);
    if (!normKey || !bytes || !bytes.byteLength) return;
    map.set(normKey.toLowerCase(), { relativePath: normKey, bytes });
  };
  if (mediaAssets instanceof Map) {
    for (const [k, v] of mediaAssets.entries()) register(k, v);
  } else if (Array.isArray(mediaAssets)) {
    for (const item of mediaAssets) {
      if (item && item.relativePath) register(item.relativePath, item);
    }
  } else if (typeof mediaAssets === 'object') {
    for (const [k, v] of Object.entries(mediaAssets)) register(k, v);
  }
  return map;
}

const SR_TAG_RE = /\s*@sr\(due=(\d{4}-\d{2}-\d{2}),interval=(\d+),ease=(\d+(?:\.\d+)?),reps=(\d+)(?:,([^)]+))?\)\s*$/;

// Open-source FSRS-5 default 19-parameter weight vector (power-law forgetting curve R(t,S) = (1 + 19/81 * t/S)^(-0.5))
export const DEFAULT_FSRS5_WEIGHTS = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698,
  0.2315, 2.9898,
  0.51655, 0.6621,
]);

export const FSRS5_WEIGHT_BOUNDS = Object.freeze([
  [0.05, 8.0],    // w0: initial S (again)
  [0.15, 16.0],   // w1: initial S (hard)
  [0.50, 35.0],   // w2: initial S (good)
  [1.50, 80.0],   // w3: initial S (easy)
  [1.00, 10.0],   // w4: initial D base
  [0.05, 3.0],    // w5: initial D slope
  [0.05, 3.5],    // w6: D update delta
  [0.00, 0.65],   // w7: D mean reversion
  [0.20, 3.2],    // w8: recall S growth log-factor
  [0.01, 0.8],    // w9: S saturation exponent
  [0.10, 2.8],    // w10: retrievability gain factor
  [0.20, 5.0],    // w11: post-lapse S multiplier
  [0.01, 0.8],    // w12: post-lapse D exponent
  [0.05, 0.9],    // w13: post-lapse S exponent
  [0.10, 4.0],    // w14: post-lapse R factor
  [0.05, 0.95],   // w15: hard penalty (< 1)
  [1.05, 4.5],    // w16: easy bonus (> 1)
  [0.05, 2.0],    // w17: short-term scale
  [0.05, 2.0],    // w18: short-term offset
]);

export function normalizeFsrsWeights(weights) {
  if (!Array.isArray(weights) || weights.length < 17) {
    return [...DEFAULT_FSRS5_WEIGHTS];
  }
  const out = DEFAULT_FSRS5_WEIGHTS.map((defVal, idx) => {
    const raw = Number(weights[idx]);
    const [lo, hi] = FSRS5_WEIGHT_BOUNDS[idx];
    return Number.isFinite(raw) ? clampNum(lo, hi, raw) : defVal;
  });
  out[1] = clampNum(FSRS5_WEIGHT_BOUNDS[1][0], FSRS5_WEIGHT_BOUNDS[1][1], Math.max(out[1], out[0] + 0.05));
  out[2] = clampNum(FSRS5_WEIGHT_BOUNDS[2][0], FSRS5_WEIGHT_BOUNDS[2][1], Math.max(out[2], out[1] + 0.15));
  out[3] = clampNum(FSRS5_WEIGHT_BOUNDS[3][0], FSRS5_WEIGHT_BOUNDS[3][1], Math.max(out[3], out[2] + 0.30));
  return out.map(v => Math.round(v * 100000) / 100000);
}

export function isCustomFsrsWeights(weights) {
  if (!Array.isArray(weights) || weights.length < 17) return false;
  const norm = normalizeFsrsWeights(weights);
  return norm.some((val, idx) => Math.abs(val - DEFAULT_FSRS5_WEIGHTS[idx]) > 1e-4);
}

export function hashFsrsCardKey(frontText = '') {
  const clean = String(frontText || '').trim().toLowerCase().replace(/\s+/g, ' ');
  let hash = 0x811c9dc5;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `c-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function isPrivateFlashcardNote(note = {}, fm = {}, noteTags = []) {
  const fmMeta = fm?.metadata || fm || {};
  const entryMap = {};
  for (const e of fm?.entries || []) {
    if (e?.key) entryMap[String(e.key).trim().toLowerCase()] = String(e.value ?? '').trim().toLowerCase();
  }
  const aiAccess = String(fmMeta?.aiAccess || entryMap.aiaccess || note?.metadata?.aiAccess || '').trim().toLowerCase();
  if (aiAccess === 'private' || aiAccess === 'deny' || aiAccess === 'none' || aiAccess === 'blocked') return true;
  if (fmMeta?.private === true || entryMap.private === 'true' || note?.metadata?.private === true) return true;
  if (fmMeta?.confidential === true || entryMap.confidential === 'true' || note?.metadata?.confidential === true) return true;
  if (fmMeta?.inkloomEncrypted || entryMap.inkloomencrypted || note?.metadata?.inkloomEncrypted) return true;
  const privateSet = new Set(['private', 'confidential', 'secret', '私密', '机密', '绝密']);
  for (const tag of noteTags || []) {
    if (privateSet.has(String(tag || '').replace(/^#+/, '').trim().toLowerCase())) return true;
  }
  return false;
}

const FSRS_DECAY = -0.5;
const FSRS_FACTOR = 19 / 81;

function clampNum(min, max, val) {
  return Math.min(max, Math.max(min, val));
}

function daysBetweenDates(fromDateStr, toDateStr) {
  const fromMs = Date.parse(String(fromDateStr || '').slice(0, 10) + 'T12:00:00Z');
  const toMs = Date.parse(String(toDateStr || '').slice(0, 10) + 'T12:00:00Z');
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86400000);
}

export function clampTargetRetention(requestRetention = 0.9) {
  const n = Number(requestRetention);
  if (!Number.isFinite(n)) return 0.9;
  return clampNum(0.75, 0.97, Math.round(n * 100) / 100);
}

export function computeFsrsRetrievability(elapsedDays = 0, stability = 1) {
  const safeT = Math.max(0, Number(elapsedDays) || 0);
  const safeS = Math.max(0.1, Number(stability) || 1);
  const r = Math.pow(1 + FSRS_FACTOR * (safeT / safeS), FSRS_DECAY);
  return Math.round(clampNum(0.01, 1, r) * 1000) / 1000;
}

export function computeFsrsIntervalDays(stability = 1, requestRetention = 0.9, maxInterval = 3650) {
  const safeS = Math.max(0.1, Number(stability) || 1);
  const r = clampTargetRetention(requestRetention);
  const raw = (safeS / FSRS_FACTOR) * (Math.pow(r, 1 / FSRS_DECAY) - 1);
  return clampNum(1, maxInterval, Math.round(raw + 1e-9));
}

function parseSrExtras(extraStr = '') {
  const extras = {};
  if (!extraStr) return extras;
  for (const part of String(extraStr).split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (!v) continue;
    if (k === 's' || k === 'stability') {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) extras.stability = n;
    } else if (k === 'd' || k === 'difficulty') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 1 && n <= 10) extras.difficulty = n;
    } else if (k === 'lapses') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) extras.lapses = Math.round(n);
    } else if (k === 'last' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      extras.lastReview = v;
    } else if (k === 'algo' && (v === 'fsrs' || v === 'sm2')) {
      extras.algorithm = v;
    }
  }
  return extras;
}

export function cleanFlashcardMarkdown(rawText = '') {
  let text = unescapeWikiLinksInMarkdown(String(rawText || '').trim());
  text = text.replace(/(?:\\?\[){1,2}([^\]\n|]+)\|$/g, '[[$1]]');
  text = text.replace(/\\([\[\]])/g, '$1');
  return text.trim();
}

export function formatFlashcardPlainText(rawText = '') {
  const cleaned = cleanFlashcardMarkdown(rawText);
  return cleaned
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_, alt, rawHref) => {
      const m = detectAnkiMediaKindByPath(rawHref);
      const fileBase = String(rawHref || '').split(/[?#]/)[0].replaceAll('\\', '/').split('/').pop() || rawHref;
      if (m?.kind === 'audio') return `🔊 ${alt || fileBase}`;
      return alt ? `[图: ${alt}]` : `[图: ${fileBase}]`;
    })
    .replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, (_, label, rawHref) => {
      const m = detectAnkiMediaKindByPath(rawHref);
      if (m?.kind === 'audio') return label.startsWith('🔊') ? label : `🔊 ${label}`;
      return label;
    })
    .replace(/\[sound:([^\]\r\n]+)\]/gi, (_, soundRef) => {
      const fileBase = String(soundRef || '').replaceAll('\\', '/').split('/').pop() || soundRef;
      return `🔊 ${fileBase}`;
    })
    .replace(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, (_, srcRef) => {
      const fileBase = String(srcRef || '').replaceAll('\\', '/').split('/').pop() || srcRef;
      return `[图: ${fileBase}]`;
    })
    .replace(/<audio\b[^>]*\bsrc=["']([^"']+)["'][^>]*>(?:[\s\S]*?<\/audio>)?/gi, (_, srcRef) => {
      const fileBase = String(srcRef || '').replaceAll('\\', '/').split('/').pop() || srcRef;
      return `🔊 ${fileBase}`;
    })
    .replace(/(!?)\[\[([^\][\n]+?)\]\]/g, (_, bang, inner) => {
      const parsed = parseWikiLinkBody(inner);
      const m = detectAnkiMediaKindByPath(parsed.target || inner);
      if (bang === '!' && m?.kind === 'image') return `[图: ${parsed.display || parsed.target || inner}]`;
      if (m?.kind === 'audio') return `🔊 ${parsed.display || parsed.target || inner}`;
      return parsed.display || inner;
    })
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .trim();
}

export function parseFlashcardRichSegments(rawText = '', { noteRelativePath = '' } = {}) {
  const cleaned = cleanFlashcardMarkdown(rawText);
  const segments = [];
  const tokenRe = /`([^`]+)`|!\[([^\]]*)\]\(([^)\n]+)\)|\[([^\]]+)\]\(([^)\n]+)\)|\[sound:([^\]\r\n]+)\]|<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>|<audio\b[^>]*\bsrc=["']([^"']+)["'][^>]*>(?:[\s\S]*?<\/audio>)?|(!?)\[\[([^\][\n]+?)\]\]|\*\*([^*]+)\*\*/gi;
  let lastIndex = 0;
  for (const match of cleaned.matchAll(tokenRe)) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: cleaned.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      segments.push({ type: 'code', text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const rawHref = match[3].trim();
      const mediaInfo = detectAnkiMediaKindByPath(rawHref);
      const resolvedPath = resolveFlashcardVaultAssetPath(rawHref, noteRelativePath);
      if (mediaInfo?.kind === 'audio' && resolvedPath) {
        segments.push({
          type: 'audio',
          raw: match[0],
          label: match[2].trim() || resolvedPath.split('/').pop() || '音频',
          src: rawHref,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else if (mediaInfo?.kind === 'image' && resolvedPath) {
        segments.push({
          type: 'image',
          raw: match[0],
          alt: match[2].trim() || resolvedPath.split('/').pop() || '插图',
          src: rawHref,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({ type: 'text', text: match[0] });
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const rawHref = match[5].trim();
      const mediaInfo = detectAnkiMediaKindByPath(rawHref);
      const resolvedPath = resolveFlashcardVaultAssetPath(rawHref, noteRelativePath);
      if (mediaInfo?.kind === 'audio' && resolvedPath) {
        segments.push({
          type: 'audio',
          raw: match[0],
          label: match[4].replace(/^🔊\s*/, '').trim() || resolvedPath.split('/').pop() || '音频',
          src: rawHref,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else if (mediaInfo?.kind === 'image' && resolvedPath) {
        segments.push({
          type: 'image',
          raw: match[0],
          alt: match[4].trim() || resolvedPath.split('/').pop() || '插图',
          src: rawHref,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({ type: 'text', text: match[0] });
      }
    } else if (match[6] !== undefined) {
      const rawSound = match[6].trim();
      const mediaInfo = detectAnkiMediaKindByPath(rawSound);
      const resolvedPath = resolveFlashcardVaultAssetPath(rawSound, noteRelativePath);
      if (mediaInfo?.kind === 'audio' && resolvedPath) {
        segments.push({
          type: 'audio',
          raw: match[0],
          label: resolvedPath.split('/').pop() || rawSound,
          src: rawSound,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({ type: 'text', text: match[0] });
      }
    } else if (match[7] !== undefined) {
      const rawImg = match[7].trim();
      const mediaInfo = detectAnkiMediaKindByPath(rawImg);
      const resolvedPath = resolveFlashcardVaultAssetPath(rawImg, noteRelativePath);
      if (mediaInfo?.kind === 'image' && resolvedPath) {
        const altMatch = /\balt=["']([^"']*)["']/i.exec(match[0]);
        segments.push({
          type: 'image',
          raw: match[0],
          alt: altMatch?.[1]?.trim() || resolvedPath.split('/').pop() || '插图',
          src: rawImg,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({ type: 'text', text: match[0] });
      }
    } else if (match[8] !== undefined) {
      const rawAudio = match[8].trim();
      const mediaInfo = detectAnkiMediaKindByPath(rawAudio);
      const resolvedPath = resolveFlashcardVaultAssetPath(rawAudio, noteRelativePath);
      if (mediaInfo?.kind === 'audio' && resolvedPath) {
        segments.push({
          type: 'audio',
          raw: match[0],
          label: resolvedPath.split('/').pop() || rawAudio,
          src: rawAudio,
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({ type: 'text', text: match[0] });
      }
    } else if (match[10] !== undefined) {
      const isEmbed = match[9] === '!';
      const parsed = parseWikiLinkBody(match[10]);
      const mediaInfo = detectAnkiMediaKindByPath(parsed.target || match[10]);
      const resolvedPath = mediaInfo ? resolveFlashcardVaultAssetPath(parsed.target || match[10], noteRelativePath) : '';
      if (isEmbed && mediaInfo?.kind === 'image' && resolvedPath) {
        segments.push({
          type: 'image',
          raw: match[0],
          alt: parsed.display || resolvedPath.split('/').pop() || '插图',
          src: parsed.target || match[10],
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else if ((isEmbed || mediaInfo?.kind === 'audio') && mediaInfo?.kind === 'audio' && resolvedPath) {
        segments.push({
          type: 'audio',
          raw: match[0],
          label: parsed.display || resolvedPath.split('/').pop() || '音频',
          src: parsed.target || match[10],
          resolvedPath,
          ext: mediaInfo.ext,
          mimeType: mediaInfo.mimeType,
        });
      } else {
        segments.push({
          type: 'wikilink',
          raw: `[[${match[10]}]]`,
          target: parsed.target,
          heading: parsed.heading,
          display: parsed.display || match[10],
        });
      }
    } else if (match[11] !== undefined) {
      segments.push({ type: 'strong', text: match[11] });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < cleaned.length) {
    segments.push({ type: 'text', text: cleaned.slice(lastIndex) });
  }
  return segments.length ? segments : [{ type: 'text', text: cleaned }];
}

export function collectFlashcardMediaPaths(cards = [], { includePrivate = false } = {}) {
  const paths = new Set();
  for (const card of cards || []) {
    if (!includePrivate && card?.isPrivate) continue;
    const noteRel = String(card?.relativePath || '').replaceAll('\\', '/');
    const frontRaw = String(card?.frontRaw || card?.front || card?.question || '').trim();
    const backRaw = String(card?.back || card?.answer || '').trim();
    for (const seg of [
      ...parseFlashcardRichSegments(frontRaw, { noteRelativePath: noteRel }),
      ...parseFlashcardRichSegments(backRaw, { noteRelativePath: noteRel }),
    ]) {
      if ((seg.type === 'image' || seg.type === 'audio') && seg.resolvedPath) {
        paths.add(seg.resolvedPath);
      }
    }
  }
  return [...paths];
}

export function parseSrMetadata(text = '') {
  const match = SR_TAG_RE.exec(String(text));
  if (!match) return null;
  const extras = parseSrExtras(match[5] || '');
  return {
    due: match[1],
    interval: Number(match[2]),
    ease: Number(match[3]),
    reps: Number(match[4]),
    ...extras,
    rawTag: match[0],
  };
}

export function formatSrMetadata({
  due,
  interval,
  ease,
  reps,
  stability,
  difficulty,
  lapses,
  lastReview,
  algorithm,
}) {
  const safeInterval = Math.max(1, Math.round(Number(interval) || 1));
  const safeEase = Math.min(3.5, Math.max(1.3, Number(ease) || 2.5)).toFixed(2);
  const safeReps = Math.max(0, Math.round(Number(reps) || 0));
  if (algorithm === 'fsrs' || Number.isFinite(stability)) {
    const safeS = Math.max(0.1, Number(stability) || safeInterval).toFixed(2);
    const safeD = clampNum(1, 10, Number(difficulty) || 5.2).toFixed(2);
    const safeLapses = Math.max(0, Math.round(Number(lapses) || 0));
    const lastPart = lastReview && /^\d{4}-\d{2}-\d{2}$/.test(String(lastReview)) ? `,last=${lastReview}` : '';
    return `@sr(due=${due},interval=${safeInterval},ease=${safeEase},reps=${safeReps},s=${safeS},d=${safeD},lapses=${safeLapses}${lastPart},algo=fsrs)`;
  }
  return `@sr(due=${due},interval=${safeInterval},ease=${safeEase},reps=${safeReps})`;
}

function addDays(dateStr, days) {
  const base = Date.parse(String(dateStr).slice(0, 10) + 'T12:00:00Z') || Date.now();
  const next = new Date(base + Math.max(1, Math.round(days)) * 86400000);
  return [
    next.getUTCFullYear(),
    String(next.getUTCMonth() + 1).padStart(2, '0'),
    String(next.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function gradeToFsrsRating(grade = 'good') {
  if (grade === 'again') return 1;
  if (grade === 'hard') return 2;
  if (grade === 'easy') return 4;
  return 3;
}

function fsrsInitialDifficulty(rating, w = DEFAULT_FSRS5_WEIGHTS) {
  return clampNum(1, 10, w[4] - Math.exp(w[5] * (rating - 1)) + 1);
}

export function estimateCardElapsedDays(schedule, today = localDate()) {
  if (!schedule) return 0;
  if (schedule.lastReview) {
    return Math.max(0, daysBetweenDates(schedule.lastReview, today));
  }
  const ivl = Math.max(1, Number(schedule.interval) || 1);
  if (schedule.due) {
    const deltaFromDue = daysBetweenDates(schedule.due, today);
    return Math.max(0, ivl + deltaFromDue);
  }
  return ivl;
}

export function estimateCardRetrievability(schedule, today = localDate()) {
  if (!schedule) return null;
  const hasReviewed = Number(schedule.reps || 0) > 0 || Number(schedule.lapses || 0) > 0 || Boolean(schedule.lastReview);
  if (!hasReviewed) return null;
  const s = Number.isFinite(schedule.stability) && schedule.stability > 0
    ? schedule.stability
    : Math.max(0.5, Number(schedule.interval) || 1);
  const elapsed = estimateCardElapsedDays(schedule, today);
  return computeFsrsRetrievability(elapsed, s);
}

export function computeFsrsNextSchedule(current = null, grade = 'good', today = localDate(), {
  requestRetention = 0.9,
  weights = DEFAULT_FSRS5_WEIGHTS,
} = {}) {
  const w = Array.isArray(weights) && weights.length >= 17 ? normalizeFsrsWeights(weights) : DEFAULT_FSRS5_WEIGHTS;
  const targetR = clampTargetRetention(requestRetention);
  const rating = gradeToFsrsRating(grade);

  const prevReps = Math.max(0, Number(current?.reps) || 0);
  const prevLapses = Math.max(0, Number(current?.lapses) || 0);
  const hasHistory = Boolean(
    current && (
      prevReps > 0 ||
      prevLapses > 0 ||
      Boolean(current.lastReview) ||
      (Number.isFinite(current.stability) && current.interval > 1)
    ),
  );

  let nextS = 1;
  let nextD = 5.2;
  let reps = prevReps;
  let lapses = prevLapses;
  let interval = 1;
  let retrievabilityBefore = 1;

  if (!hasHistory) {
    nextS = Math.max(0.2, w[rating - 1]);
    nextD = fsrsInitialDifficulty(rating, w);
    if (rating === 1) {
      interval = 1;
      reps = 0;
      lapses = prevLapses + 1;
    } else {
      reps = 1;
      const rawIvl = computeFsrsIntervalDays(nextS, targetR);
      if (rating === 2) interval = Math.max(1, Math.min(2, rawIvl));
      else if (rating === 3) interval = Math.max(2, rawIvl);
      else interval = Math.max(5, rawIvl);
    }
  } else {
    const prevEase = clampNum(1.3, 3.5, Number(current?.ease) || 2.5);
    const prevS = Number.isFinite(current?.stability) && current.stability > 0
      ? current.stability
      : Math.max(0.5, Number(current?.interval) || 1);
    const prevD = Number.isFinite(current?.difficulty) && current.difficulty >= 1
      ? clampNum(1, 10, current.difficulty)
      : clampNum(1, 10, 10 - ((prevEase - 1.3) / 2.2) * 8.5);
    const elapsedDays = Math.max(1, estimateCardElapsedDays(current, today));
    retrievabilityBefore = computeFsrsRetrievability(elapsedDays, prevS);

    const deltaD = -w[6] * (rating - 3);
    const dPrime = prevD + deltaD * ((10 - prevD) / 9);
    const d0Easy = fsrsInitialDifficulty(4, w);
    nextD = clampNum(1, 10, w[7] * d0Easy + (1 - w[7]) * dPrime);

    if (rating === 1) {
      const sForget = w[11]
        * Math.pow(nextD, -w[12])
        * (Math.pow(prevS + 1, w[13]) - 1)
        * Math.exp(w[14] * (1 - retrievabilityBefore));
      nextS = clampNum(0.2, Math.max(0.4, prevS * 0.85), sForget);
      interval = 1;
      reps = 0;
      lapses = prevLapses + 1;
    } else {
      const hardPenalty = rating === 2 ? w[15] : 1;
      const easyBonus = rating === 4 ? w[16] : 1;
      const sInc = Math.exp(w[8])
        * (11 - nextD)
        * Math.pow(prevS, -w[9])
        * (Math.exp(w[10] * (1 - retrievabilityBefore)) - 1)
        * hardPenalty
        * easyBonus;
      nextS = Math.max(0.5, prevS * (1 + sInc));
      reps = prevReps + 1;
      const rawIvl = computeFsrsIntervalDays(nextS, targetR);
      const prevIvl = Math.max(1, Number(current?.interval) || 1);
      if (rating === 2) {
        interval = Math.max(1, rawIvl);
      } else if (rating === 3) {
        interval = Math.max(prevIvl + 1, rawIvl);
      } else {
        interval = Math.max(prevIvl + 2, rawIvl);
      }
    }
  }

  const roundedS = Math.round(nextS * 100) / 100;
  const roundedD = Math.round(nextD * 100) / 100;
  const derivedEase = Math.round(clampNum(1.3, 3.5, 3.5 - ((roundedD - 1) / 9) * 2.2) * 100) / 100;
  const due = addDays(today, interval);

  return {
    due,
    interval,
    ease: derivedEase,
    reps,
    stability: roundedS,
    difficulty: roundedD,
    lapses,
    lastReview: today,
    algorithm: 'fsrs',
    requestRetention: targetR,
    retrievabilityBefore,
    tag: formatSrMetadata({
      due,
      interval,
      ease: derivedEase,
      reps,
      stability: roundedS,
      difficulty: roundedD,
      lapses,
      lastReview: today,
      algorithm: 'fsrs',
    }),
  };
}

export function computeNextSchedule(current = null, grade = 'good', today = localDate(), options = {}) {
  const effectiveAlgo = options?.algorithm || (current?.algorithm === 'fsrs' ? 'fsrs' : 'sm2');
  if (effectiveAlgo === 'fsrs') {
    return computeFsrsNextSchedule(current, grade, today, options);
  }

  const prevInterval = current?.interval || 0;
  const prevEase = current?.ease || 2.5;
  const prevReps = current?.reps || 0;

  let interval = 1;
  let ease = prevEase;
  let reps = prevReps;

  if (grade === 'again') {
    interval = 1;
    ease = Math.max(1.3, prevEase - 0.2);
    reps = 0;
  } else if (grade === 'hard') {
    interval = prevReps === 0 ? 1 : Math.max(2, Math.round(prevInterval * 1.2));
    ease = Math.max(1.3, prevEase - 0.15);
    reps = prevReps + 1;
  } else if (grade === 'easy') {
    interval = prevReps === 0 ? 4 : prevReps === 1 ? 7 : Math.max(5, Math.round(prevInterval * prevEase * 1.3));
    ease = Math.min(3.5, prevEase + 0.15);
    reps = prevReps + 1;
  } else {
    // 'good'
    interval = prevReps === 0 ? 1 : prevReps === 1 ? 3 : Math.max(2, Math.round(prevInterval * prevEase));
    reps = prevReps + 1;
  }

  const due = addDays(today, interval);
  return {
    due,
    interval,
    ease: Math.round(ease * 100) / 100,
    reps,
    algorithm: 'sm2',
    tag: formatSrMetadata({ due, interval, ease, reps }),
  };
}

export function previewFlashcardIntervals(current = null, {
  algorithm = 'fsrs',
  requestRetention = 0.9,
  weights = DEFAULT_FSRS5_WEIGHTS,
  today = localDate(),
} = {}) {
  const opts = { algorithm: algorithm === 'sm2' ? 'sm2' : 'fsrs', requestRetention, weights };
  return {
    again: computeNextSchedule(current, 'again', today, opts),
    hard: computeNextSchedule(current, 'hard', today, opts),
    good: computeNextSchedule(current, 'good', today, opts),
    easy: computeNextSchedule(current, 'easy', today, opts),
  };
}

export function isHardFlashcard(schedule) {
  if (!schedule) return false;
  const ease = Number(schedule.ease || 2.5);
  const reps = Number(schedule.reps || 0);
  if (Number.isFinite(schedule.difficulty) && schedule.difficulty >= 7.0) return true;
  if (Number(schedule.lapses || 0) >= 2) return true;
  return ease <= 2.35 || (reps === 0 && ease < 2.5);
}

export function extractFlashcardsFromNotes(notes = [], { today = localDate(), versions = new Map() } = {}) {
  const cards = [];
  let reviewLogSource = '';
  for (const note of notes || []) {
    if (!note || note.exists === false || note.ghost || typeof note.source !== 'string') continue;
    const relLower = String(note.relativePath || '').replaceAll('\\', '/').toLowerCase();
    if (relLower === 'wiki/fsrs-review-log.md' || note.metadata?.category === 'wiki-fsrs-log') {
      reviewLogSource = note.source;
      continue;
    }
    if (note.metadata?.category === 'whiteboard') continue;

    const src = note.source;
    if (!src.includes('::') && !/[Qq问]\s*[:：]/.test(src)) continue;
    const bom = src.startsWith('\uFEFF') ? 1 : 0;
    const fm = parseFrontMatter(src.slice(bom));
    const bodyFrom = bom + fm.bodyFrom;
    const lines = nonCodeLineRanges(src, bodyFrom);
    const noteStem = stripNumericPrefix(note.cleanTitle || note.title || note.stem || '');
    const noteFolder = String(note.folder || (typeof note.relativePath === 'string' && note.relativePath.includes('/')
      ? note.relativePath.split('/').slice(0, -1).join('/')
      : '根目录')).trim() || '根目录';
    const rawTags = Array.isArray(note.tags) && note.tags.length
      ? note.tags
      : Array.isArray(fm.metadata?.tags)
        ? fm.metadata.tags
        : [];
    const bodyTags = Array.from(src.slice(bodyFrom).matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]{1,32})/gu), match => match[1]);
    const noteTags = [...new Set([...rawTags, ...bodyTags].map(tag => String(tag || '').replace(/^#+/, '').trim()).filter(Boolean))];
    const noteIsPrivate = isPrivateFlashcardNote(note, fm, noteTags);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const text = line.text.trim();
      if (!text) continue;

      // 1. Inline 'Term :: Definition' syntax (excluding URLs like https://)
      const sepMatch = /^([^:`#>\[\]]{2,80}?)\s*::\s*(.+)$/.exec(text);
      if (sepMatch && !/https?:$/i.test(sepMatch[1])) {
        const rawBack = sepMatch[2].trim();
        const sr = parseSrMetadata(rawBack);
        const cleanBack = cleanFlashcardMarkdown(sr ? rawBack.slice(0, rawBack.length - sr.rawTag.length).trim() : rawBack);
        const cleanFront = formatFlashcardPlainText(sepMatch[1].trim());
        const isDue = !sr || sr.due <= today;
        const noteRelPath = String(note.relativePath || '').replaceAll('\\', '/');
        cards.push({
          id: `${note.id}:line:${line.lineNum}`,
          cardKey: hashFsrsCardKey(cleanFront),
          isPrivate: noteIsPrivate,
          noteId: note.id,
          relativePath: noteRelPath,
          noteTitle: note.title || noteStem,
          folder: noteFolder,
          tags: noteTags,
          citation: `[[${noteStem}]]`,
          kind: 'inline-pair',
          lineNum: line.lineNum,
          front: cleanFront,
          frontRaw: cleanFlashcardMarkdown(sepMatch[1].trim()),
          frontSegments: parseFlashcardRichSegments(sepMatch[1].trim(), { noteRelativePath: noteRelPath }),
          back: cleanBack,
          backPlain: formatFlashcardPlainText(cleanBack),
          segments: parseFlashcardRichSegments(cleanBack, { noteRelativePath: noteRelPath }),
          schedule: sr,
          retrievability: estimateCardRetrievability(sr, today),
          isHardCard: isHardFlashcard(sr),
          due: sr?.due || today,
          isDue,
          version: versions.get(note.id) || note.version || '',
        });
        continue;
      }

      // 2. Multi-line Q: / A: or 问：/ 答： syntax
      const qMatch = /^(?:Q|问)\s*[:：]\s*(.+)$/i.exec(text);
      if (qMatch && i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const aMatch = /^(?:A|答)\s*[:：]\s*(.+)$/i.exec(nextLine.text.trim());
        if (aMatch) {
          const rawBack = aMatch[1].trim();
          const sr = parseSrMetadata(rawBack);
          const cleanBack = cleanFlashcardMarkdown(sr ? rawBack.slice(0, rawBack.length - sr.rawTag.length).trim() : rawBack);
          const cleanFront = formatFlashcardPlainText(qMatch[1].trim());
          const isDue = !sr || sr.due <= today;
          const noteRelPath = String(note.relativePath || '').replaceAll('\\', '/');
          cards.push({
            id: `${note.id}:line:${nextLine.lineNum}`,
            cardKey: hashFsrsCardKey(cleanFront),
            isPrivate: noteIsPrivate,
            noteId: note.id,
            relativePath: noteRelPath,
            noteTitle: note.title || noteStem,
            folder: noteFolder,
            tags: noteTags,
            citation: `[[${noteStem}]]`,
            kind: 'qa-pair',
            lineNum: nextLine.lineNum,
            front: cleanFront,
            frontRaw: cleanFlashcardMarkdown(qMatch[1].trim()),
            frontSegments: parseFlashcardRichSegments(qMatch[1].trim(), { noteRelativePath: noteRelPath }),
            back: cleanBack,
            backPlain: formatFlashcardPlainText(cleanBack),
            segments: parseFlashcardRichSegments(cleanBack, { noteRelativePath: noteRelPath }),
            schedule: sr,
            retrievability: estimateCardRetrievability(sr, today),
            isHardCard: isHardFlashcard(sr),
            due: sr?.due || today,
            isDue,
            version: versions.get(note.id) || note.version || '',
          });
          i++;
        }
      }
    }
  }

  cards.sort((a, b) => Number(b.isDue) - Number(a.isDue) || a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  const forecastInfo = computeFlashcardForecast(cards, today, 14);
  const folders = [...new Set(cards.map(card => card.folder || '根目录').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const tags = [...new Set(cards.flatMap(card => card.tags || []).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const hardCount = cards.filter(card => card.isHardCard).length;
  const parsedLog = parseFsrsReviewLog(reviewLogSource);
  return {
    totalCards: cards.length,
    dueCards: forecastInfo.stats.dueCards,
    hardCount,
    folders,
    tags,
    stats: { ...forecastInfo.stats, hardCount },
    forecast: forecastInfo.days,
    reviewLog: {
      count: parsedLog.entries.length,
      entries: parsedLog.entries,
      hasCustomWeights: isCustomFsrsWeights(parsedLog.optimizedWeights),
      optimizedWeights: parsedLog.optimizedWeights,
      baselineLogLoss: parsedLog.baselineLogLoss,
      optimizedLogLoss: parsedLog.optimizedLogLoss,
      improvementPct: parsedLog.improvementPct,
      confidenceTier: parsedLog.confidenceTier,
      updatedAt: parsedLog.updatedAt,
      markdown: reviewLogSource,
    },
    cards,
  };
}

export function filterFlashcardsDeck(cards = [], { folder = '', tag = '', hardOnly = false } = {}) {
  const normalizedFolder = String(folder || '').trim();
  const normalizedTag = String(tag || '').replace(/^#+/, '').trim().toLowerCase();
  return (cards || []).filter(card => {
    if (normalizedFolder && (card.folder || '根目录') !== normalizedFolder) return false;
    if (normalizedTag && !(card.tags || []).some(item => String(item || '').replace(/^#+/, '').trim().toLowerCase() === normalizedTag)) return false;
    if (hardOnly && !card.isHardCard) return false;
    return true;
  });
}

export function selectDueMicroFlashcards(cards = [], { limit = 3 } = {}) {
  const maxItems = Math.max(1, Number(limit || 3));
  return [...(cards || [])]
    .filter(card => card && card.isDue)
    .sort((a, b) => Number(Boolean(b.isHardCard)) - Number(Boolean(a.isHardCard)) || String(a.due || '').localeCompare(String(b.due || '')) || String(a.id || '').localeCompare(String(b.id || '')))
    .slice(0, maxItems);
}

export function computeFlashcardForecast(cards = [], today = localDate(), days = 14) {
  const safeDays = Math.max(1, Math.min(30, Number(days) || 14));
  let newCards = 0;
  let learningCards = 0;
  let masteredCards = 0;
  let dueCards = 0;
  let easeSum = 0;
  let easeCount = 0;
  let stabilitySum = 0;
  let stabilityCount = 0;
  let difficultySum = 0;
  let difficultyCount = 0;
  let retrievabilitySum = 0;
  let retrievabilityCount = 0;
  let fsrsCardCount = 0;

  for (const card of cards || []) {
    const isDue = !card.schedule || (card.due || today) <= today;
    if (isDue) dueCards++;
    if (!card.schedule || (card.schedule.reps || 0) === 0) {
      newCards++;
    } else if ((card.schedule.interval || 1) >= 7) {
      masteredCards++;
    } else {
      learningCards++;
    }
    if (card.schedule?.ease) {
      easeSum += Number(card.schedule.ease);
      easeCount++;
    }
    if (card.schedule?.algorithm === 'fsrs' || Number.isFinite(card.schedule?.stability)) {
      fsrsCardCount++;
    }
    const effStability = Number.isFinite(card.schedule?.stability)
      ? Number(card.schedule.stability)
      : card.schedule?.reps > 0
        ? Number(card.schedule.interval || 1)
        : null;
    if (effStability && effStability > 0) {
      stabilitySum += effStability;
      stabilityCount++;
    }
    if (Number.isFinite(card.schedule?.difficulty)) {
      difficultySum += Number(card.schedule.difficulty);
      difficultyCount++;
    }
    const estR = Number.isFinite(card.retrievability)
      ? card.retrievability
      : estimateCardRetrievability(card.schedule, today);
    if (Number.isFinite(estR)) {
      retrievabilitySum += estR;
      retrievabilityCount++;
    }
  }

  const averageEase = easeCount > 0 ? Math.round((easeSum / easeCount) * 100) / 100 : 2.5;
  const averageStability = stabilityCount > 0 ? Math.round((stabilitySum / stabilityCount) * 100) / 100 : 0;
  const averageDifficulty = difficultyCount > 0 ? Math.round((difficultySum / difficultyCount) * 100) / 100 : 5.2;
  const averageRetrievability = retrievabilityCount > 0 ? Math.round((retrievabilitySum / retrievabilityCount) * 1000) / 1000 : null;
  const forecastDays = [];
  for (let offset = 0; offset < safeDays; offset++) {
    const dateStr = offset === 0 ? today : addDays(today, offset);
    const count = offset === 0
      ? dueCards
      : (cards || []).filter(c => c.schedule && c.due === dateStr).length;
    forecastDays.push({
      date: dateStr,
      label: offset === 0 ? '今日' : dateStr.slice(5),
      count,
      isToday: offset === 0,
    });
  }
  const maxCount = Math.max(1, ...forecastDays.map(d => d.count));
  return {
    days: forecastDays.map(d => ({ ...d, ratio: Math.round((d.count / maxCount) * 100) })),
    maxCount,
    stats: {
      totalCards: (cards || []).length,
      dueCards,
      newCards,
      learningCards,
      masteredCards,
      averageEase,
      fsrsCardCount,
      averageStability,
      averageDifficulty,
      averageRetrievability,
    },
  };
}

export function extractCandidateFlashcardsFromNote(note, { today = localDate() } = {}) {
  if (!note || typeof note.source !== 'string') return [];
  const hasBom = note.source.startsWith('\uFEFF');
  const body = unescapeWikiLinksInMarkdown((hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n'));
  const srSectionMatch = /\n##\s+记忆闪卡\s*\n[\s\S]*$/.exec(body);
  const fm = parseFrontMatter(body);
  const content = body.slice(fm.bodyFrom);
  const sourceWithoutSrSection = srSectionMatch
    ? content.slice(0, Math.max(0, srSectionMatch.index - fm.bodyFrom))
    : content;

  const candidates = [];
  const seenTerms = new Set();
  for (const match of sourceWithoutSrSection.matchAll(/\*\*([^*\n]{2,36})\*\*\s*[：:]\s*([^\n]{6,280})/g)) {
    const term = match[1].trim();
    if (seenTerms.has(term)) continue;
    seenTerms.add(term);
    const rawDef = match[2].replace(/\s*@sr\([^)]*\)\s*$/, '').trim();
    const def = cleanFlashcardMarkdown(rawDef);
    const question = `什么是「${term}」？`;
    const alreadyExists = body.includes(`Q: ${question}`) || body.includes(`${term} ::`);
    candidates.push({
      id: `cand-${candidates.length + 1}`,
      term,
      question,
      answer: def,
      answerPlain: formatFlashcardPlainText(def),
      segments: parseFlashcardRichSegments(def),
      markdownBlock: `Q: ${question}\nA: ${def} @sr(due=${today},interval=1,ease=2.50,reps=0)`,
      alreadyExists,
    });
    if (candidates.length >= 8) break;
  }

  if (!candidates.length) {
    const stem = stripNumericPrefix(note.cleanTitle || note.title || '核心概念');
    const summary = cleanFlashcardMarkdown(sourceWithoutSrSection.replace(/^#+\s+.+$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120)) || '本地优先的知识与创作工作台核心概念';
    const question = `《${stem}》的核心要点是什么？`;
    candidates.push({
      id: 'cand-1',
      term: stem,
      question,
      answer: summary,
      answerPlain: formatFlashcardPlainText(summary),
      segments: parseFlashcardRichSegments(summary),
      markdownBlock: `Q: ${question}\nA: ${summary} @sr(due=${today},interval=1,ease=2.50,reps=0)`,
      alreadyExists: body.includes(`Q: ${question}`),
    });
  }

  return candidates;
}

export function appendSelectedFlashcardsToNote(note, selectedCandidates = [], { today = localDate() } = {}) {
  if (!note || typeof note.source !== 'string') return { appendedCount: 0, source: note?.source || '' };
  const hasBom = note.source.startsWith('\uFEFF');
  const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
  const body = unescapeWikiLinksInMarkdown((hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n'));
  const blocks = [];
  for (const item of selectedCandidates || []) {
    const q = item.question || `什么是「${item.term || '概念'}」？`;
    const a = cleanFlashcardMarkdown(item.answer || '');
    if (!a || body.includes(`Q: ${q}`)) continue;
    blocks.push(item.markdownBlock || `Q: ${q}\nA: ${a} @sr(due=${today},interval=1,ease=2.50,reps=0)`);
  }
  if (!blocks.length) {
    return { appendedCount: 0, source: note.source };
  }
  const trimmed = body.replace(/\s+$/, '');
  const sectionHeader = /^##\s+记忆闪卡\s*$/m.test(trimmed) ? '\n\n' : '\n\n## 记忆闪卡\n\n';
  const nextBody = trimmed + sectionHeader + blocks.join('\n\n') + '\n';
  const formatted = newline === '\r\n' ? nextBody.replaceAll('\n', '\r\n') : nextBody;
  return {
    appendedCount: blocks.length,
    source: (hasBom ? '\uFEFF' : '') + formatted,
  };
}

export function applyFlashcardReviewToSource(source, lineNum, grade = 'good', todayOrOptions = localDate(), maybeOptions = {}) {
  if (typeof source !== 'string' || !Number.isInteger(lineNum) || lineNum < 1) {
    throw new Error('无效的闪卡源码或行号');
  }
  const isOptionsInFourthArg = todayOrOptions !== null && typeof todayOrOptions === 'object';
  const today = isOptionsInFourthArg
    ? (typeof todayOrOptions.today === 'string' && todayOrOptions.today ? todayOrOptions.today : localDate())
    : (typeof todayOrOptions === 'string' && todayOrOptions ? todayOrOptions : localDate());
  const options = isOptionsInFourthArg ? todayOrOptions : (maybeOptions || {});

  const hasBom = source.startsWith('\uFEFF');
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const body = (hasBom ? source.slice(1) : source).replaceAll('\r\n', '\n');
  const lines = body.split('\n');
  const idx = lineNum - 1;
  if (idx < 0 || idx >= lines.length) {
    throw new Error('闪卡目标行号超出笔记范围');
  }

  const targetLine = lines[idx];
  const currentSr = parseSrMetadata(targetLine);
  const nextSchedule = computeNextSchedule(currentSr, grade, today, options);
  const stripped = currentSr ? targetLine.slice(0, targetLine.length - currentSr.rawTag.length).trimEnd() : targetLine.trimEnd();
  lines[idx] = `${stripped} ${nextSchedule.tag}`;

  let inferredFront = '';
  const inlineSep = /^([^:`#>\[\]]{2,80}?)\s*::\s*(.+)$/.exec(stripped.trim());
  if (inlineSep) {
    inferredFront = formatFlashcardPlainText(inlineSep[1].trim());
  } else if (idx > 0) {
    const prevQ = /^(?:Q|问)\s*[:：]\s*(.+)$/i.exec(lines[idx - 1].trim());
    if (prevQ) inferredFront = formatFlashcardPlainText(prevQ[1].trim());
  }
  const cardKey = options.cardKey || hashFsrsCardKey(inferredFront || `line-${lineNum}`);
  const prevReps = Math.max(0, Number(currentSr?.reps) || 0);
  const prevLapses = Math.max(0, Number(currentSr?.lapses) || 0);
  const hasPriorHistory = Boolean(
    currentSr && (
      prevReps > 0 ||
      prevLapses > 0 ||
      Boolean(currentSr.lastReview) ||
      (Number.isFinite(currentSr.stability) && Number(currentSr.interval) > 1)
    ),
  );
  const elapsedDays = hasPriorHistory ? Math.max(1, estimateCardElapsedDays(currentSr, today)) : 0;
  const prevStability = Number.isFinite(currentSr?.stability) && currentSr.stability > 0
    ? Number(currentSr.stability)
    : (hasPriorHistory ? Math.max(0.5, Number(currentSr?.interval) || 1) : 0);
  const prevDifficulty = Number.isFinite(currentSr?.difficulty) ? Number(currentSr.difficulty) : 5.2;

  const reviewEvent = {
    cardKey,
    date: today,
    rating: gradeToFsrsRating(grade),
    grade,
    elapsedDays,
    prevReps,
    prevLapses,
    prevStability: Math.round(prevStability * 100) / 100,
    prevDifficulty: Math.round(prevDifficulty * 100) / 100,
    nextStability: Number.isFinite(nextSchedule.stability) ? nextSchedule.stability : nextSchedule.interval,
    nextDifficulty: Number.isFinite(nextSchedule.difficulty) ? nextSchedule.difficulty : 5.2,
    nextInterval: nextSchedule.interval,
  };

  const joined = lines.join(newline);
  return {
    source: (hasBom ? '\uFEFF' : '') + joined,
    schedule: nextSchedule,
    previousSchedule: currentSr,
    reviewEvent,
  };
}

export function buildFlashcardsFromNote(note, { today = localDate() } = {}) {
  if (!note || typeof note.source !== 'string') return { appendedCount: 0, source: note?.source || '' };
  const hasBom = note.source.startsWith('\uFEFF');
  const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
  let body = unescapeWikiLinksInMarkdown((hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n'));

  // If an existing '## 记忆闪卡' section contains corrupted/escaped brackets or truncated links, remove it so it can be cleanly rebuilt
  const srSectionMatch = /\n##\s+记忆闪卡\s*\n[\s\S]*$/.exec(body);
  let replacedCorruptedSection = false;
  if (srSectionMatch && (/\\\[|\\\]|\|\s*@sr\(/.test(srSectionMatch[0]))) {
    body = body.slice(0, srSectionMatch.index).trimEnd() + '\n';
    replacedCorruptedSection = true;
  }

  const fm = parseFrontMatter(body);
  const content = body.slice(fm.bodyFrom);
  const sourceWithoutSrSection = srSectionMatch && !replacedCorruptedSection
    ? content.slice(0, Math.max(0, srSectionMatch.index - fm.bodyFrom))
    : content;

  const generated = [];
  for (const match of sourceWithoutSrSection.matchAll(/\*\*([^*\n]{2,36})\*\*\s*[：:]\s*([^\n]{6,280})/g)) {
    const term = match[1].trim();
    const rawDef = match[2].replace(/\s*@sr\([^)]*\)\s*$/, '').trim();
    const def = cleanFlashcardMarkdown(rawDef);
    if (!body.includes(`Q: 什么是「${term}」？`) && !body.includes(`${term} ::`)) {
      generated.push(`Q: 什么是「${term}」？\nA: ${def} @sr(due=${today},interval=1,ease=2.50,reps=0)`);
    }
    if (generated.length >= 5) break;
  }

  if (!generated.length && !body.includes('## 记忆闪卡')) {
    const stem = stripNumericPrefix(note.cleanTitle || note.title || '核心概念');
    const summary = cleanFlashcardMarkdown(sourceWithoutSrSection.replace(/^#+\s+.+$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120)) || '本地优先的知识与创作工作台核心概念';
    if (!body.includes(`Q: 《${stem}》的核心要点是什么？`)) {
      generated.push(`Q: 《${stem}》的核心要点是什么？\nA: ${summary} @sr(due=${today},interval=1,ease=2.50,reps=0)`);
    }
  }

  if (!generated.length && !replacedCorruptedSection) {
    const formattedUnescaped = newline === '\r\n' ? body.replaceAll('\n', '\r\n') : body;
    const fullUnescaped = (hasBom ? '\uFEFF' : '') + formattedUnescaped;
    return { appendedCount: fullUnescaped !== note.source ? 1 : 0, source: fullUnescaped };
  }
  const trimmed = body.replace(/\s+$/, '');
  const sectionHeader = /^##\s+记忆闪卡\s*$/m.test(trimmed) ? '\n\n' : '\n\n## 记忆闪卡\n\n';
  const nextBody = trimmed + sectionHeader + generated.join('\n\n') + '\n';
  const formatted = newline === '\r\n' ? nextBody.replaceAll('\n', '\r\n') : nextBody;
  return {
    appendedCount: Math.max(1, generated.length),
    source: (hasBom ? '\uFEFF' : '') + formatted,
  };
}

function escapeAnkiHtml(text = '') {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\t', ' ')
    .replace(/\r?\n/g, '<br>');
}

function unescapeAnkiHtmlEntities(text = '') {
  return String(text || '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function formatFlashcardAnkiHtml(rawText = '', { noteRelativePath = '', resolveMediaName = null } = {}) {
  const segments = parseFlashcardRichSegments(rawText, { noteRelativePath });
  return segments.map(seg => {
    if (seg.type === 'code') return `<code>${escapeAnkiHtml(seg.text)}</code>`;
    if (seg.type === 'strong') return `<strong>${escapeAnkiHtml(seg.text)}</strong>`;
    if (seg.type === 'image') {
      const ankiName = typeof resolveMediaName === 'function'
        ? resolveMediaName(seg)
        : (seg.resolvedPath.split('/').pop() || seg.src);
      const altAttr = seg.alt ? ` alt="${escapeAnkiHtml(seg.alt)}"` : '';
      return `<img src="${escapeAnkiHtml(ankiName)}"${altAttr}>`;
    }
    if (seg.type === 'audio') {
      const ankiName = typeof resolveMediaName === 'function'
        ? resolveMediaName(seg)
        : (seg.resolvedPath.split('/').pop() || seg.src);
      return `[sound:${ankiName}]`;
    }
    if (seg.type === 'wikilink') {
      const targetAttr = escapeAnkiHtml(seg.raw.replace(/^\[\[|\]\]$/g, ''));
      return `<span class="inkloom-wikilink" data-wikilink="${targetAttr}">${escapeAnkiHtml(seg.display)}</span>`;
    }
    return escapeAnkiHtml(seg.text);
  }).join('');
}

function formatAnkiSrComment(schedule, today = localDate()) {
  const due = schedule?.due || today;
  const interval = Math.max(1, Number(schedule?.interval) || 1);
  const ease = (Number(schedule?.ease) || 2.5).toFixed(2);
  const reps = Math.max(0, Number(schedule?.reps) || 0);
  if (schedule?.algorithm === 'fsrs' || Number.isFinite(schedule?.stability)) {
    const safeS = Math.max(0.1, Number(schedule?.stability) || interval).toFixed(2);
    const safeD = clampNum(1, 10, Number(schedule?.difficulty) || 5.2).toFixed(2);
    const safeLapses = Math.max(0, Math.round(Number(schedule?.lapses) || 0));
    const lastPart = schedule?.lastReview ? `,last=${schedule.lastReview}` : '';
    return ` <!-- inkloom-sr: due=${due},interval=${interval},ease=${ease},reps=${reps},s=${safeS},d=${safeD},lapses=${safeLapses}${lastPart},algo=fsrs -->`;
  }
  return ` <!-- inkloom-sr: due=${due},interval=${interval},ease=${ease},reps=${reps} -->`;
}

function lookupImportedMediaTarget(rawSrc = '', mediaMap = null) {
  if (!mediaMap || !rawSrc) return null;
  let clean = unescapeAnkiHtmlEntities(String(rawSrc || '').trim()).split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  clean = clean.replaceAll('\\', '/').trim();
  if (!clean) return null;
  const base = clean.split('/').pop() || clean;
  if (mediaMap instanceof Map) {
    return (
      mediaMap.get(clean) ||
      mediaMap.get(clean.toLowerCase()) ||
      mediaMap.get(base) ||
      mediaMap.get(base.toLowerCase()) ||
      null
    );
  }
  return mediaMap[clean] || mediaMap[clean.toLowerCase()] || mediaMap[base] || mediaMap[base.toLowerCase()] || null;
}

export function ankiHtmlToMarkdown(rawHtml = '', { mediaMap = null, targetNoteRelativePath = '' } = {}) {
  let html = String(rawHtml || '').trim();
  let schedule = null;
  const srCommentMatch = /<!--\s*inkloom-sr:\s*due=(\d{4}-\d{2}-\d{2}),interval=(\d+),ease=(\d+(?:\.\d+)?),reps=(\d+)(?:,([^>]*?))?\s*-->/i.exec(html);
  if (srCommentMatch) {
    const extras = parseSrExtras(srCommentMatch[5] || '');
    schedule = {
      due: srCommentMatch[1],
      interval: Number(srCommentMatch[2]) || 1,
      ease: Number(srCommentMatch[3]) || 2.5,
      reps: Number(srCommentMatch[4]) || 0,
      ...extras,
    };
    html = html.replace(srCommentMatch[0], '');
  }
  const inlineSr = parseSrMetadata(html);
  if (!schedule && inlineSr) {
    const { rawTag, ...rest } = inlineSr;
    schedule = rest;
    html = html.slice(0, html.length - rawTag.length);
  }

  let md = html
    .replace(/<span[^>]*data-wikilink="([^"]+)"[^>]*>([\s\S]*?)<\/span>/gi, (_, rawTarget) => `[[${unescapeAnkiHtmlEntities(rawTarget)}]]`)
    .replace(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, (fullTag, rawSrc) => {
      const altMatch = /\balt=["']([^"']*)["']/i.exec(fullTag);
      const rawAlt = unescapeAnkiHtmlEntities(altMatch?.[1] || '').trim();
      const mapped = lookupImportedMediaTarget(rawSrc, mediaMap);
      if (mapped?.targetRelativePath) {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, mapped.targetRelativePath);
        const label = rawAlt || mapped.originalStem || mapped.originalName || '插图';
        return ` ![${label}](${link}) `;
      }
      if (mediaMap) return '';
      const fallbackPath = resolveFlashcardVaultAssetPath(rawSrc, targetNoteRelativePath);
      const mediaInfo = detectAnkiMediaKindByPath(rawSrc);
      if (fallbackPath && mediaInfo?.kind === 'image') {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, fallbackPath);
        const label = rawAlt || fallbackPath.split('/').pop() || '插图';
        return ` ![${label}](${link}) `;
      }
      return '';
    })
    .replace(/<audio\b[^>]*\bsrc=["']([^"']+)["'][^>]*>(?:[\s\S]*?<\/audio>)?/gi, (_, rawSrc) => {
      const mapped = lookupImportedMediaTarget(rawSrc, mediaMap);
      if (mapped?.targetRelativePath) {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, mapped.targetRelativePath);
        return ` [🔊 ${mapped.originalName}](${link}) `;
      }
      if (mediaMap) return '';
      const fallbackPath = resolveFlashcardVaultAssetPath(rawSrc, targetNoteRelativePath);
      const mediaInfo = detectAnkiMediaKindByPath(rawSrc);
      if (fallbackPath && mediaInfo?.kind === 'audio') {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, fallbackPath);
        const base = fallbackPath.split('/').pop() || '音频';
        return ` [🔊 ${base}](${link}) `;
      }
      return '';
    })
    .replace(/\[sound:([^\]\r\n]+)\]/gi, (_, rawSound) => {
      const mapped = lookupImportedMediaTarget(rawSound, mediaMap);
      if (mapped?.targetRelativePath) {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, mapped.targetRelativePath);
        return ` [🔊 ${mapped.originalName}](${link}) `;
      }
      if (mediaMap) return '';
      const fallbackPath = resolveFlashcardVaultAssetPath(rawSound, targetNoteRelativePath);
      const mediaInfo = detectAnkiMediaKindByPath(rawSound);
      if (fallbackPath && mediaInfo?.kind === 'audio') {
        const link = computeNoteRelativeMediaLink(targetNoteRelativePath, fallbackPath);
        const base = fallbackPath.split('/').pop() || '音频';
        return ` [🔊 ${base}](${link}) `;
      }
      return '';
    })
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => `\`${unescapeAnkiHtmlEntities(inner).trim()}\``)
    .replace(/<(?:strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) => `**${unescapeAnkiHtmlEntities(inner).trim()}**`)
    .replace(/<br\s*\/?>/gi, ' ； ')
    .replace(/<\/(?:p|div|li)>/gi, ' ')
    .replace(/<[^>]+>/g, '');

  md = cleanFlashcardMarkdown(unescapeAnkiHtmlEntities(md).replace(/\s+/g, ' ').trim());
  return { text: md, schedule };
}

function sanitizeAnkiTagToken(tag = '') {
  return String(tag || '').trim().replace(/^#+/, '').replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_:./-]/gu, '');
}

export function exportFlashcardsToAnkiTsv(cards = [], { deckName = 'Inkloom::知识闪卡', includeScheduling = true, includePrivate = false, today = localDate() } = {}) {
  const safeDeckName = String(deckName || 'Inkloom::知识闪卡').replace(/[\t\r\n]+/g, ' ').trim() || 'Inkloom::知识闪卡';
  const headerLines = [
    '#separator:tab',
    '#html:true',
    `#deck:${safeDeckName}`,
    '#columns:Front\tBack\tTags',
    '#tags column:3',
  ];
  const rows = [];
  let skippedPrivateCount = 0;
  for (const card of cards || []) {
    if (!includePrivate && card?.isPrivate) {
      skippedPrivateCount++;
      continue;
    }
    const noteRel = String(card?.relativePath || '').replaceAll('\\', '/');
    const frontRaw = String(card?.frontRaw || card?.front || card?.question || '').trim();
    const backRaw = String(card?.back || card?.answer || '').trim();
    if (!frontRaw || !backRaw) continue;
    const frontHtml = formatFlashcardAnkiHtml(frontRaw, { noteRelativePath: noteRel });
    let backHtml = formatFlashcardAnkiHtml(backRaw, { noteRelativePath: noteRel });
    if (includeScheduling) {
      backHtml += formatAnkiSrComment(card?.schedule || { due: card?.due || today }, today);
    }
    const rawTags = [
      ...(Array.isArray(card?.tags) ? card.tags : []),
      card?.folder && card.folder !== '根目录' ? `目录::${card.folder}` : '',
    ].map(sanitizeAnkiTagToken).filter(Boolean);
    const uniqueTags = [...new Set(['Inkloom', ...rawTags])];
    rows.push(`${frontHtml}\t${backHtml}\t${uniqueTags.join(' ')}`);
  }
  return {
    deckName: safeDeckName,
    cardCount: rows.length,
    skippedPrivateCount,
    tsv: [...headerLines, ...rows].join('\n') + '\n',
  };
}

export function exportFlashcardsToAnkiDeckPackageBytes(cards = [], {
  deckName = 'Inkloom::知识闪卡',
  mediaAssets = null,
  includePrivate = false,
  today = localDate(),
} = {}) {
  const exportedTsv = exportFlashcardsToAnkiTsv(cards, { deckName, includeScheduling: true, includePrivate, today });
  const lookup = buildMediaAssetsLookup(mediaAssets);
  const mediaByHash = new Map();
  const usedAnkiFileNames = new Map();
  const mediaEntries = [];
  const missingMediaSet = new Set();
  let skippedPrivateCount = 0;

  const registerOrReuseMedia = seg => {
    const resolved = seg.resolvedPath || '';
    const found = resolved ? lookup.get(resolved.toLowerCase()) : null;
    if (!found) {
      if (resolved) missingMediaSet.add(resolved);
      return sanitizeAnkiMediaFileName(resolved || seg.src, seg.ext || '.png').fileName;
    }
    const sha256 = computeSha256HexSync(found.bytes);
    if (mediaByHash.has(sha256)) {
      return mediaByHash.get(sha256).ankiFileName;
    }
    const sanitized = sanitizeAnkiMediaFileName(found.relativePath, seg.ext || '.png');
    let ankiFileName = sanitized.fileName;
    const existingHashForName = usedAnkiFileNames.get(ankiFileName.toLowerCase());
    if (existingHashForName && existingHashForName !== sha256) {
      ankiFileName = `${sanitized.stem}-${sha256.slice(0, 8)}${sanitized.ext}`;
    }
    usedAnkiFileNames.set(ankiFileName.toLowerCase(), sha256);
    const indexKey = String(mediaEntries.length);
    const entry = {
      indexKey,
      ankiFileName,
      sourceRelativePath: found.relativePath,
      sha256,
      sizeBytes: found.bytes.byteLength,
      kind: seg.type,
      bytes: found.bytes,
    };
    mediaEntries.push(entry);
    mediaByHash.set(sha256, entry);
    return ankiFileName;
  };

  const preparedSqliteCards = [];
  for (const card of cards || []) {
    if (!includePrivate && card?.isPrivate) {
      skippedPrivateCount++;
      continue;
    }
    const noteRel = String(card?.relativePath || '').replaceAll('\\', '/');
    const frontRaw = String(card?.frontRaw || card?.front || card?.question || '').trim();
    const backRaw = String(card?.back || card?.answer || '').trim();
    if (!frontRaw || !backRaw) continue;
    const frontHtml = formatFlashcardAnkiHtml(frontRaw, {
      noteRelativePath: noteRel,
      resolveMediaName: registerOrReuseMedia,
    });
    let backHtml = formatFlashcardAnkiHtml(backRaw, {
      noteRelativePath: noteRel,
      resolveMediaName: registerOrReuseMedia,
    });
    const due = card?.schedule?.due || card?.due || today;
    const interval = Number(card?.schedule?.interval) || 1;
    const ease = Number((Number(card?.schedule?.ease) || 2.5).toFixed(2));
    const reps = Number(card?.schedule?.reps) || 0;
    backHtml += formatAnkiSrComment(card?.schedule || { due, interval, ease, reps }, today);
    const rawTags = [
      ...(Array.isArray(card?.tags) ? card.tags : []),
      card?.folder && card.folder !== '根目录' ? `目录::${card.folder}` : '',
    ].map(sanitizeAnkiTagToken).filter(Boolean);
    const uniqueTags = [...new Set(['Inkloom', ...rawTags])];
    preparedSqliteCards.push({
      frontHtml,
      backHtml,
      tags: uniqueTags,
      schedule: { due, interval, ease, reps },
    });
  }

  const sqliteBytes = buildAnkiCollectionSqliteBytes(preparedSqliteCards, {
    deckName: exportedTsv.deckName,
    today,
  });
  const mediaJsonObj = {};
  const zipFileMap = {
    'collection.anki2': sqliteBytes,
  };
  for (const m of mediaEntries) {
    mediaJsonObj[m.indexKey] = m.ankiFileName;
    zipFileMap[m.indexKey] = m.bytes;
  }
  zipFileMap.media = JSON.stringify(mediaJsonObj);

  const safeStem = exportedTsv.deckName.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') || 'inkloom-flashcards';
  const bytes = buildStoredZipBytes(zipFileMap);
  return {
    bytes,
    sqliteBytes,
    fileName: `${safeStem}-${today}.apkg`,
    deckName: exportedTsv.deckName,
    cardCount: preparedSqliteCards.length,
    mediaCount: mediaEntries.length,
    mediaManifest: mediaJsonObj,
    mediaFiles: mediaEntries.map(({ bytes: _b, ...meta }) => meta),
    skippedPrivateCount,
    missingMediaPaths: [...missingMediaSet],
    tsv: exportedTsv.tsv,
  };
}

function buildImportedCardRecord({ question, answer, tags = [], schedule = null, today = localDate() }) {
  const q = cleanFlashcardMarkdown(question).replace(/^问[：:]\s*/, '').trim();
  const a = cleanFlashcardMarkdown(answer).replace(/^答[：:]\s*/, '').trim();
  if (!q || !a) return null;
  const sr = {
    due: schedule?.due || today,
    interval: Math.max(1, Number(schedule?.interval) || 1),
    ease: Math.min(3.5, Math.max(1.3, Number(schedule?.ease) || 2.5)),
    reps: Math.max(0, Number(schedule?.reps) || 0),
    ...(Number.isFinite(schedule?.stability) ? { stability: schedule.stability } : {}),
    ...(Number.isFinite(schedule?.difficulty) ? { difficulty: schedule.difficulty } : {}),
    ...(Number.isFinite(schedule?.lapses) ? { lapses: schedule.lapses } : {}),
    ...(schedule?.lastReview ? { lastReview: schedule.lastReview } : {}),
    ...(schedule?.algorithm ? { algorithm: schedule.algorithm } : {}),
  };
  const srTag = formatSrMetadata(sr);
  const cleanTags = [...new Set((tags || []).map(t => String(t).replace(/^#+/, '').trim()).filter(t => t && t.toLowerCase() !== 'inkloom'))];
  return {
    question: q,
    answer: a,
    tags: cleanTags,
    schedule: sr,
    markdownBlock: `Q: ${q}\nA: ${a} ${srTag}`,
  };
}

function extractUnitSeparatedAnkiSqliteCards(sqliteBytes, today = localDate(), htmlOpts = {}) {
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(sqliteBytes);
  const cards = [];
  // Anki notes.flds stores fields separated by ASCII 0x1F (Unit Separator): Front \x1f Back
  const pairRe = /([\p{L}\p{N}<[「『"'(（][^\x00-\x1e\x7f]{1,240}?)\x1f([\p{L}\p{N}<`*[「『"'(（][^\x00-\x1e\x7f]{1,600})/gu;
  for (const match of decoded.matchAll(pairRe)) {
    const frontParsed = ankiHtmlToMarkdown(match[1], htmlOpts);
    const backParsed = ankiHtmlToMarkdown(match[2], htmlOpts);
    if (!frontParsed.text || !backParsed.text || frontParsed.text.length < 2) continue;
    const rec = buildImportedCardRecord({
      question: frontParsed.text,
      answer: backParsed.text,
      schedule: backParsed.schedule,
      today,
    });
    if (rec) cards.push(rec);
    if (cards.length >= 500) break;
  }
  return cards;
}

function parseAnkiTextContent(rawText = '', { today = localDate(), defaultDeckName = 'Anki 导入牌组', mediaMap = null, targetNoteRelativePath = '' } = {}) {
  const htmlOpts = { mediaMap, targetNoteRelativePath };
  const lines = String(rawText || '').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').split('\n');
  let deckName = defaultDeckName;
  let separator = '\t';
  let tagsCol = 3;
  const cards = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      const deckMatch = /^#deck\s*:\s*(.+)$/i.exec(trimmed);
      if (deckMatch) deckName = deckMatch[1].trim() || deckName;
      const sepMatch = /^#separator\s*:\s*(.+)$/i.exec(trimmed);
      if (sepMatch) {
        const token = sepMatch[1].trim().toLowerCase();
        if (token === 'tab' || token === '\\t') separator = '\t';
        else if (token === 'semicolon' || token === ';') separator = ';';
        else if (token === 'comma' || token === ',') separator = ',';
        else if (token === 'pipe' || token === '|') separator = '|';
      }
      const tagsMatch = /^#tags\s+column\s*:\s*(\d+)$/i.exec(trimmed);
      if (tagsMatch) tagsCol = Number(tagsMatch[1]) || 3;
      continue;
    }

    if (/^(?:Q|问)\s*[：:]/i.test(trimmed) && i + 1 < lines.length && /^(?:A|答)\s*[：:]/i.test(lines[i + 1].trim())) {
      const qRaw = trimmed.replace(/^(?:Q|问)\s*[：:]\s*/i, '');
      const aRaw = lines[i + 1].trim().replace(/^(?:A|答)\s*[：:]\s*/i, '');
      const frontParsed = ankiHtmlToMarkdown(qRaw, htmlOpts);
      const backParsed = ankiHtmlToMarkdown(aRaw, htmlOpts);
      const rec = buildImportedCardRecord({
        question: frontParsed.text,
        answer: backParsed.text,
        schedule: backParsed.schedule,
        today,
      });
      if (rec) cards.push(rec);
      i++;
      continue;
    }

    const parts = rawLine.includes(separator)
      ? rawLine.split(separator)
      : rawLine.includes('\t')
        ? rawLine.split('\t')
        : rawLine.includes(' :: ')
          ? rawLine.split(' :: ')
          : null;
    if (!parts || parts.length < 2) continue;
    if (parts[0].trim().toLowerCase() === 'front' && parts[1].trim().toLowerCase() === 'back') continue;

    const frontParsed = ankiHtmlToMarkdown(parts[0], htmlOpts);
    const backParsed = ankiHtmlToMarkdown(parts[1], htmlOpts);
    const rawTagsStr = tagsCol >= 1 && parts[tagsCol - 1] ? parts[tagsCol - 1].trim() : (parts[2] || '').trim();
    const rowTags = rawTagsStr ? rawTagsStr.split(/\s+/).filter(Boolean) : [];
    const rec = buildImportedCardRecord({
      question: frontParsed.text,
      answer: backParsed.text,
      tags: rowTags,
      schedule: backParsed.schedule,
      today,
    });
    if (rec) cards.push(rec);
  }

  return { deckName, cards };
}

function parseSqliteBytesWithFallback(sqliteBytes, { today, defaultDeckName, mediaMap = null, targetNoteRelativePath = '' }) {
  const htmlOpts = { mediaMap, targetNoteRelativePath };
  try {
    const parsedDb = parseAnkiCollectionSqliteBytes(sqliteBytes, { today, defaultDeckName });
    if (parsedDb.entries.length > 0) {
      const cards = [];
      for (const entry of parsedDb.entries) {
        const frontParsed = ankiHtmlToMarkdown(entry.frontHtml, htmlOpts);
        const backParsed = ankiHtmlToMarkdown(entry.backHtml, htmlOpts);
        if (!frontParsed.text || !backParsed.text) continue;
        const schedule = backParsed.schedule || entry.cardSchedule || null;
        const rec = buildImportedCardRecord({
          question: frontParsed.text,
          answer: backParsed.text,
          tags: entry.tags || [],
          schedule,
          today,
        });
        if (rec) cards.push(rec);
      }
      return { deckName: parsedDb.deckName || defaultDeckName, cards };
    }
  } catch {}
  return {
    deckName: defaultDeckName,
    cards: extractUnitSeparatedAnkiSqliteCards(sqliteBytes, today, htmlOpts),
  };
}

function extractApkgMediaEntries(zipEntries, decoder) {
  const mediaMap = new Map();
  const mediaFilesByHash = new Map();
  const rejectedMedia = [];
  if (!zipEntries || !zipEntries.has('media')) {
    return { mediaMap, mediaFiles: [], rejectedMedia };
  }
  let rawMediaJson = null;
  try {
    rawMediaJson = JSON.parse(decoder.decode(zipEntries.get('media')));
  } catch {
    return { mediaMap, mediaFiles: [], rejectedMedia: [{ entryKey: 'media', reason: 'invalid-media-json' }] };
  }
  if (!rawMediaJson || typeof rawMediaJson !== 'object' || Array.isArray(rawMediaJson)) {
    return { mediaMap, mediaFiles: [], rejectedMedia };
  }

  for (const [entryKey, rawOriginalName] of Object.entries(rawMediaJson)) {
    const rawNameStr = String(rawOriginalName || '').trim();
    if (!rawNameStr || rawNameStr.includes('..') || /[\\/:*?"<>|\x00-\x1f]/.test(rawNameStr)) {
      rejectedMedia.push({ entryKey, originalName: rawNameStr, reason: 'unsafe-filename' });
      continue;
    }
    const mediaInfo = detectAnkiMediaKindByPath(rawNameStr);
    if (!mediaInfo) {
      rejectedMedia.push({ entryKey, originalName: rawNameStr, reason: 'unsupported-extension' });
      continue;
    }
    const payload = zipEntries.get(String(entryKey));
    if (!payload || !payload.byteLength) {
      rejectedMedia.push({ entryKey, originalName: rawNameStr, reason: 'missing-or-empty-bytes' });
      continue;
    }
    if (payload.byteLength > 25 * 1024 * 1024) {
      rejectedMedia.push({ entryKey, originalName: rawNameStr, reason: 'exceeds-25mib-limit' });
      continue;
    }
    const sanitized = sanitizeAnkiMediaFileName(rawNameStr, mediaInfo.ext);
    const sha256 = computeSha256HexSync(payload);
    let record = mediaFilesByHash.get(sha256);
    if (!record) {
      const targetFileName = `${sanitized.stem}-${sha256.slice(0, 8)}${sanitized.ext}`;
      const targetRelativePath = `assets/anki-media/${targetFileName}`;
      record = {
        entryKey: String(entryKey),
        originalName: rawNameStr,
        originalStem: sanitized.stem,
        targetFileName,
        targetRelativePath,
        kind: mediaInfo.kind,
        ext: sanitized.ext,
        mimeType: mediaInfo.mimeType,
        sizeBytes: payload.byteLength,
        sha256,
        bytes: payload,
        base64Data: uint8ArrayToBase64(payload),
      };
      mediaFilesByHash.set(sha256, record);
    }
    mediaMap.set(rawNameStr, record);
    mediaMap.set(rawNameStr.toLowerCase(), record);
    mediaMap.set(sanitized.fileName, record);
    mediaMap.set(sanitized.fileName.toLowerCase(), record);
  }

  return {
    mediaMap,
    mediaFiles: [...mediaFilesByHash.values()],
    rejectedMedia,
  };
}

export async function parseAnkiFlashcardsImport(input, {
  today = localDate(),
  defaultDeckName = 'Anki 导入牌组',
  targetNoteRelativePath = 'wiki/anki-imports/deck.md',
} = {}) {
  let deckName = defaultDeckName;
  let format = 'tsv';
  let rawCards = [];
  let mediaFiles = [];
  let rejectedMedia = [];

  const isBinary = input instanceof Uint8Array || input instanceof ArrayBuffer || (typeof Buffer !== 'undefined' && Buffer.isBuffer(input));
  if (isBinary) {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    const isZip = u8.byteLength >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04;
    const isSqlite = u8.byteLength >= 16 && String.fromCharCode(...u8.subarray(0, 16)) === 'SQLite format 3\0';
    if (isZip) {
      format = 'apkg';
      const entries = await unpackZipEntries(u8);
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const extractedMedia = extractApkgMediaEntries(entries, decoder);
      mediaFiles = extractedMedia.mediaFiles;
      rejectedMedia = extractedMedia.rejectedMedia;
      const mediaMap = extractedMedia.mediaMap;

      const sqliteEntry =
        [...entries.entries()].find(([name]) => /^collection\.anki21$/i.test(name)) ||
        [...entries.entries()].find(([name]) => /^collection\.anki2$/i.test(name));
      if (sqliteEntry) {
        const parsedSqlite = parseSqliteBytesWithFallback(sqliteEntry[1], {
          today,
          defaultDeckName: deckName,
          mediaMap,
          targetNoteRelativePath,
        });
        deckName = parsedSqlite.deckName;
        rawCards = parsedSqlite.cards;
      }
      if (!rawCards.length && entries.has('deck-manifest.json')) {
        const parsedManifest = JSON.parse(decoder.decode(entries.get('deck-manifest.json')));
        deckName = parsedManifest?.deckName || deckName;
        for (const item of parsedManifest?.cards || []) {
          const frontParsed = ankiHtmlToMarkdown(item.front || item.question || '', { mediaMap, targetNoteRelativePath });
          const backParsed = ankiHtmlToMarkdown(item.back || item.answer || '', { mediaMap, targetNoteRelativePath });
          const rec = buildImportedCardRecord({
            question: frontParsed.text,
            answer: backParsed.text,
            tags: item.tags || [],
            schedule: backParsed.schedule || item.schedule || null,
            today,
          });
          if (rec) rawCards.push(rec);
        }
      }
      if (!rawCards.length) {
        const tsvEntry = [...entries.entries()].find(([name]) => /\.(?:tsv|txt|csv)$/i.test(name));
        if (tsvEntry) {
          const parsedText = parseAnkiTextContent(decoder.decode(tsvEntry[1]), {
            today,
            defaultDeckName: deckName,
            mediaMap,
            targetNoteRelativePath,
          });
          deckName = parsedText.deckName;
          rawCards = parsedText.cards;
        }
      }
    } else if (isSqlite) {
      format = 'apkg';
      const parsedSqlite = parseSqliteBytesWithFallback(u8, { today, defaultDeckName: deckName, targetNoteRelativePath });
      deckName = parsedSqlite.deckName;
      rawCards = parsedSqlite.cards;
    } else {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(u8);
      const parsedText = parseAnkiTextContent(text, { today, defaultDeckName: deckName, targetNoteRelativePath });
      deckName = parsedText.deckName;
      rawCards = parsedText.cards;
    }
  } else {
    const parsedText = parseAnkiTextContent(String(input || ''), { today, defaultDeckName: deckName, targetNoteRelativePath });
    deckName = parsedText.deckName;
    rawCards = parsedText.cards;
  }

  const deduped = [];
  const seenQuestions = new Set();
  for (const card of rawCards) {
    const key = card.question.toLocaleLowerCase();
    if (seenQuestions.has(key)) continue;
    seenQuestions.add(key);
    deduped.push(card);
  }

  return {
    format,
    deckName,
    cardCount: deduped.length,
    mediaCount: mediaFiles.length,
    mediaFiles,
    rejectedMedia,
    cards: deduped,
  };
}

export function appendImportedAnkiCardsToNote(note, importedCards = [], { today = localDate() } = {}) {
  if (!note || typeof note.source !== 'string') return { appendedCount: 0, skippedCount: 0, source: note?.source || '' };
  const hasBom = note.source.startsWith('\uFEFF');
  const newline = note.source.includes('\r\n') ? '\r\n' : '\n';
  const body = unescapeWikiLinksInMarkdown((hasBom ? note.source.slice(1) : note.source).replaceAll('\r\n', '\n'));
  const blocks = [];
  let skippedCount = 0;

  for (const item of importedCards || []) {
    const rec = item?.markdownBlock ? item : buildImportedCardRecord({
      question: item?.question || item?.front || '',
      answer: item?.answer || item?.back || '',
      tags: item?.tags || [],
      schedule: item?.schedule || null,
      today,
    });
    if (!rec) continue;
    if (body.includes(`Q: ${rec.question}`)) {
      skippedCount++;
      continue;
    }
    blocks.push(rec.markdownBlock);
  }

  if (!blocks.length) {
    return { appendedCount: 0, skippedCount, source: note.source };
  }
  const trimmed = body.replace(/\s+$/, '');
  const sectionHeader = /^##\s+记忆闪卡\s*$/m.test(trimmed) ? '\n\n' : '\n\n## 记忆闪卡\n\n';
  const nextBody = trimmed + sectionHeader + blocks.join('\n\n') + '\n';
  const formatted = newline === '\r\n' ? nextBody.replaceAll('\n', '\r\n') : nextBody;
  return {
    appendedCount: blocks.length,
    skippedCount,
    source: (hasBom ? '\uFEFF' : '') + formatted,
  };
}

export function buildImportedAnkiDeckNoteMarkdown(importedCards = [], { deckName = 'Anki 导入牌组', mediaCount = 0, today = localDate() } = {}) {
  const safeTitle = String(deckName || 'Anki 导入牌组').replaceAll('::', ' · ').replace(/[\r\n]+/g, ' ').trim() || 'Anki 导入牌组';
  const allTags = [...new Set(['闪卡牌组', 'Anki同步', ...(importedCards || []).flatMap(c => c.tags || []).slice(0, 8)])];
  const mediaNote = mediaCount > 0 ? `、**${mediaCount}** 个本地图片/音频附件` : '';
  const baseNote = {
    source: [
      '---',
      `title: "${safeTitle.replaceAll('"', '\\"')}"`,
      'category: note',
      `date: ${today}`,
      'status: 进行中',
      'tags:',
      ...allTags.map(tag => `  - "${String(tag).replaceAll('"', '\\"')}"`),
      '---',
      '',
      `# ${safeTitle}`,
      '',
      `> **🗂️ Anki 牌组同步说明**：共导入 **${(importedCards || []).length}** 张问答闪卡${mediaNote}（同步日期：\`${today}\`），可直接在本页修订或在「笔记智识 -> 闪卡温习」按 FSRS-5 / SM-2 曲线复习。`,
      '',
    ].join('\n'),
  };
  const appended = appendImportedAnkiCardsToNote(baseNote, importedCards, { today });
  return {
    title: safeTitle,
    appendedCount: appended.appendedCount,
    markdown: appended.source,
  };
}

export function buildSampleAnkiTsv({ today = localDate() } = {}) {
  return [
    '#separator:tab',
    '#html:true',
    '#deck:Inkloom::认知科学精选',
    '#columns:Front\tBack\tTags',
    '#tags column:3',
    `什么是 <strong>间隔重复 (Spaced Repetition)</strong> 的核心记忆原理？\t在遗忘曲线临界点主动提取记忆，通过 <code>SM-2</code> 动态拉长复习间隔以巩固长期记忆。 <!-- inkloom-sr: due=${today},interval=1,ease=2.50,reps=0 -->\t认知科学 记忆法`,
    `为什么知识卡片提倡 <strong>最小信息原则</strong>？\t单张闪卡聚焦单一原子问题与双链上下文，可显著降低提取歧义并提升复习流畅度。 <!-- inkloom-sr: due=${today},interval=3,ease=2.60,reps=1 -->\t制卡原则 知识管理`,
  ].join('\n') + '\n';
}

// ============================================================================
// KIWI-470: Zero-Dependency Local FSRS-5 Weight Optimizer & Review-Log Ledger
// ============================================================================

const FSRS_REV_LINE_RE = /^-\s*`fsrs-rev`\s*\|\s*(.+)$/;

function rawFsrsRetrievability(elapsedDays = 0, stability = 1) {
  const safeT = Math.max(0, Number(elapsedDays) || 0);
  const safeS = Math.max(0.1, Number(stability) || 1);
  const r = Math.pow(1 + FSRS_FACTOR * (safeT / safeS), FSRS_DECAY);
  return clampNum(1e-5, 1 - 1e-5, r);
}

function stepFsrsMemoryState(prevS, prevD, elapsedDays, rating, w) {
  const rBefore = rawFsrsRetrievability(elapsedDays, prevS);
  const deltaD = -w[6] * (rating - 3);
  const dPrime = prevD + deltaD * ((10 - prevD) / 9);
  const d0Easy = fsrsInitialDifficulty(4, w);
  const nextD = clampNum(1, 10, w[7] * d0Easy + (1 - w[7]) * dPrime);

  let nextS = prevS;
  if (rating === 1) {
    const sForget = w[11]
      * Math.pow(nextD, -w[12])
      * (Math.pow(prevS + 1, w[13]) - 1)
      * Math.exp(w[14] * (1 - rBefore));
    nextS = clampNum(0.2, Math.max(0.4, prevS * 0.85), sForget);
  } else {
    const hardPenalty = rating === 2 ? w[15] : 1;
    const easyBonus = rating === 4 ? w[16] : 1;
    const sInc = Math.exp(w[8])
      * (11 - nextD)
      * Math.pow(prevS, -w[9])
      * (Math.exp(w[10] * (1 - rBefore)) - 1)
      * hardPenalty
      * easyBonus;
    nextS = Math.max(0.5, prevS * (1 + sInc));
  }
  return { nextS, nextD, retrievabilityBefore: rBefore };
}

export function parseFsrsReviewLog(markdown = '') {
  const text = String(markdown || '').replaceAll('\r\n', '\n');
  if (!text.trim()) {
    return {
      entries: [],
      optimizedWeights: null,
      baselineLogLoss: null,
      optimizedLogLoss: null,
      improvementPct: 0,
      confidenceTier: 'default',
      updatedAt: '',
    };
  }
  const fm = parseFrontMatter(text.startsWith('\uFEFF') ? text.slice(1) : text);
  const meta = { ...(fm.metadata || {}) };
  for (const entry of fm.entries || []) {
    if (entry?.key && !(entry.key in meta)) {
      meta[entry.key] = entry.value;
    }
  }
  let optimizedWeights = null;
  if (Array.isArray(meta.fsrs_weights) && meta.fsrs_weights.length >= 17) {
    optimizedWeights = normalizeFsrsWeights(meta.fsrs_weights);
  } else if (typeof meta.fsrs_weights === 'string') {
    const nums = meta.fsrs_weights
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n));
    if (nums.length >= 17) optimizedWeights = normalizeFsrsWeights(nums);
  }

  const entries = [];
  for (const rawLine of text.split('\n')) {
    const m = FSRS_REV_LINE_RE.exec(rawLine.trim());
    if (!m) continue;
    const fields = {};
    for (const seg of m[1].split('|')) {
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      fields[seg.slice(0, eq).trim()] = seg.slice(eq + 1).trim();
    }
    const cardKey = fields.key || '';
    const rating = clampNum(1, 4, Math.round(Number(fields.rating) || 3));
    if (!cardKey) continue;
    entries.push({
      cardKey,
      date: /^\d{4}-\d{2}-\d{2}$/.test(fields.date || '') ? fields.date : '',
      rating,
      elapsedDays: Math.max(0, Math.round(Number(fields.dt) || 0)),
      prevReps: Math.max(0, Math.round(Number(fields.reps) || 0)),
      prevLapses: Math.max(0, Math.round(Number(fields.lapses) || 0)),
      prevStability: Math.max(0, Number(fields.s0) || 0),
      prevDifficulty: clampNum(1, 10, Number(fields.d0) || 5.2),
      nextStability: Math.max(0, Number(fields.s1) || 0),
      nextDifficulty: clampNum(1, 10, Number(fields.d1) || 5.2),
      nextInterval: Math.max(1, Math.round(Number(fields.ivl) || 1)),
    });
  }

  const baselineLogLoss = Number.isFinite(Number(meta.baseline_log_loss)) ? Number(meta.baseline_log_loss) : null;
  const optimizedLogLoss = Number.isFinite(Number(meta.optimized_log_loss)) ? Number(meta.optimized_log_loss) : null;
  const improvementPct = Number.isFinite(Number(meta.improvement_pct)) ? Number(meta.improvement_pct) : 0;

  return {
    entries,
    optimizedWeights,
    baselineLogLoss,
    optimizedLogLoss,
    improvementPct,
    confidenceTier: String(meta.confidence_tier || 'default'),
    updatedAt: String(meta.updated || ''),
  };
}

export function appendFsrsReviewLogMarkdown(existingMarkdown = '', newEvents = [], {
  today = localDate(),
  optimizationResult = null,
  clearWeights = false,
} = {}) {
  const parsed = parseFsrsReviewLog(existingMarkdown);
  const combined = [...parsed.entries];
  for (const ev of newEvents || []) {
    if (!ev || !ev.cardKey || ev.isPrivate) continue;
    combined.push({
      cardKey: String(ev.cardKey).trim(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(ev.date || '') ? ev.date : today,
      rating: clampNum(1, 4, Math.round(Number(ev.rating) || gradeToFsrsRating(ev.grade || 'good'))),
      elapsedDays: Math.max(0, Math.round(Number(ev.elapsedDays) || 0)),
      prevReps: Math.max(0, Math.round(Number(ev.prevReps) || 0)),
      prevLapses: Math.max(0, Math.round(Number(ev.prevLapses) || 0)),
      prevStability: Math.round((Math.max(0, Number(ev.prevStability) || 0)) * 100) / 100,
      prevDifficulty: Math.round(clampNum(1, 10, Number(ev.prevDifficulty) || 5.2) * 100) / 100,
      nextStability: Math.round((Math.max(0, Number(ev.nextStability) || 0)) * 100) / 100,
      nextDifficulty: Math.round(clampNum(1, 10, Number(ev.nextDifficulty) || 5.2) * 100) / 100,
      nextInterval: Math.max(1, Math.round(Number(ev.nextInterval) || 1)),
    });
  }

  const boundedEntries = combined.slice(-5000);
  const activeWeights = clearWeights
    ? null
    : (optimizationResult?.weights && !optimizationResult.usedDefaultFallback
      ? normalizeFsrsWeights(optimizationResult.weights)
      : parsed.optimizedWeights);

  const baseLoss = clearWeights
    ? null
    : (Number.isFinite(optimizationResult?.baselineLogLoss) ? optimizationResult.baselineLogLoss : parsed.baselineLogLoss);
  const optLoss = clearWeights
    ? null
    : (Number.isFinite(optimizationResult?.optimizedLogLoss) ? optimizationResult.optimizedLogLoss : parsed.optimizedLogLoss);
  const impPct = clearWeights
    ? 0
    : (Number.isFinite(optimizationResult?.improvementPct) ? optimizationResult.improvementPct : parsed.improvementPct);
  const confTier = clearWeights
    ? 'default'
    : (optimizationResult?.confidenceTier || parsed.confidenceTier || 'default');

  const fmLines = [
    '---',
    'title: "FSRS-5 匿名复习日志与个性化权重账本"',
    'category: wiki-fsrs-log',
    `updated: ${today}`,
    `sample_count: ${boundedEntries.length}`,
    `confidence_tier: ${confTier}`,
  ];
  if (activeWeights && isCustomFsrsWeights(activeWeights)) {
    fmLines.push(`fsrs_weights: [${activeWeights.map(v => Number(v.toFixed(5))).join(', ')}]`);
  }
  if (Number.isFinite(baseLoss)) fmLines.push(`baseline_log_loss: ${baseLoss.toFixed(5)}`);
  if (Number.isFinite(optLoss)) fmLines.push(`optimized_log_loss: ${optLoss.toFixed(5)}`);
  if (impPct > 0) fmLines.push(`improvement_pct: ${impPct.toFixed(1)}`);
  fmLines.push('tags: [wiki, fsrs, review-log, kiwi-auto]', '---', '');

  const weightSummary = activeWeights && isCustomFsrsWeights(activeWeights)
    ? `当前启用个性化 19 维权重（初始稳定度 S0=[${activeWeights.slice(0, 4).map(v => v.toFixed(2)).join(', ')}]，LogLoss ${Number.isFinite(baseLoss) ? baseLoss.toFixed(4) : '-'} → ${Number.isFinite(optLoss) ? optLoss.toFixed(4) : '-'}）`
    : '当前沿用开源标准 FSRS-5 默认 19 维权重';

  const bodyLines = [
    '# FSRS-5 匿名复习日志与个性化参数账本 (wiki/fsrs-review-log.md)',
    '',
    '> 仅记录公开卡片的 8 位单向散列标识（`c-xxxxxxxx`）与数值间隔转移样本，**零原文内容落盘，且 100% 物理排除 `private` / `confidential` / 加密私密笔记**。供本地零外网 FSRS-5 参数拟合器计算专属遗忘曲线。',
    '',
    `- **参数状态**：${weightSummary}`,
    `- **累计复习样本**：${boundedEntries.length} 条`,
    '',
    '## 复习状态转移流水',
    '',
    ...boundedEntries.map(e =>
      `- \`fsrs-rev\` | key=${e.cardKey} | date=${e.date || today} | rating=${e.rating} | dt=${e.elapsedDays} | reps=${e.prevReps} | lapses=${e.prevLapses} | s0=${e.prevStability.toFixed(2)} | d0=${e.prevDifficulty.toFixed(2)} | s1=${e.nextStability.toFixed(2)} | d1=${e.nextDifficulty.toFixed(2)} | ivl=${e.nextInterval}`,
    ),
    '',
  ];

  return [...fmLines, ...bodyLines].join('\n');
}

export function evaluateFsrsReviewDataset(entries = [], weights = DEFAULT_FSRS5_WEIGHTS, {
  bootstrapCards = [],
} = {}) {
  const w = normalizeFsrsWeights(weights);
  const byCard = new Map();
  for (const raw of entries || []) {
    if (!raw || !raw.cardKey || raw.isPrivate) continue;
    const key = String(raw.cardKey);
    if (!byCard.has(key)) byCard.set(key, []);
    byCard.get(key).push(raw);
  }

  let weightedLossSum = 0;
  let weightedBrierSum = 0;
  let totalWeight = 0;
  let transitionCount = 0;
  let recallSuccessWeight = 0;

  for (const seq of byCard.values()) {
    const ordered = [...seq].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    let curS = 0;
    let curD = 5.2;

    for (let idx = 0; idx < ordered.length; idx++) {
      const ev = ordered[idx];
      const rating = clampNum(1, 4, Math.round(Number(ev.rating) || 3));
      if (idx === 0) {
        const hasPrior = (Number(ev.prevReps) > 0 || Number(ev.prevLapses) > 0 || Number(ev.prevStability) > 0) && Number(ev.elapsedDays) >= 1;
        if (hasPrior) {
          const dt = Math.max(1, Number(ev.elapsedDays) || 1);
          const baseS = Number(ev.prevStability) > 0 ? Number(ev.prevStability) : DEFAULT_FSRS5_WEIGHTS[2];
          const sPrior = Math.max(0.2, baseS * (w[2] / DEFAULT_FSRS5_WEIGHTS[2]));
          const dPrior = clampNum(1, 10, Number(ev.prevDifficulty) || fsrsInitialDifficulty(3, w));
          const p = rawFsrsRetrievability(dt, sPrior);
          const y = rating > 1 ? 1 : 0;
          weightedLossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
          weightedBrierSum += (p - y) * (p - y);
          totalWeight += 1;
          transitionCount += 1;
          recallSuccessWeight += y;
          const stepped = stepFsrsMemoryState(sPrior, dPrior, dt, rating, w);
          curS = stepped.nextS;
          curD = stepped.nextD;
        } else {
          curS = Math.max(0.2, w[rating - 1]);
          curD = fsrsInitialDifficulty(rating, w);
        }
      } else {
        const prevEv = ordered[idx - 1];
        const rawDt = Number(ev.elapsedDays) > 0
          ? Number(ev.elapsedDays)
          : Math.max(1, daysBetweenDates(prevEv.date, ev.date) || 1);
        const dt = Math.max(1, rawDt);
        const p = rawFsrsRetrievability(dt, curS);
        const y = rating > 1 ? 1 : 0;
        weightedLossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
        weightedBrierSum += (p - y) * (p - y);
        totalWeight += 1;
        transitionCount += 1;
        recallSuccessWeight += y;
        const stepped = stepFsrsMemoryState(curS, curD, dt, rating, w);
        curS = stepped.nextS;
        curD = stepped.nextD;
      }
    }
  }

  // Optional conservative warm-start from already-reviewed public cards that lack explicit log history
  for (const card of bootstrapCards || []) {
    if (!card || card.isPrivate) continue;
    const key = card.cardKey || hashFsrsCardKey(card.front || '');
    if (byCard.has(key)) continue;
    const sr = card.schedule;
    if (!sr || ((Number(sr.reps) || 0) === 0 && (Number(sr.lapses) || 0) === 0)) continue;
    const initRating = (Number(sr.lapses) || 0) > 0 ? 2 : 3;
    const s0 = Math.max(0.2, w[initRating - 1]);
    const dt = Math.max(1, Math.round((Number(sr.interval) || 2) * 0.45));
    const y = (Number(sr.reps) || 0) > 0 ? 1 : 0;
    const p = rawFsrsRetrievability(dt, s0);
    const sampleW = 0.5;
    weightedLossSum += sampleW * (-(y * Math.log(p) + (1 - y) * Math.log(1 - p)));
    weightedBrierSum += sampleW * ((p - y) * (p - y));
    totalWeight += sampleW;
    transitionCount += 1;
    recallSuccessWeight += sampleW * y;
  }

  const logLoss = totalWeight > 0 ? weightedLossSum / totalWeight : 0;
  const brier = totalWeight > 0 ? weightedBrierSum / totalWeight : 0;
  const rmse = Math.sqrt(brier);

  return {
    logLoss: Math.round(logLoss * 1000000) / 1000000,
    rawLogLoss: logLoss,
    rmse: Math.round(rmse * 1000000) / 1000000,
    brier: Math.round(brier * 1000000) / 1000000,
    transitionCount,
    cardCount: byCard.size,
    empiricalRecallRate: totalWeight > 0 ? Math.round((recallSuccessWeight / totalWeight) * 1000) / 1000 : null,
  };
}

const FSRS_PRIOR_SCALES = Object.freeze([
  1.2, 2.0, 4.5, 14.0,
  2.5, 0.5, 0.7, 0.15,
  0.7, 0.18, 0.55,
  1.0, 0.15, 0.22, 0.85,
  0.18, 0.95,
  0.3, 0.3,
]);

function fsrsPriorPenalty(w) {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const z = (w[i] - DEFAULT_FSRS5_WEIGHTS[i]) / FSRS_PRIOR_SCALES[i];
    sum += z * z;
  }
  return sum / 17;
}

export function optimizeFsrsWeights(entries = [], {
  bootstrapCards = [],
  priorStrength = 0.22,
  maxPasses = 4,
} = {}) {
  const safeEntries = (entries || []).filter(e => e && e.cardKey && !e.isPrivate);
  const safeBootstrap = (bootstrapCards || []).filter(c => c && !c.isPrivate);
  const baseline = evaluateFsrsReviewDataset(safeEntries, DEFAULT_FSRS5_WEIGHTS, { bootstrapCards: safeBootstrap });

  if (baseline.transitionCount < 2) {
    return {
      weights: [...DEFAULT_FSRS5_WEIGHTS],
      defaultWeights: [...DEFAULT_FSRS5_WEIGHTS],
      baselineLogLoss: baseline.logLoss,
      optimizedLogLoss: baseline.logLoss,
      baselineRmse: baseline.rmse,
      optimizedRmse: baseline.rmse,
      improvementPct: 0,
      sampleCount: safeEntries.length,
      transitionCount: baseline.transitionCount,
      cardCount: baseline.cardCount,
      confidenceTier: 'insufficient-data',
      confidenceLabel: '样本不足（沿用默认权重）',
      usedDefaultFallback: true,
    };
  }

  const lambda = Math.max(0.002, Number(priorStrength) / Math.max(4, baseline.transitionCount));
  const objective = candidateW => {
    const ev = evaluateFsrsReviewDataset(safeEntries, candidateW, { bootstrapCards: safeBootstrap });
    return ev.rawLogLoss + lambda * fsrsPriorPenalty(candidateW);
  };

  let bestW = [...DEFAULT_FSRS5_WEIGHTS];
  let bestObj = objective(bestW);
  const stepMultipliers = [0.32, 0.14, 0.05, 0.015].slice(0, Math.max(1, maxPasses));

  for (const mult of stepMultipliers) {
    let improvedInScale = true;
    let guard = 0;
    while (improvedInScale && guard < 3) {
      improvedInScale = false;
      guard++;
      for (let dim = 0; dim < 17; dim++) {
        const delta = FSRS_PRIOR_SCALES[dim] * mult;
        for (const dir of [1, -1]) {
          const probe = [...bestW];
          probe[dim] += dir * delta;
          const normalized = normalizeFsrsWeights(probe);
          const score = objective(normalized);
          if (score + 1e-9 < bestObj) {
            bestObj = score;
            bestW = normalized;
            improvedInScale = true;
            break;
          }
        }
      }
    }
  }

  const optimized = evaluateFsrsReviewDataset(safeEntries, bestW, { bootstrapCards: safeBootstrap });
  if (optimized.rawLogLoss > baseline.rawLogLoss + 1e-7 || !isCustomFsrsWeights(bestW)) {
    return {
      weights: [...DEFAULT_FSRS5_WEIGHTS],
      defaultWeights: [...DEFAULT_FSRS5_WEIGHTS],
      baselineLogLoss: baseline.logLoss,
      optimizedLogLoss: baseline.logLoss,
      baselineRmse: baseline.rmse,
      optimizedRmse: baseline.rmse,
      improvementPct: 0,
      sampleCount: safeEntries.length,
      transitionCount: baseline.transitionCount,
      cardCount: baseline.cardCount,
      confidenceTier: 'default-optimal',
      confidenceLabel: '默认权重已达最优',
      usedDefaultFallback: true,
    };
  }

  const improvementPct = baseline.rawLogLoss > 0
    ? Math.max(0, Math.round(((baseline.rawLogLoss - optimized.rawLogLoss) / baseline.rawLogLoss) * 1000) / 10)
    : 0;
  const tier = baseline.transitionCount >= 30
    ? ['personalized-strong', '高置信度专属曲线']
    : baseline.transitionCount >= 10
      ? ['personalized-moderate', '个性化稳健拟合']
      : ['bayesian-warmup', '贝叶斯平滑微调'];

  return {
    weights: bestW,
    defaultWeights: [...DEFAULT_FSRS5_WEIGHTS],
    baselineLogLoss: baseline.logLoss,
    optimizedLogLoss: optimized.logLoss,
    baselineRmse: baseline.rmse,
    optimizedRmse: optimized.rmse,
    improvementPct,
    sampleCount: safeEntries.length,
    transitionCount: baseline.transitionCount,
    cardCount: baseline.cardCount,
    confidenceTier: tier[0],
    confidenceLabel: tier[1],
    usedDefaultFallback: false,
  };
}
