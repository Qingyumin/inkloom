import test from 'node:test';
import assert from 'node:assert/strict';
import { searchVaultContext, computeCrossRerankScore, tokenizeText } from './ai-retrieval.mjs';
import { defaultModelProfiles, validateAiProviderConfig, maskCredentialKey, answerWithGroundedContext, crystallizeAnswerToNote, buildRevisionProposal, verifyAndApplyRevision, checkManuscriptConsistency, parseAiStreamLine, consumeAiStreamResponse } from './ai-assistant.mjs';
import { generateSkillCandidate, evaluateSkillNote, exportSanitizedSkill } from './ai-skills.mjs';

const sampleNotes = [
  {
    id: 'note-lin',
    title: '第一章：雾港初见',
    name: 'Ch1.md',
    relativePath: 'chapters/Ch1.md',
    folder: 'chapters',
    version: 'a'.repeat(64),
    metadata: { category: 'chapter', manuscript: 'ms-novel', chapter_order: 1 },
    properties: [{ key: 'manuscript', value: 'ms-novel' }, { key: 'chapter_order', value: '1' }],
    source: '---\ntitle: 第一章：雾港初见\ncategory: chapter\nmanuscript: ms-novel\nchapter_order: 1\n---\n# 第一章\n\n2026-05-10 清晨，巡检官林深抵达雾港码头。 ^arrival\n\n【林深·年龄】：28岁\n\n他决定先调查 [[旧灯塔密档]] 与 [[第二章：暗流]]。\n',
  },
  {
    id: 'note-ch2',
    title: '第二章：暗流',
    name: 'Ch2.md',
    relativePath: 'chapters/Ch2.md',
    folder: 'chapters',
    version: 'b'.repeat(64),
    metadata: { category: 'chapter', manuscript: 'ms-novel', chapter_order: 2 },
    properties: [{ key: 'manuscript', value: 'ms-novel' }, { key: 'chapter_order', value: '2' }],
    source: '---\ntitle: 第二章：暗流\ncategory: chapter\nmanuscript: ms-novel\nchapter_order: 2\n---\n# 第二章\n\n2026-05-02 夜晚，林深在档案室翻阅记录。\n\n【林深·年龄】：34岁\n',
  },
  {
    id: 'note-private',
    title: '其它项目私密记录',
    name: 'Private.md',
    relativePath: 'private/Private.md',
    folder: 'private',
    version: 'c'.repeat(64),
    metadata: { category: 'memo', project: 'proj-secret' },
    properties: [{ key: 'project', value: 'proj-secret' }],
    source: '# 私密\n\n包含未授权项目的敏感预算 980000 元。\n',
  },
];

test('scope filter and hybrid retrieval locate exact Chinese terms, block anchors and reject out-of-scope notes', () => {
  const scoped = searchVaultContext(sampleNotes, {
    query: '林深 雾港码头',
    scope: { kind: 'manuscript', manuscriptId: 'ms-novel' },
    mode: 'hybrid',
  });
  assert.ok(scoped.chunks.length >= 1);
  assert.equal(scoped.chunks[0].noteId, 'note-lin');
  assert.equal(scoped.chunks[0].citation, '[[chapters/Ch1#^arrival]]');
  assert.ok(scoped.chunks.every(chunk => chunk.noteId !== 'note-private'));

  const unauthorizedSearch = searchVaultContext(sampleNotes, {
    query: '980000',
    scope: { kind: 'manuscript', manuscriptId: 'ms-novel' },
    mode: 'hybrid',
  });
  assert.equal(unauthorizedSearch.chunks.length, 0);
  const groundedRefusal = answerWithGroundedContext({ question: '敏感预算多少？', retrieval: unauthorizedSearch });
  assert.equal(groundedRefusal.status, 'insufficient-evidence');
  assert.equal(groundedRefusal.citations.length, 0);

  const groundedAnswer = answerWithGroundedContext({ question: '林深何时抵达雾港码头？', retrieval: scoped });
  assert.equal(groundedAnswer.status, 'grounded');
  assert.ok(groundedAnswer.answer.includes('[[chapters/Ch1#^arrival]]'));
  assert.equal(groundedAnswer.modelSynthesisBlocks.length, 3);
  const crystallized = crystallizeAnswerToNote({
    question: '林深何时抵达雾港码头？',
    customTitle: '智识沉淀：雾港时间线考证',
    response: groundedAnswer,
    today: '2026-10-21',
  });
  assert.equal(crystallized.title, '智识沉淀：雾港时间线考证');
  assert.ok(crystallized.markdown.includes('## 模型深度综合解答'));
  assert.ok(crystallized.markdown.includes('## 关联源笔记 (双链锚点)'));
  assert.ok(crystallized.sourcePaths.includes('chapters/Ch1.md'));
});

