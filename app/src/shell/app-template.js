import {
  createIcons, createElement as createLucideElement, ChevronRight, FilePlus2, FolderPlus, FolderOpen, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen,
  Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, AlignLeft, AlignRight, Copy, Undo2, Redo2, Bold, Italic,
  Strikethrough, Heading2, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link,
  Highlighter, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, Printer,
  Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft,
  Network, Calendar, Star, Hash, FolderTree, Sparkles, PanelRightClose, PanelRightOpen, Plus, Ellipsis, TextCursorInput, ArrowLeft, Volume2,
  ChevronsUpDown, ChevronsDownUp, Folder, FolderClosed, ListTree, ShieldCheck,
} from 'lucide';
import { highlightColors } from '../../../vendor/inklet/core/document.mjs';
import { codeLanguages, codeColorDefaults, codeColorLabels } from '../../../vendor/inklet/app/src/code-highlighting.js';
import { interfaceFamilies, interfaceThemes as sharedInterfaceThemes, paperFamilies, paperThemes as themes } from '../../../vendor/inklet/app/src/appearance.js';
import { INLINE_AI_ACTIONS } from '../../../core/in-place-copilot.mjs';

export { createLucideElement, themes };

export const iconSet = {
  FilePlus2, FolderPlus, FolderOpen, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen,
  Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, AlignLeft, AlignRight, Copy, Undo2, Redo2, Bold, Italic,
  Strikethrough, Heading2, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link,
  Highlighter, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, Printer,
  Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft,
  Network, Calendar, Star, Hash, FolderTree, Sparkles, PanelRightClose, PanelRightOpen, Plus, Ellipsis, TextCursorInput, ArrowLeft, Volume2,
  ChevronsUpDown, ChevronsDownUp, Folder, FolderClosed, ListTree, ChevronRight, ShieldCheck,
};

export const interfaceThemes = {
  neutral: { name: '墨图云灰', family: 'clear', base: '#eaedf1', secondary: '#dfe4ea', ink: '#182026', muted: '#525c68', accent: '#233d4d' },
  porcelain: { name: '天青白瓷', family: 'clear', base: '#e7eff0', secondary: '#dae5e7', ink: '#17272a', muted: '#4f6367', accent: '#1b665f' },
  parchment: { name: '暖玉宣纸', family: 'morandi', base: '#ede9e0', secondary: '#e1dcd0', ink: '#26221d', muted: '#655e54', accent: '#754e32' },
  nightink: { name: '玄墨夜读', family: 'dark', base: '#181c20', secondary: '#232930', ink: '#ecf0f4', muted: '#a5b1bd', accent: '#7cc6d6' },
  ...sharedInterfaceThemes,
};

export const readingFonts = {
  book: "'Literata', 'Noto Serif SC', 'Source Han Serif SC', 'STZhongsong', 'Songti SC', 'SimSun', serif",
  sans: "'Manrope', 'Noto Sans SC', 'Microsoft YaHei', sans-serif",
  kai: "'LXGW WenKai', 'KaiTi', 'STKaiti', 'Noto Serif SC', 'SimSun', serif",
};

export const swatchNames = { yellow: '淡黄', green: '浅绿', blue: '天蓝', pink: '浅粉', orange: '淡橙' };

export const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
export const button = (name, label, action, extra = '') => `<button type="button" class="icon-button" title="${label}" aria-label="${label}" data-action="${action}" ${extra}>${icon(name)}</button>`;

const backgroundOptions = side => Object.entries(themes).map(([name, theme]) => `<button type="button" class="theme-option" data-theme-side="${side}" data-theme="${name}" aria-pressed="false"><span data-paper="${theme.paper}" style="background-color:${theme.value}"></span>${theme.name}</button>`).join('');
const familyOptions = families => Object.entries(families).map(([key, name]) => `<option value="${key}">${name}</option>`).join('');

export function decorateShellIcons(root = document) {
  createIcons({ icons: iconSet, attrs: { 'stroke-width': 1.7 }, ...(root && root !== document ? { root } : {}) });
}

export function mountLazyDialogElement(dialogId, htmlMarkup, onMounted) {
  let existing = document.getElementById(dialogId);
  if (existing) return existing;
  const tpl = document.createElement('template');
  tpl.innerHTML = htmlMarkup.trim();
  const dialog = tpl.content.firstElementChild;
  if (!dialog) throw new Error(`Lazy dialog template invalid: ${dialogId}`);
  const appRoot = document.getElementById('app') || document.body;
  appRoot.append(dialog);
  decorateShellIcons(dialog);
  const hostStyle = getComputedStyle(document.documentElement);
  const hostMode = document.documentElement.dataset.uiMode || 'light';
  dialog.dataset.uiMode = hostMode;
  for (const token of ['base', 'secondary', 'ink', 'muted', 'accent']) {
    dialog.style.setProperty('--ui-' + token, hostStyle.getPropertyValue('--ui-' + token));
  }
  dialog.style.setProperty('--shell-radius', '6px');
  dialog.style.setProperty('--shell-control-size', '28px');
  dialog.style.setProperty('--shell-icon-size', '14px');
  onMounted?.(dialog);
  return dialog;
}

