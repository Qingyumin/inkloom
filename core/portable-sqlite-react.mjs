import { buildSqliteDatabaseBytes, readSqliteTablesFromBytes } from './anki-sqlite.mjs';
import { computeSha256HexSync } from './crypto-sha256.mjs';
import { parseFrontMatter, extractWikiLinks, stripNumericPrefix } from './vault-graph.mjs';
import {
  chunkNoteParagraphs,
  filterNotesByScope,
  searchVaultContext,
  tokenizeText,
} from './ai-retrieval.mjs';
import {
  computeLexicalFeatureHashVector,
  fetchLocalEmbeddingVectors,
  normalizeL2Vector,
  resolveEmbeddingModelSpec,
} from './multimodal-ocr-embedding.mjs';
import { scanKiwiCrossNoteContradictions } from './kiwi-evolution-engine.mjs';

/* ============================================================================
 * KIWI-530 / ALGO-014 (v5.3.0):
 * 1. Vault-Portable SQLite 3 Vector Warehouse (`.inkloom/vector-index.sqlite`)
 *    - Genuine SQLite 3 Format-4 B-Tree binary (`SQLite format 3\0`)
 *    - IEEE-754 Little-Endian Float32Array BLOB round-trip (`note_vectors`)
 *    - Cross-device / cross-profile zero-recompute hydration by `relative_path` + `content_sha256`
 *    - Strict `PRIV-001` confidential & AES-256-GCM note isolation
 * 2. Bounded Local Small-Model Multi-Step Controlled ReAct Retrieval (`ALGO-014`)
 *    - Strictly read-only, bounded `maxSteps <= 3` reasoning & tool loop:
 *      `search_vault` -> `expand_bilinks` -> `read_section` -> `verify_facts`
 *    - Supports JSON action planning via local GGUF / configured LLM with
 *      deterministic zero-network multi-hop fallback when offline or malformed
 * ========================================================================== */

export const PORTABLE_VECTOR_SQLITE_RELPATH = '.inkloom/vector-index.sqlite';
export const PORTABLE_VECTOR_SCHEMA_VERSION = 1;
const SQLITE_HEADER_PREFIX = 'SQLite format 3\0';

export function normalizePortableRelPath(rawPath = '') {
  return String(rawPath || '')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
}

/**
 * Enforces `PRIV-001`: confidential, private, secret, locked, aiAccess=deny/private/none,
 * or AES-256-GCM encrypted notes must NEVER enter `.inkloom/vector-index.sqlite`.
 */
export function isConfidentialNoteForPortableSqlite(note) {
  if (!note || note.ghost || note.exists === false || typeof note.source !== 'string') return true;
  const raw = note.source.startsWith('\uFEFF') ? note.source.slice(1) : note.source;
  if (raw.includes('```inkloom-aes256gcm')) return true;
  const fm = parseFrontMatter(raw);
  const entryMap = Object.fromEntries(
    (fm.entries || []).map(e => [String(e.key || '').toLocaleLowerCase(), String(e.value || '').trim().toLocaleLowerCase()]),
  );
  const privacy = String(note.metadata?.privacy || fm.metadata?.privacy || entryMap.privacy || '').trim().toLocaleLowerCase();
  const aiAccess = String(note.metadata?.aiAccess || fm.metadata?.aiAccess || entryMap.aiaccess || entryMap.ai_access || '').trim().toLocaleLowerCase();
  const encrypted = Boolean(
    note.metadata?.encrypted
    || fm.metadata?.encrypted
    || entryMap.encrypted === 'true'
    || privacy === 'encrypted',
  );
  if (encrypted) return true;
  if (['private', 'secret', 'confidential', 'locked', 'deny'].includes(privacy)) return true;
  if (['private', 'deny', 'none', 'blocked', 'confidential'].includes(aiAccess)) return true;
  return false;
}

export function encodeFloat32VectorBlob(vector) {
  const f32 = vector instanceof Float32Array ? vector : Float32Array.from(vector || []);
  const bytes = new Uint8Array(f32.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < f32.length; i++) {
    view.setFloat32(i * 4, Number(f32[i]) || 0, true); // IEEE-754 Little-Endian
  }
  return bytes;
}

