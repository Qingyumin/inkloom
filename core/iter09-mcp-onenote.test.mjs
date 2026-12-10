import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_CLIENT_TARGETS,
  buildMcpClientServerEntry,
  mergeMcpClientConfigJson,
  runMcpDiagnosticSelfCheck,
  formatMcpDiagnosticMarkdown,
  evaluateOneNoteEnvironmentProbe,
} from './mcp-onenote-diagnostics.mjs';

test('ITER-09 / AI-007: buildMcpClientServerEntry generates valid client-specific schemas across all 5 desktop targets', () => {
  assert.equal(MCP_CLIENT_TARGETS.length, 5);
  const vscode = buildMcpClientServerEntry({
    clientId: 'vscode',
    vaultPath: 'D:\\Vaults\\Study',
    serverScriptPath: 'D:\\Inkloom\\tools\\inkloom-mcp-server.mjs',
    readOnlyMode: true,
    allowedFolders: ['notes', 'wiki'],
  });
  assert.equal(vscode.target.rootKey, 'servers');
  assert.equal(vscode.entry.type, 'stdio');
  assert.ok(vscode.entry.args.includes('D:/Vaults/Study'));
  assert.ok(vscode.entry.args.includes('--strict-readonly'));
  assert.ok(vscode.entry.args.includes('--allowed-folders'));

  const claude = buildMcpClientServerEntry({
    clientId: 'claude',
    vaultPath: 'D:\\Vaults\\Study',
  });
  assert.equal(claude.target.rootKey, 'mcpServers');
  assert.equal(claude.entry.type, undefined);

  const cursor = buildMcpClientServerEntry({
    clientId: 'cursor',
    vaultPath: 'D:\\Vaults\\Study',
    cloudStrictMode: true,
  });
  assert.equal(cursor.target.rootKey, 'mcpServers');
  assert.equal(cursor.entry.env.INKLOOM_PRIVACY_GUARD, 'cloud-strict');
});

test('ITER-09 / AI-007: mergeMcpClientConfigJson preserves existing sibling MCP servers and top-level keys without destructive overwrite', () => {
  const existingClaudeJson = JSON.stringify({
    globalShortcut: 'Ctrl+Space',
    mcpServers: {
      filesystem: {
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', 'D:/Docs'],
      },
      github: {
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
      },
    },
  }, null, 2);

  const merged = mergeMcpClientConfigJson({
    existingJsonText: existingClaudeJson,
    clientId: 'claude',
    vaultPath: 'D:/InkloomVault',
    serverScriptPath: 'D:/Inkloom/tools/inkloom-mcp-server.mjs',
    readOnlyMode: true,
  });

  assert.equal(merged.ok, true);
  assert.equal(merged.action, 'insert');
  assert.deepEqual(merged.preservedServers, ['filesystem', 'github']);
  assert.deepEqual(merged.preservedTopKeys, ['globalShortcut']);

  const parsed = JSON.parse(merged.mergedJson);
  assert.equal(parsed.globalShortcut, 'Ctrl+Space');
  assert.deepEqual(parsed.mcpServers.filesystem.args, ['-y', '@modelcontextprotocol/server-filesystem', 'D:/Docs']);
  assert.ok(parsed.mcpServers['inkloom-vault']);
  assert.ok(parsed.mcpServers['inkloom-vault'].args.includes('--strict-readonly'));

  // Idempotent re-merge should report unchanged
  const secondMerge = mergeMcpClientConfigJson({
    existingJsonText: merged.mergedJson,
    clientId: 'claude',
    vaultPath: 'D:/InkloomVault',
    serverScriptPath: 'D:/Inkloom/tools/inkloom-mcp-server.mjs',
    readOnlyMode: true,
  });
  assert.equal(secondMerge.ok, true);
  assert.equal(secondMerge.action, 'unchanged');
  assert.equal(secondMerge.unchanged, true);
});

test('ITER-09 / AI-007: mergeMcpClientConfigJson blocks malformed JSON or non-object containers to protect user files', () => {
  const broken = mergeMcpClientConfigJson({
    existingJsonText: '{ "mcpServers": { trailing-comma-broken ',
    clientId: 'cursor',
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.action, 'blocked-invalid-json');
  assert.equal(broken.mergedJson, '');

  const badContainer = mergeMcpClientConfigJson({
    existingJsonText: JSON.stringify({ servers: ['not-an-object'] }),
    clientId: 'vscode',
  });
  assert.equal(badContainer.ok, false);
  assert.equal(badContainer.action, 'blocked-invalid-container');
});

test('ITER-09 / AI-007: runMcpDiagnosticSelfCheck verifies JSON-RPC handshake, 7 tools, PRIV-001 zero leakage, path boundary, and readOnlyMode gate', async () => {
  const report = await runMcpDiagnosticSelfCheck({
    notes: [],
    securityPolicy: { readOnlyMode: true, allowedFolders: ['wiki'] },
    liveSubprocessProbe: {
      passed: true,
      detail: 'Node v22 Stdio 回环握手 12ms 通过',
    },
  });
  assert.equal(report.passed, true);
  assert.equal(report.checks.length, 6);
  for (const chk of report.checks) {
    assert.equal(chk.passed, true, `Expected ${chk.id} to pass: ${chk.detail}`);
  }
  const md = formatMcpDiagnosticMarkdown(report);
  assert.match(md, /PRIV-001/);
  assert.match(md, /Node v22 Stdio 回环握手/);
});

test('ITER-09 / ONENOTE: evaluateOneNoteEnvironmentProbe honestly distinguishes browser, unregistered desktop, inactive COM, and live COM without fabricating status', () => {
  const browserReport = evaluateOneNoteEnvironmentProbe({}, { desktop: false });
  assert.equal(browserReport.liveComAvailable, false);
  assert.equal(browserReport.mode, 'browser-export-only');
  assert.match(browserReport.headline, /浏览器沙箱模式/);

  const noComDesktop = evaluateOneNoteEnvironmentProbe(
    { platform: 'win32', registeredProgIds: [], runningProcesses: [], comCallable: false },
    { desktop: true, loadedPackageSummary: '测试包.zip（2 分区 / 5 页）' },
  );
  assert.equal(noComDesktop.liveComAvailable, false);
  assert.equal(noComDesktop.mode, 'desktop-export-package-mode');
  assert.match(noComDesktop.headline, /未注册桌面版 OneNote COM/);
  assert.match(noComDesktop.items[3].detail, /测试包\.zip/);

  const inactiveComDesktop = evaluateOneNoteEnvironmentProbe(
    { platform: 'win32', registeredProgIds: ['OneNote.Application.16'], runningProcesses: [], comCallable: false },
    { desktop: true },
  );
  assert.equal(inactiveComDesktop.liveComAvailable, false);
  assert.equal(inactiveComDesktop.mode, 'desktop-com-registered-inactive');

  const liveComDesktop = evaluateOneNoteEnvironmentProbe(
    { platform: 'win32', registeredProgIds: ['OneNote.Application.16'], runningProcesses: ['ONENOTE'], comCallable: true, notebookCount: 3 },
    { desktop: true },
  );
  assert.equal(liveComDesktop.liveComAvailable, true);
  assert.equal(liveComDesktop.mode, 'desktop-live-com-ready');
  assert.equal(liveComDesktop.notebookCount, 3);
});
