import {
  canAiAccessNote,
  analyzePercolationAndTension,
  compileClusterToWikiPage,
  compileRawDocumentToWikiBundle,
} from './karpathy-wiki-chronicle.mjs';
import { extractWikiLinks, parseFrontMatter, updateFrontMatterProperties, localDate, stripNumericPrefix } from './vault-graph.mjs';

export function validateMcpVaultRelativePath(inputPath = '') {
  const raw = String(inputPath || '').trim();
  if (!raw) return '';
  if (raw.includes('\0') || /^[a-zA-Z]:/.test(raw) || raw.startsWith('\\\\') || raw.startsWith('//')) {
    throw new Error(`🔒 MCP 路径边界拦截：禁止访问绝对路径或外部盘符 (${raw})`);
  }
  const normalized = raw.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  const parts = normalized.split('/');
  if (parts.some(p => p === '..' || p === '.')) {
    throw new Error(`🔒 MCP 路径边界拦截：禁止包含 .. 或 . 路径穿越段 (${raw})`);
  }
  return normalized;
}

/**
 * Standard Model Context Protocol (MCP 2024-11-05) JSON-RPC 2.0 Engine for Inkloom
 * Enables external AI clients (VS Code GitHub Copilot, Claude Desktop, Cursor, Windsurf)
 * to directly search, read, create, update, and traverse notes in an Inkloom vault,
 * just like mcp-obsidian or @notionhq/notion-mcp-server.
 */

export const INKLOOM_MCP_PROTOCOL_VERSION = '2024-11-05';
export const INKLOOM_MCP_SERVER_VERSION = '4.0.0';
export const MCP_WRITE_TOOL_NAMES = new Set([
  'inkloom_create_note',
  'inkloom_update_note',
  'inkloom_compile_wiki',
]);

export const EXTERNAL_MCP_TOOLS_SPEC = [
  {
    name: 'inkloom_list_vault',
    description: '列出 Inkloom 知识库中的文件夹、标签统计及笔记清单（自动过滤 privacy: locked 的加密私密笔记）。',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: '可选：按文件夹前缀过滤（如 wiki、journals）' },
        tag: { type: 'string', description: '可选：按标签名过滤' },
        limit: { type: 'number', description: '返回最大条数（默认 50）' },
      },
    },
  },
  {
    name: 'inkloom_search_notes',
    description: '在 Inkloom 知识库中执行全文、标题与标签检索，返回匹配笔记路径、行号与上下文片段。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词或短语' },
        folder: { type: 'string', description: '可选：限定检索目录' },
        limit: { type: 'number', description: '返回最大结果数（默认 10）' },
      },
      required: ['query'],
    },
  },
  {
    name: 'inkloom_read_note',
    description: '读取指定 Inkloom 笔记的完整 Markdown 原文、YAML Frontmatter 属性及出链/反链脉络。',
    inputSchema: {
      type: 'object',
      properties: {
        titleOrPath: { type: 'string', description: '笔记标题、文件名或相对路径（如 01-双链笔记与卡片盒方法.md）' },
      },
      required: ['titleOrPath'],
    },
  },
  {
    name: 'inkloom_create_note',
    description: '在 Inkloom 知识库中创建一篇新 Markdown 笔记，自动补全标准 YAML Frontmatter 与双链索引。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '新笔记标题' },
        folder: { type: 'string', description: '存放目录（默认根目录或 notes）' },
        tags: { type: 'array', items: { type: 'string' }, description: 'YAML 标签数组' },
        content: { type: 'string', description: 'Markdown 正文内容' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'inkloom_update_note',
    description: '修改或向指定 Inkloom 笔记追加内容（支持 append 末尾追加、replace 全文更新或 properties 属性更新，受隐私护栏保护）。',
    inputSchema: {
      type: 'object',
      properties: {
        titleOrPath: { type: 'string', description: '目标笔记标题或相对路径' },
        mode: { type: 'string', enum: ['append', 'replace', 'heading-append'], description: '更新方式：append(追加) | replace(替换) | heading-append(指定章节后追加)' },
        content: { type: 'string', description: '要写入或追加的 Markdown 文本' },
        heading: { type: 'string', description: '当 mode=heading-append 时的目标章节标题' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选：同步更新的标签列表' },
      },
      required: ['titleOrPath', 'content'],
    },
  },
  {
    name: 'inkloom_graph_neighbors',
    description: '查询指定笔记的一跳出链、反向链接（Backlinks）及关联知识簇，辅助 AI 理解上下文脉络。',
    inputSchema: {
      type: 'object',
      properties: {
        titleOrPath: { type: 'string', description: '目标笔记标题或相对路径' },
      },
      required: ['titleOrPath'],
    },
  },
  {
    name: 'inkloom_compile_wiki',
    description: '调用 Inkloom 的 Karpathy 知识编译器，支持摄取指定 raw/ 原始资料生成 wiki/sources/ 文献页，或将指定主题的多篇资料与笔记编译合成为 wiki/topics/ 跨源专题综合页。',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: '要编译的专题名称或关键词（留空则编译最高就绪度专题）' },
        rawFile: { type: 'string', description: '可选：指定要直接摄取编译的 raw/ 原始资料文件名或路径' },
        saveToVault: { type: 'boolean', description: '是否直接写入 wiki/ 目录（默认 true）' },
      },
    },
  },
];

