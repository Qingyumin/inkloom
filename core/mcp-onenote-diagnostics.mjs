import {
  INKLOOM_MCP_PROTOCOL_VERSION,
  EXTERNAL_MCP_TOOLS_SPEC,
  buildExternalMcpClientConfigs,
  defaultMcpSecurityPolicy,
  normalizeMcpSecurityPolicy,
  handleMcpJsonRpcRequest,
} from './mcp-stdio-protocol.mjs';

/**
 * ITER-09 (`v5.7.0` · `AI-007 / ONENOTE`):
 * 1. External MCP Desktop Client Non-Destructive Config Merger, Diff Preview & Self-Check Diagnostics
 * 2. OneNote Environment Probe & Migration Verification Diagnostic Evaluator (strictly honest; zero fake connection)
 */

export const MCP_CLIENT_TARGETS = [
  {
    id: 'vscode',
    label: 'VS Code · GitHub Copilot (.vscode/mcp.json)',
    rootKey: 'servers',
    includeStdioType: true,
    defaultRelativePath: '.vscode/mcp.json',
    configHint: '工作区或知识库根目录下的 .vscode/mcp.json',
  },
  {
    id: 'claude',
    label: 'Claude Desktop (claude_desktop_config.json)',
    rootKey: 'mcpServers',
    includeStdioType: false,
    defaultRelativePath: 'Claude/claude_desktop_config.json',
    configHint: '%APPDATA%/Claude/claude_desktop_config.json',
  },
  {
    id: 'cursor',
    label: 'Cursor (~/.cursor/mcp.json)',
    rootKey: 'mcpServers',
    includeStdioType: false,
    defaultRelativePath: '.cursor/mcp.json',
    configHint: '%USERPROFILE%/.cursor/mcp.json 或项目 .cursor/mcp.json',
  },
  {
    id: 'windsurf',
    label: 'Windsurf (~/.codeium/windsurf/mcp_config.json)',
    rootKey: 'mcpServers',
    includeStdioType: false,
    defaultRelativePath: '.codeium/windsurf/mcp_config.json',
    configHint: '%USERPROFILE%/.codeium/windsurf/mcp_config.json',
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness / 通用 MCP (mcp.json)',
    rootKey: 'mcpServers',
    includeStdioType: true,
    defaultRelativePath: '.dsh/mcp.json',
    configHint: '工作区 .dsh/mcp.json 或任意兼容 MCP 2024-11-05 客户端配置',
  },
];

export function getMcpClientTargetSpec(clientId = 'vscode') {
  const normalized = String(clientId || 'vscode').trim().toLowerCase();
  return MCP_CLIENT_TARGETS.find(item => item.id === normalized) || MCP_CLIENT_TARGETS[0];
}

export function buildMcpClientServerEntry({
  clientId = 'vscode',
  serverScriptPath = 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
  vaultPath = 'C:/Users/<用户名>/Documents/InkloomVault',
  nodePath = 'node',
  policyPath = '',
  readOnlyMode = false,
  cloudStrictMode = false,
  allowedFolders = [],
  serverName = 'inkloom-vault',
} = {}) {
  const target = getMcpClientTargetSpec(clientId);
  const baseConfigs = buildExternalMcpClientConfigs({
    serverScriptPath,
    vaultPath,
    nodePath,
    policyPath,
    readOnlyMode,
    cloudStrictMode,
    allowedFolders,
  });
  const parsedTemplate = JSON.parse(target.rootKey === 'servers' ? baseConfigs.vscodeMcpJson : baseConfigs.claudeConfigJson);
  const templateEntry = parsedTemplate[target.rootKey]['inkloom-vault'];
  const entry = {
    ...(target.includeStdioType ? { type: 'stdio' } : {}),
    command: templateEntry.command,
    args: [...templateEntry.args],
    env: { ...templateEntry.env },
  };
  const snippetObj = {
    [target.rootKey]: {
      [serverName]: entry,
    },
  };
  return {
    target,
    serverName,
    entry,
    snippetObject: snippetObj,
    snippetJson: JSON.stringify(snippetObj, null, 2),
    cliCommand: baseConfigs.cliCommand,
  };
}

function stableEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Non-destructively merges `inkloom-vault` into an existing client JSON config text.
 * - Preserves all top-level keys (e.g. `inputs`, `preferences`, `globalShortcut`) and all sibling MCP servers.
 * - Rejects malformed JSON (never overwrites corrupted user files).
 */
export function mergeMcpClientConfigJson({
  existingJsonText = '',
  clientId = 'vscode',
  serverName = 'inkloom-vault',
  serverScriptPath,
  vaultPath,
  nodePath = 'node',
  policyPath = '',
  readOnlyMode = false,
  cloudStrictMode = false,
  allowedFolders = [],
} = {}) {
  const built = buildMcpClientServerEntry({
    clientId,
    serverName,
    serverScriptPath,
    vaultPath,
    nodePath,
    policyPath,
    readOnlyMode,
    cloudStrictMode,
    allowedFolders,
  });
  const rootKey = built.target.rootKey;
  const trimmed = String(existingJsonText || '').replace(/^\uFEFF/, '').trim();

  let baseRoot = {};
  let hadExistingFile = Boolean(trimmed);
  if (trimmed) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        ok: false,
        blockedReason: `目标配置文件不是合法 JSON，已阻断写入以保护原文件：${err?.message || String(err)}`,
        clientId: built.target.id,
        rootKey,
        serverName,
        preservedServers: [],
        preservedTopKeys: [],
        action: 'blocked-invalid-json',
        mergedJson: '',
        diffSummary: '',
      };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        blockedReason: '目标配置文件顶层必须是 JSON 对象（{ ... }），已阻断写入。',
        clientId: built.target.id,
        rootKey,
        serverName,
        preservedServers: [],
        preservedTopKeys: [],
        action: 'blocked-non-object',
        mergedJson: '',
        diffSummary: '',
      };
    }
    baseRoot = { ...parsed };
  }

  const existingContainer = baseRoot[rootKey];
  if (existingContainer !== undefined && (!existingContainer || typeof existingContainer !== 'object' || Array.isArray(existingContainer))) {
    return {
      ok: false,
      blockedReason: `目标配置中的 "${rootKey}" 字段不是对象类型，已阻断合并。`,
      clientId: built.target.id,
      rootKey,
      serverName,
      preservedServers: [],
      preservedTopKeys: [],
      action: 'blocked-invalid-container',
      mergedJson: '',
      diffSummary: '',
    };
  }

  const prevServers = existingContainer ? { ...existingContainer } : {};
  const previousInkloomEntry = prevServers[serverName];
  const preservedServers = Object.keys(prevServers).filter(k => k !== serverName);
  const preservedTopKeys = Object.keys(baseRoot).filter(k => k !== rootKey);

  const action = !hadExistingFile
    ? 'create'
    : previousInkloomEntry === undefined
      ? 'insert'
      : stableEqual(previousInkloomEntry, built.entry)
        ? 'unchanged'
        : 'update';

  const nextRoot = {
    ...baseRoot,
    [rootKey]: {
      ...prevServers,
      [serverName]: built.entry,
    },
  };
  const mergedJson = JSON.stringify(nextRoot, null, 2) + '\n';

  const diffLines = [
    `客户端格式：${built.target.label}（顶层键 \`${rootKey}\`）`,
    `变更动作：${action === 'create' ? '新建配置文件' : action === 'insert' ? `新增 ${serverName} 服务项` : action === 'update' ? `更新既有 ${serverName} 参数` : `${serverName} 已是最新，无需改动`}`,
    `无损保留其他 MCP 服务（${preservedServers.length} 项）：${preservedServers.length ? preservedServers.join(', ') : '（无其他第三方服务）'}`,
    ...(preservedTopKeys.length ? [`无损保留其他顶层配置键：${preservedTopKeys.join(', ')}`] : []),
  ];

  return {
    ok: true,
    blockedReason: '',
    clientId: built.target.id,
    clientLabel: built.target.label,
    rootKey,
    serverName,
    action,
    unchanged: action === 'unchanged',
    preservedServers,
    preservedTopKeys,
    entry: built.entry,
    mergedObject: nextRoot,
    mergedJson,
    diffSummary: diffLines.join('\n'),
  };
}

