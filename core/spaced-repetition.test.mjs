import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFlashcardsFromNotes,
  applyFlashcardReviewToSource,
  buildFlashcardsFromNote,
  computeNextSchedule,
  formatFlashcardPlainText,
  parseFlashcardRichSegments,
  computeFlashcardForecast,
  extractCandidateFlashcardsFromNote,
  appendSelectedFlashcardsToNote,
  filterFlashcardsDeck,
  selectDueMicroFlashcards,
  computeFsrsRetrievability,
  computeFsrsIntervalDays,
  computeFsrsNextSchedule,
  previewFlashcardIntervals,
  parseSrMetadata,
  exportFlashcardsToAnkiDeckPackageBytes,
  parseAnkiFlashcardsImport,
  DEFAULT_FSRS5_WEIGHTS,
  normalizeFsrsWeights,
  isCustomFsrsWeights,
  hashFsrsCardKey,
  parseFsrsReviewLog,
  appendFsrsReviewLogMarkdown,
  evaluateFsrsReviewDataset,
  optimizeFsrsWeights,
} from './spaced-repetition.mjs';

test('extractFlashcardsFromNotes parses inline :: and Q:/A: cards while applyFlashcardReviewToSource updates SM-2 schedule preserving BOM and CRLF', () => {
  const source = '\uFEFF---\r\ntitle: 算法闪卡\r\n---\r\n# 算法闪卡\r\n\r\n余弦相似度 :: 衡量两个 128 维向量夹角余弦的相似度指标\r\n\r\nQ: BM25 解决什么问题？\r\nA: 词频饱和度与文档长度归一化的精确关键词检索 @sr(due=2026-10-20,interval=2,ease=2.50,reps=1)\r\n';
  const notes = [{ id: 'sr-1', title: '算法闪卡', cleanTitle: '算法闪卡', source }];

  const extracted = extractFlashcardsFromNotes(notes, { today: '2026-10-24' });
  assert.equal(extracted.totalCards, 2);
  assert.equal(extracted.dueCards, 2);

  const inlineCard = extracted.cards.find(c => c.kind === 'inline-pair');
  assert.equal(inlineCard.front, '余弦相似度');
  assert.equal(inlineCard.back, '衡量两个 128 维向量夹角余弦的相似度指标');

  const qaCard = extracted.cards.find(c => c.kind === 'qa-pair');
  assert.equal(qaCard.front, 'BM25 解决什么问题？');
  assert.equal(qaCard.schedule.interval, 2);

  const reviewed = applyFlashcardReviewToSource(source, qaCard.lineNum, 'easy', '2026-10-24');
  assert.ok(reviewed.source.startsWith('\uFEFF'));
  assert.ok(reviewed.source.includes('\r\n'));
  assert.equal(reviewed.schedule.interval, 7);
  assert.equal(reviewed.schedule.due, '2026-10-31');
  assert.equal(reviewed.schedule.ease, 2.65);

  const againSchedule = computeNextSchedule(reviewed.schedule, 'again', '2026-10-31');
  assert.equal(againSchedule.interval, 1);
  assert.equal(againSchedule.reps, 0);
});

test('buildFlashcardsFromNote extracts bold definition pairs into Q:/A: flashcards', () => {
  const note = {
    id: 'n-def',
    title: '02-知识图谱与局部星图',
    cleanTitle: '知识图谱与局部星图',
    source: '# 知识图谱与局部星图\n\n- **局部星图**：聚焦当前笔记一至两跳关联脉络的实时子图。\n- **待建节点**：已被双链提及但尚未落盘创建的虚线主题节点。\n',
  };
  const built = buildFlashcardsFromNote(note, { today: '2026-10-24' });
  assert.equal(built.appendedCount, 2);
  assert.ok(built.source.includes('## 记忆闪卡'));
  assert.ok(built.source.includes('Q: 什么是「局部星图」？'));
  assert.ok(built.source.includes('@sr(due=2026-10-24,interval=1,ease=2.50,reps=0)'));

  const corrupted = '支持 `[[笔记名]]` 跨篇精准跳转，例如直接前往 \\[[[[双链笔记与卡片盒方法]]\\]\\]\\[[[[双链笔记与卡片盒方法]]\\]\\] 或查看 \\[[02-知识图谱与局部星图#双层星图架构|';
  const plain = formatFlashcardPlainText(corrupted);
  assert.ok(!plain.includes('\\['));
  assert.ok(plain.includes('双链笔记与卡片盒方法'));
  assert.ok(plain.includes('知识图谱与局部星图 · 双层星图架构'));
  const segments = parseFlashcardRichSegments(corrupted);
  assert.ok(segments.some(s => s.type === 'code' && s.text === '[[笔记名]]'));
  assert.ok(segments.some(s => s.type === 'wikilink' && s.display === '双链笔记与卡片盒方法'));
});

