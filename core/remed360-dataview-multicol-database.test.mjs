import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DataviewSyntaxError,
  parseDataviewQuery,
  executeDataviewQuery,
} from './vault-doctor.mjs';
import {
  queryDatabasePage,
  saveDatabaseViewPreset,
  normalizeSavedDatabaseViews,
  exportDatabaseRowsToCsv,
  exportDatabaseRowsToMarkdownTable,
} from './database-query.mjs';
import { IncrementalVaultIndex, hydrateGraph } from './vault-index.mjs';
import { encryptNoteSourceAesGcm } from './karpathy-wiki-chronicle.mjs';

test('REMED-360: Dataview recursive-descent WHERE evaluator handles boolean precedence, parens, numeric/date comparisons, functions, and compound FROM', async () => {
  const encrypted = await encryptNoteSourceAesGcm('# 绝密报价\n\n内部底价 990000', 'Pass#360');
  const notes = [
    {
      id: 'lit-1',
      title: '01-卡片盒知识网络原著研读',
      cleanTitle: '卡片盒知识网络原著研读',
      name: '01-卡片盒知识网络原著研读.md',
      relativePath: 'sources/01-卡片盒知识网络原著研读.md',
      folder: 'sources',
      tags: ['卡片盒', 'research/pkm'],
      status: '已读',
      date: '2026-11-10',
      source: [
        '---',
        'title: 卡片盒知识网络原著研读',
        'author: Niklas Luhmann',
        'year: 2022',
        'rating: 4.9',
        'status: 已读',
        'date: 2026-11-10',
        'tags: [卡片盒, research/pkm]',
        '---',
        '# 卡片盒研读',
        '- [x] 摘录核心卡片编号法',
        '- [ ] 整理跨学科双链索引',
      ].join('\n'),
    },
    {
      id: 'lit-2',
      title: '02-现代图神经网络综述',
      cleanTitle: '现代图神经网络综述',
      name: '02-现代图神经网络综述.md',
      relativePath: 'sources/02-现代图神经网络综述.md',
      folder: 'sources',
      tags: ['图谱', 'research/ai'],
      status: '进行中',
      date: '2026-11-18',
      source: [
        '---',
        'title: 现代图神经网络综述',
        'author: Zhang Wei',
        'year: 2025',
        'rating: 4.6',
        'doi: "10.1000/gnn-2025"',
        'status: 进行中',
        'date: 2026-11-18',
        'tags: [图谱, research/ai]',
        '---',
        '# 图神经网络',
        '关联 [[卡片盒知识网络原著研读]]。',
        '- [ ] 复现消息传递公式推导',
      ].join('\n'),
    },
    {
      id: 'note-arch',
      title: '03-旧版草稿备忘',
      cleanTitle: '旧版草稿备忘',
      name: '03-旧版草稿备忘.md',
      relativePath: 'notes/03-旧版草稿备忘.md',
      folder: 'notes',
      tags: ['归档'],
      status: '草稿',
      date: '2026-09-01',
      source: '---\ntitle: 旧版草稿备忘\nyear: 2019\nrating: 3.2\nstatus: 草稿\ndate: 2026-09-01\ntags: [归档]\n---\n# 归档草稿\n- [ ] 旧待办事项\n',
    },
    {
      id: 'sec-note',
      title: '机密研发立项',
      cleanTitle: '机密研发立项',
      name: 'sec.md',
      relativePath: 'sources/sec.md',
      folder: 'sources',
      tags: ['research/ai'],
      status: '进行中',
      date: '2026-11-20',
      source: '---\ntitle: 机密研发立项\nprivacy: confidential\nyear: 2026\nrating: 5.0\n---\n# 机密\n- [ ] 机密任务绝不泄露\n',
    },
    {
      id: 'enc-note',
      title: '加密合同',
      cleanTitle: '加密合同',
      name: 'enc.md',
      relativePath: 'sources/enc.md',
      folder: 'sources',
      source: encrypted.encryptedSource,
    },
  ];

  // 1. Complex parenthesized boolean logic + numeric comparison + startswith/contains/nonempty + computed column
  const dqlComplex = `
    TABLE WITHOUT ID
      file.link AS "文献",
      author AS "作者",
      year AS "年份",
      length(tags) AS "标签数"
    FROM "sources" OR "notes"
    WHERE (status = "进行中" OR (status = "已读" AND rating >= 4.8))
      AND year >= 2020
      AND !contains(tags, "#归档")
      AND (startswith(author, "Niklas") OR nonempty(doi))
    SORT year DESC
    LIMIT 10
  `;
  const res = executeDataviewQuery(notes, dqlComplex);
  assert.equal(res.mode, 'TABLE');
  assert.equal(res.withoutId, true);
  assert.equal(res.rowCount, 2);
  // Sorted by year DESC -> 2025 (Zhang Wei) first, 2022 (Niklas Luhmann) second; confidential & encrypted excluded
  assert.equal(res.rows[0].title, '现代图神经网络综述');
  assert.deepEqual(res.rows[0].cells, ['[[现代图神经网络综述]]', 'Zhang Wei', '2025', '2']);
  assert.equal(res.rows[1].title, '卡片盒知识网络原著研读');
  assert.deepEqual(res.rows[1].cells, ['[[卡片盒知识网络原著研读]]', 'Niklas Luhmann', '2022', '2']);

  // 2. Hierarchical tag match in FROM & ISO date comparison in WHERE
  const listRes = executeDataviewQuery(notes, 'LIST author FROM #research WHERE date >= "2026-11-15"');
  assert.equal(listRes.rowCount, 1);
  assert.equal(listRes.rows[0].title, '现代图神经网络综述');
  assert.equal(listRes.rows[0].extra, 'Zhang Wei');

  // 3. Task-level recursive WHERE filtering on both task text/completion and parent note fields
  const taskRes = executeDataviewQuery(
    notes,
    'TASK FROM "sources" WHERE !completed AND (contains(text, "双链") OR endswith(text, "推导"))',
  );
  assert.equal(taskRes.mode, 'TASK');
  assert.equal(taskRes.rowCount, 2);
  assert.ok(taskRes.rows.every(t => !t.text.includes('机密任务')));
});

