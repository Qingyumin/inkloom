import { computeSha256HexSync, toRawBytes } from './crypto-sha256.mjs';
import { buildStoredZipBytes, unpackZipEntriesSync, unpackZipEntries, uint8ArrayToBase64, base64ToUint8Array } from './raw-document-ingestor.mjs';

export const RELEASE_MANIFEST_SCHEMA = 'inkloom.release-manifest/v1';
export const RELEASE_DELTA_BUNDLE_SCHEMA = 'inkloom.release-delta/v1';

/**
 * Protected user-data patterns that MUST NEVER be packaged into a release manifest,
 * overwritten during delta upgrade, or touched during rollback.
 */
export const PROTECTED_USER_DATA_PATTERNS = Object.freeze([
  { id: 'gguf-weights', label: '本地免费小模型权重 (*.gguf)', regex: /(?:^|\/)(?:local-llm\/)?models\/.*\.gguf$|\.gguf$/i },
  { id: 'dpapi-secret', label: 'Windows DPAPI 加密凭据', regex: /(?:^|\/)(?:ai-secret\.dpapi|secrets?\.dpapi|credentials\.json)$/i },
  { id: 'user-settings', label: '用户偏好与工作区配置', regex: /(?:^|\/)(?:settings\.json|open-history\.json|recent-vaults\.json|vault-registry\.json)$/i },
  { id: 'starter-or-user-vault', label: '本地 Markdown 知识库与 SQLite 向量仓', regex: /(?:^|\/)(?:StarterVault|\.inkloom-vectors\.sqlite3|vault-recovery)(?:\/|$)/i },
]);

export function normalizeReleaseRelativePath(rawPath = '') {
  const cleaned = String(rawPath || '').replaceAll('\\', '/').trim().replace(/^\/+/, '');
  if (!cleaned) throw new Error('发行包相对路径不能为空');
  if (/^[A-Za-z]:/.test(cleaned)) throw new Error(`禁止使用盘符绝对路径：${rawPath}`);
  const parts = cleaned.split('/');
  if (parts.some(seg => !seg || seg === '.' || seg === '..')) {
    throw new Error(`发行包路径包含非法越界片段：${rawPath}`);
  }
  return parts.join('/');
}

export function checkProtectedUserDataPath(relativePath = '') {
  const normalized = String(relativePath || '').replaceAll('\\', '/').trim().replace(/^\/+/, '');
  for (const rule of PROTECTED_USER_DATA_PATTERNS) {
    if (rule.regex.test(normalized)) {
      return {
        protected: true,
        ruleId: rule.id,
        label: rule.label,
        path: normalized,
      };
    }
  }
  return {
    protected: false,
    ruleId: null,
    label: null,
    path: normalized,
  };
}

export function compareSemanticVersions(left = '0.0.0', right = '0.0.0') {
  const parse = v => String(v || '0.0.0')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .slice(0, 3)
    .map(n => Number.parseInt(n, 10) || 0);
  const [la = 0, lb = 0, lc = 0] = parse(left);
  const [ra = 0, rb = 0, rc = 0] = parse(right);
  return (la - ra) || (lb - rb) || (lc - rc);
}

/**
 * Honestly classifies Windows Authenticode / X.509 certificate status.
 * Never fabricates commercial EV/OV trust for unsigned or self-signed builds.
 */