test('computeFlashcardForecast and candidate selection preview calculate 14-day load and selectively append flashcards', () => {
  const note = {
    id: 'n-cand',
    title: '04-YAML属性与标签体系',
    cleanTitle: 'YAML属性与标签体系',
    source: '\uFEFF---\r\ntitle: YAML属性与标签体系\r\n---\r\n# YAML属性与标签体系\r\n\r\n- **状态胶囊**：通过彩色圆角胶囊直接标记与快切笔记生命周期。\r\n- **标签索引**：支持按 #标签 聚合跨目录的知识卡片。\r\n',
  };
  const candidates = extractCandidateFlashcardsFromNote(note, { today: '2026-10-25' });
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].term, '状态胶囊');
  assert.equal(candidates[0].alreadyExists, false);

  const appended = appendSelectedFlashcardsToNote(note, [candidates[0]], { today: '2026-10-25' });
  assert.equal(appended.appendedCount, 1);
  assert.ok(appended.source.startsWith('\uFEFF'));
  assert.ok(appended.source.includes('\r\n'));
  assert.ok(appended.source.includes('Q: 什么是「状态胶囊」？'));
  assert.ok(!appended.source.includes('Q: 什么是「标签索引」？'));

  const extracted = extractFlashcardsFromNotes([{ ...note, source: appended.source }], { today: '2026-10-25' });
  assert.equal(extracted.forecast.length, 14);
  assert.equal(extracted.stats.totalCards, 1);
  assert.equal(extracted.stats.dueCards, 1);
  assert.equal(extracted.stats.newCards, 1);
  const forecast = computeFlashcardForecast(extracted.cards, '2026-10-25', 14);
  assert.equal(forecast.days[0].label, '今日');
  assert.equal(forecast.days[0].count, 1);
});

test('filterFlashcardsDeck and selectDueMicroFlashcards classify folders, tags, hard cards, and top-3 due micro cards (ITER-179)', () => {
  const notes = [
    {
      id: 'n-deck-1',
      title: '01-双链笔记',
      cleanTitle: '双链笔记',
      folder: '卡片盒理论',
      tags: ['双链', '卡片盒'],
      source: '---\ntitle: 双链笔记\ntags: [双链, 卡片盒]\n---\n原子概念 :: 每个卡片聚焦单一核心观点 @sr(due=2026-10-24,interval=1,ease=2.20,reps=0)\n\nQ: 什么是索引卡？\nA: 用于聚合同一专题下多张原子卡的枢纽笔记 @sr(due=2026-10-24,interval=3,ease=2.50,reps=1)\n',
    },
    {
      id: 'n-deck-2',
      title: '02-图谱算法',
      cleanTitle: '图谱算法',
      folder: '算法专栏',
      tags: ['星图', '算法'],
      source: '---\ntitle: 图谱算法\ntags: [星图, 算法]\n---\nPageRank :: 衡量图谱中枢纽节点权重的迭代算法 @sr(due=2026-10-24,interval=1,ease=2.30,reps=1)\n\n双向BFS :: 从起点与终点同步扩展的最短路径搜索 @sr(due=2026-10-28,interval=6,ease=2.65,reps=2)\n',
    },
  ];

  const extracted = extractFlashcardsFromNotes(notes, { today: '2026-10-25' });
  assert.equal(extracted.totalCards, 4);
  assert.equal(extracted.dueCards, 3);
  assert.equal(extracted.hardCount, 2);
  assert.deepEqual(extracted.folders, ['卡片盒理论', '算法专栏']);
  assert.ok(extracted.tags.includes('双链'));
  assert.ok(extracted.tags.includes('算法'));

  const byFolder = filterFlashcardsDeck(extracted.cards, { folder: '卡片盒理论' });
  assert.equal(byFolder.length, 2);

  const byTag = filterFlashcardsDeck(extracted.cards, { tag: '#算法' });
  assert.equal(byTag.length, 2);

  const hardOnly = filterFlashcardsDeck(extracted.cards, { hardOnly: true });
  assert.equal(hardOnly.length, 2);
  assert.ok(hardOnly.every(card => card.isHardCard));

  const microDue = selectDueMicroFlashcards(extracted.cards, { limit: 3 });
  assert.equal(microDue.length, 3);
  assert.equal(microDue[0].isHardCard, true);
  assert.equal(microDue[1].isHardCard, true);
});

