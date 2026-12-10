import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KIWI_GBNF_TASK_CATALOG,
  listKiwiGbnfTasks,
  validateGbnfGrammarSyntax,
  compileKiwiGbnfGrammar,
  buildProviderSafeAiPayload,
  parseStructuredGbnfOutput,
  buildGbnfPromptPair,
  computeCognitivePulseVaultFingerprint,
  createCognitivePulseScheduler,
  compileMorningCognitiveBrief,
} from './kiwi-gbnf-pulse.mjs';

test('ITER-12 GBNF: all 6 built-in KIWI GBNF grammars pass strict llama.cpp BNF validation', () => {
  const tasks = listKiwiGbnfTasks();
  assert.equal(tasks.length, 6);
  for (const item of tasks) {
    const compiled = compileKiwiGbnfGrammar(item.id);
    assert.ok(compiled.grammar.includes('root ::='));
    assert.ok(compiled.ruleCount >= 4);
    const check = validateGbnfGrammarSyntax(compiled.grammar);
    assert.equal(check.valid, true, `Grammar ${item.id} failed: ${check.issues.join(', ')}`);
  }
});

test('ITER-12 GBNF: syntax validator catches {m,n} quantifiers, \\- char-class escapes, and missing rules', () => {
  const badQuantifier = validateGbnfGrammarSyntax('root ::= [a-z]{2,8}\n');
  assert.equal(badQuantifier.valid, false);
  assert.ok(badQuantifier.issues.some(msg => msg.includes('{m,n}')));

  const badHyphen = validateGbnfGrammarSyntax('root ::= [a-z\\-0-9]+\n');
  assert.equal(badHyphen.valid, false);
  assert.ok(badHyphen.issues.some(msg => msg.includes('\\-')));

  const missingRule = validateGbnfGrammarSyntax('root ::= unknown_nonterminal\n');
  assert.equal(missingRule.valid, false);
  assert.ok(missingRule.issues.some(msg => msg.includes('unknown_nonterminal')));
});

test('ITER-12 GBNF: buildProviderSafeAiPayload attaches grammar for local-gguf and strips it for cloud/ollama endpoints', () => {
  const localReq = buildProviderSafeAiPayload({
    provider: 'local-gguf',
    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
    model: 'smollm2:135m-instruct-q4_0',
    systemPrompt: 'sys',
    userPrompt: 'usr',
  }, { taskId: 'concept-stub' });

  assert.equal(localReq.grammarApplied, true);
  assert.equal(localReq.strippedForCloudCompatibility, false);
  assert.ok(localReq.payload.grammar.includes('root ::='));
  assert.equal(localReq.payload.repeatPenalty, 1.18);

  const cloudReq = buildProviderSafeAiPayload({
    provider: 'openai-compatible',
    endpoint: 'https://api.example.com/v1/chat/completions',
    apiKey: 'sk-demo',
    model: 'gemini-4',
    systemPrompt: 'sys',
    userPrompt: 'usr',
  }, { taskId: 'concept-stub' });

  assert.equal(cloudReq.grammarApplied, false);
  assert.equal(cloudReq.strippedForCloudCompatibility, true);
  assert.equal(cloudReq.payload.grammar, undefined);
  assert.equal(cloudReq.payload.repeatPenalty, undefined);
});

