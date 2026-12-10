import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chunkContentFastCdc,
  buildCdcZeroKnowledgeSyncBundle,
  decryptAndVerifyCdcSyncBundle,
  diff3MergeLines,
  buildS3SigV4SignedRequest,
  buildWebDavSyncRequest,
  buildInkloomRelaySyncRequest,
  computeCdcThreeWaySyncPlan,
} from './sync-e2ee-cdc-engine.mjs';

test('ITER-15 / SYNC-E2EE: FastCDC rolling hash splits content deterministically, never breaks UTF-8 multi-byte chars, and re-synchronizes after middle insertion', () => {
  const paragraphs = [];
  for (let i = 1; i <= 18; i++) {
    paragraphs.push(`## 第 ${i} 节 · 本地小模型与双链卡片盒自进化实验\n这是第 ${i} 段长正文，包含大量中文汉字、数学公式 $E=mc^2$ 与双向链接 [[概念卡片-${i}]]，用于检验 FastCDC 内容定义分块在多字节 UTF-8 边界上的稳定性与位移重同步能力。\n`);
  }
  const docA = paragraphs.join('\n');
  const chunksA = chunkContentFastCdc(docA, { minSize: 256, avgSize: 512, maxSize: 1200 });
  assert.ok(chunksA.length >= 4, `Expected multiple CDC chunks, got ${chunksA.length}`);

  // Reconstruct exact string from chunks
  const joinedText = chunksA.map(c => c.text).join('');
  assert.equal(joinedText, docA);

  // Insert a localized edit in paragraph 2 -> trailing chunks must re-synchronize and keep identical plainSha256!
  const modifiedParagraphs = [...paragraphs];
  modifiedParagraphs[1] += '\n> 新增局部批注：这一行只修改第 2 节，后续章节的 CDC 块哈希应当自动重同步并复用。\n';
  const docB = modifiedParagraphs.join('\n');
  const chunksB = chunkContentFastCdc(docB, { minSize: 256, avgSize: 512, maxSize: 1200 });

  const hashesA = new Set(chunksA.map(c => c.plainSha256));
  const reusedInB = chunksB.filter(c => hashesA.has(c.plainSha256));
  assert.ok(reusedInB.length >= Math.floor(chunksA.length / 2), `Expected at least half of CDC chunks to resynchronize and reuse after localized edit, reused ${reusedInB.length}/${chunksA.length}`);
});

test('ITER-15 / SYNC-E2EE: buildCdcZeroKnowledgeSyncBundle encrypts chunks with blinded HMAC IDs + AAD, reuses unchanged sub-file chunks, and fails closed on chunk tampering', async () => {
  const longBody = Array.from({ length: 16 }, (_, idx) =>
    `### 模块 ${idx + 1}\n零知识端到端加密（AES-256-GCM）结合 FastCDC 内容定义分块去重，确保云端或自建 WebDAV/S3 仅能观察到盲化块指纹。\r\n`
  ).join('\r\n');

  const notesV1 = [
    {
      relativePath: '研究/CDC分块架构.md',
      title: 'CDC分块架构',
      source: '\uFEFF' + longBody,
    },
    {
      relativePath: '日常/灵感速记.md',
      title: '灵感速记',
      source: '# 灵感速记\n今日完成 SYNC-E2EE 协议栈设计。\n',
    },
  ];

  const bundle1 = await buildCdcZeroKnowledgeSyncBundle(notesV1, 'inkloom-zk-pass-2026', {
    minChunkSize: 256,
    avgChunkSize: 512,
    maxChunkSize: 1024,
  });

  assert.equal(bundle1.schema, 'inkloom.sync-e2ee-cdc/v1');
  assert.ok(bundle1.stats.uniqueCdcChunks >= 3);
  assert.equal(bundle1.stats.reusedChunks, 0);

  // Localized edit at the top of note 1 -> subsequent CDC chunks in note 1 + note 2 must be reused without re-encryption!
  const notesV2 = [
    {
      relativePath: '研究/CDC分块架构.md',
      title: 'CDC分块架构',
      source: '\uFEFF<!-- 顶部微调批注 -->\r\n' + longBody,
    },
    notesV1[1],
  ];

  const bundle2 = await buildCdcZeroKnowledgeSyncBundle(notesV2, 'inkloom-zk-pass-2026', {
    previousEnvelope: bundle1,
    minChunkSize: 256,
    avgChunkSize: 512,
    maxChunkSize: 1024,
  });

  assert.ok(bundle2.stats.reusedChunks >= 2, `Expected sub-file CDC chunk reuse >= 2, got ${bundle2.stats.reusedChunks}`);
  assert.ok(bundle2.stats.dedupSavedRatio > 0);

  // Decrypt and verify exact UTF-8 BOM + CRLF preservation
  const verified = await decryptAndVerifyCdcSyncBundle(bundle2, 'inkloom-zk-pass-2026');
  assert.equal(verified.verified, true);
  assert.equal(verified.noteCount, 2);
  const restoredNote1 = verified.notes.find(n => n.relativePath === '研究/CDC分块架构.md');
  assert.equal(restoredNote1.source.charCodeAt(0), 0xfeff, 'Must preserve UTF-8 BOM');
  assert.ok(restoredNote1.source.includes('\r\n'), 'Must preserve CRLF line endings');
  assert.equal(restoredNote1.source, notesV2[0].source);

  // Security Gate 1: Wrong passphrase must fail closed
  await assert.rejects(
    () => decryptAndVerifyCdcSyncBundle(bundle2, 'wrong-passphrase'),
    /E2EE 口令校验失败或加密清单已被篡改/,
  );

  // Security Gate 2: Swapping two valid ciphertext chunks (AAD mismatch) must fail closed
  const chunkIds = Object.keys(bundle2.cdcChunks);
  if (chunkIds.length >= 2) {
    const tamperedSwap = structuredClone(bundle2);
    const c0 = tamperedSwap.cdcChunks[chunkIds[0]];
    const c1 = tamperedSwap.cdcChunks[chunkIds[1]];
    tamperedSwap.cdcChunks[chunkIds[0]] = { ...c1, chunkId: chunkIds[0] };
    await assert.rejects(
      () => decryptAndVerifyCdcSyncBundle(tamperedSwap, 'inkloom-zk-pass-2026'),
      /密文分块解密或 AAD 防调包校验失败/,
    );
  }
});

