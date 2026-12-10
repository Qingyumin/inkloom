import test from 'node:test';
import assert from 'node:assert/strict';
import {
  unescapeWikiLinksInMarkdown,
  restoreMarkdownTableAlignments,
  normalizeRichMarkdownChange,
} from './vault-graph.mjs';
import { noteBlocks, ensureBlockReference, selectNoteContent } from './note-embeds.mjs';
import { scanSourceLivePreviewTokens } from './source-live-preview.mjs';
import { transformSelectedTextWithAi, buildSlashAiPrompt } from './in-place-copilot.mjs';
import {
  analyzePercolationAndTension,
  extractPreservedUserAnnotations,
} from './karpathy-wiki-chronicle.mjs';

test('REMED-430-C: RichEditor unescapes task checkboxes, table piped WikiLinks, and restores GFM column alignments', () => {
  const escaped = [
    '* \\[ \\] 待办一：核验双链 `\\[not-a-task\\]`',
    '1. \\[x\\] 已完成：同步索引 \\(\\[\\[01-双链笔记\\|卡片盒\\]\\]\\)',
    '',
    '| 主题 | 关联卡片 | 耗时 |',
    '| --- | --- | --- |',
    '| 检索 | \\[\\[02-知识检索\\|本地检索\\]\\] | 18ms |',
    '',
    '```md',
    '* \\[ \\] 代码块内保持原样 \\[\\[不转义\\|原样\\]\\]',
    '```',
  ].join('\n');

  const unescaped = unescapeWikiLinksInMarkdown(escaped);
  assert.ok(unescaped.includes('* [ ] 待办一：核验双链 `\\[not-a-task\\]`'));
  assert.ok(unescaped.includes('1. [x] 已完成：同步索引 ([[01-双链笔记|卡片盒]])') || unescaped.includes('1. [x] 已完成：同步索引 \\([[01-双链笔记|卡片盒]]\\)'));
  assert.ok(unescaped.includes('| 检索 | [[02-知识检索\\|本地检索]] | 18ms |'));
  assert.ok(unescaped.includes('* \\[ \\] 代码块内保持原样 \\[\\[不转义\\|原样\\]\\]'));

  const prev = [
    '| 模块 | 对齐居中 | 右对齐数值 |',
    '| :--- | :---: | ---: |',
    '| 索引 | [[01-双链\\|双链]] | 42 |',
  ].join('\n');
  const richSerialized = [
    '| 模块 | 对齐居中 | 右对齐数值 |',
    '| --- | --- | --- |',
    '| 索引 | \\[\\[01-双链\\|双链\\]\\] | 36 |',
  ].join('\n');

  const restored = restoreMarkdownTableAlignments(prev, unescapeWikiLinksInMarkdown(richSerialized));
  assert.ok(restored.includes('| :--- | :---: | ---: |'));
  assert.ok(restored.includes('| 索引 | [[01-双链\\|双链]] | 36 |'));

  const diff = normalizeRichMarkdownChange(prev, {
    from: 0,
    to: prev.length,
    insert: richSerialized,
  });
  const applied = prev.slice(0, diff.from) + diff.insert + prev.slice(diff.to);
  assert.equal(applied, [
    '| 模块 | 对齐居中 | 右对齐数值 |',
    '| :--- | :---: | ---: |',
    '| 索引 | [[01-双链\\|双链]] | 36 |',
  ].join('\n'));
  // Alignment row was untouched in minimal diff!
  assert.equal(diff.insert, '36');
});

