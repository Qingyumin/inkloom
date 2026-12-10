import { computeNoteSha256Sync } from './local-agent-sync.mjs';

/* ============================================================================
 * ITER-15 (v6.3.0 · SYNC-E2EE):
 * End-to-End Zero-Knowledge Encrypted (AES-256-GCM + Content-Defined Chunking CDC)
 * Multi-Device Incremental Sync Engine, Standard Protocol Adapters (WebDAV / S3·MinIO
 * AWS SigV4 / Inkloom Relay), and Ancestor-Aware 3-Way Line Merge (diff3MergeLines)
 * ========================================================================== */

/**
 * Deterministic 256-entry 32-bit Gear table derived via SplitMix32 from seed 0x494E4B4C ("INKL").
 * Used by FastCDC rolling hash so identical byte sequences produce identical chunk boundaries
 * across Browser, Node.js, and C# hosts.
 */
const FASTCDC_GEAR_TABLE = (() => {
  const table = new Uint32Array(256);
  let state = 0x494e4b4c;
  for (let i = 0; i < 256; i++) {
    state = (state + 0x9e3779b9) | 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    z = (z ^ (z >>> 16)) >>> 0;
    table[i] = z;
  }
  return table;
})();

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

function bytesToHex(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Ensure a cut point inside a UTF-8 byte buffer never splits a multi-byte sequence,
 * unless we are forced at the end of the buffer.
 */
function alignUtf8CutBoundary(bytes, cutIndex, minIndex, maxIndex) {
  const len = bytes.length;
  if (cutIndex >= len) return len;
  let idx = cutIndex;
  // In UTF-8, continuation bytes match (byte & 0b11000000) === 0b10000000 (0x80..0xBF)
  while (idx < maxIndex && idx < len && (bytes[idx] & 0xc0) === 0x80) {
    idx++;
  }
  if (idx <= maxIndex && (idx >= len || (bytes[idx] & 0xc0) !== 0x80)) {
    return idx;
  }
  idx = cutIndex;
  while (idx > minIndex && (bytes[idx] & 0xc0) === 0x80) {
    idx--;
  }
  return idx;
}

/**
 * Split a UTF-8 string or Uint8Array into content-defined chunks using FastCDC Gear rolling hash.
 * - Preserves exact bytes (including UTF-8 BOM and CRLF line endings).
 * - Localized insertion/edit only affects 1~2 chunks; subsequent chunks re-synchronize automatically.
 */
export function chunkContentFastCdc(input, options = {}) {
  const bytes = input instanceof Uint8Array
    ? input
    : new TextEncoder().encode(String(input ?? ''));

  const minSize = Math.max(64, Number(options.minSize) || 512);
  const avgSize = Math.max(minSize * 2, Number(options.avgSize) || 1536);
  const maxSize = Math.max(avgSize * 2, Number(options.maxSize) || 4096);

  // Compute bitmasks for normalized FastCDC (stronger mask before avgSize, looser mask after avgSize)
  const bits = Math.max(6, Math.min(18, Math.round(Math.log2(avgSize))));
  const maskS = ((1 << (bits + 1)) - 1) >>> 0;
  const maskL = ((1 << Math.max(4, bits - 1)) - 1) >>> 0;

  if (bytes.length === 0) {
    const emptyRaw = new Uint8Array(0);
    return [{
      index: 0,
      offset: 0,
      byteLength: 0,
      rawBytes: emptyRaw,
      text: '',
      plainSha256: computeNoteSha256Sync(''),
    }];
  }

  const chunks = [];
  let offset = 0;
  const totalLen = bytes.length;
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

  while (offset < totalLen) {
    const remaining = totalLen - offset;
    if (remaining <= minSize) {
      const slice = bytes.subarray(offset, totalLen);
      const text = decoder.decode(slice);
      chunks.push({
        index: chunks.length,
        offset,
        byteLength: slice.byteLength,
        rawBytes: slice,
        text,
        plainSha256: computeNoteSha256Sync(text),
      });
      break;
    }

    const limit = offset + Math.min(remaining, maxSize);
    const normalPos = offset + Math.min(remaining, avgSize);
    let cut = limit;

    // Seed the sliding 32-byte Gear rolling window with the last 32 bytes before (offset + minSize)
    let fp = 0;
    const seedStart = Math.max(offset, offset + minSize - 32);
    for (let s = seedStart; s < offset + minSize; s++) {
      fp = (((fp << 1) >>> 0) + FASTCDC_GEAR_TABLE[bytes[s]]) >>> 0;
    }

    for (let pos = offset + minSize; pos < limit; pos++) {
      fp = (((fp << 1) >>> 0) + FASTCDC_GEAR_TABLE[bytes[pos]]) >>> 0;
      const mask = pos < normalPos ? maskS : maskL;
      // Content-defined boundary: either full rolling window matches mask, or newline byte (`\n` = 10)
      // has a localized 4-bit rolling anchor (gives deterministic paragraph/section resynchronization)
      if ((fp & mask) === 0 || (bytes[pos] === 10 && ((fp & 0x0f) === 0))) {
        cut = pos + 1;
        break;
      }
    }

    cut = alignUtf8CutBoundary(bytes, cut, offset + minSize, limit);
    if (cut <= offset) cut = limit;

    const slice = bytes.subarray(offset, cut);
    const text = decoder.decode(slice);
    chunks.push({
      index: chunks.length,
      offset,
      byteLength: slice.byteLength,
      rawBytes: slice,
      text,
      plainSha256: computeNoteSha256Sync(text),
    });
    offset = cut;
  }

  return chunks;
}

/**
 * Derive isolated master AES-256-GCM encryption key and HMAC-SHA256 chunk-ID blinding key
 * from user passphrase + 16-byte salt via PBKDF2-HMAC-SHA256.
 */
export async function deriveZeroKnowledgeSyncKeys(passphrase = '', saltBytes, iterations = 100000) {
  const passText = String(passphrase || '').trim();
  if (passText.length < 4) {
    throw new Error('SYNC-E2EE 零知识同步口令至少需要 4 个字符');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境不支持 WebCrypto AES-256-GCM / PBKDF2');
  }
  const salt = saltBytes instanceof Uint8Array ? saltBytes : base64ToBytes(String(saltBytes || ''));
  const baseKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passText),
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey'],
  );

  // Derive 512 bits (64 bytes): first 32 bytes for AES-256-GCM encryption, next 32 bytes for HMAC-SHA256 chunk ID blinding
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: Math.max(10000, Number(iterations) || 100000),
      hash: 'SHA-256',
    },
    baseKey,
    512,
  );
  const fullBytes = new Uint8Array(derivedBits);
  const aesKeyBytes = fullBytes.subarray(0, 32);
  const hmacKeyBytes = fullBytes.subarray(32, 64);

  const aesKey = await subtle.importKey(
    'raw',
    aesKeyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const hmacKey = await subtle.importKey(
    'raw',
    hmacKeyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const keyFingerprint = computeNoteSha256Sync(`inkloom-zk-key-fp:${bytesToHex(hmacKeyBytes).slice(0, 32)}`).slice(0, 16);
  return {
    aesKey,
    hmacKey,
    keyFingerprint,
    saltBase64: bytesToBase64(salt),
  };
}

async function computeBlindedChunkId(hmacKey, plainBytes) {
  const sig = await globalThis.crypto.subtle.sign('HMAC', hmacKey, plainBytes);
  return 'cdc-' + bytesToHex(new Uint8Array(sig)).slice(0, 48);
}

/**
 * Build or incrementally update a Content-Defined Chunked (CDC) Zero-Knowledge E2EE Sync Repository.
 * - Splits notes into FastCDC chunks (`minSize=512`, `avgSize=1536`, `maxSize=4096` by default).
 * - Unchanged chunks across edits or across notes (sub-file deduplication) reuse existing AES-256-GCM ciphertext chunks!
 * - Binds `chunkId` as AES-256-GCM Additional Authenticated Data (`additionalData`) so a malicious server cannot swap chunks.
 * - Also preserves backward-compatible `blobs` map & `format: "inkloom.e2ee-sync-repo"` so legacy MAJOR-220 verifiers work seamlessly.
 */
export async function buildCdcZeroKnowledgeSyncBundle(notes = [], passphrase = '', options = {}) {
  const folderScope = String(options.folderScope || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
  const prev = options.previousEnvelope &&
    (options.previousEnvelope.format === 'inkloom.e2ee-sync-repo' || options.previousEnvelope.schema === 'inkloom.sync-e2ee-cdc/v1')
    ? options.previousEnvelope
    : null;

  const iterations = Number(options.iterations) || 100000;
  const saltBytes = prev?.salt
    ? base64ToBytes(prev.salt)
    : globalThis.crypto.getRandomValues(new Uint8Array(16));

  const { aesKey, hmacKey, keyFingerprint, saltBase64 } = await deriveZeroKnowledgeSyncKeys(passphrase, saltBytes, iterations);
  const sameKeyEpoch = Boolean(prev && prev.salt === saltBase64 && (!prev.keyFingerprint || prev.keyFingerprint === keyFingerprint));

  const filteredNotes = (notes || []).filter(n => {
    const rel = String(n?.relativePath || n?.name || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!rel) return false;
    if (!folderScope) return true;
    return rel === folderScope || rel.startsWith(folderScope + '/');
  });

  const chunksStore = {};
  const blobs = {};
  const manifestEntries = [];

  let newlyEncryptedChunks = 0;
  let reusedChunks = 0;
  let newlyEncryptedCount = 0;
  let reusedBlobCount = 0;
  let totalCipherBytes = 0;
  let totalPlainBytes = 0;
  let totalChunkRefs = 0;

  for (const note of filteredNotes) {
    const rel = String(note.relativePath || note.name).replace(/\\/g, '/').replace(/^\/+/, '').trim();
    const rawStr = String(note.source ?? '');
    const hasBom = rawStr.charCodeAt(0) === 0xfeff;
    const lineEnding = rawStr.includes('\r\n') ? 'CRLF' : 'LF';
    const encodedNote = new TextEncoder().encode(rawStr);
    const decodedIgnoreBom = new TextDecoder('utf-8', { ignoreBOM: true }).decode(encodedNote);
    const plainSha256 = computeNoteSha256Sync(decodedIgnoreBom);
    const exactRawSha256 = computeNoteSha256Sync(rawStr);
    totalPlainBytes += encodedNote.byteLength;

    const cdcSlices = chunkContentFastCdc(encodedNote, {
      minSize: options.minChunkSize || 512,
      avgSize: options.avgChunkSize || 1536,
      maxSize: options.maxChunkSize || 4096,
    });

    const noteChunkRefs = [];
    let noteHadNewChunk = false;

    for (const slice of cdcSlices) {
      totalChunkRefs++;
      const chunkId = await computeBlindedChunkId(hmacKey, slice.rawBytes);
      noteChunkRefs.push(chunkId);

      if (sameKeyEpoch && prev?.cdcChunks?.[chunkId]) {
        if (!chunksStore[chunkId]) {
          chunksStore[chunkId] = prev.cdcChunks[chunkId];
          totalCipherBytes += chunksStore[chunkId].cipherBytes || 0;
        }
        reusedChunks++;
      } else if (chunksStore[chunkId]) {
        reusedChunks++;
      } else {
        const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
        const aad = new TextEncoder().encode(`inkloom-cdc-chunk:${chunkId}`);
        const cipherBuf = await globalThis.crypto.subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
          aesKey,
          slice.rawBytes,
        );
        const ctBase64 = bytesToBase64(new Uint8Array(cipherBuf));
        chunksStore[chunkId] = {
          chunkId,
          iv: bytesToBase64(iv),
          ct: ctBase64,
          plainBytes: slice.byteLength,
          cipherBytes: cipherBuf.byteLength,
          cipherSha256: computeNoteSha256Sync(ctBase64),
        };
        totalCipherBytes += cipherBuf.byteLength;
        newlyEncryptedChunks++;
        noteHadNewChunk = true;
      }
    }

    // Legacy single-blob alias for 100% compatibility with MAJOR-220 consumers
    const blobId = computeNoteSha256Sync(`e2ee-blob:${plainSha256}`);
    if (sameKeyEpoch && prev?.blobs?.[blobId] && !noteHadNewChunk) {
      blobs[blobId] = prev.blobs[blobId];
      reusedBlobCount++;
    } else {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const cipherBuf = await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, tagLength: 128 },
        aesKey,
        encodedNote,
      );
      const ctBase64 = bytesToBase64(new Uint8Array(cipherBuf));
      blobs[blobId] = {
        iv: bytesToBase64(iv),
        ct: ctBase64,
        cipherBytes: cipherBuf.byteLength,
        cipherSha256: computeNoteSha256Sync(ctBase64),
      };
      if (noteHadNewChunk) newlyEncryptedCount++;
      else reusedBlobCount++;
    }

    manifestEntries.push({
      blobId,
      relativePath: rel,
      title: note.title || rel.replace(/\.(md|markdown)$/i, ''),
      plainSha256,
      exactRawSha256,
      plainBytes: encodedNote.byteLength,
      hasBom,
      lineEnding,
      chunkIds: noteChunkRefs,
      chunkCount: noteChunkRefs.length,
    });
  }

  const createdAt = options.now || new Date().toISOString();
  const merkleRoot = computeNoteSha256Sync(
    manifestEntries
      .slice()
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
      .map(e => `${e.relativePath}:${e.exactRawSha256}:${e.chunkIds.join(',')}`)
      .join('|'),
  );

  const manifestPlain = JSON.stringify({
    schema: 'inkloom.sync-e2ee-cdc-manifest/v1',
    createdAt,
    folderScope: folderScope || 'ALL',
    merkleRoot,
    entries: manifestEntries,
  });

  const manifestIv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const manifestAad = new TextEncoder().encode(`inkloom-cdc-manifest:${keyFingerprint}`);
  const manifestCipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: manifestIv, additionalData: manifestAad, tagLength: 128 },
    aesKey,
    new TextEncoder().encode(manifestPlain),
  );
  const encryptedManifest = bytesToBase64(new Uint8Array(manifestCipherBuf));
  const manifestSha256 = computeNoteSha256Sync(encryptedManifest);

  const uniqueCdcChunks = Object.keys(chunksStore).length;
  const dedupSavedRatio = totalChunkRefs > 0
    ? Number((((reusedChunks) / totalChunkRefs) * 100).toFixed(1))
    : 0;

  return {
    format: 'inkloom.e2ee-sync-repo',
    schema: 'inkloom.sync-e2ee-cdc/v1',
    version: '6.3.0',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations,
    cipher: 'AES-256-GCM-256 + FastCDC',
    chunking: {
      algorithm: 'FastCDC-Gear-256',
      minSize: options.minChunkSize || 512,
      avgSize: options.avgChunkSize || 1536,
      maxSize: options.maxChunkSize || 4096,
    },
    salt: saltBase64,
    keyFingerprint,
    merkleRoot,
    manifestIv: bytesToBase64(manifestIv),
    manifestSha256,
    encryptedManifest,
    cdcChunks: chunksStore,
    blobs,
    stats: {
      totalNotes: manifestEntries.length,
      uniqueBlobs: Object.keys(blobs).length,
      uniqueCdcChunks,
      totalChunkRefs,
      newlyEncryptedChunks,
      reusedChunks,
      newlyEncryptedCount,
      reusedBlobCount,
      dedupSavedRatio,
      totalPlainBytes,
      totalCipherBytes,
      folderScope: folderScope || '全库 (ALL)',
    },
  };
}

