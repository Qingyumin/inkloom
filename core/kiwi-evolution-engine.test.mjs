import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_GGUF_MODEL_CATALOG, resolveLocalGgufSpec, defaultModelProfiles } from './ai-assistant.mjs';
import {
  computeLineDiffSummary,
  synthesizeKiwiConceptStubMarkdown,
  buildLocalLlmKiwiConceptPrompt,
  sanitizeLocalLlmKiwiSummary,
  scanUnresolvedBrokenLinks,
  discoverGroundedOrphanWeaves,
  discoverKiwiFlashcardDistillations,
  synthesizeKiwiFlashcardsDeckMarkdown,
  buildLocalLlmKiwiFlashcardPrompt,
  sanitizeLocalLlmKiwiFlashcardAnswer,
  discoverKiwiCausalBridges,
  synthesizeKiwiCausalBridgeMarkdown,
  buildLocalLlmKiwiBridgePrompt,
  sanitizeLocalLlmKiwiBridgeSummary,
  normalizeContradictionUnit,
  scanKiwiCrossNoteContradictions,
  buildLocalLlmKiwiArbitrationPrompt,
  synthesizeKiwiContradictionArbitrationMarkdown,
  synthesizeKiwiResolvedArbitrationMarkdown,
  planKiwiArbitrationResolution,
  buildKiwiArbitrationResolutionBundle,
  scanPendingKiwiArbitrationMemos,
  planKiwiEvolutionCycle,
  createKiwiRollbackBatch,
  appendKiwiEvolutionLedgerMarkdown,
} from './kiwi-evolution-engine.mjs';
import { lintKarpathyWiki, runKarpathyWikiCompiler } from './karpathy-wiki-chronicle.mjs';
import { IndexSynchronizationService } from './index-service.mjs';

test('KIWI-440: LOCAL_GGUF_MODEL_CATALOG exposes SmolLM2-135M, Qwen2.5-0.5B and Qwen2.5-1.5B free Apache-2.0 tiers', () => {
  assert.equal(LOCAL_GGUF_MODEL_CATALOG.length, 3);
  assert.equal(LOCAL_GGUF_MODEL_CATALOG[0].id, 'smollm2-135m');
  assert.equal(LOCAL_GGUF_MODEL_CATALOG[1].id, 'qwen2.5-0.5b');
  assert.equal(LOCAL_GGUF_MODEL_CATALOG[2].id, 'qwen2.5-1.5b');

  const qwen05 = resolveLocalGgufSpec('qwen2.5:0.5b-instruct-q4_k_m');
  assert.equal(qwen05.fileName, 'qwen2.5-0.5b-instruct-q4_k_m.gguf');
  assert.equal(qwen05.contextSize, 4096);

  const custom = resolveLocalGgufSpec('my-custom-tiny-q4.gguf');
  assert.equal(custom.custom, true);
  assert.equal(custom.fileName, 'my-custom-tiny-q4.gguf');

  const profiles = defaultModelProfiles();
  assert.ok(profiles.some(p => p.id === 'local-gguf-qwen25-05b' && p.provider === 'local-gguf'));
  assert.ok(profiles.some(p => p.id === 'local-gguf-qwen25-15b' && p.provider === 'local-gguf'));
});

test('KIWI-440: computeLineDiffSummary accurately reports added and removed line deltas', () => {
  const before = '# 标题\n第一行保持不变\n旧的第二行';
  const after = '# 标题\n第一行保持不变\n新的第二行\n新增第三行';
  const diff = computeLineDiffSummary(before, after);
  assert.equal(diff.changed, true);
  assert.equal(diff.removedLines, 1);
  assert.equal(diff.addedLines, 2);
  assert.ok(diff.previewLines.some(l => l.startsWith('+ 新的第二行')));
  assert.ok(diff.previewLines.some(l => l.startsWith('- 旧的第二行')));
});

test('KIWI-440: scanUnresolvedBrokenLinks detects dangling [[WikiLinks]] with exact caller snippets while ignoring existing notes and private notes', () => {
  const allNotes = [
    {
      id: 'n1',
      title: '架构设计手记',
      relativePath: 'notes/arch.md',
      source: '# 架构设计手记\n我们在本地端引入 [[向量漏斗检索]] 与 [[已存在概念]] 来提升召回精度。',
    },
    {
      id: 'n2',
      title: '性能优化复盘',
      relativePath: 'notes/perf.md',
      source: '# 性能优化复盘\n实测表明 [[向量漏斗检索#二阶段重排]] 能在 15ms 内完成过滤。',
    },
    {
      id: 'n3',
      title: '已存在概念',
      relativePath: 'wiki/entities/已存在概念.md',
      source: '# 已存在概念\n这是一个已有百科词条。',
    },
    {
      id: 'n4-priv',
      title: '私密日记',
      relativePath: 'diary/secret.md',
      source: '---\naiAccess: private\n---\n# 私密日记\n这里提到了 [[绝密未建概念]]，绝不可被扫描自写。',
    },
  ];
  const aiVisible = allNotes.filter(n => n.id !== 'n4-priv');
  const broken = scanUnresolvedBrokenLinks(aiVisible, allNotes);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].conceptName, '向量漏斗检索');
  assert.equal(broken[0].callerCount, 2);
  assert.equal(broken[0].callers[0].title, '架构设计手记');
  assert.ok(broken[0].callers[0].snippet.includes('[[向量漏斗检索]]'));
});

test('KIWI-440: synthesizeKiwiConceptStubMarkdown self-writes grounded concept stubs and preserves user manual ## sections', () => {
  const callers = [
    { id: 'n1', title: '架构设计手记', line: 2, snippet: '我们在本地端引入 [[向量漏斗检索]] 来提升召回精度。' },
    { id: 'n2', title: '性能优化复盘', line: 2, snippet: '实测 [[向量漏斗检索]] 能在 15ms 内完成过滤。' },
  ];
  const initialStub = synthesizeKiwiConceptStubMarkdown('向量漏斗检索', callers, { today: '2026-12-05' });
  assert.ok(initialStub.includes('kiwi_generated: true'));
  assert.ok(initialStub.includes('# 向量漏斗检索'));
  assert.ok(initialStub.includes('[[架构设计手记]]'));
  assert.ok(initialStub.includes('[[性能优化复盘]]'));

  const withUserNotes = `${initialStub}\n## 我的研究批注\n这是我亲手补充的推导公式 $E=mc^2$，重算时绝不能丢失。\n`;
  const regenerated = synthesizeKiwiConceptStubMarkdown('向量漏斗检索', callers, {
    existingSource: withUserNotes,
    llmSummary: '<think>internal</think>```markdown\n向量漏斗检索是一种先粗筛再精排的本地双阶段检索机制。\n```',
    modelLabel: 'qwen2.5:0.5b-instruct-q4_k_m',
    today: '2026-12-05',
  });
  assert.ok(regenerated.includes('向量漏斗检索是一种先粗筛再精排的本地双阶段检索机制。'));
  assert.ok(!regenerated.includes('<think>'));
  assert.ok(regenerated.includes('## 我的研究批注'));
  assert.ok(regenerated.includes('这是我亲手补充的推导公式 $E=mc^2$，重算时绝不能丢失。'));
});