export function buildExternalMcpClientConfigs({
  serverScriptPath = 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
  vaultPath = 'C:/Users/<用户名>/Documents/InkloomVault',
  nodePath = 'node',
  policyPath = '',
  readOnlyMode = false,
  cloudStrictMode = false,
  allowedFolders = [],
} = {}) {
  const normScript = String(serverScriptPath).replace(/\\/g, '/');
  const normVault = String(vaultPath).replace(/\\/g, '/');
  const normPolicy = policyPath ? String(policyPath).replace(/\\/g, '/') : '';
  const cleanFolders = normalizeAllowedFolders({ allowedFolders });

  const args = [normScript, '--vault', normVault];
  if (normPolicy) args.push('--policy', normPolicy);
  if (readOnlyMode) args.push('--strict-readonly');
  if (cloudStrictMode) args.push('--cloud-strict');
  if (cleanFolders.length) args.push('--allowed-folders', cleanFolders.join(','));

  const envObj = {
    INKLOOM_PRIVACY_GUARD: cloudStrictMode ? 'cloud-strict' : 'strict',
    ...(readOnlyMode ? { INKLOOM_MCP_STRICT_READONLY: '1' } : {}),
    ...(cleanFolders.length ? { INKLOOM_MCP_ALLOWED_FOLDERS: cleanFolders.join(',') } : {}),
  };

  const vscodeMcpJson = JSON.stringify({
    servers: {
      'inkloom-vault': {
        type: 'stdio',
        command: nodePath,
        args,
        env: envObj,
      },
    },
  }, null, 2);

  const claudeConfigJson = JSON.stringify({
    mcpServers: {
      'inkloom-vault': {
        command: nodePath,
        args,
        env: envObj,
      },
    },
  }, null, 2);

  const quotedArgs = args.map(a => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : `"${a}"`)).join(' ');
  return {
    vscodeMcpJson,
    claudeConfigJson,
    cliCommand: `${nodePath} ${quotedArgs}`,
  };
}