/**
 * Decrypt and verify a CDC Zero-Knowledge E2EE Sync Bundle.
 * - Verifies AES-256-GCM authentication tags + AAD on both the manifest and every individual FastCDC chunk.
 * - Reconstructs full files from `chunkIds` in exact byte order (preserving UTF-8 BOM and CRLF).
 * - Fails closed on wrong passphrase, tampered manifest, swapped chunk IDs, or missing chunks.
 */
export async function decryptAndVerifyCdcSyncBundle(bundle = {}, passphrase = '') {
  if (!bundle || !bundle.salt || !bundle.encryptedManifest) {
    throw new Error('无效的 SYNC-E2EE 零知识加密同步清单');
  }
  const iterations = Number(bundle.iterations) || 100000;
  const { aesKey, keyFingerprint } = await deriveZeroKnowledgeSyncKeys(passphrase, base64ToBytes(bundle.salt), iterations);

  let manifestObj;
  try {
    const manifestIv = base64ToBytes(bundle.manifestIv);
    let plainBuf;
    if (bundle.schema === 'inkloom.sync-e2ee-cdc/v1' && bundle.keyFingerprint) {
      const manifestAad = new TextEncoder().encode(`inkloom-cdc-manifest:${keyFingerprint}`);
      plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: manifestIv, additionalData: manifestAad, tagLength: 128 },
        aesKey,
        base64ToBytes(bundle.encryptedManifest),
      );
    } else {
      plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: manifestIv, tagLength: 128 },
        aesKey,
        base64ToBytes(bundle.encryptedManifest),
      );
    }
    manifestObj = JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    throw new Error('E2EE 口令校验失败或加密清单已被篡改（AES-256-GCM 认证标签不匹配）');
  }

  const restoredNotes = [];
  let verifiedChunkCount = 0;

  for (const entry of manifestObj.entries || []) {
    if (Array.isArray(entry.chunkIds) && entry.chunkIds.length > 0 && bundle.cdcChunks) {
      const chunkBuffers = [];
      let totalLen = 0;
      for (const chunkId of entry.chunkIds) {
        const chunk = bundle.cdcChunks[chunkId];
        if (!chunk || !chunk.ct || !chunk.iv) {
          throw new Error(`SYNC-E2EE 密文分块缺失：${chunkId}（笔记：${entry.relativePath}）`);
        }
        if (chunk.cipherSha256 && computeNoteSha256Sync(chunk.ct) !== chunk.cipherSha256) {
          throw new Error(`SYNC-E2EE 密文分块 SHA-256 完整性校验失败：${chunkId}`);
        }
        let plainChunkBuf;
        try {
          const aad = new TextEncoder().encode(`inkloom-cdc-chunk:${chunkId}`);
          plainChunkBuf = await globalThis.crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: base64ToBytes(chunk.iv), additionalData: aad, tagLength: 128 },
            aesKey,
            base64ToBytes(chunk.ct),
          );
        } catch {
          throw new Error(`SYNC-E2EE 密文分块解密或 AAD 防调包校验失败：${chunkId}`);
        }
        const bytes = new Uint8Array(plainChunkBuf);
        chunkBuffers.push(bytes);
        totalLen += bytes.byteLength;
        verifiedChunkCount++;
      }

      const mergedBytes = new Uint8Array(totalLen);
      let cursor = 0;
      for (const part of chunkBuffers) {
        mergedBytes.set(part, cursor);
        cursor += part.byteLength;
      }

      const exactSource = new TextDecoder('utf-8', { ignoreBOM: true }).decode(mergedBytes);
      const actualSha256 = computeNoteSha256Sync(exactSource);
      if (actualSha256 !== entry.plainSha256) {
        throw new Error(`SYNC-E2EE 分块重组后原文 SHA-256 校验不一致：${entry.relativePath}`);
      }
      restoredNotes.push({
        relativePath: entry.relativePath,
        title: entry.title,
        source: exactSource,
        plainSha256: actualSha256,
        exactRawSha256: entry.exactRawSha256 || actualSha256,
        chunkCount: entry.chunkIds.length,
        hasBom: Boolean(entry.hasBom),
        lineEnding: entry.lineEnding || 'LF',
      });
    } else {
      // Fallback for legacy single-blob entries
      const blob = bundle.blobs?.[entry.blobId];
      if (!blob || !blob.ct || !blob.iv) {
        throw new Error(`E2EE 密文块缺失：${entry.blobId}`);
      }
      const plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(blob.iv), tagLength: 128 },
        aesKey,
        base64ToBytes(blob.ct),
      );
      const source = new TextDecoder('utf-8', { ignoreBOM: true }).decode(plainBuf);
      const actualSha256 = computeNoteSha256Sync(source);
      if (actualSha256 !== entry.plainSha256) {
        throw new Error(`E2EE 原文 SHA-256 校验不一致：${entry.relativePath}`);
      }
      restoredNotes.push({
        relativePath: entry.relativePath,
        title: entry.title,
        source,
        plainSha256: actualSha256,
        chunkCount: 1,
      });
      verifiedChunkCount++;
    }
  }

  return {
    verified: true,
    schema: bundle.schema || 'inkloom.sync-e2ee-cdc/v1',
    merkleRoot: manifestObj.merkleRoot || '',
    folderScope: manifestObj.folderScope || 'ALL',
    createdAt: manifestObj.createdAt || '',
    noteCount: restoredNotes.length,
    verifiedChunkCount,
    notes: restoredNotes,
  };
}

