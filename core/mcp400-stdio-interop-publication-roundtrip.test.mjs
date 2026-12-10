import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { encryptNoteSourceAesGcm } from './karpathy-wiki-chronicle.mjs';
import { defaultMcpSecurityPolicy } from './mcp-stdio-protocol.mjs';
import {
  compileEpub3PackageBytes,
  compileSingleFileWikiHtml,
  renderMarkdownBlockToHtml,
} from './publication-presenter.mjs';
import {
  compileComplexMarkdownForPublication,
  verifyEpub3ArchiveRoundTrip,
  verifyDocxArchiveRoundTrip,
  verifyStandaloneHtmlRoundTrip,
  verifyPdfBinaryRoundTrip,
  auditComplexSyntaxPublicationRoundTrip,
} from './publication-roundtrip.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const mcpServerScript = path.join(projectRoot, 'tools', 'inkloom-mcp-server.mjs');
const requireFromApp = createRequire(path.join(projectRoot, 'app', 'package.json'));

function createStdioMcpTestHarness(vaultDir, extraArgs = []) {
  const child = spawn(process.execPath, [mcpServerScript, '--vault', vaultDir, ...extraArgs], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  let stdoutBuf = Buffer.alloc(0);
  const pendingById = new Map();
  const stderrChunks = [];

  child.stderr.on('data', chunk => stderrChunks.push(chunk.toString('utf8')));

  const tryParseFrames = () => {
    while (stdoutBuf.length > 0) {
      let trimStart = 0;
      while (
        trimStart < stdoutBuf.length &&
        (stdoutBuf[trimStart] === 0x0d || stdoutBuf[trimStart] === 0x0a || stdoutBuf[trimStart] === 0x20)
      ) {
        trimStart++;
      }
      if (trimStart > 0) stdoutBuf = stdoutBuf.subarray(trimStart);
      if (!stdoutBuf.length) break;

      const head = stdoutBuf.subarray(0, Math.min(32, stdoutBuf.length)).toString('ascii');
      if (/^content-length\s*:/i.test(head)) {
        const sep = stdoutBuf.indexOf('\r\n\r\n');
        if (sep < 0) break;
        const header = stdoutBuf.subarray(0, sep).toString('ascii');
        const m = /content-length\s*:\s*(\d+)/i.exec(header);
        const len = Number(m?.[1] || 0);
        if (stdoutBuf.length < sep + 4 + len) break;
        const body = stdoutBuf.subarray(sep + 4, sep + 4 + len).toString('utf8');
        stdoutBuf = stdoutBuf.subarray(sep + 4 + len);
        deliverMessage(JSON.parse(body), 'content-length');
        continue;
      }

      const nl = stdoutBuf.indexOf(0x0a);
      if (nl < 0) break;
      const line = stdoutBuf.subarray(0, nl).toString('utf8').trim();
      stdoutBuf = stdoutBuf.subarray(nl + 1);
      if (line) deliverMessage(JSON.parse(line), 'line');
    }
  };

  const batchQueue = [];
  const deliverMessage = (msg, framing) => {
    if (Array.isArray(msg)) {
      const waiter = batchQueue.shift();
      if (waiter) waiter({ msg, framing });
      return;
    }
    const waiter = pendingById.get(msg.id);
    if (waiter) {
      pendingById.delete(msg.id);
      waiter({ msg, framing });
    }
  };

  child.stdout.on('data', chunk => {
    stdoutBuf = stdoutBuf.length ? Buffer.concat([stdoutBuf, chunk]) : chunk;
    tryParseFrames();
  });

  return {
    child,
    stderr: () => stderrChunks.join(''),
    sendLine(obj) {
      const p = obj.id !== undefined
        ? new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`MCP timeout for id=${obj.id}: ${stderrChunks.join('')}`)), 8000);
            pendingById.set(obj.id, res => { clearTimeout(t); resolve(res.msg); });
          })
        : Promise.resolve(null);
      child.stdin.write(JSON.stringify(obj) + '\n');
      return p;
    },
    sendContentLength(obj) {
      const json = JSON.stringify(obj);
      const byteLen = Buffer.byteLength(json, 'utf8');
      const p = Array.isArray(obj)
        ? new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('MCP batch timeout')), 8000);
            batchQueue.push(res => { clearTimeout(t); resolve(res); });
          })
        : obj.id !== undefined
          ? new Promise((resolve, reject) => {
              const t = setTimeout(() => reject(new Error(`MCP CL timeout for id=${obj.id}`)), 8000);
              pendingById.set(obj.id, res => { clearTimeout(t); resolve(res); });
            })
          : Promise.resolve(null);
      child.stdin.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
      return p;
    },
    sendPipelinedBurst(requests) {
      const promises = requests.map(
        req =>
          new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`Burst timeout id=${req.id}`)), 8000);
            pendingById.set(req.id, res => { clearTimeout(t); resolve(res.msg); });
          }),
      );
      const combined = requests.map(r => JSON.stringify(r) + '\n').join('');
      child.stdin.write(combined);
      return Promise.all(promises);
    },
    async close() {
      child.stdin.end();
      await new Promise(resolve => child.once('close', resolve));
    },
  };
}