/**
 * Runs an isolated, non-destructive end-to-end MCP 2024-11-05 JSON-RPC 2.0 self-check suite:
 * 1. `initialize` handshake & protocol version check
 * 2. `tools/list` 7-tool inventory check
 * 3. `PRIV-001` confidential / locked note zero-leakage check via synthetic sentinel notes
 * 4. Path traversal (`../`) hard rejection check
 * 5. Active security policy write-gate check (`readOnlyMode` or tool disablement)
 */
export async function runMcpDiagnosticSelfCheck({
  notes = [],
  securityPolicy = defaultMcpSecurityPolicy(),
  liveSubprocessProbe = null,
} = {}) {
  const effectivePolicy = normalizeMcpSecurityPolicy(securityPolicy);
  const confidentialToken = 'PRIV001_MCP_DIAG_CONFIDENTIAL_SENTINEL_9973';
  const lockedToken = 'PRIV001_MCP_DIAG_LOCKED_CIPHERTEXT_9973';
  const publicToken = 'MCP_DIAG_PUBLIC_CANARY_2026';

  const syntheticNotes = [
    ...notes.slice(0, 12),
    {
      id: '__diag_public.md',
      name: '__diag_public.md',
      title: 'MCP自检公开哨兵笔记',
      cleanTitle: 'MCP自检公开哨兵笔记',
      stem: '__diag_public',
      relativePath: 'notes/__diag_public.md',
      folder: 'notes',
      tags: ['mcp-diag'],
      metadata: { title: 'MCP自检公开哨兵笔记', privacy: 'public' },
      source: `---\ntitle: MCP自检公开哨兵笔记\nprivacy: public\n---\n\n这是公开可读哨兵词：${publicToken}\n`,
    },
    {
      id: '__diag_confidential.md',
      name: '__diag_confidential.md',
      title: 'MCP自检机密隔离哨兵',
      cleanTitle: 'MCP自检机密隔离哨兵',
      stem: '__diag_confidential',
      relativePath: 'notes/__diag_confidential.md',
      folder: 'notes',
      tags: ['secret'],
      metadata: { title: 'MCP自检机密隔离哨兵', privacy: 'confidential' },
      source: `---\ntitle: MCP自检机密隔离哨兵\nprivacy: confidential\n---\n\n绝密内容不可外泄：${confidentialToken}\n`,
    },
    {
      id: '__diag_locked.md',
      name: '__diag_locked.md',
      title: 'MCP自检加密锁止哨兵',
      cleanTitle: 'MCP自检加密锁止哨兵',
      stem: '__diag_locked',
      relativePath: 'notes/__diag_locked.md',
      folder: 'notes',
      tags: ['locked'],
      metadata: { title: 'MCP自检加密锁止哨兵', privacy: 'locked' },
      source: `---\ntitle: MCP自检加密锁止哨兵\nprivacy: locked\n---\n\nAES-256-GCM 密文哨兵：${lockedToken}\n`,
    },
  ];

  // Probe policy widens whitelist solely in memory if user restricted folders away from `notes`,
  // while keeping user's readOnlyMode/cloudStrictMode intact for policy reporting.
  const diagPolicy = {
    ...effectivePolicy,
    enabledTools: { ...effectivePolicy.enabledTools, inkloom_search_notes: true, inkloom_read_note: true },
    allowedFolders: [],
  };

  const adapter = {
    readOnly: true,
    securityPolicy: diagPolicy,
    listNotes: async () => syntheticNotes,
    createNote: async () => ({ simulated: true }),
    updateNote: async () => ({ simulated: true }),
  };

  const checks = [];

  // 1. initialize
  const initResp = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: INKLOOM_MCP_PROTOCOL_VERSION } },
    adapter,
  );
  const initOk = initResp?.result?.protocolVersion === INKLOOM_MCP_PROTOCOL_VERSION && Boolean(initResp?.result?.serverInfo?.name);
  checks.push({
    id: 'rpc-initialize',
    label: `JSON-RPC 2.0 initialize 握手（协议 ${INKLOOM_MCP_PROTOCOL_VERSION}）`,
    passed: initOk,
    detail: initOk ? `${initResp.result.serverInfo.name} v${initResp.result.serverInfo.version}` : '握手响应异常',
  });

  // 2. tools/list
  const listResp = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, adapter);
  const returnedTools = Array.isArray(listResp?.result?.tools) ? listResp.result.tools : [];
  const listOk = returnedTools.length === EXTERNAL_MCP_TOOLS_SPEC.length;
  checks.push({
    id: 'rpc-tools-list',
    label: `标准工具清单枚举（${returnedTools.length}/${EXTERNAL_MCP_TOOLS_SPEC.length} 项）`,
    passed: listOk,
    detail: returnedTools.map(t => t.name).join(', '),
  });

  // 3. PRIV-001 zero-leakage check
  const searchConfResp = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'inkloom_search_notes', arguments: { query: 'PRIV001_MCP_DIAG', limit: 10 } } },
    adapter,
  );
  const readConfResp = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'inkloom_read_note', arguments: { titleOrPath: 'notes/__diag_confidential.md' } } },
    adapter,
  );
  const searchPubResp = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'inkloom_search_notes', arguments: { query: publicToken, limit: 5 } } },
    adapter,
  );
  const serializedConf = JSON.stringify({ searchConfResp, readConfResp });
  const serializedPub = JSON.stringify(searchPubResp);
  const privZeroLeak =
    !serializedConf.includes(confidentialToken) &&
    !serializedConf.includes(lockedToken) &&
    Boolean(readConfResp?.result?.isError) &&
    serializedPub.includes(publicToken);
  checks.push({
    id: 'priv-001-isolation',
    label: 'PRIV-001 三态隐私与机密/锁止笔记零外泄门禁',
    passed: privZeroLeak,
    detail: privZeroLeak ? '公开哨兵正常命中；confidential 与 locked 哨兵检索/直读 100% 阻断' : '检测到隐私过滤异常',
  });

  // 4. Path traversal hard block
  const traversalResp = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'inkloom_read_note', arguments: { titleOrPath: '../../Windows/win.ini' } } },
    adapter,
  );
  const traversalBlocked = Boolean(traversalResp?.result?.isError || traversalResp?.error);
  checks.push({
    id: 'sandbox-path-boundary',
    label: '知识库目录越界与 .. 路径穿越硬拦截',
    passed: traversalBlocked,
    detail: traversalBlocked ? '越界路径已被 validateMcpVaultRelativePath 拦截' : '越界路径未被拦截',
  });

  // 5. Read-only hard block verification
  const strictReadOnlyAdapter = {
    ...adapter,
    securityPolicy: { ...effectivePolicy, readOnlyMode: true },
  };
  const writeAttempt = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'inkloom_create_note', arguments: { title: '越权写入探测', content: 'test' } } },
    strictReadOnlyAdapter,
  );
  const writeBlocked = Boolean(writeAttempt?.result?.isError);
  checks.push({
    id: 'readonly-write-gate',
    label: 'readOnlyMode 写操作硬拦截门禁',
    passed: writeBlocked,
    detail: writeBlocked ? `当前用户策略：${effectivePolicy.readOnlyMode ? '常驻只读开启' : '按工具开关放行（只读开关随时生效）'}` : '只读拦截未触发',
  });

  // 6. Optional live host / subprocess probe status (honestly distinguishes browser vs desktop)
  if (liveSubprocessProbe && typeof liveSubprocessProbe === 'object') {
    const subOk = Boolean(liveSubprocessProbe.passed);
    checks.push({
      id: 'host-stdio-loopback',
      label: '桌面端 Stdio 子进程 / 策略落盘回环实测',
      passed: subOk,
      detail: String(liveSubprocessProbe.detail || (subOk ? '桌面端策略文件与 Stdio 服务端脚本就绪' : '未通过桌面回环检查')),
    });
  } else {
    checks.push({
      id: 'host-stdio-loopback',
      label: '宿主运行模式边界说明',
      passed: true,
      detail: '当前为内存协议引擎实测；外部商业客户端（Claude/Cursor/VS Code）进程连接取决于用户本机安装与 Node.js 环境',
    });
  }

  const passed = checks.every(c => c.passed);
  return {
    passed,
    protocolVersion: INKLOOM_MCP_PROTOCOL_VERSION,
    checkedAt: new Date().toISOString(),
    activeReadOnly: Boolean(effectivePolicy.readOnlyMode),
    allowedFolders: effectivePolicy.allowedFolders || [],
    checks,
  };
}