/* ============================================================================
 * Ancestor-Aware 3-Way Line Merge Engine (`diff3MergeLines`)
 * ========================================================================== */

function splitLinesPreservingMeta(text = '') {
  const raw = String(text ?? '');
  const hasBom = raw.charCodeAt(0) === 0xfeff;
  const body = hasBom ? raw.slice(1) : raw;
  const crlfCount = (body.match(/\r\n/g) || []).length;
  const lfCount = (body.match(/(?<!\r)\n/g) || []).length;
  const eol = crlfCount > 0 && crlfCount >= lfCount ? '\r\n' : '\n';
  const normalized = body.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  return { hasBom, eol, lines };
}

/**
 * Compute line-level LCS matching indices between `baseLines` and `targetLines`.
 * Returns a boolean/index map of base lines and contiguous change hunks.
 */
function computeDiffHunksFromBase(baseLines, targetLines) {
  const n = baseLines.length;
  const m = targetLines.length;
  // LCS DP table
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (baseLines[i] === targetLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const hunks = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && baseLines[i] === targetLines[j]) {
      i++;
      j++;
      continue;
    }
    const baseStart = i;
    const targetStart = j;
    while (i < n || j < m) {
      if (i < n && j < m && baseLines[i] === targetLines[j]) break;
      if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
        j++;
      } else {
        i++;
      }
    }
    hunks.push({
      baseStart,
      baseEnd: i,
      replacement: targetLines.slice(targetStart, j),
    });
  }
  return hunks;
}

