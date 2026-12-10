import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PORTABLE_VECTOR_SQLITE_RELPATH,
  base64ToUint8Array,
  decodeFloat32VectorBlob,
  decodePortableVectorSqliteBytes,
  encodeFloat32VectorBlob,
  encodePortableVectorSqliteBytes,
  hydrateOrSyncPortableVectorIndex,
  isConfidentialNoteForPortableSqlite,
  parseReactToolCallPlan,
  runControlledReactRetrieval,
  uint8ArrayToBase64,
  verifySqliteFormat3Header,
} from './portable-sqlite-react.mjs';

test('KIWI-530: SQLite3 Format-4 B-Tree binary round-trips Float32Array vectors with exact IEEE-754 precision', () => {
  const sampleVecA = new Float32Array(384);
  const sampleVecB = new Float32Array(384);
  for (let i = 0; i < 384; i++) {
    sampleVecA[i] = Math.sin(i * 0.137) * 0.5;
    sampleVecB[i] = Math.cos(i * 0.089) * 0.25;
  }

  const encoded = encodePortableVectorSqliteBytes({
    modelId: 'local-gguf-embed-v1',
    engineKind: 'neural-embedding',
    dimensions: 384,
    skippedConfidential: 2,
    updatedAt: '2026-12-07T12:00:00.000Z',
    records: [
      {
        relativePath: 'wiki/entities/双链引擎.md',
        noteId: 'note-1',
        title: '双链引擎',
        contentSha256: 'a'.repeat(64),
        vector: sampleVecA,
      },
      {
        relativePath: 'notes/卡片盒方法.md',
        noteId: 'note-2',
        title: '卡片盒方法',
        contentSha256: 'b'.repeat(64),
        vector: sampleVecB,
      },
    ],
  });

  assert.equal(verifySqliteFormat3Header(encoded.sqliteBytes), true);
  assert.ok(encoded.byteLength >= 4096);

  // Round-trip through Base64 transport (used over WebView2 & Browser storage)
  const b64 = uint8ArrayToBase64(encoded.sqliteBytes);
  const restoredBytes = base64ToUint8Array(b64);
  assert.equal(restoredBytes.byteLength, encoded.byteLength);

  const decoded = decodePortableVectorSqliteBytes(restoredBytes);
  assert.equal(decoded.manifest.modelId, 'local-gguf-embed-v1');
  assert.equal(decoded.manifest.engineKind, 'neural-embedding');
  assert.equal(decoded.manifest.dimensions, 384);
  assert.equal(decoded.manifest.totalIndexed, 2);
  assert.equal(decoded.manifest.skippedConfidential, 2);
  assert.equal(decoded.records.length, 2);

  const recA = decoded.byRelativePath.get('wiki/entities/双链引擎.md');
  assert.ok(recA);
  assert.equal(recA.vector.length, 384);
  for (let i = 0; i < 384; i++) {
    assert.ok(Math.abs(recA.vector[i] - sampleVecA[i]) < 1e-7);
  }

  const blob = encodeFloat32VectorBlob(sampleVecB);
  const unpacked = decodeFloat32VectorBlob(blob);
  assert.deepEqual(Array.from(unpacked), Array.from(sampleVecB));
});

test('KIWI-530: Cross-device hydration reuses 100% of unchanged notes with 0 neural recomputation even when note IDs change, and enforces PRIV-001', async () => {
  const vaultMachineA = [
    {
      id: 'machineA-id-1',
      title: '本地小模型推理架构',
      relativePath: 'notes/本地小模型推理架构.md',
      source: '---\ntags: [AI]\n---\n\nSmolLM2 与 Qwen2.5 本地 GGUF 零云端推理。',
    },
    {
      id: 'machineA-id-2',
      title: '双链图谱激活算法',
      relativePath: 'wiki/entities/双链图谱激活算法.md',
      source: '---\ncategory: wiki\n---\n\n通过二跳阻尼扩散召回深层桥接笔记。',
    },
    {
      id: 'machineA-secret',
      title: '私人银行密钥备份',
      relativePath: 'private/密钥.md',
      source: '---\nprivacy: confidential\n---\n\n绝密内容不可写入 SQLite 向量仓。',
    },
    {
      id: 'machineA-aes',
      title: '加密日记',
      relativePath: 'journal/加密日记.md',
      source: '# 加密日记\n\n```inkloom-aes256gcm\n{"iv":"123"}\n```',
    },
  ];

  let embedCallCount = 0;
  const mockEmbedTransport = async payload => {
    embedCallCount += payload.inputs.length;
    return {
      vectors: payload.inputs.map((_, idx) => {
        const arr = new Array(32).fill(0);
        arr[idx % 32] = 0.8;
        arr[(idx + 3) % 32] = 0.6;
        return arr;
      }),
    };
  };

  const syncA = await hydrateOrSyncPortableVectorIndex(vaultMachineA, {
    existingSqliteBytes: null,
    modelId: 'local-gguf-embed-v1',
    embedTransport: mockEmbedTransport,
  });

  assert.equal(syncA.relPath, PORTABLE_VECTOR_SQLITE_RELPATH);
  assert.equal(syncA.totalIndexed, 2);
  assert.equal(syncA.rebuiltNotes, 2);
  assert.equal(syncA.hydratedNotes, 0);
  assert.equal(syncA.skippedConfidential, 2);
  assert.equal(embedCallCount, 2);
  assert.equal(isConfidentialNoteForPortableSqlite(vaultMachineA[2]), true);
  assert.equal(isConfidentialNoteForPortableSqlite(vaultMachineA[3]), true);

  const checkDecoded = decodePortableVectorSqliteBytes(syncA.sqliteBytes);
  assert.equal(checkDecoded.byRelativePath.has('private/密钥.md'), false);
  assert.equal(checkDecoded.byRelativePath.has('journal/加密日记.md'), false);

  // Simulate copying the Vault + `.inkloom/vector-index.sqlite` to Machine B (completely new note IDs, 0 edits)
  embedCallCount = 0;
  const vaultMachineB = vaultMachineA.map((n, idx) => ({
    ...n,
    id: `machineB-fresh-uuid-${idx}`,
  }));

  const syncB = await hydrateOrSyncPortableVectorIndex(vaultMachineB, {
    existingSqliteBytes: syncA.sqliteBytes,
    modelId: 'local-gguf-embed-v1',
    embedTransport: mockEmbedTransport,
  });

  assert.equal(embedCallCount, 0, 'Zero GGUF embedding calls should occur on cold start in Machine B');
  assert.equal(syncB.hydratedNotes, 2);
  assert.equal(syncB.rebuiltNotes, 0);
  assert.equal(syncB.dirty, false);
  assert.ok(syncB.vectorMap.has('machineB-fresh-uuid-0'));

  // Simulate editing 1 note and adding 1 note on Machine B -> only 2 notes should be embedded
  const vaultMachineBEdited = [
    {
      ...vaultMachineB[0],
      source: vaultMachineB[0].source + '\n新增段落：便携 SQLite 向量索引增量更新验证。',
    },
    vaultMachineB[1],
    vaultMachineB[2],
    {
      id: 'machineB-new-3',
      title: '多步 ReAct 检索闭环',
      relativePath: 'notes/多步ReAct检索闭环.md',
      source: '# 多步 ReAct 检索闭环\n\n支持最多 3 步只读工具调用。',
    },
  ];

  const syncB2 = await hydrateOrSyncPortableVectorIndex(vaultMachineBEdited, {
    existingSqliteBytes: syncB.sqliteBytes,
    modelId: 'local-gguf-embed-v1',
    embedTransport: mockEmbedTransport,
  });

  assert.equal(embedCallCount, 2, 'Only modified + newly added notes should be embedded');
  assert.equal(syncB2.hydratedNotes, 1);
  assert.equal(syncB2.rebuiltNotes, 2);
  assert.equal(syncB2.totalIndexed, 3);
  assert.equal(syncB2.dirty, true);
});

