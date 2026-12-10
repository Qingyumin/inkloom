import test from 'node:test';
import assert from 'node:assert/strict';
import {
  slugifyGardenPagePath,
  isRestrictedGardenNote,
  buildDigitalGardenSearchIndex,
  searchDigitalGardenIndex,
  renderGardenLocalMiniGraphSvg,
  encryptGardenPasscodePayload,
  decryptGardenPasscodePayload,
  diffDigitalGardenIncrementalPlan,
  compileDigitalGardenBundle,
} from './publish-garden-compiler.mjs';

const SAMPLE_GARDEN_VAULT = [
  {
    id: 'pub-1',
    relativePath: 'wiki/bidirectional-links.md',
    title: '双向链接与数字花园架构',
    source: [
      '---',
      'title: "双向链接与数字花园架构"',
      'tags: [digital-garden, wikilink]',
      'privacy: public',
      '---',
      '# 双向链接与数字花园架构',
      '数字花园通过 [[FSRS-5 记忆算法]] 与 [[知识图谱拓扑]] 构建有机生长的个人公开知识网络。',
      '同时引用了一篇机密研发笔记 [[绝密芯片流片参数]]（导出时应当自动脱敏剥离）。',
    ].join('\n'),
  },
  {
    id: 'pub-2',
    relativePath: 'wiki/fsrs-5-algorithm.md',
    title: 'FSRS-5 记忆算法',
    source: [
      '---',
      'title: "FSRS-5 记忆算法"',
      'tags: [fsrs, memory]',
      'privacy: public',
      '---',
      '# FSRS-5 记忆算法',
      '基于 DSR 三维状态空间模型的间隔重复调度器，反哺 [[双向链接与数字花园架构]]。',
    ].join('\n'),
  },
  {
    id: 'pub-3',
    relativePath: 'research/graph-topology.md',
    title: '知识图谱拓扑',
    source: [
      '---',
      'title: "知识图谱拓扑"',
      'tags: [graph, topology]',
      'garden: passcode',
      '---',
      '# 知识图谱拓扑',
      '这是一篇受访问口令保护的进阶推演手稿，仅对持有口令的读者解锁，探讨拉普拉斯特征谱与 [[双向链接与数字花园架构]]。',
    ].join('\n'),
  },
  {
    id: 'priv-1',
    relativePath: 'secret/chip-tapeout.md',
    title: '绝密芯片流片参数',
    source: [
      '---',
      'title: "绝密芯片流片参数"',
      'privacy: confidential',
      'tags: [private, internal]',
      '---',
      '# 绝密芯片流片参数',
      '核心机密电压 0.68V，严禁出现在任何公开数字花园 HTML、搜索索引或悬停卡片中。',
    ].join('\n'),
  },
  {
    id: 'priv-2',
    relativePath: 'inbox/encrypted-diary.md',
    title: '加密私人日记',
    source: [
      '---',
      'title: "加密私人日记"',
      'encrypted: true',
      '---',
      'AES-256-GCM 密文载荷绝不外泄。',
    ].join('\n'),
  },
];

test('ITER-17.1 PRIV-001 Cleanroom Isolation: physical stripping of private/confidential/encrypted notes and broken private WikiLinks', async () => {
  assert.equal(isRestrictedGardenNote(SAMPLE_GARDEN_VAULT[0]), false);
  assert.equal(isRestrictedGardenNote(SAMPLE_GARDEN_VAULT[3]), true);
  assert.equal(isRestrictedGardenNote(SAMPLE_GARDEN_VAULT[4]), true);

  const bundle = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园测试站',
    exportedAt: '2026-10-28T10:00:00.000Z',
  });

  assert.equal(bundle.stats.publishedPageCount, 3);
  assert.equal(bundle.stats.strippedPrivateCount, 2);

  // Verify no private content or private note file exists anywhere in the exported bundle
  for (const [relPath, content] of Object.entries(bundle.files)) {
    assert.ok(!relPath.includes('chip-tapeout'), `Private note file must not be generated: ${relPath}`);
    assert.ok(!relPath.includes('encrypted-diary'), `Encrypted note file must not be generated: ${relPath}`);
    assert.ok(!String(content).includes('0.68V'), `Private body text leaked into ${relPath}`);
    assert.ok(!String(content).includes('AES-256-GCM 密文载荷绝不外泄'), `Encrypted note leaked into ${relPath}`);
  }

  // Verify outbound WikiLink from public note to stripped private note is neutralized into span.garden-wikilink-redacted
  const pub1Html = bundle.files['notes/wiki--bidirectional-links.html'];
  assert.ok(pub1Html.includes('class="garden-wikilink-redacted"'));
  assert.ok(!pub1Html.includes('chip-tapeout.html'));
});