/**
 * Perform true ancestor-aware 3-way line-level merge (`baseSource`, `localSource`, `remoteSource`).
 * - Disjoint edits (e.g., local edits paragraph 1 while remote edits paragraph 3) merge 100% automatically with `conflictCount = 0`.
 * - Identical concurrent edits (`localHunk === remoteHunk`) deduplicate cleanly with `conflictCount = 0`.
 * - Overlapping edits on the same base lines trigger `strategy`:
 *   - `'smart-merge'` (default): preserves both versions inside a structured Markdown conflict callout block (`conflictCount > 0`).
 *   - `'conflict-markers'`: emits standard Git diff3 markers (`<<<<<<< LOCAL` / `=======` / `>>>>>>> REMOTE`).
 *   - `'keep-local'`: resolves overlapping hunks in favor of local while still applying non-conflicting remote hunks.
 *   - `'use-remote'`: resolves overlapping hunks in favor of remote while still preserving non-conflicting local hunks.
 * - Preserves UTF-8 BOM (`\uFEFF`) and dominant line ending (`\r\n` vs `\n`).
 */
export function diff3MergeLines(baseSource = '', localSource = '', remoteSource = '', options = {}) {
  const strategy = String(options.strategy || 'smart-merge');
  const localLabel = String(options.localLabel || '本地主库 (Local)');
  const remoteLabel = String(options.remoteLabel || '远端 E2EE (Remote)');

  const baseMeta = splitLinesPreservingMeta(baseSource);
  const localMeta = splitLinesPreservingMeta(localSource);
  const remoteMeta = splitLinesPreservingMeta(remoteSource);

  const hasBom = localMeta.hasBom || remoteMeta.hasBom || baseMeta.hasBom;
  const eol = localMeta.eol === '\r\n' || remoteMeta.eol === '\r\n' ? '\r\n' : '\n';

  // Fast paths when one side equals base or both sides are identical
  if (localMeta.lines.join('\n') === remoteMeta.lines.join('\n')) {
    return {
      mergedSource: (hasBom ? '\uFEFF' : '') + localMeta.lines.join(eol),
      hasConflict: false,
      conflictCount: 0,
      autoMergedHunks: 0,
      conflicts: [],
      preservedBom: hasBom,
      lineEnding: eol === '\r\n' ? 'CRLF' : 'LF',
    };
  }
  if (baseSource !== null && baseSource !== undefined && baseMeta.lines.join('\n') === localMeta.lines.join('\n')) {
    return {
      mergedSource: (hasBom ? '\uFEFF' : '') + remoteMeta.lines.join(eol),
      hasConflict: false,
      conflictCount: 0,
      autoMergedHunks: 1,
      conflicts: [],
      preservedBom: hasBom,
      lineEnding: eol === '\r\n' ? 'CRLF' : 'LF',
    };
  }
  if (baseSource !== null && baseSource !== undefined && baseMeta.lines.join('\n') === remoteMeta.lines.join('\n')) {
    return {
      mergedSource: (hasBom ? '\uFEFF' : '') + localMeta.lines.join(eol),
      hasConflict: false,
      conflictCount: 0,
      autoMergedHunks: 1,
      conflicts: [],
      preservedBom: hasBom,
      lineEnding: eol === '\r\n' ? 'CRLF' : 'LF',
    };
  }

  const baseLines = baseMeta.lines;
  const localHunks = computeDiffHunksFromBase(baseLines, localMeta.lines);
  const remoteHunks = computeDiffHunksFromBase(baseLines, remoteMeta.lines);

  const outputLines = [];
  const conflicts = [];
  let autoMergedHunks = 0;
  let baseCursor = 0;
  let li = 0;
  let ri = 0;

  while (li < localHunks.length || ri < remoteHunks.length) {
    const lh = li < localHunks.length ? localHunks[li] : null;
    const rh = ri < remoteHunks.length ? remoteHunks[ri] : null;

    // Case 1: Only local hunk remains, or local hunk ends strictly before remote hunk starts
    // (Note: if both insert at the exact same base point baseStart===baseEnd, that's a concurrent insertion overlap)
    const lhStrictlyBeforeRh = lh && rh && (
      lh.baseEnd < rh.baseStart ||
      (lh.baseEnd === rh.baseStart && lh.baseStart < lh.baseEnd && rh.baseStart < rh.baseEnd)
    );

    if (lh && (!rh || lhStrictlyBeforeRh)) {
      while (baseCursor < lh.baseStart) {
        outputLines.push(baseLines[baseCursor++]);
      }
      outputLines.push(...lh.replacement);
      baseCursor = lh.baseEnd;
      autoMergedHunks++;
      li++;
      continue;
    }

    // Case 2: Only remote hunk remains, or remote hunk ends strictly before local hunk starts
    const rhStrictlyBeforeLh = rh && lh && (
      rh.baseEnd < lh.baseStart ||
      (rh.baseEnd === lh.baseStart && rh.baseStart < rh.baseEnd && lh.baseStart < lh.baseEnd)
    );

    if (rh && (!lh || rhStrictlyBeforeLh)) {
      while (baseCursor < rh.baseStart) {
        outputLines.push(baseLines[baseCursor++]);
      }
      outputLines.push(...rh.replacement);
      baseCursor = rh.baseEnd;
      autoMergedHunks++;
      ri++;
      continue;
    }

    // Case 3: Overlapping / concurrent hunks! Advance coalesce window if transitive overlaps exist
    let overlapStart = Math.min(lh.baseStart, rh.baseStart);
    let overlapEnd = Math.max(lh.baseEnd, rh.baseEnd);
    const groupLocal = [lh];
    const groupRemote = [rh];
    li++;
    ri++;

    let expanded = true;
    while (expanded) {
      expanded = false;
      while (li < localHunks.length && localHunks[li].baseStart < overlapEnd) {
        overlapEnd = Math.max(overlapEnd, localHunks[li].baseEnd);
        groupLocal.push(localHunks[li++]);
        expanded = true;
      }
      while (ri < remoteHunks.length && remoteHunks[ri].baseStart < overlapEnd) {
        overlapEnd = Math.max(overlapEnd, remoteHunks[ri].baseEnd);
        groupRemote.push(remoteHunks[ri++]);
        expanded = true;
      }
    }

    while (baseCursor < overlapStart) {
      outputLines.push(baseLines[baseCursor++]);
    }

    // Reconstruct the local slice and remote slice covering [overlapStart, overlapEnd)
    const reconstructRegion = (group) => {
      const region = [];
      let cur = overlapStart;
      for (const h of group) {
        while (cur < h.baseStart) region.push(baseLines[cur++]);
        region.push(...h.replacement);
        cur = h.baseEnd;
      }
      while (cur < overlapEnd) region.push(baseLines[cur++]);
      return region;
    };

    const localRegion = reconstructRegion(groupLocal);
    const remoteRegion = reconstructRegion(groupRemote);

    if (localRegion.join('\n') === remoteRegion.join('\n')) {
      outputLines.push(...localRegion);
      autoMergedHunks++;
    } else if (strategy === 'keep-local') {
      outputLines.push(...localRegion);
      autoMergedHunks++;
    } else if (strategy === 'use-remote') {
      outputLines.push(...remoteRegion);
      autoMergedHunks++;
    } else {
      conflicts.push({
        baseStartLine: overlapStart + 1,
        baseEndLine: overlapEnd,
        localLines: localRegion,
        remoteLines: remoteRegion,
      });
      if (strategy === 'conflict-markers') {
        outputLines.push(`<<<<<<< ${localLabel}`);
        outputLines.push(...localRegion);
        outputLines.push('=======');
        outputLines.push(...remoteRegion);
        outputLines.push(`>>>>>>> ${remoteLabel}`);
      } else {
        outputLines.push(...localRegion);
        outputLines.push(`> [!WARNING] 🔀 三方行级合并冲突段（${remoteLabel} · 基线第 ${overlapStart + 1} 行）`);
        for (const rLine of remoteRegion) {
          outputLines.push(`> ${rLine}`);
        }
      }
    }

    baseCursor = overlapEnd;
  }

  while (baseCursor < baseLines.length) {
    outputLines.push(baseLines[baseCursor++]);
  }

  return {
    mergedSource: (hasBom ? '\uFEFF' : '') + outputLines.join(eol),
    hasConflict: conflicts.length > 0,
    conflictCount: conflicts.length,
    autoMergedHunks,
    conflicts,
    preservedBom: hasBom,
    lineEnding: eol === '\r\n' ? 'CRLF' : 'LF',
  };
}

