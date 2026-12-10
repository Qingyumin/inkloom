// ITER-08 (v5.6.0 · UX-003 / QA-002):
// Pure, zero-dependency IME composition state machine, post-compositionend
// trailing-key suppression, deferred cross-pane flush queue, and WAI-ARIA 1.2
// structural & combobox/activedescendant contract helpers.

export const DEFAULT_IME_GRACE_WINDOW_MS = 48;

const DEFAULT_SUPPRESSED_KEYS = new Set([
  'Enter',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'Tab',
]);

/**
 * Create a deterministic IME composition guard that protects editors, slash menus,
 * wikilink autocomplete, Quick Switcher, and AI inputs against:
 * 1. Mid-composition `keydown` / `input` clobbering (`isComposing === true` or `keyCode === 229`)
 * 2. Chromium / WebView2 trailing `Enter` or `Escape` keydown events that fire within
 *    a short grace window right after `compositionend` (confirming or cancelling Pinyin/CJK candidates)
 * 3. Cross-pane ProseMirror / CodeMirror DOM state rebuilds while IME composition is active
 */
export function createImeCompositionGuard(options = {}) {
  const graceWindowMs = Math.max(
    0,
    Number.isFinite(options.graceWindowMs) ? Number(options.graceWindowMs) : DEFAULT_IME_GRACE_WINDOW_MS,
  );
  const nowFn = typeof options.now === 'function' ? options.now : () => performance.now();

  let composing = false;
  let compositionData = '';
  let activeTarget = null;
  let lastCompositionStartAt = -Infinity;
  let lastCompositionEndAt = -Infinity;
  let lastCommittedData = '';
  const deferredCallbacks = new Map();
  let anonSeq = 0;

  function flushDeferred() {
    if (composing || deferredCallbacks.size === 0) return 0;
    const batch = [...deferredCallbacks.values()];
    deferredCallbacks.clear();
    let executed = 0;
    for (const fn of batch) {
      if (typeof fn === 'function') {
        fn();
        executed++;
      }
    }
    return executed;
  }

  function onCompositionStart(event = null) {
    composing = true;
    lastCompositionStartAt = nowFn();
    compositionData = typeof event?.data === 'string' ? event.data : '';
    activeTarget = event?.target || activeTarget || null;
  }

  function onCompositionUpdate(event = null) {
    composing = true;
    if (typeof event?.data === 'string') {
      compositionData = event.data;
    }
    if (event?.target) {
      activeTarget = event.target;
    }
  }

  function onCompositionEnd(event = null) {
    composing = false;
    lastCompositionEndAt = nowFn();
    if (typeof event?.data === 'string') {
      lastCommittedData = event.data;
      compositionData = '';
    } else {
      lastCommittedData = compositionData;
      compositionData = '';
    }
    activeTarget = null;
  }

  function reset() {
    composing = false;
    compositionData = '';
    activeTarget = null;
    lastCompositionEndAt = -Infinity;
    deferredCallbacks.clear();
  }

  function isInPostCompositionGraceWindow(timestamp = nowFn()) {
    if (composing) return false;
    if (!Number.isFinite(lastCompositionEndAt)) return false;
    const elapsed = timestamp - lastCompositionEndAt;
    return elapsed >= 0 && elapsed <= graceWindowMs;
  }

  function isImeKeyEvent(event) {
    if (!event) return composing;
    if (composing) return true;
    if (event.isComposing === true) return true;
    const keyCode = Number(event.keyCode ?? event.which ?? 0);
    if (keyCode === 229) return true;
    if (event.key === 'Process' || event.key === 'Dead') return true;
    return false;
  }

  function shouldSuppressKeydown(event, opts = {}) {
    if (isImeKeyEvent(event)) return true;
    if (!event) return false;
    const keys = opts.keys instanceof Set
      ? opts.keys
      : Array.isArray(opts.keys)
        ? new Set(opts.keys)
        : DEFAULT_SUPPRESSED_KEYS;
    const key = String(event.key || '');
    if (!keys.has(key)) return false;
    // Only suppress unmodified or Shift-modified trailing Enter/Escape/Arrow/Tab
    // right after compositionend (Ctrl/Meta/Alt shortcuts outside composition remain responsive
    // unless explicitly requested).
    if ((event.ctrlKey || event.metaKey || event.altKey) && !opts.includeModified) {
      return false;
    }
    return isInPostCompositionGraceWindow(nowFn());
  }

  /**
   * Queue a callback (optionally deduplicated by `key`) if IME composition is currently active;
   * otherwise run it immediately and return `{ deferred: false }`.
   * Accepts both `runOrDefer(fn, key)` and `runOrDefer(key, fn)`.
   */
  function runOrDefer(first, second = '') {
    const fn = typeof first === 'function' ? first : (typeof second === 'function' ? second : null);
    const key = typeof first === 'string' ? first : (typeof second === 'string' ? second : '');
    if (!fn) return { deferred: false };
    if (!composing) {
      fn();
      return { deferred: false };
    }
    const slot = key ? String(key) : `__anon_${++anonSeq}`;
    deferredCallbacks.set(slot, fn);
    return { deferred: true, key: slot };
  }

  /**
   * Bind document- or root-level capture listeners so any input, textarea, CodeMirror,
   * or ProseMirror contenteditable surface automatically updates this guard.
   */
  function attachToRoot(root, options = {}) {
    if (!root || typeof root.addEventListener !== 'function') return () => {};
    const signal = options.signal;
    const onAfterSettled = typeof options.onCompositionSettled === 'function'
      ? options.onCompositionSettled
      : null;
    const scheduleFlush = typeof options.scheduleFlush === 'function'
      ? options.scheduleFlush
      : cb => Promise.resolve().then(cb);

    const handleStart = event => onCompositionStart(event);
    const handleUpdate = event => onCompositionUpdate(event);
    const handleEnd = event => {
      onCompositionEnd(event);
      scheduleFlush(() => {
        if (!composing) {
          flushDeferred();
          onAfterSettled?.(event);
        }
      });
    };

    const listenerOpts = signal ? { capture: true, signal } : { capture: true };
    root.addEventListener('compositionstart', handleStart, listenerOpts);
    root.addEventListener('compositionupdate', handleUpdate, listenerOpts);
    root.addEventListener('compositionend', handleEnd, listenerOpts);

    return () => {
      root.removeEventListener('compositionstart', handleStart, true);
      root.removeEventListener('compositionupdate', handleUpdate, true);
      root.removeEventListener('compositionend', handleEnd, true);
    };
  }

  return {
    get composing() {
      return composing;
    },
    get compositionData() {
      return compositionData;
    },
    get lastCommittedData() {
      return lastCommittedData;
    },
    get graceWindowMs() {
      return graceWindowMs;
    },
    get pendingDeferredCount() {
      return deferredCallbacks.size;
    },
    get lastCompositionStartAt() {
      return lastCompositionStartAt;
    },
    get lastCompositionEndAt() {
      return lastCompositionEndAt;
    },
    get activeTarget() {
      return activeTarget;
    },
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
    reset,
    isComposing: () => composing,
    isInPostCompositionGraceWindow,
    isImeKeyEvent,
    shouldSuppressKeydown,
    runOrDefer,
    flushDeferred,
    attachToRoot,
  };
}

