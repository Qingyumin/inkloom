export async function cacheChecksum(value) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function encodeCachedNote(note) {
  const data = JSON.stringify(note);
  return { format: 2, data, checksum: await cacheChecksum(data) };
}

export async function decodeCachedNote(envelope, id) {
  if (!envelope || envelope.format !== 2 || typeof envelope.data !== 'string' || typeof envelope.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.checksum)) return null;
  if (await cacheChecksum(envelope.data) !== envelope.checksum) return null;
  try {
    const note = JSON.parse(envelope.data);
    return note?.id === id && typeof note.source === 'string' ? note : null;
  } catch { return null; }
}

const EMBEDDING_IDB_NAME = 'inkloom-embedding-cache-v1';
const EMBEDDING_IDB_STORE = 'vectors';
const memoryEmbeddingStore = new Map();

function openEmbeddingIdb() {
  if (typeof indexedDB === 'undefined' || !indexedDB?.open) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(EMBEDDING_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(EMBEDDING_IDB_STORE)) {
          const store = db.createObjectStore(EMBEDDING_IDB_STORE, { keyPath: 'cacheKey' });
          store.createIndex('byScopeModel', ['vaultScope', 'modelId'], { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadEmbeddingVectorsFromCache(vaultScope = 'default', modelId = '') {
  const scopeKey = String(vaultScope || 'default');
  const modelKey = String(modelId || '');
  const prefix = `${scopeKey}::${modelKey}::`;
  const result = new Map();

  for (const [k, record] of memoryEmbeddingStore.entries()) {
    if (k.startsWith(prefix) && record && record.vector instanceof Float32Array) {
      result.set(record.noteId, record);
    }
  }

  const db = await openEmbeddingIdb();
  if (!db) return result;

  return new Promise(resolve => {
    try {
      const tx = db.transaction(EMBEDDING_IDB_STORE, 'readonly');
      const store = tx.objectStore(EMBEDDING_IDB_STORE);
      const idx = store.index('byScopeModel');
      const req = idx.getAll([scopeKey, modelKey]);
      req.onsuccess = () => {
        for (const row of req.result || []) {
          if (!row?.noteId || !row?.sha256 || !row?.vector) continue;
          const vec = row.vector instanceof Float32Array ? row.vector : new Float32Array(row.vector);
          result.set(row.noteId, {
            noteId: row.noteId,
            sha256: row.sha256,
            dimensions: vec.length,
            vector: vec,
          });
        }
        db.close();
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(result);
      };
    } catch {
      try { db.close(); } catch {}
      resolve(result);
    }
  });
}

export async function saveEmbeddingVectorsToCache(vaultScope = 'default', modelId = '', vectorRecords = []) {
  const scopeKey = String(vaultScope || 'default');
  const modelKey = String(modelId || '');
  const prefix = `${scopeKey}::${modelKey}::`;

  for (const key of [...memoryEmbeddingStore.keys()]) {
    if (key.startsWith(prefix)) memoryEmbeddingStore.delete(key);
  }
  for (const rec of vectorRecords || []) {
    if (!rec?.noteId || !rec?.sha256 || !rec?.vector) continue;
    const vec = rec.vector instanceof Float32Array ? rec.vector : new Float32Array(rec.vector);
    const cacheKey = `${prefix}${rec.noteId}`;
    memoryEmbeddingStore.set(cacheKey, {
      cacheKey,
      vaultScope: scopeKey,
      modelId: modelKey,
      noteId: rec.noteId,
      sha256: rec.sha256,
      dimensions: vec.length,
      vector: vec,
    });
  }

  const db = await openEmbeddingIdb();
  if (!db) return { persisted: 'memory', count: (vectorRecords || []).length };

  return new Promise(resolve => {
    try {
      const tx = db.transaction(EMBEDDING_IDB_STORE, 'readwrite');
      const store = tx.objectStore(EMBEDDING_IDB_STORE);
      const idx = store.index('byScopeModel');
      const cursorReq = idx.openKeyCursor(IDBKeyRange.only([scopeKey, modelKey]));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
          return;
        }
        for (const rec of vectorRecords || []) {
          if (!rec?.noteId || !rec?.sha256 || !rec?.vector) continue;
          const vec = rec.vector instanceof Float32Array ? rec.vector : new Float32Array(rec.vector);
          store.put({
            cacheKey: `${prefix}${rec.noteId}`,
            vaultScope: scopeKey,
            modelId: modelKey,
            noteId: rec.noteId,
            sha256: rec.sha256,
            dimensions: vec.length,
            vector: vec,
          });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve({ persisted: 'indexeddb', count: (vectorRecords || []).length });
      };
      tx.onerror = () => {
        db.close();
        resolve({ persisted: 'memory', count: (vectorRecords || []).length });
      };
    } catch {
      try { db.close(); } catch {}
      resolve({ persisted: 'memory', count: (vectorRecords || []).length });
    }
  });
}