/* ============================================================================
 * Standard Zero-Knowledge Remote Protocol Stack
 * (WebDAV RFC 4918 / S3 & MinIO AWS Signature V4 / Inkloom Relay CAS)
 * ========================================================================== */

async function hmacSha256Bytes(keyBytes, message) {
  const rawKey = keyBytes instanceof Uint8Array ? keyBytes : new TextEncoder().encode(String(keyBytes));
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const msgBytes = message instanceof Uint8Array ? message : new TextEncoder().encode(String(message));
  const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, msgBytes);
  return new Uint8Array(sig);
}

/**
 * Build a standard AWS Signature V4 signed HTTP request descriptor for S3 / MinIO / Cloudflare R2.
 * Pure, deterministic function suitable for both live HTTP execution and audit inspection.
 */
export async function buildS3SigV4SignedRequest(config = {}, operation = {}) {
  const endpoint = String(config.endpoint || 'https://s3.us-east-1.amazonaws.com').replace(/\/+$/, '');
  const bucket = String(config.bucket || 'inkloom-e2ee-vault').replace(/^\/+|\/+$/g, '');
  const region = String(config.region || 'us-east-1').trim();
  const accessKeyId = String(config.accessKeyId || 'INKLOOM_LOCAL_KEY').trim();
  const secretAccessKey = String(config.secretAccessKey || 'INKLOOM_LOCAL_SECRET').trim();

  const method = String(operation.method || 'PUT').toUpperCase();
  const objectKey = String(operation.objectKey || 'manifest.e2ee.json').replace(/^\/+/, '');
  const bodyText = String(operation.body ?? '');
  const payloadHash = computeNoteSha256Sync(bodyText);

  const amzDate = String(operation.amzDate || new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''));
  const dateStamp = amzDate.slice(0, 8);

  const parsedUrl = new URL(`${endpoint}/${bucket}/${objectKey}`);
  const hostHeader = parsedUrl.host;
  const canonicalUri = parsedUrl.pathname;
  const canonicalQueryString = '';
  const canonicalHeaders =
    `host:${hostHeader}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    computeNoteSha256Sync(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256Bytes(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256Bytes(kDate, region);
  const kService = await hmacSha256Bytes(kRegion, 's3');
  const kSigning = await hmacSha256Bytes(kService, 'aws4_request');
  const signatureHex = bytesToHex(await hmacSha256Bytes(kSigning, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signatureHex}`;

  return {
    protocol: 's3-sigv4',
    method,
    url: parsedUrl.toString(),
    headers: {
      Host: hostHeader,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: authorization,
      'Content-Type': 'application/octet-stream',
    },
    payloadHash,
    signatureHex,
    canonicalRequest,
    stringToSign,
  };
}

