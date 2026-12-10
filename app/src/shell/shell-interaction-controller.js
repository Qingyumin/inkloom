import { shortcutCommands, shortcutFor, shortcutFromEvent, commandFromEvent } from '../../../vendor/inklet/core/shortcuts.mjs';
import { interfaceThemes, themes } from './app-template.js';
import { createImeCompositionGuard, formatPoliteLiveAnnouncement } from '../../../core/ime-a11y-guard.mjs';

export function createShellInteractionController(deps) {
  const {
    find,
    getSettings,
    applySettings,
    getAppearance,
    getCodeColorScope,
    setCodeColorScope,
    getSourceEditor,
    getRichEditor,
    getActivePane,
    getWorkbench,
    getVaultTree,
    getDocking,
    getInlineCopilot,
    getRightContext,
    getUserGuide,
    getSourceLivePreview,
    setNavigationTab,
    toggleSidebar,
    toggleGlobalGraph,
    openVaultNoteById,
    closeActiveNoteTab,
    followWikiLink,
    paint,
    action,
    showError,
  } = deps;

  const imeGuard = createImeCompositionGuard({ graceWindowMs: 48 });
  let composing = false;
  let liveAnnounceSeq = 0;
  const lastDialogOpenerMap = new WeakMap();
  let lastActiveInteractiveElement = null;

  function isComposing() {
    return Boolean(composing || imeGuard.composing || getSourceEditor()?.view?.composing || getRichEditor()?.view?.composing);
  }

  function announcePolite(rawMessage, prefix = '') {
    const el = find('#sr-live-announcer');
    if (!el) return;
    const formatted = formatPoliteLiveAnnouncement(rawMessage, { prefix });
    if (!formatted) return;
    liveAnnounceSeq = (liveAnnounceSeq + 1) % 2;
    el.textContent = formatted + (liveAnnounceSeq ? '\u200b' : '');
  }

  function restoreFocusToElementOrEditor(opener) {
    if (opener instanceof HTMLElement) {
      let candidate = opener;
      if (!candidate.isConnected && candidate.id) {
        candidate = document.getElementById(candidate.id) || candidate;
      } else if (!candidate.isConnected && candidate.dataset?.activityId) {
        candidate = document.querySelector(`[data-activity-id="${CSS.escape(candidate.dataset.activityId)}"]`) || candidate;
      }
      if (
        candidate &&
        candidate !== document.body &&
        candidate.isConnected &&
        !candidate.closest('[hidden], [inert]') &&
        candidate.getClientRects().length > 0 &&
        typeof candidate.focus === 'function'
      ) {
        candidate.focus();
        return true;
      }
    }
    const settings = getSettings();
    if (!getWorkbench()?.activeTarget) {
      if (getActivePane() === 'source' && settings.source) {
        getSourceEditor()?.focus();
        return true;
      }
      if (settings.rich) {
        getRichEditor()?.focus();
        return true;
      }
      if (settings.source) {
        getSourceEditor()?.focus();
        return true;
      }
    }
    const fallbackBtn = find('#active-file-dewdrop, #sidebar-toggle');
    fallbackBtn?.focus?.();
    return false;
  }

  function rememberDialogOpener(container, opener = document.activeElement) {
    if (container && opener && opener !== document.body) lastDialogOpenerMap.set(container, opener);
  }

  function restoreFocusAfterOverlayClose(container) {
    const opener = (container && (lastDialogOpenerMap.get(container) || container.__opener)) || lastActiveInteractiveElement;
    if (container) {
      lastDialogOpenerMap.delete(container);
      delete container.__opener;
    }
    requestAnimationFrame(() => restoreFocusToElementOrEditor(opener));
  }

  function renderShortcuts(overrides) {
    find('#shortcuts-list').replaceChildren();
    find('#shortcut-error').textContent = '';
    for (const command of shortcutCommands) {
      const label = document.createElement('label');
      label.className = 'shortcut-row';
      const name = document.createElement('span');
      name.textContent = command.label;
      const input = document.createElement('input');
      input.className = 'hotkey-input';
      input.readOnly = true;
      input.dataset.shortcutCommand = command.id;
      input.value = shortcutFor(command, overrides);
      input.onkeydown = event => {
        if (event.key === 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') { input.blur(); return; }
        const next = ['Backspace', 'Delete'].includes(event.key) ? '' : shortcutFromEvent(event);
        if (next !== null && next !== undefined) input.value = next;
      };
      label.append(name, input);
      find('#shortcuts-list').append(label);
    }
  }

  function syncInterfaceTheme(nextTheme) {
    if (!interfaceThemes[nextTheme]) return;
    const settings = getSettings();
    const appearance = getAppearance();
    if (appearance) {
      appearance.preview = null;
      settings.appearance = { ...appearance.savedConfig(), activeTheme: null };
    }
    settings.interfaceTheme = nextTheme;
    const nextInfo = interfaceThemes[nextTheme];
    const leftInfo = themes[settings.leftTheme] || themes.white;
    const rightInfo = themes[settings.rightTheme] || themes.white;
    if (nextInfo.family === 'dark') {
      if (leftInfo.family !== 'dark') settings.leftTheme = themes[nextTheme] ? nextTheme : 'graphite';
      if (rightInfo.family !== 'dark') settings.rightTheme = themes[nextTheme] ? nextTheme : 'graphite';
    } else if (nextTheme === 'parchment') {
      settings.leftTheme = 'warm';
      settings.rightTheme = 'cream';
    } else if (nextTheme === 'porcelain') {
      settings.leftTheme = 'sage';
      settings.rightTheme = 'white';
    } else if (nextTheme === 'neutral') {
      settings.leftTheme = 'ink';
      settings.rightTheme = 'white';
    } else {
      if (leftInfo.family === 'dark') settings.leftTheme = 'ink';
      if (rightInfo.family === 'dark') settings.rightTheme = 'white';
    }
    applySettings();
  }

  function bindGlobalEvents() {
    document.addEventListener('click', event => {
      const vaultTree = getVaultTree();
      const rightContext = getRightContext();
      const inlineCopilot = getInlineCopilot();
      const workbench = getWorkbench();
      const settings = getSettings();
      const appearance = getAppearance();
      if (!event.target.closest('#vault-tree-context-menu')) vaultTree?.hideTreeContextMenu();
      const interfaceTheme = event.target.closest('button[data-interface-theme]');
      if (interfaceTheme) { syncInterfaceTheme(interfaceTheme.dataset.interfaceTheme); return; }
      const theme = event.target.closest('[data-theme]');
      if (theme) {
        if (appearance) { appearance.preview = null; settings.appearance = { ...appearance.savedConfig(), activeTheme: null }; }
        settings[theme.dataset.themeSide] = theme.dataset.theme;
        applySettings();
        return;
      }
      const tab = event.target.closest('[data-tab]');
      if (tab) { setNavigationTab(tab.dataset.tab); return; }
      const ctxTab = event.target.closest('[data-context-tab]');
      if (ctxTab) { rightContext?.setContextTab(ctxTab.dataset.contextTab); return; }
      const blTab = event.target.closest('[data-backlinks-tab]');
      if (blTab) { rightContext?.setBacklinksDrawerTab(blTab.dataset.backlinksTab); return; }
      const treeVaultNoteBtn = event.target.closest('#vault-tree-list [data-vault-note-id]');
      if (treeVaultNoteBtn) {
        vaultTree?.handleTreeNoteRowClick(treeVaultNoteBtn.dataset.vaultNoteId, event);
        return;
      }
      if (vaultTree?.handleBatchBarClick(event)) return;
      const vaultNoteBtn = event.target.closest('[data-vault-note-id]');
      if (vaultNoteBtn) {
        openVaultNoteById(vaultNoteBtn.dataset.vaultNoteId).catch(showError);
        return;
      }
      const dewdropNoteBtn = event.target.closest('[data-dewdrop-note-id]');
      if (dewdropNoteBtn) {
        const cornerMenu = find('#corner-overflow-menu');
        const cornerFold = find('#corner-fold-dewdrop');
        if (cornerMenu) cornerMenu.hidden = true;
        if (cornerFold) cornerFold.setAttribute('aria-expanded', 'false');
        workbench?.closeView();
        openVaultNoteById(dewdropNoteBtn.dataset.dewdropNoteId).catch(showError);
        return;
      }
      if (event.target.closest('#active-dewdrop-close')) {
        event.stopPropagation();
        closeActiveNoteTab().catch(showError);
        return;
      }
      if (event.target.closest('#active-file-dewdrop')) {
        workbench?.closeView();
        return;
      }
      const cornerFoldBtn = event.target.closest('#corner-fold-dewdrop');
      if (cornerFoldBtn) {
        const cornerMenu = find('#corner-overflow-menu');
        if (cornerMenu) {
          const nextOpen = cornerMenu.hidden;
          cornerMenu.hidden = !nextOpen;
          cornerFoldBtn.setAttribute('aria-expanded', String(nextOpen));
        }
        return;
      }
      const rightDewBtn = event.target.closest('[data-right-dewdrop]');
      if (rightDewBtn) {
        const targetTab = rightDewBtn.dataset.rightDewdrop;
        if (document.body.classList.contains('hide-context-sidebar')) toggleSidebar('right');
        rightContext?.setContextTab(targetTab);
        return;
      }
      if (event.target.closest('#context-sidebar-close-btn')) {
        toggleSidebar('right', false);
        return;
      }
      const tagBtn = event.target.closest('[data-tag-filter]');
      if (tagBtn) {
        const parentMenu = tagBtn.closest('details.ux-popover-menu');
        if (parentMenu) parentMenu.open = false;
        vaultTree?.filterByTag(tagBtn.dataset.tagFilter);
        return;
      }
      const jumpBtn = event.target.closest('[data-jump-note-id]');
      if (jumpBtn) {
        openVaultNoteById(jumpBtn.dataset.jumpNoteId, '', Number(jumpBtn.dataset.jumpOffset)).catch(showError);
        return;
      }
      const followBtn = event.target.closest('[data-follow-target]');
      if (followBtn) {
        followWikiLink({
          target: followBtn.dataset.followTarget,
          heading: followBtn.dataset.followHeading,
          ghost: followBtn.dataset.followGhost === 'true',
        }).catch(showError);
        return;
      }
      const mentionBtn = event.target.closest('[data-convert-mention-index]');
      if (mentionBtn) {
        rightContext?.convertUnlinkedMentionToWikiLink(Number(mentionBtn.dataset.convertMentionIndex)).catch(showError);
        return;
      }
      const inlineAiBtn = event.target.closest('[data-inline-ai-action]');
      if (inlineAiBtn) {
        inlineCopilot?.openInlineAiPopover(inlineAiBtn.dataset.inlineAiAction, inlineAiBtn).catch(showError);
        return;
      }
      const color = event.target.closest('[data-color]');
      if (color) { paint(color.dataset.color); return; }
      const actionButton = event.target.closest('[data-action]');
      if (actionButton) {
        find('#file-menu').open = false;
        const parentPopMenu = actionButton.closest('details.ux-popover-menu');
        if (parentPopMenu) parentPopMenu.open = false;
        action(actionButton.dataset.action).catch(showError);
      }
    });

    document.addEventListener('toggle', event => {
      const popMenu = event.target?.closest?.('details.ux-popover-menu');
      if (popMenu === event.target) {
        popMenu.querySelector(':scope > summary')?.setAttribute('aria-expanded', String(popMenu.open));
      }
    }, true);

    document.addEventListener('focusin', event => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.closest('dialog, .inline-copilot-popover, #wikilink-popover')) {
        lastActiveInteractiveElement = target;
      }
    });

    document.addEventListener('close', event => {
      const dlg = event.target;
      if (dlg instanceof HTMLDialogElement) restoreFocusAfterOverlayClose(dlg);
    }, true);

    document.addEventListener('keydown', event => {
      if (imeGuard.shouldSuppressKeydown(event)) return;
      const activeTabEl = event.target?.closest?.('[role="tab"]');
      if (activeTabEl && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const tablist = activeTabEl.closest('[role="tablist"]');
        if (tablist) {
          const isVertical = tablist.getAttribute('aria-orientation') === 'vertical' || tablist.classList.contains('ai-subnav-sidebar') || tablist.classList.contains('is-vertical-list');
          const prevKey = isVertical ? 'ArrowUp' : 'ArrowLeft';
          const nextKey = isVertical ? 'ArrowDown' : 'ArrowRight';
          if ([prevKey, nextKey, 'Home', 'End'].includes(event.key)) {
            for (const fold of tablist.querySelectorAll('details.ai-subnav-fold:not([open])')) fold.open = true;
            const tabs = [...tablist.querySelectorAll('[role="tab"]:not([disabled])')].filter(el => el.closest('[role="tablist"]') === tablist && !el.hidden);
            if (tabs.length > 1) {
              event.preventDefault();
              event.stopPropagation();
              const currentIdx = Math.max(0, tabs.indexOf(activeTabEl));
              const nextIdx = event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : (currentIdx + (event.key === nextKey ? 1 : -1) + tabs.length) % tabs.length;
              const nextTab = tabs[nextIdx];
              if (nextTab) {
                for (const peer of tabs) peer.tabIndex = peer === nextTab ? 0 : -1;
                nextTab.focus();
                nextTab.click();
              }
              return;
            }
          }
        }
      }
      const popMenu = event.target?.closest?.('details.ux-popover-menu');
      if (!popMenu) return;
      if (event.key === 'Escape' && popMenu.open) {
        event.preventDefault();
        event.stopPropagation();
        popMenu.open = false;
        popMenu.querySelector(':scope > summary')?.focus();
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && !event.target.closest('input, textarea, select')) {
        event.preventDefault();
        event.stopPropagation();
        popMenu.open = true;
        const items = [...popMenu.querySelectorAll('.ux-popover-panel button:not([disabled]), .ux-popover-panel [role="menuitem"]')];
        if (!items.length) return;
        const current = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : current < 0 ? 0 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    });

    const fileMenu = find('#file-menu');
    fileMenu.addEventListener('toggle', () => find('#file-menu-button').setAttribute('aria-expanded', String(fileMenu.open)));
    fileMenu.addEventListener('keydown', event => {
      if (imeGuard.shouldSuppressKeydown(event)) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') { fileMenu.open = false; find('#file-menu-button').focus(); return; }
      fileMenu.open = true;
      const items = [...fileMenu.querySelectorAll('.shell-menu-content button')];
      const current = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : current < 0 ? 0 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    });

    document.addEventListener('click', event => {
      for (const popMenu of document.querySelectorAll('details.ux-popover-menu[open]')) {
        if (!popMenu.contains(event.target)) popMenu.open = false;
      }
    });

    document.addEventListener('pointerdown', event => {
      if (!fileMenu.contains(event.target)) fileMenu.open = false;
      if (!event.target.closest('#corner-fold-wrap')) {
        const cornerMenu = find('#corner-overflow-menu');
        const cornerFold = find('#corner-fold-dewdrop');
        if (cornerMenu && !cornerMenu.hidden) {
          cornerMenu.hidden = true;
          cornerFold?.setAttribute('aria-expanded', 'false');
        }
      }
    });

    document.addEventListener('keydown', event => {
      if (event.target.closest('.hotkey-input, #whiteboard-stage') || imeGuard.shouldSuppressKeydown(event)) return;
      if (getInlineCopilot()?.handleAutocompleteKeydown(event)) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        getDocking()?.openQuickSwitcher();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'g') {
        event.preventDefault();
        toggleGlobalGraph();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        action('focus').catch(showError);
        return;
      }
      if (event.key === 'F1') {
        event.preventDefault();
        getUserGuide()?.open();
        return;
      }
      if (event.target.closest('dialog, input, textarea, select') || imeGuard.shouldSuppressKeydown(event)) return;
      const command = commandFromEvent(event, getSettings().shortcuts || {});
      if (command) {
        event.preventDefault();
        event.stopPropagation();
        action(command).catch(showError);
      }
    }, true);

    find('#interface-family-input').addEventListener('change', event => {
      const nextTheme = Object.keys(interfaceThemes).find(key => interfaceThemes[key].family === event.target.value);
      if (nextTheme) syncInterfaceTheme(nextTheme);
    });
    for (const input of document.querySelectorAll('[data-paper-family]')) {
      input.addEventListener('change', event => {
        const settings = getSettings();
        const appearance = getAppearance();
        if (appearance) { appearance.preview = null; settings.appearance = { ...appearance.savedConfig(), activeTheme: null }; }
        settings[input.dataset.paperFamily] = Object.keys(themes).find(key => themes[key].family === event.target.value);
        applySettings();
      });
    }
    find('#font-input').addEventListener('input', event => { getSettings().fontSize = Number(event.target.value); applySettings(); });
    find('#outline-side-input').addEventListener('change', event => { getSettings().outlineSide = event.target.value; applySettings(); });
    find('#reading-font-input').addEventListener('change', event => { getSettings().readingFont = event.target.value; applySettings(); });
    find('#line-height-input').addEventListener('input', event => { getSettings().lineHeight = Number(event.target.value); applySettings(); });
    find('#paragraph-gap-input').addEventListener('input', event => { getSettings().paragraphGap = Number(event.target.value); applySettings(); });
    find('#reading-width-input').addEventListener('input', event => { getSettings().readingWidth = Number(event.target.value); applySettings(); });
    find('#paper-input').addEventListener('change', event => { getSettings().paperTexture = event.target.checked; applySettings(); });
    find('#opacity-input').addEventListener('input', event => { getSettings().opacity = Number(event.target.value) / 100; applySettings(); });
    find('#sync-input').addEventListener('change', event => { getSettings().syncScroll = event.target.checked; applySettings(); });
    find('#restore-reading-input').addEventListener('change', event => { getSettings().restoreReadingPosition = event.target.checked; applySettings(); });
    find('#search-results-input').addEventListener('change', event => { getSettings().searchResults = event.target.checked; applySettings(); });
    find('#ctrl-wheel-input').addEventListener('change', event => { getSettings().ctrlWheelZoom = event.target.checked; applySettings(); });
    find('#compress-input').addEventListener('change', event => { getSettings().compress = event.target.checked; applySettings(); });
    find('#embed-images-input').addEventListener('change', event => {
      const settings = getSettings();
      const enabled = event.target.checked;
      event.target.checked = settings.embedImages;
      if (enabled && !settings.embedImages) { find('#embed-warning-dialog').returnValue = ''; find('#embed-warning-dialog').showModal(); }
      else { settings.embedImages = false; applySettings(); }
    });
    find('#embed-warning-dialog').addEventListener('close', () => { if (find('#embed-warning-dialog').returnValue === 'enable') getSettings().embedImages = true; applySettings(); });
    find('#code-color-language').addEventListener('change', event => { setCodeColorScope(event.target.value); applySettings(false); });
    for (const input of document.querySelectorAll('[data-code-color]')) {
      input.addEventListener('input', () => {
        const settings = getSettings();
        const scope = getCodeColorScope();
        settings.codeColors = { ...settings.codeColors, [scope]: { ...settings.codeColors?.[scope], [input.dataset.codeColor]: input.value } };
        applySettings();
      });
    }
    find('#workspace').addEventListener('wheel', event => {
      if (event.ctrlKey && event.deltaY && getSettings().ctrlWheelZoom !== false) {
        event.preventDefault();
        action(event.deltaY < 0 ? 'zoom-in' : 'zoom-out').catch(showError);
      }
    }, { passive: false });

    find('#splitter').addEventListener('pointerdown', event => {
      event.preventDefault();
      const splitter = event.currentTarget;
      splitter.setPointerCapture(event.pointerId);
      const move = pointer => {
        const bounds = find('#workspace').getBoundingClientRect();
        const ratio = Math.max(0.25, Math.min(0.75, (pointer.clientX - bounds.left) / bounds.width));
        find('#workspace').style.setProperty('--split', ratio * 100 + '%');
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', () => splitter.removeEventListener('pointermove', move), { once: true });
    });

    document.addEventListener('compositionstart', event => {
      composing = true;
      imeGuard.onCompositionStart(event);
    }, true);
    document.addEventListener('compositionupdate', event => {
      composing = true;
      imeGuard.onCompositionUpdate(event);
    }, true);
    document.addEventListener('compositionend', event => {
      composing = false;
      imeGuard.onCompositionEnd(event);
      Promise.resolve().then(() => {
        if (!composing) {
          imeGuard.flushDeferred();
          getRichEditor()?.flush();
          getSourceLivePreview()?.refresh();
        }
      });
    }, true);
  }

  return {
    imeGuard,
    isComposing,
    announcePolite,
    rememberDialogOpener,
    restoreFocusAfterOverlayClose,
    renderShortcuts,
    syncInterfaceTheme,
    bindGlobalEvents,
  };
}
