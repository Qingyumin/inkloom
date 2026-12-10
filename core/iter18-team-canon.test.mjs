import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEAM_CANON_SCHEMA,
  isRestrictedTeamCanonNote,
  generateTeamCanonSigningKeyPair,
  createSignedTeamCanonBundle,
  verifySignedTeamCanonBundle,
  parseCanonWikiLinkTarget,
  mountTeamCanonFederation,
  searchFederatedTeamCanon,
  detectTeamCanonDriftGuardrails,
} from './local-agent-sync.mjs';

test('ITER-18.1: Ed25519 Signed Team Canon bundle creation, cryptographic verification, and 1-byte tamper rejection', () => {
  const keyPair = generateTeamCanonSigningKeyPair({ keyId: 'iter18-test-key' });
  assert.equal(keyPair.algorithm, 'Ed25519');
  assert.ok(keyPair.publicKeyPem.includes('BEGIN PUBLIC KEY'));
  assert.ok(keyPair.privateKeyPem.includes('BEGIN PRIVATE KEY'));

  const notes = [
    {
      relativePath: 'canon/架构安全门禁规范.md',
      source: '---\ntitle: 架构安全门禁规范\nversion: 2.1.0\ntags: [architecture, security]\n---\n\n# 架构安全门禁规范\n\n本地小模型的推理延迟上限设定为 250 毫秒。\n',
    },
    {
      relativePath: 'canon/双链术语标准.md',
      source: '---\ntitle: 双链术语标准\nversion: 1.4.0\naliases: [WikiLink标准, 双链规范]\n---\n\n# 双链术语标准\n\n所有跨库标准引用统一采用 `[[@canon/词条]]` 语法。\n',
    },
  ];

  const bundle = createSignedTeamCanonBundle(notes, {
    canonVaultId: 'inkloom-arch-canon',
    canonTitle: '墨图架构委员会标准母库',
    canonVersion: '6.6.0',
    signingKey: keyPair,
  });

  assert.equal(bundle.schema, TEAM_CANON_SCHEMA);
  assert.equal(bundle.readOnly, true);
  assert.equal(bundle.entryCount, 2);
  assert.equal(bundle.signature.algorithm, 'Ed25519');

  const verifyOk = verifySignedTeamCanonBundle(bundle, {
    trustedPublicKeyPem: keyPair.publicKeyPem,
  });
  assert.equal(verifyOk.valid, true);
  assert.equal(verifyOk.cryptoSignatureVerified, true);
  assert.equal(verifyOk.payloadSha256Match, true);
  assert.equal(verifyOk.entryHashesValid, true);

  // Tamper 1 byte in an entry's Markdown body -> must fail both SHA-256 and Ed25519 signature
  const tampered = structuredClone(bundle);
  tampered.entries[0].source = tampered.entries[0].source + '\n<!-- tampered -->\n';
  const verifyTampered = verifySignedTeamCanonBundle(tampered, {
    trustedPublicKeyPem: keyPair.publicKeyPem,
  });
  assert.equal(verifyTampered.valid, false);
  assert.equal(verifyTampered.entryHashesValid, false);
  assert.equal(verifyTampered.cryptoSignatureVerified, false);
  assert.throws(
    () => mountTeamCanonFederation(tampered),
    /拒绝挂载未通过 Ed25519 验签的团队知识母库/,
  );
});

test('ITER-18.2: PRIV-001 100% physical exclusion of private/confidential/secret/encrypted personal notes and outbound link redaction', () => {
  const notes = [
    {
      relativePath: 'canon/公开研发SOP.md',
      source: '---\ntitle: 公开研发SOP\n---\n\n请参考 [[机密薪酬底表]] 与 [[标准发布门禁]] 执行。\n',
    },
    {
      relativePath: 'canon/标准发布门禁.md',
      source: '---\ntitle: 标准发布门禁\n---\n\n所有版本必须通过 14 套双端 E2E 门禁。\n',
    },
    {
      relativePath: 'private/机密薪酬底表.md',
      source: '---\ntitle: 机密薪酬底表\nprivacy: confidential\n---\n\n核心商业机密，严禁进入团队母库。\n',
    },
    {
      relativePath: 'notes/加密手记.md',
      source: '---\ntitle: 加密手记\nencrypted: true\n---\n\nAES-256-GCM 密文载荷。\n',
    },
    {
      relativePath: 'notes/个人草稿.md',
      source: '---\ntitle: 个人草稿\ncanon: false\n---\n\n仅个人草稿。\n',
    },
  ];

  assert.equal(isRestrictedTeamCanonNote(notes[0]), false);
  assert.equal(isRestrictedTeamCanonNote(notes[2]), true);
  assert.equal(isRestrictedTeamCanonNote(notes[3]), true);
  assert.equal(isRestrictedTeamCanonNote(notes[4]), true);

  const bundle = createSignedTeamCanonBundle(notes);
  assert.equal(bundle.entryCount, 2);
  assert.equal(bundle.skippedPrivateCount, 3);
  const sopEntry = bundle.entries.find(e => e.title === '公开研发SOP');
  assert.ok(sopEntry);
  assert.ok(!sopEntry.source.includes('机密薪酬底表'));
  assert.ok(sopEntry.source.includes('【已脱敏私密引用】'));
  assert.ok(sopEntry.source.includes('[[标准发布门禁]]'));
});