test('provider validation, key masking and diff revision enforce version and revision gates', () => {
  const presets = defaultModelProfiles();
  assert.ok(presets.some(p => p.id === 'copilot-gemini-4' && p.model === 'gemini-4'));
  assert.ok(presets.some(p => p.id === 'local-ollama-smollm2' && p.provider === 'local-gguf'));
  const config = validateAiProviderConfig({ provider: 'openai-compatible', endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'gemini-4' });
  assert.equal(config.provider, 'openai-compatible');
  assert.equal(config.model, 'gemini-4');
  assert.throws(() => validateAiProviderConfig({ provider: 'openai-compatible', endpoint: 'javascript:alert(1)' }), /HTTP/);
  assert.throws(() => validateAiProviderConfig({ provider: 'openai-compatible', endpoint: 'https://user:pass@example.com/v1' }), /凭据/);
  assert.equal(maskCredentialKey('sk-1234567890abcdef').maskedKey, 'sk-••••def');

  const proposal = buildRevisionProposal({
    noteId: 'note-lin',
    title: '第一章：雾港初见',
    source: sampleNotes[0].source,
    version: sampleNotes[0].version,
    revision: 4,
    mode: 'summary-callout',
  });
  assert.equal(proposal.changed, true);
  assert.ok(proposal.proposedSource.includes('> [!NOTE] 要点提炼'));
  assert.ok(proposal.diff.some(item => item.type === 'add'));
  assert.equal(verifyAndApplyRevision(proposal, { id: 'note-lin', revision: 4, version: sampleNotes[0].version }), proposal.proposedSource);
  assert.throws(() => verifyAndApplyRevision(proposal, { id: 'note-lin', revision: 5, version: sampleNotes[0].version }), /发生变化/);
});

test('manuscript consistency check detects character setting conflicts, timeline regressions and unresolved links', () => {
  const report = checkManuscriptConsistency(sampleNotes, {
    scope: { kind: 'manuscript', manuscriptId: 'ms-novel' },
  });
  assert.equal(report.totalChecked, 2);
  assert.equal(report.passed, false);
  assert.ok(report.findings.some(f => f.kind === 'character-setting-conflict' && f.title.includes('林深')));
  assert.ok(report.findings.some(f => f.kind === 'timeline-regression'));
  assert.ok(report.findings.some(f => f.kind === 'unresolved-thread' && f.title.includes('旧灯塔密档')));
});

test('skills candidate generation, evaluation, staleness check and sanitized export preserve provenance without secrets', () => {
  const candidate = generateSkillCandidate({
    name: '长稿设定核查法',
    sourceNotes: [sampleNotes[0]],
    steps: ['提取角色设定卡片', '按章节顺序核对时间线', '汇总未建节点线索'],
  });
  assert.ok(candidate.markdown.includes('category: skill'));
  assert.ok(candidate.markdown.includes('[[chapters/Ch1]]'));

  const freshEval = evaluateSkillNote({ title: candidate.title, source: candidate.markdown }, new Map([['note-lin', 'a'.repeat(64)]]));
  assert.equal(freshEval.passed, true);
  assert.equal(freshEval.needsReview, false);

  const staleEval = evaluateSkillNote({ title: candidate.title, source: candidate.markdown }, new Map([['note-lin', 'f'.repeat(64)]]));
  assert.equal(staleEval.needsReview, true);

  const dirtySkill = candidate.markdown + '\n本地路径：D:\\Secret\\Vault\\note.md 与密钥 sk-abcdef1234567890\n';
  const exported = exportSanitizedSkill(dirtySkill);
  assert.ok(!exported.includes('source_notes:'));
  assert.ok(!exported.includes('D:\\Secret'));
  assert.ok(!exported.includes('sk-abcdef1234567890'));
  assert.ok(exported.includes('[[chapters/Ch1]]'));
});

