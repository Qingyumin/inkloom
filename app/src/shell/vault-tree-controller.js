import {
  ChevronDown, ChevronRight, FolderOpen, FolderClosed, ChevronsDownUp, ChevronsUpDown,
  FileText, ArrowUpRight, FilePlus2, FolderPlus, FolderTree, TextCursorInput, Columns2, Trash2, ListTree, BookOpen,
} from 'lucide';
import { createLucideElement, escapeHtml } from './app-template.js';
import { planVaultDelete } from '../../../core/vault-graph.mjs';
import {
  buildVaultTree,
  flattenVaultTree,
  collectDescendantFolderPaths,
  applyRecursiveFolderExpansion,
} from '../../../core/vault-tree.mjs';
import { resolveShiftRangeIds } from '../../../core/database-query.mjs';
import { compileFolderManuscriptBinder } from '../../../core/research-notes.mjs';
import {
  SMART_NOTE_TEMPLATES,
  renderSmartTemplate,
  normalizeSavedBookmarks,
  upsertSavedBookmark,
  removeSavedBookmark,
} from '../../../core/in-place-copilot.mjs';
import {
  reorderListById,
  resolveDropRelativePosition,
  sortStarredNotesByOrder,
  computeFlipDeltas,
  computeAccordionDisclosureState,
} from '../../../core/sidebar-micro-interactions.mjs';
import { codeLanguages } from '../../../vendor/inklet/app/src/code-highlighting.js';

