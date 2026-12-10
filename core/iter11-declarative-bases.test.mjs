import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVaultGraph, updateFrontMatterProperties } from './vault-graph.mjs';
import {
  compileFormulaAst,
  evaluateDeclarativeFormula,
  computeDeclarativeRollup,
  buildNoteBasesRecord,
  parseInkloomQuerySpec,
  executeInkloomQuery,
  DeclarativeBasesSyntaxError,
  isNoteExcludedFromBases,
} from './declarative-bases.mjs';
import { queryDatabasePage, saveDatabaseViewPreset } from './database-query.mjs';

function makeVaultNotes() {
  return [
    {
      id: 'proj-alpha',
      name: 'Alpha项目总控.md',
      relativePath: 'projects/Alpha项目总控.md',
      source: [
        '---',
        'title: Alpha项目总控',
        'category: project',
        'status: 进行中',
        'date: 2026-11-20',
        'budget: 120',
        'tags:',
        '  - roadmap',
        '  - core',
        '---',
        '# Alpha 项目总控',
        '',
        '核心里程碑拆解见 [[子任务A-引擎内核]] 与 [[子任务B-渲染视图]]。',
        '- [x] 立项评审',
        '- [ ] 发布验收',
      ].join('\n'),
    },
    {
      id: 'task-a',
      name: '子任务A-引擎内核.md',
      relativePath: 'tasks/子任务A-引擎内核.md',
      source: [
        '---',
        'title: 子任务A-引擎内核',
        'status: 已完成',
        'date: 2026-12-01',
        'effort_hours: 18',
        'priority_score: 90',
        'tags: [dev, backend]',
        '---',
        '# 子任务A',
        '',
        '归属 [[Alpha项目总控]]。完成纯文本 AST 编译器。',
        '- [x] 词法分析器',
        '- [x] 递归下降求值',
      ].join('\n'),
    },
    {
      id: 'task-b',
      name: '子任务B-渲染视图.md',
      relativePath: 'tasks/子任务B-渲染视图.md',
      source: [
        '---',
        'title: 子任务B-渲染视图',
        'status: 进行中',
        'date: 2026-12-05',
        'effort_hours: 12',
        'priority_score: 75',
        'tags: [dev, ui]',
        '---',
        '# 子任务B',
        '',
        '归属 [[Alpha项目总控]]。实现正文内联动态块。',
        '- [x] 表格视图',
        '- [ ] 单元格原子回写',
      ].join('\n'),
    },
    {
      id: 'secret-task',
      name: '绝密未公开子项.md',
      relativePath: 'tasks/绝密未公开子项.md',
      source: [
        '---',
        'title: 绝密未公开子项',
        'privacy: confidential',
        'status: 已完成',
        'effort_hours: 999',
        'priority_score: 100',
        'tags: [dev, secret]',
        '---',
        '# 绝密任务',
        '',
        '虽然双链指向 [[Alpha项目总控]]，但因 PRIV-001 机密隔离绝不可被 Rollup 汇总或出现在内联查询结果！',
      ].join('\n'),
    },
  ];
}

test('CORE-BASES: deterministic sandbox Formula AST evaluates math, ternary, strings, dates, and rejects unsafe/malformed syntax', () => {
  const graph = buildVaultGraph(makeVaultNotes());
  const rec = buildNoteBasesRecord(graph.nodeMap.get('task-a'), graph);
  const ctx = {
    fields: rec.fields,
    lowerFields: rec.lowerFields,
    nowIso: '2026-12-09',
  };

  assert.equal(
    evaluateDeclarativeFormula('round((effort_hours * 1.5) + (priority_score / 10), 1)', ctx).raw,
    36,
  );
  assert.equal(
    evaluateDeclarativeFormula('if(taskRatio() >= 100, "全部达成", "推进中")', ctx).formatted,
    '全部达成',
  );
  assert.equal(
    evaluateDeclarativeFormula('daysSince(date)', ctx).raw,
    8,
  );
  assert.equal(
    evaluateDeclarativeFormula('priority_score >= 80 ? concat("P0-", upper(status)) : "P1"', ctx).formatted,
    'P0-已完成',
  );
  // Prototype access safety
  assert.equal(
    evaluateDeclarativeFormula('__proto__ + constructor', ctx).formatted,
    '',
  );

  assert.throws(
    () => compileFormulaAst('unknownEvilFunc(123) || eval("1")'),
    err => err instanceof DeclarativeBasesSyntaxError || /不支持的公式安全函数/.test(err.message),
  );
  assert.throws(
    () => evaluateDeclarativeFormula('unknownEvilFunc(123)', ctx),
    DeclarativeBasesSyntaxError,
  );
  assert.throws(
    () => compileFormulaAst('round(10, '),
    DeclarativeBasesSyntaxError,
  );
});