test('REMED-360: Dataview parser strictly throws DataviewSyntaxError on malformed WHERE or unknown functions (zero silent return true)', () => {
  const sample = [
    { id: 'n1', title: 'Note A', relativePath: 'notes/a.md', folder: 'notes', status: '进行中', source: '---\nstatus: 进行中\n---\nBody' },
    { id: 'n2', title: 'Note B', relativePath: 'notes/b.md', folder: 'notes', status: '草稿', source: '---\nstatus: 草稿\n---\nBody' },
  ];

  const invalidQueries = [
    'TABLE status WHERE status === "进行中"',
    'TABLE status WHERE status =',
    'TABLE status WHERE (status = "进行中"',
    'TABLE status WHERE eval("1+1")',
    'TABLE status WHERE unknown_magic_fn(status)',
    'TABLE status WHERE status "进行中"',
    'LIST WHERE a > 1 > 2',
    'TABLE status LIMIT notanumber',
    'SELECT * FROM notes',
  ];

  for (const badDql of invalidQueries) {
    assert.throws(
      () => executeDataviewQuery(sample, badDql),
      err => err instanceof DataviewSyntaxError && err.code === 'DATAVIEW_SYNTAX_ERROR',
      `Expected DataviewSyntaxError for query: ${badDql}`,
    );
  }
});

