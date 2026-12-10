// UX-500 (ITER-02): Pure geometry & state algorithms for the 6-item Sidebar Precision Damped Micro-Interactions Pack.
// Zero DOM dependencies — 100% deterministic and unit-tested.

export const SIDEBAR_DAMPED_DURATION_MS = 180;
export const SIDEBAR_RESIZE_DEFAULTS = Object.freeze({
  left: Object.freeze({ min: 180, max: 420, reset: 260, settingKey: 'navigationWidth' }),
  right: Object.freeze({ min: 210, max: 420, reset: 272, settingKey: 'contextWidth' }),
});

/**
 * 1. GPU `translate3d` Sliding Active Capsule Indicator metrics.
 * Computes the offset (`tx`, `ty`) and dimensions (`width`, `height`) of the active item
 * relative to its scroll/offset container so CSS can position a single shared indicator with
 * `transform: translate3d(tx, ty, 0)` on `cubic-bezier(0.16, 1, 0.3, 1)`.
 */
export function computeSlidingCapsuleMetrics(containerRect, activeItemRect, options = {}) {
  if (!containerRect || !activeItemRect) {
    return {
      visible: false,
      tx: 0,
      ty: 0,
      width: 0,
      height: 0,
      transform: 'translate3d(0px, 0px, 0px)',
    };
  }
  const cWidth = Number(containerRect.width) || 0;
  const cHeight = Number(containerRect.height) || 0;
  const iWidth = Number(activeItemRect.width) || 0;
  const iHeight = Number(activeItemRect.height) || 0;
  if (cWidth <= 0 || cHeight <= 0 || iWidth <= 0 || iHeight <= 0) {
    return {
      visible: false,
      tx: 0,
      ty: 0,
      width: 0,
      height: 0,
      transform: 'translate3d(0px, 0px, 0px)',
    };
  }
  const scrollLeft = Number(options.scrollLeft) || 0;
  const scrollTop = Number(options.scrollTop) || 0;
  const tx = Math.round(((Number(activeItemRect.left) || 0) - (Number(containerRect.left) || 0) + scrollLeft) * 10) / 10;
  const ty = Math.round(((Number(activeItemRect.top) || 0) - (Number(containerRect.top) || 0) + scrollTop) * 10) / 10;
  const width = Math.max(1, Math.round(iWidth * 10) / 10);
  const height = Math.max(1, Math.round(iHeight * 10) / 10);
  return {
    visible: true,
    tx,
    ty,
    width,
    height,
    transform: `translate3d(${tx}px, ${ty}px, 0px)`,
  };
}

/**
 * 2. `180ms` Damped Sidebar Collapse/Expand & `transitionend` Canvas Guard.
 * Produces deterministic transition metadata so Graph and Whiteboard canvases can defer heavy
 * layout/re-fit calculations until the 180ms damped transition settles (or immediately under reduced motion).
 */
export function computeSidebarDampedTransitionState(side = 'left', visible = true, options = {}) {
  const normalizedSide = side === 'right' ? 'right' : 'left';
  const isVisible = Boolean(visible);
  const reducedMotion = Boolean(options.reducedMotion);
  const durationMs = reducedMotion
    ? 0
    : Math.max(0, Math.min(400, Number(options.durationMs ?? SIDEBAR_DAMPED_DURATION_MS) || SIDEBAR_DAMPED_DURATION_MS));
  const startOffsetX = isVisible ? (normalizedSide === 'left' ? -10 : 10) : 0;
  const endOffsetX = isVisible ? 0 : (normalizedSide === 'left' ? -10 : 10);
  return {
    side: normalizedSide,
    visible: isVisible,
    reducedMotion,
    durationMs,
    guardActive: durationMs > 0,
    bodyTransitionClass: 'sidebar-transitioning',
    bodySideAttr: normalizedSide,
    startTransform: `translate3d(${startOffsetX}px, 0px, 0px)`,
    endTransform: `translate3d(${endOffsetX}px, 0px, 0px)`,
  };
}

/**
 * 3. `grid-template-rows: 0fr -> 1fr` Smooth Accordion Disclosure descriptor.
 * Maps expanded/collapsed state for AI subnav fold groups and folder disclosures.
 */
