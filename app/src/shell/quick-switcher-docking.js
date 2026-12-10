import {
  Sparkles, FileText, Heading2, Settings2, Plus, Table2, ImagePlus, FilePlus2,
  Search, Download, Link, Maximize, History, Network, Calendar, Columns2, BookOpen, ShieldCheck, Code2,
} from 'lucide';
import { createLucideElement } from './app-template.js';
import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import { stripNumericPrefix, localDate } from '../../../core/vault-graph.mjs';
import { recordMruVisit } from '../../../core/database-query.mjs';
import { appendQuickThoughtToSource } from '../../../core/in-place-copilot.mjs';
import { computePeriodicNoteSpec, compilePeriodicNoteMarkdown } from '../../../core/workspace-model.mjs';
import { extractFlashcardsFromNotes } from '../../../core/spaced-repetition.mjs';
import {
  validateSecondaryWindowSpec,
  detectTabTearOffGesture,
  createSyncEnvelope,
  reconcileCrossWindowNoteUpdate,
} from '../../../core/multi-window-docking.mjs';
import { buildComboboxAriaState } from '../../../core/ime-a11y-guard.mjs';

const quickSwitcherCategories = [
  ['all', '全部', Sparkles, 'teal'],
  ['notes', '笔记', FileText, 'blue'],
  ['headings', '章节标题', Heading2, 'amber'],
  ['commands', '工作台命令', Settings2, 'indigo'],
  ['ghosts', '待建主题', Plus, 'purple'],
];