/**
 * Compute deterministic WAI-ARIA 1.2 combobox + listbox + `aria-activedescendant`
 * attributes for Quick Switcher, Wikilink Autocomplete, and Slash Command menus.
 */
export function buildComboboxAriaState({
  listboxId,
  optionPrefix,
  itemCount = 0,
  activeIndex = 0,
  open,
  isOpen: isOpenAlias,
} = {}) {
  const safeListboxId = String(listboxId || '').trim();
  const safePrefix = String(optionPrefix || safeListboxId || 'opt').trim();
  const total = Math.max(0, Math.trunc(Number(itemCount) || 0));
  const requestedOpen = open !== undefined ? Boolean(open) : Boolean(isOpenAlias);
  const isOpen = requestedOpen && total > 0;
  const clampedIndex = total > 0
    ? Math.max(0, Math.min(total - 1, Math.trunc(Number(activeIndex) || 0)))
    : -1;
  const optionIds = Array.from({ length: total }, (_, idx) => `${safePrefix}-${idx}`);
  const activeOptionId = isOpen && clampedIndex >= 0 ? optionIds[clampedIndex] : '';

  return {
    expanded: String(isOpen),
    controls: isOpen ? safeListboxId : '',
    activeDescendant: activeOptionId,
    inputAttrs: {
      'aria-expanded': String(isOpen),
      'aria-controls': safeListboxId,
      'aria-activedescendant': activeOptionId,
    },
    clampedIndex,
    optionIds,
    options: optionIds.map((id, idx) => ({
      id,
      role: 'option',
      selected: String(isOpen && idx === clampedIndex),
      active: isOpen && idx === clampedIndex,
    })),
  };
}

