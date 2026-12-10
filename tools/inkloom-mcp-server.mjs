#!/usr/bin/env node
import { readdir, readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  handleMcpJsonRpcRequest,
  defaultMcpSecurityPolicy,
  normalizeMcpSecurityPolicy,
  recordMcpAuditEntry,
} from '../core/mcp-stdio-protocol.mjs';
import { parseFrontMatter, stripNumericPrefix } from '../core/vault-graph.mjs';

/**
 * Inkloom External Model Context Protocol (MCP 2024-11-05) Stdio Server (v4.0.0)
 * Connects VS Code GitHub Copilot, Claude Desktop, Cursor, or any JSON-RPC 2.0 MCP client
 * directly to a local Inkloom Markdown vault directory with host-persisted security sandbox,
 * directory whitelist, read-only hard block, 3-state privacy + AES-256-GCM zero-leakage,
 * atomic writes, and dual-framing (newline JSON & Content-Length) Stdio transport.
 */

function readCliOption(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return '';
}

const vaultArg = readCliOption('--vault');
const vaultRoot = path.resolve(vaultArg || process.cwd());
const explicitPolicyPath = readCliOption('--policy') || process.env.INKLOOM_MCP_POLICY_FILE || '';
const explicitSettingsPath = readCliOption('--settings') || process.env.INKLOOM_MCP_SETTINGS_FILE || '';
const explicitAuditPath = readCliOption('--audit-log') || process.env.INKLOOM_MCP_AUDIT_FILE || '';

const dryRunReadOnlyMode = process.argv.includes('--read-only') || process.env.INKLOOM_MCP_READONLY === '1';
const strictReadOnlyCli = process.argv.includes('--strict-readonly') || process.env.INKLOOM_MCP_STRICT_READONLY === '1';
const cloudStrictCli = process.argv.includes('--cloud-strict') || process.env.INKLOOM_PRIVACY_GUARD === 'cloud-strict';
const allowedFoldersCli = readCliOption('--allowed-folders') || process.env.INKLOOM_MCP_ALLOWED_FOLDERS || '';
const disabledToolsCli = readCliOption('--disabled-tools') || process.env.INKLOOM_MCP_DISABLED_TOOLS || '';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.vs',
  '.vscode',
  '.inkloom-backups',
  '.inkloom-assets',
  '.inklet-backups',
  '.inklet-assets',
  'bin',
  'obj',
]);

function safeResolveInsideVault(...segments) {
  const resolved = path.resolve(vaultRoot, ...segments);
  const rootWithSep = vaultRoot.endsWith(path.sep) ? vaultRoot : vaultRoot + path.sep;
  if (resolved !== vaultRoot && !resolved.toLowerCase().startsWith(rootWithSep.toLowerCase())) {
    throw new Error('🔒 MCP 路径边界拦截：目标路径越出当前知识库根目录');
  }
  return resolved;
}

async function writeFileAtomic(targetPath, utf8Content) {
  const parentDir = path.dirname(targetPath);
  await mkdir(parentDir, { recursive: true });
  const tmpPath = path.join(parentDir, `.inkloom-mcp-${process.pid}-${crypto.randomUUID().slice(0, 8)}.tmp`);
  await writeFile(tmpPath, utf8Content, 'utf8');
  await rename(tmpPath, targetPath);
}

function resolveDefaultPolicyPath() {
  if (explicitPolicyPath) return path.resolve(explicitPolicyPath);
  return path.join(vaultRoot, '.inkloom-backups', 'mcp-security-policy.json');
}

function resolveDefaultAuditPath() {
  if (explicitAuditPath) return path.resolve(explicitAuditPath);
  return path.join(vaultRoot, '.inkloom-backups', 'mcp-audit-ledger.json');
}

