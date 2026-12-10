import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildReleaseManifest,
  signManifestDetachedNode,
  verifyReleaseManifestIntegrity,
  classifyAuthenticodeTrust,
  computeReleaseDeltaPlan,
  compileOfflineDeltaBundleBytes,
  inspectOfflineUpgradeZipBytes,
  checkProtectedUserDataPath,
  formatReleaseDiagnosticMarkdown,
} from './release-delta-upgrader.mjs';
import { buildStoredZipBytes } from './raw-document-ingestor.mjs';

test('ITER-10 / RELEASE-001: buildReleaseManifest enforces deterministic SHA-256 sorting and blocks protected GGUF / Vault / DPAPI paths', () => {
  const manifest = buildReleaseManifest({
    version: '5.8.0',
    generatedAt: '2026-12-08T12:00:00.000Z',
    files: [
      { path: 'README.md', content: '# Inkloom 5.8.0\n' },
      { path: 'Inkloom.exe', content: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x05, 0x08]) },
      { path: 'licenses/MIT.txt', content: 'MIT License\n' },
    ],
  });

  assert.equal(manifest.version, '5.8.0');
  assert.equal(manifest.fileCount, 3);
  assert.deepEqual(manifest.files.map(f => f.path), ['Inkloom.exe', 'README.md', 'licenses/MIT.txt']);
  assert.match(manifest.payloadSha256, /^[0-9a-f]{64}$/);
  assert.equal(manifest.authenticode.tier, 'unsigned-portable');

  // Protected user data paths must be strictly blocked from release packaging
  assert.equal(checkProtectedUserDataPath('local-llm/models/qwen2.5-0.5b-instruct-q4_k_m.gguf').protected, true);
  assert.equal(checkProtectedUserDataPath('models/smollm2-135m-instruct-q4_0.gguf').protected, true);
  assert.equal(checkProtectedUserDataPath('ai-secret.dpapi').protected, true);
  assert.equal(checkProtectedUserDataPath('settings.json').protected, true);
  assert.equal(checkProtectedUserDataPath('StarterVault/00-墨图导览.md').protected, true);
  assert.equal(checkProtectedUserDataPath('.inkloom-vectors.sqlite3').protected, true);
  assert.equal(checkProtectedUserDataPath('Inkloom.resources').protected, false);

  assert.throws(
    () => buildReleaseManifest({
      version: '5.8.0',
      files: [{ path: 'models/qwen2.5-0.5b.gguf', content: 'GGUF-WEIGHTS' }],
    }),
    /禁止将受保护的用户数据或本地模型打包进发行清单/,
  );

  assert.throws(
    () => buildReleaseManifest({
      version: '5.8.0',
      files: [{ path: '../escape.dll', content: 'bad' }],
    }),
    /非法越界片段/,
  );
});

test('ITER-10 / RELEASE-001: RSA-SHA256 & Ed25519 detached cryptographic signature verification detects tampering', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const unsigned = buildReleaseManifest({
    version: '5.8.0',
    files: [
      { path: 'Inkloom.exe', content: 'BINARY-580' },
      { path: 'Inkloom.resources', content: 'RESOURCES-580' },
    ],
  });
  const signed = signManifestDetachedNode(unsigned, privateKey, {
    algorithm: 'Ed25519',
    publicKeyPem: publicKey,
    keyId: 'inkloom-release-ed25519',
  });

  const okVerify = verifyReleaseManifestIntegrity(signed, [
    { path: 'Inkloom.exe', content: 'BINARY-580' },
    { path: 'Inkloom.resources', content: 'RESOURCES-580' },
  ], { trustedPublicKeyPem: publicKey });
  assert.equal(okVerify.ok, true);
  assert.equal(okVerify.cryptoSignaturePresent, true);
  assert.equal(okVerify.cryptoSignatureVerified, true);
  assert.equal(okVerify.checkedFileCount, 2);

  // Tamper with binary bytes -> detected immediately
  const badBytesVerify = verifyReleaseManifestIntegrity(signed, [
    { path: 'Inkloom.exe', content: 'TAMPERED-BINARY' },
    { path: 'Inkloom.resources', content: 'RESOURCES-580' },
  ], { trustedPublicKeyPem: publicKey });
  assert.equal(badBytesVerify.ok, false);
  assert.ok(badBytesVerify.issues.some(msg => msg.includes('SHA-256 与清单不一致')));

  // Tamper with manifest file entry & recompute payloadSha256 without private key -> signature fails
  const forged = buildReleaseManifest({
    version: '5.8.0',
    files: [
      { path: 'Inkloom.exe', content: 'EVIL-EXE' },
      { path: 'Inkloom.resources', content: 'RESOURCES-580' },
    ],
  });
  forged.signature = signed.signature;
  const forgedVerify = verifyReleaseManifestIntegrity(forged, null, { trustedPublicKeyPem: publicKey });
  assert.equal(forgedVerify.ok, false);
  assert.equal(forgedVerify.cryptoSignatureVerified, false);
  assert.ok(forgedVerify.issues.some(msg => msg.includes('非对称数字签名验签失败')));
});