export function classifyAuthenticodeTrust(rawProbe = {}) {
  const probe = rawProbe && typeof rawProbe === 'object' ? rawProbe : {};
  const rawStatus = String(probe.authenticodeStatus || probe.status || '').trim();
  const hasCert = Boolean(probe.hasCertificate || probe.subject || probe.thumbprint);
  const subject = String(probe.subject || '').trim();
  const issuer = String(probe.issuer || '').trim();
  const thumbprint = String(probe.thumbprint || '').trim().toUpperCase();
  const notAfter = probe.notAfter ? String(probe.notAfter) : null;
  const isSelfIssued = hasCert && subject && issuer && subject === issuer;

  if (!hasCert || /^NotSigned$/i.test(rawStatus) || /^Unsigned$/i.test(rawStatus) || !rawStatus) {
    return {
      tier: 'unsigned-portable',
      badge: '未签名便携版（SHA-256 清单强校验）',
      trustedByOs: false,
      selfSigned: false,
      hasCertificate: false,
      authenticodeStatus: rawStatus || 'NotSigned',
      subject: '',
      issuer: '',
      thumbprint: '',
      notAfter: null,
      honestDisclosure: '当前二进制未附带商业 CA 代码签名证书；升级器通过 release-manifest.json 逐文件 SHA-256 摘要锁定完整性，Windows SmartScreen 首次启动可能提示未知发布者。',
    };
  }

  if (/^Valid$/i.test(rawStatus) && !isSelfIssued && probe.osChainTrusted !== false) {
    return {
      tier: 'commercial-trusted',
      badge: 'Windows 受信代码签名证书',
      trustedByOs: true,
      selfSigned: false,
      hasCertificate: true,
      authenticodeStatus: 'Valid',
      subject,
      issuer,
      thumbprint,
      notAfter,
      honestDisclosure: `已通过 Windows Authenticode 证书链验签（签发者：${issuer}）。`,
    };
  }

  if (isSelfIssued || /UntrustedRoot|UnknownError/i.test(rawStatus)) {
    return {
      tier: 'self-signed',
      badge: /^Valid$/i.test(rawStatus) ? '自签名证书（本机已信任根证书）' : '自签名开发证书（未导入系统受信任根）',
      trustedByOs: /^Valid$/i.test(rawStatus),
      selfSigned: true,
      hasCertificate: true,
      authenticodeStatus: rawStatus,
      subject,
      issuer,
      thumbprint,
      notAfter,
      honestDisclosure: /^Valid$/i.test(rawStatus)
        ? `使用自签名代码证书（指纹 ${thumbprint.slice(0, 12)}…），已在当前计算机受信任根证书存储通过校验；非商业 EV/OV 证书。`
        : `检测到自签名证书（指纹 ${thumbprint.slice(0, 12)}…），尚未导入本机 Cert:\\CurrentUser\\Root，系统默认标为未受信任根。`,
    };
  }

  return {
    tier: 'invalid-signature',
    badge: `签名异常（${rawStatus}）`,
    trustedByOs: false,
    selfSigned: isSelfIssued,
    hasCertificate: true,
    authenticodeStatus: rawStatus,
    subject,
    issuer,
    thumbprint,
    notAfter,
    honestDisclosure: `检测到异常或已篡改的签名状态（${rawStatus}），离线差分升级器已自动阻断应用该二进制。`,
  };
}