async function loadEffectiveSecurityPolicy() {
  let base = defaultMcpSecurityPolicy();

  if (explicitSettingsPath && existsSync(explicitSettingsPath)) {
    try {
      const settingsObj = JSON.parse(await readFile(explicitSettingsPath, 'utf8'));
      const fromSettings = settingsObj?.pluginSettings?.['ai-assistant']?.['mcp-security-policy'];
      if (fromSettings && typeof fromSettings === 'object') {
        base = normalizeMcpSecurityPolicy(fromSettings);
      }
    } catch {
      // Ignore malformed external settings snapshot
    }
  }

  const policyFile = resolveDefaultPolicyPath();
  if (existsSync(policyFile)) {
    try {
      const rawJson = JSON.parse(await readFile(policyFile, 'utf8'));
      const candidate = rawJson?.policy && typeof rawJson.policy === 'object' ? rawJson.policy : rawJson;
      base = normalizeMcpSecurityPolicy(candidate);
    } catch {
      // Fail closed if policy file exists on disk but is corrupted JSON
      const failClosed = defaultMcpSecurityPolicy();
      for (const key of Object.keys(failClosed.enabledTools)) failClosed.enabledTools[key] = false;
      failClosed.readOnlyMode = true;
      return failClosed;
    }
  }

  if (strictReadOnlyCli) base.readOnlyMode = true;
  if (cloudStrictCli) base.cloudStrictMode = true;
  if (allowedFoldersCli.trim()) {
    base = normalizeMcpSecurityPolicy({ ...base, allowedFolders: allowedFoldersCli });
  }
  if (disabledToolsCli.trim()) {
    const disabledNames = disabledToolsCli.split(/[,，;；]/).map(s => s.trim()).filter(Boolean);
    const nextTools = { ...base.enabledTools };
    for (const tName of disabledNames) {
      if (Object.prototype.hasOwnProperty.call(nextTools, tName)) {
        nextTools[tName] = false;
      }
    }
    base = normalizeMcpSecurityPolicy({ ...base, enabledTools: nextTools });
  }
  return base;
}

let pendingAuditChain = Promise.resolve();
function appendAuditEntryToDisk(entry) {
  pendingAuditChain = pendingAuditChain.then(async () => {
    const auditFile = resolveDefaultAuditPath();
    let existing = [];
    if (existsSync(auditFile)) {
      try {
        const parsed = JSON.parse(await readFile(auditFile, 'utf8'));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
    }
    const updated = recordMcpAuditEntry(existing, entry);
    await writeFileAtomic(auditFile, JSON.stringify(updated, null, 2) + '\n').catch(() => {});
  });
  return pendingAuditChain;
}

async function scanVaultNotes(dir, relPrefix = '') {
  const results = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
    const absPath = path.join(dir, entry.name);
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...await scanVaultNotes(absPath, relPath));
    } else if (/\.(md|markdown)$/i.test(entry.name)) {
      const source = await readFile(absPath, 'utf8').catch(() => '');
      const cleanSource = source.startsWith('\uFEFF') ? source.slice(1) : source;
      const fm = parseFrontMatter(cleanSource);
      const entryMap = Object.fromEntries((fm.entries || []).map(e => [e.key, e.value]));
      const meta = { ...entryMap, ...fm.metadata };
      const stem = entry.name.replace(/\.(md|markdown)$/i, '');
      const title = String(meta.title || stem).trim() || stem;
      const tags = Array.isArray(fm.metadata?.tags) ? fm.metadata.tags : [];
      results.push({
        id: relPath,
        name: entry.name,
        title,
        cleanTitle: stripNumericPrefix(title) || title,
        stem,
        relativePath: relPath,
        folder: relPrefix || '根目录',
        tags,
        metadata: meta,
        source,
      });
    }
  }
  return results;
}