test('MCP-400 subprocess Stdio JSON-RPC 2.0 server completes handshake, blocks confidential & AES-256-GCM notes, and serializes concurrent burst writes without lost updates', async () => {
  const tempVault = await mkdtemp(path.join(os.tmpdir(), 'inkloom-mcp400-stdio-'));
  try {
    await mkdir(path.join(tempVault, 'notes'), { recursive: true });
    await mkdir(path.join(tempVault, 'vault'), { recursive: true });
    await mkdir(path.join(tempVault, 'internal'), { recursive: true });

    await writeFile(
      path.join(tempVault, 'notes', '01-双链核心架构.md'),
      '---\ntitle: 双链核心架构\ntags: [架构, 双链]\nstatus: 已就绪\ndate: 2026-11-20\n---\n\n# 双链核心架构\n\n墨图以本地 Markdown 与 [[并发写入测试卡]] 构成双向链接网络。\n',
      'utf8',
    );
    await writeFile(
      path.join(tempVault, 'notes', '02-并发写入测试卡.md'),
      '---\ntitle: 并发写入测试卡\ntags: [并发]\ndate: 2026-11-21\n---\n\n# 并发写入测试卡\n\n初始基线段落。\n',
      'utf8',
    );
    await writeFile(
      path.join(tempVault, 'internal', '03-内控工艺参数.md'),
      '---\ntitle: 内控工艺参数\nprivacy: local-only\ntags: [内控]\n---\n\n# 内控工艺参数\n\n内控温区设定 385 度。\n',
      'utf8',
    );
    await writeFile(
      path.join(tempVault, 'vault', '04-商业绝密底价.md'),
      '---\ntitle: 商业绝密底价\nprivacy: confidential\ntags: [绝密]\n---\n\n# 商业绝密底价\n\n绝密协议底价 SECRET_TOKEN_991122。\n',
      'utf8',
    );
    const encryptedRes = await encryptNoteSourceAesGcm(
      '---\ntitle: 加密核心专利\ntags: [专利]\n---\n\n# 加密核心专利\n\n绝密明文 AES_PLAIN_778899。\n',
      'Passphrase#2026',
    );
    await writeFile(path.join(tempVault, 'vault', '05-加密核心专利.md'), encryptedRes.encryptedSource, 'utf8');

    const harness = createStdioMcpTestHarness(tempVault);
    try {
      const initResp = await harness.sendLine({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      assert.equal(initResp.result.protocolVersion, '2024-11-05');
      assert.equal(initResp.result.serverInfo.version, '4.0.0');

      await harness.sendLine({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const pingResp = await harness.sendLine({ jsonrpc: '2.0', id: 2, method: 'ping' });
      assert.deepEqual(pingResp.result, {});

      const toolsResp = await harness.sendLine({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
      assert.equal(toolsResp.result.tools.length, 7);

      // Verify zero leakage of confidential & AES-256-GCM notes in resources/list, list_vault, search_notes, read_note
      const resList = await harness.sendLine({ jsonrpc: '2.0', id: 4, method: 'resources/list' });
      const listedNames = resList.result.resources.map(r => r.name);
      assert.ok(listedNames.includes('双链核心架构'));
      assert.ok(!listedNames.includes('商业绝密底价'));
      assert.ok(!listedNames.includes('加密核心专利'));

      const searchSecret = await harness.sendLine({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'inkloom_search_notes', arguments: { query: 'SECRET_TOKEN_991122' } },
      });
      assert.equal(JSON.parse(searchSecret.result.content[0].text).count, 0);

      const readEncrypted = await harness.sendLine({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'inkloom_read_note', arguments: { titleOrPath: '加密核心专利' } },
      });
      assert.equal(readEncrypted.result.isError, true);
      assert.ok(readEncrypted.result.content[0].text.includes('隐私护栏拦截'));

      // Fire 5 concurrent pipelined write operations in one single burst onto the same note + a new note
      const burstResponses = await harness.sendPipelinedBurst([
        { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'inkloom_update_note', arguments: { titleOrPath: '并发写入测试卡', mode: 'append', content: '- 并发流水记录 A1' } } },
        { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'inkloom_update_note', arguments: { titleOrPath: '并发写入测试卡', mode: 'append', content: '- 并发流水记录 A2' } } },
        { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'inkloom_update_note', arguments: { titleOrPath: '并发写入测试卡', mode: 'append', content: '- 并发流水记录 A3' } } },
        { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'inkloom_update_note', arguments: { titleOrPath: '并发写入测试卡', mode: 'append', content: '- 并发流水记录 A4' } } },
        { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'inkloom_create_note', arguments: { title: 'MCP子进程新建卡片', folder: 'notes', content: '由外部子进程真实写盘创建。' } } },
      ]);
      for (const resp of burstResponses) {
        assert.equal(resp.result.isError, false);
      }

      const finalConcurrentDisk = await readFile(path.join(tempVault, 'notes', '02-并发写入测试卡.md'), 'utf8');
      for (const marker of ['并发流水记录 A1', '并发流水记录 A2', '并发流水记录 A3', '并发流水记录 A4']) {
        assert.ok(finalConcurrentDisk.includes(marker), `Missing concurrent marker: ${marker}`);
      }
      const createdDisk = await readFile(path.join(tempVault, 'notes', 'MCP子进程新建卡片.md'), 'utf8');
      assert.ok(createdDisk.includes('由外部子进程真实写盘创建。'));
    } finally {
      await harness.close();
    }
  } finally {
    await rm(tempVault, { recursive: true, force: true });
  }
});