test('KIWI-440: sanitizeLocalLlmKiwiSummary and buildLocalLlmKiwiConceptPrompt strip reasoning wrappers and enforce length bounds', () => {
  const prompt = buildLocalLlmKiwiConceptPrompt('知识图谱', [
    { title: '笔记A', line: 5, snippet: '知识图谱通过实体和关系连接零散卡片。' },
  ]);
  assert.ok(prompt.systemPrompt.includes('严禁编造'));
  assert.ok(prompt.userPrompt.includes('《笔记A》第 5 行'));

  const dirty = '<think>思考过程...</think>\n```text\n# 标题干扰\n知识图谱通过实体和关系连接零散卡片，形成可追溯的双链知识网络。\n```';
  const clean = sanitizeLocalLlmKiwiSummary(dirty);
  assert.equal(clean, '知识图谱通过实体和关系连接零散卡片，形成可追溯的双链知识网络。');
  assert.equal(sanitizeLocalLlmKiwiSummary('太短'), '');
});

test('KIWI-440: discoverGroundedOrphanWeaves weaves genuine semantic orphans while refusing unrelated noise notes', () => {
  const notes = [
    {
      id: 'hub-1',
      title: '分布式共识协议总览',
      folder: 'cs',
      relativePath: 'cs/consensus-hub.md',
      source: '# 分布式共识协议总览\n探讨 Raft 选主、日志复制与 [[状态机安全]] 的核心机制。 #分布式 #共识',
    },
    {
      id: 'hub-2',
      title: '状态机安全',
      folder: 'cs',
      relativePath: 'cs/state-machine.md',
      source: '# 状态机安全\n参考 [[分布式共识协议总览]]，保证已提交日志不会丢失。 #分布式',
    },
    {
      id: 'orphan-real',
      title: 'Raft任期与选主超时笔记',
      folder: 'cs',
      relativePath: 'cs/raft-timeout.md',
      source: '# Raft任期与选主超时笔记\n在分布式共识协议总览中，随机化选举超时能有效避免选票瓜分与活锁。 #分布式 #共识',
    },
    {
      id: 'orphan-noise',
      title: '周末买菜清单',
      folder: 'life',
      relativePath: 'life/grocery.md',
      source: '# 周末买菜清单\n西红柿两个、鸡蛋一盒、生姜一块、酱油一瓶。',
    },
  ];
  const weaves = discoverGroundedOrphanWeaves(notes);
  assert.ok(weaves.some(w => w.orphanId === 'orphan-real' && w.hubTitle === '分布式共识协议总览'));
  assert.ok(!weaves.some(w => w.orphanId === 'orphan-noise'), 'Unrelated grocery note must NEVER be force-linked');
});

test('KIWI-440: planKiwiEvolutionCycle enforces aiAccess: private isolation and plans broken-link + orphan actions', () => {
  const notes = [
    {
      id: 'pub-1',
      title: '双链自进化导论',
      folder: '',
      relativePath: '双链自进化导论.md',
      source: '# 双链自进化导论\n通过 [[概念自动结晶]] 与 [[知识拓扑巡检]] 让笔记库持续生长。 #kiwi',
    },
    {
      id: 'pub-2',
      title: '知识拓扑巡检',
      folder: '',
      relativePath: '知识拓扑巡检.md',
      source: '# 知识拓扑巡检\n承接 [[双链自进化导论]]，持续检测断链与孤岛。 #kiwi',
    },
    {
      id: 'pub-orphan',
      title: '本地小模型离线守卫实践',
      folder: '',
      relativePath: '本地小模型离线守卫实践.md',
      source: '# 本地小模型离线守卫实践\n结合双链自进化导论，使用本地 GGUF 模型在不联网条件下润色卡片。 #kiwi',
    },
    {
      id: 'priv-1',
      title: '个人财务密码本',
      folder: '',
      relativePath: '个人财务密码本.md',
      source: '---\naiAccess: private\n---\n# 个人财务密码本\n包含 [[私密未建账户]]，严禁出现在自检列表。',
    },
  ];

  const plan = planKiwiEvolutionCycle(notes, { today: '2026-12-05' });
  assert.equal(plan.stats.skippedPrivateCount, 1);
  assert.ok(plan.actions.some(a => a.kind === 'heal-broken-link' && a.conceptName === '概念自动结晶'));
  assert.ok(!plan.actions.some(a => a.conceptName === '私密未建账户'));
  assert.ok(plan.actions.some(a => a.kind === 'weave-orphan' && a.noteId === 'pub-orphan'));
});

