import { isMap, isSeq, isScalar, parseDocument as parseYamlDocument } from '../app/node_modules/yaml/browser/index.js';

/* ============================================================================
 * MAJOR-330 (3.3.0) Part 1:
 * YAML Property Schema Inference & Controlled Metadata Type Normalizer
 * - Preserves YAML comments, UTF-8 BOM (\uFEFF), CRLF (\r\n), and exact body
 * - Strictly honors zero-fabrication policy: never invents missing dates/authors,
 *   and flags impossible calendar dates (e.g. 2026-02-30) instead of guessing.
 * ========================================================================== */

const DATE_KEY_NAMES = new Set([
  'date',
  'created',
  'updated',
  'published_date',
  'clipped_at',
  'due',
  'start_date',
  'end_date',
  'reviewed_at',
]);

const LIST_KEY_NAMES = new Set(['tags', 'aliases']);

const NUMERIC_KEY_NAMES = new Set([
  'target_words',
  'word_count',
  'chapter_order',
  'chapter_count',
  'subfolder_groups',
  'source_page',
]);

const PROTECTED_CORE_KEYS = new Set(['title']);

const STATUS_SYNONYM_MAP = new Map([
  ['todo', '待办'],
  ['to-do', '待办'],
  ['pending', '待办'],
  ['backlog', '待办'],
  ['doing', '进行中'],
  ['in-progress', '进行中'],
  ['in_progress', '进行中'],
  ['wip', '进行中'],
  ['active', '进行中'],
  ['done', '已完成'],
  ['completed', '已完成'],
  ['complete', '已完成'],
  ['finished', '已完成'],
  ['draft', '草稿'],
  ['unread', '待读'],
  ['to-read', '待读'],
  ['reading', '阅读中'],
  ['read', '已读'],
  ['writing', '写作中'],
]);

function isValidCalendarYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseAndNormalizeYamlDateValue(rawVal) {
  if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
    const y = rawVal.getUTCFullYear();
    const m = String(rawVal.getUTCMonth() + 1).padStart(2, '0');
    const d = String(rawVal.getUTCDate()).padStart(2, '0');
    return { status: 'valid', normalized: `${y}-${m}-${d}` };
  }
  const str = String(rawVal ?? '').trim();
  if (!str) return { status: 'empty', normalized: '' };

  // Match YYYY-M-D, YYYY/M/D, YYYY.M.D, YYYY年M月D日, or ISO timestamp prefix
  const m = /^(\d{4})(?:[-/.]|年)(\d{1,2})(?:[-/.]|月)(\d{1,2})(?:日)?(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(str);
  if (!m) {
    // Also support compact 8-digit YYYYMMDD when unambiguous
    const compact = /^((?:19|20)\d{2})(\d{2})(\d{2})$/.exec(str);
    if (compact) {
      const y = Number(compact[1]);
      const mo = Number(compact[2]);
      const da = Number(compact[3]);
      if (!isValidCalendarYmd(y, mo, da)) {
        return { status: 'invalid-calendar', normalized: str };
      }
      return {
        status: 'normalized',
        normalized: `${compact[1]}-${compact[2]}-${compact[3]}`,
      };
    }
    return { status: 'unrecognized', normalized: str };
  }

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarYmd(year, month, day)) {
    return { status: 'invalid-calendar', normalized: str };
  }

  const canonical = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    status: str === canonical ? 'canonical' : 'normalized',
    normalized: canonical,
  };
}

export function normalizeTagOrAliasArray(rawVal, { stripLeadingHash = true } = {}) {
  let rawItems = [];
  if (Array.isArray(rawVal)) {
    rawItems = rawVal.flatMap(item =>
      typeof item === 'string' && /[,，]/.test(item) ? item.split(/[,，]+/) : [item]
    );
  } else if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed) return [];
    rawItems = /[,，;；]/.test(trimmed)
      ? trimmed.split(/[,，;；]+/)
      : (stripLeadingHash && /\s+#/.test(trimmed) ? trimmed.split(/\s+/) : [trimmed]);
  } else if (rawVal !== null && rawVal !== undefined) {
    rawItems = [String(rawVal)];
  }

  const seen = new Set();
  const cleaned = [];
  for (const raw of rawItems) {
    let token = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    if (stripLeadingHash) token = token.replace(/^#+/, '').trim();
    if (!token) continue;
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    cleaned.push(token);
  }
  return cleaned;
}

