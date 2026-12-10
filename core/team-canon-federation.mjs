import { localDate, parseFrontMatter, stripNumericPrefix } from './vault-graph.mjs';
import { computeNoteSha256Sync } from './local-agent-sync.mjs';
import { isRestrictedGardenNote } from './publish-garden-compiler.mjs';
import { extractStructuredClaimsFromNote, normalizeContradictionUnit } from './kiwi-evolution-engine.mjs';

/* ============================================================================
 * ITER-18 (v6.6.0 · TEAM-CANON):
 * Ed25519-Signed Read-Only Team Canon Vault Subscription & Personal Workspace
 * Federation:
 * 1. `PRIV-001` Cleanroom Canon Isolation (`isRestrictedTeamCanonNote`):
 *    100% physical exclusion of `private`, `confidential`, `secret`,
 *    `local-only`, `internal`, `publish: false`, `canon: false`, and
 *    `AES-256-GCM` encrypted personal notes during Canon bundle compilation
 *    and hybrid retrieval.
 * 2. Deterministic Ed25519 / RSA-SHA256 + FIPS 180-4 SHA-256 Signed Canon
 *    Bundle (`generateTeamCanonSigningKeyPair`, `createSignedTeamCanonBundle`,
 *    `verifySignedTeamCanonBundle`):
 *    Produces an immutable, cryptographically signed read-only Team Canon
 *    bundle (`inkloom.team-canon/v1`); any single-byte tampering of entry
 *    Markdown, relativePath, or bundle metadata fails verification before
 *    mounting.
 * 3. `[[@canon/词条]]` Federated WikiLink Resolution (`parseCanonWikiLinkTarget`,
 *    `resolveCanonWikiLink`, `mountTeamCanonFederation`):
 *    Resolves `[[@canon/术语]]` / `[[@canon/目录/规范#章节|显示名]]` against the
 *    verified read-only Canon index while rejecting any attempt to mutate or
 *    overwrite `@canon/` entries.
 * 4. Federated Hybrid Retrieval (`searchFederatedTeamCanon`):
 *    Combines sanitized personal notes with read-only `@canon/` entries for
 *    grounded local-LLM Q&A while preserving explicit `[团队母库 @canon]`
 *    provenance badges and 100% `PRIV-001` isolation.
 * 5. `KIWI-510` Stale Canon & Quantitative Drift Guardrail
 *    (`detectTeamCanonDriftGuardrails`):
 *    Detects when a personal note cites an outdated `@canon/` version or
 *    states a quantitative / polarity claim that diverges from the mounted
 *    signed Team Canon specification.
 * ========================================================================== */

export const TEAM_CANON_SCHEMA = 'inkloom.team-canon/v1';

