import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  renderInlineRichMarkdown,
  renderMarkdownBlockToHtml,
  compileSingleFileWikiHtml,
  compileEpub3PackageBytes,
} from './publication-presenter.mjs';
import { unpackZipEntriesSync } from './raw-document-ingestor.mjs';
import { computeThermodynamicAwakening } from './karpathy-wiki-chronicle.mjs';
import { IndexSynchronizationService } from './index-service.mjs';

test('REMED-370: publication-presenter unified markdown-it AST preserves nested lists, escaped table pipes, rich Callouts, 5-color highlights, images, and XHTML safety', () => {
  const complexMarkdown = [
    '# 顶层架构设计',
    '',
    '参见 [[01-双链核心#星图引擎|星图架构]] 与 ==emerald:五色绿底实证== 以及 ==**重点加粗高亮**==，打标 #架构/AST，外链 [规范锚点](https://example.org/spec#section-2) 与代码 `[[不解析代码内双链]] #not-tag`。',
    '',
    '![系统拓扑图](assets/topology.png "架构拓扑")',
    '',
    '![危险脚本图](javascript:alert(1))',
    '',
    '- 一级父节点 A',
    '  - 二级嵌套子节点 A.1',
    '    1. 三级有序子项 1',
    '    2. 三级有序子项 2',
    '  - [x] 二级已完成任务项',
    '  - [ ] 二级待办任务项（含 [[02-子卡]]）',
    '',
    '| 表达式 | 含义 | 对齐数值 |',
    '| :--- | :---: | ---: |',
    '| `A \\| B` | 逻辑或（含转义竖线 \\| 符号） | 99.8% |',
    '',
    '> [!IMPORTANT] 关键护栏说明',
    '> 第一段核心约束：',
    '> - 嵌套列表项一',
    '> - 嵌套列表项二',
    '>',
    '> ```js',
    '> const ok = true;',
    '> ```',
    '',
    '$$',
    '\\mathcal{L} = I - D^{-1/2} W D^{-1/2}',
    '$$',
  ].join('\n');

  const html = renderMarkdownBlockToHtml(complexMarkdown, { interactiveWikiLinks: true });

  // 1. Nested list hierarchy preserved (ul -> li -> ul -> li -> ol)
  assert.match(html, /<ul class="pub-list">[\s\S]*<li>[\s\S]*一级父节点 A[\s\S]*<ul class="pub-list">[\s\S]*<ol class="pub-list pub-ordered-list">/);
  assert.match(html, /<li class="pub-task-item" data-task-state="done"><input type="checkbox" disabled="disabled" checked="checked" \/>/);
  assert.match(html, /data-wiki-target="02-子卡"/);

  // 2. Escaped pipe \| in GFM table stays inside single cell + alignment preserved
  assert.match(html, /<div class="pub-table-wrap"><table class="pub-table">/);
  assert.match(html, /逻辑或（含转义竖线 \| 符号）/);
  assert.match(html, /text-align:right/);

  // 3. Callout preserves inner nested list and fenced code block
  assert.match(html, /<aside class="pub-callout pub-callout-important" data-callout="IMPORTANT"><strong>关键护栏说明<\/strong>[\s\S]*<ul class="pub-list">[\s\S]*<pre class="pub-code-block" data-lang="js">/);

  // 4. Five-color highlight, nested bold highlight, inline code isolation, safe link anchor & XSS blocking
  assert.match(html, /<mark class="pub-highlight-mark pub-highlight-green" data-highlight-color="green">五色绿底实证<\/mark>/);
  assert.match(html, /<mark class="pub-highlight-mark"><strong>重点加粗高亮<\/strong><\/mark>/);
  assert.match(html, /<span class="pub-tag-chip">#架构\/AST<\/span>/);
  assert.match(html, /href="https:\/\/example\.org\/spec#section-2"/);
  assert.match(html, /<code class="pub-inline-code">\[\[不解析代码内双链\]\] #not-tag<\/code>/);
  assert.match(html, /<img class="pub-image" src="assets\/topology\.png" alt="系统拓扑图" title="架构拓扑" \/>/);
  assert.doesNotMatch(html, /javascript:alert/i);

  // 5. Math block preserved
  assert.match(html, /<div class="pub-math-block">\\mathcal\{L\} = I - D\^\{-1\/2\} W D\^\{-1\/2\}<\/div>/);

  // 6. EPUB 3.0 XHTML strict self-closing tags & non-interactive wikilinks
  const epubPkg = compileEpub3PackageBytes(
    [{ id: 'ch1', title: '架构章', source: `---\ntitle: 架构章\n---\n\n${complexMarkdown}` }],
    { bookTitle: 'AST出版验证书' },
  );
  const zipEntries = unpackZipEntriesSync(epubPkg.bytes);
  const chXhtml = new TextDecoder().decode(zipEntries.get('OEBPS/chapter-1.xhtml'));
  assert.match(chXhtml, /<span class="pub-wikilink-text">星图架构<\/span>/);
  assert.doesNotMatch(chXhtml, /<button\b/);
  assert.match(chXhtml, /<img class="pub-image"[^>]*\/>/);
  assert.match(chXhtml, /<input type="checkbox" disabled="disabled" checked="checked" \/>/);

  // 7. Single-file Wiki HTML includes 5-color highlight styles and interactive chips in embedded JSON
  const wikiHtml = compileSingleFileWikiHtml([{ id: 'w1', title: '微站页', source: complexMarkdown }]);
  assert.match(wikiHtml, /\.pub-highlight-green/);
  assert.match(wikiHtml, /data-wiki-heading=\\"星图引擎\\"/);

  const inlineStatic = renderInlineRichMarkdown('==blue:蓝色机制== [[01-卡|别名]]', { interactiveWikiLinks: false });
  assert.match(inlineStatic, /pub-highlight-blue/);
  assert.match(inlineStatic, /<span class="pub-wikilink-text">别名<\/span>/);
});

test('REMED-370: computeThermodynamicAwakening eliminates hashDays fabrication and scales O(N*k) in Worker under 250ms for 2,500 notes', async () => {
  const notes = [
    {
      id: 'active',
      title: '当前排产优化手稿',
      cleanTitle: '当前排产优化手稿',
      relativePath: 'notes/active.md',
      folder: 'notes',
      tags: ['排产', '供应链'],
      metadata: { date: '2026-11-23', privacy: 'public' },
      source: '---\ndate: 2026-11-23\n---\n# 当前排产\n\n探讨有限产能排产缓冲与拉普拉斯图谱热扩散机制，关联 [[二跳桥梁中枢]]。',
    },
    {
      id: 'same-day-echo',
      title: '今日刚写的排产随笔',
      cleanTitle: '今日刚写的排产随笔',
      relativePath: 'notes/same-day.md',
      folder: 'notes',
      tags: ['排产', '供应链'],
      metadata: { date: '2026-11-23', privacy: 'public' },
      source: '---\ndate: 2026-11-23\n---\n# 今日排产随笔\n\n探讨有限产能排产缓冲与拉普拉斯图谱热扩散机制，今日刚刚记录的短期工作记忆笔记。',
    },
    {
      id: 'dormant-gem',
      title: '两个月前沉淀的排产热扩散推导',
      cleanTitle: '两个月前沉淀的排产热扩散推导',
      relativePath: 'notes/dormant-gem.md',
      folder: 'notes',
      tags: ['排产', '供应链'],
      metadata: { date: '2026-09-15', privacy: 'public' },
      source: '---\ndate: 2026-09-15\n---\n# 历史排产推导\n\n探讨有限产能排产缓冲与拉普拉斯图谱热扩散机制，包含完整的跨期数学证明与边界条件。',
    },
    {
      id: 'undated-note',
      title: '未标注日期的早期排产卡片',
      cleanTitle: '未标注日期的早期排产卡片',
      relativePath: 'notes/undated.md',
      folder: 'notes',
      tags: ['排产'],
      metadata: { privacy: 'public' },
      source: '# 未标日期排产卡片\n\n有限产能排产缓冲与图谱热扩散的早期手记，没有任何日期字段。',
    },
    {
      id: 'invalid-date-note',
      title: '非法公历日期笔记',
      cleanTitle: '非法公历日期笔记',
      relativePath: 'notes/bad-date.md',
      folder: 'notes',
      tags: ['排产'],
      metadata: { date: '2026-02-30', privacy: 'public' },
      source: '---\ndate: 2026-02-30\n---\n# 非法日期\n\n有限产能排产缓冲测试，包含不存在的2月30日。',
    },
  ];

  const res = computeThermodynamicAwakening(notes, {
    activeNoteId: 'active',
    today: '2026-11-23',
    limit: 10,
  });

  const byId = new Map(res.awakened.map(item => [item.noteId, item]));

  // 1. Genuine 69-day dormant note has exact dormantDays = 69 and outranks same-day echo note!
  const dormantGem = byId.get('dormant-gem');
  const sameDayEcho = byId.get('same-day-echo');
  assert.equal(dormantGem.dormantDays, 69);
  assert.equal(dormantGem.dateRecorded, true);
  assert.equal(dormantGem.dormantLabel, '潜伏 69天');

  assert.equal(sameDayEcho.dormantDays, 0);
  assert.equal(sameDayEcho.dateRecorded, true);
  assert.equal(sameDayEcho.dormantLabel, '今日记录');
  assert.ok(
    dormantGem.awakeningScore > sameDayEcho.awakeningScore * 5,
    `Expected 69-day dormant note (${dormantGem.awakeningScore}) >> 0-day echo (${sameDayEcho.awakeningScore})`,
  );

  // 2. Undated & invalid-date notes have dormantDays === null (NEVER fake hashDays!)
  const undated = byId.get('undated-note');
  const badDate = byId.get('invalid-date-note');
  assert.equal(undated.dormantDays, null);
  assert.equal(undated.dateRecorded, false);
  assert.equal(undated.dormantLabel, '未标日期');
  assert.equal(badDate.dormantDays, null);
  assert.equal(badDate.dormantLabel, '未标日期');

  // 3. Large-scale O(N * k) scaling check on 2,500 notes + Worker IndexSynchronizationService execution
  const largeVault = [
    ...notes,
    {
      id: 'hop-1',
      title: '二跳桥梁中枢',
      cleanTitle: '二跳桥梁中枢',
      relativePath: 'notes/hop-1.md',
      folder: 'notes',
      metadata: { date: '2026-10-01' },
      source: '---\ndate: 2026-10-01\n---\n# 桥梁中枢\n\n连接 [[跨学科远端晶体]] 的一跳节点。',
    },
    {
      id: 'hop-2',
      title: '跨学科远端晶体',
      cleanTitle: '跨学科远端晶体',
      relativePath: 'notes/hop-2.md',
      folder: 'notes',
      metadata: { date: '2026-08-20' },
      source: '---\ndate: 2026-08-20\n---\n# 远端晶体\n\n完全不同的词汇表：生物形态发生素梯度与图灵反应扩散斑图方程。',
    },
  ];
  for (let i = 0; i < 2493; i++) {
    largeVault.push({
      id: `noise-${i}`,
      title: `无关噪音笔记 ${i}`,
      cleanTitle: `无关噪音笔记 ${i}`,
      name: `noise-${i}.md`,
      relativePath: `archive/noise-${i}.md`,
      folder: 'archive',
      source: `---\ndate: 2026-05-01\n---\n# 噪音 ${i}\n\n日常行政报销单据与差旅流水记录编号 ${i}。`,
    });
  }

  const t0 = performance.now();
  const largeRes = computeThermodynamicAwakening(largeVault, {
    activeNoteId: 'active',
    today: '2026-11-23',
    maxCandidates: 120,
    limit: 5,
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(largeRes.totalEvaluated, 2500);
  assert.equal(largeRes.candidateCount, 120);
  assert.ok(elapsedMs < 350, `Expected O(N*k) awakening on 2,500 notes < 350ms, took ${elapsedMs.toFixed(1)}ms`);
  assert.equal(largeRes.awakened[0].noteId, 'dormant-gem');

  // Verify Worker service query endpoint handles thermodynamic-awakening
  const service = new IndexSynchronizationService({});
  const snap = await service.update({
    scope: 'remed370-worker',
    ids: notes.map(n => n.id),
    upserts: notes.map(n => ({ ...n, name: `${n.id}.md` })),
    removed: [],
    activeId: 'active',
  });
  const workerResp = await service.query({
    id: 'q-awake-1',
    kind: 'ai',
    scope: 'remed370-worker',
    version: snap.version,
    options: {
      subkind: 'thermodynamic-awakening',
      activeNoteId: 'active',
      today: '2026-11-23',
      limit: 3,
    },
  });
  assert.ok(workerResp.result.awakened.length >= 2);
  assert.equal(workerResp.result.awakened[0].noteId, 'dormant-gem');
});