test('REMED-360: database-query supports multi-column visibleColumns, AND/OR multi-rule filters, preset persistence, and multi-column CSV/Markdown export', () => {
  const index = new IncrementalVaultIndex();
  index.apply([
    {
      id: 'p1',
      name: 'Paper1.md',
      relativePath: 'reading/Paper1.md',
      source: '---\ntitle: Attention Mechanism\nstatus: 已读\nauthor: Vaswani\nyear: 2017\nrating: 5\ntarget_words: 1500\ntags: [ai, transformer]\n---\n- [x] Read abstract\n- [x] Summarize\n',
    },
    {
      id: 'p2',
      name: 'Paper2.md',
      relativePath: 'reading/Paper2.md',
      source: '---\ntitle: Graph Attention Networks\nstatus: 进行中\nauthor: Velickovic\nyear: 2018\nrating: 4.5\ntarget_words: 2000\ntags: [ai, graph]\n---\n- [x] Read intro\n- [ ] Implement layer\n',
    },
    {
      id: 'p3',
      name: 'Paper3.md',
      relativePath: 'reading/Paper3.md',
      source: '---\ntitle: Legacy Heuristic Notes\nstatus: 草稿\nauthor: Anonymous\nyear: 2012\nrating: 2.5\ntags: [legacy]\n---\nBody text\n',
    },
  ]);
  const hydrated = hydrateGraph(index.snapshot(), id => index.notes.get(id).source);

  const multiColPage = queryDatabasePage(hydrated, {
    visibleColumns: ['author', 'year', 'rating', 'formula:task_progress'],
    filters: [
      { field: 'year', op: 'gte', value: '2017' },
      { field: 'rating', op: 'gt', value: '4' },
      { field: 'tags', op: 'not_contains', value: 'legacy' },
    ],
    filterJoin: 'and',
    sortBy: 'property',
    sortColumn: 'year',
    sortDir: 'desc',
  });

  assert.equal(multiColPage.total, 2);
  assert.deepEqual(multiColPage.visibleColumns, ['author', 'year', 'rating', 'formula:task_progress']);
  assert.equal(multiColPage.rows[0].id, 'p2');
  assert.deepEqual(multiColPage.rows[0].columnValues, {
    author: 'Velickovic',
    year: '2018',
    rating: '4.5',
    'formula:task_progress': '50',
  });
  assert.equal(multiColPage.rows[1].id, 'p1');
  assert.deepEqual(multiColPage.rows[1].columnValues, {
    author: 'Vaswani',
    year: '2017',
    rating: '5',
    'formula:task_progress': '100',
  });
  assert.equal(multiColPage.columnSummaries.rating.numericSum, 9.5);
  assert.equal(multiColPage.columnSummaries.rating.numericAverage, 4.75);

  // OR filter join check
  const orPage = queryDatabasePage(hydrated, {
    visibleColumns: ['author', 'year'],
    filters: [
      { field: 'author', op: 'eq', value: 'Vaswani' },
      { field: 'year', op: 'lt', value: '2015' },
    ],
    filterJoin: 'or',
  });
  assert.equal(orPage.total, 2);

  // Saved view preset preserves visibleColumns & filters
  const baseViews = normalizeSavedDatabaseViews([]);
  const { savedView } = saveDatabaseViewPreset(baseViews, {
    name: 'AI 核心文献多列视图',
    mode: 'table',
    visibleColumns: ['author', 'year', 'rating', 'formula:task_progress'],
    filters: [{ field: 'year', op: 'gte', value: '2017' }],
    filterJoin: 'and',
  });
  assert.deepEqual(savedView.visibleColumns, ['author', 'year', 'rating', 'formula:task_progress']);
  assert.equal(savedView.filters.length, 1);
  assert.equal(savedView.filters[0].op, 'gte');

  // Multi-column CSV & Markdown summary export include all visibleColumns
  const csvOut = exportDatabaseRowsToCsv(multiColPage.rows, {
    visibleColumns: multiColPage.visibleColumns,
  });
  assert.ok(csvOut.headers.includes('author'));
  assert.ok(csvOut.headers.includes('year'));
  assert.ok(csvOut.headers.includes('rating'));
  assert.ok(csvOut.csv.includes('Velickovic,2018,4.5,50'));

  const mdOut = exportDatabaseRowsToMarkdownTable(multiColPage.rows, {
    viewName: 'AI 核心文献多列视图',
    visibleColumns: multiColPage.visibleColumns,
  });
  assert.ok(mdOut.markdown.includes('| author | year | rating | formula:task_progress |'));
  assert.ok(mdOut.markdown.includes('| Velickovic | 2018 | 4.5 | 50 |'));
});