test('ITER-17.2 Bidirectional WikiLinks, Hover Preview Cards, Backlinks Panel & Local Mini-Graph SVG', async () => {
  const bundle = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园测试站',
  });

  const slug1 = 'wiki--bidirectional-links';
  const slug2 = 'wiki--fsrs-5-algorithm';
  const slug3 = 'research--graph-topology';

  assert.ok(bundle.hoverCards[slug1]);
  assert.ok(bundle.hoverCards[slug2]);
  assert.equal(bundle.hoverCards[slug1].outboundCount, 2);
  assert.equal(bundle.hoverCards[slug1].inboundCount, 2);

  const page1Html = bundle.files[`notes/${slug1}.html`];
  // Contains interactive WikiLink with data-garden-slug for hover preview
  assert.ok(page1Html.includes(`data-garden-slug="${slug2}"`));
  assert.ok(page1Html.includes(`data-garden-slug="${slug3}"`));
  // Contains backlink list entries from both FSRS-5 and Graph Topology
  assert.ok(page1Html.includes('反向双链引用 (2)'));
  // Contains local mini-graph SVG with bidirectional and inbound edges
  assert.ok(page1Html.includes('<svg class="garden-mini-graph-svg"'));
  assert.ok(page1Html.includes('data-relation="bidirectional"'));
});

test('ITER-17.3 Client-Side Inverted Full-Text Search Index & Passcode-Protected Body Non-Leakage', async () => {
  const bundle = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园测试站',
    passcode: 'Garden-Pass-2026!',
  });

  const hitsFsrs = searchDigitalGardenIndex(bundle.searchIndex, '间隔重复');
  assert.ok(hitsFsrs.length >= 1);
  assert.equal(hitsFsrs[0].slug, 'wiki--fsrs-5-algorithm');

  const hitsGarden = searchDigitalGardenIndex(bundle.searchIndex, '双向链接');
  assert.ok(hitsGarden.length >= 1);
  assert.equal(hitsGarden[0].slug, 'wiki--bidirectional-links');

  // Protected page title is searchable, but its encrypted secret body phrase ("拉普拉斯特征谱") must NOT leak into plain search index
  const hitsProtectedTitle = searchDigitalGardenIndex(bundle.searchIndex, '知识图谱拓扑');
  assert.ok(hitsProtectedTitle.some(h => h.slug === 'research--graph-topology'));

  const hitsProtectedBodySecret = searchDigitalGardenIndex(bundle.searchIndex, '拉普拉斯特征谱');
  assert.equal(hitsProtectedBodySecret.length, 0);
});

test('ITER-17.4 PBKDF2-HMAC-SHA256 + AES-256-GCM Passcode Gate Encryption & Decryption', async () => {
  const bundle = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园测试站',
    passcode: 'Inkloom-Garden#650',
  });

  assert.equal(bundle.stats.passcodeProtectedCount, 1);
  const protectedHtml = bundle.files['notes/research--graph-topology.html'];
  assert.ok(protectedHtml.includes('id="garden-passcode-gate"'));
  // Plaintext body phrase must not appear in unencrypted HTML
  assert.ok(!protectedHtml.includes('拉普拉斯特征谱'));

  const envelopeMatch = /data-encrypted-envelope="([^"]+)"/.exec(protectedHtml);
  assert.ok(envelopeMatch, 'Encrypted envelope attribute must exist');
  const envelopeJson = envelopeMatch[1]
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'");
  const envelope = JSON.parse(envelopeJson);
  assert.equal(envelope.cipher, 'AES-256-GCM');

  await assert.rejects(
    () => decryptGardenPasscodePayload(envelope, 'wrong-passcode'),
    /数字花园访问口令校验失败/,
  );

  const decryptedHtml = await decryptGardenPasscodePayload(envelope, 'Inkloom-Garden#650');
  assert.ok(decryptedHtml.includes('拉普拉斯特征谱'));
});

test('ITER-17.5 Incremental Multi-Page Build Cache: skips unchanged pages and rebuilds only affected neighborhood', async () => {
  const firstBuild = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园',
    exportedAt: '2026-10-28T10:00:00.000Z',
  });
  assert.equal(firstBuild.stats.builtCount, 3);
  assert.equal(firstBuild.stats.reusedCount, 0);

  // Second build with identical vault notes: all 3 pages reused from incremental cache
  const secondBuild = await compileDigitalGardenBundle(SAMPLE_GARDEN_VAULT, {
    siteTitle: '墨图数字花园',
    exportedAt: '2026-10-28T10:05:00.000Z',
    previousManifest: firstBuild.manifest,
    previousFiles: firstBuild.files,
  });
  assert.equal(secondBuild.stats.builtCount, 0);
  assert.equal(secondBuild.stats.reusedCount, 3);

  // Modify only research/graph-topology.md body without changing its links:
  // only research--graph-topology is rebuilt; the other 2 pages are reused!
  const modifiedVault = SAMPLE_GARDEN_VAULT.map(n =>
    n.id === 'pub-3'
      ? { ...n, source: n.source + '\n\n新增一段关于谱聚类的补充推导。' }
      : n,
  );
  const thirdBuild = await compileDigitalGardenBundle(modifiedVault, {
    siteTitle: '墨图数字花园',
    exportedAt: '2026-10-28T10:10:00.000Z',
    previousManifest: secondBuild.manifest,
    previousFiles: secondBuild.files,
  });
  assert.equal(thirdBuild.stats.builtCount, 1);
  assert.equal(thirdBuild.stats.reusedCount, 2);
  assert.deepEqual(thirdBuild.manifest.incremental.builtSlugs, ['research--graph-topology']);
});