export function canonicalizeManifestPayloadForSigning(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('升级清单不能为空');
  }
  const files = Array.isArray(manifest.files)
    ? [...manifest.files]
      .map(f => ({
        path: normalizeReleaseRelativePath(f.path),
        bytes: Math.max(0, Number(f.bytes) || 0),
        sha256: String(f.sha256 || '').trim().toLowerCase(),
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    : [];
  const lines = [
    `schema=${String(manifest.schema || RELEASE_MANIFEST_SCHEMA)}`,
    `version=${String(manifest.version || '')}`,
    `releaseName=${String(manifest.releaseName || '')}`,
    `fileCount=${files.length}`,
    ...files.map(f => `${f.path}|${f.bytes}|${f.sha256}`),
  ];
  return lines.join('\n');
}

/**
 * Builds a deterministic `release-manifest.json` structure from release directory files.
 * Rejects any file matching `PROTECTED_USER_DATA_PATTERNS` (e.g. `*.gguf`, `ai-secret.dpapi`)
 * so user secrets and local GGUF weights can never be accidentally bundled.
 */
export function buildReleaseManifest({
  version,
  releaseName = '',
  generatedAt = new Date().toISOString(),
  files = [],
  authenticode = null,
  detachedSignature = null,
} = {}) {
  const cleanVersion = String(version || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(cleanVersion)) {
    throw new Error(`无效的语义化版本号：${version}`);
  }
  const resolvedReleaseName = String(releaseName || `Inkloom-${cleanVersion}`).trim();
  const normalizedEntries = [];
  const seenPaths = new Set();
  let totalBytes = 0;

  for (const item of files) {
    const relPath = normalizeReleaseRelativePath(item.path);
    if (relPath === 'release-manifest.json') continue;
    const guard = checkProtectedUserDataPath(relPath);
    if (guard.protected) {
      throw new Error(`禁止将受保护的用户数据或本地模型打包进发行清单（${guard.label}）：${relPath}`);
    }
    const lowerKey = relPath.toLowerCase();
    if (seenPaths.has(lowerKey)) {
      throw new Error(`发行清单存在重复路径：${relPath}`);
    }
    seenPaths.add(lowerKey);

    let sha256 = String(item.sha256 || '').trim().toLowerCase();
    let bytes = Number(item.bytes);
    if (item.content !== undefined) {
      const raw = toRawBytes(item.content);
      sha256 = computeSha256HexSync(raw);
      bytes = raw.byteLength;
    }
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`文件缺少合法的 64 位 SHA-256 摘要：${relPath}`);
    }
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new Error(`文件字节数非法：${relPath}`);
    }
    totalBytes += bytes;
    normalizedEntries.push({ path: relPath, bytes, sha256 });
  }

  normalizedEntries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const draft = {
    schema: RELEASE_MANIFEST_SCHEMA,
    version: cleanVersion,
    releaseName: resolvedReleaseName,
    generatedAt,
    fileCount: normalizedEntries.length,
    totalBytes,
    protectedExclusions: PROTECTED_USER_DATA_PATTERNS.map(p => p.id),
    authenticode: classifyAuthenticodeTrust(authenticode || {}),
    files: normalizedEntries,
  };
  const payload = canonicalizeManifestPayloadForSigning(draft);
  const payloadSha256 = computeSha256HexSync(payload);
  return {
    ...draft,
    payloadSha256,
    signature: detachedSignature && typeof detachedSignature === 'object'
      ? {
          algorithm: String(detachedSignature.algorithm || 'RSA-SHA256'),
          publicKeyPem: String(detachedSignature.publicKeyPem || ''),
          signatureBase64: String(detachedSignature.signatureBase64 || ''),
          keyId: String(detachedSignature.keyId || ''),
        }
      : null,
  };
}

/**
 * Optional Node/WebCrypto cryptographic signature helper & verifier for detached RSA-SHA256 / Ed25519 signatures.
 * In environments without Node `node:crypto`, falls back cleanly to reporting signature verification as unverified unless WebCrypto is used.
 */
export function signManifestDetachedNode(manifest, privateKeyPem, {
  algorithm = 'RSA-SHA256',
  publicKeyPem = '',
  keyId = 'inkloom-self-signed-key',
} = {}) {
  const nodeCrypto = typeof globalThis.process?.getBuiltinModule === 'function'
    ? globalThis.process.getBuiltinModule('node:crypto')
    : null;
  if (!nodeCrypto) throw new Error('当前运行时不支持同步私钥签名');
  const payload = canonicalizeManifestPayloadForSigning(manifest);
  const sigBuf = algorithm === 'Ed25519'
    ? nodeCrypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyPem)
    : nodeCrypto.sign('sha256', Buffer.from(payload, 'utf8'), privateKeyPem);
  return {
    ...manifest,
    payloadSha256: computeSha256HexSync(payload),
    signature: {
      algorithm,
      publicKeyPem: String(publicKeyPem || ''),
      signatureBase64: sigBuf.toString('base64'),
      keyId,
    },
  };
}