function isEncryptedVaultNote(note, rawSource) {
  if (!note) return false;
  if (note.metadata?.inkloom_encrypted === true) return true;
  if (/^inkloom_encrypted:\s*true\s*$/im.test(String(rawSource || '').slice(0, 600))) return true;
  return false;
}

function classifyScalarValueKind(key, val) {
  if (val === null || val === undefined || val === '') return 'empty';
  if (Array.isArray(val)) return 'list';
  if (typeof val === 'boolean') return 'boolean';
  if (typeof val === 'number' && Number.isFinite(val)) return 'number';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 'empty';
    if (DATE_KEY_NAMES.has(key.toLowerCase())) {
      const parsed = parseAndNormalizeYamlDateValue(trimmed);
      if (parsed.status === 'canonical') return 'date';
      if (parsed.status === 'normalized') return 'date-noncanonical';
      return 'date-invalid';
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'date';
    if (NUMERIC_KEY_NAMES.has(key.toLowerCase()) && /^-?\d+$/.test(trimmed)) return 'number-string';
    return 'string';
  }
  return 'object';
}

function formatPreviewValue(val) {
  if (val === undefined) return '(已移除)';
  if (val === null) return 'null';
  if (Array.isArray(val)) return `[${val.join(', ')}]`;
  if (typeof val === 'string') return JSON.stringify(val);
  return String(val);
}