export function createQuickSwitcherAndDockingController(ctx) {
  const find = selector => document.querySelector(selector);
  let quickSwitcherCategory = 'all';
  let quickSwitcherIndex = 0;
  let quickSwitcherMruStack = [];
  let draggingNoteTab = '';
  let multiWindowDialogRenderer = null;

  const startupState = ctx.getStartupState();
  const multiWindowState = {
    windowId: startupState?.windowId || 'primary',
    isSecondary: Boolean(startupState?.isSecondary),
    activeWindowCount: Number(startupState?.activeWindowCount) || 1,
    windows: Array.isArray(startupState?.windows) ? startupState.windows : [],
    lastSyncMessage: '主副窗口共享单实例 VaultStore 锁与跨窗实时同步总线',
  };

  function setMultiWindowDialogRenderer(rendererFn) {
    multiWindowDialogRenderer = rendererFn;
  }

  function pushQuickSwitcherMru(entry) {
    quickSwitcherMruStack = recordMruVisit(quickSwitcherMruStack, entry, 12);
  }

  function updateMultiWindowBadge() {
    const hubLabel = find('#multi-window-hub-label');
    if (hubLabel) {
      hubLabel.textContent = `多屏协同副窗口管理 (${multiWindowState.activeWindowCount})`;
    }
  }

  async function openTargetInSecondaryWindow(rawSpec = {}) {
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const documentInfo = ctx.getDocumentInfo();
    const activeNode = vaultGraph?.nodeMap.get(activeNoteIdentity);
    const spec = validateSecondaryWindowSpec({
      targetType: rawSpec.targetType || 'note',
      targetId: rawSpec.targetId ?? (rawSpec.targetType && rawSpec.targetType !== 'note' ? '' : activeNoteIdentity),
      title: rawSpec.title || activeNode?.cleanTitle || activeNode?.title || stripNumericPrefix(documentInfo.name),
      relativePath: rawSpec.relativePath ?? (rawSpec.targetType && rawSpec.targetType !== 'note' ? '' : (activeNode?.relativePath || documentInfo.relativePath || '')),
      readerPage: rawSpec.readerPage,
      readerCfi: rawSpec.readerCfi,
    });
    const res = await ctx.call('openSecondaryWindow', {
      ...spec,
      path: rawSpec.path || activeNode?.path || documentInfo.path || '',
    });
    multiWindowState.activeWindowCount = Number(res?.activeWindowCount) || (multiWindowState.activeWindowCount + 1);
    if (Array.isArray(res?.windows)) multiWindowState.windows = res.windows;
    multiWindowState.lastSyncMessage = `已拆出独立副窗口「${spec.title}」（类型：${spec.targetType} · 活跃窗口 ${multiWindowState.activeWindowCount} 个）`;
    updateMultiWindowBadge();
    if (find('#multi-window-dialog')?.open) multiWindowDialogRenderer?.();
    ctx.toast(`↗ 已在独立副窗口打开「${spec.title}」（当前共 ${multiWindowState.activeWindowCount} 个窗口协同）`);
    return res;
  }

  async function refreshWindowsList() {
    try {
      const res = await ctx.call('listWindows');
      if (res) {
        multiWindowState.activeWindowCount = Number(res.activeWindowCount) || 1;
        multiWindowState.windows = Array.isArray(res.windows) ? res.windows : [];
        updateMultiWindowBadge();
      }
    } catch {}
  }

  async function broadcastSyncTest() {
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const activeNode = vaultGraph?.nodeMap.get(activeNoteIdentity);
    const envelope = createSyncEnvelope({
      eventType: 'wikilink-navigate',
      sourceWindowId: multiWindowState.windowId || 'primary',
      payload: {
        noteId: activeNoteIdentity,
        title: activeNode?.cleanTitle || activeNode?.title || ctx.getDocumentInfo().name,
      },
    });
    const res = await ctx.call('broadcastWindowEvent', envelope);
    multiWindowState.lastSyncMessage = `✓ 已向 ${res?.delivered ?? 0} 个副窗口广播跨窗双链同步事件（目标：《${envelope.payload.title}》）`;
    multiWindowDialogRenderer?.();
  }

  async function closeSecondaryWindowById(targetWindowId) {
    const res = await ctx.call('closeSecondaryWindow', { targetWindowId });
    multiWindowState.activeWindowCount = Number(res?.activeWindowCount) || 1;
    multiWindowState.windows = Array.isArray(res?.windows) ? res.windows : [];
    if (targetWindowId === 'all') {
      multiWindowState.lastSyncMessage = '已关闭全部独立副窗口，当前保留主工作区窗口';
    }
    updateMultiWindowBadge();
    multiWindowDialogRenderer?.();
  }

  function renderTopDewdropTabs() {
    if (draggingNoteTab) return;
    const siblingHost = find('#dewdrop-sibling-tabs');
    const cornerWrap = find('#corner-fold-wrap');
    const cornerLabel = find('#corner-fold-label');
    const cornerMenu = find('#corner-overflow-menu');
    const cornerFold = find('#corner-fold-dewdrop');
    if (!siblingHost || !cornerWrap || !cornerLabel || !cornerMenu) return;

    const vaultGraph = ctx.getVaultGraph();
    const vaultState = ctx.getVaultState();
    const settings = ctx.getSettings();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const documentInfo = ctx.getDocumentInfo();
    const allNotes = vaultGraph?.notes || [];
    const opened = ctx.getOpenedEntries();
    const openedNotes = allNotes.filter(note => note.id === activeNoteIdentity || opened.some(entry => entry.id === note.id || entry.info.noteId === note.id || (entry.info.path && entry.info.path.toLowerCase() === note.path?.toLowerCase())));
    const vaultKey = vaultState.vaultId || vaultState.vaultPath || 'default';
    const preferred = settings.noteTabOrder?.[vaultKey] || [];
    const order = [...preferred.filter(id => openedNotes.some(note => note.id === id)), ...openedNotes.map(note => note.id).filter(id => !preferred.includes(id))];
    const otherNotes = openedNotes.filter(note => note.id !== activeNoteIdentity).sort((first, second) => order.indexOf(first.id) - order.indexOf(second.id));

    const reorder = (sourceId, targetId, after = false) => {
      if (sourceId === targetId || !order.includes(sourceId) || !order.includes(targetId)) return;
      const next = order.filter(id => id !== sourceId);
      next.splice(next.indexOf(targetId) + (after ? 1 : 0), 0, sourceId);
      settings.noteTabOrder = { ...(settings.noteTabOrder || {}), [vaultKey]: next };
      void ctx.persistSettings();
      renderTopDewdropTabs();
    };

    const enableReordering = (tab, noteId) => {
      tab.draggable = true;
      tab.dataset.tabNoteId = noteId;
      tab.style.order = String(order.indexOf(noteId));
      let dragStartPt = null;
      let dropHandledInBar = false;
      tab.ondragstart = event => {
        draggingNoteTab = noteId;
        dropHandledInBar = false;
        dragStartPt = { x: event.clientX, y: event.clientY };
        event.dataTransfer?.setData('application/x-inkloom-note-tab', noteId);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      };
      tab.ondragover = event => { if (draggingNoteTab) { event.preventDefault(); tab.classList.add('tab-drop-target'); } };
      tab.ondragleave = () => tab.classList.remove('tab-drop-target');
      tab.ondrop = event => {
        event.preventDefault();
        dropHandledInBar = true;
        const sourceId = event.dataTransfer?.getData('application/x-inkloom-note-tab') || draggingNoteTab;
        draggingNoteTab = '';
        tab.classList.remove('tab-drop-target');
        reorder(sourceId, noteId);
      };
      tab.ondragend = event => {
        const draggedId = draggingNoteTab || noteId;
        draggingNoteTab = '';
        const barBounds = find('#top-dewdrop-bar')?.getBoundingClientRect() || { top: 0, bottom: 36 };
        if (!dropHandledInBar && dragStartPt && (event.clientX || event.clientY)) {
          const gesture = detectTabTearOffGesture(dragStartPt, { x: event.clientX, y: event.clientY }, barBounds);
          if (gesture.tearOff) {
            const targetNote = vaultGraph?.nodeMap.get(draggedId);
            void openTargetInSecondaryWindow({
              targetType: 'note',
              targetId: draggedId,
              title: targetNote?.cleanTitle || targetNote?.title || documentInfo.name,
              relativePath: targetNote?.relativePath || documentInfo.relativePath || '',
              path: targetNote?.path || documentInfo.path || '',
            }).catch(ctx.showError);
          }
        }
        renderTopDewdropTabs();
      };
      tab.onkeydown = event => {
        if (event.altKey && event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          const offset = event.key === 'ArrowLeft' ? -1 : 1;
          const targetId = order[order.indexOf(noteId) + offset];
          if (targetId) reorder(noteId, targetId, offset > 0);
          return;
        }
        if ((event.key === 'Enter' || event.key === ' ') && tab.tagName !== 'BUTTON' && event.target === tab) {
          event.preventDefault();
          tab.click();
        }
      };
    };

    const activeDewdrop = find('#active-file-dewdrop');
    if (activeDewdrop) {
      activeDewdrop.tabIndex = 0;
      enableReordering(activeDewdrop, activeNoteIdentity);
    }
    const visibleSiblings = otherNotes.slice(0, 2);
    const overflowNotes = otherNotes.slice(2);
    siblingHost.replaceChildren();
    for (const note of visibleSiblings) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'dewdrop-tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', 'false');
      tab.tabIndex = -1;
      tab.dataset.dewdropNoteId = note.id;
      const cleanLabel = note.cleanTitle || note.title || note.name;
      tab.title = `切换页签：${cleanLabel}`;
      const dot = document.createElement('i');
      dot.className = 'dewdrop-tab-dot is-muted';
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'dewdrop-tab-title';
      label.textContent = cleanLabel;
      tab.append(dot, label);
      enableReordering(tab, note.id);
      siblingHost.append(tab);
    }
    if (!overflowNotes.length) {
      cornerWrap.hidden = true;
      cornerMenu.hidden = true;
      cornerFold?.setAttribute('aria-expanded', 'false');
      cornerMenu.replaceChildren();
      return;
    }
    cornerWrap.hidden = false;
    cornerLabel.textContent = `+${overflowNotes.length} 折叠页签 ▾`;
    cornerMenu.replaceChildren();
    const menuHeader = document.createElement('div');
    menuHeader.className = 'corner-overflow-title';
    menuHeader.innerHTML = `<span>边角折叠页签（共 ${overflowNotes.length} 篇）</span><span>点击切换</span>`;
    cornerMenu.append(menuHeader);
    for (const note of overflowNotes.slice(0, 18)) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'corner-overflow-item';
      item.setAttribute('role', 'menuitem');
      item.dataset.dewdropNoteId = note.id;
      const titleSpan = document.createElement('span');
      titleSpan.className = 'corner-overflow-item-title';
      titleSpan.textContent = note.cleanTitle || note.title || note.name;
      const folderSmall = document.createElement('small');
      folderSmall.textContent = note.folder || '根目录';
      item.append(titleSpan, folderSmall);
      cornerMenu.append(item);
    }
  }

  function openQuickSwitcher(opener = document.activeElement) {
    const dialog = find('#quick-switcher-dialog');
    ctx.rememberDialogOpener?.(dialog, opener);
    const input = find('#quick-switcher-input');
    input.value = '';
    quickSwitcherCategory = 'all';
    quickSwitcherIndex = 0;
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    if (!quickSwitcherMruStack.length && activeNoteIdentity && vaultGraph?.nodeMap.get(activeNoteIdentity)?.exists) {
      const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
      pushQuickSwitcherMru({
        kind: 'note',
        noteId: activeNode.id,
        title: activeNode.title,
        folder: activeNode.folder,
        heading: '',
      });
    }
    renderQuickSwitcherList('');
    dialog.showModal();
    input.focus();
  }

  function renderQuickSwitcherList(query = '') {
    const filtersBar = find('#quick-switcher-filters');
    const list = find('#quick-switcher-list');
    list.replaceChildren();
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    const q = query.trim().toLowerCase();

    const noteItems = [];
    for (const note of vaultGraph.notes) {
      const hay = [note.title, note.cleanTitle, note.name, note.folder, ...note.tags.map(t => '#' + t), ...note.aliases].join(' ').toLowerCase();
      if (!q || hay.includes(q)) {
        noteItems.push({
          category: 'notes',
          iconDef: FileText,
          tone: 'blue',
          badge: '笔记',
          title: note.title,
          subtitle: `${note.folder} · ${note.tags.map(t => '#' + t).join(' ') || '无标签'} · ${note.degree} 条双链`,
          run: () => ctx.openVaultNoteById(note.id),
        });
      }
    }

    const headingItems = [];
    for (const note of vaultGraph.notes) {
      for (const h of note.headings || []) {
        const hay = `${note.title} ${note.cleanTitle} ${h.text}`.toLowerCase();
        if (!q || hay.includes(q)) {
          headingItems.push({
            category: 'headings',
            iconDef: Heading2,
            tone: 'amber',
            badge: `H${h.level} 章节`,
            title: `${note.title} # ${h.text}`,
            subtitle: `定位至《${note.cleanTitle}》第 H${h.level} 级章节`,
            run: () => ctx.openVaultNoteById(note.id, h.text),
          });
        }
      }
    }

    const ghostItems = [];
    for (const ghost of vaultGraph.nodes.filter(n => n.ghost)) {
      if (!q || ghost.title.toLowerCase().includes(q)) {
        ghostItems.push({
          category: 'ghosts',
          iconDef: Plus,
          tone: 'purple',
          badge: '待建',
          title: `新建待建主题：${ghost.title}`,
          subtitle: `已被引用 ${ghost.inDegree} 次 · 点击立即创建`,
          run: () => ctx.createAndOpenVaultNote(ghost.cleanTitle),
        });
      }
    }

    const dialogs = ctx.getLazyDialogs();
    const commandDefs = [
      { iconDef: ShieldCheck, title: '🩺 打开全库守护与体检中心 (Vault Doctor Hub)', subtitle: '统一管理 YAML 模式规范器、本地附件管家、跨笔记内嵌修复、全库正则替换与 SHA-256 便携归档', run: () => ctx.action('open-vault-doctor-hub') },
      { iconDef: Code2, title: '✨ 切换源码栏双链与任务轻量预览 (CM6 Live Preview)', subtitle: '在源码栏非光标行将 [[双链]] 与 - [ ] 待办任务渲染为可点击轻量微件，光标进入即展开源码', run: () => ctx.action('source-live-preview') },
      { iconDef: Table2, title: '🧬 全库 YAML 属性模式规范器与元数据一致性体检', subtitle: '推断属性类型分布，统一 YYYY-MM-DD 日期、tags/aliases 数组、status 枚举并清理空白键（支持一键撤销）', run: () => dialogs.openYamlSchemaDialog() },
      { iconDef: ImagePlus, title: '🖼️ 笔记本地图片与附件管家 (Orphan Assets & Base64 Slimmer)', subtitle: '扫描未引用孤立附件、失效图片路径，并将内嵌 Base64 图片转存至本地 assets/ 相对路径', run: () => dialogs.openAssetManagerDialog() },
      { iconDef: FilePlus2, title: '🌐 网页剪藏与剪贴板富文本无损净化入库 (Offline Web Clipper)', subtitle: '离线剥离脚本与广告横幅，将剪贴板富文本或本地 .html 网页还原为带溯源 YAML 的纯净 Markdown 笔记', run: () => dialogs.openWebClipperDialog() },
      { iconDef: Search, title: '🔍 全库正则 / 跨文件受控预览查找替换与 YAML 属性重命名', subtitle: '支持正则表达式、跳过代码块、保护 [[双链]] 目标、逐行红绿 Diff 预览与一键整批回退', run: () => dialogs.openVaultReplaceDialog() },
      { iconDef: Download, title: '📦 全库便携归档与 SHA-256 验签还原 (.inkloom-vault.zip)', subtitle: '将当前知识库多级目录笔记与 SHA-256 清单一键打包导出，或对归档包执行零损验签与差异还原', run: () => dialogs.openVaultArchiveDialog() },
      { iconDef: Link, title: '🔗 跨笔记 ![[块引用 / 章节]] 内嵌健康巡检与一键对齐', subtitle: '扫描当前笔记或全库跨笔记块引用与章节内嵌，支持实时预览、原位跳源与锚点改名修复', run: () => dialogs.openEmbedInspectorDialog() },
      { iconDef: Download, title: '从 OneNote 迁入', subtitle: '选择来源、页面与目标目录，核对后写入；真实 COM 与复杂附件迁移尚未认证', run: () => dialogs.openOneNoteComDialog() },
      { iconDef: Sparkles, title: '⚡ 闪念静默快记 (Quick Append to Daily)', subtitle: '不离开当前写作笔记，后台附带 [HH:mm] 时间戳静默追加到今日手记', run: () => openQuickAppendDialog() },
      { iconDef: ImagePlus, title: '🖼️ 生成当前笔记知识金句分享卡片 (SVG / PNG)', subtitle: '支持书卷清透/暗夜黑金/莫兰迪青瓷/苍穹靛青四款主题，离线导出矢量 SVG 或高清 PNG', run: () => dialogs.openShareCardDialog() },
      { iconDef: Maximize, title: '📽️ 开启当前笔记全屏幻灯片演示 (Slide Deck Presenter)', subtitle: '按 --- 分隔符或 ## 二级标题自动分页，支持方向键翻页与演讲者备注', run: () => dialogs.openSlidePresenter() },
      { iconDef: History, title: '🕒 打开当前笔记逐行历史 Diff 与局部回滚', subtitle: '对比当前草稿与磁盘保存版/初始版，支持按差异块一键局部还原', run: () => dialogs.openNoteDiffDialog() },
      { iconDef: Network, title: '切换万象知识图谱 (Global Graph)', subtitle: '全屏查看知识星图、孤岛笔记与待建节点', run: () => ctx.toggleGlobalGraph() },
      { iconDef: Calendar, title: '打开或创建今日手记 (Daily Note)', subtitle: '一键记录今日灵感并织入知识库', run: () => ctx.action('daily-note') },
      { iconDef: Calendar, title: '打开或创建本周周报手记 (Weekly Note)', subtitle: '按 ISO 周自动聚合本周活跃笔记、已完成待办与闪卡负荷', run: () => ctx.action('periodic-weekly') },
      { iconDef: Calendar, title: '打开或创建本月复盘手记 (Monthly Note)', subtitle: '按自然月自动汇总月度知识沉淀与待推进重点', run: () => ctx.action('periodic-monthly') },
      { iconDef: Calendar, title: '打开或创建本季规划手记 (Quarterly Note)', subtitle: '按季度梳理北极星目标、里程碑与路线复盘', run: () => ctx.action('periodic-quarterly') },
      { iconDef: FilePlus2, title: '在知识库中新建笔记（含 6 套场景模板）', subtitle: '输入标题或选择原子概念卡/康奈尔笔记/会议纪要等动态模板', run: () => ctx.action('vault-new-note') },
      { iconDef: Columns2, title: '开启或关闭分屏对照参考笔记', subtitle: '在右侧独立窗格对照阅读并一键插入引文', run: () => ctx.toggleReferencePane() },
      { iconDef: Sparkles, title: '打开智识工作台（问答 / 闪卡 / 织网 / 健康诊断）', subtitle: '进入混合检索问答、SM-2记忆闪卡与Obsidian兼容诊断', run: () => ctx.getWorkbench()?.openViewById('ai-assistant:ai-view') },
      { iconDef: BookOpen, title: '打开全界面操作手册与语法速查 (F1)', subtitle: '查看从上到下、从左到右图文指南与快捷语法', run: () => ctx.action('open-guide') },
    ];
    const commandItems = [];
    for (const cmd of commandDefs) {
      if (!q || cmd.title.toLowerCase().includes(q) || cmd.subtitle.toLowerCase().includes(q)) {
        commandItems.push({
          category: 'commands',
          iconDef: cmd.iconDef,
          tone: 'indigo',
          badge: '命令',
          title: cmd.title,
          subtitle: cmd.subtitle,
          run: cmd.run,
        });
      }
    }

    const counts = {
      all: noteItems.length + headingItems.length + commandItems.length + ghostItems.length,
      notes: noteItems.length,
      headings: headingItems.length,
      commands: commandItems.length,
      ghosts: ghostItems.length,
    };

    if (filtersBar) {
      filtersBar.replaceChildren();
      for (const [catId, label, IconComp, tone] of quickSwitcherCategories) {
        const isSelected = quickSwitcherCategory === catId;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.id = `qs-filter-tab-${catId}`;
        pill.className = 'ux-pill-option';
        pill.setAttribute('role', 'tab');
        pill.setAttribute('aria-controls', 'quick-switcher-list');
        pill.dataset.qsCategory = catId;
        pill.dataset.pillTone = tone;
        pill.setAttribute('aria-selected', String(isSelected));
        pill.tabIndex = isSelected ? 0 : -1;
        pill.append(
          createLucideElement(IconComp, { width: 13, height: 13, 'aria-hidden': 'true' }),
          Object.assign(document.createElement('span'), { textContent: `${label} (${counts[catId]})` }),
        );
        pill.onclick = () => {
          quickSwitcherCategory = catId;
          quickSwitcherIndex = 0;
          renderQuickSwitcherList(find('#quick-switcher-input').value);
          find('#quick-switcher-input').focus();
        };
        filtersBar.append(pill);
      }
    }

    const mruItems = [];
    if (!q) {
      for (const mru of quickSwitcherMruStack) {
        if (mru.kind === 'raw') {
          mruItems.push({
            category: 'recent',
            mruKind: 'raw',
            isMru: true,
            iconDef: BookOpen,
            tone: 'teal',
            badge: '最近原件',
            title: mru.label,
            subtitle: mru.subtitle,
            run: () => ctx.openRawDocumentInReferencePane(mru.relativePath, { page: mru.page, cfi: mru.cfi }),
          });
        } else if (mru.kind === 'note' && vaultGraph.nodeMap.get(mru.noteId)?.exists) {
          mruItems.push({
            category: 'recent',
            mruKind: 'note',
            isMru: true,
            iconDef: History,
            tone: 'teal',
            badge: mru.heading ? '最近章节' : '最近访问',
            title: mru.label,
            subtitle: mru.subtitle,
            run: () => ctx.openVaultNoteById(mru.noteId, mru.heading || ''),
          });
        }
      }
    }

    const allItems = quickSwitcherCategory === 'notes'
      ? noteItems
      : quickSwitcherCategory === 'headings'
        ? headingItems
        : quickSwitcherCategory === 'commands'
          ? commandItems
          : quickSwitcherCategory === 'ghosts'
            ? ghostItems
            : [...mruItems, ...noteItems, ...headingItems, ...ghostItems, ...commandItems];

    const sliced = allItems.slice(0, 16);
    if (quickSwitcherIndex >= sliced.length) quickSwitcherIndex = 0;
    const qsInput = find('#quick-switcher-input');
    const comboboxAria = buildComboboxAriaState({
      listboxId: 'quick-switcher-list',
      optionPrefix: 'qs-opt',
      isOpen: sliced.length > 0,
      itemCount: sliced.length,
      activeIndex: sliced.length > 0 ? quickSwitcherIndex : -1,
    });
    if (qsInput) {
      for (const [attrName, attrVal] of Object.entries(comboboxAria.inputAttrs)) {
        if (attrName === 'aria-activedescendant' && !attrVal) qsInput.removeAttribute(attrName);
        else qsInput.setAttribute(attrName, attrVal);
      }
    }

    for (const [idx, item] of sliced.entries()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `qs-opt-${idx}`;
      btn.className = 'wikilink-suggest-item qs-result-item' + (idx === quickSwitcherIndex ? ' active' : '');
      btn.dataset.qsResultCategory = item.category;
      if (item.isMru) {
        btn.dataset.qsMru = 'true';
        btn.dataset.qsMruKind = item.mruKind || '';
      }
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === quickSwitcherIndex));
      const headRow = document.createElement('div');
      headRow.className = 'qs-item-head';
      const titleWrap = document.createElement('strong');
      titleWrap.className = 'qs-item-title';
      titleWrap.append(
        createLucideElement(item.iconDef, { width: 14, height: 14, 'aria-hidden': 'true' }),
        Object.assign(document.createElement('span'), { textContent: item.title }),
      );
      const kindBadge = document.createElement('span');
      kindBadge.className = 'property-pill qs-kind-pill';
      kindBadge.dataset.pillTone = item.tone;
      kindBadge.textContent = item.badge;
      headRow.append(titleWrap, kindBadge);
      const sub = document.createElement('small');
      sub.textContent = item.subtitle;
      btn.append(headRow, sub);
      btn.onclick = () => {
        find('#quick-switcher-dialog').close();
        Promise.resolve(item.run()).catch(ctx.showError);
      };
      list.append(btn);
    }
  }

  function openQuickAppendDialog(initialText = '') {
    const dialog = find('#quick-append-dialog');
    const input = find('#quick-append-input');
    const asTask = find('#quick-append-as-task');
    const targetSelect = find('#quick-append-target');
    if (!dialog || !input || !targetSelect) return;
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    targetSelect.replaceChildren(
      new Option('📅 今日手记（后台静默追加，不切页）', 'daily'),
      new Option(`📝 当前笔记（${stripNumericPrefix(ctx.getDocumentInfo().name) || '当前文档'}）`, 'active'),
    );
    for (const note of (vaultGraph?.notes || []).slice(0, 12)) {
      if (note.id !== activeNoteIdentity) {
        targetSelect.append(new Option(`📄 ${note.cleanTitle} (${note.folder})`, `note:${note.id}`));
      }
    }
    input.value = initialText;
    if (asTask) asTask.checked = false;
    dialog.showModal();
    input.focus();
  }

  async function submitQuickAppend() {
    const dialog = find('#quick-append-dialog');
    const input = find('#quick-append-input');
    const asTask = find('#quick-append-as-task');
    const targetVal = find('#quick-append-target')?.value || 'daily';
    const text = String(input?.value || '').trim();
    if (!text) throw new Error('请输入要追加的闪念或待办内容');

    if (targetVal === 'active') {
      ctx.flushRichEditor();
      const source = ctx.getDocumentSource();
      const appended = appendQuickThoughtToSource(source, text, { asTask: Boolean(asTask?.checked) });
      ctx.changeDocument(minimalChange(source, appended.source), 'command');
      ctx.flushRichEditor();
      if (dialog?.open) dialog.close();
      ctx.toast(`⚡ 已追加到当前笔记：${appended.entryLine}`);
      return;
    }

    let targetNote = null;
    const vaultState = ctx.getVaultState();
    if (targetVal.startsWith('note:')) {
      const targetId = targetVal.slice(5);
      targetNote = vaultState.notes.find(n => n.id === targetId);
    } else {
      const today = localDate();
      const dailyTitle = `今日手记-${today}`;
      targetNote = vaultState.notes.find(n => n.name.includes(today) || n.title?.includes(today));
      if (!targetNote) {
        const created = await ctx.createPluginNote(dailyTitle, {
          folder: 'journal',
          source: `---\ntitle: ${dailyTitle}\nstatus: 进行中\ncategory: 手记\ndate: ${today}\ntags:\n  - 今日手记\n---\n\n# ${dailyTitle}\n`,
          background: true,
        });
        targetNote = ctx.getVaultState().notes.find(n => n.id === created.id) || created;
      }
    }
    if (!targetNote) throw new Error('未找到目标追加笔记');

    if (targetNote.id === ctx.getActiveNoteId()) {
      ctx.flushRichEditor();
      const source = ctx.getDocumentSource();
      const appended = appendQuickThoughtToSource(source, text, { asTask: Boolean(asTask?.checked) });
      ctx.changeDocument(minimalChange(source, appended.source), 'command');
      ctx.flushRichEditor();
      await ctx.save();
    } else {
      const expectedSource = targetNote.source;
      const appended = appendQuickThoughtToSource(expectedSource, text, { asTask: Boolean(asTask?.checked) });
      await ctx.updateBackgroundNoteSource(targetNote.id, appended.source, expectedSource);
      await ctx.rebuildVaultGraph();
    }
    if (dialog?.open) dialog.close();
    ctx.toast(`⚡ 已静默追加到《${stripNumericPrefix(targetNote.name)}》，当前写作未中断`);
  }

  async function openOrCreatePeriodicNote(periodKind = 'weekly') {
    if (periodKind === 'daily') {
      await ctx.action('daily-note');
      return;
    }
    if (ctx.isDirty() && !await ctx.save()) return;
    const today = localDate();
    const spec = computePeriodicNoteSpec(periodKind, today);
    const vaultState = ctx.getVaultState();
    const existing = (vaultState?.notes || []).find(note => {
      const rel = String(note.relativePath || '').replaceAll('\\', '/').toLowerCase();
      const nm = String(note.name || '').toLowerCase();
      return rel === spec.relativePath.toLowerCase() || nm === spec.fileName.toLowerCase();
    });
    if (existing) {
      await ctx.openVaultNoteById(existing.id);
      ctx.getWorkbench()?.closeView();
      ctx.toast(`已打开${spec.label}：${spec.periodKey}`);
      return;
    }
    const srData = extractFlashcardsFromNotes(vaultState?.notes || [], { today });
    const compiled = compilePeriodicNoteMarkdown(vaultState?.notes || [], {
      periodKind,
      referenceDate: today,
      dueFlashcardCount: srData?.dueCards || 0,
    });
    await ctx.createAndOpenVaultNote(spec.periodKey, spec.folder, compiled.markdown);
    ctx.getWorkbench()?.closeView();
    ctx.toast(`已按周期模板生成${spec.label}：${spec.periodKey}`);
  }

  function bindEvents() {
    window.__inkloomRecordReaderMru = entry => pushQuickSwitcherMru({ ...entry, kind: 'raw' });
    window.__inkloomOpenSecondaryWindow = openTargetInSecondaryWindow;

    find('#quick-append-form')?.addEventListener('submit', event => {
      event.preventDefault();
      submitQuickAppend().catch(ctx.showError);
    });
    find('#quick-append-close')?.addEventListener('click', () => find('#quick-append-dialog')?.close());
    find('#quick-append-cancel')?.addEventListener('click', () => find('#quick-append-dialog')?.close());

    find('#quick-switcher-dialog')?.addEventListener('cancel', event => {
      if (ctx.isComposing?.()) {
        event.preventDefault();
      }
    });
    find('#quick-switcher-input')?.addEventListener('input', event => {
      if (ctx.isComposing?.()) return;
      quickSwitcherIndex = 0;
      renderQuickSwitcherList(event.target.value);
    });
    find('#quick-switcher-input')?.addEventListener('compositionend', event => {
      quickSwitcherIndex = 0;
      renderQuickSwitcherList(event.target.value);
    });
    find('#quick-switcher-input')?.addEventListener('keydown', event => {
      if (ctx.isComposing?.() || ctx.shouldSuppressImeKeydown?.(event)) return;
      if (event.key === 'Tab') {
        event.preventDefault();
        const ids = quickSwitcherCategories.map(c => c[0]);
        const cur = Math.max(0, ids.indexOf(quickSwitcherCategory));
        const step = event.shiftKey ? -1 : 1;
        quickSwitcherCategory = ids[(cur + step + ids.length) % ids.length];
        quickSwitcherIndex = 0;
        renderQuickSwitcherList(event.target.value);
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const btns = [...find('#quick-switcher-list').querySelectorAll('button')];
        if (!btns.length) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        quickSwitcherIndex = (quickSwitcherIndex + step + btns.length) % btns.length;
        renderQuickSwitcherList(event.target.value);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const target = find('#quick-switcher-list button.active') || find('#quick-switcher-list button');
        target?.click();
      }
    });

    window.addEventListener('inkloom:windowRegistryChanged', event => {
      const detail = event.detail || {};
      if (Number.isFinite(Number(detail.activeWindowCount))) {
        multiWindowState.activeWindowCount = Number(detail.activeWindowCount);
      }
      if (Array.isArray(detail.windows)) {
        multiWindowState.windows = detail.windows;
      }
      updateMultiWindowBadge();
      if (find('#multi-window-dialog')?.open) multiWindowDialogRenderer?.();
    });

    window.addEventListener('inkloom:crossWindowSync', event => {
      const envelope = event.detail || {};
      const activeNoteIdentity = ctx.getActiveNoteId();
      if (envelope.eventType === 'note-saved') {
        const reconciled = reconcileCrossWindowNoteUpdate({
          localWindowId: envelope.loopbackPreview ? '__loopback__' : multiWindowState.windowId,
          activeNoteId: activeNoteIdentity,
          isLocalDirty: ctx.isDirty(),
          localSource: ctx.getDocumentSource(),
          envelope,
        });
        if (reconciled.action === 'apply-live-update' && typeof reconciled.nextSource === 'string') {
          ctx.applyCrossWindowLiveUpdate(reconciled.nextSource);
        } else if (reconciled.action === 'conflict-preserve-draft') {
          const notice = find('#vault-change-notice');
          const noticeText = find('#vault-change-text');
          if (notice && noticeText) {
            noticeText.textContent = '其他窗口已更新本篇笔记；为保护您当前未保存的草稿，未自动覆盖。';
            notice.hidden = false;
          }
        } else if (reconciled.action === 'update-background-index') {
          void ctx.refreshExternalVault();
        }
        multiWindowState.lastSyncMessage = `🔄 收到跨窗口保存同步：${envelope.payload?.relativePath || envelope.payload?.noteId || '笔记'}（处理策略：${reconciled.action}）`;
      } else if (envelope.eventType === 'wikilink-navigate' && envelope.payload?.noteId) {
        multiWindowState.lastSyncMessage = `🔗 收到跨窗口双链联动：跳转至《${envelope.payload?.title || envelope.payload.noteId}》`;
        if (!envelope.loopbackPreview && envelope.payload.noteId !== activeNoteIdentity) {
          void ctx.openVaultNoteById(envelope.payload.noteId).catch(() => {});
        }
      }
      if (find('#multi-window-dialog')?.open) multiWindowDialogRenderer?.();
    });
  }

  return {
    multiWindowState,
    setMultiWindowDialogRenderer,
    pushQuickSwitcherMru,
    updateMultiWindowBadge,
    openTargetInSecondaryWindow,
    refreshWindowsList,
    broadcastSyncTest,
    closeSecondaryWindowById,
    renderTopDewdropTabs,
    openQuickSwitcher,
    renderQuickSwitcherList,
    openQuickAppendDialog,
    submitQuickAppend,
    openOrCreatePeriodicNote,
    bindEvents,
  };
}