export function verifyReleaseManifestIntegrity(manifest, actualFiles = null, { trustedPublicKeyPem = '' } = {}) {
  const issues = [];
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== RELEASE_MANIFEST_SCHEMA) {
    return {
      ok: false,
      payloadMatch: false,
      cryptoSignatureVerified: false,
      cryptoSignaturePresent: false,
      authenticode: classifyAuthenticodeTrust({}),
      checkedFileCount: 0,
      issues: ['升级清单缺少合法的 inkloom.release-manifest/v1 结构'],
    };
  }
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) {
    issues.push(`升级清单版本号格式无效：${manifest.version}`);
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    issues.push('升级清单未包含任何发行文件条目');
  }

  let canonical = '';
  try {
    canonical = canonicalizeManifestPayloadForSigning(manifest);
  } catch (err) {
    issues.push(err.message || String(err));
  }
  const computedPayloadSha256 = canonical ? computeSha256HexSync(canonical) : '';
  const payloadMatch = Boolean(computedPayloadSha256 && computedPayloadSha256 === String(manifest.payloadSha256 || '').toLowerCase());
  if (!payloadMatch) {
    issues.push('升级清单 payloadSha256 摘要不匹配，清单内容已被篡改或损坏');
  }

  for (const entry of manifest.files || []) {
    const guard = checkProtectedUserDataPath(entry.path);
    if (guard.protected) {
      issues.push(`升级清单违规包含受保护的用户数据路径（${guard.label}）：${entry.path}`);
    }
    if (!/^[0-9a-f]{64}$/i.test(String(entry.sha256 || ''))) {
      issues.push(`清单条目缺少有效 SHA-256：${entry.path}`);
    }
  }

  const authenticode = classifyAuthenticodeTrust(manifest.authenticode || {});
  if (authenticode.tier === 'invalid-signature') {
    issues.push(authenticode.honestDisclosure);
  }

  let cryptoSignaturePresent = Boolean(manifest.signature?.signatureBase64);
  let cryptoSignatureVerified = false;
  if (cryptoSignaturePresent) {
    const pubPem = String(trustedPublicKeyPem || manifest.signature?.publicKeyPem || '').trim();
    const nodeCrypto = typeof globalThis.process?.getBuiltinModule === 'function'
      ? globalThis.process.getBuiltinModule('node:crypto')
      : null;
    if (!pubPem) {
      issues.push('升级清单携带数字签名但未提供验签公钥');
    } else if (nodeCrypto && canonical) {
      try {
        const sigBytes = Buffer.from(String(manifest.signature.signatureBase64), 'base64');
        const algo = String(manifest.signature.algorithm || 'RSA-SHA256');
        cryptoSignatureVerified = algo === 'Ed25519'
          ? nodeCrypto.verify(null, Buffer.from(canonical, 'utf8'), pubPem, sigBytes)
          : nodeCrypto.verify('sha256', Buffer.from(canonical, 'utf8'), pubPem, sigBytes);
        if (!cryptoSignatureVerified) {
          issues.push(`升级清单 ${algo} 非对称数字签名验签失败（内容或公钥不匹配）`);
        }
      } catch (err) {
        issues.push(`数字签名验签异常：${err.message || String(err)}`);
      }
    }
  } else if (trustedPublicKeyPem) {
    issues.push('已指定强制验签公钥，但目标升级包缺少数字签名字段');
  }

  let checkedFileCount = 0;
  if (actualFiles) {
    const fileMap = new Map();
    const entriesList = actualFiles instanceof Map
      ? [...actualFiles.entries()].map(([pathKey, val]) => ({ path: pathKey, ...(typeof val === 'object' && !(val instanceof Uint8Array) ? val : { content: val }) }))
      : Array.isArray(actualFiles) ? actualFiles : [];
    for (const item of entriesList) {
      const norm = normalizeReleaseRelativePath(item.path);
      if (norm === 'release-manifest.json') continue;
      let sha256 = String(item.sha256 || '').trim().toLowerCase();
      let bytes = Number(item.bytes);
      if (item.content !== undefined) {
        const raw = toRawBytes(item.content);
        sha256 = computeSha256HexSync(raw);
        bytes = raw.byteLength;
      }
      fileMap.set(norm.toLowerCase(), { path: norm, sha256, bytes });
    }

    for (const expected of manifest.files || []) {
      const actual = fileMap.get(expected.path.toLowerCase());
      if (!actual) {
        issues.push(`升级包缺失清单声明的文件：${expected.path}`);
        continue;
      }
      checkedFileCount++;
      if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256.toLowerCase()) {
        issues.push(`升级包文件字节 SHA-256 与清单不一致：${expected.path}`);
      }
    }
    for (const actual of fileMap.values()) {
      const guard = checkProtectedUserDataPath(actual.path);
      if (guard.protected) {
        issues.push(`升级包混入受保护用户数据文件（已拦截）：${actual.path}`);
      }
      const declared = (manifest.files || []).some(f => f.path.toLowerCase() === actual.path.toLowerCase());
      if (!declared) {
        issues.push(`升级包存在未在清单中登记的未知文件：${actual.path}`);
      }
    }
  }

  return {
    ok: issues.length === 0,
    version: String(manifest.version || ''),
    releaseName: String(manifest.releaseName || ''),
    payloadSha256: computedPayloadSha256,
    payloadMatch,
    cryptoSignaturePresent,
    cryptoSignatureVerified,
    authenticode,
    checkedFileCount,
    issues,
  };
}