test('ITER-15 / SYNC-E2EE: diff3MergeLines merges disjoint concurrent edits automatically and flags overlapping line conflicts', () => {
  const base = [
    '# 知识库同步规范',
    '',
    '## 第一节：加密协议',
    '采用 AES-256-GCM 认证加密。',
    '',
    '## 第二节：分块策略',
    '采用固定分块。',
  ].join('\r\n');

  // Local edits Section 1, Remote edits Section 2 -> disjoint 3-way merge should have 0 conflicts!
  const local = [
    '# 知识库同步规范',
    '',
    '## 第一节：加密协议',
    '采用 AES-256-GCM 认证加密 + PBKDF2 双子密钥派生。',
    '',
    '## 第二节：分块策略',
    '采用固定分块。',
  ].join('\r\n');

  const remote = [
    '# 知识库同步规范',
    '',
    '## 第一节：加密协议',
    '采用 AES-256-GCM 认证加密。',
    '',
    '## 第二节：分块策略',
    '升级为 FastCDC 滚动哈希内容定义分块。',
  ].join('\r\n');

  const cleanMerge = diff3MergeLines(base, local, remote);
  assert.equal(cleanMerge.hasConflict, false);
  assert.equal(cleanMerge.conflictCount, 0);
  assert.equal(cleanMerge.lineEnding, 'CRLF');
  assert.ok(cleanMerge.mergedSource.includes('PBKDF2 双子密钥派生'));
  assert.ok(cleanMerge.mergedSource.includes('FastCDC 滚动哈希内容定义分块'));

  // Concurrent conflicting edits on the exact same line -> flags conflict
  const remoteConflicting = [
    '# 知识库同步规范',
    '',
    '## 第一节：加密协议',
    '采用 XChaCha20-Poly1305 加密。',
    '',
    '## 第二节：分块策略',
    '升级为 FastCDC 滚动哈希内容定义分块。',
  ].join('\r\n');

  const conflictMerge = diff3MergeLines(base, local, remoteConflicting, { strategy: 'smart-merge' });
  assert.equal(conflictMerge.hasConflict, true);
  assert.equal(conflictMerge.conflictCount, 1);
  assert.ok(conflictMerge.mergedSource.includes('PBKDF2 双子密钥派生'));
  assert.ok(conflictMerge.mergedSource.includes('XChaCha20-Poly1305'));
  assert.ok(conflictMerge.mergedSource.includes('FastCDC 滚动哈希内容定义分块'));
});

test('ITER-15 / SYNC-E2EE: AWS SigV4 (S3/MinIO), WebDAV RFC 4918, Inkloom Relay descriptors and computeCdcThreeWaySyncPlan', async () => {
  const s3Req = await buildS3SigV4SignedRequest(
    {
      endpoint: 'https://minio.local:9000',
      bucket: 'inkloom-zk',
      region: 'us-east-1',
      accessKeyId: 'AKIAINKLOOMTEST',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    },
    {
      method: 'PUT',
      objectKey: 'chunks/cdc-123456.bin',
      body: '{"ct":"abcd"}',
      amzDate: '20261209T080000Z',
    },
  );
  assert.equal(s3Req.protocol, 's3-sigv4');
  assert.ok(s3Req.headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKIAINKLOOMTEST/20261209/us-east-1/s3/aws4_request'));
  assert.equal(s3Req. signatureHex.length, 64);

  const davReq = buildWebDavSyncRequest(
    { endpoint: 'http://127.0.0.1:19840/webdav', username: 'alice', password: 'secret' },
    { method: 'PUT', objectKey: 'manifest.e2ee.json', body: '{}' },
  );
  assert.equal(davReq.protocol, 'webdav');
  assert.ok(davReq.headers.Authorization.startsWith('Basic '));

  const relayReq = buildInkloomRelaySyncRequest(
    { endpoint: 'http://127.0.0.1:19840/relay/v1', vaultChannel: 'vault-01', bearerToken: 'tok-123' },
    { action: 'push-manifest', body: { manifestSha256: 'abc' } },
  );
  assert.equal(relayReq.protocol, 'inkloom-relay');
  assert.equal(relayReq.method, 'PUT');
  assert.ok(relayReq.url.endsWith('/vaults/vault-01/manifest'));

  const plan = computeCdcThreeWaySyncPlan(
    [{ relativePath: 'a.md', title: 'a', source: 'line1\nline2\nline3' }],
    [{ relativePath: 'a.md', title: 'a', source: 'line1-local\nline2\nline3' }],
    [
      { relativePath: 'a.md', title: 'a', source: 'line1\nline2\nline3-remote' },
      { relativePath: 'b.md', title: 'b', source: '# New from remote' },
    ],
  );
  assert.equal(plan.summary.autoMergedCount, 1);
  assert.equal(plan.summary.pullCount, 1);
  const itemA = plan.items.find(i => i.relativePath === 'a.md');
  assert.equal(itemA.status, 'auto-merged');
  assert.equal(itemA.mergedSource, 'line1-local\nline2\nline3-remote');
});