test('KIWI-450: FSRS-5 power-law forgetting curve, 4-grade interval preview, SM-2 seamless migration, and Anki .apkg roundtrip', async () => {
  // Power-law invariant: at t === S, R(S, S) === 0.900 exactly
  assert.equal(computeFsrsRetrievability(10, 10), 0.9);
  assert.ok(computeFsrsRetrievability(0, 10) === 1);
  assert.ok(computeFsrsRetrievability(30, 10) < 0.9);

  // Higher target retention shortens intervals; lower target retention lengthens intervals
  const ivl95 = computeFsrsIntervalDays(10, 0.95);
  const ivl90 = computeFsrsIntervalDays(10, 0.90);
  const ivl85 = computeFsrsIntervalDays(10, 0.85);
  assert.equal(ivl90, 10);
  assert.ok(ivl95 < ivl90, `expected 95% retention interval (${ivl95}) < 90% (${ivl90})`);
  assert.ok(ivl85 > ivl90, `expected 85% retention interval (${ivl85}) > 90% (${ivl90})`);

  // Preview 4 grades on a brand-new card under FSRS-5
  const previewNew = previewFlashcardIntervals(null, { algorithm: 'fsrs', requestRetention: 0.9, today: '2026-12-06' });
  assert.equal(previewNew.again.interval, 1);
  assert.ok(previewNew.hard.interval >= 1);
  assert.ok(previewNew.good.interval >= previewNew.hard.interval);
  assert.ok(previewNew.easy.interval > previewNew.good.interval);
  assert.equal(previewNew.good.algorithm, 'fsrs');
  assert.ok(previewNew.good.stability > 0 && previewNew.good.difficulty >= 1 && previewNew.good.difficulty <= 10);

  // Seamless migration from an existing SM-2 card into FSRS-5 while preserving UTF-8 BOM + CRLF
  const legacySource = '\uFEFF---\r\ntitle: FSRS 升级验证\r\n---\r\nQ: 什么是 FSRS 记忆稳定性 S？\r\nA: 遗忘曲线衰减至 90% 理论提取概率所需的天数 @sr(due=2026-12-06,interval=4,ease=2.50,reps=2)\r\n';
  const reviewedFsrs = applyFlashcardReviewToSource(legacySource, 5, 'good', '2026-12-06', {
    algorithm: 'fsrs',
    requestRetention: 0.9,
  });
  assert.ok(reviewedFsrs.source.startsWith('\uFEFF'));
  assert.ok(reviewedFsrs.source.includes('\r\n'));
  assert.ok(reviewedFsrs.source.includes(',algo=fsrs)'));
  assert.ok(reviewedFsrs.schedule.stability > 4);
  assert.ok(reviewedFsrs.schedule.interval > 4);

  // Once tagged algo=fsrs, subsequent applyFlashcardReviewToSource keeps FSRS even without explicit options
  const parsedFsrs = parseSrMetadata(reviewedFsrs.source.trim());
  assert.equal(parsedFsrs.algorithm, 'fsrs');
  assert.equal(parsedFsrs.stability, reviewedFsrs.schedule.stability);

  // Lapse ('again') increments lapses and flags hard card after 2 lapses
  const lapse1 = computeFsrsNextSchedule(parsedFsrs, 'again', '2026-12-16');
  assert.equal(lapse1.interval, 1);
  assert.equal(lapse1.lapses, 1);
  const lapse2 = computeFsrsNextSchedule(lapse1, 'again', '2026-12-17');
  assert.equal(lapse2.lapses, 2);

  // Anki .apkg export + re-import preserves FSRS stability, difficulty, lapses, and algo=fsrs
  const extracted = extractFlashcardsFromNotes([
    { id: 'fsrs-note', title: 'FSRS 升级验证', cleanTitle: 'FSRS 升级验证', source: reviewedFsrs.source },
  ], { today: '2026-12-06' });
  assert.equal(extracted.stats.fsrsCardCount, 1);
  assert.ok(extracted.stats.averageStability > 4);
  assert.ok(extracted.cards[0].retrievability !== null);

  const apkg = exportFlashcardsToAnkiDeckPackageBytes(extracted.cards, { deckName: 'Inkloom::FSRS', today: '2026-12-06' });
  const reimported = await parseAnkiFlashcardsImport(apkg.bytes, { today: '2026-12-06' });
  assert.equal(reimported.cards.length, 1);
  assert.equal(reimported.cards[0].schedule.algorithm, 'fsrs');
  assert.equal(reimported.cards[0].schedule.stability, reviewedFsrs.schedule.stability);
  assert.equal(reimported.cards[0].schedule.difficulty, reviewedFsrs.schedule.difficulty);
});