test('KIWI-440: createKiwiRollbackBatch and appendKiwiEvolutionLedgerMarkdown produce lossless rollback metadata and audit trail', () => {
  const batch = createKiwiRollbackBatch({
    batchId: 'kiwi-test-01',
    timestamp: '2026-12-05T12:00:00.000Z',
    modelUsed: 'qwen2.5:0.5b-instruct-q4_k_m',
    entries: [
      {
        relativePath: 'wiki/entities/概念自动结晶.md',
        cleanName: '概念自动结晶',
        folder: 'wiki/entities',
        actionKind: 'heal-broken-link',
        existedBefore: false,
        previousSource: '',
        appliedSource: '# 概念自动结晶\n...',
      },
      {
        relativePath: '本地小模型离线守卫实践.md',
        noteId: 'pub-orphan',
        actionKind: 'weave-orphan',
        existedBefore: true,
        previousSource: '# 原文',
        appliedSource: '# 原文\n\n## 关联脉络\n- [[双链自进化导论]]',
      },
    ],
  });
  assert.equal(batch.batchId, 'kiwi-test-01');
  assert.equal(batch.entries.length, 2);
  assert.equal(batch.entries[0].existedBefore, false);
  assert.equal(batch.entries[1].previousSource, '# 原文');

  const ledgerMd = appendKiwiEvolutionLedgerMarkdown('', {
    batchId: 'kiwi-test-01',
    timestamp: '2026-12-05 20:00:00',
    modelUsed: 'qwen2.5:0.5b-instruct-q4_k_m',
    healthBefore: 88,
    appliedActions: [
      { badge: '断链概念自写', targetPath: 'wiki/entities/概念自动结晶.md', title: '自写断链概念卡' },
    ],
    skippedPrivateCount: 1,
    isRollback: false,
  });
  assert.ok(ledgerMd.includes('wiki/evolution-ledger.md'));
  assert.ok(ledgerMd.includes('(`kiwi-test-01`)'));
  assert.ok(ledgerMd.includes('**隐私隔离跳过**：1 篇'));
});

test('KIWI-440: lintKarpathyWiki excludes wiki/evolution-ledger.md from orphanWikiPages', () => {
  const notes = [
    {
      id: 'ledger',
      title: 'KIWI 自进化总账',
      folder: 'wiki',
      relativePath: 'wiki/evolution-ledger.md',
      source: '# KIWI 自写 · 自检 · 自进化演进总账 (wiki/evolution-ledger.md)\n\n## [2026-12-05] 自检自写进化 · 批次 `kiwi-1`',
    },
  ];
  const lint = lintKarpathyWiki(notes, [], []);
  assert.equal(lint.orphanWikiPages.length, 0);
});

test('KIWI-440: IndexSynchronizationService handles subkind kiwi-evolution end-to-end', async () => {
  const memCache = {
    async load() { return new Map(); },
    async save() {},
  };
  const svc = new IndexSynchronizationService({ cache: memCache });
  const raw = [
    {
      id: 'a',
      name: '认知飞轮总纲.md',
      relativePath: '认知飞轮总纲.md',
      source: '# 认知飞轮总纲\n依托 [[知识增量自检]] 构建个人双链系统。',
    },
  ];
  const snap = await svc.update({
    scope: 'kiwi-test-vault',
    ids: ['a'],
    upserts: raw,
    removed: [],
    activeId: 'a',
  });
  const response = await svc.query({
    id: 'kiwi-q-1',
    kind: 'ai',
    scope: 'kiwi-test-vault',
    version: snap.version,
    options: { subkind: 'kiwi-evolution', today: '2026-12-05' },
  });
  assert.equal(response.result.status, 'ready');
  assert.equal(response.result.stats.brokenConceptCount, 1);
  assert.equal(response.result.actions[0].kind, 'heal-broken-link');
  assert.equal(response.result.actions[0].targetPath, 'wiki/entities/知识增量自检.md');
});

test('KIWI-450: discoverKiwiFlashcardDistillations & planKiwiEvolutionCycle distill grounded FSRS flashcards with strict privacy isolation, idempotency, and schedule preservation', () => {
  const vaultNotes = [
    {
      id: 'ent-1',
      title: '自由间隔重复算法',
      cleanTitle: '自由间隔重复算法',
      folder: 'wiki/entities',
      relativePath: 'wiki/entities/自由间隔重复算法.md',
      source: '---\ntitle: "自由间隔重复算法"\ncategory: wiki-entity\n---\n# 自由间隔重复算法\n\n## 概念脉络综述\n\n基于幂律遗忘曲线实时追踪记忆稳定性 S 与项目难度 D 的开源自适应排程模型，源自 [[认知科学导论]]。\n',
    },
    {
      id: 'note-bold',
      title: '双链卡片写作法',
      cleanTitle: '双链卡片写作法',
      folder: 'notes',
      relativePath: 'notes/双链卡片写作法.md',
      source: '# 双链卡片写作法\n\n- **最小信息原则**：每张知识闪卡只检验单一可验证的原子命题，避免复合追问导致回忆阻塞。\n',
    },
    {
      id: 'priv-conf',
      title: '商业机密备忘',
      cleanTitle: '商业机密备忘',
      folder: 'private',
      relativePath: 'private/商业机密备忘.md',
      source: '---\nprivacy: confidential\n---\n# 商业机密备忘\n\n- **机密定价系数**：内部绝密折扣公式，严禁提炼进入任何闪卡牌组。\n',
    },
  ];

  const plan = planKiwiEvolutionCycle(vaultNotes, { today: '2026-12-06' });
  assert.equal(plan.stats.skippedPrivateCount, 1);
  assert.equal(plan.stats.flashcardDistillCount, 2);

  const distillAction = plan.actions.find(a => a.kind === 'distill-kiwi-flashcards');
  assert.ok(distillAction, 'expected distill-kiwi-flashcards action');
  assert.equal(distillAction.targetPath, 'wiki/flashcards-deck.md');
  assert.ok(distillAction.nextSource.includes('自由间隔重复算法'));
  assert.ok(distillAction.nextSource.includes('最小信息原则'));
  assert.ok(distillAction.nextSource.includes('[[双链卡片写作法]]'));
  assert.ok(distillAction.nextSource.includes('algo=fsrs)'));
  assert.ok(!distillAction.nextSource.includes('机密定价系数'), 'confidential note must NEVER leak into flashcards deck');

  // Preserve reviewed @sr schedule + user manual ## section when incrementally updating deck, and verify idempotency
  const reviewedDeck = distillAction.nextSource.replace(
    /interval=1,ease=2\.50,reps=0,s=3\.17,d=5\.28,lapses=0,algo=fsrs/,
    'interval=9,ease=2.72,reps=2,s=9.40,d=4.15,lapses=0,last=2026-12-06,algo=fsrs',
  ) + '\n## 我的复习心得\n这段人工批注在增量提炼时必须 100% 保留。\n';

  const secondPlan = planKiwiEvolutionCycle([
    ...vaultNotes,
    {
      id: 'deck-1',
      title: 'KIWI 知识内化闪卡牌组',
      cleanTitle: 'KIWI 知识内化闪卡牌组',
      folder: 'wiki',
      relativePath: 'wiki/flashcards-deck.md',
      source: reviewedDeck,
    },
  ], { today: '2026-12-06' });
  assert.equal(secondPlan.stats.flashcardDistillCount, 0);
  assert.ok(!secondPlan.actions.some(a => a.kind === 'distill-kiwi-flashcards'));

  // Adding a new concept appends only the new card while preserving the reviewed card's s=9.40 schedule and user ## section
  const merged = synthesizeKiwiFlashcardsDeckMarkdown(reviewedDeck, [
    {
      term: '提取练习效应',
      question: '什么是「提取练习效应」？',
      rawAnswer: '主动从记忆中检索概念比重复被动阅读更能强化神经突触连接。',
      provenanceSuffix: '（溯源：[[认知科学导论]]）',
      initialTag: '@sr(due=2026-12-06,interval=1,ease=2.50,reps=0,s=3.17,d=5.28,lapses=0,algo=fsrs)',
      markdownBlock: 'Q: 什么是「提取练习效应」？\nA: 主动从记忆中检索概念比重复被动阅读更能强化神经突触连接。 （溯源：[[认知科学导论]]） @sr(due=2026-12-06,interval=1,ease=2.50,reps=0,s=3.17,d=5.28,lapses=0,algo=fsrs)',
    },
  ], { today: '2026-12-06' });
  assert.ok(merged.includes('s=9.40,d=4.15,lapses=0,last=2026-12-06,algo=fsrs'));
  assert.ok(merged.includes('提取练习效应'));
  assert.ok(merged.includes('## 我的复习心得'));

  // Local GGUF prompt & sanitizer strip reasoning blocks cleanly
  const prompt = buildLocalLlmKiwiFlashcardPrompt(distillAction.candidateCards[0]);
  assert.ok(prompt.systemPrompt.includes('严禁编造'));
  const cleanAns = sanitizeLocalLlmKiwiFlashcardAnswer('<think>reasoning</think>A: 基于幂律遗忘曲线动态追踪稳定性与难度的开源记忆排程模型。');
  assert.equal(cleanAns, '基于幂律遗忘曲线动态追踪稳定性与难度的开源记忆排程模型。');

  // lintKarpathyWiki must not report wiki/flashcards-deck.md as an orphan wiki page
  const lint = lintKarpathyWiki([
    {
      id: 'deck-1',
      title: 'KIWI 知识内化闪卡牌组',
      folder: 'wiki',
      relativePath: 'wiki/flashcards-deck.md',
      source: merged,
    },
  ], [], []);
  assert.equal(lint.orphanWikiPages.length, 0);
});