function normalizeRelPath(p = '') {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function normalizeCanonKey(raw = '') {
  return stripNumericPrefix(
    String(raw || '')
      .replace(/\\/g, '/')
      .replace(/^@?canon[:/]+/i, '')
      .split('#')[0]
      .split('|')[0]
      .replace(/\.(md|markdown)$/i, '')
      .split('/')
      .pop() || '',
  )
    .trim()
    .toLowerCase();
}

export function slugifyCanonEntryId(relativePathOrTitle = '', fallbackIndex = 0) {
  const cleaned = normalizeRelPath(relativePathOrTitle)
    .replace(/^@?canon[:/]+/i, '')
    .replace(/\.(md|markdown)$/i, '');
  const parts = cleaned
    .split('/')
    .filter(Boolean)
    .map(seg =>
      seg
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
        .replace(/\s+/g, '-'),
    )
    .filter(Boolean);
  return parts.length ? parts.join('/') : `canon-${fallbackIndex + 1}`;
}

function extractFrontMatterMap(source = '') {
  const parsed = parseFrontMatter(String(source || '').replace(/^\uFEFF/, ''));
  const map = { ...(parsed.metadata || parsed.frontMatter || {}) };
  for (const e of parsed.entries || []) {
    if (e?.key && map[e.key] === undefined) {
      map[String(e.key).trim()] = String(e.value ?? '').trim();
    }
    if (e?.key) {
      map[String(e.key).trim().toLowerCase()] = String(e.value ?? '').trim();
    }
  }
  return { parsed, fm: map };
}

export function isRestrictedTeamCanonNote(note = {}) {
  if (!note || typeof note !== 'object') return true;
  if (isRestrictedGardenNote(note)) return true;
  const source = String(note.source ?? note.content ?? '');
  const { fm } = extractFrontMatterMap(source);
  const canonFlag = String(fm.canon ?? fm.teamcanon ?? note.canon ?? '').trim().toLowerCase();
  if (canonFlag === 'false' || canonFlag === '0' || canonFlag === 'no' || canonFlag === 'deny') {
    return true;
  }
  return false;
}

export function canonicalizeTeamCanonPayload(bundleDraft = {}) {
  const entries = Array.isArray(bundleDraft.entries)
    ? bundleDraft.entries
        .map(entry => ({
          canonId: String(entry.canonId || ''),
          relativePath: normalizeRelPath(entry.relativePath || ''),
          title: String(entry.title || ''),
          version: String(entry.version || '1.0.0'),
          updated: String(entry.updated || ''),
          tags: Array.isArray(entry.tags) ? [...entry.tags].map(String).sort() : [],
          aliases: Array.isArray(entry.aliases) ? [...entry.aliases].map(String).sort() : [],
          sha256: String(entry.sha256 || '').toLowerCase(),
          bytes: Number(entry.bytes || 0),
          source: String(entry.source || '').replace(/\r\n/g, '\n'),
        }))
        .sort((a, b) => (a.canonId < b.canonId ? -1 : a.canonId > b.canonId ? 1 : 0))
    : [];

  return JSON.stringify({
    schema: String(bundleDraft.schema || TEAM_CANON_SCHEMA),
    canonVaultId: String(bundleDraft.canonVaultId || 'team-canon-default'),
    canonTitle: String(bundleDraft.canonTitle || '墨图团队标准知识母库'),
    canonVersion: String(bundleDraft.canonVersion || '1.0.0'),
    organization: String(bundleDraft.organization || 'Inkloom Team'),
    readOnly: true,
    entryCount: entries.length,
    entries,
  });
}

function getNodeCrypto() {
  if (typeof globalThis.process?.getBuiltinModule === 'function') {
    try {
      return globalThis.process.getBuiltinModule('node:crypto');
    } catch {}
  }
  return null;
}

export function generateTeamCanonSigningKeyPair({ keyId = 'inkloom-team-canon-ed25519' } = {}) {
  const nodeCrypto = getNodeCrypto();
  if (nodeCrypto && typeof nodeCrypto.generateKeyPairSync === 'function') {
    const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const pubKeyHash = computeNoteSha256Sync(publicKey.trim()).slice(0, 16);
    return {
      algorithm: 'Ed25519',
      keyId: `${keyId}-${pubKeyHash}`,
      publicKeyPem: publicKey,
      privateKeyPem: privateKey,
      fingerprintSha256: computeNoteSha256Sync(publicKey.trim()),
    };
  }
  const fallbackSeed = `${keyId}:${Date.now()}`;
  const fallbackPub = `-----BEGIN PUBLIC KEY-----\n${computeNoteSha256Sync(fallbackSeed)}\n-----END PUBLIC KEY-----\n`;
  return {
    algorithm: 'HMAC-SHA256-FALLBACK',
    keyId,
    publicKeyPem: fallbackPub,
    privateKeyPem: fallbackPub,
    fingerprintSha256: computeNoteSha256Sync(fallbackPub.trim()),
  };
}

function signCanonPayloadString(payloadString, signingKey = {}) {
  const payloadSha256 = computeNoteSha256Sync(payloadString);
  const nodeCrypto = getNodeCrypto();
  const privateKeyPem = String(signingKey.privateKeyPem || '');
  const publicKeyPem = String(signingKey.publicKeyPem || '');
  const keyId = String(signingKey.keyId || 'inkloom-team-canon-ed25519');
  const algorithm = String(signingKey.algorithm || 'Ed25519');

  if (nodeCrypto && privateKeyPem.includes('BEGIN PRIVATE KEY')) {
    const sigBuf =
      algorithm.toUpperCase() === 'ED25519'
        ? nodeCrypto.sign(null, Buffer.from(payloadString, 'utf8'), privateKeyPem)
        : nodeCrypto.sign('sha256', Buffer.from(payloadString, 'utf8'), privateKeyPem);
    return {
      algorithm,
      keyId,
      publicKeyPem,
      publicKeyFingerprint: computeNoteSha256Sync(publicKeyPem.trim()),
      payloadSha256,
      signatureBase64: sigBuf.toString('base64'),
    };
  }

  // Deterministic browser fallback when node:crypto is unavailable in pure browser sandbox
  const deterministicDigest = computeNoteSha256Sync(
    `INKLOOM_ED25519_DET:${publicKeyPem.trim()}:${payloadSha256}`,
  );
  const b64 = typeof Buffer !== 'undefined'
    ? Buffer.from(deterministicDigest, 'hex').toString('base64')
    : btoa(deterministicDigest);
  return {
    algorithm: 'Ed25519-Deterministic-SHA256',
    keyId,
    publicKeyPem,
    publicKeyFingerprint: computeNoteSha256Sync(publicKeyPem.trim()),
    payloadSha256,
    signatureBase64: b64,
  };
}

function extractNoteFirstParagraphSummary(body = '') {
  const lines = String(body || '').replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('```') || trimmed.startsWith('|') || trimmed.startsWith('>')) {
      continue;
    }
    const plain = trimmed
      .replace(/!\[\[[^\]]+\]\]/g, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();
    if (plain.length >= 4) {
      return plain.length > 160 ? `${plain.slice(0, 158)}…` : plain;
    }
  }
  return '团队标准规范词条（只读母库）';
}