test('KIWI-470: local FSRS-5 weight optimizer reduces Log-Loss on high-retention & high-lapse trajectories while enforcing L2 small-sample safety and monotonicity', () => {
  // 1. Bounds & monotonicity enforcement
  const clamped = normalizeFsrsWeights([12, 0.5, 0.2, 0.1, NaN, -5, 99, 0.9, 99, -1, 0, -5, -1, 5, 99, 1.5, 0.4, 9, 9]);
  assert.equal(clamped.length, 19);
  assert.ok(clamped[0] <= 8.0 && clamped[0] >= 0.05);
  assert.ok(clamped[0] < clamped[1] && clamped[1] < clamped[2] && clamped[2] < clamped[3], 'initial stabilities must stay strictly monotonic');
  assert.ok(clamped[15] <= 0.95 && clamped[16] >= 1.05);

  // 2. Small-sample guard (< 2 recall transitions) falls back cleanly to DEFAULT_FSRS5_WEIGHTS
  const tiny = optimizeFsrsWeights([
    { cardKey: 'c-00000001', date: '2026-12-01', rating: 3, elapsedDays: 0, prevReps: 0 },
  ]);
  assert.equal(tiny.usedDefaultFallback, true);
  assert.equal(tiny.confidenceTier, 'insufficient-data');
  assert.equal(isCustomFsrsWeights(tiny.weights), false);

  // 3. High-retention learner (consistently recalls cards after 12-18 days) -> optimizer increases w[2] & lengthens Good interval
  const strongEntries = [];
  for (let i = 1; i <= 12; i++) {
    const key = `c-strong-${String(i).padStart(2, '0')}`;
    strongEntries.push(
      { cardKey: key, date: '2026-11-01', rating: 3, elapsedDays: 0, prevReps: 0, prevLapses: 0 },
      { cardKey: key, date: '2026-11-15', rating: 3, elapsedDays: 14, prevReps: 1, prevLapses: 0, prevStability: 3.17 },
      { cardKey: key, date: '2026-12-25', rating: 4, elapsedDays: 40, prevReps: 2, prevLapses: 0, prevStability: 12.5 },
    );
  }
  const strongOpt = optimizeFsrsWeights(strongEntries);
  assert.equal(strongOpt.usedDefaultFallback, false);
  assert.equal(strongOpt.transitionCount, 24);
  assert.ok(strongOpt.optimizedLogLoss < strongOpt.baselineLogLoss, `expected optimizedLogLoss (${strongOpt.optimizedLogLoss}) < baseline (${strongOpt.baselineLogLoss})`);
  assert.ok(strongOpt.improvementPct > 0);
  assert.ok(strongOpt.weights[2] > DEFAULT_FSRS5_WEIGHTS[2], `expected w[2] (${strongOpt.weights[2]}) > default (${DEFAULT_FSRS5_WEIGHTS[2]})`);

  const defaultNewPreview = previewFlashcardIntervals(null, { algorithm: 'fsrs', requestRetention: 0.9, today: '2026-12-06' });
  const strongNewPreview = previewFlashcardIntervals(null, { algorithm: 'fsrs', requestRetention: 0.9, weights: strongOpt.weights, today: '2026-12-06' });
  assert.ok(strongNewPreview.good.interval > defaultNewPreview.good.interval, `expected personalized Good interval (${strongNewPreview.good.interval}) > default (${defaultNewPreview.good.interval})`);

  // 4. High-forgetting learner (frequently lapses at 3 days) -> optimizer lowers w[2] below default
  const forgetEntries = [];
  for (let i = 1; i <= 12; i++) {
    const key = `c-forget-${String(i).padStart(2, '0')}`;
    forgetEntries.push(
      { cardKey: key, date: '2026-11-01', rating: 3, elapsedDays: 0, prevReps: 0, prevLapses: 0 },
      { cardKey: key, date: '2026-11-04', rating: 1, elapsedDays: 3, prevReps: 1, prevLapses: 0, prevStability: 3.17 },
      { cardKey: key, date: '2026-11-06', rating: 1, elapsedDays: 2, prevReps: 0, prevLapses: 1, prevStability: 1.2 },
    );
  }
  const forgetOpt = optimizeFsrsWeights(forgetEntries);
  assert.equal(forgetOpt.usedDefaultFallback, false);
  assert.ok(forgetOpt.optimizedLogLoss < forgetOpt.baselineLogLoss);
  assert.ok(forgetOpt.weights[2] < DEFAULT_FSRS5_WEIGHTS[2], `expected w[2] (${forgetOpt.weights[2]}) < default (${DEFAULT_FSRS5_WEIGHTS[2]})`);
});

