import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SIDEBAR_DAMPED_DURATION_MS,
  SIDEBAR_RESIZE_DEFAULTS,
  computeSlidingCapsuleMetrics,
  computeSidebarDampedTransitionState,
  computeAccordionDisclosureState,
  computeQuickPeekBounds,
  resolveNoteViewsFlyoutSelection,
  computeSidebarResizeMetrics,
  reorderListById,
  resolveDropRelativePosition,
  sortStarredNotesByOrder,
  computeFlipDeltas,
} from './sidebar-micro-interactions.mjs';

test('UX-500 1: computeSlidingCapsuleMetrics calculates GPU translate3d offsets and dimensions', () => {
  const container = { left: 10, top: 40, width: 44, height: 480 };
  const activeItem = { left: 14, top: 124, width: 34, height: 34 };
  const metrics = computeSlidingCapsuleMetrics(container, activeItem);
  assert.equal(metrics.visible, true);
  assert.equal(metrics.tx, 4);
  assert.equal(metrics.ty, 84);
  assert.equal(metrics.width, 34);
  assert.equal(metrics.height, 34);
  assert.equal(metrics.transform, 'translate3d(4px, 84px, 0px)');

  const empty = computeSlidingCapsuleMetrics(null, activeItem);
  assert.equal(empty.visible, false);
  assert.equal(empty.transform, 'translate3d(0px, 0px, 0px)');
});

test('UX-500 2: computeSidebarDampedTransitionState provides 180ms canvas guard and respects reduced motion', () => {
  const expandLeft = computeSidebarDampedTransitionState('left', true);
  assert.equal(expandLeft.durationMs, SIDEBAR_DAMPED_DURATION_MS);
  assert.equal(expandLeft.guardActive, true);
  assert.equal(expandLeft.bodyTransitionClass, 'sidebar-transitioning');
  assert.equal(expandLeft.startTransform, 'translate3d(-10px, 0px, 0px)');
  assert.equal(expandLeft.endTransform, 'translate3d(0px, 0px, 0px)');

  const collapseRightReduced = computeSidebarDampedTransitionState('right', false, { reducedMotion: true });
  assert.equal(collapseRightReduced.durationMs, 0);
  assert.equal(collapseRightReduced.guardActive, false);
});

test('UX-500 3: computeAccordionDisclosureState maps 0fr -> 1fr grid-template-rows', () => {
  const openState = computeAccordionDisclosureState(true);
  assert.equal(openState.gridTemplateRows, '1fr');
  assert.equal(openState.opacity, 1);
  assert.equal(openState.ariaExpanded, 'true');

  const closedState = computeAccordionDisclosureState(false);
  assert.equal(closedState.gridTemplateRows, '0fr');
  assert.equal(closedState.opacity, 0);
  assert.equal(closedState.ariaExpanded, 'false');
});

test('UX-500 4: computeQuickPeekBounds clamps floating drawer inside viewport with zero overflow', () => {
  const bounds = computeQuickPeekBounds(
    { left: 6, right: 42, top: 680 },
    { width: 1280, height: 760 },
    { width: 268, height: 420, margin: 10 },
  );
  assert.equal(bounds.fitsViewport, true);
  assert.equal(bounds.left, 48);
  assert.ok(bounds.top + bounds.height <= 750);

  const selection = resolveNoteViewsFlyoutSelection('board');
  assert.equal(selection.mode, 'board');
  const presetSel = resolveNoteViewsFlyoutSelection('preset:active-projects');
  assert.equal(presetSel.presetId, 'active-projects');
  assert.equal(presetSel.mode, 'board');
});

test('UX-500 5: computeSidebarResizeMetrics enforces min/max bounds, 1.5px guide line and reset width', () => {
  const left = computeSidebarResizeMetrics('left', 260, 80);
  assert.equal(left.width, 340);
  assert.equal(left.resetWidth, SIDEBAR_RESIZE_DEFAULTS.left.reset);
  assert.equal(left.guideLineThicknessPx, 1.5);
  assert.equal(left.badgeLabel, '340 px');

  const rightClamped = computeSidebarResizeMetrics('right', 272, 200);
  assert.equal(rightClamped.width, SIDEBAR_RESIZE_DEFAULTS.right.min);
});

test('UX-500 6: reorderListById, sortStarredNotesByOrder and computeFlipDeltas handle in-place drag & FLIP', () => {
  const initial = ['vault-view', 'tags-view', 'starred-view', 'outline-view'];
  const movedAfter = reorderListById(initial, 'vault-view', 'starred-view', 'after');
  assert.deepEqual(movedAfter, ['tags-view', 'starred-view', 'vault-view', 'outline-view']);

  const movedBefore = reorderListById(movedAfter, 'outline-view', 'tags-view', 'before');
  assert.deepEqual(movedBefore, ['outline-view', 'tags-view', 'starred-view', 'vault-view']);

  assert.equal(resolveDropRelativePosition({ top: 100, height: 40 }, { clientY: 110 }), 'before');
  assert.equal(resolveDropRelativePosition({ top: 100, height: 40 }, { clientY: 130 }), 'after');

  const sortedStars = sortStarredNotesByOrder(
    [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
    ['n3', 'n1'],
  );
  assert.deepEqual(sortedStars.map(n => n.id), ['n3', 'n1', 'n2']);

  const deltas = computeFlipDeltas(
    { a: { left: 10, top: 20 }, b: { left: 10, top: 60 } },
    { a: { left: 10, top: 60 }, b: { left: 10, top: 20 } },
  );
  assert.equal(deltas.length, 2);
  assert.equal(deltas[0].id, 'a');
  assert.equal(deltas[0].invertTransform, 'translate3d(0px, -40px, 0px)');
  assert.equal(computeFlipDeltas({ a: { left: 10, top: 20 } }, { a: { left: 10, top: 60 } }, { reducedMotion: true }).length, 0);
});