export function computeAccordionDisclosureState(expanded = true, options = {}) {
  const isExpanded = Boolean(expanded);
  const reducedMotion = Boolean(options.reducedMotion);
  return {
    expanded: isExpanded,
    gridTemplateRows: isExpanded ? '1fr' : '0fr',
    opacity: isExpanded ? 1 : 0,
    ariaExpanded: String(isExpanded),
    durationMs: reducedMotion ? 0 : SIDEBAR_DAMPED_DURATION_MS,
  };
}

/**
 * 4. Collapsed-Sidebar Edge Hover Quick-Peek Drawer & Note-Views Flyout clamping.
 * Guarantees the floating drawer stays 100% inside the viewport with zero horizontal/vertical overflow.
 */
export function computeQuickPeekBounds(triggerRect = {}, viewport = {}, drawerSize = {}) {
  const vw = Math.max(320, Number(viewport.width) || 1280);
  const vh = Math.max(240, Number(viewport.height) || 800);
  const margin = Math.max(4, Number(drawerSize.margin) || 8);
  const desiredWidth = Math.max(180, Number(drawerSize.width) || 264);
  const desiredHeight = Math.max(160, Number(drawerSize.height) || 440);

  const width = Math.min(desiredWidth, Math.max(180, vw - margin * 2));
  const height = Math.min(desiredHeight, Math.max(160, vh - margin * 2));

  const rawLeft = (Number(triggerRect.right) || 44) + 6;
  const rawTop = Number.isFinite(Number(triggerRect.top)) ? Number(triggerRect.top) - 4 : 48;

  const left = Math.max(margin, Math.min(vw - width - margin, Math.round(rawLeft)));
  const top = Math.max(margin, Math.min(vh - height - margin, Math.round(rawTop)));

  return {
    left,
    top,
    width,
    height,
    maxHeight: Math.max(160, vh - top - margin),
    fitsViewport: left >= 0 && top >= 0 && left + width <= vw && top + height <= vh,
  };
}

/**
 * Resolves a Note-Views sub-view mode / preset selection dispatched from `#database-button` flyout.
 */
export function resolveNoteViewsFlyoutSelection(subKey = 'table') {
  const clean = String(subKey || 'table').trim();
  if (clean === 'board' || clean === 'kanban') {
    return { kind: 'mode', mode: 'board', presetId: '', groupBy: '', sortBy: '' };
  }
  if (clean === 'preset:active-projects' || clean === 'active-projects') {
    return { kind: 'preset', mode: 'board', presetId: 'active-projects', groupBy: 'project', sortBy: 'property' };
  }
  if (clean === 'preset:reading-sources' || clean === 'reading-sources') {
    return { kind: 'preset', mode: 'table', presetId: 'reading-sources', groupBy: 'status', sortBy: 'date' };
  }
  if (clean === 'group:folder' || clean === 'folder-matrix') {
    return { kind: 'dimension', mode: 'table', presetId: '', groupBy: 'folder', sortBy: 'title' };
  }
  if (clean === 'sort:date' || clean === 'timeline') {
    return { kind: 'dimension', mode: 'table', presetId: '', groupBy: '', sortBy: 'date' };
  }
  if (clean === 'sort:degree' || clean === 'hub-rank') {
    return { kind: 'dimension', mode: 'table', presetId: '', groupBy: '', sortBy: 'degree' };
  }
  return { kind: 'mode', mode: 'table', presetId: 'all-notes', groupBy: '', sortBy: 'title' };
}

/**
 * 5. `1.5px` Sharp Resize Guide Line & Double-Click Width Reset calculator.
 */
export function computeSidebarResizeMetrics(side = 'left', currentWidth = 260, deltaPx = 0) {
  const normalizedSide = side === 'right' ? 'right' : 'left';
  const spec = SIDEBAR_RESIZE_DEFAULTS[normalizedSide];
  const base = Number.isFinite(Number(currentWidth)) ? Number(currentWidth) : spec.reset;
  const signedDelta = normalizedSide === 'left' ? (Number(deltaPx) || 0) : -(Number(deltaPx) || 0);
  const clamped = Math.round(Math.max(spec.min, Math.min(spec.max, base + signedDelta)));
  return {
    side: normalizedSide,
    width: clamped,
    min: spec.min,
    max: spec.max,
    resetWidth: spec.reset,
    settingKey: spec.settingKey,
    isDefault: clamped === spec.reset,
    guideLineThicknessPx: 1.5,
    badgeLabel: `${clamped} px`,
  };
}