test('KIWI-460: discoverKiwiCausalBridges connects multi-note disconnected islands with verbatim causal provenance, topological idempotency, privacy isolation, and annotation-preserving recompute', () => {
  // Island A (2 interconnected neuroscience notes -> degree >= 1, so 0 single-note orphans!)
  // Island B (2 interconnected learning-algorithm notes -> degree >= 1, so 0 single-note orphans!)
  // Confidential Note C -> mentions the exact same pivot & causal cue, must be 100% isolated!
  const islandNotes = [
    {
      id: 'neuro-1',
      title: '慢波睡眠与海马体重放',
      cleanTitle: '慢波睡眠与海马体重放',
      folder: 'neuro',
      relativePath: 'neuro/慢波睡眠与海马体重放.md',
      source: [
        '# 慢波睡眠与海马体重放',
        '',
        '本篇与 [[皮层突触稳态重塑]] 构成睡眠神经巩固专题。',
        '深度慢波睡眠期间海马体高频尖波涟漪会重放日间编码轨迹，从而显著强化新皮层长期记忆稳定度。',
      ].join('\n'),
    },
    {
      id: 'neuro-2',
      title: '皮层突触稳态重塑',
      cleanTitle: '皮层突触稳态重塑',
      folder: 'neuro',
      relativePath: 'neuro/皮层突触稳态重塑.md',
      source: [
        '# 皮层突触稳态重塑',
        '',
        '承接 [[慢波睡眠与海马体重放]]，突触权重下调修剪冗余噪声连接，进而降低次日新知识编码能耗。',
      ].join('\n'),
    },
    {
      id: 'algo-1',
      title: 'FSRS自适应间隔排程',
      cleanTitle: 'FSRS自适应间隔排程',
      folder: 'learning',
      relativePath: 'learning/FSRS自适应间隔排程.md',
      source: [
        '# FSRS自适应间隔排程',
        '',
        '结合 [[遗忘临界点提取测试]] 进行动态复习间隔推算。',
        '当学习者在可提取性降至临界值附近成功回忆时，记忆稳定度呈指数级跃升，因此能够大幅拉长下一轮复习周期。',
      ].join('\n'),
    },
    {
      id: 'algo-2',
      title: '遗忘临界点提取测试',
      cleanTitle: '遗忘临界点提取测试',
      folder: 'learning',
      relativePath: 'learning/遗忘临界点提取测试.md',
      source: [
        '# 遗忘临界点提取测试',
        '',
        '服务于 [[FSRS自适应间隔排程]] 的检索难度校准机制，过度提前复习会导致稳定度增益衰减。',
      ].join('\n'),
    },
    {
      id: 'secret-island',
      title: '内部绝密算法参数实验',
      cleanTitle: '内部绝密算法参数实验',
      folder: 'private',
      relativePath: 'private/内部绝密算法参数实验.md',
      source: [
        '---',
        'privacy: confidential',
        '---',
        '# 内部绝密算法参数实验',
        '',
        '秘密实验代号 X-999：由于私有惩罚因子驱动记忆稳定度突变，因此严禁对外同步。',
      ].join('\n'),
    },
  ];

  // Single-note orphan weaver sees 0 orphans because every public note has degree >= 1
  const publicOnly = islandNotes.slice(0, 4);
  assert.equal(discoverGroundedOrphanWeaves(publicOnly).length, 0);

  const plan = planKiwiEvolutionCycle(islandNotes, { today: '2026-12-06' });
  assert.equal(plan.stats.skippedPrivateCount, 1);
  assert.equal(plan.stats.orphanWeaveCount, 0);
  assert.equal(plan.stats.causalBridgeCount, 1);

  const bridgeAction = plan.actions.find(a => a.kind === 'weave-kiwi-causal-bridge');
  assert.ok(bridgeAction, 'expected weave-kiwi-causal-bridge action');
  assert.equal(bridgeAction.folder, 'wiki/bridges');
  assert.ok(bridgeAction.targetPath.startsWith('wiki/bridges/'));
  assert.ok(bridgeAction.pivotTerm.includes('记忆稳定度'));
  assert.ok(bridgeAction.nextSource.includes('category: wiki-causal-bridge'));
  assert.ok(bridgeAction.nextSource.includes('verification: pending-human-review'));
  assert.ok(bridgeAction.nextSource.includes('[[慢波睡眠与海马体重放]]'));
  assert.ok(bridgeAction.nextSource.includes('[[FSRS自适应间隔排程]]'));
  assert.ok(!bridgeAction.nextSource.includes('X-999'), 'confidential note must never leak into causal bridge');
  assert.ok(!/\d+%\s*置信度/.test(bridgeAction.nextSource), 'must report raw cosine rather than fake percentage confidence');

  // Local GGUF bridge prompt & sanitizer strip <think> and fake confidence percentages
  const bridgePrompt = buildLocalLlmKiwiBridgePrompt(bridgeAction.bridge);
  assert.ok(bridgePrompt.systemPrompt.includes('严禁编造'));
  const cleanedLlm = sanitizeLocalLlmKiwiBridgeSummary('<think>step 1</think>慢波睡眠通过海马体重放巩固新皮层记忆稳定度，而间隔提取在遗忘临界点进一步倍增该稳定度（98.5% 置信度）。');
  assert.ok(cleanedLlm.includes('慢波睡眠通过海马体重放巩固新皮层记忆稳定度'));
  assert.ok(!cleanedLlm.includes('98.5%'));

  // Topological idempotency: once the bridge note exists in the vault with user annotations, the two islands merge into 1 connected component!
  const bridgeNoteWithUserSection = {
    id: 'bridge-1',
    title: `推理桥 · ${bridgeAction.pivotTerm}（FSRS自适应间隔排程 ⇄ 慢波睡眠与海马体重放）`,
    cleanTitle: `推理桥 · ${bridgeAction.pivotTerm}（FSRS自适应间隔排程 ⇄ 慢波睡眠与海马体重放）`,
    stem: bridgeAction.cleanName,
    folder: 'wiki/bridges',
    relativePath: bridgeAction.targetPath,
    source: bridgeAction.nextSource + '\n## 人工批注与推演验证\n实测睡前完成临界点复习后次日晨检稳定度最高。\n',
  };
  const bridgedVault = [...islandNotes, bridgeNoteWithUserSection];
  const secondPlan = planKiwiEvolutionCycle(bridgedVault, { today: '2026-12-06' });
  assert.equal(secondPlan.stats.causalBridgeCount, 0, 'merged islands must not re-emit duplicate causal bridge');

  // Master index & Wiki Lint: wiki/bridges/* is indexed in wiki/index.md with 0 orphan warnings
  const compiled = runKarpathyWikiCompiler(bridgedVault.slice(0, 4).concat([bridgeNoteWithUserSection]), [], { today: '2026-12-06' });
  assert.ok(compiled.indexMarkdown.includes('跨孤岛隐含因果推理桥'));
  assert.ok(compiled.indexMarkdown.includes(bridgeAction.targetPath));
  const lintWithIndex = lintKarpathyWiki([
    ...bridgedVault.slice(0, 4),
    bridgeNoteWithUserSection,
    {
      id: 'wiki-idx',
      title: 'Karpathy Wiki 知识晶体总目录 (index.md)',
      folder: 'wiki',
      relativePath: 'wiki/index.md',
      source: compiled.indexMarkdown,
    },
  ], [], []);
  assert.equal(lintWithIndex.orphanWikiPages.length, 0);

  // Upstream edit invalidates fingerprint -> recompute-stale-wiki refreshes bridge while 100% preserving user ## section
  const editedVault = bridgedVault.map(n =>
    n.id === 'neuro-1'
      ? {
          ...n,
          source: n.source + '\n补充实验：慢波睡眠剥夺会导致次日长期记忆稳定度下降约四成。',
        }
      : n,
  );
  const recomputePlan = planKiwiEvolutionCycle(editedVault, { today: '2026-12-07' });
  const recomputeAct = recomputePlan.actions.find(a => a.kind === 'recompute-stale-wiki' && a.targetPath === bridgeAction.targetPath);
  assert.ok(recomputeAct, 'expected recompute-stale-wiki when bridged source note changes');
  assert.equal(recomputeAct.preservedAnnotations, true);
  assert.ok(recomputeAct.nextSource.includes('## 人工批注与推演验证'));
  assert.ok(recomputeAct.nextSource.includes('实测睡前完成临界点复习后次日晨检稳定度最高'));

  // KIWI-470: wiki/fsrs-review-log.md is treated as a clean system ledger (0 orphan warnings, exposes fsrsReviewCount)
  const fsrsLogNote = {
    id: 'fsrs-log-1',
    title: 'FSRS-5 匿名复习日志与个性化权重账本',
    folder: 'wiki',
    relativePath: 'wiki/fsrs-review-log.md',
    source: [
      '---',
      'title: "FSRS-5 匿名复习日志与个性化权重账本"',
      'category: wiki-fsrs-log',
      'fsrs_weights: [0.40255, 1.18385, 5.25, 18.0, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]',
      '---',
      '# FSRS-5 匿名复习日志',
      '- `fsrs-rev` | key=c-12345678 | date=2026-12-01 | rating=3 | dt=0 | reps=0 | lapses=0 | s0=0.00 | d0=5.20 | s1=5.25 | d1=5.20 | ivl=5',
      '- `fsrs-rev` | key=c-12345678 | date=2026-12-06 | rating=3 | dt=5 | reps=1 | lapses=0 | s0=5.25 | d0=5.20 | s1=14.10 | d1=5.20 | ivl=14',
    ].join('\n'),
  };
  const lintWithFsrsLog = lintKarpathyWiki([
    ...bridgedVault.slice(0, 4),
    bridgeNoteWithUserSection,
    fsrsLogNote,
    {
      id: 'wiki-idx',
      title: 'Karpathy Wiki 知识晶体总目录 (index.md)',
      folder: 'wiki',
      relativePath: 'wiki/index.md',
      source: compiled.indexMarkdown,
    },
  ], [], []);
  assert.equal(lintWithFsrsLog.orphanWikiPages.length, 0, 'wiki/fsrs-review-log.md must never be flagged as an orphan wiki page');

  const planWithFsrsLog = planKiwiEvolutionCycle([...bridgedVault, fsrsLogNote], { today: '2026-12-07' });
  assert.equal(planWithFsrsLog.stats.fsrsReviewCount, 2);
  assert.equal(planWithFsrsLog.stats.fsrsCustomWeightsActive, true);
});

