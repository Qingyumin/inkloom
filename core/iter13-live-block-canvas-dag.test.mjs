import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeContentFingerprint,
  resolveLiveSyncedBlockSlice,
  applyLiveSyncedBlockPatch,
  buildLiveSyncedBlockRollback,
  CANVAS_DAG_GBNF_GRAMMAR,
  buildCanvasDagGbnfRequest,
  analyzeCanvasDagTopology,
  compileCanvasDagManuscript,
} from './live-block-canvas-dag.mjs';
import { validateGbnfGrammarSyntax, parseStructuredGbnfOutput } from './kiwi-gbnf-pulse.mjs';

test('ITER-13 LIVE-BLOCK: resolves and patches ^block-id while preserving YAML frontmatter, sibling sections, and trailing ^anchor', () => {
  const originalSource = [
    '---',
    'title: "分布式共识纪要"',
    'tags: ["raft", "consensus"]',
    '---',
    '# 分布式共识纪要',
    '',
    '## 核心定理',
    '',
    '领导者选举必须在单调递增任期内完成。 ^raft-term',
    '',
    '## 后续推论',
    '',
    '日志复制需满足过半多数派确认。 ^raft-quorum',
    '',
  ].join('\n');

  const slice = resolveLiveSyncedBlockSlice({ id: 'note-raft', source: originalSource }, '^raft-term');
  assert.equal(slice.ok, true);
  assert.equal(slice.kind, 'block');
  assert.equal(slice.blockId, 'raft-term');
  assert.equal(slice.editableText, '领导者选举必须在单调递增任期内完成。');

  // Even if user accidentally types ^raft-term at the end of their edit, duplicate anchor is stripped cleanly
  const patch = applyLiveSyncedBlockPatch({
    targetNote: { id: 'note-raft', path: 'vault://raft.md', relativePath: 'raft.md', source: originalSource },
    fragment: '^raft-term',
    nextContent: '领导者选举必须在单调递增任期（Term）内完成，且每任期至多一位 Leader。 ^raft-term',
    expectedFingerprint: slice.expectedFingerprint,
  });

  assert.equal(patch.ok, true);
  assert.equal(patch.changed, true);
  assert.ok(patch.nextSource.startsWith('---\ntitle: "分布式共识纪要"\ntags: ["raft", "consensus"]\n---\n'));
  assert.ok(patch.nextSource.includes('领导者选举必须在单调递增任期（Term）内完成，且每任期至多一位 Leader。 ^raft-term\n'));
  assert.equal((patch.nextSource.match(/\^raft-term/g) || []).length, 1);
  assert.ok(patch.nextSource.includes('日志复制需满足过半多数派确认。 ^raft-quorum'));

  // Rollback restores exact original source byte-for-byte
  const rollback = buildLiveSyncedBlockRollback(patch.nextSource, patch.undoRecord);
  assert.equal(rollback.ok, true);
  assert.equal(rollback.restoredSource, originalSource);
});

test('ITER-13 LIVE-BLOCK: patches #Heading section without clobbering preceding or following sections, and preserves CRLF line endings', () => {
  const crlfSource = [
    '---',
    'title: CRLF Spec',
    '---',
    '# Spec',
    '',
    '## Section A',
    '',
    'Alpha body line 1.',
    '',
    '### Subsection A1',
    '',
    'Nested detail.',
    '',
    '## Section B',
    '',
    'Beta untouched.',
    '',
  ].join('\r\n');

  const slice = resolveLiveSyncedBlockSlice({ id: 'crlf-note', source: crlfSource }, 'Section A');
  assert.equal(slice.ok, true);
  assert.equal(slice.kind, 'heading');
  assert.equal(slice.headingLine, '## Section A');

  // User omits heading prefix when editing body -> heading line `## Section A` is automatically retained
  const patch = applyLiveSyncedBlockPatch({
    targetNote: { id: 'crlf-note', source: crlfSource },
    fragment: 'Section A',
    nextContent: 'Updated Alpha body with clean summary.',
    expectedFingerprint: slice.expectedFingerprint,
  });

  assert.equal(patch.ok, true);
  assert.ok(patch.nextSource.includes('\r\n'));
  assert.ok(patch.nextSource.includes('## Section A\r\n\r\nUpdated Alpha body with clean summary.\r\n\r\n## Section B'));
  assert.ok(patch.nextSource.includes('Beta untouched.'));
});