test('ALGO-014: Bounded Controlled ReAct Retrieval discovers 2-hop bilink bridge notes, detects cross-note fact conflicts, and handles malformed 135M JSON gracefully', async () => {
  const notes = [
    {
      id: 'n-entry',
      title: '星海引擎总体架构',
      name: '星海引擎总体架构.md',
      relativePath: 'notes/星海引擎总体架构.md',
      folder: 'notes',
      source: '# 星海引擎总体架构\n\n[[脉冲缓存协议]]的响应延迟阈值设定为 120 ms，用于支撑星海引擎低延迟同步。',
    },
    {
      id: 'n-hop1',
      title: '脉冲缓存协议',
      name: '脉冲缓存协议.md',
      relativePath: 'wiki/entities/脉冲缓存协议.md',
      folder: 'wiki/entities',
      source: '# 脉冲缓存协议\n\n[[脉冲缓存协议]]的响应延迟阈值设定为 45 ms，底层硬件指标详见 [[冷泉实验室压测报告]]。',
    },
    {
      id: 'n-hop2',
      title: '冷泉实验室压测报告',
      name: '冷泉实验室压测报告.md',
      relativePath: 'wiki/sources/冷泉实验室压测报告.md',
      folder: 'wiki/sources',
      source: '# 冷泉实验室压测报告\n\n## 故障恢复实测\n\n系统断电重启后水合耗时仅 18 ms，零网络依赖完成校验。',
    },
    {
      id: 'n-private',
      title: '内部未公开压测补丁',
      name: '内部未公开压测补丁.md',
      relativePath: 'private/内部未公开压测补丁.md',
      folder: 'private',
      metadata: { privacy: 'private' },
      source: '---\nprivacy: private\n---\n\n星海引擎隐藏密钥：999999，关联 [[脉冲缓存协议]]。',
    },
  ];

  // Test malformed small-model JSON resilience
  assert.equal(parseReactToolCallPlan('I think we should search... { broken json'), null);
  const validPlan = parseReactToolCallPlan('```json\n{"thought":"追踪冷泉报告","tool":"expand_bilinks","targetTitle":"冷泉实验室压测报告"}\n```');
  assert.equal(validPlan?.tool, 'expand_bilinks');
  assert.equal(validPlan?.targetTitle, '冷泉实验室压测报告');

  // Execute ReAct retrieval with a simulated noisy 135M model planner -> fallback still bridges 2 hops!
  const resFallback = await runControlledReactRetrieval(notes, {
    query: '星海引擎断电恢复耗时是多少？并发上限有无冲突？',
    maxSteps: 3,
    llmPlanner: async () => 'Not valid JSON at all from tiny model',
  });

  assert.equal(resFallback.reactTrace.enabled, true);
  assert.equal(resFallback.reactTrace.stepCount, 3);
  assert.equal(resFallback.reactTrace.plannerKind, 'deterministic-local');
  assert.ok(resFallback.chunks.some(c => c.noteId === 'n-hop2'), 'Should bridge 2 hops to 冷泉实验室压测报告');
  assert.equal(resFallback.chunks.some(c => c.noteId === 'n-private'), false, 'PRIV-001 private note must never leak into ReAct chunks');
  assert.ok(resFallback.reactTrace.hopPaths.some(p => (typeof p === 'string' ? p : p.viaPath).includes('冷泉实验室压测报告')));
  assert.equal(resFallback.reactTrace.factVerification.conflictCount >= 1, true, 'Should detect 1200 vs 850 throughput conflict');
});