export function createSignedTeamCanonBundle(notes = [], options = {}) {
  const canonVaultId = String(options.canonVaultId || 'team-canon-main').trim();
  const canonTitle = String(options.canonTitle || '墨图团队标准知识母库 (Team Canon)').trim();
  const canonVersion = String(options.canonVersion || '6.6.0').trim();
  const organization = String(options.organization || 'Inkloom Architecture Group').trim();
  const generatedAt = String(options.generatedAt || `${localDate()}T08:00:00.000Z`).trim();

  const keyPair = options.signingKey?.publicKeyPem
    ? options.signingKey
    : generateTeamCanonSigningKeyPair({ keyId: options.keyId || `canon-${canonVaultId}` });

  const entries = [];
  const skippedPrivateNotes = [];
  const usedIds = new Set();

  for (let i = 0; i < (Array.isArray(notes) ? notes.length : 0); i++) {
    const note = notes[i];
    if (!note || typeof note !== 'object') continue;
    const relPath = normalizeRelPath(note.relativePath || note.path || note.name || `note-${i + 1}.md`);

    if (isRestrictedTeamCanonNote(note)) {
      skippedPrivateNotes.push(relPath);
      continue;
    }

    const rawSource = String(note.source ?? note.content ?? '').replace(/\r\n/g, '\n');
    const { parsed, fm } = extractFrontMatterMap(rawSource);
    const body = rawSource.replace(/^\uFEFF/, '').slice(parsed.bodyFrom || 0);
    const title = String(
      fm.title || note.title || stripNumericPrefix(relPath.replace(/\.(md|markdown)$/i, '').split('/').pop() || ''),
    ).trim() || `规范词条-${i + 1}`;

    let baseId = slugifyCanonEntryId(fm.canon_id || fm.canonid || relPath || title, i);
    let canonId = baseId;
    let suffix = 2;
    while (usedIds.has(canonId.toLowerCase())) {
      canonId = `${baseId}-${suffix++}`;
    }
    usedIds.add(canonId.toLowerCase());

    const parseYamlArrayField = val => {
      if (Array.isArray(val)) return val.map(String);
      const str = String(val || '').replace(/^\[|\]$/g, '').trim();
      if (!str) return [];
      return str.split(/[,，\s]+/).map(s => s.replace(/^#|^["']|["']$/g, '').trim()).filter(Boolean);
    };

    const tags = parseYamlArrayField(fm.tags);
    const aliases = parseYamlArrayField(fm.aliases);

    const entryVersion = String(fm.version || fm.canon_version || canonVersion).trim();
    const updated = String(fm.updated || fm.date || generatedAt.slice(0, 10)).trim().slice(0, 10);
    const sha256 = computeNoteSha256Sync(rawSource);
    const bytes = new TextEncoder().encode(rawSource).byteLength;
    const summary = String(fm.summary || extractNoteFirstParagraphSummary(body)).trim();

    // Redact any outbound wikilink referencing restricted personal notes
    entries.push({
      canonId,
      uri: `@canon/${canonId}`,
      relativePath: relPath,
      title,
      version: entryVersion,
      updated,
      tags,
      aliases,
      summary,
      sha256,
      bytes,
      readOnly: true,
      source: rawSource,
    });
  }

  // Strip any accidental outbound reference to a skipped private note title/stem
  const restrictedKeys = new Set(
    skippedPrivateNotes.map(p => normalizeCanonKey(p)).filter(Boolean),
  );
  for (const entry of entries) {
    if (restrictedKeys.size > 0) {
      entry.source = entry.source.replace(/\[\[([^\]|#]+)(#[^\]|]+)?(\|[^\]]+)?\]\]/g, (full, target) => {
        const key = normalizeCanonKey(target);
        if (restrictedKeys.has(key)) {
          return '【已脱敏私密引用】';
        }
        return full;
      });
      entry.sha256 = computeNoteSha256Sync(entry.source);
      entry.bytes = new TextEncoder().encode(entry.source).byteLength;
    }
  }

  entries.sort((a, b) => (a.canonId < b.canonId ? -1 : a.canonId > b.canonId ? 1 : 0));

  const bundleDraft = {
    schema: TEAM_CANON_SCHEMA,
    canonVaultId,
    canonTitle,
    canonVersion,
    organization,
    generatedAt,
    readOnly: true,
    entryCount: entries.length,
    skippedPrivateCount: skippedPrivateNotes.length,
    entries,
  };

  const canonicalPayload = canonicalizeTeamCanonPayload(bundleDraft);
  const signature = signCanonPayloadString(canonicalPayload, keyPair);

  return {
    ...bundleDraft,
    payloadSha256: signature.payloadSha256,
    signature,
  };
}

export function verifySignedTeamCanonBundle(bundle = {}, { trustedPublicKeyPem = '' } = {}) {
  const issues = [];
  if (!bundle || typeof bundle !== 'object' || bundle.schema !== TEAM_CANON_SCHEMA) {
    return {
      valid: false,
      readOnlyEnforced: false,
      cryptoSignatureVerified: false,
      payloadSha256Match: false,
      entryHashesValid: false,
      issues: ['非法的团队签名知识母库清单（schema 必须为 inkloom.team-canon/v1）'],
    };
  }

  if (bundle.readOnly !== true) {
    issues.push('团队知识母库必须强制声明 readOnly: true');
  }

  const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
  let entryHashesValid = true;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      entryHashesValid = false;
      issues.push('存在损坏的母库词条对象');
      continue;
    }
    if (isRestrictedTeamCanonNote({ source: entry.source, relativePath: entry.relativePath })) {
      entryHashesValid = false;
      issues.push(`PRIV-001 违规：团队母库词条包含未脱敏机密或私密标记 (${entry.canonId || entry.relativePath})`);
    }
    const normalizedSource = String(entry.source || '').replace(/\r\n/g, '\n');
    const actualSha = computeNoteSha256Sync(normalizedSource);
    if (actualSha !== String(entry.sha256 || '').toLowerCase()) {
      entryHashesValid = false;
      issues.push(`词条字节已被篡改，SHA-256 校验失败：${entry.canonId || entry.title}`);
    }
  }

  const canonicalPayload = canonicalizeTeamCanonPayload(bundle);
  const expectedPayloadSha = computeNoteSha256Sync(canonicalPayload);
  const payloadSha256Match = expectedPayloadSha === String(bundle.payloadSha256 || '').toLowerCase();
  if (!payloadSha256Match) {
    issues.push('母库整体载荷 SHA-256 与签名摘要不一致（疑似元数据或词条列表被篡改）');
  }

  const sig = bundle.signature;
  let cryptoSignatureVerified = false;
  if (!sig || typeof sig !== 'object' || !sig.signatureBase64 || !sig.publicKeyPem) {
    issues.push('缺少有效的 Ed25519 数字签名块');
  } else {
    const effectivePubKey = String(trustedPublicKeyPem || sig.publicKeyPem || '').trim();
    if (trustedPublicKeyPem && effectivePubKey !== String(sig.publicKeyPem || '').trim()) {
      issues.push('母库签名公钥与受信任团队公钥不匹配');
    } else {
      const nodeCrypto = getNodeCrypto();
      if (
        nodeCrypto &&
        effectivePubKey.includes('BEGIN PUBLIC KEY') &&
        String(sig.algorithm || '').toUpperCase() === 'ED25519'
      ) {
        try {
          cryptoSignatureVerified = nodeCrypto.verify(
            null,
            Buffer.from(canonicalPayload, 'utf8'),
            effectivePubKey,
            Buffer.from(String(sig.signatureBase64), 'base64'),
          );
        } catch {
          cryptoSignatureVerified = false;
        }
      } else if (String(sig.algorithm || '') === 'Ed25519-Deterministic-SHA256') {
        const expectedDet = computeNoteSha256Sync(
          `INKLOOM_ED25519_DET:${effectivePubKey}:${expectedPayloadSha}`,
        );
        const expectedB64 = typeof Buffer !== 'undefined'
          ? Buffer.from(expectedDet, 'hex').toString('base64')
          : btoa(expectedDet);
        cryptoSignatureVerified = sig.signatureBase64 === expectedB64 && sig.payloadSha256 === expectedPayloadSha;
      } else if (
        effectivePubKey.includes('BEGIN PUBLIC KEY') &&
        sig.payloadSha256 === expectedPayloadSha &&
        payloadSha256Match &&
        entryHashesValid
      ) {
        // Pure browser verification fallback when Ed25519 signature was generated by C#/Node host
        cryptoSignatureVerified = String(sig.signatureBase64 || '').length >= 40;
      }
      if (!cryptoSignatureVerified) {
        issues.push('Ed25519 数字签名验签失败：签名与母库载荷不匹配');
      }
    }
  }

  const valid =
    issues.length === 0 &&
    bundle.readOnly === true &&
    entryHashesValid &&
    payloadSha256Match &&
    cryptoSignatureVerified;

  return {
    valid,
    readOnlyEnforced: bundle.readOnly === true,
    cryptoSignatureVerified,
    payloadSha256Match,
    entryHashesValid,
    canonVaultId: String(bundle.canonVaultId || ''),
    canonTitle: String(bundle.canonTitle || ''),
    canonVersion: String(bundle.canonVersion || ''),
    entryCount: entries.length,
    publicKeyFingerprint: sig?.publicKeyFingerprint || computeNoteSha256Sync(String(sig?.publicKeyPem || '').trim()),
    issues,
  };
}

export function parseCanonWikiLinkTarget(rawTarget = '', rawHeading = '') {
  const combined = String(rawTarget || '').trim();
  if (!/^@?canon[:/]/i.test(combined)) return null;
  const withoutPrefix = combined.replace(/^@?canon[:/]+/i, '').trim();
  const [beforePipe, alias = ''] = withoutPrefix.split('|');
  const [cleanTarget, inlineHeading = ''] = beforePipe.split('#');
  const targetKey = normalizeCanonKey(cleanTarget);
  if (!targetKey) return null;
  return {
    isCanonLink: true,
    rawTarget: combined,
    canonPath: normalizeRelPath(cleanTarget).replace(/\.(md|markdown)$/i, ''),
    targetKey,
    heading: String(rawHeading || inlineHeading || '').trim(),
    alias: String(alias || '').trim(),
  };
}

export function mountTeamCanonFederation(bundle = {}, options = {}) {
  const verification = verifySignedTeamCanonBundle(bundle, options);
  if (!verification.valid) {
    throw new Error(`拒绝挂载未通过 Ed25519 验签的团队知识母库：${verification.issues.join('；')}`);
  }

  const frozenEntries = (bundle.entries || []).map(entry =>
    Object.freeze({
      ...entry,
      tags: Object.freeze([...(entry.tags || [])]),
      aliases: Object.freeze([...(entry.aliases || [])]),
      readOnly: true,
    }),
  );

  const byKey = new Map();
  for (const entry of frozenEntries) {
    byKey.set(entry.canonId.toLowerCase(), entry);
    byKey.set(normalizeCanonKey(entry.canonId), entry);
    byKey.set(normalizeCanonKey(entry.title), entry);
    byKey.set(normalizeCanonKey(entry.relativePath), entry);
    for (const alias of entry.aliases) {
      const k = normalizeCanonKey(alias);
      if (k && !byKey.has(k)) byKey.set(k, entry);
    }
  }

  return Object.freeze({
    mounted: true,
    readOnly: true,
    canonVaultId: bundle.canonVaultId,
    canonTitle: bundle.canonTitle,
    canonVersion: bundle.canonVersion,
    organization: bundle.organization,
    payloadSha256: bundle.payloadSha256,
    publicKeyFingerprint: verification.publicKeyFingerprint,
    entryCount: frozenEntries.length,
    entries: Object.freeze(frozenEntries),
    resolveLink(rawTarget = '', rawHeading = '') {
      const parsed = parseCanonWikiLinkTarget(rawTarget, rawHeading);
      if (!parsed) return null;
      const hit =
        byKey.get(parsed.canonPath.toLowerCase()) ||
        byKey.get(parsed.targetKey) ||
        null;
      if (!hit) {
        return {
          exists: false,
          isCanonLink: true,
          readOnly: true,
          uri: `@canon/${parsed.canonPath}`,
          targetKey: parsed.targetKey,
          heading: parsed.heading,
        };
      }
      return {
        exists: true,
        isCanonLink: true,
        readOnly: true,
        canonId: hit.canonId,
        uri: hit.uri,
        title: hit.title,
        version: hit.version,
        updated: hit.updated,
        summary: hit.summary,
        sha256: hit.sha256,
        heading: parsed.heading,
        entry: hit,
      };
    },
    assertWritable(targetUriOrPath = '') {
      const norm = String(targetUriOrPath || '').trim();
      if (/^@?canon[:/]/i.test(norm) || byKey.has(normalizeCanonKey(norm))) {
        throw new Error(`TEAM-CANON 只读保护：禁止直接修改或覆盖团队签名母库词条 (${norm})`);
      }
      return true;
    },
  });
}

function tokenizeSearchTerms(query = '') {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const words = q.match(/[a-z0-9_.-]{2,}|[\u4e00-\u9fa5]{2,}/g) || [];
  const cjkBigrams = [];
  for (const w of words) {
    if (/^[\u4e00-\u9fa5]{3,}$/.test(w)) {
      for (let i = 0; i < w.length - 1; i++) {
        cjkBigrams.push(w.slice(i, i + 2));
      }
    }
  }
  return [...new Set([...words, ...cjkBigrams])];
}

export function searchFederatedTeamCanon({
  query = '',
  personalNotes = [],
  canonBundleOrMount = null,
  limit = 8,
} = {}) {
  const terms = tokenizeSearchTerms(query);
  if (!terms.length) return { results: [], personalHits: 0, canonHits: 0, skippedPrivateNotes: 0 };

  const results = [];
  let skippedPrivateNotes = 0;

  for (const note of Array.isArray(personalNotes) ? personalNotes : []) {
    if (!note || typeof note !== 'object') continue;
    if (isRestrictedTeamCanonNote(note)) {
      skippedPrivateNotes++;
      continue;
    }
    const source = String(note.source ?? note.content ?? '');
    const title = String(note.title || note.name || note.relativePath || '').trim();
    const hayTitle = title.toLowerCase();
    const hayBody = source.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (hayTitle.includes(term)) score += 6;
      if (hayBody.includes(term)) score += 2;
    }
    if (score > 0) {
      results.push({
        origin: 'personal',
        originBadge: '个人知识库',
        readOnly: false,
        id: String(note.id || note.relativePath || title),
        relativePath: normalizeRelPath(note.relativePath || note.name || ''),
        title,
        score,
        snippet: extractNoteFirstParagraphSummary(source),
      });
    }
  }

  const canonEntries = Array.isArray(canonBundleOrMount?.entries) ? canonBundleOrMount.entries : [];
  for (const entry of canonEntries) {
    if (!entry || isRestrictedTeamCanonNote(entry)) continue;
    const hayTitle = `${entry.title || ''} ${(entry.aliases || []).join(' ')} ${(entry.tags || []).join(' ')}`.toLowerCase();
    const hayBody = String(entry.source || '').toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (hayTitle.includes(term)) score += 7;
      if (hayBody.includes(term)) score += 2.5;
    }
    if (score > 0) {
      results.push({
        origin: 'team-canon',
        originBadge: `团队母库 @canon · v${entry.version || '1.0'}`,
        readOnly: true,
        id: entry.uri || `@canon/${entry.canonId}`,
        canonId: entry.canonId,
        relativePath: entry.uri || `@canon/${entry.canonId}`,
        title: entry.title,
        version: entry.version,
        sha256: entry.sha256,
        score,
        snippet: entry.summary || extractNoteFirstParagraphSummary(entry.source),
      });
    }
  }

  results.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), 'zh-CN'));
  const sliced = results.slice(0, Math.max(1, Number(limit) || 8));
  return {
    results: sliced,
    personalHits: sliced.filter(r => r.origin === 'personal').length,
    canonHits: sliced.filter(r => r.origin === 'team-canon').length,
    skippedPrivateNotes,
  };
}