export function buildInkloomShellHtml(releaseNotes = []) {
  const currentVersion = releaseNotes[0]?.[0] || '3.9.0';
  return `
  <header class="app-header" aria-label="应用顶栏">
    ${button('panel-left-close', '显示或收起左侧栏', 'sidebar', 'id="sidebar-toggle" aria-controls="document-sidebar" aria-expanded="true"')}
    <div class="brand">
      <img class="brand-logo" src="/inkloom.png" width="24" height="24" alt="Inkloom 墨图标志">
      <span class="brand-copy">
        <span class="brand-name">Inkloom <small>墨图</small></span>
      </span>
    </div>
    <div class="file-heading" id="top-dewdrop-bar" aria-label="打开页签与边角折叠水泡栏">
      <div class="top-dewdrop-tabs" id="top-dewdrop-tabs" role="tablist" aria-label="打开页签水泡">
        <span class="dewdrop-tab is-active" id="active-file-dewdrop" role="tab" aria-selected="true" tabindex="0" aria-controls="main-workspace" title="当前打开笔记">
          <i class="dewdrop-tab-dot" aria-hidden="true"></i>
          <span id="file-name"></span>
          <span id="dirty-dot" hidden></span>
          <button type="button" class="dewdrop-tab-close" id="active-dewdrop-close" title="关闭当前页签或放弃未保存修改" aria-label="关闭当前笔记页签">×</button>
        </span>
        <div class="dewdrop-sibling-tabs" id="dewdrop-sibling-tabs" role="none"></div>
      </div>
      <div class="corner-fold-wrap" id="corner-fold-wrap" hidden>
        <button type="button" class="corner-fold-dewdrop" id="corner-fold-dewdrop" aria-haspopup="menu" aria-expanded="false" title="边角折叠页签（点击展开其余笔记）">
          <span id="corner-fold-label">+0 折叠页签 ▾</span>
        </button>
        <div class="corner-overflow-menu" id="corner-overflow-menu" role="menu" aria-label="边角折叠页签列表" hidden></div>
      </div>
    </div>
    <div class="header-actions">
      ${button('save', '保存', 'save')}
      ${button('download', '导出文档', 'print')}
      <details class="shell-menu" id="file-menu">
        <summary class="icon-button" id="file-menu-button" role="button" aria-label="文件菜单" title="文件菜单" aria-haspopup="menu">${icon('ellipsis')}</summary>
        <div class="shell-menu-content" role="menu" aria-label="文件操作">
          <button type="button" role="menuitem" data-action="vault-open">${icon('folder-tree')}<span>打开知识库</span></button>
          <button type="button" role="menuitem" data-action="open">${icon('folder-open')}<span>打开文件</span></button>
          <button type="button" role="menuitem" data-action="save-as">${icon('save-all')}<span>另存为</span></button>
          <button type="button" role="menuitem" data-action="vault-new-folder">${icon('folder-plus')}<span>新建目录</span></button>
          <button type="button" role="menuitem" data-action="vault-reveal-active">${icon('folder-open')}<span>在本地文件夹中定位</span></button>
          <button type="button" role="menuitem" data-action="vault-delete-note">${icon('trash-2')}<span>删除当前笔记并清理引用</span></button>
          <button type="button" role="menuitem" data-action="copy-block-reference">${icon('link')}<span>复制段落引用</span></button>
          <button type="button" role="menuitem" data-action="collect-research-excerpt">${icon('book-open')}<span>选段摘录到研究</span></button>
          <button type="button" role="menuitem" data-action="toggle-reference-pane">${icon('columns-2')}<span>分屏对照参考笔记</span></button>
          <button type="button" role="menuitem" data-action="open-in-new-window">${icon('arrow-up-right')}<span>在新窗口中打开当前笔记</span></button>
          <button type="button" role="menuitem" data-action="manage-multi-windows">${icon('columns-2')}<span>多屏协同副窗口管理</span></button>
          <button type="button" role="menuitem" data-action="quick-append">${icon('sparkles')}<span>闪念静默快记</span></button>
          <button type="button" role="menuitem" data-action="open-vault-doctor-hub">${icon('shield-check')}<span>守护与体检中心…</span></button>
          <hr>
          <button type="button" role="menuitemcheckbox" data-action="focus" aria-checked="false">${icon('focus')}<span>专注模式</span></button>
          <button type="button" role="menuitemcheckbox" data-action="typewriter" aria-checked="false">${icon('align-center')}<span>打字机模式</span></button>
          <hr>
          <button type="button" role="menuitem" data-action="open-settings">${icon('settings-2')}<span>阅读与系统设置</span></button>
          <button type="button" role="menuitem" data-action="open-guide">${icon('book-open')}<span>操作手册与语法速查</span></button>
          <button type="button" role="menuitem" data-action="about">${icon('info')}<span>关于墨图</span></button>
        </div>
      </details>
      ${button('settings-2', '设置', 'settings', 'id="settings-button"')}
    </div>
    ${button('panel-right-close', '显示或收起右侧栏', 'toggle-context-sidebar', 'id="context-sidebar-toggle" aria-controls="context-sidebar" aria-expanded="true"')}
  </header>
  <div class="app-body">
    <aside class="sidebar" id="document-sidebar" aria-label="知识库导航">
      <div class="sidebar-heading workspace-tabs">
        <strong id="navigation-title">文件</strong>
        <div class="nav-tabs loom-nav-tabs" role="tablist" aria-label="知识库导航视图">
          <button type="button" role="tab" id="nav-tab-vault" data-tab="vault" class="active" aria-selected="true" aria-controls="vault-panel" tabindex="0">知识库 <span id="vault-count">0</span></button>
          <button type="button" role="tab" id="nav-tab-tags" data-tab="tags" aria-selected="false" aria-controls="tags-panel" tabindex="-1">标签 <span id="tags-count">0</span></button>
          <button type="button" role="tab" id="nav-tab-starred" data-tab="starred" aria-selected="false" aria-controls="starred-panel" tabindex="-1">星标 <span id="starred-count">0</span></button>
          <button type="button" role="tab" id="nav-tab-outline" data-tab="outline" aria-selected="false" aria-controls="outline" tabindex="-1">大纲</button>
        </div>
        ${button('file-plus-2', '新建笔记', 'vault-new-note')}
      </div>
      <div id="vault-panel" role="tabpanel" aria-labelledby="nav-tab-vault" style="display:flex;flex-direction:column;flex:1;min-height:0">
        <div class="vault-bar">
          <div class="vault-bar-top">
            <span class="vault-title-badge" id="vault-name-label" title="当前知识库">墨图示例知识库</span>
            <details class="ux-popover-menu vault-bar-menu" id="vault-bar-actions-menu">
              <summary class="icon-button ux-popover-icon-trigger" id="vault-bar-menu-trigger" role="button" aria-label="目录树整理菜单" title="目录树展开、新建与整理菜单" aria-haspopup="menu">${icon('ellipsis')}</summary>
              <div class="ux-popover-panel vault-bar-popover" role="menu" aria-label="目录树操作">
                <div class="ux-popover-group" role="group">
                  <button type="button" class="ux-popover-item" role="menuitem" data-action="vault-expand-deep" id="vault-expand-deep-btn">${icon('chevrons-up-down')}<span>全部展开至最底层</span></button>
                  <button type="button" class="ux-popover-item" role="menuitem" data-action="vault-collapse-all" id="vault-collapse-all-btn">${icon('chevrons-down-up')}<span>全部收起文件夹</span></button>
                  <button type="button" class="ux-popover-item" role="menuitem" data-action="vault-new-folder" id="vault-new-folder-btn">${icon('folder-plus')}<span>新建子目录</span></button>
                </div>
                <div class="ux-popover-group" role="group">
                  <button type="button" class="ux-popover-item" role="menuitem" data-action="vault-reveal-active" id="vault-reveal-btn">${icon('folder-open')}<span>在本地文件夹中定位</span></button>
                  <button type="button" class="ux-popover-item" role="menuitem" data-action="vault-delete-note" id="vault-delete-note-btn">${icon('trash-2')}<span>删除当前笔记并清理引用</span></button>
                </div>
              </div>
            </details>
          </div>
          <div class="vault-filter-row">
            <input id="vault-filter-input" class="vault-filter-input" placeholder="筛选文件" aria-label="筛选知识库笔记" autocomplete="off">
            <select id="vault-sort-select" class="vault-sort-select" aria-label="目录树排序方式" title="切换目录树与笔记排序方式">
              <option value="name-asc">名称 A→Z</option>
              <option value="name-desc">名称 Z→A</option>
              <option value="date-desc">最近日期</option>
              <option value="starred-first">★ 星标优先</option>
            </select>
          </div>
          <div id="vault-batch-bar" class="vault-batch-bar" aria-label="目录树多选批量操作" hidden>
            <div class="vault-batch-head">
              <strong id="vault-batch-count">已选 0 篇</strong>
              <button type="button" id="vault-batch-clear-btn" class="small-command">取消</button>
            </div>
            <div class="vault-batch-row">
              <input id="vault-batch-tag-input" type="text" placeholder="#标签名..." aria-label="目录树批量标签">
              <button type="button" id="vault-batch-add-tag-btn" class="small-command">+标签</button>
              <button type="button" id="vault-batch-remove-tag-btn" class="small-command">-标签</button>
            </div>
            <div class="vault-batch-row">
              <select id="vault-batch-status-select" aria-label="目录树批量状态">
                <option value="进行中">进行中</option>
                <option value="已完成">已完成</option>
                <option value="待办">待办</option>
                <option value="草稿">草稿</option>
                <option value="已读">已读</option>
              </select>
              <button type="button" id="vault-batch-status-btn" class="small-command">改状态</button>
            </div>
            <div class="vault-batch-row">
              <input id="vault-batch-folder-input" type="text" placeholder="目标目录..." aria-label="目录树批量目标目录">
              <button type="button" id="vault-batch-move-btn" class="small-command">移入目录</button>
            </div>
          </div>
        </div>
        <div id="vault-tree-list" class="vault-tree-list" role="tree" aria-label="知识库目录树"></div>
      </div>
      <div id="tags-panel" class="tags-tree-list" role="tabpanel" aria-labelledby="nav-tab-tags" hidden></div>
      <div id="starred-panel" class="starred-tree-list" role="tabpanel" aria-labelledby="nav-tab-starred" hidden></div>
      <nav id="outline" aria-label="文档目录" hidden></nav>
      <div id="marks-list" hidden></div>
      <div class="sidebar-footer">
        <span class="local-indicator"></span>
        <span id="vault-footer-summary">本地知识库</span>
        <small>${currentVersion}</small>
      </div>
      <div class="sidebar-resizer" id="sidebar-resizer" role="separator" aria-label="调整导航宽度" aria-controls="document-sidebar" aria-orientation="vertical" tabindex="0"></div>
    </aside>

    <main class="main-area" id="main-workspace" aria-label="笔记阅读与编辑主工作区">
      <div class="toolbar" id="formatting-toolbar" role="toolbar" aria-label="格式工具" hidden>
        <div class="toolbar-tools">
          ${button('undo-2', '撤销', 'undo')}${button('redo-2', '重做', 'redo')}
          <span class="tool-separator"></span>${button('heading-2', '标题', 'heading')}${button('bold', '加粗', 'bold')}${button('italic', '斜体', 'italic')}${button('strikethrough', '删除线', 'strike')}
          <span class="tool-separator"></span>${button('list', '无序列表', 'bullet')}${button('list-ordered', '有序列表', 'ordered')}${button('quote', '引用', 'quote')}${button('link', '插入双链 [[...]]', 'insert-wikilink')}
          <span class="tool-separator"></span>${button('image-plus', '插入图片', 'image')}${button('table-2', '插入表格', 'table')}${button('chevron-up', '表格按当前列升序', 'table-sort-asc', 'id="toolbar-table-sort-asc"')}${button('chevron-down', '表格按当前列降序', 'table-sort-desc', 'id="toolbar-table-sort-desc"')}${button('code-2', '代码块', 'code-block')}${button('copy', '复制当前代码块源码', 'copy-code-block', 'id="toolbar-copy-code-btn"')}${button('sigma', '数学公式', 'math')}${button('workflow', 'Mermaid 图表', 'diagram')}
        </div>
      </div>

      <div class="note-context-bar" id="note-context-bar" aria-label="当前笔记属性与脉络">
        <div class="note-breadcrumb">
          <span id="note-folder-badge">根目录</span>
          <span>/</span>
          <strong id="note-title-badge">未命名</strong>
        </div>
        <div class="note-properties-pills" id="note-properties-pills"></div>
        <div class="note-context-actions">
          <button type="button" class="property-pill interactive-property-pill inline-guardrail-pill" id="inline-guardrail-pill" data-pill-tone="amber" aria-haspopup="dialog" aria-expanded="false" title="KIWI 原位事实与双链冲突护栏（点击审查与一键校准）" hidden></button>
          <button type="button" class="property-pill interactive-property-pill discard-draft-pill" id="discard-draft-btn" data-action="discard-draft" data-pill-tone="rose" title="放弃当前笔记未保存的草稿修改并还原磁盘已保存版本" hidden>放弃修改</button>
          ${button('star', '星标笔记', 'toggle-star', 'id="star-note-button" aria-pressed="false"')}
          ${button('columns-2', '分屏对照参考笔记', 'toggle-reference-pane', 'id="pin-reference-button" aria-pressed="false"')}
          ${button('search', '正文查找与替换', 'search')}
          ${button('text-cursor-input', '显示格式工具', 'formatting-toolbar', 'aria-controls="formatting-toolbar" aria-expanded="false"')}
          <div class="view-tools" role="group" aria-label="编辑视图">
            ${button('code-2', '源码视图', 'source')}${button('book-open', '阅读编辑视图', 'rich')}
          </div>
          <details class="ux-popover-menu" id="note-tools-menu">
            <summary class="icon-button ux-popover-icon-trigger" id="note-tools-menu-trigger" role="button" aria-label="更多笔记工具" title="更多笔记工具（书籍朗读 / 源码预览 / 幻灯片演示 / 版本对比 / 独立副窗口）" aria-haspopup="menu">${icon('ellipsis')}</summary>
            <div class="ux-popover-panel note-tools-popover" role="menu" aria-label="单篇笔记操作">
              <div class="ux-popover-group" role="group" aria-label="阅读与源码预览">
                <button type="button" class="ux-popover-item" role="menuitem" data-action="read-aloud" id="note-read-aloud-button" aria-pressed="false">${icon('volume-2')}<span>书籍朗读</span></button>
                <button type="button" class="ux-popover-item" role="menuitemcheckbox" data-action="focus" id="zen-focus-button" aria-checked="false" aria-pressed="false">${icon('focus')}<span>书卷专注禅模式 (Ctrl+Shift+F)</span></button>
                <button type="button" class="ux-popover-item" role="menuitemcheckbox" data-action="source-live-preview" id="note-source-live-preview-btn" aria-checked="true" aria-pressed="true">${icon('code-2')}<span>源码栏双链与任务轻量预览</span></button>
              </div>
              <div class="ux-popover-group" role="group" aria-label="单篇演示与分享">
                <button type="button" class="ux-popover-item" role="menuitem" data-action="slide-present" id="slide-present-button">${icon('maximize')}<span>幻灯片全屏演示</span></button>
                <button type="button" class="ux-popover-item" role="menuitem" data-action="mindmap-present" id="mindmap-present-button">${icon('list-tree')}<span>知识大纲与目录思维导图</span></button>
                <button type="button" class="ux-popover-item" role="menuitem" data-action="share-card" id="note-share-card-button">${icon('image-plus')}<span>生成知识金句分享卡片 (SVG/PNG)</span></button>
              </div>
              <div class="ux-popover-group" role="group" aria-label="版本对比与多窗协同">
                <button type="button" class="ux-popover-item" role="menuitem" data-action="note-version-diff" id="note-diff-button">${icon('history')}<span>版本对比与局部回滚</span></button>
                <button type="button" class="ux-popover-item" role="menuitem" data-action="open-in-new-window" id="note-open-window-btn">${icon('arrow-up-right')}<span>在新窗口中打开当前笔记</span></button>
                <button type="button" class="ux-popover-item" role="menuitem" data-action="manage-multi-windows" id="multi-window-hub-btn">${icon('columns-2')}<span id="multi-window-hub-label">多屏协同副窗口管理 (1)</span></button>
                <button type="button" class="ux-popover-item" role="menuitem" data-action="open-vault-doctor-hub" id="note-open-doctor-hub-btn">${icon('shield-check')}<span>守护与体检中心…</span></button>
              </div>
            </div>
          </details>
        </div>
      </div>

      <section class="search-panel" id="search-panel" hidden aria-label="查找与替换">
        <div class="search-line">${icon('search')}<input id="search-input" aria-label="查找内容" placeholder="在当前笔记中查找" autocomplete="off"><button id="case-toggle" class="text-toggle" title="区分大小写" aria-label="区分大小写" aria-pressed="false">Aa</button><span id="search-count">0 处</span>${button('chevron-up', '上一个匹配', 'previous')}${button('chevron-down', '下一个匹配', 'next')}${button('x', '关闭查找', 'search-close')}</div>
        <div class="search-line"><input id="replace-input" aria-label="替换内容" placeholder="替换为"><button class="small-command" data-action="replace">替换</button><button class="small-command" data-action="replace-all">全部替换</button><button type="button" class="small-command" data-action="vault-search-replace" id="open-vault-replace-from-search" title="打开全库跨文件正则/预览查找替换与 YAML 属性批量改名">全库替换…</button><small id="search-time"></small></div>
      </section>

      <div id="image-access" class="external-change" role="status" hidden><span>部分图片无法读取，请确认文件路径及格式。</span><div><button type="button" class="small-command" data-action="retry-images">重新加载</button>${button('x', '关闭图片提示', 'dismiss-images')}</div></div>
      <div id="vault-change-notice" class="external-change" role="status" hidden><span id="vault-change-text"></span><button type="button" class="small-command" data-action="vault-refresh">刷新知识库</button><button type="button" class="small-command" data-action="vault-manage">查看详情</button></div>

      <div class="editor-layout" id="editor-stage">
        <div class="editor-workspace" id="workspace">
          <section class="editor-pane source-pane" aria-label="源码面板">
            <div class="pane-heading"><span>源码</span><div><span id="line-info">Ln 1, Col 1</span></div></div>
            <div id="source-editor"></div>
          </section>
          <div class="splitter" id="splitter" role="separator" aria-label="调整双栏宽度" aria-orientation="vertical" tabindex="0"></div>
          <section class="editor-pane rich-pane" aria-label="书卷读写面板">
            <div class="pane-heading"><span>笔记</span><div>${button('arrow-up-to-line', '回到文首', 'reading-start')}${button('corner-up-left', '回到上次阅读位置', 'reading-return', 'id="reading-return-button" disabled')}</div></div>
            <div id="rich-editor"></div>
          </section>
          <div class="empty-workspace" id="empty-workspace" hidden>${icon('book-open')}<span>视图已关闭</span></div>
        </div>
        <aside id="search-results-panel" class="search-results-panel" aria-label="搜索结果" hidden>
          <div class="search-results-heading"><h2>搜索结果</h2>${button('x', '关闭搜索结果', 'search-results-close')}</div>
          <div id="search-results-summary" class="search-results-summary" role="status"></div>
          <div id="search-results-list" class="search-results-list"></div>
        </aside>
        <aside id="reference-pane" class="reference-pane" aria-label="分屏对照参考笔记" hidden>
          <div class="reference-pane-heading">
            <select id="reference-note-select" aria-label="选择分屏对照笔记"></select>
            <div class="reference-pane-actions">
              <button type="button" class="icon-button" id="reference-side-btn" title="切换参考栏位置" aria-label="切换参考栏位置">${icon('columns-2')}</button>
              <button type="button" class="small-command" id="reference-cite-btn">插入摘录引用</button>
              <button type="button" class="icon-button" id="reference-close-btn" title="关闭分屏对照" aria-label="关闭分屏对照">${icon('x')}</button>
            </div>
          </div>
          <div id="reference-pane-body" class="reference-pane-body"></div>
        </aside>
      </div>

      <section class="backlinks-drawer" id="backlinks-drawer" aria-label="反向链接与潜在提及">
        <div class="backlinks-drawer-header">
          <div class="backlinks-tabs" role="tablist" aria-label="底部双链与潜在提及切换">
            <button type="button" class="backlinks-tab active" id="backlinks-tab-linked" data-backlinks-tab="linked" role="tab" aria-selected="true" aria-controls="backlinks-drawer-body" tabindex="0">反向链接 <span id="backlinks-count">0</span></button>
            <button type="button" class="backlinks-tab" id="backlinks-tab-mentions" data-backlinks-tab="mentions" role="tab" aria-selected="false" aria-controls="backlinks-drawer-body" tabindex="-1">潜在提及 <span id="mentions-count">0</span></button>
          </div>
          <button type="button" class="mini-toggle" data-action="toggle-backlinks-drawer" id="backlinks-collapse-btn">收起脉络</button>
        </div>
        <div class="backlinks-drawer-body" id="backlinks-drawer-body" role="tabpanel" aria-labelledby="backlinks-tab-linked"></div>
      </section>

      <footer class="status-bar">
        <span id="save-state"></span>
        <div>
          <button type="button" class="pomodoro-status-pill" id="status-kiwi-pulse" data-action="open-kiwi-lint" hidden title="KIWI 后台自检发现待修复断链或孤岛，点击直达审校守护台"></button>
          <button type="button" class="pomodoro-status-pill" id="pomodoro-pill" data-action="toggle-pomodoro" aria-pressed="false" title="点击启动或暂停 25 分钟心流番茄钟">🍅 <span id="pomodoro-clock">25:00</span> · <span id="pomodoro-words">今日 +0 字</span></button>
          <span id="vault-graph-status"></span>
          <span id="word-count"></span>
          <span id="selection-count"></span>
          <span>UTF-8</span>
          <button data-action="zoom-out" aria-label="缩小字体">${icon('zoom-out')}</button>
          <span id="font-size">15</span>
          <button data-action="zoom-in" aria-label="放大字体">${icon('zoom-in')}</button>
        </div>
      </footer>
    </main>

    <aside class="context-sidebar" id="context-sidebar" aria-label="局部星图与关联脉络">
      <div class="sidebar-resizer" id="context-sidebar-resizer" role="separator" aria-label="调整关联栏宽度" aria-controls="context-sidebar" aria-orientation="vertical" tabindex="0"></div>
      <div class="sidebar-heading context-heading">
        <strong>关联脉络</strong>
        <button type="button" class="mini-toggle" id="context-sidebar-close-btn" title="收起右侧栏至边缘轻水泡" aria-label="收起右侧栏">收起 »</button>
      </div>
      <details class="context-local-graph-drawer" id="context-local-graph-drawer" open>
        <summary class="context-local-graph-summary"><span>🕸️ 1–2 跳局部星图</span></summary>
        <div id="context-plugin-slot" hidden></div>
      </details>
      <div class="context-connections">
        <div class="context-tabs" role="tablist" aria-label="当前笔记脉络">
          <button type="button" class="context-tab-btn active" id="ctx-tab-backlinks" data-context-tab="backlinks" role="tab" aria-selected="true" aria-controls="context-list" tabindex="0"><span class="ctx-tab-label">入链</span><b class="ctx-tab-count" id="side-in-count">0</b></button>
          <button type="button" class="context-tab-btn" id="ctx-tab-outgoing" data-context-tab="outgoing" role="tab" aria-selected="false" aria-controls="context-list" tabindex="-1"><span class="ctx-tab-label">出链</span><b class="ctx-tab-count" id="side-out-count">0</b></button>
          <button type="button" class="context-tab-btn" id="ctx-tab-headings" data-context-tab="headings" role="tab" aria-selected="false" aria-controls="context-list" tabindex="-1"><span class="ctx-tab-label">章节</span><b class="ctx-tab-count" id="side-heading-count">0</b></button>
          <button type="button" class="context-tab-btn" id="ctx-tab-mentions" data-context-tab="mentions" role="tab" aria-selected="false" aria-controls="context-list" tabindex="-1"><span class="ctx-tab-label">提及</span><b class="ctx-tab-count" id="side-mention-count">0</b></button>
          <button type="button" class="context-tab-btn" id="ctx-tab-inspiration" data-context-tab="inspiration" role="tab" aria-selected="false" aria-controls="context-list" tabindex="-1"><span class="ctx-tab-label">灵感</span><b class="ctx-tab-count" id="side-inspiration-count">0</b></button>
          <button type="button" class="context-tab-btn" id="ctx-tab-companion" data-context-tab="companion" role="tab" aria-selected="false" aria-controls="context-list" tabindex="-1" title="非模态伴随检索与文献引文插入"><span class="ctx-tab-label">伴随</span><b class="ctx-tab-count" id="side-companion-count">0</b></button>
        </div>
        <div class="context-list" id="context-list" role="tabpanel" aria-labelledby="ctx-tab-backlinks"></div>
        <details class="context-micro-flashcards" id="context-micro-flashcards">
          <summary class="context-micro-sr-summary"><span id="context-micro-sr-title">🧠 今日到期微闪卡 (0)</span></summary>
          <div class="context-micro-sr-body" id="context-micro-sr-body"></div>
        </details>
      </div>
    </aside>
    <nav class="right-dewdrop-strip" id="right-dewdrop-strip" aria-label="右侧脉络外置水泡栏">
      <button type="button" class="right-dew-pill active" data-right-dewdrop="backlinks" aria-pressed="true" title="展开右侧入链脉络">
        <span class="right-dew-label">入链</span>
        <b class="right-dew-badge" id="dew-in-count">0</b>
      </button>
      <button type="button" class="right-dew-pill" data-right-dewdrop="outgoing" aria-pressed="false" title="展开右侧出链脉络">
        <span class="right-dew-label">出链</span>
        <b class="right-dew-badge" id="dew-out-count">0</b>
      </button>
      <button type="button" class="right-dew-pill" data-right-dewdrop="headings" aria-pressed="false" title="展开右侧章节大纲">
        <span class="right-dew-label">章节</span>
        <b class="right-dew-badge" id="dew-heading-count">0</b>
      </button>
      <button type="button" class="right-dew-pill" data-right-dewdrop="mentions" aria-pressed="false" title="展开右侧智能提及与补链">
        <span class="right-dew-label">提及</span>
        <b class="right-dew-badge" id="dew-mention-count">0</b>
      </button>
      <button type="button" class="right-dew-pill" data-right-dewdrop="inspiration" aria-pressed="false" title="展开右侧实时语义灵感副驾驶">
        <span class="right-dew-label">灵感</span>
        <b class="right-dew-badge" id="dew-inspiration-count">0</b>
      </button>
      <button type="button" class="right-dew-pill" data-right-dewdrop="companion" aria-pressed="false" title="展开右侧非模态检索与文献引文伴随坞">
        <span class="right-dew-label">伴随</span>
        <b class="right-dew-badge" id="dew-companion-count">0</b>
      </button>
    </nav>
  </div>

  <div class="wikilink-suggest" id="wikilink-suggest" role="listbox" aria-label="双链自动补全" hidden></div>
  <div class="wikilink-popover" id="wikilink-popover" role="dialog" aria-label="双链笔记预览" hidden>
    <div class="wikilink-popover-head">
      <strong id="popover-title"></strong>
      <span class="property-pill" id="popover-badge"></span>
    </div>
    <div id="popover-tags" style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px"></div>
    <p class="wikilink-popover-excerpt" id="popover-excerpt"></p>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="small-command" id="popover-pin-btn" style="padding:5px 10px;font-size:11px">设为分屏对照</button>
      <button type="button" class="primary-command" id="popover-open-btn" style="padding:5px 12px;font-size:11px">打开笔记</button>
    </div>
  </div>

  <div class="inline-property-popover" id="inline-property-popover" role="dialog" aria-label="原位属性胶囊快切" hidden>
    <div class="inline-property-section">
      <small class="inline-property-label">点击胶囊快切笔记状态（直接写回 YAML）</small>
      <div class="segmented-control ux-pill-bar" id="inline-status-options" role="group" aria-label="笔记状态快切"></div>
    </div>
    <div class="inline-property-section">
      <small class="inline-property-label">点击切换或新增 #标签胶囊</small>
      <div class="segmented-control ux-pill-bar" id="inline-tag-suggestions" role="group" aria-label="标签胶囊建议"></div>
      <div class="inline-tag-input-row">
        <input id="inline-tag-input" class="vault-filter-input" placeholder="输入新标签名（不含 #）" aria-label="新标签名称" autocomplete="off">
        <button type="button" class="small-command" id="inline-tag-add-btn">添加标签</button>
      </div>
    </div>
  </div>

  <div class="inline-property-popover inline-privacy-popover" id="inline-privacy-popover" role="dialog" aria-label="三态隐私护栏与 AES-256-GCM 加密护盾" hidden>
    <div class="inline-property-section">
      <small class="inline-property-label">🛡️ 三态 AI 隐私隔离策略（PRIV-001 · 立即写回 YAML）</small>
      <div class="segmented-control ux-pill-bar" id="inline-privacy-options" role="group" aria-label="三态隐私隔离选项"></div>
      <small id="inline-privacy-desc" class="inline-privacy-desc"></small>
    </div>
    <div class="inline-property-section">
      <small class="inline-property-label">🔒 AES-256-GCM 认证加密落盘与会话级无感解锁（PRIV-002）</small>
      <div class="inline-tag-input-row">
        <input id="privacy-passphrase-input" type="password" class="vault-filter-input" placeholder="输入加密/解锁主口令（至少 4 位）" aria-label="AES-256-GCM 加密主口令" autocomplete="off">
        <button type="button" class="primary-command" id="privacy-encrypt-btn">🔒 加密正文</button>
        <button type="button" class="small-command" id="privacy-unlock-btn">🔓 解锁解密</button>
      </div>
      <small id="privacy-status-msg" class="inline-privacy-status"></small>
    </div>
  </div>

  <div class="inline-ai-popover" id="inline-ai-popover" role="dialog" aria-label="原位 AI 辅助预览" hidden>
    <div class="inline-ai-popover-head">
      <strong id="inline-ai-title">✨ 原位 AI 辅助预览</strong>
      <span class="property-pill" id="inline-ai-summary" data-pill-tone="teal">就绪</span>
    </div>
    <textarea id="inline-ai-preview-text" class="inline-ai-preview-text" rows="5" aria-label="AI 生成结果预览"></textarea>
    <div class="inline-ai-popover-actions">
      <button type="button" class="small-command" id="inline-ai-cancel-btn">放弃</button>
      <button type="button" class="small-command" id="inline-ai-insert-below-btn">插入到下方</button>
      <button type="button" class="primary-command" id="inline-ai-replace-btn">替换选区</button>
    </div>
  </div>

  <div class="inline-guardrail-popover" id="inline-guardrail-popover" role="dialog" aria-label="原位事实与双链冲突护栏" hidden>
    <div class="inline-guardrail-head">
      <div class="inline-guardrail-title-wrap">
        <span class="property-pill" id="inline-guardrail-badge" data-pill-tone="amber">跨篇冲突</span>
        <strong id="inline-guardrail-subject"></strong>
      </div>
      <div class="inline-guardrail-nav">
        <button type="button" class="mini-toggle" id="inline-guardrail-prev-btn" title="上一处冲突" aria-label="上一处冲突">‹</button>
        <small id="inline-guardrail-index-label">1 / 1</small>
        <button type="button" class="mini-toggle" id="inline-guardrail-next-btn" title="下一处冲突" aria-label="下一处冲突">›</button>
        <button type="button" class="icon-button" id="inline-guardrail-close-btn" aria-label="关闭冲突护栏浮窗">${icon('x')}</button>
      </div>
    </div>
    <div class="inline-guardrail-compare" id="inline-guardrail-compare">
      <div class="inline-guardrail-side is-current">
        <small>当前落笔口径</small>
        <code id="inline-guardrail-current-val"></code>
      </div>
      <span class="inline-guardrail-arrow" aria-hidden="true">→</span>
      <div class="inline-guardrail-side is-canonical">
        <small id="inline-guardrail-canonical-caption">校准参照口径</small>
        <code id="inline-guardrail-canonical-val"></code>
      </div>
    </div>
    <div class="inline-guardrail-evidence">
      <div class="inline-guardrail-evidence-meta">
        <small id="inline-guardrail-evidence-source"></small>
        <button type="button" class="mini-toggle" id="inline-guardrail-jump-btn">跳转溯源 ↗</button>
      </div>
      <blockquote id="inline-guardrail-evidence-snippet"></blockquote>
    </div>
    <div class="inline-guardrail-actions">
      <button type="button" class="small-command" id="inline-guardrail-ignore-btn">本轮忽略</button>
      <button type="button" class="small-command" id="inline-guardrail-undo-btn" hidden>撤销上次改写</button>
      <button type="button" class="small-command" id="inline-guardrail-secondary-btn" hidden></button>
      <button type="button" class="primary-command" id="inline-guardrail-primary-btn"></button>
    </div>
  </div>

  <dialog id="quick-append-dialog" class="quick-switcher-dialog quick-append-dialog" aria-labelledby="quick-append-title">
    <form method="dialog" id="quick-append-form">
      <div class="dialog-heading">
        <h2 id="quick-append-title">⚡ 全局闪念静默快记（不打断当前写作）</h2>
        <button type="button" class="icon-button" id="quick-append-close" aria-label="关闭闪念快记">${icon('x')}</button>
      </div>
      <div class="quick-switcher-body" style="display:grid;gap:10px;padding:14px 16px">
        <label class="select-setting" for="quick-append-target">追加目标笔记
          <select id="quick-append-target">
            <option value="daily">📅 今日手记（自动定位或创建）</option>
            <option value="active">📝 当前正在编辑的笔记末尾</option>
          </select>
        </label>
        <textarea id="quick-append-input" class="vault-filter-input" style="height:76px;padding:8px" placeholder="输入闪念、灵感或待办事项（自动附带 [HH:mm] 时间戳静默写入）..." aria-label="闪念快记内容"></textarea>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <label class="checkbox-setting" style="margin:0"><input type="checkbox" id="quick-append-as-task"> 作为待办任务（- [ ] [HH:mm]）追加</label>
          <div style="display:flex;gap:8px">
            <button type="button" class="small-command" id="quick-append-cancel">取消</button>
            <button type="submit" class="primary-command" id="quick-append-submit">⚡ 静默追加</button>
          </div>
        </div>
      </div>
    </form>
  </dialog>

  <dialog id="quick-switcher-dialog" class="quick-switcher-dialog" aria-labelledby="quick-switcher-title">
    <form method="dialog">
      <div class="dialog-heading">
        <h2 id="quick-switcher-title">快速跳转与全域命令中心</h2>
        <button class="icon-button" aria-label="关闭快速跳转">${icon('x')}</button>
      </div>
      <div class="quick-switcher-body">
        <input id="quick-switcher-input" class="quick-switcher-input" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="quick-switcher-list" placeholder="搜索笔记、#章节标题、待建主题或命令（Tab 切换分类）" autocomplete="off" aria-label="快速跳转搜索词">
        <div id="quick-switcher-filters" class="segmented-control ux-pill-bar quick-switcher-filters" role="tablist" aria-label="快速跳转语义分类"></div>
        <div id="quick-switcher-list" class="quick-switcher-list" role="listbox" aria-label="快速跳转候选列表"></div>
      </div>
    </form>
  </dialog>

  <div class="selection-tools" id="selection-tools" role="toolbar" aria-label="阅读高亮" hidden>${icon('highlighter')}${Object.entries(highlightColors).map(([name, color]) => `<button class="color-swatch" style="--swatch:${color}" data-color="${name}" title="${swatchNames[name]}高亮" aria-label="${swatchNames[name]}高亮"></button>`).join('')}<span class="tool-separator"></span>${button('eraser', '清除高亮', 'clear-highlight')}${button('volume-2', '朗读选中文字', 'speak-selection')}${button('image-plus', '将选中文字生成知识分享卡片', 'share-selection-card', 'id="selection-share-card-btn"')}<span class="tool-separator"></span><div class="inline-ai-action-group" role="group" aria-label="原位 AI 写作辅助">${INLINE_AI_ACTIONS.map(act => `<button type="button" class="ux-pill-option inline-ai-chip" data-inline-ai-action="${act.id}" data-pill-tone="${act.tone}" title="${act.description}">✨ ${act.shortLabel}</button>`).join('')}</div></div>

  <dialog id="settings-dialog" class="settings-dialog"><form method="dialog"><div class="dialog-heading"><h2>阅读与主题设置</h2><button class="icon-button" aria-label="关闭设置">${icon('x')}</button></div><div class="settings-content">
    <fieldset><legend>客户端主题（直接复用 Inklet 15 款清透/暗色/糖果/莫兰迪主题）</legend><label class="select-setting family-setting" for="interface-family-input">色系<select id="interface-family-input">${familyOptions(interfaceFamilies)}</select></label><div class="interface-themes">${Object.entries(interfaceThemes).map(([key, theme]) => `<button type="button" class="interface-theme" data-interface-theme="${key}" aria-pressed="false"><span style="background:linear-gradient(135deg,${theme.base},${theme.secondary})"></span>${theme.name}</button>`).join('')}</div></fieldset>
    <label class="select-setting" for="outline-side-input">导航栏位置<select id="outline-side-input"><option value="left">左侧</option><option value="right">右侧</option></select></label>
    <button type="button" class="small-command shortcut-settings-button" data-action="shortcuts">自定义快捷键</button>
    <fieldset><legend>源码背景</legend><label class="select-setting family-setting" for="source-family-input">色系<select id="source-family-input" data-paper-family="leftTheme">${familyOptions(paperFamilies)}</select></label><div class="theme-options">${backgroundOptions('leftTheme')}</div></fieldset>
    <fieldset><legend>阅读背景</legend><label class="select-setting family-setting" for="reader-family-input">色系<select id="reader-family-input" data-paper-family="rightTheme">${familyOptions(paperFamilies)}</select></label><div class="theme-options">${backgroundOptions('rightTheme')}</div></fieldset>
    <button type="button" class="small-command" data-action="unify-theme">统一两栏背景</button>
    <label class="checkbox-setting"><input id="paper-input" type="checkbox">纸张纹理</label>
    <label class="select-setting" for="reading-font-input">正文字体<select id="reading-font-input"><option value="book">书卷宋体</option><option value="sans">清晰黑体</option><option value="kai">楷书风格</option></select></label>
    <label class="range-setting">正文字号 <output id="font-output">15 px</output><input id="font-input" type="range" min="14" max="24" step="1"></label>
    <label class="range-setting">行距 <output id="line-height-output">1.75 倍</output><input id="line-height-input" type="range" min="1.6" max="2.6" step="0.05"></label>
    <label class="range-setting">段间距 <output id="paragraph-gap-output">1.0 倍</output><input id="paragraph-gap-input" type="range" min="0.5" max="1.6" step="0.1"></label>
    <label class="range-setting">阅读宽度 <output id="reading-width-output">740 px</output><input id="reading-width-input" type="range" min="520" max="960" step="40"></label>
    <label class="range-setting">高亮不透明度 <output id="opacity-output">30%</output><input id="opacity-input" type="range" min="15" max="50" step="5"></label>
    <label class="checkbox-setting"><input id="sync-input" type="checkbox">两栏同步滚动</label>
    <label class="checkbox-setting"><input id="restore-reading-input" type="checkbox">打开时恢复阅读位置</label>
    <label class="checkbox-setting"><input id="search-results-input" type="checkbox">显示搜索结果侧栏</label>
    <label class="checkbox-setting"><input id="ctrl-wheel-input" type="checkbox">Ctrl + 滚轮调整字号</label>
    <label class="checkbox-setting"><input id="compress-input" type="checkbox">插入图片时压缩至最长边 1920 px</label>
    <label class="checkbox-setting"><input id="embed-images-input" type="checkbox">保存时内嵌图片到 MD</label>
    <fieldset class="code-colors-settings"><legend>代码配色</legend><label class="select-setting" for="code-color-language">编程语言<select id="code-color-language"><option value="default">所有语言</option>${codeLanguages.filter(([value]) => value !== 'plaintext').map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label><div class="code-colors-grid">${Object.entries(codeColorLabels).map(([key, label]) => `<label>${label}<input type="color" data-code-color="${key}" aria-label="${label}颜色" value="${codeColorDefaults[key]}"></label>`).join('')}</div><button type="button" class="small-command" data-action="code-colors-reset">恢复代码默认配色</button></fieldset>
  </div><div class="dialog-footer"><button class="primary-command">完成</button></div></form></dialog>

  <dialog id="embed-warning-dialog" class="history-error-dialog" aria-labelledby="embed-warning-title"><form method="dialog"><div class="dialog-heading"><h2 id="embed-warning-title">开启图片内嵌保存</h2><button class="icon-button" value="cancel" aria-label="取消开启">${icon('x')}</button></div><div class="history-error-content"><p>开启后，保存或另存为会把本地图片写进 MD。建议先另存副本，保留原始引用。</p></div><div class="dialog-footer"><button class="small-command" value="cancel">取消</button><button class="primary-command" value="enable">了解并开启</button></div></form></dialog>
  <dialog id="save-images-dialog" class="history-error-dialog" aria-labelledby="save-images-title"><form method="dialog"><div class="dialog-heading"><h2 id="save-images-title">部分图片未能内嵌</h2><button class="icon-button" value="cancel" aria-label="取消保存">${icon('x')}</button></div><div class="history-error-content"><p>继续保存会保留以下图片的原引用：</p><ul id="save-image-issues"></ul></div><div class="dialog-footer"><button class="small-command" value="cancel">返回检查</button><button class="primary-command" value="save">保留原引用并保存</button></div></form></dialog>
  <dialog id="shortcuts-dialog" class="shortcuts-dialog" aria-labelledby="shortcuts-title"><form method="dialog"><div class="dialog-heading"><h2 id="shortcuts-title">自定义快捷键</h2><button class="icon-button" aria-label="关闭快捷键设置">${icon('x')}</button></div><div class="shortcuts-content" id="shortcuts-list"></div><p id="shortcut-error" role="alert"></p><div class="dialog-footer"><button type="button" class="small-command" data-action="shortcuts-reset">恢复默认</button><button type="button" class="primary-command" data-action="shortcuts-save">保存快捷键</button></div></form></dialog>
  <dialog id="export-dialog" class="export-dialog" aria-labelledby="export-title"><form id="export-form"><div class="dialog-heading"><h2 id="export-title">导出文档（自动净化双链语法）</h2><button type="button" class="icon-button" data-action="export-close" aria-label="关闭导出">${icon('x')}</button></div><div class="export-content"><label class="select-setting" for="export-format">文件格式<select id="export-format"><option value="pdf">PDF</option><option value="html">HTML</option><option value="docx">Word (.docx)</option><option value="wiki-html">单文件离线知识微站 (.html)</option><option value="epub">EPUB 3.0 电子书 (.epub)</option></select></label><label class="select-setting" id="export-wiki-scope-field" for="export-wiki-scope" hidden>收录范围<select id="export-wiki-scope"><option value="linked">当前笔记及一跳双链邻居</option><option value="folder">当前目录全部笔记</option><option value="vault">全库全部笔记</option></select></label><details class="ux-popover-menu export-roundtrip-menu" id="export-roundtrip-menu"><summary class="ux-popover-trigger" id="export-roundtrip-trigger" aria-label="复杂扩展语法四格式往返一致性预检菜单">🧪 复杂语法四格式预检 ▾</summary><div class="ux-popover-panel export-roundtrip-panel" role="menu"><button type="button" class="small-command" id="export-roundtrip-run-btn">执行 HTML / DOCX / PDF / EPUB 四格式预检</button><div id="export-roundtrip-result" class="export-roundtrip-report" aria-live="polite">检测嵌套 Callout、数学公式、跨篇章节/块内嵌、Dataview 静态快照、宽表与注释净化就绪度。</div></div></details><p id="export-status" role="status"></p></div><div class="dialog-footer"><button type="button" class="small-command" data-action="export-close">取消</button><button type="submit" class="primary-command" id="export-submit">导出</button></div></form></dialog>

  <dialog id="about-dialog" class="about-dialog" aria-labelledby="about-title"><form method="dialog">
    <div class="dialog-heading"><h2 id="about-title">软件说明</h2><button class="icon-button" aria-label="关闭软件说明">${icon('x')}</button></div>
    <div class="about-content">
      <div class="about-product"><img class="brand-logo" src="/inkloom.png" width="64" height="64" alt="Inkloom 墨图标志"><div><strong>Inkloom 墨图</strong><span>${currentVersion} · 一念落笔，万象成图。</span></div></div>
      <dl class="about-details">
        <div><dt>软件编写作者</dt><dd>达芬奇Vincent</dd></div>
        <div><dt>联系方式</dt><dd><span>微信号</span> <code class="contact-id">seveniear_7</code></dd></div>
        <div><dt>核心特性</dt><dd>纯本地 Markdown 知识库、全维双链、局部星图与万象知识图谱、双栏书卷排版与净化导出</dd></div>
      </dl>
      <section class="about-updates" aria-labelledby="about-updates-title"><h3 id="about-updates-title">版本更新</h3><div class="release-notes" tabindex="0" role="region" aria-label="版本更新记录"><table class="release-table"><thead><tr><th scope="col">版本</th><th scope="col">更新内容</th><th scope="col">日期</th></tr></thead><tbody>${releaseNotes.map(([version, summary, date]) => `<tr><td class="release-version">${version}</td><td class="release-summary">${summary}</td><td class="release-date">${date ? `<time datetime="${date}">${date}</time>` : '未记录'}</td></tr>`).join('')}</tbody></table></div></section>
    </div>
    <div class="dialog-footer"><button class="primary-command">关闭</button></div>
  </form></dialog>

  <dialog id="edit-dialog" class="edit-dialog"><form id="edit-form"><div class="dialog-heading"><h2 id="edit-title"></h2><button type="button" data-action="edit-close" class="icon-button" aria-label="关闭编辑">${icon('x')}</button></div><div class="edit-content" id="edit-content"></div><div class="dialog-footer"><button type="button" class="small-command" data-action="edit-close">取消</button><button type="button" class="small-command danger-command" id="edit-discard-btn" hidden>不保存直接退出</button><button type="submit" class="primary-command" id="edit-submit-btn">确定</button></div></form></dialog>
  <dialog id="diagram-dialog" class="diagram-dialog" aria-labelledby="diagram-title"><div class="dialog-heading"><h2 id="diagram-title">图表</h2><div class="diagram-view-controls">${button('zoom-out', '缩小图表', 'diagram-zoom-out')}<output id="diagram-zoom">100%</output>${button('zoom-in', '放大图表', 'diagram-zoom-in')}${button('maximize', '适应宽度', 'diagram-fit')}<span class="tool-separator"></span>${button('copy', '复制高清图表或 SVG', 'diagram-copy-image', 'id="diagram-copy-image-btn"')}${button('file-text', '复制图表源码', 'diagram-copy-source', 'id="diagram-copy-source-btn"')}${button('code-2', '编辑图表源码', 'diagram-source')}${button('x', '关闭图表', 'diagram-close')}</div></div><div id="diagram-viewport" class="diagram-viewport" tabindex="0" aria-label="图表浏览区"><div id="diagram-stage"></div></div></dialog>
  <div class="table-tools" id="table-tools" hidden aria-label="表格操作">${button('rows-3', '下方插入行', 'row-add')}${button('columns-2', '右侧插入列', 'column-add')}${button('align-left', '当前列左对齐', 'table-align-left', 'id="table-align-left-btn"')}${button('align-center', '当前列居中对齐', 'table-align-center', 'id="table-align-center-btn"')}${button('align-right', '当前列右对齐', 'table-align-right', 'id="table-align-right-btn"')}${button('copy', '复制当前列数据', 'table-copy-column', 'id="table-copy-column-btn"')}${button('chevron-up', '当前列升序', 'table-sort-asc', 'id="table-sort-asc-btn"')}${button('chevron-down', '当前列降序', 'table-sort-desc', 'id="table-sort-desc-btn"')}${button('sigma', '生成数值列汇总行 (Σ 合计/均值)', 'table-summary', 'id="table-summary-btn"')}${button('trash-2', '删除当前行', 'row-delete')}${button('x', '删除当前列', 'column-delete')}</div>
  <div id="vault-tree-context-menu" class="vault-tree-context-menu" role="menu" aria-label="目录树右键菜单" hidden></div>
  <input type="file" id="image-input" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple hidden>
  <div id="sr-live-announcer" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></div>
  <div id="toast" role="status" hidden></div>
`;
}