test('CORE-BASES: cross-bilink Rollup aggregates backlinks/outlinks while strictly enforcing PRIV-001 confidential isolation', () => {
  const graph = buildVaultGraph(makeVaultNotes());
  const recordsById = new Map();
  for (const n of graph.notes) {
    if (!isNoteExcludedFromBases(n)) {
      recordsById.set(n.id, buildNoteBasesRecord(n, graph));
    }
  }
  assert.equal(recordsById.has('secret-task'), false, 'PRIV-001 must exclude confidential note from Bases records');

  // Even if caller passes raw map containing secret-task, computeDeclarativeRollup also enforces PRIV-001!
  const unguardedMap = new Map(graph.notes.map(n => [n.id, buildNoteBasesRecord(n, graph)]));
  const sumHours = computeDeclarativeRollup(
    { id: 'total_effort', direction: 'backlinks', agg: 'sum', field: 'effort_hours' },
    'proj-alpha',
    unguardedMap,
    graph,
  );
  // 18 + 12 = 30 (secret-task's 999 MUST NOT leak!)
  assert.equal(sumHours.raw, 30);
  assert.equal(sumHours.formatted, '30');

  const completion = computeDeclarativeRollup(
    { id: 'done_rate', direction: 'backlinks', agg: 'completion_rate', field: 'status' },
    'proj-alpha',
    unguardedMap,
    graph,
  );
  // task-a (已完成) + task-b (进行中) => 1 / 2 = 50%
  assert.equal(completion.raw, 50);
  assert.equal(completion.formatted, '50%');

  const subTaskProgress = computeDeclarativeRollup(
    { id: 'sub_tasks', direction: 'backlinks', agg: 'task_progress', field: 'tasks' },
    'proj-alpha',
    unguardedMap,
    graph,
  );
  // task-a (2/2) + task-b (1/2) => 3/4 = 75%
  assert.equal(subTaskProgress.raw, 75);
  assert.equal(subTaskProgress.formatted, '75%');
});

test('CORE-BASES: executeInkloomQuery parses YAML DSL, chains Rollups into Formulas, computes summaries, and supports lossless YAML writeback', () => {
  const rawNotes = makeVaultNotes();
  const queryYaml = [
    'title: 研发任务工时与优先级矩阵',
    'view: table',
    'from:',
    '  folder: tasks',
    '  linksTo: Alpha项目总控',
    'formulas:',
    '  weighted_index: "round(num(effort_hours) * 2 + num(priority_score) / 5, 1)"',
    '  age_days: "daysSince(date)"',
    'where: "num(effort_hours) >= 10"',
    'columns:',
    '  - status',
    '  - effort_hours',
    '  - weighted_index',
    '  - age_days',
    'sort: weighted_index desc',
  ].join('\n');

  const res = executeInkloomQuery(rawNotes, queryYaml, { nowIso: '2026-12-09' });
  assert.equal(res.spec.title, '研发任务工时与优先级矩阵');
  assert.equal(res.rowCount, 2, 'Only public task-a and task-b match; secret-task excluded by PRIV-001');
  assert.equal(res.rows[0].noteId, 'task-a');
  // task-a: 18*2 + 90/5 = 36 + 18 = 54
  assert.equal(res.rows[0].cells['formula:weighted_index'], '54');
  // task-b: 12*2 + 75/5 = 24 + 15 = 39
  assert.equal(res.rows[1].cells['formula:weighted_index'], '39');
  assert.equal(res.columnSummaries.effort_hours.sum, 30);
  assert.equal(res.columnSummaries['formula:weighted_index'].avg, 46.5);

  const effortCol = res.columns.find(c => c.key === 'effort_hours');
  const formulaCol = res.columns.find(c => c.key === 'formula:weighted_index');
  assert.equal(effortCol.editable, true, 'Raw YAML property column is inline-editable');
  assert.equal(formulaCol.editable, false, 'Formula derived column is read-only');

  // Verify lossless Markdown YAML cell writeback round-trip
  const updatedTaskB = updateFrontMatterProperties(rawNotes[2].source, { effort_hours: 25 });
  assert.match(updatedTaskB, /effort_hours:\s*25/);
  assert.match(updatedTaskB, /- \[ \] 单元格原子回写/, 'Markdown body preserved byte-intact');
  rawNotes[2] = { ...rawNotes[2], source: updatedTaskB };

  const recomputed = executeInkloomQuery(rawNotes, queryYaml, { nowIso: '2026-12-09' });
  // task-b becomes 25*2 + 15 = 65 > task-a (54), automatically floating to rank #1!
  assert.equal(recomputed.rows[0].noteId, 'task-b');
  assert.equal(recomputed.rows[0].cells['formula:weighted_index'], '65');
});

test('CORE-BASES: queryDatabasePage & saveDatabaseViewPreset integrate customFormulas and customRollups seamlessly', () => {
  const graph = buildVaultGraph(makeVaultNotes());
  const customRollups = [
    { id: 'child_hours', label: '子项总工时', direction: 'backlinks', agg: 'sum', field: 'effort_hours' },
  ];
  const customFormulas = [
    { id: 'budget_remain', label: '剩余工时预算', expr: 'num(budget) - num(child_hours)', suffix: 'h' },
  ];

  const page = queryDatabasePage(graph, {
    visibleColumns: ['rollup:child_hours', 'formula:budget_remain'],
    customRollups,
    customFormulas,
    nowIso: '2026-12-09',
  });

  const alphaRow = page.rows.find(r => r.id === 'proj-alpha');
  assert.ok(alphaRow);
  assert.equal(alphaRow.columnValues['rollup:child_hours'], '30');
  assert.equal(alphaRow.columnValues['formula:budget_remain'], '90h');

  const saved = saveDatabaseViewPreset([], {
    name: '项目预算透视',
    mode: 'table',
    visibleColumns: ['rollup:child_hours', 'formula:budget_remain'],
    customRollups,
    customFormulas,
  });
  assert.equal(saved.savedView.customRollups.length, 1);
  assert.equal(saved.savedView.customFormulas.length, 1);
  assert.equal(saved.savedView.customFormulas[0].expr, 'num(budget) - num(child_hours)');
});