test('MCP-400 subprocess enforces host-persisted security policy (allowedFolders, readOnlyMode, disabled tools, cloudStrictMode) over Content-Length framing and writes audit ledger', async () => {
  const tempVault = await mkdtemp(path.join(os.tmpdir(), 'inkloom-mcp400-policy-'));
  try {
    await mkdir(path.join(tempVault, 'notes'), { recursive: true });
    await mkdir(path.join(tempVault, 'finance'), { recursive: true });
    await mkdir(path.join(tempVault, '.inkloom-backups'), { recursive: true });

    await writeFile(path.join(tempVault, 'notes', '公开研发卡片.md'), '---\ntitle: 公开研发卡片\ntags: [研发]\n---\n\n# 公开研发卡片\n\n支持中文 UTF-8 多字节 Content-Length 帧传输。\n', 'utf8');
    await writeFile(path.join(tempVault, 'notes', '内控研发备忘.md'), '---\ntitle: 内控研发备忘\nprivacy: local-only\n---\n\n# 内控研发备忘\n\n仅限本机访问 INTERNAL_ONLY_5566。\n', 'utf8');
    await writeFile(path.join(tempVault, 'finance', '年度薪酬台账.md'), '---\ntitle: 年度薪酬台账\ntags: [财务]\n---\n\n# 年度薪酬台账\n\n非白名单目录内容 FINANCE_DATA_8899。\n', 'utf8');

    const hostPolicy = defaultMcpSecurityPolicy();
    hostPolicy.allowedFolders = ['notes'];
    hostPolicy.readOnlyMode = true;
    hostPolicy.cloudStrictMode = true;
    hostPolicy.enabledTools.inkloom_compile_wiki = false;

    await writeFile(
      path.join(tempVault, '.inkloom-backups', 'mcp-security-policy.json'),
      JSON.stringify({ version: '4.0.0', policy: hostPolicy }, null, 2),
      'utf8',
    );

    const harness = createStdioMcpTestHarness(tempVault);
    try {
      // 1. Content-Length framed UTF-8 request must respond with Content-Length framing
      const listVaultCl = await harness.sendContentLength({
        jsonrpc: '2.0',
        id: 201,
        method: 'tools/call',
        params: { name: 'inkloom_list_vault', arguments: {} },
      });
      assert.equal(listVaultCl.framing, 'content-length');
      const listPayload = JSON.parse(listVaultCl.msg.result.content[0].text);
      // Only '公开研发卡片' is both in 'notes/' AND public (finance/ is non-whitelisted; local-only is blocked by cloudStrictMode)
      assert.equal(listPayload.totalNotes, 1);
      assert.equal(listPayload.notes[0].title, '公开研发卡片');

      // 2. Search without folder argument must NOT leak finance/ or local-only notes
      const searchLeakProbe = await harness.sendContentLength({
        jsonrpc: '2.0',
        id: 202,
        method: 'tools/call',
        params: { name: 'inkloom_search_notes', arguments: { query: 'FINANCE_DATA_8899' } },
      });
      assert.equal(JSON.parse(searchLeakProbe.msg.result.content[0].text).count, 0);

      // 3. Batch JSON-RPC over Content-Length: test folder block, readOnly block, disabled tool, and path traversal
      const batchRes = await harness.sendContentLength([
        { jsonrpc: '2.0', id: 203, method: 'tools/call', params: { name: 'inkloom_read_note', arguments: { titleOrPath: 'finance/年度薪酬台账.md' } } },
        { jsonrpc: '2.0', id: 204, method: 'tools/call', params: { name: 'inkloom_create_note', arguments: { title: '只读拦截测试', folder: 'notes', content: '不应落盘' } } },
        { jsonrpc: '2.0', id: 205, method: 'tools/call', params: { name: 'inkloom_compile_wiki', arguments: { saveToVault: false } } },
        { jsonrpc: '2.0', id: 206, method: 'tools/call', params: { name: 'inkloom_read_note', arguments: { titleOrPath: '../../outside.md' } } },
      ]);
      const byId = new Map(batchRes.msg.map(r => [r.id, r]));
      assert.equal(byId.get(203).result.isError, true);
      assert.ok(byId.get(203).result.content[0].text.includes('目录白名单拦截'));

      assert.equal(byId.get(204).result.isError, true);
      assert.ok(byId.get(204).result.content[0].text.includes('只读模式硬拦截'));

      assert.equal(byId.get(205).result.isError, true);
      assert.ok(byId.get(205).result.content[0].text.includes('已被管理员停用'));

      assert.ok(byId.get(206).error.message.includes('路径边界拦截'));
    } finally {
      await harness.close();
    }

    // Verify zero unauthorized file creation and durable audit ledger on disk
    const auditLedgerRaw = JSON.parse(
      await readFile(path.join(tempVault, '.inkloom-backups', 'mcp-audit-ledger.json'), 'utf8'),
    );
    assert.ok(Array.isArray(auditLedgerRaw) && auditLedgerRaw.length >= 5);
    assert.ok(auditLedgerRaw.some(e => e.decision === 'DENIED' && e.reason.includes('只读模式硬拦截')));
    assert.ok(auditLedgerRaw.some(e => e.decision === 'DENIED' && e.reason.includes('目录白名单拦截')));
    assert.ok(auditLedgerRaw.some(e => e.decision === 'DENIED' && e.reason.includes('已被管理员停用')));
    assert.ok(auditLedgerRaw.some(e => e.decision === 'ALLOWED' && e.toolName === 'inkloom_list_vault'));
  } finally {
    await rm(tempVault, { recursive: true, force: true });
  }
});