/**
 * Computes a deterministic file-by-file SHA-256 delta upgrade plan between the
 * currently installed manifest and a candidate target manifest, explicitly auditing
 * local GGUF models and user Vault preservation.
 */
export function computeReleaseDeltaPlan(currentManifest, targetManifest, {
  preservedGgufModels = [],
  preservedVaultCount = 1,
} = {}) {
  const targetVerify = verifyReleaseManifestIntegrity(targetManifest);
  if (!targetVerify.ok) {
    throw new Error(`目标升级包未通过完整性门禁：${targetVerify.issues.join('；')}`);
  }
  const currentFiles = Array.isArray(currentManifest?.files) ? currentManifest.files : [];
  const currentMap = new Map(currentFiles.map(f => [f.path.toLowerCase(), f]));
  const targetMap = new Map(targetManifest.files.map(f => [f.path.toLowerCase(), f]));

  const unchanged = [];
  const updated = [];
  const added = [];
  const obsolete = [];

  let downloadDeltaBytes = 0;
  let totalTargetBytes = 0;

  for (const targetFile of targetManifest.files) {
    totalTargetBytes += targetFile.bytes;
    const prev = currentMap.get(targetFile.path.toLowerCase());
    if (!prev) {
      added.push({
        path: targetFile.path,
        action: 'add',
        beforeBytes: 0,
        afterBytes: targetFile.bytes,
        beforeSha256: null,
        afterSha256: targetFile.sha256,
      });
      downloadDeltaBytes += targetFile.bytes;
    } else if (prev.sha256.toLowerCase() === targetFile.sha256.toLowerCase() && prev.bytes === targetFile.bytes) {
      unchanged.push({
        path: targetFile.path,
        action: 'keep',
        bytes: targetFile.bytes,
        sha256: targetFile.sha256,
      });
    } else {
      updated.push({
        path: targetFile.path,
        action: 'update',
        beforeBytes: prev.bytes,
        afterBytes: targetFile.bytes,
        beforeSha256: prev.sha256,
        afterSha256: targetFile.sha256,
      });
      downloadDeltaBytes += targetFile.bytes;
    }
  }

  for (const prevFile of currentFiles) {
    if (!targetMap.has(prevFile.path.toLowerCase())) {
      const guard = checkProtectedUserDataPath(prevFile.path);
      if (guard.protected) continue;
      obsolete.push({
        path: prevFile.path,
        action: 'remove',
        beforeBytes: prevFile.bytes,
        beforeSha256: prevFile.sha256,
      });
    }
  }

  const savedBytes = Math.max(0, totalTargetBytes - downloadDeltaBytes);
  const savingsRatio = totalTargetBytes > 0 ? Number((savedBytes / totalTargetBytes).toFixed(4)) : 0;
  const fromVersion = String(currentManifest?.version || '0.0.0');
  const toVersion = String(targetManifest.version);
  const versionRelation = compareSemanticVersions(toVersion, fromVersion);

  const ggufList = Array.isArray(preservedGgufModels)
    ? preservedGgufModels.map(m => ({
        fileName: String(m.fileName || m.name || ''),
        bytes: Math.max(0, Number(m.bytes || m.sizeBytes) || 0),
        sha256: m.sha256 ? String(m.sha256).toLowerCase() : null,
      })).filter(m => m.fileName)
    : [];
  const totalPreservedGgufBytes = ggufList.reduce((acc, m) => acc + m.bytes, 0);

  return {
    fromVersion,
    toVersion,
    direction: versionRelation > 0 ? 'upgrade' : versionRelation < 0 ? 'downgrade' : 'reinstall',
    unchangedCount: unchanged.length,
    updatedCount: updated.length,
    addedCount: added.length,
    obsoleteCount: obsolete.length,
    totalTargetBytes,
    deltaWriteBytes: downloadDeltaBytes,
    savedUnchangedBytes: savedBytes,
    bandwidthSavingsRatio: savingsRatio,
    authenticode: targetVerify.authenticode,
    cryptoSignatureVerified: targetVerify.cryptoSignatureVerified,
    preservationGuarantee: {
      zeroTouchGgufModels: true,
      preservedGgufModelCount: ggufList.length,
      preservedGgufBytes: totalPreservedGgufBytes,
      preservedGgufModels: ggufList,
      zeroTouchVaults: true,
      preservedVaultCount: Math.max(1, Number(preservedVaultCount) || 1),
      zeroTouchDpapiSecrets: true,
    },
    operations: [...updated, ...added, ...obsolete],
    unchanged,
  };
}