export function previewVaultYamlSchemaNormalization(notes = [], options = {}) {
  const {
    folderPrefix = '',
    normalizeDates = true,
    normalizeTagsAndAliases = true,
    normalizeStatusSynonyms = true,
    coerceNumericKeys = true,
    pruneEmptyKeys = true,
  } = options;

  const cleanFolder = String(folderPrefix || '')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  const lowerFolderPrefix = cleanFolder ? `${cleanFolder.toLowerCase()}/` : '';

  const keyStatsMap = new Map();
  const invalidWarnings = [];
  const notePlans = [];
  let scannedNoteCount = 0;
  let notesWithFrontmatter = 0;

  const recordKeyObservation = (key, kind, sampleVal, hasAnomaly = false) => {
    if (!keyStatsMap.has(key)) {
      keyStatsMap.set(key, {
        key,
        noteCount: 0,
        anomalyCount: 0,
        typeCounts: {},
        samples: [],
      });
    }
    const stat = keyStatsMap.get(key);
    stat.noteCount++;
    if (hasAnomaly) stat.anomalyCount++;
    stat.typeCounts[kind] = (stat.typeCounts[kind] || 0) + 1;
    const disp = formatPreviewValue(sampleVal);
    if (stat.samples.length < 3 && !stat.samples.includes(disp)) {
      stat.samples.push(disp);
    }
  };

  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || note.exists === false || note.ghost || typeof note.source !== 'string') continue;
    const rel = String(note.relativePath || note.name || '').replaceAll('\\', '/');
    if (lowerFolderPrefix && !rel.toLowerCase().startsWith(lowerFolderPrefix)) continue;
    if (isEncryptedVaultNote(note, note.source)) continue;

    scannedNoteCount++;
    const source = note.source;
    const hasBom = source.startsWith('\uFEFF');
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const fmMatch = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m.exec(source);
    if (!fmMatch || fmMatch.index !== 0) {
      if (/^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(source)) {
        invalidWarnings.push({
          noteId: note.id,
          title: note.title || note.name || rel,
          relativePath: rel,
          reason: 'YAML Frontmatter 缺少闭合分隔线 ---，已安全跳过',
        });
      }
      continue;
    }

    const yamlDoc = parseYamlDocument(fmMatch[2], { prettyErrors: false, uniqueKeys: true });
    if (yamlDoc.errors.length || !isMap(yamlDoc.contents)) {
      invalidWarnings.push({
        noteId: note.id,
        title: note.title || note.name || rel,
        relativePath: rel,
        reason: `YAML 语法错误或存在重复键名（${yamlDoc.errors[0]?.message?.split('\n')[0] || '格式无效'}），已安全跳过`,
      });
      continue;
    }

    notesWithFrontmatter++;
    let jsObj = {};
    try {
      jsObj = yamlDoc.toJS({ maxAliasCount: 50 }) || {};
    } catch {
      invalidWarnings.push({
        noteId: note.id,
        title: note.title || note.name || rel,
        relativePath: rel,
        reason: 'YAML 锚点引用过深，已安全跳过',
      });
      continue;
    }

    const changes = [];
    const keysToDelete = [];

    for (const pair of yamlDoc.contents.items) {
      const key = isScalar(pair.key) ? String(pair.key.value ?? '') : '';
      if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      const lowerKey = key.toLowerCase();
      const currentVal = jsObj[key];
      const kind = classifyScalarValueKind(key, currentVal);

      // 1. Empty value pruning (except protected core keys like title)
      const isEmptyVal =
        currentVal === null ||
        currentVal === undefined ||
        (typeof currentVal === 'string' && currentVal.trim() === '') ||
        (Array.isArray(currentVal) && currentVal.length === 0);

      if (isEmptyVal) {
        const shouldPrune = pruneEmptyKeys && !PROTECTED_CORE_KEYS.has(lowerKey);
        recordKeyObservation(key, 'empty', currentVal, shouldPrune);
        if (shouldPrune) {
          keysToDelete.push(key);
          changes.push({
            key,
            rule: 'empty-key',
            beforeDisplay: formatPreviewValue(currentVal),
            afterDisplay: '(移除空白键)',
          });
        }
        continue;
      }

      // 2. Tags / Aliases normalization to clean deduplicated array
      if (LIST_KEY_NAMES.has(lowerKey)) {
        const stripHash = lowerKey === 'tags';
        const normalizedArr = normalizeTagOrAliasArray(currentVal, { stripLeadingHash: stripHash });
        const wasSeq = isSeq(pair.value);
        const sameElements =
          Array.isArray(currentVal) &&
          wasSeq &&
          currentVal.length === normalizedArr.length &&
          currentVal.every((v, idx) => typeof v === 'string' && v === normalizedArr[idx]);

        recordKeyObservation(key, 'list', currentVal, !sameElements);
        if (normalizeTagsAndAliases && !sameElements) {
          if (normalizedArr.length === 0 && pruneEmptyKeys) {
            keysToDelete.push(key);
            changes.push({
              key,
              rule: 'list-normalize',
              beforeDisplay: formatPreviewValue(currentVal),
              afterDisplay: '(移除空白列表)',
            });
          } else {
            const seqNode = yamlDoc.createNode(normalizedArr);
            seqNode.flow = true;
            pair.value = seqNode;
            changes.push({
              key,
              rule: 'list-normalize',
              beforeDisplay: formatPreviewValue(currentVal),
              afterDisplay: formatPreviewValue(normalizedArr),
            });
          }
        }
        continue;
      }

      // 3. Date format normalization (`YYYY/M/D`, `YYYY.MM.DD`, ISO -> `YYYY-MM-DD`)
      if (DATE_KEY_NAMES.has(lowerKey) || kind === 'date' || kind === 'date-noncanonical') {
        const dateRes = parseAndNormalizeYamlDateValue(currentVal);
        if (dateRes.status === 'invalid-calendar' || dateRes.status === 'unrecognized') {
          recordKeyObservation(key, 'date-invalid', currentVal, true);
          invalidWarnings.push({
            noteId: note.id,
            title: note.title || note.name || rel,
            relativePath: rel,
            key,
            reason: `字段 ${key} 的值 ${formatPreviewValue(currentVal)} 不是合法公历日期，遵循不编造原则未自动篡改`,
          });
          continue;
        }
        const rawNodeStr = isScalar(pair.value) && typeof pair.value.source === 'string' ? pair.value.source : String(currentVal);
        const needsDateFix = dateRes.status === 'normalized' || rawNodeStr !== dateRes.normalized;
        recordKeyObservation(key, 'date', currentVal, needsDateFix);
        if (normalizeDates && needsDateFix) {
          pair.value = yamlDoc.createNode(dateRes.normalized);
          changes.push({
            key,
            rule: 'date-format',
            beforeDisplay: formatPreviewValue(rawNodeStr),
            afterDisplay: formatPreviewValue(dateRes.normalized),
          });
        }
        continue;
      }

      // 4. Status enum synonym alignment
      if (lowerKey === 'status' && typeof currentVal === 'string') {
        const trimmedStatus = currentVal.trim();
        const mappedStatus = STATUS_SYNONYM_MAP.get(trimmedStatus.toLowerCase()) || trimmedStatus;
        const needsStatusFix = mappedStatus !== currentVal;
        recordKeyObservation(key, 'status-enum', currentVal, needsStatusFix);
        if (normalizeStatusSynonyms && needsStatusFix) {
          pair.value = yamlDoc.createNode(mappedStatus);
          changes.push({
            key,
            rule: 'status-enum',
            beforeDisplay: formatPreviewValue(currentVal),
            afterDisplay: formatPreviewValue(mappedStatus),
          });
        }
        continue;
      }

      // 5. Numeric keys stored as numeric strings ("2500" -> 2500)
      if (NUMERIC_KEY_NAMES.has(lowerKey) && typeof currentVal === 'string' && /^-?\d+$/.test(currentVal.trim())) {
        const numVal = Number.parseInt(currentVal.trim(), 10);
        recordKeyObservation(key, 'number', currentVal, true);
        if (coerceNumericKeys && Number.isSafeInteger(numVal)) {
          pair.value = yamlDoc.createNode(numVal);
          changes.push({
            key,
            rule: 'number-coerce',
            beforeDisplay: formatPreviewValue(currentVal),
            afterDisplay: String(numVal),
          });
        }
        continue;
      }

      recordKeyObservation(key, kind, currentVal, false);
    }

    for (const delKey of keysToDelete) {
      yamlDoc.delete(delKey);
    }

    if (changes.length > 0) {
      const body = source.slice(fmMatch[0].length);
      const bomPrefix = hasBom ? '\uFEFF' : '';
      let nextSource;
      if (!yamlDoc.contents.items.length) {
        nextSource = bomPrefix + body;
      } else {
        const serializedYaml = yamlDoc.toString({ lineWidth: 0 }).replace(/\r?\n/g, newline);
        nextSource = fmMatch[1] + serializedYaml + fmMatch[3] + body;
      }
      if (nextSource !== source) {
        notePlans.push({
          noteId: note.id,
          title: String(note.title || note.cleanTitle || note.name || rel).replace(/\.(md|markdown)$/i, ''),
          relativePath: rel,
          changeCount: changes.length,
          changes,
          nextSource,
        });
      }
    }
  }

  const schemaSummary = [...keyStatsMap.values()]
    .map(item => {
      const dominantType = Object.entries(item.typeCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'string';
      return {
        key: item.key,
        dominantType,
        noteCount: item.noteCount,
        anomalyCount: item.anomalyCount,
        samples: item.samples,
      };
    })
    .sort((a, b) => b.anomalyCount - a.anomalyCount || b.noteCount - a.noteCount || a.key.localeCompare(b.key, 'zh-CN'));

  const totalFieldChanges = notePlans.reduce((sum, p) => sum + p.changeCount, 0);

  return {
    folderPrefix: cleanFolder,
    scannedNoteCount,
    notesWithFrontmatter,
    discoveredKeyCount: schemaSummary.length,
    affectedNoteCount: notePlans.length,
    totalFieldChanges,
    schemaSummary,
    invalidWarnings,
    notePlans,
    rollbackSnapshot: {
      createdAt: new Date().toISOString(),
      entries: notePlans.map(plan => {
        const orig = (Array.isArray(notes) ? notes : []).find(n => n.id === plan.noteId);
        return {
          noteId: plan.noteId,
          relativePath: plan.relativePath,
          originalSource: orig ? orig.source : '',
        };
      }),
    },
  };
}