/**
 * Build standard WebDAV (RFC 4918) request descriptors (`MKCOL`, `PROPFIND`, `PUT`, `GET`)
 * for self-hosted Nextcloud /坚果云 WebDAV / Synology / local WebDAV servers.
 */
export function buildWebDavSyncRequest(config = {}, operation = {}) {
  const endpoint = String(config.endpoint || 'http://127.0.0.1:19840/webdav/inkloom-e2ee').replace(/\/+$/, '');
  const method = String(operation.method || 'PUT').toUpperCase();
  const relPath = String(operation.objectKey || 'manifest.e2ee.json').replace(/^\/+/, '');
  const url = `${endpoint}/${relPath}`;
  const headers = {
    'Content-Type': method === 'PROPFIND' ? 'application/xml; charset=utf-8' : 'application/octet-stream',
  };
  if (method === 'PROPFIND') {
    headers.Depth = String(operation.depth ?? '1');
  }
  if (config.username || config.password) {
    const token = btoa(`${config.username || ''}:${config.password || ''}`);
    headers.Authorization = `Basic ${token}`;
  } else if (config.bearerToken) {
    headers.Authorization = `Bearer ${config.bearerToken}`;
  }
  return {
    protocol: 'webdav',
    method,
    url,
    headers,
    body: String(operation.body ?? ''),
  };
}

