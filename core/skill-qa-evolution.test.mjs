import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSkillNote } from './ai-skills.mjs';
import {
  recordRevisionTrajectoryEvent,
  distillRevisionTrajectorySkill,
  parseSkillRuntimeProfile,
  setSkillEnabledInMarkdown,
  buildActiveSkillPromptDirective,
  evaluateGroundedAnswerEvolutionValue,
  synthesizeKiwiEvolvedSkillMarkdown,
  buildGroundedQaWikiFeedbackBundle,
  scanKiwiSkillEvolutionCandidates,
} from './skill-qa-evolution.mjs';

test('KIWI-520: records public revision trajectories, skips private notes, and distills a 7/7 compliant Skill note', () => {
  const publicNoteA = {
    id: 'note-arch',
    title: '推理网关设计',
    cleanTitle: '推理网关设计',
    relativePath: '01-推理网关设计.md',
    version: 'abcd1234efgh56789012',
    source: '# 推理网关设计\n\n大模型接口默认支持本地推理。',
  };
  const publicNoteB = {
    id: 'note-cache',
    title: '检索缓存策略',
    cleanTitle: '检索缓存策略',
    relativePath: '02-检索缓存策略.md',
    version: '99887766554433221100',
    source: '# 检索缓存策略\n\n大模型接口与索引缓存保持本地闭环。',
  };
  const privateNote = {
    id: 'note-secret',
    title: '机密财务备忘',
    cleanTitle: '机密财务备忘',
    relativePath: '99-机密财务备忘.md',
    version: 'ffff0000ffff00001111',
    source: '---\nprivacy: confidential\n---\n# 机密财务备忘\n\n内部密钥预算。',
  };

  let ledger = [];
  const privAttempt = recordRevisionTrajectoryEvent(ledger, {
    noteId: privateNote.id,
    noteTitle: privateNote.title,
    relativePath: privateNote.relativePath,
    noteSourceBefore: privateNote.source,
    noteSourceAfter: `${privateNote.source}\n\n## 下一步行动\n- [ ] 核对机密预算`,
    mode: 'action-checklist',
  });
  assert.equal(privAttempt.recorded, false);
  assert.equal(privAttempt.skippedReason, 'privacy-restricted');
  assert.equal(privAttempt.ledger.length, 0);

  const r1 = recordRevisionTrajectoryEvent(ledger, {
    noteId: publicNoteA.id,
    noteTitle: publicNoteA.title,
    relativePath: publicNoteA.relativePath,
    noteSourceBefore: publicNoteA.source,
    noteSourceAfter: [
      '# 推理网关设计',
      '',
      '> [!NOTE] 架构核心提要',
      '> 本地小模型网关与 [[双链索引]] 协同执行。',
      '',
      '本地小模型接口默认支持本地推理。',
      '',
      '## 落地核查清单',
      '- [ ] 复核流式超时阈值',
    ].join('\n'),
    mode: 'summary-callout',
  });
  assert.equal(r1.recorded, true);
  ledger = r1.ledger;

  const r2 = recordRevisionTrajectoryEvent(ledger, {
    noteId: publicNoteB.id,
    noteTitle: publicNoteB.title,
    relativePath: publicNoteB.relativePath,
    noteSourceBefore: publicNoteB.source,
    noteSourceAfter: [
      '# 检索缓存策略',
      '',
      '> [!NOTE] 架构核心提要',
      '> 缓存池围绕 [[推理网关设计]] 做增量失效。',
      '',
      '本地小模型接口与索引缓存保持本地闭环。',
      '',
      '## 落地核查清单',
      '- [ ] 验证缓存哈希一致性',
    ].join('\n'),
    mode: 'summary-callout',
  });
  assert.equal(r2.recorded, true);
  ledger = r2.ledger;

  const versions = new Map([
    [publicNoteA.id, publicNoteA.version],
    [publicNoteB.id, publicNoteB.version],
  ]);
  const distilled = distillRevisionTrajectorySkill(ledger, [publicNoteA, publicNoteB, privateNote], {
    versions,
    customSkillName: '架构笔记结构与术语规范',
    today: '2026-12-08',
  });
  assert.equal(distilled.ready, true);
  assert.ok(distilled.patterns.some(p => p.id === 'callout-digest-first'));
  assert.ok(distilled.patterns.some(p => p.id === 'closing-action-checklist'));
  assert.ok(distilled.patterns.some(p => p.id === 'explicit-wikilink-anchoring'));
  assert.ok(distilled.patterns.some(p => p.id.includes('大模型') && p.id.includes('本地小模型')));
  assert.ok(!distilled.skillCandidate.markdown.includes('机密财务备忘'));

  const evalRes = evaluateSkillNote({
    title: distilled.skillCandidate.title,
    source: distilled.skillCandidate.markdown,
  }, versions);
  assert.equal(evalRes.passed, true, `Expected 7/7 checks to pass, got: ${JSON.stringify(evalRes.checks)}`);
  assert.equal(evalRes.checks.length, 7);
  assert.equal(evalRes.staleSources, 0);
});

