import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isRestrictedCompanionNote,
  buildCompanionQuickCaptureNote,
  buildCompanionCommuteDeck,
  recordCompanionOfflineFlashcardReview,
  buildCompanionZeroKnowledgeSyncPackage,
  applyCompanionSyncPackageToVault,
  buildStandaloneCompanionPwaBundle,
} from './companion-pwa-engine.mjs';

test('ITER-16.1: buildCompanionQuickCaptureNote generates 3s inbox Markdown with YAML tags, voice metadata & WikiLinks', () => {
  const captured = buildCompanionQuickCaptureNote({
    text: '通勤地铁灵感：使用 [[FastCDC内容分块]] 结合 [[FSRS-5记忆算法]] 实现移动端离线随行伴侣 #移动伴侣 #随手记',
    capturedAt: '2026-12-09T08:15:30Z',
    captureKind: 'voice-memo',
    audioDurationSec: 4.8,
    deviceId: 'iPhone-16-PWA',
  });

  assert.equal(captured.relativePath.startsWith('inbox/2026-12-09-081530-'), true);
  assert.equal(captured.relativePath.endsWith('.md'), true);
  assert.equal(captured.tags.includes('inbox'), true);
  assert.equal(captured.tags.includes('companion-pwa'), true);
  assert.equal(captured.tags.includes('移动伴侣'), true);
  assert.equal(captured.wikiLinks.includes('FastCDC内容分块'), true);
  assert.equal(captured.wikiLinks.includes('FSRS-5记忆算法'), true);
  assert.match(captured.source, /capture_source: "iPhone-16-PWA"/);
  assert.match(captured.source, /🎙️ 移动端离线语音速记转写 · 时长 4\.8s/);
  assert.equal(captured.sha256.length, 64);
});

test('ITER-16.2: buildCompanionCommuteDeck extracts due FSRS-5 flashcards and physically excludes PRIV-001 private/confidential notes', () => {
  const sampleNotes = [
    {
      id: 'wiki/fsrs.md',
      relativePath: 'wiki/fsrs.md',
      title: 'FSRS-5 记忆算法',
      source: [
        '---',
        'title: "FSRS-5 记忆算法"',
        'privacy: public',
        '---',
        '# FSRS-5 记忆算法',
        '',
        'FSRS-5 核心状态变量 :: 稳定性 (Stability) 与难度 (Difficulty) <!--SR:!2026-12-01,3,250,4.20,5.10,2,0,2026-11-28-->',
      ].join('\n'),
    },
    {
      id: 'private/secret-patent.md',
      relativePath: 'private/secret-patent.md',
      title: '机密核心算法参数',
      source: [
        '---',
        'title: "机密核心算法参数"',
        'privacy: confidential',
        '---',
        '# 机密核心算法参数',
        '',
        '内部未公开阈值 :: 0.0421 <!--SR:!2026-12-01,2,230-->',
      ].join('\n'),
    },
  ];

  assert.equal(isRestrictedCompanionNote(sampleNotes[0]), false);
  assert.equal(isRestrictedCompanionNote(sampleNotes[1]), true);

  const deck = buildCompanionCommuteDeck(sampleNotes, { today: '2026-12-09' });
  assert.equal(deck.schema, 'inkloom.companion-commute-deck/v1');
  assert.equal(deck.totalAccessibleNotes, 1);
  assert.equal(deck.excludedPrivateNotes, 1);
  assert.equal(deck.cards.length, 1);
  assert.equal(deck.cards[0].front, 'FSRS-5 核心状态变量');
  assert.equal(deck.cards[0].dueNow, true);
});

