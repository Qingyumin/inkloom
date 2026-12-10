import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReleaseManifest, signManifestDetachedNode } from '../core/release-delta-upgrader.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = {
    releaseDir: '',
    version: '',
    releaseName: '',
    authenticodeJson: '',
    privateKeyPath: '',
    publicKeyPath: '',
    keyId: 'inkloom-release-key',
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--release-dir' && argv[i + 1]) args.releaseDir = path.resolve(argv[++i]);
    else if (token === '--version' && argv[i + 1]) args.version = argv[++i];
    else if (token === '--release-name' && argv[i + 1]) args.releaseName = argv[++i];
    else if (token === '--authenticode-json' && argv[i + 1]) args.authenticodeJson = argv[++i];
    else if (token === '--private-key' && argv[i + 1]) args.privateKeyPath = path.resolve(argv[++i]);
    else if (token === '--public-key' && argv[i + 1]) args.publicKeyPath = path.resolve(argv[++i]);
    else if (token === '--key-id' && argv[i + 1]) args.keyId = argv[++i];
  }
  return args;
}

async function walkFilesRecursive(baseDir, currentDir = baseDir, acc = []) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkFilesRecursive(baseDir, full, acc);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replaceAll('\\', '/');
      if (rel === 'release-manifest.json') continue;
      const content = await fs.readFile(full);
      acc.push({ path: rel, content });
    }
  }
  return acc;
}

const opts = parseArgs(process.argv.slice(2));
const pkg = JSON.parse(await fs.readFile(path.join(projectRoot, 'app/package.json'), 'utf8'));
const version = opts.version || pkg.version;
const releaseName = opts.releaseName || `Inkloom-${version}`;
const releaseDir = opts.releaseDir || path.join(projectRoot, 'release', releaseName);

let authenticode = { authenticodeStatus: 'NotSigned', hasCertificate: false };
if (opts.authenticodeJson) {
  try {
    authenticode = JSON.parse(opts.authenticodeJson);
  } catch {
    // keep default unsigned portable metadata
  }
}

const files = await walkFilesRecursive(releaseDir);
let manifest = buildReleaseManifest({
  version,
  releaseName,
  files,
  authenticode,
});

if (opts.privateKeyPath && opts.publicKeyPath) {
  const privPem = await fs.readFile(opts.privateKeyPath, 'utf8');
  const pubPem = await fs.readFile(opts.publicKeyPath, 'utf8');
  const algorithm = privPem.includes('ED25519') || pubPem.length < 260 ? 'Ed25519' : 'RSA-SHA256';
  manifest = signManifestDetachedNode(manifest, privPem, {
    algorithm,
    publicKeyPem: pubPem,
    keyId: opts.keyId,
  });
}

const outPath = path.join(releaseDir, 'release-manifest.json');
await fs.writeFile(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('INKLOOM_RELEASE_MANIFEST_OK', JSON.stringify({
  version: manifest.version,
  fileCount: manifest.fileCount,
  payloadSha256: manifest.payloadSha256,
  authenticodeTier: manifest.authenticode.tier,
}));