test('KIWI-460: SSE and NDJSON streaming parser handles split UTF-8 CJK tokens, TTFT telemetry, mid-stream abort, and JSON fallback', async () => {
  assert.equal(parseAiStreamLine(': keep-alive').recognized, false);
  assert.deepEqual(parseAiStreamLine('data: [DONE]'), { done: true, delta: '', model: '', recognized: true });
  assert.equal(
    parseAiStreamLine('data: {"model":"qwen2.5-0.5b","choices":[{"delta":{"content":"双链"}}]}').delta,
    '双链',
  );
  assert.equal(
    parseAiStreamLine('{"model":"qwen2.5","message":{"content":"因果"},"done":false}', 'ollama').delta,
    '因果',
  );

  // Split multi-byte UTF-8 Chinese characters across arbitrary network byte boundaries
  const fullSse = [
    ': llama-server keepalive\n\n',
    'data: {"model":"smollm2-135m","choices":[{"delta":{"role":"assistant"}}]}\n\n',
    'data: {"model":"smollm2-135m","choices":[{"delta":{"content":"知识"}}]}\n\n',
    'data: {"model":"smollm2-135m","choices":[{"delta":{"content":"孤岛推理桥"}}]}\n\n',
    'data: [DONE]\n\n',
  ].join('');
  const rawBytes = new TextEncoder().encode(fullSse);
  const splitSlices = [
    rawBytes.slice(0, 31),
    rawBytes.slice(31, 143), // splits inside UTF-8 / JSON line
    rawBytes.slice(143, 211),
    rawBytes.slice(211),
  ];

  let fakeNow = 1000;
  const deltas = [];
  const sseStream = new ReadableStream({
    start(controller) {
      for (const part of splitSlices) {
        fakeNow += 12;
        controller.enqueue(part);
      }
      controller.close();
    },
  });
  const sseResp = new Response(sseStream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
  const streamedResult = await consumeAiStreamResponse(sseResp, {
    provider: 'local-gguf',
    fallbackModel: 'fallback-gguf',
    nowFn: () => {
      fakeNow += 5;
      return fakeNow;
    },
    onDelta: item => deltas.push(item),
  });
  assert.equal(streamedResult.answer, '知识孤岛推理桥');
  assert.equal(streamedResult.model, 'smollm2-135m');
  assert.equal(streamedResult.streamed, true);
  assert.equal(streamedResult.chunkCount, 2);
  assert.equal(deltas.length, 2);
  assert.equal(deltas[0].text, '知识');
  assert.equal(deltas[1].text, '知识孤岛推理桥');
  assert.ok(streamedResult.ttftMs > 0 && streamedResult.ttftMs <= streamedResult.latencyMs);

  // Mid-stream AbortSignal cancellation
  const abortCtrl = new AbortController();
  let pullIdx = 0;
  const infiniteStream = new ReadableStream({
    pull(controller) {
      pullIdx += 1;
      controller.enqueue(new TextEncoder().encode(`data: {"choices":[{"delta":{"content":"段${pullIdx}"}}]}\n\n`));
    },
  });
  const abortResp = new Response(infiniteStream, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  const seenBeforeAbort = [];
  await assert.rejects(
    consumeAiStreamResponse(abortResp, {
      signal: abortCtrl.signal,
      onDelta: item => {
        seenBeforeAbort.push(item.delta);
        if (seenBeforeAbort.length >= 2) abortCtrl.abort();
      },
    }),
    err => err.name === 'AbortError',
  );
  assert.deepEqual(seenBeforeAbort, ['段1', '段2']);

  // Graceful non-streaming JSON fallback when an endpoint ignores stream: true
  const jsonResp = new Response(
    JSON.stringify({ model: 'mock-json-v1', choices: [{ message: { content: '非流式兼容回退结果' } }] }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  const fallbackResult = await consumeAiStreamResponse(jsonResp, { provider: 'openai-compatible' });
  assert.equal(fallbackResult.answer, '非流式兼容回退结果');
  assert.equal(fallbackResult.streamed, false);
  assert.equal(fallbackResult.chunkCount, 1);
});

test('KIWI-480 / ALGO-010: 2-hop bidirectional graph spreading activation and cross-proximity reranker surface multi-hop evidence while enforcing PRIV-001', () => {
  const qTokens = tokenizeText('经验贝叶斯 权重收敛 步长');
  const tightChunk = tokenizeText('FSRS拟合器采用经验贝叶斯先验控制权重收敛步长，防止小样本过拟合。');
  const scatteredChunk = tokenizeText(
    '本节首先介绍经验贝叶斯的历史背景与概率统计思想。' + '无关背景填充段落。'.repeat(12) + '在另一章节中提及一般神经网络权重收敛以及固定步长策略。',
  );
  const tightScore = computeCrossRerankScore(qTokens, tightChunk, 'FSRS拟合器采用经验贝叶斯先验控制权重收敛步长');
  const scatteredScore = computeCrossRerankScore(qTokens, scatteredChunk, '经验贝叶斯...权重收敛...步长');
  assert.ok(tightScore > scatteredScore, `expected tight proximity (${tightScore}) > scattered (${scatteredScore})`);

  const graphVault = [
    {
      id: 'seed-1',
      title: '量子退火采样调度器',
      relativePath: 'notes/量子退火采样调度器.md',
      folder: 'notes',
      source: '# 量子退火采样调度器\n\n量子退火采样调度器通过动态温度曲线求解组合极值问题，其底层物理约束详见 [[伊辛自旋耦合基底]] 与 [[机密硬件校准参数]]。\n',
    },
    {
      id: 'hop1-1',
      title: '伊辛自旋耦合基底',
      relativePath: 'notes/伊辛自旋耦合基底.md',
      folder: 'notes',
      source: '# 伊辛自旋耦合基底\n\n在 [[量子退火采样调度器]] 运行期间，铁磁耦合矩阵受横向场驱动完成隧穿跃迁，并依赖 [[低温超导谐振腔阻尼]] 抑制热退相干。\n',
    },
    {
      id: 'hop2-1',
      title: '低温超导谐振腔阻尼',
      relativePath: 'notes/低温超导谐振腔阻尼.md',
      folder: 'notes',
      source: '# 低温超导谐振腔阻尼\n\n超导约瑟夫森结在毫开尔文温区维持量子退火采样调度器所需的相干耦合窗口。\n',
    },
    {
      id: 'priv-hop1',
      title: '机密硬件校准参数',
      relativePath: 'notes/机密硬件校准参数.md',
      folder: 'notes',
      source: '---\naiAccess: private\nprivacy: confidential\n---\n# 机密硬件校准参数\n\n量子退火采样调度器的内部绝密偏置电流为 SECRET_BIAS_909。\n',
    },
    {
      id: 'unrelated-1',
      title: '古典园林叠山理水杂记',
      relativePath: 'notes/古典园林叠山理水杂记.md',
      folder: 'notes',
      source: '# 古典园林叠山理水杂记\n\n太湖石讲究瘦皱漏透，与假山池沼相映成趣。\n',
    },
  ];

  const res = searchVaultContext(graphVault, {
    query: '量子退火采样调度器',
    scope: { kind: 'vault' },
    mode: 'hybrid',
    expandLinks: true,
    maxGraphHops: 2,
    limit: 8,
  });

  assert.equal(res.chunks[0].noteId, 'seed-1', 'direct seed hit must rank #1');
  const hop1Hit = res.chunks.find(c => c.noteId === 'hop1-1');
  assert.ok(hop1Hit, '1-hop linked neighbor must be surfaced via graph spreading activation');
  assert.equal(hop1Hit.graphHop, 1);
  assert.ok(hop1Hit.graphScore > 0);
  assert.ok(hop1Hit.graphVia.includes('量子退火采样调度器'));
  assert.ok(!res.chunks.some(c => c.noteId === 'priv-hop1'), 'private/confidential neighbor must have 0 leakage');
  assert.ok(!res.chunks.some(c => c.noteId === 'unrelated-1'), 'unrelated unlinked note must not be surfaced');

  const grounded = answerWithGroundedContext({ question: '量子退火采样调度器的物理约束是什么？', retrieval: res });
  assert.equal(grounded.status, 'grounded');
  assert.ok(grounded.citations.some(c => c.noteId === 'hop1-1' && c.graphHop === 1));
  assert.ok(grounded.retrievalStats.seedNoteCount >= 1);
});

test('KIWI-480 / ALGO-009: checkManuscriptConsistency surfaces natural-language quantitative & stale-claim contradictions with arbitration memos', () => {
  const notes = [
    {
      id: 'arch-old',
      title: '本地推理网关初版规范',
      relativePath: 'spec/本地推理网关初版规范.md',
      folder: 'spec',
      date: '2025-06-10',
      source: '---\ndate: 2025-06-10\n---\n# 本地推理网关初版规范\n\n[[流式推理网关]]的上下文窗口上限设定为 2048 tokens，以兼容早期低配设备。\n',
    },
    {
      id: 'arch-new',
      title: '本地推理网关演进架构',
      relativePath: 'spec/本地推理网关演进架构.md',
      folder: 'spec',
      date: '2026-11-25',
      source: '---\ndate: 2026-11-25\n---\n# 本地推理网关演进架构\n\n升级后，[[流式推理网关]]的上下文窗口上限设定为 8192 tokens。\n',
    },
  ];
  const report = checkManuscriptConsistency(notes, { scope: { kind: 'vault' } });
  assert.equal(report.passed, false);
  const conflict = report.findings.find(f => f.kind === 'stale-claim-conflict');
  assert.ok(conflict, 'expected stale-claim-conflict finding');
  assert.ok(conflict.arbitration?.targetPath.startsWith('wiki/arbitrations/'));
  assert.ok(conflict.arbitration?.markdown.includes('verification: pending-human-review'));
  assert.ok(conflict.arbitration?.markdown.includes('2048 tokens'));
  assert.ok(conflict.arbitration?.markdown.includes('8192 tokens'));
  assert.equal(conflict.arbitration?.resolutionBundle?.hasValidResolution, true);
  assert.ok(conflict.arbitration?.resolutionBundle?.strategies?.['unify-to-b']?.nextNoteSource.includes('8192 tokens'));
  assert.ok(conflict.arbitration?.resolutionBundle?.strategies?.['annotate-a-superseded']?.nextNoteSource.includes('历史归档口径'));
});