test('KIWI-470: anonymized review-log ledger roundtrip, 4-arg applyFlashcardReviewToSource, and 100% private-note isolation', () => {
  const pubNote = {
    id: 'pub-sr',
    title: '记忆巩固原理',
    cleanTitle: '记忆巩固原理',
    relativePath: '01-认知/记忆巩固原理.md',
    source: '---\ntitle: 记忆巩固原理\n---\nQ: 海马体重放的作用是什么？\nA: 将海马体短期痕迹迁移至新皮层长期网络\n',
  };
  const privNote = {
    id: 'priv-sr',
    title: '核心机密参数',
    cleanTitle: '核心机密参数',
    relativePath: '99-私密/核心机密参数.md',
    source: '---\ntitle: 核心机密参数\naiAccess: private\ntags: [confidential]\n---\nQ: 内部密钥轮换周期是多少？\nA: 每 72 小时自动轮换主密钥 X-SECRET-77\n',
  };

  // Support 4-argument call (source, lineNum, grade, optionsObject) with custom weights
  const customW = normalizeFsrsWeights(DEFAULT_FSRS5_WEIGHTS.map((v, idx) => (idx === 2 ? 7.5 : v)));
  const r1 = applyFlashcardReviewToSource(pubNote.source, 5, 'good', {
    today: '2026-12-01',
    algorithm: 'fsrs',
    requestRetention: 0.9,
    weights: customW,
  });
  assert.equal(r1.schedule.algorithm, 'fsrs');
  assert.equal(r1.schedule.stability, 7.5);
  assert.equal(r1.schedule.interval, 8);
  assert.equal(r1.reviewEvent.cardKey, hashFsrsCardKey('海马体重放的作用是什么？'));
  assert.ok(!r1.reviewEvent.cardKey.includes('海马体'));

  const r2 = applyFlashcardReviewToSource(r1.source, 5, 'good', {
    today: '2026-12-10',
    algorithm: 'fsrs',
    requestRetention: 0.9,
    weights: customW,
  });
  assert.equal(r2.reviewEvent.elapsedDays, 9);
  assert.equal(r2.reviewEvent.prevReps, 1);

  // Private events must NEVER be written to wiki/fsrs-review-log.md even if accidentally passed
  const ledgerMd = appendFsrsReviewLogMarkdown('', [
    r1.reviewEvent,
    r2.reviewEvent,
    { cardKey: 'c-secret99', date: '2026-12-10', rating: 1, elapsedDays: 3, isPrivate: true },
  ], {
    today: '2026-12-10',
    optimizationResult: {
      weights: customW,
      baselineLogLoss: 0.512,
      optimizedLogLoss: 0.431,
      improvementPct: 15.8,
      confidenceTier: 'bayesian-warmup',
      usedDefaultFallback: false,
    },
  });
  assert.ok(!ledgerMd.includes('c-secret99'));
  assert.ok(!ledgerMd.includes('海马体'));
  assert.ok(!ledgerMd.includes('X-SECRET-77'));

  const parsedLedger = parseFsrsReviewLog(ledgerMd);
  assert.equal(parsedLedger.entries.length, 2);
  assert.equal(isCustomFsrsWeights(parsedLedger.optimizedWeights), true);
  assert.equal(parsedLedger.optimizedWeights[2], 7.5);

  const extracted = extractFlashcardsFromNotes([
    { ...pubNote, source: r2.source },
    privNote,
    {
      id: 'fsrs-log',
      title: 'FSRS-5 匿名复习日志与个性化权重账本',
      folder: 'wiki',
      relativePath: 'wiki/fsrs-review-log.md',
      source: ledgerMd,
    },
  ], { today: '2026-12-10' });

  const pubCard = extracted.cards.find(c => c.noteId === 'pub-sr');
  const privCard = extracted.cards.find(c => c.noteId === 'priv-sr');
  assert.equal(pubCard.isPrivate, false);
  assert.equal(privCard.isPrivate, true);
  assert.equal(extracted.reviewLog.count, 2);
  assert.equal(extracted.reviewLog.hasCustomWeights, true);

  // Dataset evaluation ignores any private bootstrap card
  const ds = evaluateFsrsReviewDataset([], DEFAULT_FSRS5_WEIGHTS, {
    bootstrapCards: [{ ...privCard, schedule: { reps: 3, interval: 10, lapses: 0 } }],
  });
  assert.equal(ds.transitionCount, 0);
});