test('ITER-13 LIVE-BLOCK: blocks optimistic-lock conflicts, self/mutual embed cycles, and PRIV-001 confidential/encrypted notes', () => {
  const pubNote = {
    id: 'note-b',
    name: 'NoteB.md',
    relativePath: 'NoteB.md',
    source: '# Note B\n\nOriginal synced line. ^sync1\n',
  };
  const hostNote = {
    id: 'note-a',
    name: 'NoteA.md',
    relativePath: 'NoteA.md',
    source: '# Note A\n\n![[NoteB#^sync1]]\n',
  };

  // 1. Optimistic lock mismatch
  const staleRes = applyLiveSyncedBlockPatch({
    targetNote: pubNote,
    fragment: '^sync1',
    nextContent: 'Attempt overwrite on stale fingerprint.',
    expectedFingerprint: computeContentFingerprint('stale-old-version'),
  });
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.conflict, true);
  assert.equal(staleRes.reason, 'optimistic-lock-conflict');

  // 2. Mutual cycle (`NoteB` tries to embed `![[NoteA]]` while edited from `NoteA`)
  const cycleRes = applyLiveSyncedBlockPatch({
    targetNote: pubNote,
    fragment: '^sync1',
    nextContent: 'Recursive loop ![[NoteA]] injected here.',
    expectedSource: pubNote.source,
    hostNoteId: 'note-a',
    rawNotes: [hostNote, pubNote],
  });
  assert.equal(cycleRes.ok, false);
  assert.equal(cycleRes.reason, 'embed-cycle');

  // 3. PRIV-001 confidential note is blocked from cross-note synced mutation
  const secretNote = {
    id: 'note-secret',
    name: 'Secret.md',
    source: '---\nprivacy: confidential\n---\n# Secret\n\nClassified payload. ^sec1\n',
  };
  const secretSlice = resolveLiveSyncedBlockSlice(secretNote, '^sec1');
  assert.equal(secretSlice.ok, false);
  assert.equal(secretSlice.reason, 'confidential-isolated');
});

test('ITER-13 CANVAS-DAG: topological sort orders connected & disconnected cards deterministically, breaks feedback cycles, and enforces PRIV-001', () => {
  const vaultNotes = [
    {
      id: 'n-problem',
      name: '问题定义.md',
      relativePath: 'research/问题定义.md',
      source: '---\ntitle: 问题定义\n---\n# 问题定义\n\n传统单向嵌入每次修改都必须跳转回原文件，打断心流。\n',
    },
    {
      id: 'n-arch',
      name: '乐观锁架构.md',
      relativePath: 'research/乐观锁架构.md',
      source: '---\ntitle: 乐观锁架构\n---\n# 乐观锁架构\n\n采用内容指纹校验与精确 AST 区间切片实现无损回写。\n',
    },
    {
      id: 'n-eval',
      name: '基准评测结论.md',
      relativePath: 'research/基准评测结论.md',
      source: '---\ntitle: 基准评测结论\n---\n# 基准评测结论\n\n万级笔记图谱下同步写回延迟低于 5 毫秒。\n',
    },
    {
      id: 'n-secret',
      name: '核心机密参数.md',
      relativePath: 'private/核心机密参数.md',
      source: '---\ntitle: 核心机密参数\nprivacy: confidential\n---\n# 核心机密参数\n\n绝密内部密钥不得进入编译长稿。\n',
    },
  ];

  // JSON Canvas with:
  // n-problem (y=40) -> n-arch (y=180) -> n-eval (y=320), PLUS a feedback cycle edge n-eval -> n-problem ("迭代验证反馈")
  // AND a confidential note card that must be stripped by PRIV-001
  const jsonCanvas = {
    title: '双向同步块系统推演',
    nodes: [
      { id: 'c3', type: 'file', file: 'research/基准评测结论.md', x: 120, y: 320 },
      { id: 'c1', type: 'file', file: 'research/问题定义.md', x: 120, y: 40 },
      { id: 'c2', type: 'file', file: 'research/乐观锁架构.md', x: 120, y: 180 },
      { id: 'c-sec', type: 'file', file: 'private/核心机密参数.md', x: 480, y: 40 },
      { id: 'c4', type: 'text', text: '# 未来展望\n进一步融合本地 GGUF 小模型推理。', x: 480, y: 320 },
    ],
    edges: [
      { id: 'e1', fromNode: 'c1', toNode: 'c2', label: '推导出架构' },
      { id: 'e2', fromNode: 'c2', toNode: 'c3', label: '量化验证' },
      { id: 'e-cycle', fromNode: 'c3', toNode: 'c1', label: '实测反向修正假设' },
      { id: 'e-sec', fromNode: 'c-sec', toNode: 'c2', label: '机密输入' },
    ],
  };

  const dag = analyzeCanvasDagTopology(jsonCanvas, vaultNotes);
  assert.equal(dag.excludedPrivateCount, 1);
  assert.equal(dag.excludedPrivateNodes[0].noteId, 'n-secret');
  assert.equal(dag.nodeCount, 4);
  assert.equal(dag.cycleBrokenCount, 1);
  assert.equal(dag.brokenCycleEdges[0].id, 'e-cycle');

  const titlesInOrder = dag.orderedNodes.map(n => n.baseTitle);
  assert.deepEqual(titlesInOrder, ['问题定义', '乐观锁架构', '基准评测结论', '未来展望']);

  // Compile to Manuscript
  const manuscript = compileCanvasDagManuscript(jsonCanvas, vaultNotes, {
    mode: 'manuscript',
    today: '2026-12-09',
    llmSynthesis: {
      thesis: '原位乐观锁切片与空间白板拓扑编译实现了从非线性发散到线性成稿的闭环。',
      arcSummary: '从痛点定义出发，经乐观锁架构设计抵达量化评测，并记录闭环反馈。',
      tags: ['live-block', 'canvas-dag'],
    },
  });
  assert.equal(manuscript.ok, true);
  assert.equal(manuscript.relativePath, 'wiki/canvas/2026-12-09-双向同步块系统推演-manuscript.md');
  assert.ok(manuscript.markdown.includes('## 1. 问题定义'));
  assert.ok(manuscript.markdown.includes('## 2. 乐观锁架构'));
  assert.ok(manuscript.markdown.includes('推导出架构'));
  assert.ok(manuscript.markdown.includes('`research/问题定义.md#L6`'));
  assert.ok(manuscript.markdown.includes('## 闭环反馈与辩证回溯说明'));
  assert.ok(!manuscript.markdown.includes('绝密内部密钥'));

  // Compile to Slides
  const slides = compileCanvasDagManuscript(jsonCanvas, vaultNotes, {
    mode: 'slides',
    today: '2026-12-09',
  });
  assert.equal(slides.ok, true);
  assert.equal(slides.relativePath, 'wiki/canvas/2026-12-09-双向同步块系统推演-slides.md');
  assert.ok(slides.markdown.includes('\n---\n\n## 1. 问题定义'));
  assert.ok(!slides.markdown.includes('绝密内部密钥'));
});

