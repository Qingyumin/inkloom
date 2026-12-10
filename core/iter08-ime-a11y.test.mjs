import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IME_GRACE_WINDOW_MS,
  createImeCompositionGuard,
  buildComboboxAriaState,
  formatPoliteLiveAnnouncement,
  auditAriaMatrixSnapshot,
} from './ime-a11y-guard.mjs';

test('ITER-08 UX-003: createImeCompositionGuard tracks composition lifecycle and keyCode 229 / Process keys', () => {
  let clock = 1000;
  const guard = createImeCompositionGuard({
    graceWindowMs: 48,
    now: () => clock,
  });

  assert.equal(guard.composing, false);
  assert.equal(guard.graceWindowMs, DEFAULT_IME_GRACE_WINDOW_MS);
  assert.equal(guard.isImeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false }), false);
  assert.equal(guard.isImeKeyEvent({ key: 'Process', keyCode: 229, isComposing: false }), true);
  assert.equal(guard.isImeKeyEvent({ key: 'a', keyCode: 229, isComposing: false }), true);
  assert.equal(guard.isImeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: true }), true);

  guard.onCompositionStart({ data: 'z' });
  assert.equal(guard.composing, true);
  assert.equal(guard.compositionData, 'z');
  assert.equal(guard.shouldSuppressKeydown({ key: 'Enter', keyCode: 13, isComposing: false }), true);
  assert.equal(guard.shouldSuppressKeydown({ key: 'ArrowDown', keyCode: 40, isComposing: false }), true);

  clock = 1020;
  guard.onCompositionUpdate({ data: 'zhong wen' });
  assert.equal(guard.compositionData, 'zhong wen');

  clock = 1040;
  guard.onCompositionEnd({ data: '中文' });
  assert.equal(guard.composing, false);
  assert.equal(guard.lastCommittedData, '中文');
  assert.equal(guard.compositionData, '');
});

test('ITER-08 UX-003: post-compositionend grace window suppresses trailing Enter/Escape/Arrow/Tab without blocking later Enter or Ctrl+S', () => {
  let clock = 2000;
  const guard = createImeCompositionGuard({
    graceWindowMs: 48,
    now: () => clock,
  });

  guard.onCompositionStart({ data: 'shuang lian' });
  clock = 2030;
  guard.onCompositionEnd({ data: '双链' });

  // Trailing Enter fired 6ms after compositionend in Chromium / WebView2: MUST be suppressed!
  clock = 2036;
  assert.equal(guard.isInPostCompositionGraceWindow(), true);
  assert.equal(guard.shouldSuppressKeydown({ key: 'Enter', keyCode: 13, isComposing: false }), true);
  assert.equal(guard.shouldSuppressKeydown({ key: 'Escape', keyCode: 27, isComposing: false }), true);
  assert.equal(guard.shouldSuppressKeydown({ key: 'ArrowDown', keyCode: 40, isComposing: false }), true);
  assert.equal(guard.shouldSuppressKeydown({ key: 'Tab', keyCode: 9, isComposing: false }), true);

  // Regular letter or Ctrl+S right after compositionend should NOT be swallowed
  assert.equal(guard.shouldSuppressKeydown({ key: 'b', keyCode: 66, isComposing: false }), false);
  assert.equal(
    guard.shouldSuppressKeydown({ key: 'Enter', keyCode: 13, ctrlKey: true, isComposing: false }),
    false,
  );

  // Intentional Enter 80ms after compositionend: MUST pass through normally!
  clock = 2110;
  assert.equal(guard.isInPostCompositionGraceWindow(), false);
  assert.equal(guard.shouldSuppressKeydown({ key: 'Enter', keyCode: 13, isComposing: false }), false);
  assert.equal(guard.shouldSuppressKeydown({ key: 'Escape', keyCode: 27, isComposing: false }), false);
});

test('ITER-08 UX-003: runOrDefer deduplicates cross-pane sync callbacks during active IME composition and flushes on compositionend', async () => {
  let clock = 500;
  const target = new EventTarget();
  const guard = createImeCompositionGuard({ now: () => clock });
  const executed = [];

  const detach = guard.attachToRoot(target, {
    scheduleFlush: cb => cb(),
    onCompositionSettled: () => executed.push('settled-hook'),
  });

  // Outside composition: runs immediately
  const immediate = guard.runOrDefer(() => executed.push('immediate-sync'), 'rich-sync');
  assert.equal(immediate.deferred, false);
  assert.deepEqual(executed, ['immediate-sync']);

  // Enter composition
  target.dispatchEvent(Object.assign(new Event('compositionstart'), { data: 'ni' }));
  assert.equal(guard.composing, true);

  // Multiple cross-pane syncs with the same key collapse into latest callback
  guard.runOrDefer(() => executed.push('stale-sync-1'), 'rich-sync');
  guard.runOrDefer(() => executed.push('stale-sync-2'), 'rich-sync');
  guard.runOrDefer(() => executed.push('final-rich-sync'), 'rich-sync');
  guard.runOrDefer(() => executed.push('autocomplete-refresh'), 'wikilink-ac');
  assert.equal(guard.pendingDeferredCount, 2);
  assert.deepEqual(executed, ['immediate-sync']);

  // End composition: flushes deduplicated callbacks in order
  clock = 540;
  target.dispatchEvent(Object.assign(new Event('compositionend'), { data: '你好' }));
  assert.equal(guard.composing, false);
  assert.equal(guard.pendingDeferredCount, 0);
  assert.deepEqual(executed, [
    'immediate-sync',
    'final-rich-sync',
    'autocomplete-refresh',
    'settled-hook',
  ]);

  detach();
});