test('ITER-12 GBNF: parseStructuredGbnfOutput parses strict JSON, fenced JSON, and YAML frontmatter outputs', () => {
  const strictRes = parseStructuredGbnfOutput(
    '{"summary": "双向链接通过显式锚点将原子卡片织成可回溯网络。", "tags": ["双链", "知识图谱"], "confidence": "grounded"}',
    'concept-stub',
  );
  assert.equal(strictRes.ok, true);
  assert.equal(strictRes.repaired, false);
  assert.equal(strictRes.data.confidence, 'grounded');
  assert.deepEqual(strictRes.data.tags, ['双链', '知识图谱']);

  const fencedRes = parseStructuredGbnfOutput(
    '<think>reasoning...</think>\n```json\n{"front": "什么是双向链接？", "back": "连接上下文与反向引用的原子笔记机制。", "tag": "zettelkasten",}\n```',
    'flashcard-distill',
  );
  assert.equal(fencedRes.ok, true);
  assert.equal(fencedRes.repaired, true);
  assert.equal(fencedRes.data.front, '什么是双向链接？');

  const yamlRes = parseStructuredGbnfOutput(
    'category: reading\nstatus: evergreen\nsummary: "梳理本地优先笔记系统的核心架构原则。"\n',
    'yaml-frontmatter',
  );
  assert.equal(yamlRes.ok, true);
  assert.equal(yamlRes.data.category, 'reading');
  assert.equal(yamlRes.data.status, 'evergreen');

  const missingKeyRes = parseStructuredGbnfOutput('{"summary": "仅有摘要"}', 'concept-stub');
  assert.equal(missingKeyRes.ok, false);
  assert.ok(missingKeyRes.error.includes('tags'));
});

test('ITER-12 Pulse: createCognitivePulseScheduler defers during active typing, IME composition, and skips duplicate fingerprints', async () => {
  let fakeNow = 10_000;
  let editorDirty = false;
  const executedPulses = [];

  const scheduler = createCognitivePulseScheduler({
    quietWindowMs: 2000,
    minIntervalMs: 5000,
    nowFn: () => fakeNow,
    isEditorBusy: () => editorDirty,
    onPulse: async info => {
      executedPulses.push(info);
      return { ok: true };
    },
  });

  scheduler.notifyVaultChanged('fp-v1');

  // Still inside quiet window (fakeNow = 10_000, lastActivity = 10_000)
  let tick1 = await scheduler.flushIfIdle();
  assert.equal(tick1.executed, false);
  assert.equal(tick1.reason, 'user-active');

  // Advance past quiet window, but enter IME composition
  fakeNow = 13_000;
  scheduler.recordUserActivity('compositionstart');
  fakeNow = 16_000;
  let tickIme = await scheduler.flushIfIdle();
  assert.equal(tickIme.executed, false);
  assert.equal(tickIme.reason, 'ime-composing');

  // End IME composition & wait quiet window, but mark editor dirty
  scheduler.recordUserActivity('compositionend');
  fakeNow = 19_000;
  editorDirty = true;
  let tickDirty = await scheduler.flushIfIdle();
  assert.equal(tickDirty.executed, false);
  assert.equal(tickDirty.reason, 'editor-dirty-or-busy');

  // Clean editor -> executes pulse #1
  editorDirty = false;
  let tickRun = await scheduler.flushIfIdle();
  assert.equal(tickRun.executed, true);
  assert.equal(executedPulses.length, 1);
  assert.equal(executedPulses[0].fingerprint, 'fp-v1');

  // Same fingerprint after cooldown -> skipped without re-running
  fakeNow = 26_000;
  const notifyDup = scheduler.notifyVaultChanged('fp-v1');
  assert.equal(notifyDup.scheduled, false);
  assert.equal(notifyDup.reason, 'unchanged-fingerprint');
  let tickDup = await scheduler.flushIfIdle();
  assert.equal(tickDup.executed, false);
  assert.equal(tickDup.reason, 'unchanged-fingerprint');
  assert.equal(executedPulses.length, 1);

  scheduler.dispose();
});