/**
 * Build standard `Inkloom Relay` Zero-Knowledge CAS (Content-Addressed Storage) request descriptors.
 * The relay only receives blinded `cdc-*` chunk IDs, encrypted ciphertext bytes, and the encrypted manifest.
 */
export function buildInkloomRelaySyncRequest(config = {}, operation = {}) {
  const endpoint = String(config.endpoint || 'http://127.0.0.1:19840/relay/v1').replace(/\/+$/, '');
  const vaultChannel = String(config.vaultChannel || config.keyFingerprint || 'default-zk-channel').replace(/[^a-zA-Z0-9_-]/g, '');
  const action = String(operation.action || 'push-chunks');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Inkloom-ZK-Protocol': 'inkloom.sync-e2ee-cdc/v1',
  };
  if (config.bearerToken) {
    headers.Authorization = `Bearer ${config.bearerToken}`;
  }
  const routeMap = {
    'check-missing': { method: 'POST', path: `/vaults/${vaultChannel}/chunks/missing` },
    'push-chunks': { method: 'PUT', path: `/vaults/${vaultChannel}/chunks/batch` },
    'push-manifest': { method: 'PUT', path: `/vaults/${vaultChannel}/manifest` },
    'pull-bundle': { method: 'GET', path: `/vaults/${vaultChannel}/bundle` },
  };
  const route = routeMap[action] || routeMap['push-chunks'];
  return {
    protocol: 'inkloom-relay',
    action,
    method: route.method,
    url: `${endpoint}${route.path}`,
    headers,
    body: operation.body ? (typeof operation.body === 'string' ? operation.body : JSON.stringify(operation.body)) : '',
  };
}

/**
 * Plan and execute a 3-way CDC Zero-Knowledge Incremental Pull & Merge between:
 * - `baseNotes` (last synced ancestor snapshot, or empty if first sync)
 * - `localNotes` (current local vault notes)
 * - `remoteRestoredNotes` (decrypted notes from the verified CDC E2EE bundle)
 */