test('REMED-430-C: noteBlocks & ensureBlockReference support list items, multi-line blockquotes, headings, and GFM table rows', () => {
  const md = [
    '# 章节总览 ^sec-top',
    '',
    '- [x] 核心结论一：消除静默丢数 ^item-1',
    '- 普通条目',
    '',
    '> [!TIP] 架构原则',
    '> 第一段说明',
    '>',
    '> ^quote-tip',
    '',
    '| 指标 | 数值 |',
    '| :--- | ---: |',
    '| 扫描上限 | 192MB ^row-cap |',
  ].join('\n');

  const blocks = noteBlocks(md);
  assert.deepEqual(blocks.map(b => b.id), ['sec-top', 'item-1', 'quote-tip', 'row-cap']);
  assert.equal(selectNoteContent({ source: md }, '^item-1').source, '- [x] 核心结论一：消除静默丢数');
  assert.ok(selectNoteContent({ source: md }, '^quote-tip').source.includes('> [!TIP] 架构原则'));
  assert.ok(!selectNoteContent({ source: md }, '^quote-tip').source.includes('^quote-tip'));
  assert.ok(selectNoteContent({ source: md }, '^row-cap').source.includes('| 扫描上限 | 192MB'));

  const onHeading = ensureBlockReference('## 小节标题\n\n正文内容\n', 3, 'h2-ref');
  assert.equal(onHeading.changed, true);
  assert.ok(onHeading.source.startsWith('## 小节标题 ^h2-ref\n'));
});

test('REMED-430-C: scanSourceLivePreviewTokens decorates ==highlights==, ^block-id badges, and escaped-pipe table WikiLinks', () => {
  const md = [
    '重点结论 ==零静默降级== 与代码 `==不渲染==` ^para-1',
    '| 关联 | [[01-双链笔记\\|卡片盒别名]] |',
  ].join('\n');

  const tokens = scanSourceLivePreviewTokens(md, {
    selectionRanges: [],
    resolveTarget: () => ({ exists: true, noteId: 'n1' }),
  });

  const hl = tokens.find(t => t.kind === 'highlight');
  assert.ok(hl);
  assert.equal(md.slice(hl.contentFrom, hl.contentTo), '零静默降级');

  const blk = tokens.find(t => t.kind === 'block-id');
  assert.ok(blk);
  assert.equal(blk.id, 'para-1');

  const wl = tokens.find(t => t.kind === 'wikilink');
  assert.ok(wl);
  assert.equal(wl.target, '01-双链笔记');
  assert.equal(wl.alias, '卡片盒别名');
  assert.equal(md.slice(wl.labelFrom, wl.labelTo), '卡片盒别名');
});

test('REMED-430-A: honest offline AI labeling, honest connectivity ratio, and multi-section user annotation preservation', () => {
  const tr = transformSelectedTextWithAi('Local knowledge graph and bidirectional links.', 'translate');
  assert.equal(tr.mode, 'local-rule');
  assert.match(tr.engineLabel, /本地规则|未连接模型/);
  const slashPrompt = buildSlashAiPrompt('ai-outline', { noteTitle: '架构笔记', source: '双链与索引', cursorOffset: 5 });
  assert.match(slashPrompt.systemPrompt, /架构笔记/);
  assert.match(slashPrompt.userPrompt, /双链与索引/);

  const isolated = [
    { id: '1', title: '量子场论', cleanTitle: '量子场论', source: '# 量子场论\n路径积分与规范对称性重整化群方程。' },
    { id: '2', title: '明清盐政', cleanTitle: '明清盐政', source: '# 明清盐政\n两淮纲盐引岸制度与户部奏销考成。' },
    { id: '3', title: '榫卯木作', cleanTitle: '榫卯木作', source: '# 榫卯木作\n燕尾榫与穿带横枨干燥收缩余量。' },
  ];
  const { clusters, tensions } = analyzePercolationAndTension(isolated);
  assert.ok(clusters[0].phi < 0.62);
  assert.equal(clusters[0].phaseState, 'accumulating');
  assert.equal(tensions.length, 0);

  const existing = [
    '# Wiki 主题',
    '',
    '## 概念综述',
    '旧综述',
    '',
    '## 人工批注与补充',
    '批注一',
    '',
    '## 实验记录（手写）',
    '2026-12-05 实测通过',
  ].join('\n');
  const preserved = extractPreservedUserAnnotations(existing);
  assert.ok(preserved.includes('批注一'));
  assert.ok(preserved.includes('## 实验记录（手写）'));
  assert.ok(preserved.includes('2026-12-05 实测通过'));
});