export function createVaultTreeController(ctx) {
  const find = selector => document.querySelector(selector);
  let draggingTreeItem = null;
  let treeDragExpandTimer = null;
  let treeDragHoverKey = '';
  const selectedTreeNoteIds = new Set();
  let lastClickedTreeNoteId = '';
  let selectedTreeFolderPath = '';
  let activeTagFilter = '';
  let vaultFilterText = '';
  let vaultVisibleLimit = 200;
  let sidebarSignature = '';
  let dialogApply = null;
  let draggingBookmarkId = '';
  let draggingStarredNoteId = '';
  let pendingBookmarkFlipRects = null;
  let pendingStarredFlipRects = null;
  let pendingTreeFlipRects = null;

  function invalidateSidebarSignature() {
    sidebarSignature = '';
  }

  function getSelectedTreeFolderPath() {
    return selectedTreeFolderPath;
  }

  function getActiveTagFilter() {
    return activeTagFilter;
  }

  function resetEditDialogFooter(submitText = '确定') {
    const discardBtn = find('#edit-discard-btn');
    if (discardBtn) {
      discardBtn.hidden = true;
      discardBtn.onclick = null;
    }
    const submitBtn = find('#edit-submit-btn') || find('#edit-dialog [type="submit"]');
    if (submitBtn) {
      submitBtn.hidden = false;
      submitBtn.textContent = submitText;
    }
  }

  function setDialogApply(fn) {
    dialogApply = fn;
  }

  function collectAllKnownFolders() {
    const vaultState = ctx.getVaultState();
    const vaultGraph = ctx.getVaultGraph();
    const set = new Set();
    for (const f of vaultState.folders || []) {
      if (f && f !== '根目录' && f !== '待建节点') set.add(String(f).replaceAll('\\', '/'));
    }
    for (const entry of vaultGraph?.foldersIndex || []) {
      if (entry.folder && entry.folder !== '根目录' && entry.folder !== '待建节点') set.add(entry.folder);
    }
    for (const note of vaultGraph?.notes || []) {
      const parts = String(note.relativePath || '').split('/').slice(0, -1);
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        set.add(prefix);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  }

  function hideTreeContextMenu() {
    const menu = find('#vault-tree-context-menu');
    if (menu) menu.hidden = true;
  }

  function showTreeContextMenu(clientX, clientY, targetRow) {
    const menu = find('#vault-tree-context-menu');
    if (!menu) return;
    menu.replaceChildren();

    const vaultGraph = ctx.getVaultGraph();
    const vaultState = ctx.getVaultState();
    const isFolder = Boolean(targetRow?.dataset.vaultFolder);
    const isNote = Boolean(targetRow?.dataset.vaultNoteId);
    const folderPath = isFolder
      ? targetRow.dataset.vaultFolder
      : isNote
        ? (targetRow.dataset.treeParent || '')
        : '';
    const noteId = isNote ? targetRow.dataset.vaultNoteId : '';
    const note = noteId ? vaultGraph?.nodeMap.get(noteId) : null;

    const header = document.createElement('div');
    header.className = 'vault-tree-context-header';
    header.textContent = isFolder
      ? `📁 ${folderPath}`
      : isNote
        ? `📄 ${note?.cleanTitle || note?.title || '笔记'}`
        : `📚 ${vaultState.vaultName || '知识库根目录'}`;
    menu.append(header);

    const addItem = (cmd, labelText, iconGlyph, danger = false, handler) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vault-tree-context-item' + (danger ? ' is-danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.dataset.treeCmd = cmd;
      btn.append(createLucideElement(iconGlyph, { width: 14, height: 14, 'aria-hidden': 'true' }));
      const span = document.createElement('span');
      span.textContent = labelText;
      btn.append(span);
      btn.onclick = async event => {
        event.stopPropagation();
        hideTreeContextMenu();
        try {
          await handler();
        } catch (err) {
          ctx.showError(err);
        }
      };
      menu.append(btn);
    };

    if (isNote && note) {
      addItem('open-note', '打开笔记', FileText, false, () => ctx.openVaultNoteById(note.id));
      addItem('open-new-window', '在新窗口中打开', ArrowUpRight, false, () =>
        ctx.openTargetInSecondaryWindow({
          targetType: 'note',
          targetId: note.id,
          title: note.cleanTitle || note.title || note.name,
          relativePath: note.relativePath,
          path: note.path,
        }),
      );
      addItem('new-note', `在「${folderPath || '/'}」新建笔记…`, FilePlus2, false, () => openNewNoteDialog(folderPath));
      addItem('new-folder', `在「${folderPath || '/'}」新建子目录…`, FolderPlus, false, () => openNewFolderDialog(folderPath));
      addItem('move-note', '移动至目录…', FolderTree, false, () => openMoveNoteDialog(note.id));
      addItem('rename-note', '重命名笔记…', TextCursorInput, false, async () => {
        await ctx.openVaultNoteById(note.id);
        find('#rename-note-button')?.click();
      });
      addItem('reference-note', '设为分屏对照', Columns2, false, () => {
        ctx.toggleReferencePane(note.id);
      });
      addItem('reveal', '在本地文件夹中定位', FolderOpen, false, () =>
        ctx.revealVaultItemInExplorer({ path: note.path, relativePath: note.relativePath, isFolder: false }),
      );
      addItem('delete-note', '删除笔记并清理引用…', Trash2, true, () =>
        openDeleteVaultDialog({ noteId: note.id }),
      );
    } else if (isFolder) {
      selectedTreeFolderPath = folderPath;
      addItem('expand-folder-deep', '全部展开此目录至最底层', ChevronsUpDown, false, () =>
        applyFolderTreeRecursiveAction(folderPath, 'expand-all', true),
      );
      addItem('collapse-folder-all', '全部收起此目录及子目录', ChevronsDownUp, false, () =>
        applyFolderTreeRecursiveAction(folderPath, 'collapse-all', true),
      );
      addItem('open-folder-mindmap', '生成此目录层级思维导图…', ListTree, false, () =>
        ctx.openMindmapPresenter({ mode: 'folder', folderPath }),
      );
      addItem('bind-folder-manuscript', '汇编此目录为长稿总览…', BookOpen, false, () =>
        bindFolderAsManuscriptNote(folderPath),
      );
      addItem('new-note', '在此目录新建笔记…', FilePlus2, false, () => openNewNoteDialog(folderPath));
      addItem('new-folder', '在此新建子目录…', FolderPlus, false, () => openNewFolderDialog(folderPath));
      addItem('rename-folder', '重命名此目录…', TextCursorInput, false, () => openMoveFolderDialog(folderPath, 'rename'));
      addItem('move-folder', '移动此目录至…', FolderTree, false, () => openMoveFolderDialog(folderPath, 'move'));
      addItem('reveal', '在本地文件夹中定位', FolderOpen, false, () =>
        ctx.revealVaultItemInExplorer({ path: folderPath, relativePath: folderPath, isFolder: true }),
      );
      addItem('delete-folder', '删除此目录及清理引用…', Trash2, true, () =>
        openDeleteVaultDialog({ folderPath }),
      );
    } else {
      addItem('expand-folder-deep', '全部展开所有目录至最底层', ChevronsUpDown, false, () =>
        applyFolderTreeRecursiveAction('', 'expand-all', true),
      );
      addItem('collapse-folder-all', '全部收起所有目录', ChevronsDownUp, false, () =>
        applyFolderTreeRecursiveAction('', 'collapse-all', true),
      );
      addItem('open-folder-mindmap', '生成全库目录层级思维导图…', ListTree, false, () =>
        ctx.openMindmapPresenter({ mode: 'folder', folderPath: '' }),
      );
      addItem('new-note', '在根目录新建笔记…', FilePlus2, false, () => openNewNoteDialog(''));
      addItem('new-folder', '在根目录新建目录…', FolderPlus, false, () => openNewFolderDialog(''));
      addItem('reveal', '在本地文件夹中定位知识库', FolderOpen, false, () =>
        ctx.revealVaultItemInExplorer({ path: '', relativePath: '', isFolder: true }),
      );
    }

    menu.hidden = false;
    const rect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, clientX));
    const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, clientY));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.querySelector('button')?.focus();
  }

  function captureRectMap(container, selector, keyAttr) {
    const map = new Map();
    if (!container) return map;
    for (const el of container.querySelectorAll(selector)) {
      const k = el.dataset[keyAttr];
      if (k) map.set(k, el.getBoundingClientRect());
    }
    return map;
  }

  function playContainerFlip(container, selector, keyAttr, beforeRects) {
    if (!container || !beforeRects?.size) return;
    const afterRects = captureRectMap(container, selector, keyAttr);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const deltas = computeFlipDeltas(beforeRects, afterRects, { reducedMotion });
    container.dataset.lastFlipCount = String(deltas.length);
    for (const delta of deltas) {
      const target = [...container.querySelectorAll(selector)].find(el => el.dataset[keyAttr] === delta.id);
      if (!target) continue;
      target.style.transition = 'none';
      target.style.transform = delta.invertTransform;
      void target.offsetHeight;
      requestAnimationFrame(() => {
        target.style.transition = '';
        target.style.transform = delta.playTransform;
      });
    }
  }

  function applyFolderTreeRecursiveAction(targetFolderPath = '', mode = 'toggle', announce = false) {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return null;
    const treeList = find('#vault-tree-list');
    if (treeList) {
      pendingTreeFlipRects = captureRectMap(treeList, '[role="treeitem"]', 'treeKey');
    }
    const vaultState = ctx.getVaultState();
    const settings = ctx.getSettings();
    const vaultKey = vaultState.vaultId || vaultState.vaultPath;
    const currentCollapsed = Array.isArray(settings.vaultTreeCollapsed?.[vaultKey])
      ? settings.vaultTreeCollapsed[vaultKey].filter(p => typeof p === 'string')
      : [];
    const treeSortBy = settings.vaultTreeSort || 'name-asc';
    const tree = buildVaultTree(vaultGraph.notes, {
      query: vaultFilterText,
      tag: activeTagFilter,
      folders: vaultState.folders || [],
      sortBy: treeSortBy,
    });
    const res = applyRecursiveFolderExpansion(currentCollapsed, tree, targetFolderPath, mode);
    if (res.targetFolderPath) selectedTreeFolderPath = res.targetFolderPath;
    settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: res.collapsed };
    sidebarSignature = '';
    renderVaultSidebar();
    void ctx.persistSettings();
    if (announce) {
      const scopeLabel = res.targetFolderPath ? `「${res.targetFolderPath}」` : '全库目录';
      ctx.toast(
        res.expanded
          ? `已将${scopeLabel}全部展开至最底层（共 ${res.affectedFolders.length} 个目录层级）`
          : `已将${scopeLabel}及子目录全部收起（共 ${res.affectedFolders.length} 个目录层级）`,
      );
    }
    return res;
  }

  async function bindFolderAsManuscriptNote(folderPath = '') {
    const vaultState = ctx.getVaultState();
    const vaultGraph = ctx.getVaultGraph();
    const notes = (vaultState.notes || []).map(n => {
      const graphNode = vaultGraph?.nodeMap.get(n.id);
      return {
        ...n,
        cleanTitle: graphNode?.cleanTitle || n.title || n.name,
        status: graphNode?.status || graphNode?.metadata?.status || '写作中',
        metadata: graphNode?.metadata || {},
      };
    });
    const binder = compileFolderManuscriptBinder(notes, { folderPath });
    const cleanName = binder.title.slice(0, 44).replace(/[\[\]#|:：/\\]/g, '-') + ' ' + crypto.randomUUID().slice(0, 6);
    const created = await ctx.createPluginNote(cleanName, {
      folder: 'manuscripts',
      source: binder.markdown,
      background: true,
    });
    ctx.toast(`📚 已将目录「${folderPath || '/'}」汇编为长稿《${binder.title}》（共 ${binder.sectionGroupCount} 组 · ${binder.chapterCount} 章 · ${binder.totalWords} 字）`);
    if (created?.id) await ctx.openVaultNoteById(created.id);
    return binder;
  }

  function syncVaultTreeBatchBar() {
    const bar = find('#vault-batch-bar');
    const countEl = find('#vault-batch-count');
    if (bar) bar.hidden = selectedTreeNoteIds.size === 0;
    if (countEl) countEl.textContent = `已选 ${selectedTreeNoteIds.size} 篇`;
    for (const btn of document.querySelectorAll('#vault-tree-list [data-vault-note-id]')) {
      const id = btn.dataset.vaultNoteId;
      btn.classList.toggle('is-multi-selected', selectedTreeNoteIds.has(id));
    }
  }

  function clearVaultTreeMultiSelect() {
    selectedTreeNoteIds.clear();
    syncVaultTreeBatchBar();
  }

  function handleVaultTreeMultiSelect(noteId, { shiftKey = false, ctrlKey = false } = {}) {
    if (!noteId) return;
    const activeNoteIdentity = ctx.getActiveNoteId();
    if (shiftKey) {
      const orderedIds = [...document.querySelectorAll('#vault-tree-list [data-vault-note-id]')].map(el => el.dataset.vaultNoteId);
      const anchor = lastClickedTreeNoteId || activeNoteIdentity || noteId;
      for (const id of resolveShiftRangeIds(orderedIds, anchor, noteId)) {
        selectedTreeNoteIds.add(id);
      }
    } else if (ctrlKey) {
      if (selectedTreeNoteIds.has(noteId)) selectedTreeNoteIds.delete(noteId);
      else selectedTreeNoteIds.add(noteId);
    }
    lastClickedTreeNoteId = noteId;
    syncVaultTreeBatchBar();
  }

  function handleTreeNoteRowClick(clickedId, event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      handleVaultTreeMultiSelect(clickedId, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey || event.metaKey });
      return;
    }
    if (selectedTreeNoteIds.size > 0) clearVaultTreeMultiSelect();
    lastClickedTreeNoteId = clickedId;
    ctx.openVaultNoteById(clickedId).catch(ctx.showError);
  }

  function handleBatchBarClick(event) {
    if (event.target.closest('#vault-batch-clear-btn')) {
      clearVaultTreeMultiSelect();
      return true;
    }
    if (event.target.closest('#vault-batch-add-tag-btn')) {
      const tagVal = find('#vault-batch-tag-input')?.value.trim() || '';
      if (!tagVal) { ctx.showError(new Error('请输入要批量添加的 #标签名')); return true; }
      ctx.batchUpdateVaultNotes([...selectedTreeNoteIds], { addTag: tagVal }).then(() => {
        find('#vault-batch-tag-input').value = '';
      }).catch(ctx.showError);
      return true;
    }
    if (event.target.closest('#vault-batch-remove-tag-btn')) {
      const tagVal = find('#vault-batch-tag-input')?.value.trim() || '';
      if (!tagVal) { ctx.showError(new Error('请输入要批量移除的 #标签名')); return true; }
      ctx.batchUpdateVaultNotes([...selectedTreeNoteIds], { removeTag: tagVal }).then(() => {
        find('#vault-batch-tag-input').value = '';
      }).catch(ctx.showError);
      return true;
    }
    if (event.target.closest('#vault-batch-status-btn')) {
      const statusVal = find('#vault-batch-status-select')?.value || '进行中';
      ctx.batchUpdateVaultNotes([...selectedTreeNoteIds], { status: statusVal }).catch(ctx.showError);
      return true;
    }
    if (event.target.closest('#vault-batch-move-btn')) {
      const folderVal = find('#vault-batch-folder-input')?.value.trim() || '';
      const ids = [...selectedTreeNoteIds];
      clearVaultTreeMultiSelect();
      ctx.batchMoveVaultNotesToFolder(ids, folderVal).then(() => {
        if (find('#vault-batch-folder-input')) find('#vault-batch-folder-input').value = '';
      }).catch(ctx.showError);
      return true;
    }
    return false;
  }

  function clearTreeDragHighlights() {
    clearTimeout(treeDragExpandTimer);
    treeDragExpandTimer = null;
    treeDragHoverKey = '';
    for (const el of document.querySelectorAll('.is-tree-dragging, .is-tree-drop-target')) {
      el.classList.remove('is-tree-dragging', 'is-tree-drop-target');
    }
  }

  function isValidTreeDropTarget(dragItem, targetFolder = '') {
    if (!dragItem) return false;
    const cleanTarget = String(targetFolder || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    if (dragItem.type === 'note') {
      const cleanParent = String(dragItem.parent || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
      return cleanParent.toLowerCase() !== cleanTarget.toLowerCase();
    }
    if (dragItem.type === 'folder') {
      const cleanSource = String(dragItem.path || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
      const srcParent = cleanSource.split('/').slice(0, -1).join('/');
      if (cleanTarget.toLowerCase() === cleanSource.toLowerCase()) return false;
      if (cleanTarget.toLowerCase().startsWith(cleanSource.toLowerCase() + '/')) return false;
      if (cleanTarget.toLowerCase() === srcParent.toLowerCase()) return false;
      return true;
    }
    return false;
  }

  function filterByTag(tag) {
    activeTagFilter = activeTagFilter === tag ? '' : tag;
    ctx.setNavigationTab('vault');
    renderVaultSidebar();
  }

  function renderVaultSidebar() {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    const vaultState = ctx.getVaultState();
    const settings = ctx.getSettings();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const vaultKey = vaultState.vaultId || vaultState.vaultPath;
    let collapsed = Array.isArray(settings.vaultTreeCollapsed?.[vaultKey]) ? settings.vaultTreeCollapsed[vaultKey].filter(path => typeof path === 'string') : [];
    const treeList = find('#vault-tree-list');
    if (treeList.dataset.activeNote !== activeNoteIdentity) {
      const path = vaultGraph.nodeMap.get(activeNoteIdentity)?.relativePath || '';
      const parents = new Set();
      const directory = path.split('/').slice(0, -1);
      while (directory.length) { parents.add(directory.join('/')); directory.pop(); }
      collapsed = collapsed.filter(p => !parents.has(p));
      settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: collapsed };
      treeList.dataset.activeNote = activeNoteIdentity || '';
    }
    const treeSortBy = settings.vaultTreeSort || 'name-asc';
    const sortSelect = find('#vault-sort-select');
    if (sortSelect && sortSelect.value !== treeSortBy) sortSelect.value = treeSortBy;
    const signature = JSON.stringify([activeNoteIdentity, selectedTreeFolderPath, collapsed, vaultFilterText, activeTagFilter, vaultVisibleLimit, treeSortBy, vaultState.vaultName, vaultState.folders, settings.savedBookmarks || [], settings.starredNoteOrder || [], vaultGraph.notes.map(note => [note.id, note.title, note.cleanTitle, note.degree, note.relativePath, note.starred, note.date, note.tags, note.aliases])]);
    if (signature === sidebarSignature) return;
    sidebarSignature = signature;
    find('#vault-name-label').textContent = vaultState.vaultName || '本地知识库';
    find('#vault-count').textContent = vaultGraph.stats.totalNotes;
    find('#tags-count').textContent = vaultGraph.stats.totalTags;
    find('#starred-count').textContent = vaultGraph.stats.starredCount;
    find('#vault-footer-summary').textContent = `${vaultGraph.stats.totalNotes} 篇 · ${vaultGraph.stats.totalLinks} 链`;
    requestAnimationFrame(() => ctx.syncNavTabsCapsule?.());

    const focusKey = document.activeElement?.dataset.treeKey;
    treeList.replaceChildren();
    treeList.setAttribute('role', 'tree');
    treeList.setAttribute('aria-label', '知识库目录树');
    const tree = buildVaultTree(vaultGraph.notes, { query: vaultFilterText, tag: activeTagFilter, folders: vaultState.folders || [], sortBy: treeSortBy });
    const allTreeFolders = collectDescendantFolderPaths(tree, '').selfAndDescendants;
    if (selectedTreeFolderPath && !allTreeFolders.includes(selectedTreeFolderPath)) {
      selectedTreeFolderPath = '';
    }
    const expandDeepBtn = find('#vault-expand-deep-btn');
    const collapseAllBtn = find('#vault-collapse-all-btn');
    if (expandDeepBtn) {
      const labelText = selectedTreeFolderPath
        ? `全部展开「${selectedTreeFolderPath}」至最底层`
        : '全部展开选中目录（或全库）至最底层';
      expandDeepBtn.title = labelText;
      expandDeepBtn.setAttribute('aria-label', labelText);
    }
    if (collapseAllBtn) {
      const labelText = selectedTreeFolderPath
        ? `全部收起「${selectedTreeFolderPath}」及子目录`
        : '全部收起选中目录（或全库）文件夹';
      collapseAllBtn.title = labelText;
      collapseAllBtn.setAttribute('aria-label', labelText);
    }
    const visible = flattenVaultTree(tree, { collapsed, filtering: Boolean(vaultFilterText || activeTagFilter), limit: vaultVisibleLimit });
    for (const row of visible.rows) {
      const isSelectedFolder = row.type === 'folder' && selectedTreeFolderPath === row.path;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'vault-tree-row ' + (row.type === 'folder'
        ? ('vault-folder-heading' + (isSelectedFolder ? ' is-selected-folder' : ''))
        : ('vault-note-item' + (row.id === activeNoteIdentity ? ' active' : '')));
      button.setAttribute('role', 'treeitem');
      button.setAttribute('aria-level', String(row.depth + 1));
      button.tabIndex = -1;
      button.style.setProperty('--tree-depth', String(row.depth));
      button.dataset.treeKey = row.type === 'folder' ? 'folder:' + row.path : 'note:' + row.id;
      button.dataset.treeParent = row.parent;
      button.dataset.reorderItem = 'true';
      button.title = row.path;
      button.draggable = true;
      const label = document.createElement('span');
      label.className = 'vault-note-title';
      if (row.type === 'folder') {
        const discState = computeAccordionDisclosureState(row.expanded);
        button.dataset.vaultFolder = row.path;
        button.dataset.appearanceFolder = row.path;
        button.dataset.subfolderCount = String(row.subfolderCount || 0);
        button.dataset.allDescendantsExpanded = String(Boolean(row.allDescendantsExpanded));
        button.dataset.accordionGridRows = discState.gridTemplateRows;
        button.setAttribute('aria-expanded', discState.ariaExpanded);
        button.setAttribute('aria-selected', String(isSelectedFolder));
        const disclosure = document.createElement('span');
        disclosure.className = 'vault-tree-disclosure';
        disclosure.append(createLucideElement(row.expanded ? ChevronDown : ChevronRight, { width: 12, height: 12, 'stroke-width': 1.6 }));
        disclosure.setAttribute('aria-hidden', 'true');
        const folderIcon = document.createElement('span');
        folderIcon.className = 'vault-tree-folder-icon';
        folderIcon.append(createLucideElement(row.expanded ? FolderOpen : FolderClosed, { width: 13, height: 13, 'stroke-width': 1.6 }));
        folderIcon.setAttribute('aria-hidden', 'true');
        label.textContent = row.name;
        const recursiveBadge = document.createElement('span');
        recursiveBadge.className = 'vault-folder-recursive-badge' + (row.subfolderCount > 0 ? ' has-subfolders' : '');
        recursiveBadge.dataset.folderRecursiveToggle = row.path;
        recursiveBadge.title = row.allDescendantsExpanded
          ? `全部收起「${row.name}」及下属子目录`
          : `全部展开「${row.name}」至最底层`;
        recursiveBadge.append(
          createLucideElement(row.allDescendantsExpanded ? ChevronsDownUp : ChevronsUpDown, {
            width: 12,
            height: 12,
            'stroke-width': 1.6,
          }),
        );
        button.append(disclosure, folderIcon, label, recursiveBadge);
        button.onclick = event => {
          selectedTreeFolderPath = row.path;
          const clickedRecursiveBadge = Boolean(event.target?.closest?.('[data-folder-recursive-toggle]'));
          const mode = clickedRecursiveBadge
            ? (row.allDescendantsExpanded ? 'collapse-all' : 'expand-all')
            : (row.expanded ? 'collapse-all' : 'expand-all');
          applyFolderTreeRecursiveAction(row.path, mode, clickedRecursiveBadge);
          [...treeList.querySelectorAll('[role="treeitem"]')].find(item => item.dataset.treeKey === button.dataset.treeKey)?.focus();
        };
      } else {
        button.dataset.vaultNoteId = row.id;
        button.setAttribute('aria-selected', String(row.id === activeNoteIdentity));
        label.textContent = row.note.cleanTitle || row.name.replace(/\.(md|markdown)$/i, '');
        if (selectedTreeNoteIds.has(row.id)) button.classList.add('is-multi-selected');
        const spacer = document.createElement('span');
        spacer.className = 'vault-tree-spacer';
        button.append(spacer, label);
        if (row.note.starred) {
          const star = document.createElement('span');
          star.className = 'vault-tree-star';
          star.textContent = '★';
          star.setAttribute('aria-label', '星标');
          button.append(star);
        }
      }
      treeList.append(button);
    }
    const treeButtons = [...treeList.querySelectorAll('[role="treeitem"]')];
    const focus = treeButtons.find(button => button.dataset.treeKey === focusKey) || treeButtons.find(button => button.dataset.vaultNoteId === activeNoteIdentity) || treeButtons[0];
    if (focus) focus.tabIndex = 0;
    if (focusKey) focus?.focus({ preventScroll: true });
    if (pendingTreeFlipRects) {
      const snap = pendingTreeFlipRects;
      pendingTreeFlipRects = null;
      playContainerFlip(treeList, '[role="treeitem"]', 'treeKey', snap);
    }

    treeList.ondragstart = event => {
      const row = event.target.closest('[role="treeitem"]');
      if (!row) return;
      draggingTreeItem = row.dataset.vaultFolder
        ? { type: 'folder', path: row.dataset.vaultFolder }
        : { type: 'note', id: row.dataset.vaultNoteId, parent: row.dataset.treeParent || '' };
      row.classList.add('is-tree-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-inkloom-tree-item', JSON.stringify(draggingTreeItem));
      }
    };
    treeList.ondragover = event => {
      if (!draggingTreeItem) return;
      const row = event.target.closest('[role="treeitem"]');
      const targetFolder = row
        ? (row.dataset.vaultFolder ? row.dataset.vaultFolder : (row.dataset.treeParent || ''))
        : '';
      if (!isValidTreeDropTarget(draggingTreeItem, targetFolder)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const highlightRow = row?.dataset.vaultFolder
        ? row
        : (targetFolder ? treeList.querySelector(`[data-vault-folder="${CSS.escape(targetFolder)}"]`) : treeList);
      for (const el of document.querySelectorAll('.is-tree-drop-target')) {
        if (el !== highlightRow) el.classList.remove('is-tree-drop-target');
      }
      highlightRow?.classList.add('is-tree-drop-target');
      const folderKey = row?.dataset.vaultFolder || '';
      if (folderKey && row.getAttribute('aria-expanded') === 'false') {
        if (treeDragHoverKey !== folderKey) {
          clearTimeout(treeDragExpandTimer);
          treeDragHoverKey = folderKey;
          treeDragExpandTimer = setTimeout(() => {
            const next = new Set(settings.vaultTreeCollapsed?.[vaultKey] || []);
            if (next.has(folderKey)) {
              next.delete(folderKey);
              settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: [...next] };
              sidebarSignature = '';
              renderVaultSidebar();
            }
          }, 450);
        }
      } else {
        clearTimeout(treeDragExpandTimer);
        treeDragHoverKey = '';
      }
    };
    treeList.ondragleave = event => {
      if (!treeList.contains(event.relatedTarget)) {
        for (const el of treeList.querySelectorAll('.is-tree-drop-target')) el.classList.remove('is-tree-drop-target');
        treeList.classList.remove('is-tree-drop-target');
      }
    };
    treeList.ondrop = event => {
      if (!draggingTreeItem) return;
      event.preventDefault();
      event.stopPropagation();
      const row = event.target.closest('[role="treeitem"]');
      const targetFolder = row
        ? (row.dataset.vaultFolder ? row.dataset.vaultFolder : (row.dataset.treeParent || ''))
        : '';
      const item = draggingTreeItem;
      draggingTreeItem = null;
      clearTreeDragHighlights();
      if (!isValidTreeDropTarget(item, targetFolder)) return;
      if (item.type === 'note') {
        ctx.moveNoteToFolder(item.id, targetFolder).catch(ctx.showError);
      } else if (item.type === 'folder') {
        ctx.moveFolderToTarget({ sourceFolder: item.path, targetParentFolder: targetFolder }).catch(ctx.showError);
      }
    };
    treeList.ondragend = () => {
      draggingTreeItem = null;
      clearTreeDragHighlights();
    };
    treeList.oncontextmenu = event => {
      event.preventDefault();
      const row = event.target.closest('[role="treeitem"]');
      showTreeContextMenu(event.clientX, event.clientY, row);
    };
    treeList.onkeydown = event => {
      if (!event.target.matches('[role="treeitem"]')) return;
      const current = event.target;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        const bounds = current.getBoundingClientRect();
        showTreeContextMenu(bounds.left + 24, bounds.bottom - 4, current);
        return;
      }
      if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (current.dataset.vaultNoteId) openDeleteVaultDialog({ noteId: current.dataset.vaultNoteId });
        else if (current.dataset.vaultFolder) openDeleteVaultDialog({ folderPath: current.dataset.vaultFolder });
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const index = treeButtons.indexOf(current);
      let target;
      if (event.key === 'ArrowDown') target = treeButtons[Math.min(treeButtons.length - 1, index + 1)];
      else if (event.key === 'ArrowUp') target = treeButtons[Math.max(0, index - 1)];
      else if (event.key === 'Home') target = treeButtons[0];
      else if (event.key === 'End') target = treeButtons.at(-1);
      else if (event.key === 'ArrowRight' && current.dataset.vaultFolder) { if (current.getAttribute('aria-expanded') === 'false') current.click(); else target = treeButtons[index + 1]; }
      else if (event.key === 'ArrowLeft') { if (current.dataset.vaultFolder && current.getAttribute('aria-expanded') === 'true') current.click(); else target = treeButtons.find(button => button.dataset.vaultFolder === current.dataset.treeParent); }
      else return;
      event.preventDefault();
      if (target) {
        treeButtons.forEach(button => { button.tabIndex = button === target ? 0 : -1; });
        target.focus();
      }
    };

    if (!visible.rows.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-empty';
      empty.textContent = vaultFilterText || activeTagFilter ? '没有匹配的笔记' : '知识库为空';
      treeList.append(empty);
    }
    if (visible.hasMore) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'small-command';
      more.textContent = `显示更多 (${visible.shownNotes}/${visible.totalNotes})`;
      more.onclick = () => { vaultVisibleLimit += 200; renderVaultSidebar(); };
      treeList.append(more);
    }

    if (activeTagFilter) {
      const clearBanner = document.createElement('button');
      clearBanner.type = 'button';
      clearBanner.className = 'small-pill-button active';
      clearBanner.style.margin = '4px 8px 8px';
      clearBanner.textContent = `当前筛选 #${activeTagFilter} × 清除`;
      clearBanner.onclick = () => { activeTagFilter = ''; renderVaultSidebar(); };
      treeList.prepend(clearBanner);
    }

    const tagsPanel = find('#tags-panel');
    tagsPanel.replaceChildren();
    for (const item of vaultGraph.tagsIndex) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tag-row-item' + (activeTagFilter === item.tag ? ' active' : '');
      row.dataset.tagFilter = item.tag;
      row.innerHTML = `<span>#${escapeHtml(item.tag)}</span><span class="vault-note-degree">${item.count} 篇</span>`;
      tagsPanel.append(row);
    }
    if (!vaultGraph.tagsIndex.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-empty';
      empty.textContent = '暂无 #标签';
      tagsPanel.append(empty);
    }

    const starredPanel = find('#starred-panel');
    starredPanel.replaceChildren();
    const bookmarkBox = document.createElement('section');
    bookmarkBox.className = 'saved-bookmarks-section';
    bookmarkBox.id = 'saved-bookmarks-section';
    const bookmarkHead = document.createElement('div');
    bookmarkHead.className = 'saved-bookmarks-head';
    const bookmarkTitle = document.createElement('strong');
    bookmarkTitle.textContent = '📌 智能视图与章节书签';
    const addBookmarkBtn = document.createElement('button');
    addBookmarkBtn.type = 'button';
    addBookmarkBtn.className = 'small-command';
    addBookmarkBtn.id = 'bookmark-current-btn';
    addBookmarkBtn.textContent = '+ 收藏当前位置';
    addBookmarkBtn.onclick = () => {
      const activeNode = vaultGraph?.nodeMap.get(activeNoteIdentity);
      const headings = activeNode?.headings || [];
      const cursorFrom = ctx.getSelection().from;
      const activeHeading = headings.findLast(h => h.from <= cursorFrom) || headings[0];
      const docName = ctx.getDocumentInfo().name;
      const nextItem = activeTagFilter
        ? { kind: 'tag-filter', label: `#${activeTagFilter} 标签视图`, target: activeTagFilter }
        : {
            kind: 'note-heading',
            label: activeHeading ? `${activeNode?.cleanTitle || docName} # ${activeHeading.text}` : `${activeNode?.cleanTitle || docName}`,
            target: activeNoteIdentity,
            heading: activeHeading?.text || '',
          };
      settings.savedBookmarks = upsertSavedBookmark(settings.savedBookmarks || [], nextItem);
      sidebarSignature = '';
      ctx.applySettings();
      renderVaultSidebar();
      ctx.toast(`已加入智能书签：${nextItem.label}`);
    };
    bookmarkHead.append(bookmarkTitle, addBookmarkBtn);
    bookmarkBox.append(bookmarkHead);

    const bookmarkList = document.createElement('div');
    bookmarkList.className = 'saved-bookmarks-list';
    bookmarkList.id = 'saved-bookmarks-list';
    const savedBookmarks = normalizeSavedBookmarks(settings.savedBookmarks || []);
    for (const bm of savedBookmarks) {
      const row = document.createElement('div');
      row.className = 'saved-bookmark-row';
      row.dataset.savedBookmarkId = bm.id;
      row.dataset.reorderItem = 'true';
      row.draggable = true;
      row.addEventListener('dragstart', event => {
        draggingBookmarkId = bm.id;
        row.classList.add('is-reorder-dragging');
        event.dataTransfer?.setData('application/x-inkloom-bookmark-id', bm.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragend', () => {
        draggingBookmarkId = '';
        row.classList.remove('is-reorder-dragging');
        for (const peer of bookmarkList.querySelectorAll('.saved-bookmark-row')) {
          peer.classList.remove('is-drop-before', 'is-drop-after');
        }
      });
      row.addEventListener('dragover', event => {
        const fromId = draggingBookmarkId || event.dataTransfer?.getData('application/x-inkloom-bookmark-id') || '';
        if (!fromId || fromId === bm.id) return;
        event.preventDefault();
        const pos = resolveDropRelativePosition(row.getBoundingClientRect(), event, 'vertical');
        row.classList.toggle('is-drop-before', pos === 'before');
        row.classList.toggle('is-drop-after', pos === 'after');
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('is-drop-before', 'is-drop-after');
      });
      row.addEventListener('drop', event => {
        event.preventDefault();
        row.classList.remove('is-drop-before', 'is-drop-after');
        const fromId = draggingBookmarkId || event.dataTransfer?.getData('application/x-inkloom-bookmark-id') || '';
        draggingBookmarkId = '';
        if (!fromId || fromId === bm.id) return;
        const pos = resolveDropRelativePosition(row.getBoundingClientRect(), event, 'vertical');
        const orderedIds = reorderListById(savedBookmarks.map(item => item.id), fromId, bm.id, pos);
        const byId = new Map(savedBookmarks.map(item => [item.id, item]));
        settings.savedBookmarks = orderedIds.map(id => byId.get(id)).filter(Boolean);
        pendingBookmarkFlipRects = captureRectMap(bookmarkList, '.saved-bookmark-row', 'savedBookmarkId');
        sidebarSignature = '';
        ctx.applySettings();
        renderVaultSidebar();
      });
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.className = 'vault-note-item saved-bookmark-open';
      jump.innerHTML = `<span class="vault-note-title">🔖 ${escapeHtml(bm.label)}</span>`;
      jump.onclick = () => {
        if (bm.kind === 'tag-filter') {
          filterByTag(bm.target);
        } else {
          ctx.openVaultNoteById(bm.target, bm.heading || '').catch(ctx.showError);
        }
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-button saved-bookmark-remove';
      del.dataset.removeBookmarkId = bm.id;
      del.title = '移除书签';
      del.setAttribute('aria-label', `移除书签 ${bm.label}`);
      del.textContent = '×';
      del.onclick = event => {
        event.stopPropagation();
        settings.savedBookmarks = removeSavedBookmark(settings.savedBookmarks || [], bm.id);
        sidebarSignature = '';
        ctx.applySettings();
        renderVaultSidebar();
      };
      row.append(jump, del);
      bookmarkList.append(row);
    }
    bookmarkBox.append(bookmarkList);
    starredPanel.append(bookmarkBox);
    if (pendingBookmarkFlipRects) {
      const snap = pendingBookmarkFlipRects;
      pendingBookmarkFlipRects = null;
      playContainerFlip(bookmarkList, '.saved-bookmark-row', 'savedBookmarkId', snap);
    }

    const starredNotes = sortStarredNotesByOrder(
      vaultGraph.notes.filter(n => n.starred),
      settings.starredNoteOrder || [],
    );
    for (const note of starredNotes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vault-note-item' + (note.id === activeNoteIdentity ? ' active' : '');
      btn.dataset.vaultNoteId = note.id;
      btn.dataset.reorderItem = 'true';
      btn.draggable = true;
      btn.innerHTML = `<span class="vault-note-title">★ ${escapeHtml(note.cleanTitle)}</span><span class="vault-note-degree">${escapeHtml(note.folder)}</span>`;
      btn.addEventListener('dragstart', event => {
        draggingStarredNoteId = note.id;
        btn.classList.add('is-reorder-dragging');
        event.dataTransfer?.setData('application/x-inkloom-starred-id', note.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      btn.addEventListener('dragend', () => {
        draggingStarredNoteId = '';
        btn.classList.remove('is-reorder-dragging');
        for (const peer of starredPanel.querySelectorAll('.vault-note-item[data-vault-note-id]')) {
          peer.classList.remove('is-drop-before', 'is-drop-after');
        }
      });
      btn.addEventListener('dragover', event => {
        const fromId = draggingStarredNoteId || event.dataTransfer?.getData('application/x-inkloom-starred-id') || '';
        if (!fromId || fromId === note.id) return;
        event.preventDefault();
        const pos = resolveDropRelativePosition(btn.getBoundingClientRect(), event, 'vertical');
        btn.classList.toggle('is-drop-before', pos === 'before');
        btn.classList.toggle('is-drop-after', pos === 'after');
      });
      btn.addEventListener('dragleave', () => {
        btn.classList.remove('is-drop-before', 'is-drop-after');
      });
      btn.addEventListener('drop', event => {
        event.preventDefault();
        btn.classList.remove('is-drop-before', 'is-drop-after');
        const fromId = draggingStarredNoteId || event.dataTransfer?.getData('application/x-inkloom-starred-id') || '';
        draggingStarredNoteId = '';
        if (!fromId || fromId === note.id) return;
        const pos = resolveDropRelativePosition(btn.getBoundingClientRect(), event, 'vertical');
        settings.starredNoteOrder = reorderListById(starredNotes.map(n => n.id), fromId, note.id, pos);
        pendingStarredFlipRects = captureRectMap(starredPanel, '.vault-note-item[data-vault-note-id]', 'vaultNoteId');
        sidebarSignature = '';
        ctx.applySettings();
        renderVaultSidebar();
      });
      starredPanel.append(btn);
    }
    if (pendingStarredFlipRects) {
      const snap = pendingStarredFlipRects;
      pendingStarredFlipRects = null;
      playContainerFlip(starredPanel, '.vault-note-item[data-vault-note-id]', 'vaultNoteId', snap);
    }
    if (!starredNotes.length && !savedBookmarks.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-empty';
      empty.textContent = '点击笔记顶栏「★ 星标」或上方「+ 收藏当前位置」保存高频笔记与章节锚点';
      starredPanel.append(empty);
    }
    ctx.getAppearance()?.applyIcons();
  }

  function openCodeDialog(kind, value, apply, options = {}) {
    resetEditDialogFooter('确定');
    const titles = {
      mermaid: '编辑 Mermaid 图表',
      math_block: '编辑数学公式',
      math_inline: '编辑行内公式',
      code: '插入代码块',
      link: '插入链接',
      wikilink: '插入双链笔记 [[...]]',
      newNote: '新建笔记',
      newFolder: '新建目录',
    };
    find('#edit-title').textContent = titles[kind] || '编辑';
    const isSingleLine = kind === 'newNote' || kind === 'newFolder' || kind === 'wikilink' || kind === 'link';
    const labelText = kind === 'newNote'
      ? '笔记标题（如：05-系统思考笔记）'
      : kind === 'newFolder'
        ? '目录路径（支持多级路径，如：课题研究/2026/架构设计）'
        : kind === 'wikilink'
          ? '目标笔记名称或 笔记#章节|别名'
          : kind === 'link'
            ? '链接地址'
            : '源码';
    find('#edit-content').innerHTML =
      '<label class="editor-label" for="block-input">' + labelText + '</label>' +
      (isSingleLine
        ? '<input id="block-input" type="text" class="dialog-single-input" spellcheck="false" autocomplete="off">'
        : '<textarea id="block-input" spellcheck="false" rows="10"></textarea>');
    find('#block-input').value = value;
    find('#block-input').readOnly = !apply;
    const submit = find('#edit-dialog [type="submit"]');
    if (submit) submit.hidden = !apply;
    let selectedTemplateId = '';
    if (kind === 'newNote') {
      const folderLabel = document.createElement('div');
      folderLabel.className = 'appearance-field note-folder-field';
      const folderCaption = document.createElement('label');
      folderCaption.setAttribute('for', 'new-note-folder');
      folderCaption.textContent = '目录（可直接输入新多级目录，或展开下方目录树点选）';
      const folderInput = document.createElement('input');
      folderInput.id = 'new-note-folder';
      folderInput.type = 'text';
      folderInput.placeholder = '/（根目录）';
      folderInput.autocomplete = 'off';
      folderInput.spellcheck = false;
      folderInput.value = options.defaultFolder || '';
      folderLabel.append(folderCaption, folderInput);

      const allFolders = collectAllKnownFolders();
      const pickerDrawer = document.createElement('details');
      pickerDrawer.className = 'folder-picker-drawer';
      pickerDrawer.id = 'new-note-folder-picker';
      const pickerSummary = document.createElement('summary');
      pickerSummary.textContent = `选择已有目录（共 ${allFolders.length + 1} 项）`;
      const pickerBody = document.createElement('div');
      pickerBody.className = 'folder-picker-body';
      const pickerSearch = document.createElement('input');
      pickerSearch.type = 'search';
      pickerSearch.id = 'new-note-folder-search';
      pickerSearch.placeholder = '输入关键字快速筛选目录...';
      pickerSearch.autocomplete = 'off';
      const pickerList = document.createElement('div');
      pickerList.className = 'folder-picker-list';

      const renderFolderOptions = (q = '') => {
        pickerList.replaceChildren();
        const needle = q.trim().toLowerCase();
        const candidates = ['', ...allFolders].filter(f => !needle || (f || '/ 根目录').toLowerCase().includes(needle));
        for (const f of candidates.slice(0, 80)) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'folder-picker-option' + (folderInput.value.trim() === f ? ' is-selected' : '');
          btn.dataset.pickFolder = f;
          const depth = f ? f.split('/').length - 1 : 0;
          btn.style.paddingLeft = `${8 + depth * 12}px`;
          btn.textContent = f ? `📁 ${f}` : '🏠 /（知识库根目录）';
          btn.onclick = () => {
            folderInput.value = f;
            pickerDrawer.open = false;
          };
          pickerList.append(btn);
        }
      };
      pickerSearch.oninput = () => renderFolderOptions(pickerSearch.value);
      renderFolderOptions();
      pickerBody.append(pickerSearch, pickerList);
      pickerDrawer.append(pickerSummary, pickerBody);
      folderLabel.append(pickerDrawer);
      find('#edit-content').append(folderLabel);

      const tplSection = document.createElement('div');
      tplSection.className = 'smart-template-picker';
      tplSection.id = 'smart-template-picker';
      const tplLabel = document.createElement('small');
      tplLabel.className = 'inline-property-label';
      tplLabel.textContent = '模板';
      const tplBar = document.createElement('div');
      tplBar.className = 'segmented-control ux-pill-bar';
      tplBar.id = 'smart-template-bar';
      const tplDesc = document.createElement('small');
      tplDesc.id = 'smart-template-desc';
      tplDesc.style.color = 'var(--ui-muted)';
      tplDesc.textContent = '默认空白 Markdown 笔记（含标准 YAML 头）';

      const allOptions = [{ id: '', name: '空白笔记', tone: 'slate', description: '默认空白 Markdown 笔记（含标准 YAML 头）' }, ...SMART_NOTE_TEMPLATES];
      const renderTplPills = () => {
        tplBar.replaceChildren();
        for (const opt of allOptions) {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'ux-pill-option';
          pill.dataset.pillTone = opt.tone;
          pill.dataset.templateId = opt.id;
          pill.setAttribute('aria-selected', String(selectedTemplateId === opt.id));
          pill.textContent = opt.name;
          pill.onclick = () => {
            selectedTemplateId = opt.id;
            tplDesc.textContent = opt.description;
            renderTplPills();
          };
          tplBar.append(pill);
        }
      };
      renderTplPills();
      tplSection.append(tplLabel, tplBar, tplDesc);
      find('#edit-content').append(tplSection);
    }
    if (kind === 'code') {
      const label = document.createElement('label');
      label.className = 'select-setting';
      label.textContent = '编程语言';
      const select = document.createElement('select');
      select.id = 'block-language';
      for (const [key, name] of codeLanguages) select.add(new Option(name, key));
      label.append(select);
      find('#edit-content').prepend(label);
    }
    dialogApply = apply ? () => apply(find('#block-input').value, kind === 'newNote' ? selectedTemplateId : (find('#block-language')?.value || 'plaintext'), kind === 'newNote' ? find('#new-note-folder').value.trim().replaceAll('\\', '/') : '') : null;
    find('#edit-dialog').showModal();
    find('#block-input').focus();
  }

  function openNewNoteDialog(defaultFolder = '') {
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const activeFolder = defaultFolder !== undefined && defaultFolder !== null
      ? defaultFolder
      : (() => {
          const currentFolder = vaultGraph?.nodeMap.get(activeNoteIdentity)?.folder || '';
          return currentFolder && currentFolder !== '根目录' && currentFolder !== '待建节点' ? currentFolder : '';
        })();
    openCodeDialog('newNote', '05-新思考卡片', async (title, templateId, folder) => {
      const cleanFolder = String(folder || '').replace(/^\/+|\/+$/g, '');
      if (cleanFolder && cleanFolder.split('/').some(part => part === '..' || part === '.')) throw new Error('目录不能包含 . 或 .. 路径段');
      const customSource = templateId && templateId !== 'plaintext'
        ? renderSmartTemplate(templateId, { title }).source
        : '';
      await ctx.createAndOpenVaultNote(title, cleanFolder, customSource);
    }, { defaultFolder: activeFolder });
  }

  function openNewFolderDialog(parentFolder = '') {
    const cleanParent = String(parentFolder || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    const initialVal = cleanParent ? `${cleanParent}/新建目录` : '新建目录';
    openCodeDialog('newFolder', initialVal, async folderPath => {
      await ctx.createVaultFolderAndReveal(folderPath);
    });
  }

  function openMoveNoteDialog(noteId = ctx.getActiveNoteId()) {
    const vaultGraph = ctx.getVaultGraph();
    const targetNote = vaultGraph?.nodeMap.get(noteId);
    if (!targetNote?.exists) throw new Error('请选择要移动的知识库笔记');
    resetEditDialogFooter('确认移动');
    find('#edit-title').textContent = '移动笔记至目录';
    const container = find('#edit-content');
    container.replaceChildren();

    const summary = document.createElement('p');
    summary.className = 'delete-dialog-summary';
    summary.textContent = `当前笔记：《${targetNote.cleanTitle || targetNote.title}》（原路径：${targetNote.relativePath}）`;
    container.append(summary);

    const folderField = document.createElement('div');
    folderField.className = 'appearance-field note-folder-field';
    const folderLabel = document.createElement('label');
    folderLabel.setAttribute('for', 'move-note-folder-input');
    folderLabel.textContent = '目标目录（留空或填 / 表示移动至根目录，支持直接输入新多级目录）';
    const folderInput = document.createElement('input');
    folderInput.id = 'move-note-folder-input';
    folderInput.type = 'text';
    folderInput.className = 'dialog-single-input';
    folderInput.placeholder = '/（根目录）';
    folderInput.value = targetNote.folder && targetNote.folder !== '根目录' ? targetNote.folder : '';
    folderField.append(folderLabel, folderInput);

    const allFolders = collectAllKnownFolders();
    const pickerDrawer = document.createElement('details');
    pickerDrawer.className = 'folder-picker-drawer';
    pickerDrawer.id = 'move-note-folder-picker';
    pickerDrawer.open = true;
    const pickerSummary = document.createElement('summary');
    pickerSummary.textContent = `快速筛选与点选已有目录（共 ${allFolders.length + 1} 项）`;
    const pickerBody = document.createElement('div');
    pickerBody.className = 'folder-picker-body';
    const pickerSearch = document.createElement('input');
    pickerSearch.type = 'search';
    pickerSearch.id = 'move-note-folder-search';
    pickerSearch.placeholder = '输入关键字快速筛选目录...';
    const pickerList = document.createElement('div');
    pickerList.className = 'folder-picker-list';

    const renderMoveFolderOptions = (q = '') => {
      pickerList.replaceChildren();
      const needle = q.trim().toLowerCase();
      const candidates = ['', ...allFolders].filter(f => !needle || (f || '/ 根目录').toLowerCase().includes(needle));
      for (const f of candidates.slice(0, 80)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'folder-picker-option' + (folderInput.value.trim() === f ? ' is-selected' : '');
        btn.dataset.pickMoveFolder = f;
        const depth = f ? f.split('/').length - 1 : 0;
        btn.style.paddingLeft = `${8 + depth * 12}px`;
        btn.textContent = f ? `📁 ${f}` : '🏠 /（知识库根目录）';
        btn.onclick = () => {
          folderInput.value = f;
          for (const el of pickerList.querySelectorAll('.folder-picker-option')) {
            el.classList.toggle('is-selected', el.dataset.pickMoveFolder === f);
          }
        };
        pickerList.append(btn);
      }
    };
    pickerSearch.oninput = () => renderMoveFolderOptions(pickerSearch.value);
    renderMoveFolderOptions();
    pickerBody.append(pickerSearch, pickerList);
    pickerDrawer.append(pickerSummary, pickerBody);
    folderField.append(pickerDrawer);
    container.append(folderField);

    dialogApply = async () => {
      await ctx.moveNoteToFolder(targetNote.id, folderInput.value.trim());
    };
    find('#edit-dialog').showModal();
    folderInput.focus();
  }

  function openMoveFolderDialog(folderPath = '', mode = 'move') {
    const cleanFolder = String(folderPath || '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    if (!cleanFolder || cleanFolder === '根目录') throw new Error('请选择要重命名或移动的子目录');
    const parts = cleanFolder.split('/');
    const baseName = parts[parts.length - 1];
    const currentParent = parts.slice(0, -1).join('/');
    const srcLower = cleanFolder.toLowerCase();
    const vaultGraph = ctx.getVaultGraph();
    const childNoteCount = (vaultGraph?.notes || []).filter(n =>
      String(n.relativePath || '').toLowerCase().startsWith(srcLower + '/'),
    ).length;

    resetEditDialogFooter(mode === 'rename' ? '确认重命名目录' : '确认移动目录');
    find('#edit-title').textContent = mode === 'rename' ? '重命名目录与引用同步' : '移动整个目录至其他层级';
    const container = find('#edit-content');
    container.replaceChildren();

    const summary = document.createElement('p');
    summary.className = 'delete-dialog-summary';
    summary.textContent = `当前目录：「${cleanFolder}」（内含 ${childNoteCount} 篇笔记，自动同步所有带路径前缀的 [[双链]] 引用）`;
    container.append(summary);

    const nameField = document.createElement('div');
    nameField.className = 'appearance-field note-folder-field';
    const nameLabel = document.createElement('label');
    nameLabel.setAttribute('for', 'move-folder-name-input');
    nameLabel.textContent = '目录名称';
    const nameInput = document.createElement('input');
    nameInput.id = 'move-folder-name-input';
    nameInput.type = 'text';
    nameInput.className = 'dialog-single-input';
    nameInput.value = baseName;
    nameField.append(nameLabel, nameInput);
    container.append(nameField);

    const parentField = document.createElement('div');
    parentField.className = 'appearance-field note-folder-field';
    const parentLabel = document.createElement('label');
    parentLabel.setAttribute('for', 'move-folder-parent-input');
    parentLabel.textContent = '所属父级目录（留空或填 / 表示放在根目录，支持直接输入新多级父目录）';
    const parentInput = document.createElement('input');
    parentInput.id = 'move-folder-parent-input';
    parentInput.type = 'text';
    parentInput.className = 'dialog-single-input';
    parentInput.placeholder = '/（根目录）';
    parentInput.value = currentParent;
    parentField.append(parentLabel, parentInput);

    const allFolders = collectAllKnownFolders().filter(f => {
      const fl = f.toLowerCase();
      return fl !== srcLower && !fl.startsWith(srcLower + '/');
    });
    const pickerDrawer = document.createElement('details');
    pickerDrawer.className = 'folder-picker-drawer';
    pickerDrawer.id = 'move-folder-picker';
    pickerDrawer.open = mode === 'move';
    const pickerSummary = document.createElement('summary');
    pickerSummary.textContent = `选择目标父目录（共 ${allFolders.length + 1} 项，已自动排除自身与子目录）`;
    const pickerBody = document.createElement('div');
    pickerBody.className = 'folder-picker-body';
    const pickerSearch = document.createElement('input');
    pickerSearch.type = 'search';
    pickerSearch.id = 'move-folder-search';
    pickerSearch.placeholder = '输入关键字快速筛选父目录...';
    const pickerList = document.createElement('div');
    pickerList.className = 'folder-picker-list';

    const renderParentOptions = (q = '') => {
      pickerList.replaceChildren();
      const needle = q.trim().toLowerCase();
      const candidates = ['', ...allFolders].filter(f => !needle || (f || '/ 根目录').toLowerCase().includes(needle));
      for (const f of candidates.slice(0, 80)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'folder-picker-option' + (parentInput.value.trim() === f ? ' is-selected' : '');
        btn.dataset.pickParentFolder = f;
        const depth = f ? f.split('/').length - 1 : 0;
        btn.style.paddingLeft = `${8 + depth * 12}px`;
        btn.textContent = f ? `📁 ${f}` : '🏠 /（知识库根目录）';
        btn.onclick = () => {
          parentInput.value = f;
          for (const el of pickerList.querySelectorAll('.folder-picker-option')) {
            el.classList.toggle('is-selected', el.dataset.pickParentFolder === f);
          }
        };
        pickerList.append(btn);
      }
    };
    pickerSearch.oninput = () => renderParentOptions(pickerSearch.value);
    renderParentOptions();
    pickerBody.append(pickerSearch, pickerList);
    pickerDrawer.append(pickerSummary, pickerBody);
    parentField.append(pickerDrawer);
    container.append(parentField);

    dialogApply = async () => {
      await ctx.moveFolderToTarget({
        sourceFolder: cleanFolder,
        targetParentFolder: parentInput.value.trim(),
        newFolderName: nameInput.value.trim(),
      });
    };
    find('#edit-dialog').showModal();
    if (mode === 'rename') {
      nameInput.focus();
      nameInput.select();
    } else {
      parentInput.focus();
    }
  }

  function openDeleteVaultDialog({ noteId = '', folderPath = '' } = {}) {
    const cleanFolder = String(folderPath || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    const targetNoteId = noteId || (!cleanFolder ? ctx.getActiveNoteId() : '');
    const vaultState = ctx.getVaultState();
    const previewPlan = planVaultDelete(vaultState.notes, {
      noteId: targetNoteId,
      folderPath: cleanFolder,
      cleanReferences: true,
      deleteReferencingFiles: false,
    });
    resetEditDialogFooter('确认删除');
    find('#edit-title').textContent = cleanFolder ? '删除目录与引用清理' : '删除笔记与引用清理';
    const container = find('#edit-content');
    container.replaceChildren();

    const targetSummary = document.createElement('p');
    targetSummary.className = 'delete-dialog-summary';
    if (cleanFolder) {
      targetSummary.textContent = `即将删除目录「${cleanFolder}」（包含 ${previewPlan.deletedNotes.length} 篇笔记文件）。`;
    } else {
      const first = previewPlan.deletedNotes[0];
      targetSummary.textContent = `即将删除笔记《${first?.title || '未命名'}》（路径：${first?.relativePath || ''}）。`;
    }
    container.append(targetSummary);

    const refBox = document.createElement('div');
    refBox.className = 'delete-reference-box';
    refBox.id = 'delete-reference-summary';
    if (previewPlan.referencingNotes.length > 0) {
      const refHead = document.createElement('strong');
      refHead.textContent = `检测到 ${previewPlan.referencingNotes.length} 篇其他笔记包含指向该目标的 ${previewPlan.cleanedReferenceCount} 处 [[双链]] / ![[嵌入]] 引用：`;
      const refList = document.createElement('ul');
      refList.className = 'delete-reference-list';
      for (const ref of previewPlan.referencingNotes.slice(0, 8)) {
        const li = document.createElement('li');
        li.textContent = `《${ref.title}》（${ref.relativePath} · ${ref.referenceCount} 处引用）`;
        refList.append(li);
      }
      refBox.append(refHead, refList);
    } else {
      refBox.textContent = '全库无其他笔记引用该目标，删除后不会遗留断链或待建节点。';
    }
    container.append(refBox);

    const cleanLabel = document.createElement('label');
    cleanLabel.className = 'checkbox-setting';
    const cleanChk = document.createElement('input');
    cleanChk.type = 'checkbox';
    cleanChk.id = 'delete-clean-refs-checkbox';
    cleanChk.checked = true;
    cleanLabel.append(cleanChk, document.createTextNode('自动清除其他笔记中指向该目标的 [[双链]] 与 ![[嵌入]] 引用（消除断链与待建节点）'));
    container.append(cleanLabel);

    const cascadeLabel = document.createElement('label');
    cascadeLabel.className = 'checkbox-setting';
    const cascadeChk = document.createElement('input');
    cascadeChk.type = 'checkbox';
    cascadeChk.id = 'delete-referencing-files-checkbox';
    cascadeChk.checked = false;
    cascadeChk.disabled = previewPlan.referencingNotes.length === 0;
    cascadeLabel.append(
      cascadeChk,
      document.createTextNode(`同时删除所有引用该目标的关联笔记文件（共 ${previewPlan.referencingNotes.length} 篇关联文件）`),
    );
    container.append(cascadeLabel);

    dialogApply = async () => {
      const finalPlan = planVaultDelete(ctx.getVaultState().notes, {
        noteId: targetNoteId,
        folderPath: cleanFolder,
        cleanReferences: cleanChk.checked,
        deleteReferencingFiles: cascadeChk.checked,
      });
      await ctx.executeVaultDeletePlan(finalPlan);
    };
    find('#edit-dialog').showModal();
  }

  function tableDialog() {
    resetEditDialogFooter('确定');
    find('#edit-title').textContent = '插入表格';
    find('#edit-content').innerHTML = '<div class="table-size"><label>行数<input type="number" id="table-rows" min="2" max="100" value="3" required></label><label>列数<input type="number" id="table-columns" min="1" max="20" value="3" required></label></div>';
    dialogApply = () => {
      const rows = Math.min(100, Math.max(2, Number(find('#table-rows').value)));
      const columns = Math.min(20, Math.max(1, Number(find('#table-columns').value)));
      const header = '| ' + Array.from({ length: columns }, (_, index) => '列 ' + (index + 1)).join(' | ') + ' |';
      const separator = '| ' + Array(columns).fill('---').join(' | ') + ' |';
      const row = '| ' + Array(columns).fill(' ').join(' | ') + ' |';
      ctx.insert('\n\n' + [header, separator, ...Array(rows - 1).fill(row)].join('\n') + '\n\n');
    };
    find('#edit-dialog').showModal();
  }

  function bindEvents() {
    window.__inkloomToggleFolderRecursive = (folderPath, mode = 'toggle') =>
      applyFolderTreeRecursiveAction(folderPath, mode, true);
    window.__inkloomBindFolderManuscript = bindFolderAsManuscriptNote;

    find('#vault-filter-input')?.addEventListener('input', event => {
      vaultFilterText = event.target.value;
      renderVaultSidebar();
    });
    find('#vault-sort-select')?.addEventListener('change', event => {
      const settings = ctx.getSettings();
      settings.vaultTreeSort = event.target.value;
      sidebarSignature = '';
      renderVaultSidebar();
      void ctx.persistSettings();
    });
    find('#edit-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        await dialogApply?.();
        find('#edit-dialog').close();
      } catch (error) {
        ctx.showError(error);
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  return {
    invalidateSidebarSignature,
    getSelectedTreeFolderPath,
    getActiveTagFilter,
    resetEditDialogFooter,
    setDialogApply,
    collectAllKnownFolders,
    hideTreeContextMenu,
    showTreeContextMenu,
    applyFolderTreeRecursiveAction,
    bindFolderAsManuscriptNote,
    handleTreeNoteRowClick,
    handleBatchBarClick,
    filterByTag,
    renderVaultSidebar,
    openCodeDialog,
    openNewNoteDialog,
    openNewFolderDialog,
    openMoveNoteDialog,
    openMoveFolderDialog,
    openDeleteVaultDialog,
    tableDialog,
    bindEvents,
  };
}