const fileSystemAdapter = {
  readOnly: dryRunReadOnlyMode,
  getSecurityPolicy: loadEffectiveSecurityPolicy,
  onAuditLog: entry => {
    void appendAuditEntryToDisk(entry);
  },
  async listNotes() {
    return scanVaultNotes(vaultRoot);
  },
  async createNote({ title, folder, source }) {
    const safeName = String(title || '新建笔记').trim().replace(/[<>:"/\\|?*]/g, '-') + '.md';
    const targetDir = folder ? safeResolveInsideVault(folder) : vaultRoot;
    const fullPath = safeResolveInsideVault(targetDir, safeName);
    await writeFileAtomic(fullPath, source);
    return { relativePath: folder ? `${folder}/${safeName}` : safeName };
  },
  async updateNote(target, nextSource) {
    const fullPath = safeResolveInsideVault(target.relativePath || target.name);
    await writeFileAtomic(fullPath, nextSource);
    return { updated: true };
  },
};

function writeRpcResponse(responseObj, framing = 'line') {
  const jsonText = JSON.stringify(responseObj);
  if (framing === 'content-length') {
    const byteLen = Buffer.byteLength(jsonText, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${jsonText}`);
  } else {
    process.stdout.write(jsonText + '\n');
  }
}

let dispatchChain = Promise.resolve();
function enqueueRawPayload(rawJsonText, framing = 'line') {
  dispatchChain = dispatchChain.then(async () => {
    try {
      const parsed = JSON.parse(rawJsonText);
      const response = await handleMcpJsonRpcRequest(parsed, fileSystemAdapter);
      await pendingAuditChain;
      if (response !== null && response !== undefined) {
        writeRpcResponse(response, framing);
      }
    } catch (err) {
      writeRpcResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err?.message || String(err)}` },
      }, framing);
    }
  });
  return dispatchChain;
}

let recvBuffer = Buffer.alloc(0);
function drainIncomingBuffer() {
  while (recvBuffer.length > 0) {
    // Skip leading CR/LF whitespace between frames
    let startIdx = 0;
    while (startIdx < recvBuffer.length && (recvBuffer[startIdx] === 0x0d || recvBuffer[startIdx] === 0x0a || recvBuffer[startIdx] === 0x20 || recvBuffer[startIdx] === 0x09)) {
      startIdx++;
    }
    if (startIdx > 0) {
      recvBuffer = recvBuffer.subarray(startIdx);
    }
    if (recvBuffer.length === 0) break;

    const headAscii = recvBuffer.subarray(0, Math.min(recvBuffer.length, 32)).toString('ascii');
    if (/^content-length\s*:/i.test(headAscii)) {
      let sepIdx = recvBuffer.indexOf('\r\n\r\n');
      let sepLen = 4;
      const lfSepIdx = recvBuffer.indexOf('\n\n');
      if (lfSepIdx >= 0 && (sepIdx < 0 || lfSepIdx < sepIdx)) {
        sepIdx = lfSepIdx;
        sepLen = 2;
      }
      if (sepIdx < 0) break; // wait for complete header
      const headerStr = recvBuffer.subarray(0, sepIdx).toString('ascii');
      const lenMatch = /content-length\s*:\s*(\d+)/i.exec(headerStr);
      if (!lenMatch) {
        recvBuffer = recvBuffer.subarray(sepIdx + sepLen);
        enqueueRawPayload('invalid-header', 'content-length');
        continue;
      }
      const bodyByteLen = Number(lenMatch[1]);
      if (recvBuffer.length < sepIdx + sepLen + bodyByteLen) {
        break; // wait for complete UTF-8 payload bytes
      }
      const payloadBuf = recvBuffer.subarray(sepIdx + sepLen, sepIdx + sepLen + bodyByteLen);
      recvBuffer = recvBuffer.subarray(sepIdx + sepLen + bodyByteLen);
      enqueueRawPayload(payloadBuf.toString('utf8'), 'content-length');
      continue;
    }

    const nlIdx = recvBuffer.indexOf(0x0a); // '\n'
    if (nlIdx < 0) break; // wait for newline
    const lineBuf = recvBuffer.subarray(0, nlIdx);
    recvBuffer = recvBuffer.subarray(nlIdx + 1);
    const trimmed = lineBuf.toString('utf8').trim();
    if (trimmed) {
      enqueueRawPayload(trimmed, 'line');
    }
  }
}

process.stdin.on('data', chunk => {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
  recvBuffer = recvBuffer.length === 0 ? buf : Buffer.concat([recvBuffer, buf]);
  drainIncomingBuffer();
});

process.stdin.on('end', () => {
  if (recvBuffer.length > 0) {
    const tail = recvBuffer.toString('utf8').trim();
    recvBuffer = Buffer.alloc(0);
    if (tail) enqueueRawPayload(tail, 'line');
  }
  void dispatchChain.then(() => pendingAuditChain).finally(() => {
    process.exitCode = 0;
  });
});
