import {
  computeSlidingCapsuleMetrics,
  computeSidebarDampedTransitionState,
  computeQuickPeekBounds,
  computeSidebarResizeMetrics,
} from '../../../core/sidebar-micro-interactions.mjs';
import { normalizeSavedBookmarks } from '../../../core/in-place-copilot.mjs';

export function createSidebarMotionController(ctx) {
  const find = selector => document.querySelector(selector);
  let navTabsCapsule = null;
  let sidebarTransitionTimer = null;
  let quickPeekHideTimer = null;

  const quickPeekSensor = document.createElement('div');
  quickPeekSensor.className = 'sidebar-quick-peek-sensor';
  quickPeekSensor.id = 'sidebar-quick-peek-sensor';
  quickPeekSensor.setAttribute('aria-hidden', 'true');
  const quickPeekDrawer = document.createElement('aside');
  quickPeekDrawer.className = 'sidebar-quick-peek-drawer';
  quickPeekDrawer.id = 'sidebar-quick-peek-drawer';
  quickPeekDrawer.setAttribute('role', 'region');
  quickPeekDrawer.setAttribute('aria-label', '收起侧栏悬停快览抽屉');
  quickPeekDrawer.hidden = true;
  find('#app')?.append(quickPeekSensor, quickPeekDrawer);

  function syncNavTabsCapsule() {
    const navTabsEl = find('#document-sidebar .nav-tabs');
    if (!navTabsEl) return;
    if (!navTabsCapsule) {
      navTabsCapsule = document.createElement('span');
      navTabsCapsule.className = 'sliding-active-capsule';
      navTabsCapsule.id = 'nav-tabs-active-capsule';
      navTabsCapsule.setAttribute('aria-hidden', 'true');
      navTabsCapsule.dataset.visible = 'false';
      navTabsEl.prepend(navTabsCapsule);
    }
    const activeBtn = navTabsEl.querySelector('button[aria-selected="true"]');
    const metrics = computeSlidingCapsuleMetrics(
      navTabsEl.getBoundingClientRect(),
      activeBtn?.getBoundingClientRect() || null,
      { scrollLeft: navTabsEl.scrollLeft, scrollTop: navTabsEl.scrollTop },
    );
    navTabsCapsule.dataset.visible = String(metrics.visible);
    navTabsCapsule.dataset.tx = String(metrics.tx);
    navTabsCapsule.dataset.ty = String(metrics.ty);
    if (metrics.visible) {
      navTabsCapsule.style.width = `${metrics.width}px`;
      navTabsCapsule.style.height = `${metrics.height}px`;
      navTabsCapsule.style.transform = metrics.transform;
    }
  }

  function triggerSidebarDampedTransition(side, visible) {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const state = computeSidebarDampedTransitionState(side, visible, { reducedMotion });
    const sidebarEl = find(side === 'right' ? '#context-sidebar' : '#document-sidebar');
    clearTimeout(sidebarTransitionTimer);
    document.body.dataset.sidebarLastTransitionSide = state.side;
    document.body.dataset.sidebarLastTransitionDurationMs = String(state.durationMs);
    if (sidebarEl) {
      sidebarEl.dataset.dampedDurationMs = String(state.durationMs);
      sidebarEl.dataset.dampedVisible = String(state.visible);
    }
    if (!state.guardActive) {
      document.body.classList.remove(state.bodyTransitionClass);
      delete document.body.dataset.sidebarTransitioning;
      window.dispatchEvent(new CustomEvent('inkloom:sidebar-transition-end', { detail: state }));
      return;
    }
    document.body.classList.add(state.bodyTransitionClass);
    document.body.dataset.sidebarTransitioning = state.bodySideAttr;
    if (sidebarEl && state.visible) {
      sidebarEl.style.transform = state.startTransform;
      sidebarEl.style.opacity = '0.88';
      void sidebarEl.offsetHeight;
      requestAnimationFrame(() => {
        sidebarEl.style.transform = state.endTransform;
        sidebarEl.style.opacity = '1';
      });
    }
    const finishTransition = () => {
      clearTimeout(sidebarTransitionTimer);
      document.body.classList.remove(state.bodyTransitionClass);
      delete document.body.dataset.sidebarTransitioning;
      if (sidebarEl) {
        sidebarEl.style.transform = '';
        sidebarEl.style.opacity = '';
      }
      window.dispatchEvent(new CustomEvent('inkloom:sidebar-transition-end', { detail: state }));
    };
    sidebarEl?.addEventListener('transitionend', finishTransition, { once: true });
    sidebarTransitionTimer = setTimeout(finishTransition, state.durationMs + 24);
  }

  function hideQuickPeekImmediate() {
    clearTimeout(quickPeekHideTimer);
    quickPeekDrawer.hidden = true;
  }

  function scheduleHideQuickPeekDrawer() {
    clearTimeout(quickPeekHideTimer);
    quickPeekHideTimer = setTimeout(() => {
      quickPeekDrawer.hidden = true;
    }, 180);
  }

  function openQuickPeekDrawer(mode = 'vault', triggerRect = null) {
    const settings = ctx.getSettings();
    if (!document.body.classList.contains('hide-sidebar') || settings.focus) return;
    clearTimeout(quickPeekHideTimer);
    const effectiveMode = ['vault', 'tags', 'starred', 'outline'].includes(mode) ? mode : 'vault';
    const rect = triggerRect || quickPeekSensor.getBoundingClientRect() || { left: 40, right: 44, top: 64 };
    const bounds = computeQuickPeekBounds(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      { width: 264, height: 380, margin: 10 },
    );
    quickPeekDrawer.style.left = `${bounds.left}px`;
    quickPeekDrawer.style.top = `${bounds.top}px`;
    quickPeekDrawer.style.width = `${bounds.width}px`;
    quickPeekDrawer.style.maxHeight = `${bounds.maxHeight}px`;
    quickPeekDrawer.dataset.peekMode = effectiveMode;
    quickPeekDrawer.dataset.fitsViewport = String(bounds.fitsViewport);
    quickPeekDrawer.replaceChildren();

    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const head = document.createElement('div');
    head.className = 'sidebar-quick-peek-head';
    const titles = {
      vault: `知识库快览 (${vaultGraph?.notes?.length || 0})`,
      tags: `标签快览 (${vaultGraph?.stats?.totalTags || 0})`,
      starred: '星标与书签快览',
      outline: '当前章节大纲快览',
    };
    const titleEl = document.createElement('strong');
    titleEl.textContent = titles[effectiveMode] || titles.vault;
    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'small-command';
    expandBtn.id = 'quick-peek-pin-expand-btn';
    expandBtn.textContent = '固定展开';
    expandBtn.onclick = () => {
      hideQuickPeekImmediate();
      ctx.toggleSidebar('left', true);
      ctx.setNavigationTab(effectiveMode);
    };
    head.append(titleEl, expandBtn);

    const list = document.createElement('div');
    list.className = 'sidebar-quick-peek-list';
    list.id = 'sidebar-quick-peek-list';

    if (effectiveMode === 'tags') {
      const tags = [...(vaultGraph?.tagCounts?.entries() || [])].slice(0, 24);
      for (const [tag, count] of tags) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-quick-peek-item';
        btn.dataset.peekTag = tag;
        btn.innerHTML = `<span>#${tag}</span><small>${count}</small>`;
        btn.onclick = () => {
          hideQuickPeekImmediate();
          ctx.toggleSidebar('left', true);
          ctx.filterByTag(tag);
        };
        list.append(btn);
      }
    } else if (effectiveMode === 'starred') {
      const bookmarks = normalizeSavedBookmarks(settings.savedBookmarks || []);
      for (const bm of bookmarks.slice(0, 10)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-quick-peek-item';
        btn.dataset.peekBookmarkId = bm.id;
        btn.innerHTML = `<span>🔖 ${bm.label}</span><small>书签</small>`;
        btn.onclick = () => {
          hideQuickPeekImmediate();
          if (bm.kind === 'tag-filter') {
            ctx.toggleSidebar('left', true);
            ctx.filterByTag(bm.target);
          } else {
            ctx.openVaultNoteById(bm.target, bm.heading || '').catch(ctx.showError);
          }
        };
        list.append(btn);
      }
      for (const note of (vaultGraph?.notes || []).filter(n => n.starred).slice(0, 14)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-quick-peek-item' + (note.id === activeNoteIdentity ? ' is-active' : '');
        btn.dataset.peekNoteId = note.id;
        btn.innerHTML = `<span>★ ${note.cleanTitle}</span><small>${note.folder || '根目录'}</small>`;
        btn.onclick = () => {
          hideQuickPeekImmediate();
          ctx.openVaultNoteById(note.id).catch(ctx.showError);
        };
        list.append(btn);
      }
    } else if (effectiveMode === 'outline') {
      const items = ctx.getOutlineItems().slice(0, 24);
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-quick-peek-item';
        btn.innerHTML = `<span>${'· '.repeat(Math.max(0, item.level - 1))}${item.text}</span><small>H${item.level}</small>`;
        btn.onclick = () => {
          hideQuickPeekImmediate();
          ctx.scrollToHeadingText(item.text);
        };
        list.append(btn);
      }
    } else {
      for (const note of (vaultGraph?.notes || []).slice(0, 24)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-quick-peek-item' + (note.id === activeNoteIdentity ? ' is-active' : '');
        btn.dataset.peekNoteId = note.id;
        btn.innerHTML = `<span>${note.cleanTitle}</span><small>${note.folder || '根目录'}</small>`;
        btn.onclick = () => {
          hideQuickPeekImmediate();
          ctx.openVaultNoteById(note.id).catch(ctx.showError);
        };
        list.append(btn);
      }
    }

    quickPeekDrawer.append(head, list);
    quickPeekDrawer.hidden = false;
  }

  quickPeekSensor.addEventListener('mouseenter', () => openQuickPeekDrawer(ctx.getNavigationTab() || 'vault'));
  quickPeekSensor.addEventListener('mouseleave', scheduleHideQuickPeekDrawer);
  quickPeekDrawer.addEventListener('mouseenter', () => clearTimeout(quickPeekHideTimer));
  quickPeekDrawer.addEventListener('mouseleave', scheduleHideQuickPeekDrawer);
  window.__inkloomOpenQuickPeekDrawer = openQuickPeekDrawer;
  window.__inkloomScheduleHideQuickPeekDrawer = scheduleHideQuickPeekDrawer;

  function applySidebarWidths() {
    const settings = ctx.getSettings();
    const app = find('#app');
    const leftWidth = Math.max(180, Math.min(520, Number(settings.navigationWidth) || 260));
    const rightWidth = Math.max(210, Math.min(480, Number(settings.contextWidth) || 272));
    const available = Math.max(440, find('.app-body').clientWidth - 360);
    const ratio = !ctx.isCompactViewport() && ctx.sidebarVisible('left') && ctx.sidebarVisible('right')
      ? Math.min(1, available / (leftWidth + rightWidth)) : 1;
    app.style.setProperty('--sidebar-width', Math.round(leftWidth * ratio) + 'px');
    app.style.setProperty('--context-sidebar-width', Math.round(rightWidth * ratio) + 'px');
    for (const [id, side, width, minimum, maximum] of [['sidebar-resizer', 'left', leftWidth, 180, 520], ['context-sidebar-resizer', 'right', rightWidth, 210, 480]]) {
      const handle = find('#' + id);
      const metrics = computeSidebarResizeMetrics(side, width, 0);
      handle.dataset.guideLinePx = String(metrics.guideLineThicknessPx);
      handle.dataset.resetWidth = String(metrics.resetWidth);
      handle.setAttribute('aria-valuemin', String(minimum));
      handle.setAttribute('aria-valuemax', String(maximum));
      handle.setAttribute('aria-valuenow', String(width));
      const badge = handle.querySelector('.sidebar-resize-badge');
      if (badge) badge.textContent = metrics.badgeLabel;
    }
    syncNavTabsCapsule();
  }

  function bindResizerEvents() {
    for (const [id, side, setting, defaultWidth, minimum, maximum] of [
      ['sidebar-resizer', 'left', 'navigationWidth', 260, 180, 520],
      ['context-sidebar-resizer', 'right', 'contextWidth', 272, 210, 480],
    ]) {
      const handle = find('#' + id);
      const badge = document.createElement('span');
      badge.className = 'sidebar-resize-badge';
      badge.id = `${id}-badge`;
      badge.hidden = true;
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = `${defaultWidth} px`;
      handle.append(badge);
      let drag = null;
      const setWidth = width => {
        const settings = ctx.getSettings();
        settings[setting] = Math.round(Math.max(minimum, Math.min(maximum, width)));
        applySidebarWidths();
      };
      const persist = () => ctx.persistSettings();
      handle.title = '拖动调整宽度（1.5px 精密导轨）；双击恢复默认宽度；方向键微调';
      handle.addEventListener('focus', () => { badge.hidden = false; });
      handle.addEventListener('blur', () => { if (!drag) badge.hidden = true; });
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0 || ctx.isCompactViewport()) return;
        event.preventDefault();
        const panel = handle.parentElement.getBoundingClientRect();
        const center = find('.main-area').getBoundingClientRect();
        drag = { x: event.clientX, width: panel.width, direction: panel.left < center.left ? 1 : -1 };
        try { handle.setPointerCapture(event.pointerId); } catch {}
        handle.classList.add('is-resizing');
        badge.hidden = false;
        document.body.classList.add('resizing-sidebar');
      });
      window.addEventListener('pointermove', event => {
        if (drag) setWidth(drag.width + (event.clientX - drag.x) * drag.direction);
      });
      window.addEventListener('pointerup', event => {
        if (!drag) return;
        drag = null;
        try { if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); } catch {}
        handle.classList.remove('is-resizing');
        if (document.activeElement !== handle) badge.hidden = true;
        document.body.classList.remove('resizing-sidebar');
        void persist();
      });
      handle.addEventListener('lostpointercapture', () => {
        drag = null;
        handle.classList.remove('is-resizing');
        if (document.activeElement !== handle) badge.hidden = true;
        document.body.classList.remove('resizing-sidebar');
      });
      handle.addEventListener('dblclick', () => {
        setWidth(defaultWidth);
        handle.dataset.lastResetAt = String(Date.now());
        void persist();
        ctx.toast(`${side === 'left' ? '左侧导航栏' : '右侧脉络栏'}已恢复默认宽度 ${defaultWidth} px`);
      });
      handle.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
        event.preventDefault();
        const panel = handle.parentElement.getBoundingClientRect();
        const direction = panel.left < find('.main-area').getBoundingClientRect().left ? 1 : -1;
        setWidth(event.key === 'Home' ? defaultWidth : panel.width + (event.key === 'ArrowRight' ? 1 : -1) * direction * (event.shiftKey ? 40 : 10));
        void persist();
      });
    }
    window.addEventListener('resize', applySidebarWidths);
  }

  return {
    syncNavTabsCapsule,
    triggerSidebarDampedTransition,
    hideQuickPeekImmediate,
    applySidebarWidths,
    bindResizerEvents,
  };
}