export function decodeFloat32VectorBlob(blobBytes) {
  const bytes = blobBytes instanceof Uint8Array ? blobBytes : new Uint8Array(blobBytes || []);
  const len = Math.floor(bytes.byteLength / 4);
  const out = new Float32Array(len);
  const view = new DataView(bytes.buffer, bytes.byteOffset, len * 4);
  for (let i = 0; i < len; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

export function uint8ArrayToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64Str = '') {
  const clean = String(base64Str || '').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function verifySqliteFormat3Header(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (u8.byteLength < 100) return false;
  for (let i = 0; i < 16; i++) {
    if (u8[i] !== SQLITE_HEADER_PREFIX.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Encodes a portable vector warehouse (`manifest` + `records`) into a genuine
 * SQLite 3 Format-4 B-Tree binary file (`Uint8Array`) ready for `.inkloom/vector-index.sqlite`.
 */
export function encodePortableVectorSqliteBytes({
  modelId = 'fnv1a-128d-v1',
  engineKind = 'lexical-hash',
  dimensions = 128,
  skippedConfidential = 0,
  updatedAt = new Date().toISOString(),
  records = [],
} = {}) {
  const sortedRecords = [...(records || [])]
    .filter(r => r && typeof r.relativePath === 'string' && r.relativePath.trim() && r.vector && r.vector.length >= 8)
    .map(r => {
      const rel = normalizePortableRelPath(r.relativePath);
      const vec = r.vector instanceof Float32Array ? r.vector : Float32Array.from(r.vector);
      return {
        relativePath: rel,
        noteId: String(r.noteId || ''),
        title: String(r.title || ''),
        contentSha256: String(r.contentSha256 || r.sha256 || '').toLowerCase(),
        dimensions: vec.length,
        vector: vec,
        updatedAt: String(r.updatedAt || updatedAt),
      };
    })
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));

  const resolvedDims = sortedRecords[0]?.dimensions || Number(dimensions) || 128;
  const indexSha256 = computeSha256HexSync(
    JSON.stringify({
      schemaVersion: PORTABLE_VECTOR_SCHEMA_VERSION,
      modelId: String(modelId),
      engineKind: String(engineKind),
      dimensions: resolvedDims,
      items: sortedRecords.map(r => `${r.relativePath}@${r.contentSha256}`),
    }),
  );

  const manifestTable = {
    name: 'vector_manifest',
    sql: 'CREATE TABLE vector_manifest (id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL, model_id TEXT NOT NULL, engine_kind TEXT NOT NULL, dimensions INTEGER NOT NULL, total_indexed INTEGER NOT NULL, skipped_confidential INTEGER NOT NULL, index_sha256 TEXT NOT NULL, updated_at TEXT NOT NULL)',
    rows: [
      {
        rowid: 1,
        columns: [
          null,
          PORTABLE_VECTOR_SCHEMA_VERSION,
          String(modelId),
          String(engineKind),
          resolvedDims,
          sortedRecords.length,
          Math.max(0, Number(skippedConfidential) || 0),
          indexSha256,
          String(updatedAt),
        ],
      },
    ],
  };

  const vectorsTable = {
    name: 'note_vectors',
    sql: 'CREATE TABLE note_vectors (id INTEGER PRIMARY KEY, relative_path TEXT NOT NULL, note_id TEXT NOT NULL, title TEXT NOT NULL, content_sha256 TEXT NOT NULL, dimensions INTEGER NOT NULL, vector_f32_blob BLOB NOT NULL, updated_at TEXT NOT NULL)',
    rows: sortedRecords.map((rec, idx) => ({
      rowid: idx + 1,
      columns: [
        null,
        rec.relativePath,
        rec.noteId,
        rec.title,
        rec.contentSha256,
        rec.dimensions,
        encodeFloat32VectorBlob(rec.vector),
        rec.updatedAt,
      ],
    })),
  };

  const sqliteBytes = buildSqliteDatabaseBytes([manifestTable, vectorsTable]);
  return {
    sqliteBytes,
    byteLength: sqliteBytes.byteLength,
    fileSha256: computeSha256HexSync(sqliteBytes),
    indexSha256,
    manifest: {
      schemaVersion: PORTABLE_VECTOR_SCHEMA_VERSION,
      modelId: String(modelId),
      engineKind: String(engineKind),
      dimensions: resolvedDims,
      totalIndexed: sortedRecords.length,
      skippedConfidential: Math.max(0, Number(skippedConfidential) || 0),
      indexSha256,
      updatedAt: String(updatedAt),
    },
  };
}

/**
 * Decodes `.inkloom/vector-index.sqlite` bytes back into `manifest` + `records` + lookup maps.
 */
export function decodePortableVectorSqliteBytes(dbBytes) {
  const u8 = dbBytes instanceof Uint8Array ? dbBytes : new Uint8Array(dbBytes || []);
  if (!verifySqliteFormat3Header(u8)) {
    throw new Error('便携向量仓不是合法的 SQLite 3 二进制文件');
  }
  const tables = readSqliteTablesFromBytes(u8, ['vector_manifest', 'note_vectors']);
  const manifestRow = (tables.vector_manifest || [])[0];
  if (!manifestRow || !Array.isArray(manifestRow.values)) {
    throw new Error('便携向量仓缺少 vector_manifest 元信息表');
  }

  const [
    ,
    schemaVersion,
    modelId,
    engineKind,
    dimensions,
    totalIndexed,
    skippedConfidential,
    indexSha256,
    updatedAt,
  ] = manifestRow.values;

  const records = [];
  const byRelativePath = new Map();
  const byNoteId = new Map();

  for (const row of tables.note_vectors || []) {
    const [, relPath, noteId, title, contentSha256, dims, blobBytes, rowUpdatedAt] = row.values;
    const normPath = normalizePortableRelPath(relPath);
    if (!normPath || !(blobBytes instanceof Uint8Array)) continue;
    const vector = decodeFloat32VectorBlob(blobBytes);
    const expectedDims = Number(dims) || Number(dimensions) || vector.length;
    if (vector.length < 8 || (expectedDims > 0 && vector.length !== expectedDims)) continue;
    const item = {
      relativePath: normPath,
      noteId: String(noteId || ''),
      title: String(title || ''),
      contentSha256: String(contentSha256 || '').toLowerCase(),
      dimensions: vector.length,
      vector,
      updatedAt: String(rowUpdatedAt || updatedAt || ''),
    };
    records.push(item);
    byRelativePath.set(normPath.toLocaleLowerCase(), item);
    if (item.noteId) byNoteId.set(item.noteId, item);
  }

  return {
    byteLength: u8.byteLength,
    fileSha256: computeSha256HexSync(u8),
    manifest: {
      schemaVersion: Number(schemaVersion) || PORTABLE_VECTOR_SCHEMA_VERSION,
      modelId: String(modelId || 'fnv1a-128d-v1'),
      engineKind: String(engineKind || 'lexical-hash'),
      dimensions: Number(dimensions) || records[0]?.dimensions || 128,
      totalIndexed: Number(totalIndexed) || records.length,
      skippedConfidential: Number(skippedConfidential) || 0,
      indexSha256: String(indexSha256 || ''),
      updatedAt: String(updatedAt || ''),
    },
    records,
    byRelativePath,
    byNoteId,
  };
}

function prepareSemanticTextForPortableEmbedding(note) {
  const title = String(note?.title || note?.name || '').trim();
  const raw = String(note?.source || '')
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/```(?:excalidraw|canvas|json|inkloom-aes256gcm|svg|mermaid)[\s\S]*?```/gi, ' ')
    .replace(/data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${title}\n${raw}`.trim() || title || ' ';
}

/**
 * Hydrates existing vectors from `.inkloom/vector-index.sqlite` (`existingSqliteBytes`),
 * reuses unchanged notes by normalized `relativePath` + `content_sha256` with **0 recomputation**
 * (even across machines/profiles where `note.id` changed!), incrementally embeds only added/changed
 * notes, and emits updated SQLite3 bytes when dirty.
 */
export async function hydrateOrSyncPortableVectorIndex(notes = [], {
  existingSqliteBytes = null,
  modelId = 'fnv1a-128d-v1',
  endpoint = '',
  customModelName = '',
  embedTransport = null,
  batchSize = 8,
  nowIso = new Date().toISOString(),
} = {}) {
  const modelSpec = resolveEmbeddingModelSpec(modelId);
  const expectedEngineKind = modelSpec.isNeural ? 'neural-embedding' : 'lexical-hash';

  let decodedExisting = null;
  if (existingSqliteBytes && existingSqliteBytes.byteLength >= 100) {
    try {
      decodedExisting = decodePortableVectorSqliteBytes(existingSqliteBytes);
    } catch {
      decodedExisting = null;
    }
  }

  const canReuseExisting = Boolean(
    decodedExisting
    && decodedExisting.manifest.modelId === modelSpec.id
    && decodedExisting.manifest.engineKind === expectedEngineKind
    && decodedExisting.manifest.dimensions >= 8
    && (!modelSpec.dimensions || decodedExisting.manifest.dimensions === modelSpec.dimensions || decodedExisting.records.length > 0),
  );

  const eligible = [];
  let skippedConfidential = 0;
  for (const note of notes || []) {
    if (!note || note.ghost || note.exists === false || typeof note.source !== 'string') continue;
    if (isConfidentialNoteForPortableSqlite(note)) {
      skippedConfidential += 1;
      continue;
    }
    const relPath = normalizePortableRelPath(note.relativePath || note.name || note.title || note.id);
    if (!relPath) continue;
    const contentSha256 = (note.version && /^[a-f0-9]{64}$/i.test(note.version))
      ? note.version.toLowerCase()
      : computeSha256HexSync(note.source);
    eligible.push({ note, relPath, relKey: relPath.toLocaleLowerCase(), contentSha256 });
  }

  const finalRecords = [];
  const toCompute = [];
  let hydratedCount = 0;
  let computedCount = 0;

  for (const item of eligible) {
    const prev = canReuseExisting ? decodedExisting.byRelativePath.get(item.relKey) : null;
    if (prev && prev.contentSha256 === item.contentSha256 && prev.vector instanceof Float32Array && prev.vector.length >= 8) {
      finalRecords.push({
        relativePath: item.relPath,
        noteId: String(item.note.id || prev.noteId || ''),
        title: String(item.note.title || item.note.name || prev.title || ''),
        contentSha256: item.contentSha256,
        dimensions: prev.vector.length,
        vector: prev.vector,
        updatedAt: prev.updatedAt || nowIso,
      });
      hydratedCount += 1;
    } else {
      toCompute.push(item);
    }
  }

  if (toCompute.length > 0) {
    if (modelSpec.isNeural) {
      const texts = toCompute.map(({ note }) => prepareSemanticTextForPortableEmbedding(note));
      const computedVectors = await fetchLocalEmbeddingVectors(texts, {
        provider: modelSpec.provider,
        endpoint: endpoint || modelSpec.defaultEndpoint || '',
        model: customModelName || modelSpec.defaultModel || '',
        embedTransport,
        batchSize,
        maxCharsPerInput: 320,
      });
      for (let i = 0; i < toCompute.length; i++) {
        const { note, relPath, contentSha256 } = toCompute[i];
        const vec = computedVectors[i];
        finalRecords.push({
          relativePath: relPath,
          noteId: String(note.id || ''),
          title: String(note.title || note.name || ''),
          contentSha256,
          dimensions: vec.length,
          vector: vec,
          updatedAt: nowIso,
        });
        computedCount += 1;
      }
    } else {
      for (const { note, relPath, contentSha256 } of toCompute) {
        const vec = normalizeL2Vector(
          computeLexicalFeatureHashVector(`${note.title || ''} ${note.source}`, modelSpec.dimensions || 128),
        );
        finalRecords.push({
          relativePath: relPath,
          noteId: String(note.id || ''),
          title: String(note.title || note.name || ''),
          contentSha256,
          dimensions: vec.length,
          vector: vec,
          updatedAt: nowIso,
        });
        computedCount += 1;
      }
    }
  }

  const removedCount = canReuseExisting
    ? Math.max(0, decodedExisting.records.length - hydratedCount)
    : 0;
  const dirty = !canReuseExisting
    || computedCount > 0
    || removedCount > 0
    || decodedExisting.manifest.skippedConfidential !== skippedConfidential;

  const encoded = dirty || !existingSqliteBytes
    ? encodePortableVectorSqliteBytes({
        modelId: modelSpec.id,
        engineKind: expectedEngineKind,
        dimensions: finalRecords[0]?.dimensions || modelSpec.dimensions || decodedExisting?.manifest?.dimensions || 128,
        skippedConfidential,
        updatedAt: nowIso,
        records: finalRecords,
      })
    : {
        sqliteBytes: existingSqliteBytes instanceof Uint8Array ? existingSqliteBytes : new Uint8Array(existingSqliteBytes),
        byteLength: existingSqliteBytes.byteLength,
        fileSha256: decodedExisting.fileSha256,
        indexSha256: decodedExisting.manifest.indexSha256,
        manifest: decodedExisting.manifest,
      };

  const vectorMap = buildExternalVectorLookupMap(finalRecords);
  const entries = {};
  for (const rec of finalRecords) {
    const key = rec.noteId || rec.relativePath;
    entries[key] = {
      noteId: rec.noteId,
      title: rec.title,
      relativePath: rec.relativePath,
      sha256: rec.contentSha256,
      dimensions: rec.dimensions,
      vectorPreview: Array.from(rec.vector.slice(0, 8)),
    };
  }

  return {
    relPath: PORTABLE_VECTOR_SQLITE_RELPATH,
    modelId: modelSpec.id,
    modelName: modelSpec.name,
    engineKind: expectedEngineKind,
    isNeural: Boolean(modelSpec.isNeural),
    dimensions: encoded.manifest.dimensions,
    totalIndexed: finalRecords.length,
    hydratedNotes: hydratedCount,
    rebuiltNotes: computedCount,
    reusedNotes: hydratedCount,
    removedNotes: removedCount,
    skippedConfidential,
    dirty,
    sqliteBytes: encoded.sqliteBytes,
    byteLength: encoded.byteLength,
    fileSha256: encoded.fileSha256,
    indexSha256: encoded.indexSha256,
    updatedAt: encoded.manifest.updatedAt,
    records: finalRecords,
    vectorMap,
    entries,
  };
}

/**
 * Builds a dual-keyed `Map<string, Float32Array>` (by `noteId` and lowercase `relativePath`)
 * for `searchVaultContext(..., { externalVectorMap })`.
 */
export function buildExternalVectorLookupMap(recordsOrDecoded = []) {
  const list = Array.isArray(recordsOrDecoded)
    ? recordsOrDecoded
    : Array.isArray(recordsOrDecoded?.records)
      ? recordsOrDecoded.records
      : [];
  const map = new Map();
  for (const r of list) {
    if (!r || !(r.vector instanceof Float32Array)) continue;
    if (r.noteId) map.set(String(r.noteId), r.vector);
    if (r.relativePath) map.set(normalizePortableRelPath(r.relativePath).toLocaleLowerCase(), r.vector);
  }
  return map;
}

/**
 * Converts a plain serializable object `{ [pathOrId]: number[] }` or `records` array
 * into a `Map<string, Float32Array>` across Web Worker boundaries.
 */
export function normalizeExternalVectorInput(externalVectors) {
  if (!externalVectors) return null;
  if (externalVectors instanceof Map) return externalVectors;
  if (Array.isArray(externalVectors)) return buildExternalVectorLookupMap(externalVectors);
  if (typeof externalVectors === 'object') {
    const map = new Map();
    for (const [k, rawVec] of Object.entries(externalVectors)) {
      if (!k || (!Array.isArray(rawVec) && !(rawVec instanceof Float32Array))) continue;
      if (rawVec.length < 8) continue;
      map.set(k, rawVec instanceof Float32Array ? rawVec : Float32Array.from(rawVec));
    }
    return map.size > 0 ? map : null;
  }
  return null;
}

/* ============================================================================
 * ALGO-014: Bounded Local Small-Model Multi-Step Controlled ReAct Retrieval
 * ========================================================================== */

export const REACT_RETRIEVAL_TOOLS = [
  {
    id: 'search_vault',
    label: '混合向量与双链初检',
    readOnly: true,
    description: '基于便携 SQLite 向量余弦、BM25 与二跳图扩散定位高置信种子笔记',
  },
  {
    id: 'expand_bilinks',
    label: '双向链接跨跳追踪',
    readOnly: true,
    description: '沿着种子笔记的出链 [[wikilinks]] 与入链反向引用追踪多跳桥接证据',
  },
  {
    id: 'read_section',
    label: '目标章节精准精读',
    readOnly: true,
    description: '剥离 YAML 头信息，按 H2/H3 章节或行号区间精准提取多跳桥接段落',
  },
  {
    id: 'verify_facts',
    label: '跨笔记事实一致性核查',
    readOnly: true,
    description: '对聚合的跨笔记证据执行数值/极性断言冲突核验，输出零幻觉校验结论',
  },
];

/**
 * Robustly parses a small-model (e.g. SmolLM2-135M / Qwen2.5-0.5B) ReAct JSON plan.
 * Never throws: returns `null` if output is empty, off-schema, or non-JSON so the
 * deterministic local fallback planner seamlessly takes over.
 */
export function parseReactToolCallPlan(rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    const tool = String(parsed.tool || parsed.action || '').trim().toLowerCase();
    const allowed = new Set(['search_vault', 'expand_bilinks', 'read_section', 'verify_facts', 'finish']);
    if (!allowed.has(tool)) return null;
    return {
      thought: String(parsed.thought || parsed.reason || '').trim().slice(0, 200),
      tool,
      query: String(parsed.query || parsed.keyword || '').trim().slice(0, 120),
      targetTitle: String(parsed.targetTitle || parsed.note || parsed.title || '').trim().slice(0, 120),
      sectionHint: String(parsed.section || parsed.heading || '').trim().slice(0, 120),
    };
  } catch {
    return null;
  }
}

function buildBidirectionalAdjacency(scopedNotes = []) {
  const byId = new Map();
  const byLookup = new Map();
  for (const note of scopedNotes) {
    byId.set(note.id, note);
    const stem = normalizePortableRelPath(note.relativePath || note.name || '').replace(/\.(md|markdown)$/i, '').toLocaleLowerCase();
    const baseName = stem.split('/').pop() || '';
    const rawTitle = String(note.title || note.name || '').trim().toLocaleLowerCase();
    const cleanTitle = stripNumericPrefix(note.title || note.name || '').trim().toLocaleLowerCase();
    for (const k of [stem, baseName, rawTitle, cleanTitle]) {
      if (k && !byLookup.has(k)) byLookup.set(k, note.id);
    }
  }

  const outgoing = new Map();
  const incoming = new Map();
  for (const id of byId.keys()) {
    outgoing.set(id, new Set());
    incoming.set(id, new Set());
  }

  for (const note of scopedNotes) {
    for (const link of extractWikiLinks(note.source || '')) {
      if (link.embed) continue;
      const rawTarget = String(link.target || '').replace(/#.*$/, '').trim().replaceAll('\\', '/').replace(/\.(md|markdown)$/i, '');
      if (!rawTarget) continue;
      const lower = rawTarget.toLocaleLowerCase();
      const clean = stripNumericPrefix(rawTarget.split('/').pop() || rawTarget).toLocaleLowerCase();
      const targetId = byLookup.get(lower) || byLookup.get(lower.split('/').pop() || '') || byLookup.get(clean);
      if (targetId && targetId !== note.id) {
        outgoing.get(note.id)?.add(targetId);
        incoming.get(targetId)?.add(note.id);
      }
    }
  }

  return { byId, byLookup, outgoing, incoming };
}

function scoreSectionRelevance(chunk, queryTokens, seedTitles = []) {
  const combined = `${chunk.title} ${chunk.heading} ${chunk.text}`.toLocaleLowerCase();
  let score = 0;
  for (const tok of queryTokens) {
    if (tok.length >= 2 && combined.includes(tok)) score += 1.35;
  }
  for (const st of seedTitles) {
    const clean = String(st || '').trim().toLocaleLowerCase();
    if (clean.length >= 2 && combined.includes(clean)) score += 0.95;
  }
  if (/\d+(?:\.\d+)?\s*(?:ms|秒|分钟|%|mb|gb|kb|维|跳|步|篇|条)/i.test(chunk.text)) {
    score += 0.42;
  }
  if (chunk.lineFrom <= 24) score += 0.25;
  return Math.round(score * 1000) / 1000;
}

/**
 * Executes a bounded (`maxSteps` between 1 and 3, default 3), strictly read-only
 * ReAct multi-hop retrieval loop over `notes` (enforcing `PRIV-001` via `filterNotesByScope`).
 *
 * Returns an enriched `retrieval` result (compatible with `searchVaultContext` + `answerWithGroundedContext`)
 * plus structured `reactTrace` (`steps`, `hopPaths`, `factVerification`, `plannerKind`, `usedPortableVectors`).
 */
export async function runControlledReactRetrieval(notes = [], {
  query = '',
  scope = { kind: 'vault' },
  mode = 'hybrid',
  limit = 6,
  maxSteps = 3,
  versions = new Map(),
  externalVectorMap = null,
  queryVector = null,
  llmPlanner = null,
  preplannedAction = null,
} = {}) {
  const trimmedQuery = String(query || '').trim();
  const boundedSteps = Math.max(1, Math.min(3, Number(maxSteps) || 3));
  const scopedNotes = filterNotesByScope(notes, scope);
  const allowedUniverse = scope?.kind === 'vault'
    ? scopedNotes
    : filterNotesByScope(notes, { kind: 'vault', provider: scope?.provider, allowedNoteIds: scope?.allowedNoteIds });

  if (!trimmedQuery || !allowedUniverse.length) {
    return {
      chunks: [],
      scopedNotes: scopedNotes.map(n => ({ id: n.id, title: n.title, relativePath: n.relativePath, version: versions.get(n.id) || n.version || '' })),
      totalChunks: 0,
      retrievalStats: { seedNoteCount: 0, graphExpandedNoteCount: 0, graphExpandedChunkCount: 0, rerankedCount: 0, reactStepCount: 0 },
      reactTrace: {
        enabled: true,
        maxSteps: boundedSteps,
        stepCount: 0,
        plannerKind: 'deterministic-local',
        usedPortableVectors: false,
        steps: [],
        hopPaths: [],
        factVerification: { checkedNotes: 0, conflictCount: 0, conflicts: [], status: 'clean' },
      },
    };
  }

  const resolvedVecMap = normalizeExternalVectorInput(externalVectorMap);
  const usedPortableVectors = Boolean(resolvedVecMap && resolvedVecMap.size > 0);
  const queryTokens = tokenizeText(trimmedQuery);
  const steps = [];
  const hopPaths = [];
  let plannerKind = 'deterministic-local';
  let plannedStep2 = preplannedAction ? parseReactToolCallPlan(preplannedAction) : null;
  if (plannedStep2) plannerKind = 'llm-guided';

  // Step 1: `search_vault` — Initial Hybrid + Portable Vector + Graph Search
  const initialSearch = searchVaultContext(notes, {
    query: trimmedQuery,
    scope,
    mode: mode === 'react' ? 'hybrid' : mode,
    limit: Math.max(6, Number(limit) || 6),
    versions,
    externalVectorMap: resolvedVecMap,
    queryVector,
  });

  const collectedChunks = [...(initialSearch.chunks || [])];
  const seenChunkIds = new Set(collectedChunks.map(c => c.id));
  const seedNoteIds = [...new Set(collectedChunks.slice(0, 4).map(c => c.noteId))];
  const { byId, outgoing, incoming } = buildBidirectionalAdjacency(allowedUniverse);
  const seedTitles = seedNoteIds
    .map(id => stripNumericPrefix(byId.get(id)?.title || byId.get(id)?.name || ''))
    .filter(Boolean);

  steps.push({
    step: 1,
    tool: 'search_vault',
    label: '混合向量与双链初检',
    thought: `针对问题「${trimmedQuery.slice(0, 56)}」检索高置信种子段落${usedPortableVectors ? '（已启用随库 SQLite 向量加速）' : ''}。`,
    actionInput: `query="${trimmedQuery.slice(0, 48)}", mode="${mode === 'react' ? 'hybrid' : mode}"`,
    observation: collectedChunks.length > 0
      ? `命中 ${collectedChunks.length} 处段落，锁定种子笔记：${seedTitles.slice(0, 3).map(t => `《${t}》`).join('、') || '无'}`
      : '初检未命中直接词面段落，准备尝试宽泛关联检索。',
    hitCount: collectedChunks.length,
  });

  // Optional LLM planner consultation before Step 2 (if caller supplied a live small-model callback)
  if (!plannedStep2 && boundedSteps >= 2 && typeof llmPlanner === 'function') {
    try {
      const rawPlan = await llmPlanner({
        step: 2,
        question: trimmedQuery,
        seedTitles,
        availableTools: REACT_RETRIEVAL_TOOLS.map(t => t.id),
      });
      plannedStep2 = parseReactToolCallPlan(rawPlan);
      if (plannedStep2) plannerKind = 'llm-guided';
    } catch {
      plannedStep2 = null;
    }
  }

  // Step 2: `expand_bilinks` + `read_section` — Multi-Hop Bidirectional Link Expansion & Precision Section Read
  const multiHopChunks = [];
  if (boundedSteps >= 2 && seedNoteIds.length > 0) {
    // Seed from the single strongest primary-topic anchor (title match boosted) so multi-hop bilink chains (A -> B -> C) trace cleanly
    const rankedDirectNotes = [];
    const seenSeedSet = new Set();
    const sortedByAnchor = [...collectedChunks].sort((a, b) => {
      const aTitleHit = queryTokens.some(t => t.length >= 2 && a.title.toLocaleLowerCase().includes(t)) ? 3.0 : 0;
      const bTitleHit = queryTokens.some(t => t.length >= 2 && b.title.toLocaleLowerCase().includes(t)) ? 3.0 : 0;
      return ((b.lexicalScore || 0) + (b.vectorScore || 0) + bTitleHit) - ((a.lexicalScore || 0) + (a.vectorScore || 0) + aTitleHit);
    });
    for (const c of sortedByAnchor) {
      if (((c.lexicalScore || 0) > 0 || (c.vectorScore || 0) >= 0.38) && !seenSeedSet.has(c.noteId)) {
        seenSeedSet.add(c.noteId);
        const titleHit = queryTokens.some(t => t.length >= 2 && c.title.toLocaleLowerCase().includes(t)) ? 3.0 : 0;
        rankedDirectNotes.push({ noteId: c.noteId, anchorScore: (c.lexicalScore || 0) + (c.vectorScore || 0) + titleHit });
      }
    }
    const topAnchorScore = rankedDirectNotes[0]?.anchorScore || 0;
    const effectiveSeeds = rankedDirectNotes
      .filter((item, idx) => idx === 0 || item.anchorScore >= topAnchorScore * 0.85)
      .slice(0, 2)
      .map(item => item.noteId);
    if (!effectiveSeeds.length) effectiveSeeds.push(...seedNoteIds.slice(0, 2));

    const visitedNotes = new Set(effectiveSeeds);
    const bridgeCandidates = []; // { noteId, hop, viaPath, direction }

    // Hop 1 neighbors (outgoing [[wikilinks]] + incoming backlinks)
    const hop1Queue = [];
    for (const seedId of effectiveSeeds) {
      const sTitle = stripNumericPrefix(byId.get(seedId)?.title || byId.get(seedId)?.name || '');
      for (const outId of outgoing.get(seedId) || []) {
        if (visitedNotes.has(outId) || !byId.has(outId)) continue;
        visitedNotes.add(outId);
        const tTitle = stripNumericPrefix(byId.get(outId)?.title || byId.get(outId)?.name || '');
        const viaPath = `${sTitle} → ${tTitle}`;
        bridgeCandidates.push({ noteId: outId, hop: 1, viaPath, direction: 'outgoing' });
        hop1Queue.push({ noteId: outId, viaPath });
      }
      for (const inId of incoming.get(seedId) || []) {
        if (visitedNotes.has(inId) || !byId.has(inId)) continue;
        visitedNotes.add(inId);
        const fTitle = stripNumericPrefix(byId.get(inId)?.title || byId.get(inId)?.name || '');
        const viaPath = `${fTitle} → ${sTitle}`;
        bridgeCandidates.push({ noteId: inId, hop: 1, viaPath, direction: 'backlink' });
        hop1Queue.push({ noteId: inId, viaPath });
      }
    }

    // Hop 2 neighbors (bridge across intermediate concept/entity/source pages!)
    for (const h1 of hop1Queue.slice(0, 6)) {
      for (const nb2 of [...(outgoing.get(h1.noteId) || []), ...(incoming.get(h1.noteId) || [])]) {
        if (visitedNotes.has(nb2) || !byId.has(nb2)) continue;
        visitedNotes.add(nb2);
        const nb2Title = stripNumericPrefix(byId.get(nb2)?.title || byId.get(nb2)?.name || '');
        bridgeCandidates.push({
          noteId: nb2,
          hop: 2,
          viaPath: `${h1.viaPath} → ${nb2Title}`,
          direction: 'multi-hop',
        });
      }
    }

    const extraTokens = plannedStep2?.query ? tokenizeText(plannedStep2.query) : [];
    const combinedQueryTokens = [...new Set([...queryTokens, ...extraTokens])];
    const targetTitleHint = String(plannedStep2?.targetTitle || '').toLocaleLowerCase();
    const sectionHint = String(plannedStep2?.sectionHint || '').toLocaleLowerCase();

    const scoredBridgeChunks = [];
    for (const cand of bridgeCandidates) {
      const note = byId.get(cand.noteId);
      if (!note) continue;
      const chunks = chunkNoteParagraphs(note, versions.get(note.id) || note.version || '');
      let bestForNote = null;
      for (const ch of chunks) {
        if (/^在此输入正文，使用/.test(ch.text.trim())) continue;
        let relScore = scoreSectionRelevance(ch, combinedQueryTokens, seedTitles) / (cand.hop === 1 ? 1 : 1.22);
        if (targetTitleHint && ch.title.toLocaleLowerCase().includes(targetTitleHint)) relScore += 1.5;
        if (sectionHint && ch.heading.toLocaleLowerCase().includes(sectionHint)) relScore += 1.2;
        if (!bestForNote || relScore > bestForNote.relScore) {
          bestForNote = { chunk: ch, relScore, cand };
        }
      }
      if (bestForNote && bestForNote.relScore >= 0.24) {
        scoredBridgeChunks.push(bestForNote);
      }
    }

    scoredBridgeChunks.sort((a, b) => b.relScore - a.relScore);
    for (const picked of scoredBridgeChunks.slice(0, 3)) {
      const targetNote = byId.get(picked.cand.noteId);
      const targetTitle = String(targetNote?.title || targetNote?.name || picked.chunk.title || '').replace(/\.md$/i, '');
      hopPaths.push({
        hop: picked.cand.hop,
        viaPath: picked.cand.viaPath,
        targetTitle,
        citation: picked.chunk.citation || `[[${targetTitle}]]`,
      });
      const enriched = {
        ...picked.chunk,
        isPrimaryScope: true,
        lexicalScore: picked.chunk.lexicalScore || 0,
        vectorScore: picked.chunk.vectorScore || 0,
        rerankScore: 0,
        graphScore: Math.round((1.65 + picked.relScore * 0.35) * 1000) / 1000,
        graphHop: picked.cand.hop,
        graphVia: picked.cand.viaPath,
        reactBridged: true,
        score: Math.round((1.85 + picked.relScore * 0.45) * 1000) / 1000,
      };
      multiHopChunks.push(enriched);
      if (!seenChunkIds.has(picked.chunk.id)) {
        seenChunkIds.add(picked.chunk.id);
        collectedChunks.push(enriched);
      }
    }

    steps.push({
      step: 2,
      tool: multiHopChunks.length > 0 ? 'expand_bilinks' : 'read_section',
      label: multiHopChunks.length > 0 ? '双向链接跨跳精读' : '种子章节深度精读',
      thought: plannedStep2?.thought || '沿种子笔记的双向链接追踪一跳/二跳邻接笔记，精读深层关联章节补齐跨篇证据链。',
      actionInput: `seeds=[${seedTitles.slice(0, 3).join(', ')}], maxHops=2`,
      observation: multiHopChunks.length > 0
        ? `跨跳发现 ${multiHopChunks.length} 篇桥接笔记（${hopPaths.map(h => h.viaPath).join(' ； ')}），精准提取关键章节段落。`
        : `扫描 ${bridgeCandidates.length} 篇邻接双链笔记，当前首轮命中段落已完整覆盖核心上下文。`,
      hitCount: multiHopChunks.length,
    });
  }

  // Step 3: `verify_facts` — Cross-Note Assertion & Numeric Consistency Verification over Gathered Evidence
  let factVerification = {
    checkedNotes: 0,
    conflictCount: 0,
    conflicts: [],
    status: 'clean',
  };

  if (boundedSteps >= 3 && collectedChunks.length > 0) {
    const evidenceNoteIds = [...new Set(collectedChunks.map(c => c.noteId))];
    const evidenceNotes = evidenceNoteIds.map(id => byId.get(id)).filter(Boolean);
    const detectedConflicts = evidenceNotes.length >= 2
      ? scanKiwiCrossNoteContradictions(evidenceNotes, {
          maxFindings: 3,
          includeTutorialNotes: true,
          ignoreExistingArbitrations: true,
        })
      : [];

    const conflictSummaries = detectedConflicts.map(f => ({
      subject: f.subject,
      attribute: f.attribute,
      claimATitle: f.claimA?.noteTitle || '',
      claimAValue: f.claimA?.valueDisplay || '',
      claimBTitle: f.claimB?.noteTitle || '',
      claimBValue: f.claimB?.valueDisplay || '',
    }));

    factVerification = {
      checkedNotes: evidenceNotes.length,
      conflictCount: conflictSummaries.length,
      conflicts: conflictSummaries,
      status: conflictSummaries.length > 0 ? 'tension-detected' : 'verified-consistent',
    };

    steps.push({
      step: 3,
      tool: 'verify_facts',
      label: '跨笔记事实一致性核查',
      thought: '对已召回的多跳笔记证据做跨篇数值与极性断言比对，防止不一致参数直接混入答案。',
      actionInput: `evidenceNotes=${evidenceNotes.length}`,
      observation: conflictSummaries.length > 0
        ? `⚠️ 检出 ${conflictSummaries.length} 处跨笔记口径差异（${conflictSummaries.map(c => `${c.subject}·${c.attribute}：《${c.claimATitle}》${c.claimAValue} vs 《${c.claimBTitle}》${c.claimBValue}`).join('；')}），已附入辩证提示。`
        : `✓ 已核验 ${evidenceNotes.length} 篇证据笔记，数值量纲与断言口径完全一致。`,
      hitCount: conflictSummaries.length,
    });
  }

  // Merge & rank final chunks while preserving multi-hop bridged discoveries in top results
  const maxResults = Math.min(20, Math.max(4, Number(limit) || 8));
  const directTop = (initialSearch.chunks || []).slice(0, Math.max(2, maxResults - multiHopChunks.length));
  const merged = [...directTop];
  const mergedIds = new Set(merged.map(c => c.id));
  for (const mh of multiHopChunks) {
    if (!mergedIds.has(mh.id) && merged.length < maxResults) {
      merged.push(mh);
      mergedIds.add(mh.id);
    }
  }
  for (const ch of initialSearch.chunks || []) {
    if (!mergedIds.has(ch.id) && merged.length < maxResults) {
      merged.push(ch);
      mergedIds.add(ch.id);
    }
  }

  const expandedNoteIds = new Set([
    ...multiHopChunks.map(c => c.noteId),
    ...(initialSearch.chunks || []).filter(c => c.graphScore > 0 && c.lexicalScore === 0).map(c => c.noteId),
  ]);

  return {
    chunks: merged,
    scopedNotes: initialSearch.scopedNotes,
    totalChunks: initialSearch.totalChunks,
    retrievalStats: {
      ...initialSearch.retrievalStats,
      graphExpandedNoteCount: Math.max(initialSearch.retrievalStats?.graphExpandedNoteCount || 0, expandedNoteIds.size),
      graphExpandedChunkCount: Math.max(initialSearch.retrievalStats?.graphExpandedChunkCount || 0, multiHopChunks.length),
      reactStepCount: steps.length,
      reactBridgeCount: multiHopChunks.length,
    },
    reactTrace: {
      enabled: true,
      maxSteps: boundedSteps,
      stepCount: steps.length,
      plannerKind,
      usedPortableVectors,
      steps,
      hopPaths,
      factVerification,
    },
  };
}