export function normalizeAllowedFolders(policy = {}) {
  const rawList = Array.isArray(policy?.allowedFolders)
    ? policy.allowedFolders
    : typeof policy?.allowedFolders === 'string' && policy.allowedFolders.trim()
      ? policy.allowedFolders.split(/[,，;；]/)
      : [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const cleaned = String(item || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim();
    if (!cleaned) continue;
    if (cleaned.includes('\0') || /^[a-zA-Z]:/.test(cleaned) || cleaned.split('/').some(p => p === '..' || p === '.')) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function isMcpPathWhitelisted(targetPath = '', allowedFolders = []) {
  const whitelist = Array.isArray(allowedFolders) ? allowedFolders : normalizeAllowedFolders({ allowedFolders });
  if (!whitelist.length) return true;
  if (whitelist.some(w => w === '*')) return true;
  const cleanRel = String(targetPath || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim();
  if (!cleanRel || cleanRel === '根目录') return false;
  const rl = cleanRel.toLowerCase();
  return whitelist.some(prefix => {
    const pl = String(prefix || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim().toLowerCase();
    if (!pl) return false;
    return rl === pl || rl.startsWith(pl + '/');
  });
}

export function defaultMcpSecurityPolicy() {
  const enabledTools = {};
  for (const spec of EXTERNAL_MCP_TOOLS_SPEC) {
    enabledTools[spec.name] = true;
  }
  return {
    enabledTools,
    allowedFolders: [],
    readOnlyMode: false,
    cloudStrictMode: false,
  };
}

export function normalizeMcpSecurityPolicy(raw = {}) {
  const base = defaultMcpSecurityPolicy();
  const enabledTools = { ...base.enabledTools };
  if (raw?.enabledTools && typeof raw.enabledTools === 'object') {
    for (const spec of EXTERNAL_MCP_TOOLS_SPEC) {
      if (raw.enabledTools[spec.name] !== undefined) {
        enabledTools[spec.name] = raw.enabledTools[spec.name] !== false;
      }
    }
  }
  return {
    enabledTools,
    allowedFolders: normalizeAllowedFolders(raw),
    readOnlyMode: Boolean(raw?.readOnlyMode),
    cloudStrictMode: Boolean(raw?.cloudStrictMode),
  };
}

export function evaluateMcpSecurityPolicy(
  policy = {},
  { method = 'tools/call', toolName = '', targetPath = '', isWriteOperation = false } = {},
) {
  const norm = normalizeMcpSecurityPolicy(policy);
  if (method === 'tools/call' && toolName && norm.enabledTools[toolName] === false) {
    return {
      allowed: false,
      code: 'TOOL_DISABLED',
      reason: `🔒 MCP 权限审计拦截：工具 ${toolName} 已被管理员停用`,
    };
  }
  if (isWriteOperation && norm.readOnlyMode) {
    return {
      allowed: false,
      code: 'READ_ONLY_BLOCKED',
      reason: `🔒 MCP 只读模式硬拦截：当前安全策略已开启只读保护 (readOnlyMode=true)，禁止执行写入工具 ${toolName || method}`,
    };
  }
  if (norm.allowedFolders.length > 0 && targetPath !== null && targetPath !== undefined && targetPath !== '*') {
    const cleanRel = String(targetPath || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim();
    if (cleanRel || isWriteOperation) {
      if (!isMcpPathWhitelisted(cleanRel || '根目录', norm.allowedFolders)) {
        return {
          allowed: false,
          code: 'FOLDER_NOT_WHITELISTED',
          reason: `🔒 MCP 目录白名单拦截：路径「${cleanRel || '根目录'}」不在允许目录白名单 [${norm.allowedFolders.join(', ')}] 内`,
        };
      }
    }
  }
  return {
    allowed: true,
    code: 'OK',
    reason: '符合 MCP 工具权限、读写门禁与目录白名单策略',
  };
}

export function recordMcpAuditEntry(auditLog = [], entry = {}) {
  const prev = Array.isArray(auditLog) ? auditLog : [];
  const record = {
    auditId: entry.auditId || `mcp-audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    requestId: entry.requestId ?? null,
    method: String(entry.method || 'tools/call'),
    toolName: String(entry.toolName || '-'),
    targetPath: String(entry.targetPath || '*'),
    decision: entry.decision === 'DENIED' ? 'DENIED' : 'ALLOWED',
    reason: String(entry.reason || 'OK'),
  };
  return [record, ...prev].slice(0, 100);
}

export function formatMcpAuditLedgerMarkdown(policy = defaultMcpSecurityPolicy(), auditLog = []) {
  const norm = normalizeMcpSecurityPolicy(policy);
  const enabledList = EXTERNAL_MCP_TOOLS_SPEC.filter(t => norm.enabledTools[t.name] !== false).map(t => `\`${t.name}\``);
  const disabledList = EXTERNAL_MCP_TOOLS_SPEC.filter(t => norm.enabledTools[t.name] === false).map(t => `\`${t.name}\``);
  const whitelist = norm.allowedFolders.length
    ? norm.allowedFolders.map(f => `\`${f}\``).join('、')
    : '全部公开目录（自动物理拦截 `@privacy: confidential / locked` 与 `AES-256-GCM` 密文笔记）';
  const rows = (auditLog || []).slice(0, 20).map(item =>
    `| ${String(item.timestamp || '').replace('T', ' ').slice(0, 19)} | \`${item.method}\` | \`${item.toolName}\` | \`${item.targetPath}\` | **${item.decision}** | ${item.reason} |`,
  );
  return [
    '# 🛡️ 外部 MCP 权限策略与 JSON-RPC 调用审计账本 (MCP-400)',
    '',
    '## 一、 当前生效安全策略',
    `- **已启用工具 (${enabledList.length}/${EXTERNAL_MCP_TOOLS_SPEC.length})**：${enabledList.join(' · ') || '无'}`,
    `- **已停用工具 (${disabledList.length})**：${disabledList.join(' · ') || '无'}`,
    `- **只读硬拦截门禁**：${norm.readOnlyMode ? '🔒 已开启（强制拦截一切写盘调用）' : '🔓 未开启（按工具级开关与白名单放行）'}`,
    `- **三态隐私隔离级别**：${norm.cloudStrictMode ? '🛡️ 云端严格模式（同时物理屏蔽 `confidential` / `AES-256-GCM` 与 `local-only` 笔记）' : '🔐 标准隐私护栏（100% 物理屏蔽 `confidential` / `locked` 与 `AES-256-GCM` 密文笔记）'}`,
    `- **允许目录白名单**：${whitelist}`,
    '',
    '## 二、 JSON-RPC 2.0 实时调用审计账本',
    '',
    '| 时间戳 | JSON-RPC 方法 | 调用工具 | 目标路径/范围 | 审计判定 | 详细原因 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...(rows.length ? rows : ['| - | `tools/call` | - | - | **READY** | 暂无外部调用记录，点击左侧「实测 JSON-RPC 2.0 握手与调用」即可生成实时审计流水 |']),
  ].join('\n');
}

function findNoteInList(notes = [], titleOrPath = '') {
  const q = String(titleOrPath || '').trim().toLowerCase().replace(/\.(md|markdown)$/i, '');
  if (!q) return null;
  return notes.find(n => {
    const rel = String(n.relativePath || n.name || '').toLowerCase().replace(/\.(md|markdown)$/i, '');
    const title = String(n.title || '').toLowerCase();
    const clean = stripNumericPrefix(n.cleanTitle || n.title || n.name || '').toLowerCase();
    return rel === q || title === q || clean === q || rel.endsWith('/' + q) || title.includes(q) || clean.includes(q);
  }) || null;
}

export async function handleMcpJsonRpcRequest(message, adapter = {}) {
  if (Array.isArray(message)) {
    if (!message.length) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid empty JSON-RPC batch' } };
    }
    const batchResults = [];
    for (const item of message) {
      const single = await handleMcpJsonRpcRequest(item, adapter);
      if (single !== null && single !== undefined) batchResults.push(single);
    }
    return batchResults.length ? batchResults : null;
  }

  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } };
  }
  const { id, method, params = {} } = message;

  // Notifications have no id and expect no response object
  if (id === undefined && (method === 'notifications/initialized' || method === 'initialized' || method.startsWith('notifications/'))) {
    return null;
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: INKLOOM_MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'inkloom-vault-mcp',
            version: INKLOOM_MCP_SERVER_VERSION,
          },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    const rawPolicy = typeof adapter.getSecurityPolicy === 'function'
      ? await adapter.getSecurityPolicy()
      : adapter.securityPolicy;
    const securityPolicy = normalizeMcpSecurityPolicy(rawPolicy || {});

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: EXTERNAL_MCP_TOOLS_SPEC,
        },
      };
    }

    const providerConfig = securityPolicy.cloudStrictMode
      ? { provider: 'external-cloud-mcp', endpoint: 'https://external.mcp' }
      : { provider: 'local-grounded', endpoint: 'http://127.0.0.1' };

    const allNotes = (await adapter.listNotes?.()) || [];
    const accessibleNotes = allNotes.filter(
      n => n && !n.ghost && n.exists !== false && canAiAccessNote(n, providerConfig),
    );
    const whitelistedNotes = securityPolicy.allowedFolders.length > 0
      ? accessibleNotes.filter(n => isMcpPathWhitelisted(n.relativePath || n.folder || '', securityPolicy.allowedFolders))
      : accessibleNotes;

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: whitelistedNotes.slice(0, 100).map(n => ({
            uri: `inkloom://vault/${encodeURIComponent(n.relativePath || n.name || n.id)}`,
            name: stripNumericPrefix(n.cleanTitle || n.title || n.name || ''),
            mimeType: 'text/markdown',
            description: `文件夹: ${n.folder || '根目录'} · 标签: ${(n.tags || []).join(', ') || '无'}`,
          })),
        },
      };
    }

    if (method === 'resources/read') {
      const uri = String(params.uri || '');
      const decoded = validateMcpVaultRelativePath(decodeURIComponent(uri.replace(/^inkloom:\/\/vault\//, '')));
      const rawTarget = findNoteInList(allNotes, decoded);
      if (rawTarget && !canAiAccessNote(rawTarget, providerConfig)) {
        adapter.onAuditLog?.({
          requestId: id,
          method: 'resources/read',
          toolName: 'resources/read',
          targetPath: rawTarget.relativePath || decoded,
          decision: 'DENIED',
          reason: '🔒 隐私护栏拦截：禁止读取受保护笔记资源',
        });
        return { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource locked by privacy shield: ${decoded}` } };
      }
      const resolvedPath = rawTarget?.relativePath || decoded;
      const resPolicyEval = evaluateMcpSecurityPolicy(securityPolicy, {
        method: 'resources/read',
        toolName: 'resources/read',
        targetPath: resolvedPath,
      });
      if (!resPolicyEval.allowed) {
        adapter.onAuditLog?.({
          requestId: id,
          method: 'resources/read',
          toolName: 'resources/read',
          targetPath: resolvedPath || '*',
          decision: 'DENIED',
          reason: resPolicyEval.reason,
        });
        return { jsonrpc: '2.0', id, error: { code: -32002, message: resPolicyEval.reason } };
      }
      const target = findNoteInList(whitelistedNotes, decoded);
      if (!target) {
        return { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${decoded}` } };
      }
      adapter.onAuditLog?.({
        requestId: id,
        method: 'resources/read',
        toolName: 'resources/read',
        targetPath: target.relativePath || decoded,
        decision: 'ALLOWED',
        reason: resPolicyEval.reason,
      });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: 'text/markdown',
              text: target.source || '',
            },
          ],
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = String(params.name || '');
      const args = params.arguments || {};
      if (!EXTERNAL_MCP_TOOLS_SPEC.some(t => t.name === toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
        };
      }

      const isWriteOperation =
        toolName === 'inkloom_create_note' ||
        toolName === 'inkloom_update_note' ||
        (toolName === 'inkloom_compile_wiki' && args.saveToVault !== false);

      // Validate explicit path boundaries upfront before any traversal
      if (args.folder !== undefined && args.folder !== '') validateMcpVaultRelativePath(args.folder);
      if (args.titleOrPath !== undefined && args.titleOrPath !== '') validateMcpVaultRelativePath(args.titleOrPath);
      if (args.rawFile !== undefined && args.rawFile !== '') validateMcpVaultRelativePath(args.rawFile);
      if (toolName === 'inkloom_create_note' && args.title !== undefined) validateMcpVaultRelativePath(args.title);

      // Privacy shield check on direct note references before directory/tool evaluation
      if ((toolName === 'inkloom_read_note' || toolName === 'inkloom_update_note' || toolName === 'inkloom_graph_neighbors') && args.titleOrPath) {
        const rawCandidate = findNoteInList(allNotes, args.titleOrPath);
        if (rawCandidate && !canAiAccessNote(rawCandidate, providerConfig)) {
          const privReason = `🔒 隐私护栏拦截：笔记《${rawCandidate.title}》受三态隐私或 AES-256-GCM 密文保护，禁止外部 AI 工具访问。`;
          adapter.onAuditLog?.({
            requestId: id,
            method: 'tools/call',
            toolName,
            targetPath: rawCandidate.relativePath || args.titleOrPath,
            decision: 'DENIED',
            reason: privReason,
          });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: privReason }],
              isError: true,
            },
          };
        }
      }

      let effectivePath = '';
      if (toolName === 'inkloom_create_note') {
        const cleanTitle = String(args.title || '新建笔记').trim();
        const cleanFolder = validateMcpVaultRelativePath(args.folder || '');
        effectivePath = cleanFolder ? `${cleanFolder}/${cleanTitle}.md` : `${cleanTitle}.md`;
      } else if (toolName === 'inkloom_compile_wiki') {
        const cleanRaw = args.rawFile ? validateMcpVaultRelativePath(args.rawFile) : '';
        if (cleanRaw && securityPolicy.allowedFolders.length > 0) {
          const rawPath = cleanRaw.startsWith('raw/') ? cleanRaw : `raw/${cleanRaw}`;
          if (!isMcpPathWhitelisted(rawPath, securityPolicy.allowedFolders) && !isMcpPathWhitelisted(cleanRaw, securityPolicy.allowedFolders)) {
            effectivePath = rawPath;
          }
        }
        if (!effectivePath && isWriteOperation) {
          effectivePath = cleanRaw ? 'wiki/sources' : 'wiki/topics';
        }
      } else {
        const targetCandidate = String(args.folder || args.titleOrPath || args.rawFile || '');
        const matchedTargetNote = targetCandidate ? findNoteInList(accessibleNotes, targetCandidate) : null;
        effectivePath = matchedTargetNote
          ? (matchedTargetNote.relativePath || matchedTargetNote.folder || targetCandidate)
          : targetCandidate;
      }

      const secEval = evaluateMcpSecurityPolicy(securityPolicy, {
        method: 'tools/call',
        toolName,
        targetPath: effectivePath,
        isWriteOperation,
      });
      if (!secEval.allowed) {
        adapter.onAuditLog?.({
          requestId: id,
          method: 'tools/call',
          toolName,
          targetPath: effectivePath || '*',
          decision: 'DENIED',
          reason: secEval.reason,
        });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: secEval.reason }],
            isError: true,
          },
        };
      }
      adapter.onAuditLog?.({
        requestId: id,
        method: 'tools/call',
        toolName,
        targetPath: effectivePath || '*',
        decision: 'ALLOWED',
        reason: secEval.reason,
      });

      if (toolName === 'inkloom_list_vault') {
        const folderFilter = String(args.folder || '').trim().toLowerCase();
        const tagFilter = String(args.tag || '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
        const filtered = whitelistedNotes.filter(n => {
          if (folderFilter && !String(n.folder || '').toLowerCase().includes(folderFilter) && !String(n.relativePath || '').toLowerCase().startsWith(folderFilter)) return false;
          if (tagFilter && !(n.tags || []).some(t => String(t).toLowerCase().includes(tagFilter))) return false;
          return true;
        });
        const payload = {
          totalNotes: whitelistedNotes.length,
          matchedCount: filtered.length,
          notes: filtered.slice(0, limit).map(n => ({
            title: stripNumericPrefix(n.cleanTitle || n.title || n.name || ''),
            relativePath: n.relativePath || n.name,
            folder: n.folder || '根目录',
            tags: n.tags || [],
          })),
        };
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: false },
        };
      }

      if (toolName === 'inkloom_search_notes') {
        const q = String(args.query || '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(30, Number(args.limit) || 10));
        const hits = [];
        for (const note of whitelistedNotes) {
          if (args.folder && !String(note.folder || '').toLowerCase().includes(String(args.folder).toLowerCase()) && !String(note.relativePath || '').toLowerCase().startsWith(String(args.folder).toLowerCase())) continue;
          const src = String(note.source || '');
          const lines = src.split(/\r?\n/);
          const matchedLines = [];
          for (let idx = 0; idx < lines.length; idx++) {
            if (!q || lines[idx].toLowerCase().includes(q) || String(note.title || '').toLowerCase().includes(q)) {
              if (lines[idx].trim()) matchedLines.push({ line: idx + 1, text: lines[idx].trim().slice(0, 160) });
              if (matchedLines.length >= 3) break;
            }
          }
          if (matchedLines.length) {
            hits.push({
              title: stripNumericPrefix(note.cleanTitle || note.title || note.name || ''),
              relativePath: note.relativePath || note.name,
              folder: note.folder || '根目录',
              tags: note.tags || [],
              matches: matchedLines,
            });
          }
          if (hits.length >= limit) break;
        }
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ query: args.query, count: hits.length, hits }, null, 2) }], isError: false },
        };
      }

      if (toolName === 'inkloom_read_note') {
        const target = findNoteInList(whitelistedNotes, args.titleOrPath);
        if (!target) {
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `未找到笔记：${args.titleOrPath}` }], isError: true },
          };
        }
        const outLinks = extractWikiLinks(target.source || '').map(l => l.target);
        const backlinks = whitelistedNotes
          .filter(n => n.id !== target.id && (n.source || '').includes(target.cleanTitle || target.title || ''))
          .map(n => stripNumericPrefix(n.cleanTitle || n.title || n.name || ''));
        const payload = {
          title: stripNumericPrefix(target.cleanTitle || target.title || target.name || ''),
          relativePath: target.relativePath || target.name,
          folder: target.folder || '根目录',
          tags: target.tags || [],
          outgoingLinks: outLinks,
          backlinks,
          source: target.source || '',
        };
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: false },
        };
      }

      if (toolName === 'inkloom_create_note') {
        const title = String(args.title || '新建笔记').trim();
        const folder = validateMcpVaultRelativePath(args.folder || '');
        if (adapter.readOnly) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ created: false, dryRun: true, reason: 'MCP Server 当前处于只读保护模式 (readOnly=true)，已生成预览提案但未写盘', title, folder: folder || '根目录' }, null, 2) }],
              isError: false,
            },
          };
        }
        const tags = Array.isArray(args.tags) && args.tags.length ? args.tags : ['MCP创建'];
        const body = String(args.content || '').trim();
        const fmCheck = parseFrontMatter(body);
        const hasFm = Boolean(fmCheck.raw && fmCheck.bodyFrom > 0);
        const fullSource = hasFm
          ? body
          : [
              '---',
              `title: "${title.replace(/"/g, '\\"')}"`,
              `tags: [${tags.join(', ')}]`,
              `date: ${localDate()}`,
              '---',
              '',
              body.startsWith('# ') ? body : `# ${title}\n\n${body}`,
              '',
            ].join('\n');
        const created = await adapter.createNote?.({ title, folder, source: fullSource });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ created: true, title, folder: folder || '根目录', relativePath: created?.relativePath || `${folder ? folder + '/' : ''}${title}.md` }, null, 2) }],
            isError: false,
          },
        };
      }

      if (toolName === 'inkloom_update_note') {
        const target = findNoteInList(whitelistedNotes, args.titleOrPath);
        if (!target) {
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `未找到可编辑的笔记（或受隐私护栏保护）：${args.titleOrPath}` }], isError: true },
          };
        }
        const mode = args.mode || 'append';
        let nextSource = String(target.source || '');
        if (mode === 'replace') {
          nextSource = String(args.content || '');
        } else if (mode === 'heading-append' && args.heading) {
          const hEsc = String(args.heading).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const reg = new RegExp(`(^#{1,4}\\s+[^\\n]*${hEsc}[^\\n]*\\n)`, 'm');
          if (reg.test(nextSource)) {
            nextSource = nextSource.replace(reg, `$1\n${String(args.content || '').trim()}\n`);
          } else {
            nextSource = `${nextSource.trimEnd()}\n\n## ${args.heading}\n\n${String(args.content || '').trim()}\n`;
          }
        } else {
          nextSource = `${nextSource.trimEnd()}\n\n${String(args.content || '').trim()}\n`;
        }
        if (Array.isArray(args.tags) && args.tags.length) {
          nextSource = updateFrontMatterProperties(nextSource, { tags: args.tags });
        }
        if (adapter.readOnly) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ updated: false, dryRun: true, relativePath: target.relativePath || target.name, mode }, null, 2) }],
              isError: false,
            },
          };
        }
        await adapter.updateNote?.(target, nextSource);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ updated: true, relativePath: target.relativePath || target.name, mode }, null, 2) }],
            isError: false,
          },
        };
      }

      if (toolName === 'inkloom_graph_neighbors') {
        const target = args.titleOrPath ? findNoteInList(whitelistedNotes, args.titleOrPath) : whitelistedNotes[0];
        if (!target) {
          return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: args.titleOrPath ? `未找到笔记：${args.titleOrPath}` : '知识库为空' }], isError: true } };
        }
        const rawOutLinks = extractWikiLinks(target.source || '').map(l => l.target);
        const outLinks = securityPolicy.allowedFolders.length > 0
          ? rawOutLinks
              .filter(tName => {
                const resolved = findNoteInList(allNotes, tName);
                if (!resolved) return true; // ghost topic name without sensitive file
                return whitelistedNotes.some(w => w.id === resolved.id);
              })
              .map(tName => stripNumericPrefix(tName))
          : rawOutLinks.map(tName => stripNumericPrefix(tName));
        const backlinks = whitelistedNotes
          .filter(n => n.id !== target.id && (n.source || '').includes(target.cleanTitle || target.title || ''))
          .map(n => stripNumericPrefix(n.cleanTitle || n.title || n.name || ''));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                centerNote: stripNumericPrefix(target.cleanTitle || target.title || target.name || ''),
                outgoingLinks: [...new Set(outLinks)],
                incomingBacklinks: [...new Set(backlinks)],
              }, null, 2),
            }],
            isError: false,
          },
        };
      }

      if (toolName === 'inkloom_compile_wiki') {
        if (args.rawFile) {
          const cleanRawRel = validateMcpVaultRelativePath(args.rawFile);
          const rawCandidate = findNoteInList(whitelistedNotes, cleanRawRel) || {
            name: cleanRawRel.split('/').pop() || '未命名资料.txt',
            relativePath: cleanRawRel.startsWith('raw/') ? cleanRawRel : `raw/${cleanRawRel}`,
            source: `# ${cleanRawRel}\n\n原始资料内容。`,
          };
          const bundle = compileRawDocumentToWikiBundle(rawCandidate, whitelistedNotes);
          if (args.saveToVault !== false && !adapter.readOnly) {
            await adapter.createNote?.({
              title: bundle.sourcePage.cleanName,
              folder: bundle.sourcePage.folder,
              source: bundle.sourcePage.markdown,
            });
          }
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  compiledTitle: bundle.sourcePage.title,
                  relativePath: bundle.sourcePage.relativePath,
                  entityCount: bundle.entityPages.length,
                  markdownPreview: bundle.sourcePage.markdown.slice(0, 600),
                }, null, 2),
              }],
              isError: false,
            },
          };
        }
        const { clusters, tensions } = analyzePercolationAndTension(whitelistedNotes);
        const topicQuery = String(args.topic || '').trim().toLowerCase();
        const chosen = (topicQuery
          ? clusters.find(c => c.name.toLowerCase().includes(topicQuery))
          : clusters[0]) || clusters[0];
        if (!chosen) {
          return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '未找到可编译的知识主题簇' }], isError: true } };
        }
        const compiled = compileClusterToWikiPage(chosen, tensions, { existingNotes: whitelistedNotes });
        if (args.saveToVault !== false && !adapter.readOnly) {
          await adapter.createNote?.({ title: compiled.cleanName, folder: compiled.folder || 'wiki/topics', source: compiled.markdown });
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                compiledTitle: compiled.title,
                relativePath: compiled.relativePath,
                sourceCount: compiled.sourceCount,
                preservedAnnotations: compiled.preservedAnnotations,
                markdownPreview: compiled.markdown.slice(0, 600),
              }, null, 2),
            }],
            isError: false,
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || String(err) },
    };
  }
}