/**
 * Format concise, non-spammy screen-reader polite live-region announcements.
 */
export function formatPoliteLiveAnnouncement(kind, payload = {}) {
  switch (kind) {
    case 'quick-switcher-results': {
      const count = Math.max(0, Number(payload.count) || 0);
      const categoryLabel = payload.categoryLabel ? `（${payload.categoryLabel}）` : '';
      return count > 0
        ? `快速跳转${categoryLabel}共 ${count} 项候选，上下方向键选择，回车打开`
        : `快速跳转${categoryLabel}无匹配结果`;
    }
    case 'wikilink-suggest': {
      const count = Math.max(0, Number(payload.count) || 0);
      const firstTitle = payload.firstTitle ? `，首项为 ${payload.firstTitle}` : '';
      return count > 0
        ? `双链补全共 ${count} 项候选${firstTitle}`
        : '双链补全无匹配笔记';
    }
    case 'slash-menu': {
      const count = Math.max(0, Number(payload.count) || 0);
      const firstTitle = payload.firstTitle ? `，首项为 ${payload.firstTitle}` : '';
      return count > 0
        ? `斜杠命令共 ${count} 项可用${firstTitle}`
        : '无匹配的斜杠命令';
    }
    case 'guardrail-detected': {
      const count = Math.max(0, Number(payload.count) || 0);
      return count > 0
        ? `原位冲突护栏检测到 ${count} 处待核查事实或双链偏差`
        : '当前笔记原位冲突护栏已全部清零';
    }
    case 'ai-status': {
      const text = String(payload.message || '').trim();
      return text || '智识任务状态已更新';
    }
    default: {
      const msg = String(payload?.message !== undefined ? payload.message : kind || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!msg) return '';
      const prefix = String(payload?.prefix || '').trim();
      return prefix ? `${prefix}：${msg}` : msg;
    }
  }
}

/**
 * Audit a serialized ARIA snapshot (from DOM inspection or CDP Accessibility.getFullAXTree)
 * against Inkloom's WAI-ARIA 1.2 accessibility matrix contract (`QA-002`).
 */