test('KIWI-480 / ALGO-009: scanKiwiCrossNoteContradictions detects quantitative, polarity, and stale-claim conflicts while ignoring unit-equivalent statements and private notes', () => {
  // Unit normalization check: 2048 MB === 2 GB and 2000 ms === 2 s
  const mbUnit = normalizeContradictionUnit('MB');
  const gbUnit = normalizeContradictionUnit('GB');
  assert.equal(mbUnit.family, gbUnit.family);
  assert.equal(2048 * mbUnit.scale, 2 * gbUnit.scale);

  const vaultNotes = [
    {
      id: 'spec-a',
      title: '向量检索引擎设计规范',
      cleanTitle: '向量检索引擎设计规范',
      folder: 'design',
      relativePath: 'design/向量检索引擎设计规范.md',
      date: '2025-05-01',
      source: [
        '---',
        'date: 2025-05-01',
        '---',
        '# 向量检索引擎设计规范',
        '',
        '[[本地混合索引器]]的响应延迟阈值设定为 250 ms，且单库内存缓存容量上限为 2048 MB。',
        '[[离线同步守护]]在冷启动阶段必须开启全量哈希校验。',
      ].join('\n'),
    },
    {
      id: 'spec-b',
      title: '向量检索引擎压测基线',
      cleanTitle: '向量检索引擎压测基线',
      folder: 'ops',
      relativePath: 'ops/向量检索引擎压测基线.md',
      date: '2026-11-18',
      source: [
        '---',
        'date: 2026-11-18',
        '---',
        '# 向量检索引擎压测基线',
        '',
        '[[本地混合索引器]]的响应延迟阈值设定为 80 ms，且单库内存缓存容量上限为 2 GB。',
      ].join('\n'),
    },
    {
      id: 'spec-c',
      title: '极速启动调优手记',
      cleanTitle: '极速启动调优手记',
      folder: 'ops',
      relativePath: 'ops/极速启动调优手记.md',
      source: [
        '# 极速启动调优手记',
        '',
        '[[离线同步守护]]在冷启动阶段严禁开启全量哈希校验，否则会拖慢首屏响应。',
      ].join('\n'),
    },
    {
      id: 'spec-private',
      title: '内控绝密压测底稿',
      cleanTitle: '内控绝密压测底稿',
      folder: 'secret',
      relativePath: 'secret/内控绝密压测底稿.md',
      source: [
        '---',
        'aiAccess: private',
        '---',
        '# 内控绝密压测底稿',
        '',
        '[[本地混合索引器]]的响应延迟阈值设定为 9999 ms（SECRET_INTERNAL_9999）。',
      ].join('\n'),
    },
  ];

  const conflicts = scanKiwiCrossNoteContradictions(vaultNotes, { maxFindings: 10 });
  // Expect exactly 2 genuine conflicts:
  // 1) 本地混合索引器 · 响应延迟阈值 (250 ms vs 80 ms, stale-claim-conflict due to 2025-05-01 vs 2026-11-18)
  // 2) 离线同步守护 · 开启全量哈希校验 (必须 vs 严禁, polarity-conflict)
  // And 0 false conflict on 2048 MB vs 2 GB, and 0 leakage from spec-private!
  assert.equal(conflicts.length, 2);
  assert.ok(!conflicts.some(c => c.attribute.includes('内存缓存容量')), '2048 MB === 2 GB must not be flagged as a conflict');
  assert.ok(!JSON.stringify(conflicts).includes('SECRET_INTERNAL_9999'), 'private note must have 0 leakage');

  const staleConflict = conflicts.find(c => c.contradictionKind === 'stale-claim-conflict');
  assert.ok(staleConflict, 'expected temporal supersession stale-claim-conflict');
  assert.equal(staleConflict.subject, '本地混合索引器');
  assert.equal(staleConflict.valueA, '250 ms');
  assert.equal(staleConflict.valueB, '80 ms');
  assert.ok(staleConflict.daysDelta > 300);

  // Trailing subordinate-clause [[wikilink]] after a comma must never hijack the leading clause's subject
  const trailingClauseConflicts = scanKiwiCrossNoteContradictions([
    {
      id: 'res-old',
      title: '极光量子谐振旧规',
      cleanTitle: '极光量子谐振旧规',
      relativePath: 'specs/极光量子谐振旧规.md',
      source: '# 极光量子谐振旧规\n极光量子谐振窗口默认设为 2048 tokens，并遵循 [[塞曼超精细冷阱规范]]。\n',
    },
    {
      id: 'res-new',
      title: '极光量子谐振新规',
      cleanTitle: '极光量子谐振新规',
      relativePath: 'specs/极光量子谐振新规.md',
      source: '# 极光量子谐振新规\n极光量子谐振窗口默认设为 4096 tokens，从而容纳多跳证据链。\n',
    },
  ]);
  assert.equal(trailingClauseConflicts.length, 1);
  assert.equal(trailingClauseConflicts[0].contradictionKind, 'quantitative-conflict');
  assert.notEqual(trailingClauseConflicts[0].subject, '塞曼超精细冷阱规范');

  const polarityConflict = conflicts.find(c => c.contradictionKind === 'polarity-conflict');
  assert.ok(polarityConflict, 'expected normative polarity-conflict');
  assert.equal(polarityConflict.subject, '离线同步守护');

  const prompt = buildLocalLlmKiwiArbitrationPrompt(staleConflict);
  assert.ok(prompt.includes('严禁编造'));
  assert.ok(prompt.includes('250 ms') && prompt.includes('80 ms'));

  // Full KIWI Evolution cycle planning, idempotency, wiki/index.md sync, and annotation-preserving recompute
  const plan = planKiwiEvolutionCycle(vaultNotes, { today: '2026-12-07' });
  assert.equal(plan.stats.contradictionCount, 2);
  assert.equal(plan.stats.skippedPrivateCount, 1);
  const arbAction = plan.actions.find(a => a.kind === 'arbitrate-kiwi-contradiction' && a.conflict.subject === '本地混合索引器');
  assert.ok(arbAction);
  assert.equal(arbAction.safeAutoApply, false, 'contradiction arbitration must require explicit user confirmation');
  assert.equal(arbAction.folder, 'wiki/arbitrations');
  assert.ok(arbAction.nextSource.includes('category: wiki-arbitration'));
  assert.ok(arbAction.nextSource.includes('verification: pending-human-review'));

  const arbNoteWithHumanVerdict = {
    id: 'arb-1',
    title: '冲突裁决 · 本地混合索引器（响应延迟阈值）',
    cleanTitle: '冲突裁决 · 本地混合索引器（响应延迟阈值）',
    stem: arbAction.cleanName,
    folder: 'wiki/arbitrations',
    relativePath: arbAction.targetPath,
    source: arbAction.nextSource + '\n## 人工裁决结论\n已确认 80 ms 为 v4.8 生产现行阈值，旧版 250 ms 仅保留作历史参考。\n',
  };
  const vaultAfterArb = [...vaultNotes, arbNoteWithHumanVerdict];
  const secondPlan = planKiwiEvolutionCycle(vaultAfterArb, { today: '2026-12-07' });
  assert.equal(secondPlan.stats.contradictionCount, 1, 'already-arbitrated pair with unchanged fingerprints must not re-fire');

  const compiled = runKarpathyWikiCompiler(vaultNotes.slice(0, 3).concat([arbNoteWithHumanVerdict]), [], { today: '2026-12-07' });
  assert.ok(compiled.indexMarkdown.includes('跨笔记冲突自检与裁决备忘'));
  assert.ok(compiled.indexMarkdown.includes(arbAction.targetPath));
  const lintRes = lintKarpathyWiki([
    ...vaultNotes.slice(0, 3),
    arbNoteWithHumanVerdict,
    {
      id: 'wiki-idx',
      title: 'Karpathy Wiki 知识晶体总目录 (index.md)',
      folder: 'wiki',
      relativePath: 'wiki/index.md',
      source: compiled.indexMarkdown,
    },
  ], [], []);
  assert.equal(lintRes.orphanWikiPages.length, 0, 'wiki/arbitrations/* must be indexed in wiki/index.md with 0 orphan warnings');

  // Upstream edit triggers lossless recompute preserving ## 人工裁决结论
  const updatedVault = vaultAfterArb.map(n =>
    n.id === 'spec-b'
      ? { ...n, source: n.source.replace('80 ms', '60 ms') }
      : n,
  );
  const recomputePlan = planKiwiEvolutionCycle(updatedVault, { today: '2026-12-08' });
  const recomputeArb = recomputePlan.actions.find(a => a.kind === 'recompute-stale-wiki' && a.targetPath === arbAction.targetPath);
  assert.ok(recomputeArb, 'expected recompute-stale-wiki when upstream arbitrated note changes');
  assert.equal(recomputeArb.preservedAnnotations, true);
  assert.ok(recomputeArb.nextSource.includes('## 人工裁决结论'));
  assert.ok(recomputeArb.nextSource.includes('60 ms'));
});