test('ITER-18.3: [[@canon/...]] federated WikiLink resolution and strict read-only mutation guard', () => {
  const bundle = createSignedTeamCanonBundle([
    {
      relativePath: 'canon/架构安全门禁规范.md',
      source: '---\ntitle: 架构安全门禁规范\nversion: 2.1.0\naliases: [安全门禁, SecurityGate]\n---\n\n# 架构安全门禁规范\n\n核心安全基线。\n',
    },
  ]);

  const parsed = parseCanonWikiLinkTarget('@canon/架构安全门禁规范#核心条款|安全规范');
  assert.equal(parsed.isCanonLink, true);
  assert.equal(parsed.targetKey, '架构安全门禁规范');
  assert.equal(parsed.heading, '核心条款');
  assert.equal(parsed.alias, '安全规范');

  const federation = mountTeamCanonFederation(bundle);
  assert.equal(federation.mounted, true);
  assert.equal(federation.readOnly, true);

  const resolvedByTitle = federation.resolveLink('@canon/架构安全门禁规范#核心条款');
  assert.equal(resolvedByTitle.exists, true);
  assert.equal(resolvedByTitle.readOnly, true);
  assert.equal(resolvedByTitle.version, '2.1.0');

  const resolvedByAlias = federation.resolveLink('@canon/SecurityGate');
  assert.equal(resolvedByAlias.exists, true);
  assert.equal(resolvedByAlias.title, '架构安全门禁规范');

  const missing = federation.resolveLink('@canon/不存在的规范');
  assert.equal(missing.exists, false);
  assert.equal(missing.isCanonLink, true);

  assert.throws(
    () => federation.assertWritable('@canon/架构安全门禁规范'),
    /TEAM-CANON 只读保护/,
  );
});

test('ITER-18.4: Federated hybrid retrieval merges personal notes and @canon entries while isolating private notes', () => {
  const bundle = createSignedTeamCanonBundle([
    {
      relativePath: 'canon/向量检索协议.md',
      source: '---\ntitle: 向量检索协议\nversion: 3.0.0\n---\n\n团队标准向量检索采用 576 维余弦相似度与 BM25 混合重排。\n',
    },
  ]);

  const personalNotes = [
    {
      id: 'p-1',
      relativePath: 'notes/我的检索实验.md',
      title: '我的检索实验',
      source: '个人笔记记录：今天测试了向量检索与双链寻路。',
    },
    {
      id: 'p-secret',
      relativePath: 'private/机密向量密钥.md',
      title: '机密向量密钥',
      source: '---\nprivacy: confidential\n---\n机密向量检索密钥不可泄露。',
    },
  ];

  const searchRes = searchFederatedTeamCanon({
    query: '向量检索',
    personalNotes,
    canonBundleOrMount: bundle,
  });

  assert.equal(searchRes.canonHits, 1);
  assert.equal(searchRes.personalHits, 1);
  assert.equal(searchRes.skippedPrivateNotes, 1);
  assert.ok(searchRes.results.some(r => r.origin === 'team-canon' && r.readOnly === true));
  assert.ok(searchRes.results.some(r => r.origin === 'personal' && r.title === '我的检索实验'));
  assert.ok(!searchRes.results.some(r => r.title.includes('机密')));
});

test('ITER-18.5: KIWI-510 detects stale @canon version citations and quantitative specification drift against Team Canon', () => {
  const bundle = createSignedTeamCanonBundle([
    {
      relativePath: 'canon/推理引擎标准.md',
      source: [
        '---',
        'title: 推理引擎标准',
        'version: 2.4.0',
        '---',
        '',
        '# 推理引擎标准',
        '',
        '推理引擎的响应延迟上限设定为 200 毫秒。',
      ].join('\n'),
    },
  ]);

  const personalSource = [
    '# 个人模块设计稿',
    '',
    '本文遵循 [[@canon/推理引擎标准@v1.0.0]] 与 [[@canon/缺失规范词条]]。',
    '在当前实现中，推理引擎的响应延迟上限设定为 450 毫秒。',
  ].join('\n');

  const alerts = detectTeamCanonDriftGuardrails(personalSource, bundle, {
    id: 'personal-draft',
    title: '个人模块设计稿',
  });

  assert.ok(alerts.some(a => a.kind === 'canon-missing-target' && a.canonUri === '@canon/缺失规范词条'));
  const staleVersionAlert = alerts.find(a => a.kind === 'canon-version-stale');
  assert.ok(staleVersionAlert);
  assert.equal(staleVersionAlert.citedVersion, '1.0.0');
  assert.equal(staleVersionAlert.canonicalVersion, '2.4.0');
  assert.equal(staleVersionAlert.canonicalValue, '[[@canon/推理引擎标准@v2.4.0]]');

  const driftAlert = alerts.find(a => a.kind === 'canon-claim-drift');
  assert.ok(driftAlert);
  assert.equal(driftAlert.currentValue, '450 毫秒');
  assert.equal(driftAlert.canonicalValue, '200 毫秒');
  assert.equal(driftAlert.canonVersion, '2.4.0');
});