test('ITER-16.3: Zero-Knowledge SYNC-E2EE Companion Sync Package merges inbox captures, FSRS-5 commute reviews, and diff3 edits with lossless rollback', async () => {
  const baseStudyNote = [
    '---',
    'title: "知识图谱与记忆闪卡"',
    '---',
    '# 知识图谱与记忆闪卡',
    '',
    '桌面端首段说明：双向链接形成拓扑网络。',
    '',
    '什么是间隔重复 :: 在遗忘临界点前主动提取记忆 <!--SR:!2026-12-01,3,250,3.50,5.20,1,0,2026-11-28-->',
  ].join('\r\n');

  const localEditedStudyNote = baseStudyNote.replace(
    '桌面端首段说明：双向链接形成拓扑网络。',
    '桌面端首段说明：双向链接形成拓扑网络（桌面端已补充拉普拉斯扩散注释）。',
  );

  const mobileEditedStudyNote = baseStudyNote + '\r\n\r\n> 📱 移动端伴侣通勤批注：补充一条地铁阅读心得。';

  const vaultNotes = [
    {
      id: 'notes/study.md',
      name: 'notes/study.md',
      relativePath: 'notes/study.md',
      title: '知识图谱与记忆闪卡',
      source: localEditedStudyNote,
    },
  ];

  const deck = buildCompanionCommuteDeck(vaultNotes, { today: '2026-12-09' });
  assert.equal(deck.cards.length, 1);

  const offlineReview = recordCompanionOfflineFlashcardReview(deck.cards[0], 'good', {
    today: '2026-12-09',
    noteSource: baseStudyNote,
  });
  assert.equal(offlineReview.grade, 'good');
  assert.ok(offlineReview.schedulePreview.interval >= 3);

  const syncPkg = await buildCompanionZeroKnowledgeSyncPackage(
    {
      deviceId: 'Companion-PWA-Android',
      captures: [
        {
          text: '通勤闪念：将 [[知识图谱与记忆闪卡]] 与零知识同步结合 #随行速记',
          capturedAt: '2026-12-09T09:00:00Z',
        },
      ],
      reviews: [offlineReview],
      editedNotes: [
        {
          relativePath: 'notes/study.md',
          title: '知识图谱与记忆闪卡',
          source: mobileEditedStudyNote,
        },
      ],
    },
    'companion-e2ee-pass-2026',
  );

  assert.equal(syncPkg.schema, 'inkloom.companion-sync-package/v1');
  assert.equal(syncPkg.captureCount, 1);
  assert.equal(syncPkg.reviewCount, 1);
  assert.equal(syncPkg.e2eeBundle.schema, 'inkloom.sync-e2ee-cdc/v1');

  // Wrong passphrase must fail zero-knowledge authentication
  await assert.rejects(
    () => applyCompanionSyncPackageToVault(vaultNotes, syncPkg, 'wrong-passphrase', { today: '2026-12-09' }),
    /口令校验失败|口令错误|解密失败/,
  );

  const applied = await applyCompanionSyncPackageToVault(
    vaultNotes,
    syncPkg,
    'companion-e2ee-pass-2026',
    {
      today: '2026-12-09',
      ancestorNotes: [{ relativePath: 'notes/study.md', source: baseStudyNote }],
    },
  );

  assert.equal(applied.createdCaptures.length, 1);
  assert.equal(applied.createdCaptures[0].relativePath.startsWith('inbox/2026-12-09-'), true);
  assert.equal(applied.appliedReviews.length, 1);
  assert.equal(applied.fsrsLedgerUpdated, true);
  assert.equal(applied.fsrsLogEventsAdded, 1);

  const studyUpdateOp = applied.writeOperations.find(op => op.relativePath === 'notes/study.md');
  assert.ok(studyUpdateOp);
  // Both desktop edit, mobile note edit, and updated FSRS-5 schedule tag must be preserved with CRLF!
  assert.match(studyUpdateOp.source, /桌面端已补充拉普拉斯扩散注释/);
  assert.match(studyUpdateOp.source, /📱 移动端伴侣通勤批注/);
  assert.equal(studyUpdateOp.source.includes('\r\n'), true);
  assert.equal(studyUpdateOp.previousSource, localEditedStudyNote);
});

test('ITER-16.4: buildStandaloneCompanionPwaBundle emits offline-first index.html, manifest.webmanifest, and sw.js', () => {
  const bundle = buildStandaloneCompanionPwaBundle([
    {
      id: 'notes/demo.md',
      relativePath: 'notes/demo.md',
      title: '测试闪卡',
      source: '问题正面 :: 答案背面 <!--SR:!2026-12-01,2,250-->',
    },
  ], { today: '2026-12-09', version: '6.4.0' });

  assert.equal(bundle.schema, 'inkloom.companion-pwa-bundle/v1');
  assert.equal(typeof bundle.files['index.html'], 'string');
  assert.equal(typeof bundle.files['manifest.webmanifest'], 'string');
  assert.equal(typeof bundle.files['sw.js'], 'string');
  assert.match(bundle.files['index.html'], /navigator\.serviceWorker\.register/);
  assert.match(bundle.files['sw.js'], /inkloom-companion-pwa-v6\.4\.0/);
  assert.equal(bundle.stats.commuteCardCount, 1);
});