test('KIWI-490 / ALGO-011: Controlled Arbitration-to-Source Diff Resolution preserves BOM/CRLF/annotations, enforces PRIV-001, and closes verification=resolved loop', () => {
  const noteA = {
    id: 'gw-v1',
    title: '推理网关早期设计',
    cleanTitle: '推理网关早期设计',
    folder: 'arch',
    relativePath: 'arch/推理网关早期设计.md',
    date: '2025-02-01',
    source: [
      '\uFEFF---',
      'date: 2025-02-01',
      '# keep-yaml-comment',
      '---',
      '# 推理网关早期设计',
      '',
      '第 2048 号草案第 2 节规定，[[本地流式网关]]的上下文窗口上限为 **2048 tokens**。',
      '同时，[[离线后台守护]]默认开启自动外发遥测。',
      '',
    ].join('\r\n'),
  };
  const noteB = {
    id: 'gw-v2',
    title: '推理网关正式基线',
    cleanTitle: '推理网关正式基线',
    folder: 'arch',
    relativePath: 'arch/推理网关正式基线.md',
    date: '2026-11-20',
    source: [
      '---',
      'date: 2026-11-20',
      '---',
      '# 推理网关正式基线',
      '',
      '正式发布版中，[[本地流式网关]]的上下文窗口上限为 8192 tokens。',
      '同时，[[离线后台守护]]默认关闭自动外发遥测。',
      '',
    ].join('\n'),
  };

  const cycle1 = planKiwiEvolutionCycle([noteA, noteB], { today: '2026-12-07' });
  assert.equal(cycle1.stats.contradictionCount, 2);
  const quantArbAct = cycle1.actions.find(
    a => a.kind === 'arbitrate-kiwi-contradiction' && a.conflict.subject === '本地流式网关',
  );
  const polArbAct = cycle1.actions.find(
    a => a.kind === 'arbitrate-kiwi-contradiction' && a.conflict.subject === '离线后台守护',
  );
  assert.ok(quantArbAct?.resolutionBundle?.hasValidResolution);
  assert.ok(polArbAct?.resolutionBundle?.hasValidResolution);

  // Strategy 1 (unify-to-b): updates ONLY the claim value after "上限为 " (never corrupting "第 2048 号草案第 2 节"), preserves BOM + CRLF + bold + YAML comment!
  const unifyB = quantArbAct.resolutionBundle.strategies['unify-to-b'];
  assert.ok(unifyB?.ok);
  assert.equal(unifyB.mutatedNoteId, 'gw-v1');
  assert.ok(unifyB.nextNoteSource.startsWith('\uFEFF---'), 'UTF-8 BOM must be preserved');
  assert.ok(unifyB.nextNoteSource.includes('\r\n'), 'CRLF line endings must be preserved');
  assert.ok(unifyB.nextNoteSource.includes('# keep-yaml-comment'), 'YAML comments must be preserved');
  assert.ok(
    unifyB.nextNoteSource.includes('第 2048 号草案第 2 节规定，[[本地流式网关]]的上下文窗口上限为 **8192 tokens**。'),
    'must protect earlier unrelated numbers on the same line while preserving bold markers',
  );
  assert.ok(unifyB.resolvedArbitrationMarkdown.includes('verification: resolved'));
  assert.ok(unifyB.resolvedArbitrationMarkdown.includes('resolution_strategy: "unify-to-b"'));

  // Strategy 2 (annotate-a-superseded): keeps 2048 tokens intact in historical doc while appending traceable supersession marker
  const annotateA = quantArbAct.resolutionBundle.strategies['annotate-a-superseded'];
  assert.ok(annotateA?.ok);
  assert.ok(annotateA.nextNoteSource.includes('**2048 tokens**。'));
  assert.ok(annotateA.nextNoteSource.includes('历史归档口径：现行基准已演进为 8192 tokens'));

  // Strategy 3 (unify-to-a) on polarity conflict: flips 默认关闭 -> 默认开启 in noteB
  const polUnifyA = polArbAct.resolutionBundle.strategies['unify-to-a'];
  assert.ok(polUnifyA?.ok);
  assert.equal(polUnifyA.mutatedNoteId, 'gw-v2');
  assert.ok(polUnifyA.nextNoteSource.includes('[[离线后台守护]]默认开启自动外发遥测。'));

  // Two-step flow: pending-human-review arbitration memo -> scanPendingKiwiArbitrationMemos -> resolve-kiwi-arbitration -> 100% closed loop
  const pendingMemoNote = {
    id: 'arb-gw-1',
    title: '冲突裁决 · 本地流式网关（上下文窗口上限）',
    cleanTitle: '冲突裁决 · 本地流式网关（上下文窗口上限）',
    stem: quantArbAct.cleanName,
    folder: 'wiki/arbitrations',
    relativePath: quantArbAct.targetPath,
    source: quantArbAct.nextSource + '\n## 架构师评审批注\n同意切齐至 8192 tokens，保留本批注备查。\n',
  };
  const cycle2 = planKiwiEvolutionCycle([noteA, noteB, pendingMemoNote], { today: '2026-12-07' });
  assert.equal(cycle2.stats.pendingArbitrationCount, 1);
  const resolveAct = cycle2.actions.find(a => a.kind === 'resolve-kiwi-arbitration');
  assert.ok(resolveAct);
  assert.equal(resolveAct.safeAutoApply, false, 'source-note resolution must never auto-apply silently');
  const resolvedPlanB = resolveAct.resolutionBundle.strategies['unify-to-b'];
  assert.ok(resolvedPlanB.resolvedArbitrationMarkdown.includes('## 架构师评审批注'), 'custom user ## section must be 100% preserved on resolution');
  assert.ok(resolvedPlanB.resolvedArbitrationMarkdown.includes('verification: resolved'));

  // Apply both resolutions (unify-to-b on quant + annotate-a-superseded on polarity) -> 0 contradictions AND 0 pending arbitrations!
  const polAnnotate = polArbAct.resolutionBundle.strategies['annotate-a-superseded'];
  const noteAAfterBoth = {
    ...noteA,
    source: resolvedPlanB.nextNoteSource.replace(
      '同时，[[离线后台守护]]默认开启自动外发遥测。',
      polAnnotate.afterLine,
    ),
  };
  // Re-plan polarity resolution against updated noteA so fingerprints match post-both-edits state
  const finalPolPlan = planKiwiArbitrationResolution(polArbAct.conflict, {
    noteA: { ...noteA, source: resolvedPlanB.nextNoteSource },
    noteB,
    strategy: 'annotate-a-superseded',
    today: '2026-12-07',
  });
  assert.ok(finalPolPlan.ok);

  const postResolutionVault = [
    { ...noteA, source: finalPolPlan.nextNoteSource },
    noteB,
    {
      ...pendingMemoNote,
      // Refresh fingerprintA to post-second-edit noteA so multi-conflict note stays fresh
      source: synthesizeKiwiResolvedArbitrationMarkdown(quantArbAct.conflict, {
        existingSource: pendingMemoNote.source,
        strategy: 'unify-to-b',
        mutatedPath: resolvedPlanB.mutatedNotePath,
        mutatedTitle: resolvedPlanB.mutatedNoteTitle,
        mutatedLine: resolvedPlanB.mutatedLine,
        beforeLine: resolvedPlanB.beforeLine,
        afterLine: resolvedPlanB.afterLine,
        postFingerprintA: finalPolPlan.postFingerprintA,
        postFingerprintB: finalPolPlan.postFingerprintB,
        today: '2026-12-07',
      }),
    },
    {
      id: 'arb-pol-1',
      title: '冲突裁决 · 离线后台守护（默认开关·自动外发遥测）',
      cleanTitle: '冲突裁决 · 离线后台守护（默认开关·自动外发遥测）',
      stem: polArbAct.cleanName,
      folder: 'wiki/arbitrations',
      relativePath: polArbAct.targetPath,
      source: finalPolPlan.resolvedArbitrationMarkdown,
    },
  ];
  const cycle3 = planKiwiEvolutionCycle(postResolutionVault, { today: '2026-12-07' });
  assert.equal(cycle3.stats.contradictionCount, 0, 'resolved + annotated claims must produce 0 active contradictions');
  assert.equal(cycle3.stats.pendingArbitrationCount, 0, 'resolved memos must produce 0 pending arbitrations');
  assert.ok(cycle3.indexMarkdown.includes('✅ 已裁决闭环'), 'wiki/index.md must badge resolved arbitrations');

  // Privacy & drift guards: private note blocks resolution, and externally rewritten line refuses blind mutation
  const blocked = planKiwiArbitrationResolution(quantArbAct.conflict, {
    noteA: { ...noteA, source: noteA.source.replace('# keep-yaml-comment', 'aiAccess: private') },
    noteB,
    strategy: 'unify-to-b',
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'privacy-blocked');

  const pendingWithPrivateSource = scanPendingKiwiArbitrationMemos([
    { ...noteA, source: noteA.source.replace('# keep-yaml-comment', 'privacy: confidential') },
    noteB,
    pendingMemoNote,
  ]);
  assert.equal(pendingWithPrivateSource.length, 0, 'PRIV-001: pending memo referencing newly private note must be skipped');

  const drifted = planKiwiArbitrationResolution(quantArbAct.conflict, {
    noteA: { ...noteA, source: '---\ndate: 2025-02-01\n---\n# 推理网关早期设计\n\n本段已被作者彻底改写为纯定性描述。\n' },
    noteB,
    strategy: 'unify-to-b',
  });
  assert.equal(drifted.ok, false);
  assert.equal(drifted.reason, 'source-line-drifted');
});