test('ITER-08 QA-002: buildComboboxAriaState generates deterministic option IDs, aria-expanded, aria-controls, and aria-activedescendant', () => {
  const closedState = buildComboboxAriaState({
    listboxId: 'quick-switcher-list',
    optionPrefix: 'qs-opt',
    itemCount: 5,
    activeIndex: 2,
    open: false,
  });
  assert.equal(closedState.expanded, 'false');
  assert.equal(closedState.controls, '');
  assert.equal(closedState.activeDescendant, '');

  const openState = buildComboboxAriaState({
    listboxId: 'quick-switcher-list',
    optionPrefix: 'qs-opt',
    itemCount: 4,
    activeIndex: 99, // clamps to 3
    open: true,
  });
  assert.equal(openState.expanded, 'true');
  assert.equal(openState.controls, 'quick-switcher-list');
  assert.equal(openState.clampedIndex, 3);
  assert.equal(openState.activeDescendant, 'qs-opt-3');
  assert.equal(openState.options.length, 4);
  assert.deepEqual(openState.options[3], {
    id: 'qs-opt-3',
    role: 'option',
    selected: 'true',
    active: true,
  });
  assert.equal(openState.options[0].selected, 'false');

  const emptyOpen = buildComboboxAriaState({
    listboxId: 'wikilink-suggest',
    optionPrefix: 'wikilink-opt',
    itemCount: 0,
    activeIndex: 0,
    open: true,
  });
  assert.equal(emptyOpen.expanded, 'false');
  assert.equal(emptyOpen.activeDescendant, '');
});

test('ITER-08 QA-002: formatPoliteLiveAnnouncement and auditAriaMatrixSnapshot validate landmarks, role=tree, combobox, tablists, and live announcer', () => {
  assert.match(
    formatPoliteLiveAnnouncement('quick-switcher-results', { count: 6, categoryLabel: '笔记' }),
    /快速跳转（笔记）共 6 项候选/,
  );
  assert.match(
    formatPoliteLiveAnnouncement('wikilink-suggest', { count: 3, firstTitle: '00-墨图导览' }),
    /双链补全共 3 项候选，首项为 00-墨图导览/,
  );
  assert.match(
    formatPoliteLiveAnnouncement('guardrail-detected', { count: 2 }),
    /2 处待核查事实或双链偏差/,
  );

  // Broken snapshot catches role="list" on #vault-tree-list and missing combobox/announcer
  const brokenAudit = auditAriaMatrixSnapshot({
    landmarks: [
      { role: 'banner', id: 'app-header', label: '' },
      { role: 'main', id: 'main-workspace', label: '笔记阅读与编辑主工作区' },
      { role: 'complementary', id: 'document-sidebar', label: '' },
    ],
    vaultTree: {
      containerRole: 'list',
      containerLabel: '知识库笔记列表',
      itemCount: 5,
      orphanTreeitems: 5,
    },
    quickSwitcher: {
      inputRole: 'textbox',
      listboxRole: 'listbox',
      open: true,
      optionCount: 3,
      ariaExpanded: 'false',
      activeDescendant: '',
      activeOptionExists: false,
    },
    tablists: [
      { id: 'sidebar-tabs', tabCount: 4, selectedCount: 2, requireControls: true, missingControlsCount: 1 },
    ],
  });
  assert.equal(brokenAudit.ok, false);
  const codes = new Set(brokenAudit.issues.map(i => i.code));
  assert.equal(codes.has('UNLABELED_COMPLEMENTARY'), true);
  assert.equal(codes.has('INVALID_TREE_CONTAINER_ROLE'), true);
  assert.equal(codes.has('ORPHAN_TREEITEM'), true);
  assert.equal(codes.has('QS_NOT_COMBOBOX'), true);
  assert.equal(codes.has('QS_EXPANDED_MISMATCH'), true);
  assert.equal(codes.has('QS_BROKEN_ACTIVEDESCENDANT'), true);
  assert.equal(codes.has('TABLIST_SELECTION_COUNT'), true);
  assert.equal(codes.has('TAB_MISSING_CONTROLS'), true);
  assert.equal(codes.has('MISSING_LIVE_ANNOUNCER_NODE'), true);

  // Compliant snapshot passes with 0 issues
  const validAudit = auditAriaMatrixSnapshot({
    landmarks: [
      { role: 'banner', id: 'app-header', label: '应用顶栏' },
      { role: 'main', id: 'main-workspace', label: '笔记阅读与编辑主工作区' },
      { role: 'complementary', id: 'document-sidebar', label: '知识库导航' },
      { role: 'complementary', id: 'context-sidebar', label: '局部星图与关联脉络' },
    ],
    vaultTree: {
      containerRole: 'tree',
      containerLabel: '知识库目录树',
      itemCount: 8,
      orphanTreeitems: 0,
    },
    quickSwitcher: {
      inputRole: 'combobox',
      listboxRole: 'listbox',
      open: true,
      optionCount: 4,
      ariaExpanded: 'true',
      activeDescendant: 'qs-opt-0',
      activeOptionExists: true,
    },
    tablists: [
      { id: 'sidebar-tabs', tabCount: 4, selectedCount: 1, requireControls: true, missingControlsCount: 0 },
      { id: 'context-tabs', tabCount: 6, selectedCount: 1, requireControls: true, missingControlsCount: 0 },
      { id: 'ai-subnav-groups', tabCount: 15, selectedCount: 1, requireControls: true, missingControlsCount: 0 },
    ],
    liveAnnouncer: {
      role: 'status',
      ariaLive: 'polite',
    },
  });
  assert.equal(validAudit.ok, true);
  assert.equal(validAudit.issueCount, 0);
});