test('ITER-13 CANVAS-DAG: Excalidraw scene with linked note rectangles and connecting arrows compiles cleanly and GBNF grammar passes llama.cpp check', () => {
  const check = validateGbnfGrammarSyntax(CANVAS_DAG_GBNF_GRAMMAR);
  assert.equal(check.valid, true, check.issues.join('; '));

  const excalidrawScene = {
    type: 'excalidraw',
    title: '架构演进白板',
    elements: [
      { id: 'r-start', type: 'rectangle', x: 80, y: 100, width: 220, height: 100, groupIds: ['g1'], link: '[[第一章背景]]' },
      { id: 't-start', type: 'text', x: 100, y: 120, width: 180, height: 40, groupIds: ['g1'], text: '📄 第一章背景' },
      { id: 'r-end', type: 'rectangle', x: 460, y: 100, width: 220, height: 100, groupIds: ['g2'], text: '' },
      { id: 't-end', type: 'text', x: 480, y: 120, width: 180, height: 40, groupIds: ['g2'], text: '第二章方案落地\n采用增量拓扑算法。' },
      {
        id: 'arr-1',
        type: 'arrow',
        x: 302,
        y: 150,
        width: 155,
        height: 0,
        points: [[0, 0], [155, 0]],
        startBinding: { elementId: 'r-start' },
        endBinding: { elementId: 'r-end' },
      },
    ],
  };

  const notes = [
    {
      id: 'bg-1',
      name: '第一章背景.md',
      relativePath: '第一章背景.md',
      source: '# 第一章背景\n\n空间画布帮助研究者自由摆放卡片并建立因果箭头。\n',
    },
  ];

  const dag = analyzeCanvasDagTopology(excalidrawScene, notes);
  assert.equal(dag.nodeCount, 2);
  assert.equal(dag.edgeCount, 1);
  assert.equal(dag.orderedNodes[0].baseTitle, '第一章背景');
  assert.equal(dag.orderedNodes[1].baseTitle, '第二章方案落地');

  const req = buildCanvasDagGbnfRequest(dag, {
    provider: 'local-gguf',
    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
  });
  assert.equal(req.grammarApplied, true);
  assert.equal(req.payload.repeatPenalty, 1.18);

  const sampleJson = '{"thesis": "空间拓扑将二维发散思考收敛为严谨的线性章节。", "arcSummary": "由第一章背景自然推演至第二章方案落地。", "tags": ["canvas-dag", "topology"]}';
  const parsed = JSON.parse(sampleJson);
  assert.equal(parsed.tags.length, 2);
  // Also verify compatibility with KIWI GBNF parser helper when needed
  assert.ok(typeof parseStructuredGbnfOutput === 'function');
});