/**
 * Compiles a compact offline `.inkloom-delta.zip` containing `release-manifest.json`,
 * `delta-plan.json`, and ONLY the `added` + `updated` file payloads.
 */
export function compileOfflineDeltaBundleBytes(currentManifest, targetManifest, targetFileMap, options = {}) {
  const plan = computeReleaseDeltaPlan(currentManifest, targetManifest, options);
  const lookup = new Map();
  if (targetFileMap instanceof Map) {
    for (const [k, v] of targetFileMap.entries()) lookup.set(normalizeReleaseRelativePath(k).toLowerCase(), toRawBytes(v));
  } else if (Array.isArray(targetFileMap)) {
    for (const item of targetFileMap) {
      lookup.set(normalizeReleaseRelativePath(item.path).toLowerCase(), toRawBytes(item.content));
    }
  }

  const zipMap = {
    'release-manifest.json': JSON.stringify(targetManifest, null, 2) + '\n',
    'delta-meta.json': JSON.stringify({
      schema: RELEASE_DELTA_BUNDLE_SCHEMA,
      fromVersion: plan.fromVersion,
      toVersion: plan.toVersion,
      targetPayloadSha256: targetManifest.payloadSha256,
      updatedCount: plan.updatedCount,
      addedCount: plan.addedCount,
      obsoleteCount: plan.obsoleteCount,
    }, null, 2) + '\n',
  };

  for (const op of plan.operations) {
    if (op.action === 'remove') continue;
    const raw = lookup.get(op.path.toLowerCase());
    if (!raw) {
      throw new Error(`构建离线差分包时缺失变更文件字节：${op.path}`);
    }
    const actualSha = computeSha256HexSync(raw);
    if (actualSha !== op.afterSha256.toLowerCase()) {
      throw new Error(`构建离线差分包时变更文件 SHA-256 不一致：${op.path}`);
    }
    zipMap[`payload/${op.path}`] = raw;
  }

  const zipBytes = buildStoredZipBytes(zipMap);
  return {
    zipBytes,
    zipSha256: computeSha256HexSync(zipBytes),
    plan,
  };
}

/**
 * Inspects either a full `Inkloom-<ver>-Windows-x64.zip` release archive or an
 * `.inkloom-delta.zip` bundle in memory, verifying every entry against `release-manifest.json`
 * (or synthesizing and checking entries when inspecting legacy archives) and blocking any
 * archive that tries to touch GGUF models or user Vault data.
 */
function parseUnpackedEntriesList(unpackedMap) {
  if (!unpackedMap || !(unpackedMap instanceof Map) || unpackedMap.size === 0) {
    throw new Error('未能从 ZIP 升级包解析出任何有效文件条目');
  }
  const normalizedEntries = [];
  for (const [name, data] of unpackedMap.entries()) {
    const rawName = String(name || '').replaceAll('\\', '/');
    if (!rawName || rawName.endsWith('/')) continue;
    normalizedEntries.push({ rawName, data: toRawBytes(data) });
  }
  if (!normalizedEntries.length) {
    throw new Error('未能从 ZIP 升级包解析出任何有效文件条目');
  }
  return normalizedEntries;
}