/**
 * 6a. In-Place Pointer Drag Reorder for `#activity-rail`, `#saved-bookmarks-list`, and starred notes.
 * Reorders `ids` by moving `draggedId` either `'before'` or `'after'` `targetId`.
 */
export function reorderListById(ids = [], draggedId = '', targetId = '', position = 'before') {
  if (!Array.isArray(ids)) return [];
  const normalized = [];
  const seen = new Set();
  for (const raw of ids) {
    const id = String(raw ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  const cleanDragged = String(draggedId ?? '').trim();
  const cleanTarget = String(targetId ?? '').trim();
  if (!cleanDragged || !cleanTarget || cleanDragged === cleanTarget) {
    return normalized;
  }
  const fromIndex = normalized.indexOf(cleanDragged);
  const targetIndex = normalized.indexOf(cleanTarget);
  if (fromIndex < 0 || targetIndex < 0) {
    return normalized;
  }
  const withoutDragged = normalized.filter(id => id !== cleanDragged);
  const newTargetIndex = withoutDragged.indexOf(cleanTarget);
  const insertAt = position === 'after' ? newTargetIndex + 1 : newTargetIndex;
  withoutDragged.splice(insertAt, 0, cleanDragged);
  return withoutDragged;
}

/**
 * Determines whether a pointer is in the upper/left half (`'before'`) or lower/right half (`'after'`) of a target item.
 */
export function resolveDropRelativePosition(targetRect = {}, pointer = {}, axis = 'vertical') {
  if (axis === 'horizontal') {
    const left = Number(targetRect.left) || 0;
    const width = Math.max(1, Number(targetRect.width) || 1);
    const clientX = Number(pointer.clientX) || 0;
    return clientX < left + width / 2 ? 'before' : 'after';
  }
  const top = Number(targetRect.top) || 0;
  const height = Math.max(1, Number(targetRect.height) || 1);
  const clientY = Number(pointer.clientY) || 0;
  return clientY < top + height / 2 ? 'before' : 'after';
}

/**
 * Orders starred note objects according to a persisted `starredNoteOrder` array of note IDs,
 * keeping any newly-starred notes in their natural order after explicitly ordered ones.
 */
export function sortStarredNotesByOrder(starredNotes = [], starredNoteOrder = []) {
  if (!Array.isArray(starredNotes)) return [];
  const orderList = Array.isArray(starredNoteOrder) ? starredNoteOrder.map(id => String(id || '').trim()).filter(Boolean) : [];
  if (!orderList.length) return [...starredNotes];
  const rank = new Map(orderList.map((id, idx) => [id, idx]));
  return [...starredNotes].sort((a, b) => {
    const ra = rank.has(a?.id) ? rank.get(a.id) : 100000;
    const rb = rank.has(b?.id) ? rank.get(b.id) : 100000;
    if (ra !== rb) return ra - rb;
    return 0;
  });
}

/**
 * 6b. FLIP (`First, Last, Invert, Play`) smooth displacement calculator.
 * Given `beforeRects` and `afterRects` (Maps or plain objects of `{ id: { left, top } }`),
 * returns the non-zero inverted `translate3d(dx, dy, 0px)` transforms to play back to `translate3d(0, 0, 0)`.
 */
export function computeFlipDeltas(beforeRects = {}, afterRects = {}, options = {}) {
  if (options.reducedMotion) return [];
  const getEntry = (source, key) => (source instanceof Map ? source.get(key) : source?.[key]);
  const keys = afterRects instanceof Map ? [...afterRects.keys()] : Object.keys(afterRects || {});
  const threshold = Math.max(0.5, Number(options.thresholdPx) || 1);
  const deltas = [];
  for (const id of keys) {
    const before = getEntry(beforeRects, id);
    const after = getEntry(afterRects, id);
    if (!before || !after) continue;
    const dx = Math.round(((Number(before.left) || 0) - (Number(after.left) || 0)) * 10) / 10;
    const dy = Math.round(((Number(before.top) || 0) - (Number(after.top) || 0)) * 10) / 10;
    if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) continue;
    deltas.push({
      id,
      dx,
      dy,
      invertTransform: `translate3d(${dx}px, ${dy}px, 0px)`,
      playTransform: 'translate3d(0px, 0px, 0px)',
    });
  }
  return deltas;
}