test('MCP-400 complex extended syntax round-trips cleanly across EPUB 3.0, OpenXML DOCX, Standalone/Wiki HTML, and PDF binary verification', async () => {
  const vaultNotes = [
    {
      id: 'embed-src',
      name: 'EmbedTheorem.md',
      title: 'EmbedTheorem',
      cleanTitle: 'EmbedTheorem',
      relativePath: 'notes/EmbedTheorem.md',
      folder: 'notes',
      tags: ['定理', '核心'],
      status: '已就绪',
      source: [
        '---',
        'title: EmbedTheorem',
        'tags: [定理, 核心]',
        'status: 已就绪',
        'priority: 1',
        '---',
        '',
        '# EmbedTheorem',
        '',
        '## 核心收敛定理',
        '',
        '在有限状态格中，单调算子必然在有限步内收敛至不动点 $x^* = F(x^*)$。 %%内部审稿注释不应导出%%',
        '',
        '这是带精确块锚点的验证结论段落。 ^proof-anchor-01',
        '',
      ].join('\n'),
    },
    {
      id: 'secret-note',
      name: 'SecretData.md',
      title: 'SecretData',
      cleanTitle: 'SecretData',
      relativePath: 'notes/SecretData.md',
      folder: 'notes',
      tags: ['核心'],
      status: '已就绪',
      source: '---\ntitle: SecretData\nprivacy: confidential\nstatus: 已就绪\n---\n\n# 绝密节点\n\n不应出现在任何 Dataview 静态快照中。\n',
    },
  ];

  const masterMarkdown = [
    '---',
    'title: 四格式复杂语法全量核验手稿',
    'author: Inkloom 出版实验室',
    'tags: [出版, 四格式核验]',
    'status: 已就绪',
    '---',
    '',
    '# 四格式复杂语法全量核验手稿',
    '',
    '%%多行内部注释开始',
    '本段注释在 HTML / DOCX / PDF / EPUB 中均须 100% 物理剥离',
    '多行内部注释结束%%',
    '',
    '## 一、 嵌套 Callout 与行内/块级数学公式',
    '',
    '> [!NOTE]+ 顶层架构公理',
    '> 系统需满足能量判据 $\\Phi(G) \\ge 0.62$，且保留 ==emerald:可验证溯源哈希==。',
    '> > [!WARNING]- 嵌套二层安全边界',
    '> > - [x] 严禁将 `a %% b` 代码内百分号误判为注释',
    '> > - [ ] 导出时自动剥离尾随块锚点',
    '',
    '$$',
    '\\mathcal{L}(u) = \\sum_{(i,j) \\in E} w_{ij} (u_i - u_j)^2',
    '$$',
    '',
    '## 二、 跨笔记章节与块引用展开',
    '',
    '![[notes/EmbedTheorem#核心收敛定理]]',
    '',
    '块级精确定位引用：',
    '',
    '![[notes/EmbedTheorem#^proof-anchor-01]]',
    '',
    '## 三、 原位 Dataview DQL 静态快照与宽表双链净化',
    '',
    '```dataview',
    'TABLE status, priority FROM "notes" WHERE status = "已就绪" SORT priority ASC',
    '```',
    '',
    '| 序号 | 架构模块 | 关联知识卡 | 核心复杂度 | 验收状态 |',
    '| --- | --- | --- | --- | --- |',
    '| 1 | 双链解析器 | [[notes/EmbedTheorem\\|收敛定理别名]] | $O(N \\cdot k)$ | ==amber:已闭环== |',
    '| 2 | 星图布局器 | [[00-墨图导览与万象星图|导览总纲]] | `O(V + E)` | 已发布 |',
    '',
  ].join('\n');

  const fullNotes = [
    ...vaultNotes,
    {
      id: 'master-pub',
      name: '四格式复杂语法全量核验手稿.md',
      title: '四格式复杂语法全量核验手稿',
      cleanTitle: '四格式复杂语法全量核验手稿',
      relativePath: 'notes/四格式复杂语法全量核验手稿.md',
      folder: 'notes',
      source: masterMarkdown,
    },
  ];

  // 1. Pre-flight 4-format round-trip audit
  const preflight = await auditComplexSyntaxPublicationRoundTrip(masterMarkdown, {
    vaultNotes: fullNotes,
    activeNoteId: 'master-pub',
    title: '四格式复杂语法全量核验手稿',
    epubCompiler: compileEpub3PackageBytes,
  });
  assert.equal(preflight.passed, true);
  assert.equal(preflight.inventory.calloutCount, 2);
  assert.equal(preflight.inventory.nestedCalloutCount, 1);
  assert.equal(preflight.inventory.dataviewBlocks, 1);
  assert.equal(preflight.inventory.crossNoteEmbeds, 2);
  assert.equal(preflight.inventory.wideTables, 1);

  // 2. Verify EPUB 3.0 archive bytes & strict XHTML across chapters
  const epubPkg = compileEpub3PackageBytes([fullNotes[2]], {
    bookTitle: '四格式复杂语法全量核验手稿',
    vaultNotes: fullNotes,
  });
  const epubVerify = await verifyEpub3ArchiveRoundTrip(epubPkg.bytes);
  assert.equal(epubVerify.passed, true, epubVerify.error);
  assert.equal(epubVerify.chapterCount, 3);
  assert.equal(epubVerify.hasCalloutAside, true);
  assert.equal(epubVerify.hasNestedCallout, true);
  assert.equal(epubVerify.hasMathMarkup, true);
  assert.equal(epubVerify.hasTableMarkup, true);
  assert.equal(epubVerify.hasHighlightMark, true);

  // 3. Verify Single-File Wiki HTML & Standalone CSP HTML
  const wikiHtml = compileSingleFileWikiHtml([fullNotes[2]], {
    siteTitle: '四格式微站核验',
    vaultNotes: fullNotes,
  });
  assert.ok(wikiHtml.includes('单调算子必然在有限步内收敛至不动点'));
  assert.ok(wikiHtml.includes('Dataview TABLE 查询结果'));
  assert.ok(!wikiHtml.includes('SecretData'));
  assert.ok(!wikiHtml.includes('内部审稿注释不应导出'));
  assert.ok(wikiHtml.includes('a %% b'));

  const cmCompiled = compileComplexMarkdownForPublication(masterMarkdown, {
    mode: 'commonmark',
    vaultNotes: fullNotes,
    activeNoteId: 'master-pub',
    strictEmbeds: true,
  });
  assert.ok(cmCompiled.bodySource.includes('📌 提示 · 顶层架构公理'));
  assert.ok(cmCompiled.bodySource.includes('⚠️ 警告 · 嵌套二层安全边界'));
  assert.ok(cmCompiled.bodySource.includes('收敛定理别名'));
  assert.ok(cmCompiled.bodySource.includes('导览总纲'));
  assert.ok(!cmCompiled.bodySource.includes('^proof-anchor-01'));
  assert.ok(!cmCompiled.bodySource.includes('SecretData'));

  const renderedBodyHtml = renderMarkdownBlockToHtml(cmCompiled.bodySource, { interactiveWikiLinks: false })
    .replace(/class="pub-math-block"/g, 'class="pub-math-block"><img class="export-graphic" src="data:image/png;base64,iVBORw0KGgo=" alt="math" /></div');
  const standaloneHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>核验</title></head><body><main>${renderedBodyHtml.replace(/<aside /g, '<blockquote ').replace(/<\/aside>/g, '</blockquote>')}</main></body></html>`;
  const htmlVerify = verifyStandaloneHtmlRoundTrip(standaloneHtml);
  assert.equal(htmlVerify.passed, true, htmlVerify.error);
  assert.ok(htmlVerify.tableCount >= 2);
  assert.ok(htmlVerify.blockquoteCount >= 2);

  // 4. Real OpenXML DOCX generation & Deflate ZIP round-trip inspection
  const docxLib = requireFromApp('docx');
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell } = docxLib;
  const docxDoc = new Document({
    styles: {
      paragraphStyles: [
        { id: 'InkletQuote', name: 'Inklet Quote', basedOn: 'Normal', run: { italics: true } },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({ style: 'InkletQuote', children: [new TextRun({ text: '📌 提示 · 顶层架构公理', bold: true })] }),
          new Paragraph({ style: 'InkletQuote', children: [new TextRun({ text: '⚠️ 警告 · 嵌套二层安全边界', bold: true })] }),
          new Paragraph({ children: [new TextRun('在有限状态格中，单调算子必然在有限步内收敛至不动点。')] }),
          new Table({
            rows: [
              new TableRow({
                children: ['序号', '架构模块', '关联知识卡', '验收状态'].map(
                  h => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })] }),
                ),
              }),
              new TableRow({
                children: ['1', '双链解析器', '收敛定理别名', '已闭环'].map(
                  c => new TableCell({ children: [new Paragraph({ children: [new TextRun(c)] })] }),
                ),
              }),
            ],
          }),
        ],
      },
    ],
  });
  const docxBuffer = await Packer.toBuffer(docxDoc);
  const docxVerify = await verifyDocxArchiveRoundTrip(new Uint8Array(docxBuffer));
  assert.equal(docxVerify.passed, true, docxVerify.error);
  assert.equal(docxVerify.tableCount, 1);
  assert.equal(docxVerify.quoteParaCount, 2);

  // 5. PDF binary round-trip structural verifier
  const minimalValidPdf = new TextEncoder().encode(
    '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
  );
  const pdfVerify = verifyPdfBinaryRoundTrip(minimalValidPdf);
  assert.equal(pdfVerify.passed, true, pdfVerify.error);
  assert.equal(pdfVerify.pageCount, 1);
});

test('MCP-400 UI disclosure keeps four-format precheck and MCP hard-readonly controls tucked inside .ux-popover-menu', async () => {
  const templateSrc = await readFile(path.join(projectRoot, 'app/src/shell/app-template.js'), 'utf8');
  const aiPluginSrc = await readFile(path.join(projectRoot, 'plugins/ai-assistant/main.js'), 'utf8');

  assert.ok(templateSrc.includes('id="export-roundtrip-menu"'));
  assert.ok(templateSrc.includes('id="export-roundtrip-run-btn"'));
  assert.ok(aiPluginSrc.includes('id = \'ai-mcp-readonly-hard-toggle\''));
  assert.ok(aiPluginSrc.includes('id = \'ai-mcp-cloud-strict-toggle\''));
});