function inspectNormalizedUpgradeEntries(normalizedEntries, rawZipByteLength, zipSha256, currentManifest = null, options = {}) {

  // Detect delta bundle vs full release archive (which may have a single top-level `Inkloom-x.y.z/` prefix)
  const deltaMetaEntry = normalizedEntries.find(e => e.rawName === 'delta-meta.json');
  const rootManifestEntry = normalizedEntries.find(e => e.rawName === 'release-manifest.json');

  if (deltaMetaEntry && rootManifestEntry) {
    const deltaMeta = JSON.parse(new TextDecoder().decode(deltaMetaEntry.data));
    const targetManifest = JSON.parse(new TextDecoder().decode(rootManifestEntry.data));
    const manifestVerify = verifyReleaseManifestIntegrity(targetManifest, null, options);
    const issues = [...manifestVerify.issues];

    const payloadFiles = new Map();
    for (const entry of normalizedEntries) {
      if (entry.rawName === 'delta-meta.json' || entry.rawName === 'release-manifest.json') continue;
      if (!entry.rawName.startsWith('payload/')) {
        issues.push(`差分升级包包含未知顶层条目：${entry.rawName}`);
        continue;
      }
      const rel = normalizeReleaseRelativePath(entry.rawName.slice('payload/'.length));
      const guard = checkProtectedUserDataPath(rel);
      if (guard.protected) {
        issues.push(`差分升级包违规携带受保护用户数据（${guard.label}）：${rel}`);
      }
      payloadFiles.set(rel.toLowerCase(), {
        path: rel,
        bytes: entry.data.byteLength,
        sha256: computeSha256HexSync(entry.data),
        data: entry.data,
      });
    }

    let plan = null;
    if (issues.length === 0) {
      plan = computeReleaseDeltaPlan(currentManifest, targetManifest, options);
      for (const op of plan.operations) {
        if (op.action === 'remove') continue;
        const payload = payloadFiles.get(op.path.toLowerCase());
        if (!payload) {
          issues.push(`差分包缺少目标版本所需的变更文件：${op.path}`);
        } else if (payload.sha256 !== op.afterSha256.toLowerCase() || payload.bytes !== op.afterBytes) {
          issues.push(`差分包变更文件 SHA-256 校验不匹配：${op.path}`);
        }
      }
    }

    return {
      ok: issues.length === 0,
      bundleKind: 'delta',
      zipSha256,
      zipBytes: rawZipByteLength,
      fromVersion: deltaMeta.fromVersion || currentManifest?.version || '0.0.0',
      targetVersion: targetManifest.version,
      targetManifest,
      verification: {
        ...manifestVerify,
        ok: issues.length === 0,
        issues,
      },
      plan,
      payloadFiles,
    };
  }

  // Full release archive (`Inkloom-5.8.0/...` or flat)
  let commonPrefix = '';
  const firstSlash = normalizedEntries[0]?.rawName.indexOf('/') ?? -1;
  if (firstSlash > 0) {
    const candidate = normalizedEntries[0].rawName.slice(0, firstSlash + 1);
    if (/^Inkloom-\d+\.\d+\.\d+\/$/.test(candidate) && normalizedEntries.every(e => e.rawName.startsWith(candidate))) {
      commonPrefix = candidate;
    }
  }

  let manifestObj = null;
  const actualFiles = [];
  for (const entry of normalizedEntries) {
    const rel = normalizeReleaseRelativePath(commonPrefix ? entry.rawName.slice(commonPrefix.length) : entry.rawName);
    if (rel === 'release-manifest.json') {
      manifestObj = JSON.parse(new TextDecoder().decode(entry.data));
      continue;
    }
    actualFiles.push({
      path: rel,
      bytes: entry.data.byteLength,
      sha256: computeSha256HexSync(entry.data),
      content: entry.data,
    });
  }

  if (!manifestObj) {
    throw new Error('升级包缺少 release-manifest.json 签名清单，拒绝执行未经完整性锁定的覆盖升级');
  }

  const verification = verifyReleaseManifestIntegrity(manifestObj, actualFiles, options);
  const plan = verification.ok
    ? computeReleaseDeltaPlan(currentManifest, manifestObj, options)
    : null;

  const payloadFiles = new Map(
    actualFiles.map(f => [f.path.toLowerCase(), { path: f.path, bytes: f.bytes, sha256: f.sha256, data: f.content }]),
  );

  return {
    ok: verification.ok,
    bundleKind: 'full-release',
    zipSha256,
    zipBytes: rawZipByteLength,
    fromVersion: currentManifest?.version || '0.0.0',
    targetVersion: manifestObj.version,
    targetManifest: manifestObj,
    verification,
    plan,
    payloadFiles,
  };
}