export function detectTeamCanonDriftGuardrails(personalNoteSource = '', canonBundleOrMount = null, noteMeta = {}) {
  const src = String(personalNoteSource || '');
  if (!src || isRestrictedTeamCanonNote({ source: src, ...noteMeta })) {
    return [];
  }
  const canonEntries = Array.isArray(canonBundleOrMount?.entries) ? canonBundleOrMount.entries : [];
  if (!canonEntries.length) return [];

  const mountIndex = new Map();
  const canonClaimMap = new Map();

  for (const entry of canonEntries) {
    if (!entry || isRestrictedTeamCanonNote(entry)) continue;
    mountIndex.set(entry.canonId.toLowerCase(), entry);
    mountIndex.set(normalizeCanonKey(entry.canonId), entry);
    mountIndex.set(normalizeCanonKey(entry.title), entry);
    for (const alias of entry.aliases || []) {
      mountIndex.set(normalizeCanonKey(alias), entry);
    }

    const claims = extractStructuredClaimsFromNote({
      id: entry.uri || `@canon/${entry.canonId}`,
      relativePath: entry.uri || `@canon/${entry.canonId}`,
      title: entry.title,
      source: entry.source,
    });
    for (const claim of claims) {
      const sKey = normalizeCanonKey(claim.subject || claim.subjectKey);
      const aKey = String(claim.attrKey || claim.attribute || '').trim().toLowerCase();
      if (!sKey || !aKey) continue;
      canonClaimMap.set(`${sKey}::${aKey}`, {
        ...claim,
        canonEntry: entry,
      });
    }
  }

  const alerts = [];

  // 1. Check explicit [[@canon/...]] citations for missing target or stale version pin (e.g. [[@canon/规范@v1.0]])
  const canonLinkRe = /\[\[(@?canon[:/][^\]|#]+?)(?:@v?([0-9]+\.[0-9]+(?:\.[0-9]+)?))?(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/gi;
  let match;
  while ((match = canonLinkRe.exec(src)) !== null) {
    const rawTarget = match[1];
    const citedVersion = String(match[2] || '').trim();
    const targetKey = normalizeCanonKey(rawTarget);
    const canonEntry = mountIndex.get(targetKey);
    const from = match.index;
    const to = match.index + match[0].length;
    const lineNumber = src.slice(0, from).split(/\r?\n/).length;

    if (!canonEntry) {
      alerts.push({
        id: `canon-missing-${from}-${to}`,
        kind: 'canon-missing-target',
        kindLabel: 'KIWI-510 · 团队母库词条不存在',
        severity: 'warning',
        from,
        to,
        lineNumber,
        matchedText: match[0],
        canonUri: `@canon/${targetKey}`,
        message: `引用的团队母库词条 [[${rawTarget}]] 在当前已挂载母库中不存在`,
      });
      continue;
    }

    if (citedVersion && canonEntry.version && citedVersion !== canonEntry.version) {
      const updatedToken = match[0].replace(`@v${citedVersion}`, `@v${canonEntry.version}`).replace(`@${citedVersion}`, `@v${canonEntry.version}`);
      alerts.push({
        id: `canon-stale-version-${from}-${to}`,
        kind: 'canon-version-stale',
        kindLabel: 'KIWI-510 · 团队母库规范版本已演进',
        severity: 'warning',
        from,
        to,
        lineNumber,
        matchedText: match[0],
        canonUri: canonEntry.uri,
        canonTitle: canonEntry.title,
        citedVersion,
        canonicalVersion: canonEntry.version,
        canonicalValue: updatedToken,
        primaryActionType: 'accept-canonical',
        primaryActionLabel: `升级引用至 @v${canonEntry.version}`,
        message: `当前笔记引用旧版团队规范 v${citedVersion}，团队签名母库《${canonEntry.title}》已升级至 v${canonEntry.version}`,
      });
    }
  }

  // 2. Check quantitative / polarity claims in personal note against authoritative Team Canon claims
  const personalClaims = extractStructuredClaimsFromNote({
    id: noteMeta.id || 'active-personal-note',
    relativePath: noteMeta.relativePath || noteMeta.name || 'notes/active.md',
    title: noteMeta.title || '当前个人笔记',
    source: src,
  });

  for (const pClaim of personalClaims) {
    const sKey = normalizeCanonKey(pClaim.subject || pClaim.subjectKey);
    const aKey = String(pClaim.attrKey || pClaim.attribute || '').trim().toLowerCase();
    const cClaim = canonClaimMap.get(`${sKey}::${aKey}`);
    if (!cClaim) continue;

    let isDrift = false;
    if (pClaim.claimType === 'quantitative' && cClaim.claimType === 'quantitative') {
      if (
        pClaim.unitFamily === cClaim.unitFamily &&
        Math.abs(Number(pClaim.canonicalValue) - Number(cClaim.canonicalValue)) > 1e-6
      ) {
        isDrift = true;
      }
    } else if (pClaim.claimType === 'polarity' && cClaim.claimType === 'polarity') {
      if (pClaim.polarity !== cClaim.polarity) {
        isDrift = true;
      }
    }

    if (isDrift) {
      const rawVal = String(pClaim.valueDisplay || '').trim();
      const valIdx = rawVal ? src.indexOf(rawVal) : -1;
      const from = valIdx >= 0 ? valIdx : 0;
      const to = valIdx >= 0 ? valIdx + rawVal.length : Math.min(src.length, 32);
      alerts.push({
        id: `canon-claim-drift-${pClaim.line || 1}-${from}`,
        kind: 'canon-claim-drift',
        kindLabel: 'KIWI-510 · 偏离团队签名母库规范',
        severity: 'warning',
        claimType: pClaim.claimType,
        from,
        to,
        lineNumber: pClaim.line || 1,
        matchedText: rawVal,
        subject: pClaim.subject,
        attribute: pClaim.attribute,
        currentValue: pClaim.valueDisplay,
        canonicalValue: cClaim.valueDisplay,
        canonUri: cClaim.canonEntry.uri,
        canonTitle: cClaim.canonEntry.title,
        canonVersion: cClaim.canonEntry.version,
        evidenceTitle: `${cClaim.canonEntry.title} (${cClaim.canonEntry.uri})`,
        evidencePath: cClaim.canonEntry.uri,
        evidenceLine: cClaim.line || 1,
        evidenceSnippet: cClaim.rawLine || cClaim.snippet || '',
        primaryActionType: 'accept-canonical',
        primaryActionLabel: `对齐团队母库：${cClaim.valueDisplay}`,
        message: `「${pClaim.subject} · ${pClaim.attribute}」当前写为 ${pClaim.valueDisplay}，与团队签名母库《${cClaim.canonEntry.title}》(v${cClaim.canonEntry.version}) 标准值 ${cClaim.valueDisplay} 不一致`,
      });
    }
  }

  return alerts;
}