test('ITER-12 Brief: compileMorningCognitiveBrief aggregates tasks, due FSRS-5 cards, broken links with exact line numbers and enforces PRIV-001 zero leakage', () => {
  const notes = [
    {
      id: 'n-pub-1',
      title: '01 系统架构手记',
      relativePath: 'projects/01 系统架构手记.md',
      metadata: { updated: '2026-12-09', privacy: 'public' },
      source: [
        '---',
        'title: 系统架构手记',
        'updated: 2026-12-09',
        '---',
        '',
        '# 系统架构手记',
        '',
        '核心原则是以纯文本 Markdown 作为唯一数据真源，并结合 [[确定性语法解码]] 消除幻觉。',
        '- [ ] 完成 GBNF 语法编译器端到端联调 @due(2026-12-09) @priority(high)',
        'Q: GBNF 解码在本地小模型中的核心价值是什么？',
        'A: 在采样阶段屏蔽非法 Token，使 135M 小模型 100% 输出合法 JSON。 @sr(2026-12-09,3,2.5,5,3)',
      ].join('\n'),
    },
    {
      id: 'n-secret-1',
      title: '机密财务密钥台账',
      relativePath: 'vault-private/机密财务密钥台账.md',
      metadata: { updated: '2026-12-09', privacy: 'confidential' },
      source: [
        '---',
        'title: 机密财务密钥台账',
        'privacy: confidential',
        '---',
        '',
        '# 机密财务密钥台账',
        '',
        '绝密代号：OMEGA-SECRET-9981，引用 [[绝密未建卡概念]]。',
        '- [ ] 归档绝密密钥 OMEGA-SECRET-9981 @due(2026-12-08) @priority(high)',
        'Q: 绝密代号是什么？',
        'A: OMEGA-SECRET-9981 @sr(2026-12-08,1,2.5,5,4)',
      ].join('\n'),
    },
    {
      id: 'n-existing-brief',
      title: '2026-12-09 每日认知晨报',
      relativePath: 'wiki/briefs/2026-12-09-morning-brief.md',
      source: '# 旧晨报\n\n## 晨间手记\n\n- 保留我亲手写下的晨间灵感记录。\n',
    },
  ];

  const fp1 = computeCognitivePulseVaultFingerprint(notes);
  const notesWithEditedSecret = [
    notes[0],
    { ...notes[1], source: notes[1].source + '\n新增机密行\n' },
    notes[2],
  ];
  // Confidential note mutations must never alter cognitive pulse fingerprint
  assert.equal(computeCognitivePulseVaultFingerprint(notesWithEditedSecret), fp1);

  const brief = compileMorningCognitiveBrief(notes, {
    today: '2026-12-09',
    llmBriefJson: {
      headline: '聚焦 GBNF 语法约束与知识脉搏联调。',
      focusAction: '优先推进今日高优联调任务并温习 1 张到期闪卡。',
      tags: ['gbnf', 'kiwi-pulse'],
    },
    modelLabel: 'smollm2:135m-instruct-q4_0',
  });

  assert.equal(brief.relativePath, 'wiki/briefs/2026-12-09-morning-brief.md');
  assert.equal(brief.existedBefore, true);
  assert.equal(brief.stats.accessibleNoteCount, 1);
  assert.equal(brief.stats.skippedConfidentialCount, 1);
  assert.equal(brief.stats.openTaskCount, 1);
  assert.equal(brief.stats.dueFlashcardCount, 1);
  assert.equal(brief.stats.brokenLinkCount, 1);

  // Verify exact line provenance & GBNF insight inclusion
  assert.ok(brief.markdown.includes('projects/01 系统架构手记.md#L9'));
  assert.ok(brief.markdown.includes('确定性语法解码'));
  assert.ok(brief.markdown.includes('聚焦 GBNF 语法约束与知识脉搏联调。'));
  // Verify manual section preservation
  assert.ok(brief.markdown.includes('保留我亲手写下的晨间灵感记录。'));

  // PRIV-001 zero-leakage hard assertions
  assert.equal(brief.markdown.includes('OMEGA-SECRET-9981'), false);
  assert.equal(brief.markdown.includes('机密财务密钥台账'), false);
  assert.equal(brief.markdown.includes('绝密未建卡概念'), false);

  const promptPair = buildGbnfPromptPair('morning-brief', { today: '2026-12-09', stats: brief.stats });
  assert.ok(promptPair.userPrompt.includes('Open Tasks: 1'));
});