test('KIWI-520: toggles skill_enabled cleanly and injects active Skill directives while skipping disabled skills', () => {
  const note = {
    id: 'skill-1',
    title: '架构笔记结构与术语规范',
    cleanTitle: '架构笔记结构与术语规范',
    relativePath: 'skills/架构笔记结构与术语规范.md',
    source: [
      '---',
      'title: 架构笔记结构与术语规范',
      'category: skill',
      'skill_id: kiwi-pref-arch',
      'skill_enabled: true',
      'status: 已就绪',
      'prompt_rules:',
      '  - "结构偏好：正文开头优先给出 `> [!NOTE] 架构核心提要` 核心结论提示块"',
      '  - "收尾规范：文末补充 `## 落地核查清单` 与 `- [ ]` 可执行核查项"',
      '---',
      '',
      '# 架构笔记结构与术语规范',
    ].join('\n'),
  };

  const profileOn = parseSkillRuntimeProfile(note);
  assert.equal(profileOn.enabled, true);
  assert.equal(profileOn.promptRules.length, 2);

  const dirOn = buildActiveSkillPromptDirective([profileOn]);
  assert.equal(dirOn.activeCount, 1);
  assert.match(dirOn.directiveBlock, /架构笔记结构与术语规范/);
  assert.equal(dirOn.calloutHeadingHint, '[!NOTE] 架构核心提要');
  assert.equal(dirOn.checklistHeadingHint, '落地核查清单');

  const disabledMd = setSkillEnabledInMarkdown(note.source, false);
  assert.match(disabledMd, /skill_enabled:\s*false/);
  assert.match(disabledMd, /status:\s*已停用/);

  const profileOff = parseSkillRuntimeProfile({ ...note, source: disabledMd });
  assert.equal(profileOff.enabled, false);
  const dirOff = buildActiveSkillPromptDirective([profileOff]);
  assert.equal(dirOff.activeCount, 0);
  assert.equal(dirOff.directiveBlock, '');
});

test('KIWI-520: evaluates grounded Q&A evolution value, builds Wiki + Skill feedback bundle, and blocks private citations', () => {
  const note1 = {
    id: 'n1',
    title: '双链激活扩散算法',
    cleanTitle: '双链激活扩散算法',
    relativePath: '01-双链激活扩散算法.md',
    version: '11112222333344445555',
    source: '# 双链激活扩散算法\n\n- 第 1 步：构建双向邻接边权重。\n- 第 2 步：按阻尼系数做 2-Hop 能量传播。',
  };
  const note2 = {
    id: 'n2',
    title: '滑窗紧密度重排机制',
    cleanTitle: '滑窗紧密度重排机制',
    relativePath: '02-滑窗紧密度重排机制.md',
    version: '66667777888899990000',
    source: '# 滑窗紧密度重排机制\n\n- 第 3 步：在命中段落窗口计算词距紧密度加成。',
  };
  const secretNote = {
    id: 'n-priv',
    title: '内部未公开评测',
    cleanTitle: '内部未公开评测',
    relativePath: '99-内部未公开评测.md',
    version: 'aaaa0000bbbb1111cccc',
    source: '---\naiAccess: private\n---\n# 内部未公开评测\n\n私密评测基线。',
  };

  const response = {
    status: 'grounded',
    question: '双链激活扩散与滑窗重排如何协同提升本地小模型检索？',
    executiveSummary: '先经双向双链做 2-Hop 阻尼扩散召回桥接卡片，再通过滑窗紧密度重排锁定精确行级证据。',
    citations: [
      {
        noteId: 'n1',
        title: '双链激活扩散算法',
        cleanTitle: '双链激活扩散算法',
        relativePath: '01-双链激活扩散算法.md',
        heading: '核心步骤',
        lineFrom: 3,
        lineTo: 4,
        graphHop: 0,
        snippet: '构建双向邻接边权重并按阻尼系数做 2-Hop 能量传播。',
      },
      {
        noteId: 'n2',
        title: '滑窗紧密度重排机制',
        cleanTitle: '滑窗紧密度重排机制',
        relativePath: '02-滑窗紧密度重排机制.md',
        heading: '重排公式',
        lineFrom: 3,
        lineTo: 3,
        graphHop: 1,
        graphVia: '双链激活扩散算法',
        snippet: '在命中段落窗口计算词距紧密度加成。',
      },
      {
        noteId: 'n-priv',
        title: '内部未公开评测',
        cleanTitle: '内部未公开评测',
        relativePath: '99-内部未公开评测.md',
        heading: '私密',
        lineFrom: 4,
        lineTo: 4,
        graphHop: 0,
        snippet: '私密评测基线。',
      },
    ],
  };

  const evalVal = evaluateGroundedAnswerEvolutionValue(response, [note1, note2, secretNote], {
    question: response.question,
  });
  assert.equal(evalVal.eligible, true);
  assert.equal(evalVal.recommended, true);
  assert.equal(evalVal.uniqueSourceCount, 2, 'Should count only the 2 public notes and exclude n-priv');
  assert.equal(evalVal.graphHopCount, 1);

  const versions = new Map([
    ['n1', note1.version],
    ['n2', note2.version],
  ]);
  const bundle = buildGroundedQaWikiFeedbackBundle({
    question: response.question,
    customTitle: '双链扩散与滑窗协同检索',
    response,
    publicNotes: [note1, note2, secretNote],
    versions,
    distillMethodSkill: true,
    today: '2026-12-08',
  });

  assert.equal(bundle.wikiPage.targetPath, 'wiki/qa/双链扩散与滑窗协同检索.md');
  assert.equal(bundle.linkedNotes.length, 2);
  assert.ok(!bundle.wikiPage.markdown.includes('内部未公开评测'));
  assert.match(bundle.wikiPage.markdown, /source_fingerprints:/);
  assert.match(bundle.wikiPage.markdown, /\[\[方法卡 · 双链扩散与滑窗协同检索\]\]/);

  assert.ok(bundle.skillBundle);
  const skillEval = evaluateSkillNote({
    title: bundle.skillBundle.title,
    source: bundle.skillBundle.markdown,
  }, versions);
  assert.equal(skillEval.passed, true);
  assert.equal(skillEval.checks.length, 7);
});