export function computeCdcThreeWaySyncPlan(baseNotes = [], localNotes = [], remoteRestoredNotes = [], options = {}) {
  const strategy = String(options.strategy || 'smart-merge');
  const folderScope = String(options.folderScope || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();

  const filterByScope = (list = []) => (list || []).filter(n => {
    const rel = String(n?.relativePath || n?.name || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!rel) return false;
    if (!folderScope) return true;
    return rel === folderScope || rel.startsWith(folderScope + '/');
  });

  const baseMap = new Map();
  for (const b of filterByScope(baseNotes)) {
    const rel = String(b.relativePath || b.name).replace(/\\/g, '/').replace(/^\/+/, '').trim();
    baseMap.set(rel, b);
  }

  const localMap = new Map();
  for (const l of filterByScope(localNotes)) {
    const rel = String(l.relativePath || l.name).replace(/\\/g, '/').replace(/^\/+/, '').trim();
    localMap.set(rel, l);
  }

  const remoteMap = new Map();
  for (const r of filterByScope(remoteRestoredNotes)) {
    const rel = String(r.relativePath || r.name).replace(/\\/g, '/').replace(/^\/+/, '').trim();
    remoteMap.set(rel, r);
  }

  const allPaths = [...new Set([...localMap.keys(), ...remoteMap.keys()])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const items = [];
  let identicalCount = 0;
  let pushCount = 0;
  let pullCount = 0;
  let autoMergedCount = 0;
  let conflictCount = 0;

  for (const rel of allPaths) {
    const baseNote = baseMap.get(rel) || null;
    const localNote = localMap.get(rel) || null;
    const remoteNote = remoteMap.get(rel) || null;

    const baseSha = baseNote ? computeNoteSha256Sync(baseNote.source) : null;
    const localSha = localNote ? computeNoteSha256Sync(localNote.source) : null;
    const remoteSha = remoteNote ? computeNoteSha256Sync(remoteNote.source) : null;

    if (localNote && remoteNote && localSha === remoteSha) {
      identicalCount++;
      items.push({
        relativePath: rel,
        title: localNote.title || remoteNote.title || rel,
        status: 'identical',
        badgeText: '✓ 零知识块一致',
        tone: 'emerald',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: remoteNote.source,
        mergedSource: localNote.source,
        localSha256: localSha,
        remoteSha256: remoteSha,
      });
      continue;
    }

    if (localNote && !remoteNote) {
      pushCount++;
      items.push({
        relativePath: rel,
        title: localNote.title || rel,
        status: 'local-only',
        badgeText: '⬆ 待加密推送远端',
        tone: 'teal',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: null,
        mergedSource: localNote.source,
        localSha256: localSha,
        remoteSha256: null,
      });
      continue;
    }

    if (!localNote && remoteNote) {
      pullCount++;
      items.push({
        relativePath: rel,
        title: remoteNote.title || rel,
        status: 'remote-only',
        badgeText: '⬇ 待解密拉取入库',
        tone: 'blue',
        localId: null,
        localSource: null,
        remoteSource: remoteNote.source,
        mergedSource: remoteNote.source,
        localSha256: null,
        remoteSha256: remoteSha,
      });
      continue;
    }

    // Both local and remote exist and differ: check against common ancestor baseNote
    if (baseSha && localSha === baseSha && remoteSha !== baseSha) {
      pullCount++;
      items.push({
        relativePath: rel,
        title: remoteNote.title || localNote.title || rel,
        status: 'remote-updated',
        badgeText: '⬇ 远端快进更新',
        tone: 'blue',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: remoteNote.source,
        mergedSource: remoteNote.source,
        localSha256: localSha,
        remoteSha256: remoteSha,
      });
      continue;
    }

    if (baseSha && remoteSha === baseSha && localSha !== baseSha) {
      pushCount++;
      items.push({
        relativePath: rel,
        title: localNote.title || remoteNote.title || rel,
        status: 'local-updated',
        badgeText: '⬆ 本地快进更新',
        tone: 'teal',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: remoteNote.source,
        mergedSource: localNote.source,
        localSha256: localSha,
        remoteSha256: remoteSha,
      });
      continue;
    }

    // Concurrent edits on both sides -> run 3-way line merge!
    const ancestorSource = baseNote ? baseNote.source : '';
    const mergeRes = diff3MergeLines(ancestorSource, localNote.source, remoteNote.source, {
      strategy,
      localLabel: '本地主库',
      remoteLabel: options.remoteLabel || '远端 E2EE 密文仓',
    });

    if (!mergeRes.hasConflict) {
      autoMergedCount++;
      items.push({
        relativePath: rel,
        title: localNote.title || remoteNote.title || rel,
        status: 'auto-merged',
        badgeText: `✨ 三方无冲突自动合并 (${mergeRes.autoMergedHunks} 处)`,
        tone: 'emerald',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: remoteNote.source,
        mergedSource: mergeRes.mergedSource,
        localSha256: localSha,
        remoteSha256: remoteSha,
        autoMergedHunks: mergeRes.autoMergedHunks,
      });
    } else {
      conflictCount++;
      items.push({
        relativePath: rel,
        title: localNote.title || remoteNote.title || rel,
        status: 'conflict',
        badgeText: `⚠ 三方同行冲突 (${mergeRes.conflictCount} 处)`,
        tone: 'rose',
        localId: localNote.id || null,
        localSource: localNote.source,
        remoteSource: remoteNote.source,
        mergedSource: mergeRes.mergedSource,
        localSha256: localSha,
        remoteSha256: remoteSha,
        conflictCount: mergeRes.conflictCount,
        conflicts: mergeRes.conflicts,
      });
    }
  }

  return {
    schema: 'inkloom.sync-e2ee-3way-plan/v1',
    strategy,
    summary: {
      totalPaths: allPaths.length,
      identicalCount,
      pushCount,
      pullCount,
      autoMergedCount,
      conflictCount,
    },
    items,
  };
}