export function formatMcpDiagnosticMarkdown(report, mergePreview = null) {
  if (!report) return '';
  const lines = [
    '## 🩺 外部 MCP 协议握手与安全沙箱自检单 (`ITER-09 · AI-007`)',
    '',
    `- **综合结论**：${report.passed ? '✅ 全部自检项通过' : '⚠️ 存在未通过自检项'}（协议版本 \`${report.protocolVersion}\`）`,
    `- **当前写入策略**：${report.activeReadOnly ? '🔒 只读硬拦截开启 (`readOnlyMode=true`)' : '🔓 允许已勾选工具写入'} · 目录白名单：\`${report.allowedFolders?.length ? report.allowedFolders.join(', ') : '全库开放'}\``,
    '',
    '| 自检维度 | 状态 | 实测证据摘要 |',
    '| --- | --- | --- |',
    ...report.checks.map(c => `| ${c.label} | ${c.passed ? '✅ 通过' : '⛔ 失败'} | ${String(c.detail || '').replace(/\|/g, '\\|')} |`),
  ];
  if (mergePreview) {
    lines.push(
      '',
      '### 🧩 客户端配置文件无损合并预览 (Dry-Run)',
      '',
      mergePreview.ok
        ? '```text\n' + mergePreview.diffSummary + '\n```'
        : `> [!WARNING] 已阻断合并\n> ${mergePreview.blockedReason}`,
    );
  }
  return lines.join('\n');
}