export function inspectOfflineUpgradeZipBytes(zipInput, currentManifest = null, options = {}) {
  const rawZip = zipInput instanceof Uint8Array
    ? zipInput
    : typeof zipInput === 'string'
      ? base64ToUint8Array(zipInput)
      : toRawBytes(zipInput);
  if (!rawZip.byteLength) {
    throw new Error('离线升级包字节为空');
  }
  const zipSha256 = computeSha256HexSync(rawZip);
  const normalizedEntries = parseUnpackedEntriesList(unpackZipEntriesSync(rawZip));
  return inspectNormalizedUpgradeEntries(normalizedEntries, rawZip.byteLength, zipSha256, currentManifest, options);
}

export async function inspectOfflineUpgradeZipBytesAsync(zipInput, currentManifest = null, options = {}) {
  const rawZip = zipInput instanceof Uint8Array
    ? zipInput
    : typeof zipInput === 'string'
      ? base64ToUint8Array(zipInput)
      : toRawBytes(zipInput);
  if (!rawZip.byteLength) {
    throw new Error('离线升级包字节为空');
  }
  const zipSha256 = computeSha256HexSync(rawZip);
  const unpacked = await unpackZipEntries(rawZip);
  const normalizedEntries = parseUnpackedEntriesList(unpacked);
  return inspectNormalizedUpgradeEntries(normalizedEntries, rawZip.byteLength, zipSha256, currentManifest, options);
}

export function formatReleaseDiagnosticMarkdown({
  hostStatus = {},
  inspection = null,
} = {}) {
  const auth = classifyAuthenticodeTrust(hostStatus.authenticode || {});
  const ggufModels = Array.isArray(hostStatus.ggufModels) ? hostStatus.ggufModels : [];
  const totalGgufMb = (ggufModels.reduce((s, m) => s + (Number(m.bytes) || 0), 0) / (1024 * 1024)).toFixed(1);
  const lines = [
    `# Inkloom 版本验签与离线差分升级核验单（RELEASE-001）`,
    ``,
    `- **当前运行版本**：\`v${hostStatus.currentVersion || '6.0.0'}\`（宿主模式：${hostStatus.desktop ? 'Windows WebView2 原生桌面端' : '浏览器沙箱工作台'}）`,
    `- **本机代码签名（Authenticode）状态**：**${auth.badge}**`,
    `  - 诚实披露：${auth.honestDisclosure}`,
    `- **受保护本地免费小模型仓（零触碰隔离）**：已登记 **${ggufModels.length}** 个 \`.gguf\` 模型权重（合计 **${totalGgufMb} MB**）`,
    `- **受保护用户资产边界**：\`models/*.gguf\`、\`ai-secret.dpapi\`、\`settings.json\`、\`StarterVault\` 与全部外部知识库均硬隔离于发行包之外`,
  ];

  if (inspection) {
    lines.push(
      ``,
      `## 候选升级包差分与验签对账（v${inspection.fromVersion} → v${inspection.targetVersion}）`,
      `- **升级包形态**：${inspection.bundleKind === 'delta' ? '紧凑离线差分包 (.inkloom-delta.zip)' : '完整发行包 (.zip)'} · ZIP SHA-256 \`${inspection.zipSha256.slice(0, 16)}…\``,
      `- **验签判定**：${inspection.ok ? '✅ 清单与逐文件 SHA-256 全部通过' : '❌ 阻断：' + inspection.verification.issues.join('；')}`,
    );
    if (inspection.plan) {
      const p = inspection.plan;
      const pct = Math.round(p.bandwidthSavingsRatio * 100);
      lines.push(
        `- **逐文件差分明细**：未变更直接复用 **${p.unchangedCount}** 项 · 增量更新 **${p.updatedCount}** 项 · 新增 **${p.addedCount}** 项 · 清理旧版冗余 **${p.obsoleteCount}** 项`,
        `- **差分免写节省率**：节省 **${pct}%** 磁盘重写量（仅写入 ${p.deltaWriteBytes} B / 目标总计 ${p.totalTargetBytes} B）`,
      );
    }
  }
  return lines.join('\n') + '\n';
}

export { uint8ArrayToBase64, base64ToUint8Array };