/* ============================================================================
 * MAJOR-330 (3.3.0) Part 2:
 * Vault Asset & Orphan Attachment Manager + Inline Base64 Image Externalizer
 * ========================================================================== */

export const SUPPORTED_ASSET_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.svg',
  '.pdf',
  '.zip',
  '.csv',
  '.tsv',
  '.xlsx',
  '.docx',
  '.pptx',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.flac',
  '.opus',
  '.webm',
  '.mp4',
]);

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

function fnv1aHex8(input = '') {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 10);
}

function normalizePosixRelativePath(rawPath = '') {
  const parts = String(rawPath || '')
    .replaceAll('\\', '/')
    .split('/');
  const stack = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return '';
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
}

export function resolveNoteRelativeAssetPath(noteRelativePath = '', rawTarget = '') {
  let cleaned = String(rawTarget || '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  // Strip optional title suffix in Markdown links e.g. path/pic.png "Title"
  const titleIdx = cleaned.search(/\s+["']/);
  if (titleIdx > 0) cleaned = cleaned.slice(0, titleIdx).trim();
  // Strip URL query/hash
  cleaned = cleaned.split(/[?#]/)[0].trim();
  if (!cleaned || /^(?:https?:|mailto:|javascript:|vbscript:|data:|file:|\/\/)/i.test(cleaned)) {
    return '';
  }
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {}
  cleaned = cleaned.replaceAll('\\', '/');
  if (cleaned.includes(':')) return '';

  if (cleaned.startsWith('/')) {
    return normalizePosixRelativePath(cleaned.slice(1));
  }

  const noteDirParts = String(noteRelativePath || '')
    .replaceAll('\\', '/')
    .split('/');
  noteDirParts.pop(); // remove filename
  const noteDir = noteDirParts.join('/');
  return normalizePosixRelativePath(noteDir ? `${noteDir}/${cleaned}` : cleaned);
}

export function computeNoteRelativeAssetLink(noteRelativePath = '', vaultAssetRelativePath = '') {
  const cleanAsset = normalizePosixRelativePath(vaultAssetRelativePath);
  if (!cleanAsset) return '';
  const noteSegments = normalizePosixRelativePath(noteRelativePath).split('/').filter(Boolean);
  noteSegments.pop(); // note's parent folder segments
  const assetSegments = cleanAsset.split('/').filter(Boolean);

  let common = 0;
  while (
    common < noteSegments.length &&
    common < assetSegments.length &&
    noteSegments[common].toLowerCase() === assetSegments[common].toLowerCase()
  ) {
    common++;
  }

  const upMoves = Array.from({ length: noteSegments.length - common }, () => '..');
  const downMoves = assetSegments.slice(common);
  const combined = [...upMoves, ...downMoves].join('/');
  return combined || assetSegments[assetSegments.length - 1] || cleanAsset;
}

function hasSupportedAssetExtension(pathStr = '') {
  const clean = String(pathStr || '').split(/[?#]/)[0].trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx < 0) return false;
  return SUPPORTED_ASSET_EXTENSIONS.has(clean.slice(dotIdx));
}

export function extractNoteAssetReferences(note = {}) {
  const source = String(note?.source || '').replace(/^\uFEFF/, '');
  const noteRel = String(note?.relativePath || note?.name || '').replaceAll('\\', '/');
  const noteTitle = String(note?.title || note?.cleanTitle || note?.name || noteRel).replace(/\.(md|markdown)$/i, '');
  if (!source) {
    return { localReferences: [], inlineBase64Images: [] };
  }

  const lines = source.split(/\r?\n/);
  let inFrontmatter = false;
  let inFence = false;
  let fenceChar = '';

  const localReferences = [];
  const inlineBase64Images = [];
  let inlineSeq = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];

    if (i === 0 && rawLine.trim() === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (rawLine.trim() === '---' || rawLine.trim() === '...') {
        inFrontmatter = false;
      }
      continue;
    }

    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(rawLine);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;

    // Mask inline code spans so code examples are never scanned as broken/inline images
    const maskedLine = rawLine.replace(/`+[^`]*`+/g, m => ' '.repeat(m.length));

    // 1. Inline Base64 Markdown images: ![alt](data:image/...;base64,...)
    const mdDataRe = /!\[([^\]]*)\]\(\s*(data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|svg\+xml));base64,([A-Za-z0-9+/=\s]+))\s*\)/gi;
    for (const m of maskedLine.matchAll(mdDataRe)) {
      inlineSeq++;
      const altText = m[1].trim() || `配图-${inlineSeq}`;
      const mimeType = m[3].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[3].toLowerCase();
      const cleanB64 = m[4].replace(/\s+/g, '');
      const ext = MIME_TO_EXT[mimeType] || 'png';
      const estimatedBytes = Math.max(1, Math.floor((cleanB64.length * 3) / 4) - (cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0));
      const stem = (noteRel.split('/').pop() || 'note')
        .replace(/\.(md|markdown)$/i, '')
        .replace(/[\\/:*?"<>|#\[\]\s]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'note';
      const hashTag = fnv1aHex8(cleanB64);
      const suggestedAssetPath = `assets/${stem}-${hashTag}.${ext}`;
      inlineBase64Images.push({
        id: `${note.id || noteRel}:b64:${lineNum}:${inlineSeq}`,
        noteId: note.id || noteRel,
        noteTitle,
        noteRelativePath: noteRel,
        lineNum,
        altText,
        mimeType,
        ext,
        base64Data: cleanB64,
        estimatedBytes,
        suggestedAssetPath,
        relativeMarkdownLink: computeNoteRelativeAssetLink(noteRel, suggestedAssetPath),
      });
    }

    // 2. Markdown image / attachment links: ![alt](target) or [label](target.ext)
    const mdLinkRe = /(!?)\[([^\]]*)\]\((<[^>\r\n]+>|[^)\r\n]+)\)/g;
    for (const m of maskedLine.matchAll(mdLinkRe)) {
      const isBang = m[1] === '!';
      const rawTarget = m[3].trim();
      if (/^<?data:/i.test(rawTarget)) continue;
      const resolved = resolveNoteRelativeAssetPath(noteRel, rawTarget);
      if (!resolved) continue;
      if (!isBang && !hasSupportedAssetExtension(resolved)) continue;
      if (/\.(?:md|markdown)$/i.test(resolved)) continue;
      localReferences.push({
        noteId: note.id || noteRel,
        noteTitle,
        noteRelativePath: noteRel,
        lineNum,
        syntax: 'markdown',
        rawTarget: rawTarget.replace(/^<|>$/g, '').trim(),
        resolvedPath: resolved,
        vaultRootFallbackPath: normalizePosixRelativePath(rawTarget.replace(/^<|>$/g, '').split(/[?#]/)[0]),
      });
    }

    // 3. Obsidian WikiEmbeds for asset files: ![[diagram.png]] or ![[assets/chart.svg|480]]
    const wikiEmbedRe = /!\[\[([^\][\r\n]+?)\]\]/g;
    for (const m of maskedLine.matchAll(wikiEmbedRe)) {
      const targetPart = m[1].split('|')[0].split('#')[0].trim();
      if (!targetPart || !hasSupportedAssetExtension(targetPart)) continue;
      const resolved = resolveNoteRelativeAssetPath(noteRel, targetPart);
      const rootFallback = normalizePosixRelativePath(targetPart);
      localReferences.push({
        noteId: note.id || noteRel,
        noteTitle,
        noteRelativePath: noteRel,
        lineNum,
        syntax: 'wikilink',
        rawTarget: targetPart,
        resolvedPath: resolved || rootFallback,
        vaultRootFallbackPath: rootFallback,
      });
    }

    // 4. HTML <img src="..."> tags
    const htmlImgRe = /<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi;
    for (const m of maskedLine.matchAll(htmlImgRe)) {
      const srcVal = m[1].trim();
      if (/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|svg\+xml);base64,/i.test(srcVal)) {
        continue;
      }
      const resolved = resolveNoteRelativeAssetPath(noteRel, srcVal);
      if (!resolved) continue;
      localReferences.push({
        noteId: note.id || noteRel,
        noteTitle,
        noteRelativePath: noteRel,
        lineNum,
        syntax: 'html-img',
        rawTarget: srcVal,
        resolvedPath: resolved,
        vaultRootFallbackPath: normalizePosixRelativePath(srcVal.split(/[?#]/)[0]),
      });
    }
  }

  return { localReferences, inlineBase64Images };
}

export function auditVaultAssets(notes = [], vaultAssets = [], options = {}) {
  const minInlineBytes = Math.max(0, Number(options.minInlineBytes ?? 0));
  const rawCorpusPaths = new Set(
    (Array.isArray(options.rawFiles) ? options.rawFiles : [])
      .map(rf => normalizePosixRelativePath(rf?.relativePath || '').toLowerCase())
      .filter(Boolean)
  );

  // Normalize scanned vault assets (excluding `raw/` read-only research corpus)
  const assetByLowerPath = new Map();
  const assetsByFileName = new Map();
  let totalAssetBytes = 0;

  for (const item of Array.isArray(vaultAssets) ? vaultAssets : []) {
    const rel = normalizePosixRelativePath(item?.relativePath || item?.path || '');
    if (!rel || rel.toLowerCase().startsWith('raw/')) continue;
    const lower = rel.toLowerCase();
    if (assetByLowerPath.has(lower)) continue;
    const name = item?.name || rel.split('/').pop() || rel;
    const sizeBytes = Math.max(0, Number(item?.sizeBytes ?? 0));
    const ext = (item?.ext || (name.includes('.') ? `.${name.split('.').pop()}` : '')).toLowerCase();
    const record = {
      relativePath: rel,
      name,
      sizeBytes,
      ext,
      referencedBy: [],
    };
    assetByLowerPath.set(lower, record);
    totalAssetBytes += sizeBytes;

    const lowerName = name.toLowerCase();
    if (!assetsByFileName.has(lowerName)) assetsByFileName.set(lowerName, []);
    assetsByFileName.get(lowerName).push(record);
  }

  const brokenReferences = [];
  const inlineBase64Images = [];

  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || note.exists === false || note.ghost || typeof note.source !== 'string') continue;
    if (isEncryptedVaultNote(note, note.source)) continue;

    const extracted = extractNoteAssetReferences(note);
    for (const inlineImg of extracted.inlineBase64Images) {
      if (inlineImg.estimatedBytes >= minInlineBytes) {
        inlineBase64Images.push(inlineImg);
      }
    }

    for (const ref of extracted.localReferences) {
      const directHit =
        assetByLowerPath.get(ref.resolvedPath.toLowerCase()) ||
        assetByLowerPath.get(ref.vaultRootFallbackPath.toLowerCase());

      if (directHit) {
        directHit.referencedBy.push({
          noteId: ref.noteId,
          noteTitle: ref.noteTitle,
          noteRelativePath: ref.noteRelativePath,
          lineNum: ref.lineNum,
        });
        continue;
      }

      // Support Obsidian shortest-filename resolution for ![[pic.png]] or unique basename in assets/
      const baseName = ref.rawTarget.split('/').pop()?.toLowerCase() || '';
      const sameNameCandidates = baseName ? (assetsByFileName.get(baseName) || []) : [];
      if (ref.syntax === 'wikilink' && sameNameCandidates.length === 1) {
        sameNameCandidates[0].referencedBy.push({
          noteId: ref.noteId,
          noteTitle: ref.noteTitle,
          noteRelativePath: ref.noteRelativePath,
          lineNum: ref.lineNum,
        });
        continue;
      }

      // Ignore links pointing to an existing `raw/` file
      if (
        rawCorpusPaths.has(ref.resolvedPath.toLowerCase()) ||
        rawCorpusPaths.has(ref.vaultRootFallbackPath.toLowerCase())
      ) {
        continue;
      }

      brokenReferences.push({
        noteId: ref.noteId,
        noteTitle: ref.noteTitle,
        noteRelativePath: ref.noteRelativePath,
        lineNum: ref.lineNum,
        rawTarget: ref.rawTarget,
        resolvedPath: ref.resolvedPath,
      });
    }
  }

  const referencedAssets = [];
  const orphanAssets = [];
  let orphanBytes = 0;

  for (const asset of assetByLowerPath.values()) {
    if (asset.referencedBy.length > 0) {
      referencedAssets.push(asset);
    } else {
      orphanAssets.push({
        relativePath: asset.relativePath,
        name: asset.name,
        sizeBytes: asset.sizeBytes,
        ext: asset.ext,
      });
      orphanBytes += asset.sizeBytes;
    }
  }

  referencedAssets.sort((a, b) => b.referencedBy.length - a.referencedBy.length || a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
  orphanAssets.sort((a, b) => b.sizeBytes - a.sizeBytes || a.relativePath.localeCompare(b.relativePath, 'zh-CN'));

  const potentialSavedBytes = inlineBase64Images.reduce((sum, img) => sum + img.base64Data.length, 0);

  return {
    totalAssetFiles: assetByLowerPath.size,
    totalAssetBytes,
    referencedCount: referencedAssets.length,
    orphanCount: orphanAssets.length,
    orphanBytes,
    brokenCount: brokenReferences.length,
    inlineBase64Count: inlineBase64Images.length,
    potentialSavedBytes,
    referencedAssets,
    orphanAssets,
    brokenReferences,
    inlineBase64Images,
  };
}

export function externalizeNoteInlineBase64Images(note = {}, options = {}) {
  const source = String(note?.source || '');
  if (!source || isEncryptedVaultNote(note, source)) {
    return { changed: false, extractedAssets: [], nextSource: source, savedChars: 0 };
  }

  const minInlineBytes = Math.max(0, Number(options.minInlineBytes ?? 0));
  const targetFolder = normalizePosixRelativePath(options.targetFolder || 'assets') || 'assets';
  const noteRel = String(note?.relativePath || note?.name || 'note.md').replaceAll('\\', '/');
  const stem = (noteRel.split('/').pop() || 'note')
    .replace(/\.(md|markdown)$/i, '')
    .replace(/[\\/:*?"<>|#\[\]\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'note';

  const hasBom = source.startsWith('\uFEFF');
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const withoutBom = hasBom ? source.slice(1) : source;
  const rawLines = withoutBom.split(/\r?\n/);

  let inFrontmatter = false;
  let inFence = false;
  let fenceChar = '';
  const extractedMap = new Map();

  const updatedLines = rawLines.map((line, idx) => {
    if (idx === 0 && line.trim() === '---') {
      inFrontmatter = true;
      return line;
    }
    if (inFrontmatter) {
      if (line.trim() === '---' || line.trim() === '...') inFrontmatter = false;
      return line;
    }
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      return line;
    }
    if (inFence) return line;

    // Protect inline code spans on this line while replacing Markdown data:image/...;base64,... outside code spans
    const codeSpans = [];
    for (const cm of line.matchAll(/`+[^`]*`+/g)) {
      codeSpans.push([cm.index, cm.index + cm[0].length]);
    }
    const isInsideCode = (from, to) => codeSpans.some(([s, e]) => from < e && to > s);

    const mdDataRe = /!\[([^\]]*)\]\(\s*(data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|svg\+xml));base64,([A-Za-z0-9+/=\s]+))\s*\)/gi;
    let outLine = '';
    let cursor = 0;
    for (const m of line.matchAll(mdDataRe)) {
      const mStart = m.index;
      const mEnd = m.index + m[0].length;
      if (isInsideCode(mStart, mEnd)) continue;

      const altText = m[1];
      const mimeType = m[3].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[3].toLowerCase();
      const cleanB64 = m[4].replace(/\s+/g, '');
      const estimatedBytes = Math.max(1, Math.floor((cleanB64.length * 3) / 4) - (cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0));
      if (estimatedBytes < minInlineBytes) continue;

      const ext = MIME_TO_EXT[mimeType] || 'png';
      const hashTag = fnv1aHex8(cleanB64);
      const assetRelPath = `${targetFolder}/${stem}-${hashTag}.${ext}`;
      const mdRelLink = computeNoteRelativeAssetLink(noteRel, assetRelPath);

      if (!extractedMap.has(assetRelPath)) {
        extractedMap.set(assetRelPath, {
          relativePath: assetRelPath,
          mimeType,
          ext,
          base64Data: cleanB64,
          byteLength: estimatedBytes,
        });
      }

      outLine += line.slice(cursor, mStart) + `![${altText}](${mdRelLink})`;
      cursor = mEnd;
    }
    outLine += line.slice(cursor);
    return outLine;
  });

  const nextSource = (hasBom ? '\uFEFF' : '') + updatedLines.join(newline);
  const extractedAssets = [...extractedMap.values()];
  return {
    changed: nextSource !== source,
    extractedAssets,
    nextSource,
    savedChars: Math.max(0, source.length - nextSource.length),
  };
}