/**
 * Evaluates raw environment facts from Browser or Windows Desktop `oneNoteProbeEnvironment`
 * into an honest, structured OneNote migration diagnostic report.
 * NEVER fabricates live COM readiness when OneNote Desktop COM is absent.
 */
export function evaluateOneNoteEnvironmentProbe(rawProbe = {}, { desktop = false, loadedPackageSummary = null } = {}) {
  const isDesktop = Boolean(desktop && rawProbe && rawProbe.platform === 'win32');
  const registeredProgIds = Array.isArray(rawProbe?.registeredProgIds) ? rawProbe.registeredProgIds.filter(Boolean) : [];
  const clsidRegistered = Boolean(rawProbe?.clsidRegistered);
  const runningProcesses = Array.isArray(rawProbe?.runningProcesses) ? rawProbe.runningProcesses.filter(Boolean) : [];
  const localCacheDetected = Boolean(rawProbe?.localCacheDetected);
  const comCallable = Boolean(isDesktop && rawProbe?.comCallable);
  const notebookCount = Number.isFinite(Number(rawProbe?.notebookCount)) ? Number(rawProbe.notebookCount) : 0;

  let mode = 'browser-export-only';
  let headline = '浏览器沙箱模式 · 仅支持导出包离线预览（不可直连桌面 COM 或写入正式库）';
  let recommendation = '如需直接写入本地知识库或扫描本机 OneNote，请打开 Windows 桌面版 Inkloom.exe，或选择导出的 .zip / .xml / .mht 文件核对预览。';

  if (isDesktop) {
    if (comCallable) {
      mode = 'desktop-live-com-ready';
      headline = `已检测到本机桌面 OneNote COM 接口就绪（ProgID: ${registeredProgIds[0] || 'OneNote.Application'}${notebookCount > 0 ? ` · 可读 ${notebookCount} 本笔记本` : ''}）`;
      recommendation = '可直接点击「连接桌面 OneNote」读取实时笔记本层级，或使用「选择导出文件或压缩包」离线迁入。';
    } else if (registeredProgIds.length > 0 || clsidRegistered) {
      mode = 'desktop-com-registered-inactive';
      headline = `检测到注册表存在 OneNote COM 项（${registeredProgIds.join(', ') || 'CLSID 已登记'}），但当前 COM 实例未能返回活动笔记本`;
      recommendation = runningProcesses.length
        ? 'OneNote 进程正在运行但未响应 GetHierarchy（常见于权限级别不一致或仅安装了 UWP 壳）；建议在 OneNote 中导出为 .zip / 单文件包后通过右侧按钮高保真迁入。'
        : '请先启动桌面版 OneNote 2016 / Microsoft 365 并打开目标笔记本后再试，或直接导入导出包（.zip / .xml / .mht）。';
    } else {
      mode = 'desktop-export-package-mode';
      headline = '当前 Windows 主机未注册桌面版 OneNote COM 组件（未安装传统桌面版 OneNote）';
      recommendation = '无需安装 OneNote 亦可完整迁入：请点击「选择导出文件或压缩包」，支持多分区 .zip、Page XML、.mht/.html、OMML 公式转 LaTeX、合并表格与 16 MiB 真字节核验。';
    }
  }

  const items = [
    {
      id: 'host-runtime',
      label: '宿主运行环境',
      status: isDesktop ? 'pass' : 'info',
      detail: isDesktop ? 'Windows WebView2 原生桌面宿主（支持资产真字节原子落盘与 SHA-256 回读核验）' : 'Web 浏览器预览环境（不支持 COM 进程通信与本地磁盘直写）',
    },
    {
      id: 'com-registry',
      label: 'OneNote COM 注册表探针 (HKCR ProgID / CLSID)',
      status: !isDesktop ? 'info' : comCallable ? 'pass' : registeredProgIds.length ? 'warn' : 'info',
      detail: !isDesktop
        ? '浏览器环境不读取系统注册表'
        : registeredProgIds.length
          ? `已注册：${registeredProgIds.join(', ')}${rawProbe.comServerPath ? `（组件路径：${rawProbe.comServerPath}）` : ''}`
          : '未发现 OneNote.Application(.16/.15/.14) 注册表项（如实报告：未安装桌面 COM 版）',
    },
    {
      id: 'onenote-process',
      label: '本机进程与本地缓存目录探针',
      status: !isDesktop ? 'info' : runningProcesses.length ? 'pass' : 'info',
      detail: !isDesktop
        ? '浏览器环境不枚举系统进程'
        : `运行中进程：${runningProcesses.length ? runningProcesses.join(', ') : '无 ONENOTE.EXE 运行'} · 本地缓存目录：${localCacheDetected ? '已存在本地缓存目录' : '未检测到本地缓存'}`,
    },
    {
      id: 'offline-package-engine',
      label: '离线导出包高保真解析与真字节门禁',
      status: 'pass',
      detail: loadedPackageSummary
        ? `当前已载入：${loadedPackageSummary}`
        : '常驻就绪（支持 .zip 多分区树、L1~L3 子页、手写墨迹 SVG、OMML 公式、合并表与 SHA-256 附件核验）',
    },
  ];

  return {
    checkedAt: rawProbe?.checkedAt || new Date().toISOString(),
    desktop: isDesktop,
    liveComAvailable: comCallable,
    mode,
    headline,
    recommendation,
    registeredProgIds,
    runningProcesses,
    localCacheDetected,
    notebookCount,
    items,
  };
}