test('ITER-10 / RELEASE-001: classifyAuthenticodeTrust honestly distinguishes unsigned portable, self-signed, commercial CA, and invalid signatures', () => {
  const unsigned = classifyAuthenticodeTrust({ authenticodeStatus: 'NotSigned', hasCertificate: false });
  assert.equal(unsigned.tier, 'unsigned-portable');
  assert.equal(unsigned.trustedByOs, false);

  const selfUntrusted = classifyAuthenticodeTrust({
    authenticodeStatus: 'UnknownError',
    hasCertificate: true,
    subject: 'CN=Inkloom Local Dev',
    issuer: 'CN=Inkloom Local Dev',
    thumbprint: 'AABBCCDDEEFF001122334455',
  });
  assert.equal(selfUntrusted.tier, 'self-signed');
  assert.equal(selfUntrusted.selfSigned, true);
  assert.equal(selfUntrusted.trustedByOs, false);

  const selfTrustedRoot = classifyAuthenticodeTrust({
    authenticodeStatus: 'Valid',
    hasCertificate: true,
    subject: 'CN=Inkloom Self-Signed Cert',
    issuer: 'CN=Inkloom Self-Signed Cert',
    thumbprint: '11223344556677889900AABB',
  });
  assert.equal(selfTrustedRoot.tier, 'self-signed');
  assert.equal(selfTrustedRoot.trustedByOs, true);
  assert.match(selfTrustedRoot.honestDisclosure, /非商业 EV\/OV 证书/);

  const commercial = classifyAuthenticodeTrust({
    authenticodeStatus: 'Valid',
    hasCertificate: true,
    subject: 'CN=Inkloom Open Source Project',
    issuer: 'CN=DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1',
    thumbprint: 'FFEEDDCCBBAA998877665544',
  });
  assert.equal(commercial.tier, 'commercial-trusted');
  assert.equal(commercial.trustedByOs, true);

  const hashMismatch = classifyAuthenticodeTrust({
    authenticodeStatus: 'HashMismatch',
    hasCertificate: true,
    subject: 'CN=Inkloom Open Source Project',
    issuer: 'CN=DigiCert CA',
  });
  assert.equal(hashMismatch.tier, 'invalid-signature');
  assert.equal(hashMismatch.trustedByOs, false);
});

test('ITER-10 / RELEASE-001: computeReleaseDeltaPlan + compileOfflineDeltaBundleBytes + inspectOfflineUpgradeZipBytes round-trip with GGUF preservation proof', () => {
  const v570Files = [
    { path: 'Inkloom.exe', content: 'EXE-v5.7.0' },
    { path: 'Inkloom.resources', content: 'RES-v5.7.0' },
    { path: 'WebView2Loader.dll', content: 'UNCHANGED-WEBVIEW2-DLL-LARGE-PAYLOAD-'.repeat(80) },
    { path: 'legacy-note.txt', content: 'OBSOLETE-IN-5.8.0' },
  ];
  const v580Files = [
    { path: 'Inkloom.exe', content: 'EXE-v5.8.0-NEW' },
    { path: 'Inkloom.resources', content: 'RES-v5.8.0-NEW' },
    { path: 'WebView2Loader.dll', content: 'UNCHANGED-WEBVIEW2-DLL-LARGE-PAYLOAD-'.repeat(80) },
    { path: 'docs/UPGRADE-GUIDE.md', content: '# Offline Delta Upgrade\n' },
  ];

  const m570 = buildReleaseManifest({ version: '5.7.0', files: v570Files });
  const m580 = buildReleaseManifest({ version: '5.8.0', files: v580Files });

  const ggufModels = [
    { fileName: 'smollm2-135m-instruct-q4_0.gguf', bytes: 91726912 },
    { fileName: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', bytes: 491400032 },
  ];

  const compiled = compileOfflineDeltaBundleBytes(m570, m580, v580Files, {
    preservedGgufModels: ggufModels,
    preservedVaultCount: 2,
  });

  assert.equal(compiled.plan.direction, 'upgrade');
  assert.equal(compiled.plan.unchangedCount, 1);
  assert.equal(compiled.plan.updatedCount, 2);
  assert.equal(compiled.plan.addedCount, 1);
  assert.equal(compiled.plan.obsoleteCount, 1);
  assert.ok(compiled.plan.bandwidthSavingsRatio > 0.85, 'Expected >85% rewrite savings by skipping unchanged WebView2Loader.dll');
  assert.equal(compiled.plan.preservationGuarantee.zeroTouchGgufModels, true);
  assert.equal(compiled.plan.preservationGuarantee.preservedGgufModelCount, 2);

  // Inspect compiled .inkloom-delta.zip
  const inspectedDelta = inspectOfflineUpgradeZipBytes(compiled.zipBytes, m570, {
    preservedGgufModels: ggufModels,
  });
  assert.equal(inspectedDelta.ok, true);
  assert.equal(inspectedDelta.bundleKind, 'delta');
  assert.equal(inspectedDelta.targetVersion, '5.8.0');
  assert.equal(inspectedDelta.payloadFiles.size, 3);
  assert.equal(inspectedDelta.payloadFiles.has('webview2loader.dll'), false);

  // Also inspect a full Inkloom-5.8.0-Windows-x64.zip archive with top-level folder prefix
  const fullZipMap = Object.fromEntries([
    ...v580Files.map(f => [`Inkloom-5.8.0/${f.path}`, f.content]),
    ['Inkloom-5.8.0/release-manifest.json', JSON.stringify(m580, null, 2)],
  ]);
  const fullZipBytes = buildStoredZipBytes(fullZipMap);
  const inspectedFull = inspectOfflineUpgradeZipBytes(fullZipBytes, m570, {
    preservedGgufModels: ggufModels,
  });
  assert.equal(inspectedFull.ok, true);
  assert.equal(inspectedFull.bundleKind, 'full-release');
  assert.equal(inspectedFull.plan.unchangedCount, 1);

  const md = formatReleaseDiagnosticMarkdown({
    hostStatus: {
      currentVersion: '5.7.0',
      desktop: true,
      authenticode: { authenticodeStatus: 'NotSigned' },
      ggufModels,
    },
    inspection: inspectedDelta,
  });
  assert.match(md, /RELEASE-001/);
  assert.match(md, /已登记 \*\*2\*\* 个 `\.gguf` 模型权重/);
  assert.match(md, /v5\.7\.0 → v5\.8\.0/);
});