test('KIWI-520: detects stale evolved Skill cards on upstream note edits and recomputes while preserving user sections', () => {
  const upstreamOriginal = {
    id: 'n-sop',
    title: '发版验收规程',
    cleanTitle: '发版验收规程',
    relativePath: '03-发版验收规程.md',
    version: 'v1000000000000001',
    source: '# 发版验收规程\n\n1. 运行核心单元测试。\n2. 核对桌面宿主哈希。',
  };
  const versionsV1 = new Map([['n-sop', upstreamOriginal.version]]);
  const initialSkill = synthesizeKiwiEvolvedSkillMarkdown({
    skillTitle: '方法卡 · 发版验收规程',
    topicName: '发版验收规程',
    origin: 'kiwi-topic-cluster',
    sourceNotes: [upstreamOriginal],
    versions: versionsV1,
    today: '2026-12-07',
  });

  const skillWithUserAnnotation = `${initialSkill.markdown}\n## 个人实战批注\n\n- 每次发版前额外目视核查深浅双色截图对比度。\n`;

  const upstreamUpdated = {
    ...upstreamOriginal,
    version: 'v2000000000000002',
    source: '# 发版验收规程\n\n1. 运行核心单元测试与 C# 原生存储测试。\n2. 执行 14 套双端门禁并目视复核 15 面板。\n3. 核对桌面宿主哈希与滚动保留策略。',
  };
  const versionsV2 = new Map([['n-sop', upstreamUpdated.version]]);

  const existingSkillNote = {
    id: 'sk-release',
    title: '方法卡 · 发版验收规程',
    cleanTitle: '方法卡 · 发版验收规程',
    stem: '方法卡 · 发版验收规程',
    folder: 'skills',
    relativePath: 'skills/方法卡 · 发版验收规程.md',
    metadata: { category: 'skill' },
    source: skillWithUserAnnotation,
  };

  const scan = scanKiwiSkillEvolutionCandidates([upstreamUpdated], [upstreamUpdated, existingSkillNote], {
    versions: versionsV2,
    today: '2026-12-08',
  });
  assert.equal(scan.staleSkills.length, 1);
  const stale = scan.staleSkills[0];
  assert.equal(stale.preservedAnnotations, true);
  assert.match(stale.nextSource, /skill_version:\s*1\.1\.0/);
  assert.match(stale.nextSource, /14 套双端门禁/);
  assert.match(stale.nextSource, /## 个人实战批注/);
  assert.match(stale.nextSource, /目视核查深浅双色截图对比度/);

  const postEval = evaluateSkillNote({ title: existingSkillNote.title, source: stale.nextSource }, versionsV2);
  assert.equal(postEval.passed, true);
  assert.equal(postEval.staleSources, 0);
});