export function auditAriaMatrixSnapshot(snapshot = {}) {
  const issues = [];

  // 1. Landmarks contract
  const landmarks = Array.isArray(snapshot.landmarks) ? snapshot.landmarks : [];
  for (const requiredRole of ['banner', 'main', 'complementary']) {
    if (!landmarks.some(l => l.role === requiredRole)) {
      issues.push({
        code: 'MISSING_LANDMARK',
        target: requiredRole,
        message: `缺少顶层无障碍地标 role="${requiredRole}"`,
      });
    }
  }
  for (const lm of landmarks) {
    if (lm.role === 'complementary' && !String(lm.label || '').trim()) {
      issues.push({
        code: 'UNLABELED_COMPLEMENTARY',
        target: lm.id || 'aside',
        message: `侧栏地标 #${lm.id || 'aside'} 缺少区分性的 aria-label`,
      });
    }
  }

  // 2. Tree / Treeitem ownership contract
  if (snapshot.vaultTree) {
    const { containerRole, containerLabel, itemCount = 0, orphanTreeitems = 0 } = snapshot.vaultTree;
    if (containerRole !== 'tree') {
      issues.push({
        code: 'INVALID_TREE_CONTAINER_ROLE',
        target: '#vault-tree-list',
        message: `#vault-tree-list 角色必须为 "tree"，当前为 "${containerRole || 'none'}"`,
      });
    }
    if (!String(containerLabel || '').trim()) {
      issues.push({
        code: 'UNLABELED_TREE',
        target: '#vault-tree-list',
        message: '#vault-tree-list 缺少 aria-label',
      });
    }
    if (orphanTreeitems > 0) {
      issues.push({
        code: 'ORPHAN_TREEITEM',
        target: '#vault-tree-list',
        message: `存在 ${orphanTreeitems} 个未归属 role="tree" 容器的孤立 treeitem`,
      });
    }
    if (itemCount < 0) {
      issues.push({
        code: 'NEGATIVE_TREE_COUNT',
        target: '#vault-tree-list',
        message: '目录树节点计数异常',
      });
    }
  }

  // 3. Combobox + Listbox + aria-activedescendant contract
  if (snapshot.quickSwitcher) {
    const qs = snapshot.quickSwitcher;
    if (qs.inputRole !== 'combobox') {
      issues.push({
        code: 'QS_NOT_COMBOBOX',
        target: '#quick-switcher-input',
        message: `#quick-switcher-input 必须具备 role="combobox"，当前为 "${qs.inputRole || 'none'}"`,
      });
    }
    if (qs.listboxRole !== 'listbox') {
      issues.push({
        code: 'QS_LIST_NOT_LISTBOX',
        target: '#quick-switcher-list',
        message: `#quick-switcher-list 必须具备 role="listbox"，当前为 "${qs.listboxRole || 'none'}"`,
      });
    }
    if (qs.open && qs.optionCount > 0) {
      if (qs.ariaExpanded !== 'true') {
        issues.push({
          code: 'QS_EXPANDED_MISMATCH',
          target: '#quick-switcher-input',
          message: '快速跳转候选展开时 aria-expanded 应为 "true"',
        });
      }
      if (!qs.activeDescendant || !qs.activeOptionExists) {
        issues.push({
          code: 'QS_BROKEN_ACTIVEDESCENDANT',
          target: '#quick-switcher-input',
          message: `aria-activedescendant="${qs.activeDescendant || ''}" 未指向有效的 role="option" 节点`,
        });
      }
    }
  }

  // 4. Tablist / Tab / Tabpanel contract
  const tablists = Array.isArray(snapshot.tablists) ? snapshot.tablists : [];
  for (const tl of tablists) {
    if (!tl.tabCount || tl.tabCount < 1) {
      issues.push({
        code: 'EMPTY_TABLIST',
        target: tl.id || 'tablist',
        message: `页签栏 ${tl.id || ''} 不包含任何 role="tab"`,
      });
      continue;
    }
    if (tl.selectedCount !== 1) {
      issues.push({
        code: 'TABLIST_SELECTION_COUNT',
        target: tl.id || 'tablist',
        message: `页签栏 ${tl.id || ''} 应有且仅有 1 个 aria-selected="true" 页签，当前为 ${tl.selectedCount}`,
      });
    }
    if (tl.requireControls && tl.missingControlsCount > 0) {
      issues.push({
        code: 'TAB_MISSING_CONTROLS',
        target: tl.id || 'tablist',
        message: `页签栏 ${tl.id || ''} 存在 ${tl.missingControlsCount} 个缺少有效 aria-controls 目标面板的页签`,
      });
    }
  }

  // 5. Polite live announcer contract
  if (snapshot.liveAnnouncer) {
    const la = snapshot.liveAnnouncer;
    if (la.ariaLive !== 'polite' && la.role !== 'status') {
      issues.push({
        code: 'MISSING_POLITE_ANNOUNCER',
        target: '#sr-live-announcer',
        message: '#sr-live-announcer 必须声明 role="status" 与 aria-live="polite"',
      });
    }
  } else {
    issues.push({
      code: 'MISSING_LIVE_ANNOUNCER_NODE',
      target: '#sr-live-announcer',
      message: '缺少全局无障碍状态播报区 #sr-live-announcer',
    });
  }

  return {
    ok: issues.length === 0,
    issueCount: issues.length,
    issues,
  };
}
