import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import { localDate } from '../../../core/vault-graph.mjs';
import {
  buildVaultTree,
  buildNoteHeadingMindmapTree,
  buildFolderHierarchyMindmapTree,
  renderMindmapTreeSvg,
  collectBlockReferenceBacklinks,
} from '../../../core/vault-tree.mjs';
import {
  parseMarkdownSlides,
  computeNoteLineDiff,
  revertDiffHunk,
  KNOWLEDGE_CARD_THEMES,
  extractNoteKnowledgeCardPayload,
  renderKnowledgeShareCardSvg,
} from '../../../core/publication-presenter.mjs';
import { icon, mountLazyDialogElement } from '../shell/app-template.js';

export function createPresenterAndDiffDialogs(ctx) {
  const find = selector => document.querySelector(selector);
  let activeSlideDeck = null;
  let activeSlideIndex = 0;
  let slideShowNotes = true;
  let slideDarkTheme = false;
  const activeMindmapCollapsedIds = new Set();
  let activeMindmapRoot = null;
  let activeShareCardRendered = null;

  // 1. Slide Presenter Dialog
  function ensureSlidePresenterDialog() {
    return mountLazyDialogElement('slide-presenter-dialog', `
      <dialog id="slide-presenter-dialog" class="slide-presenter-dialog" aria-labelledby="slide-presenter-title">
        <header class="slide-presenter-header">
          <div class="slide-presenter-brand">
            <strong id="slide-presenter-title">幻灯片演示</strong>
            <span class="property-pill" id="slide-counter-pill" data-pill-tone="teal">1 / 1</span>
          </div>
          <div class="segmented-control ux-pill-bar slide-dots-bar" id="slide-dots-bar" role="tablist" aria-label="幻灯片页码水泡导航"></div>
          <div class="slide-presenter-controls">
            <button type="button" class="small-command" id="slide-toggle-notes" aria-pressed="true">演讲备注</button>
            <button type="button" class="small-command" id="slide-toggle-theme">明暗切换</button>
            <button type="button" class="icon-button" id="slide-close-btn" aria-label="退出幻灯片演示">${icon('x')}</button>
          </div>
        </header>
        <div class="slide-presenter-stage-wrap">
          <article class="slide-stage-card" id="slide-stage-card">
            <div class="slide-stage-body" id="slide-stage-body"></div>
          </article>
          <aside class="slide-speaker-notes" id="slide-speaker-notes" aria-label="演讲者备注"></aside>
        </div>
        <footer class="slide-presenter-footer">
          <button type="button" class="small-command" id="slide-prev-btn">← 上一页</button>
          <div class="slide-progress-track"><div class="slide-progress-fill" id="slide-progress-fill"></div></div>
          <button type="button" class="primary-command" id="slide-next-btn">下一页 →</button>
        </footer>
      </dialog>
    `, dialog => {
      ctx.getAppearance()?.apply();
      find('#slide-prev-btn')?.addEventListener('click', () => { activeSlideIndex--; renderActiveSlide(); });
      find('#slide-next-btn')?.addEventListener('click', () => { activeSlideIndex++; renderActiveSlide(); });
      find('#slide-toggle-notes')?.addEventListener('click', () => { slideShowNotes = !slideShowNotes; renderActiveSlide(); });
      find('#slide-toggle-theme')?.addEventListener('click', () => {
        slideDarkTheme = dialog?.dataset.slideTheme !== 'dark';
        if (dialog) dialog.dataset.slideTheme = slideDarkTheme ? 'dark' : 'light';
      });
      find('#slide-close-btn')?.addEventListener('click', () => dialog?.close());
      find('#slide-stage-body')?.addEventListener('click', event => {
        const chip = event.target.closest('[data-wiki-target]');
        if (!chip) return;
        dialog?.close();
        ctx.followWikiLink({ target: chip.dataset.wikiTarget || '', heading: chip.dataset.wikiHeading || '', ghost: false }).catch(ctx.showError);
      });
      document.addEventListener('keydown', event => {
        if (!dialog.open) return;
        if (['ArrowRight', 'PageDown', ' '].includes(event.key)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          activeSlideIndex++;
          renderActiveSlide();
          return;
        }
        if (['ArrowLeft', 'PageUp'].includes(event.key)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          activeSlideIndex--;
          renderActiveSlide();
          return;
        }
        if (event.key === 'Home') {
          event.preventDefault();
          event.stopImmediatePropagation();
          activeSlideIndex = 0;
          renderActiveSlide();
          return;
        }
        if (event.key === 'End' && activeSlideDeck) {
          event.preventDefault();
          event.stopImmediatePropagation();
          activeSlideDeck = activeSlideDeck;
          activeSlideIndex = activeSlideDeck.slides.length - 1;
          renderActiveSlide();
        }
      }, true);
    });
  }

  function renderActiveSlide() {
    if (!activeSlideDeck || !activeSlideDeck.slides.length) return;
    const total = activeSlideDeck.slides.length;
    activeSlideIndex = Math.max(0, Math.min(total - 1, activeSlideIndex));
    const slide = activeSlideDeck.slides[activeSlideIndex];
    find('#slide-presenter-title').textContent = `📽️ ${activeSlideDeck.title}`;
    find('#slide-counter-pill').textContent = `第 ${activeSlideIndex + 1} / ${total} 页`;

    const dotsBar = find('#slide-dots-bar');
    dotsBar.replaceChildren();
    for (const s of activeSlideDeck.slides) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ux-pill-option slide-dot-pill';
      btn.dataset.pillTone = 'teal';
      btn.dataset.slidePage = String(s.pageNumber);
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(s.index === activeSlideIndex));
      btn.tabIndex = s.index === activeSlideIndex ? 0 : -1;
      btn.textContent = `${s.pageNumber}. ${s.title.slice(0, 12)}`;
      btn.onclick = () => {
        activeSlideIndex = s.index;
        renderActiveSlide();
      };
      dotsBar.append(btn);
    }

    find('#slide-stage-body').innerHTML = slide.html;
    const notesEl = find('#slide-speaker-notes');
    notesEl.hidden = !slideShowNotes;
    notesEl.textContent = `🎙️ 演讲者备注：${slide.speakerNotes}`;
    find('#slide-toggle-notes').setAttribute('aria-pressed', String(slideShowNotes));
    find('#slide-prev-btn').disabled = activeSlideIndex <= 0;
    find('#slide-next-btn').disabled = activeSlideIndex >= total - 1;
    const pct = total <= 1 ? 100 : Math.round(((activeSlideIndex + 1) / total) * 100);
    find('#slide-progress-fill').style.width = `${pct}%`;
  }

  function openSlidePresenter() {
    ctx.flushRichEditor();
    activeSlideDeck = parseMarkdownSlides(ctx.getDocumentSource(), { title: ctx.getDocumentInfo().name });
    activeSlideIndex = 0;
    const dialog = ensureSlidePresenterDialog();
    dialog.dataset.slideTheme = slideDarkTheme ? 'dark' : (document.documentElement.dataset.uiMode === 'dark' ? 'dark' : 'light');
    renderActiveSlide();
    if (!dialog.open) dialog.showModal();
  }

  // 2. Mindmap Presenter Dialog
  function ensureMindmapPresenterDialog() {
    return mountLazyDialogElement('mindmap-presenter-dialog', `
      <dialog id="mindmap-presenter-dialog" class="quick-switcher-dialog mindmap-presenter-dialog" aria-labelledby="mindmap-presenter-title">
        <div class="dialog-heading">
          <h2 id="mindmap-presenter-title">🌿 知识大纲与多级目录层级思维导图</h2>
          <button type="button" class="icon-button" id="mindmap-close-btn" aria-label="关闭思维导图">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="mindmap-mode-select" style="margin:0;flex:1">导图范围
              <select id="mindmap-mode-select">
                <option value="note">📄 当前笔记章节与双链结构</option>
                <option value="folder">📁 选中目录（或全库）多级目录结构</option>
              </select>
            </label>
            <label class="select-setting" for="mindmap-folder-select" id="mindmap-folder-field" style="margin:0;flex:1" hidden>目标目录
              <select id="mindmap-folder-select" aria-label="选择目录思维导图范围"></select>
            </label>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="mindmap-expand-all-btn">全部展开至最底层</button>
              <button type="button" class="small-command" id="mindmap-collapse-all-btn">收起子级分支</button>
              <button type="button" class="small-command" id="mindmap-copy-svg-btn">复制导图 SVG</button>
            </div>
          </div>
          <div class="segmented-control ux-pill-bar" id="mindmap-stats-bar" aria-label="思维导图与块引用统计"></div>
          <div class="mindmap-stage-viewport" id="mindmap-stage-viewport" role="region" aria-label="交互式知识大纲思维导图画布"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#mindmap-close-btn')?.addEventListener('click', () => find('#mindmap-presenter-dialog')?.close());
      find('#mindmap-mode-select')?.addEventListener('change', () => {
        activeMindmapCollapsedIds.clear();
        renderMindmapPresenter();
      });
      find('#mindmap-folder-select')?.addEventListener('change', () => {
        activeMindmapCollapsedIds.clear();
        renderMindmapPresenter();
      });
      find('#mindmap-expand-all-btn')?.addEventListener('click', () => {
        activeMindmapCollapsedIds.clear();
        renderMindmapPresenter();
        ctx.toast('已将思维导图全部展开至最底层');
      });
      find('#mindmap-collapse-all-btn')?.addEventListener('click', () => {
        if (!activeMindmapRoot) return;
        const collectSubIds = node => {
          for (const child of node.children || []) {
            if ((child.children || []).length > 0) {
              activeMindmapCollapsedIds.add(child.id);
              collectSubIds(child);
            }
          }
        };
        collectSubIds(activeMindmapRoot);
        renderMindmapPresenter();
        ctx.toast('已收起思维导图子级分支');
      });
      find('#mindmap-copy-svg-btn')?.addEventListener('click', async () => {
        const svgMarkup = find('#mindmap-stage-viewport')?.innerHTML || '';
        window.__inkloomLastCopiedMindmapSvg = svgMarkup;
        await navigator.clipboard?.writeText(svgMarkup).catch(() => {});
        ctx.toast('已复制思维导图高清矢量 SVG 到剪贴板');
      });
      find('#mindmap-stage-viewport')?.addEventListener('click', event => {
        const nodeGroup = event.target.closest('[data-mindmap-node-id]');
        if (!nodeGroup) return;
        const nodeId = nodeGroup.dataset.mindmapNodeId;
        const noteId = nodeGroup.dataset.mindmapNoteId;
        const wikiTarget = nodeGroup.dataset.mindmapWikilink;
        if (wikiTarget) {
          find('#mindmap-presenter-dialog')?.close();
          ctx.followWikiLink({ target: wikiTarget, heading: '', ghost: false }).catch(ctx.showError);
          return;
        }
        if (noteId && nodeId.startsWith('mindmap-note:')) {
          find('#mindmap-presenter-dialog')?.close();
          ctx.openVaultNoteById(noteId).catch(ctx.showError);
          return;
        }
        if (nodeId && !nodeId.startsWith('note-root:')) {
          if (activeMindmapCollapsedIds.has(nodeId)) activeMindmapCollapsedIds.delete(nodeId);
          else activeMindmapCollapsedIds.add(nodeId);
          renderMindmapPresenter();
        }
      });
    });
  }

  function renderMindmapPresenter() {
    const mode = find('#mindmap-mode-select')?.value || 'note';
    const folderField = find('#mindmap-folder-field');
    if (folderField) folderField.hidden = mode !== 'folder';
    const targetFolder = find('#mindmap-folder-select')?.value || '';
    const statsBar = find('#mindmap-stats-bar');
    const stage = find('#mindmap-stage-viewport');
    if (!stage || !statsBar) return;

    const vaultGraph = ctx.getVaultGraph();
    if (mode === 'folder') {
      const tree = buildVaultTree(vaultGraph?.notes || [], {
        folders: ctx.getVaultState().folders || [],
        sortBy: ctx.getSettings().vaultTreeSort || 'name-asc',
      });
      activeMindmapRoot = buildFolderHierarchyMindmapTree(tree, targetFolder);
    } else {
      const activeId = ctx.getActiveNoteId();
      const activeNode = vaultGraph?.nodeMap.get(activeId);
      const docName = ctx.getDocumentInfo().name;
      activeMindmapRoot = buildNoteHeadingMindmapTree({
        id: activeId,
        title: activeNode?.cleanTitle || activeNode?.title || docName,
        name: docName,
        source: ctx.getDocumentSource(),
      });
    }

    const rendered = renderMindmapTreeSvg(activeMindmapRoot, {
      collapsedNodeIds: [...activeMindmapCollapsedIds],
    });
    const blockIndex = collectBlockReferenceBacklinks(vaultGraph?.notes || []);
    statsBar.replaceChildren();
    for (const [labelText, tone] of [
      [`导图节点 ${rendered.nodeCount} 个`, 'teal'],
      [`连接分支 ${rendered.edgeCount} 条`, 'blue'],
      [`层级深度 ${rendered.maxDepth + 1} 层`, 'emerald'],
      [`全库块锚点 ${blockIndex.definitions.length} 处 · 引用 ${blockIndex.references.length} 处`, 'amber'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = labelText;
      statsBar.append(pill);
    }
    stage.innerHTML = rendered.svg;
  }

  function openMindmapPresenter({ mode = 'note', folderPath = undefined } = {}) {
    ctx.flushRichEditor();
    const dialog = ensureMindmapPresenterDialog();
    const modeSelect = find('#mindmap-mode-select');
    const folderField = find('#mindmap-folder-field');
    const folderSelect = find('#mindmap-folder-select');
    if (modeSelect) modeSelect.value = mode === 'folder' ? 'folder' : 'note';
    if (folderSelect) {
      const folders = ctx.collectAllKnownFolders();
      const chosenFolder = folderPath !== undefined ? folderPath : (ctx.getSelectedTreeFolderPath() || '');
      folderSelect.replaceChildren(new Option('🏠 全库根目录', ''));
      for (const f of folders) {
        folderSelect.append(new Option(`📁 ${f}`, f));
      }
      if ([...folderSelect.options].some(opt => opt.value === chosenFolder)) {
        folderSelect.value = chosenFolder;
      }
    }
    if (folderField) folderField.hidden = (modeSelect?.value || 'note') !== 'folder';
    activeMindmapCollapsedIds.clear();
    renderMindmapPresenter();
    if (!dialog.open) dialog.showModal();
  }

  // 3. Knowledge Share Card Dialog
  function ensureShareCardDialog() {
    const themeOptionsHtml = Object.values(KNOWLEDGE_CARD_THEMES).map(t => `<option value="${t.id}">${t.name}</option>`).join('');
    return mountLazyDialogElement('share-card-dialog', `
      <dialog id="share-card-dialog" class="quick-switcher-dialog share-card-dialog" aria-labelledby="share-card-title">
        <div class="dialog-heading">
          <h2 id="share-card-title">🖼️ 笔记知识金句与分享卡片离线渲染器</h2>
          <button type="button" class="icon-button" id="share-card-close-btn" aria-label="关闭分享卡片">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="share-card-theme-select" style="margin:0;flex:1">卡片版式
              <select id="share-card-theme-select" aria-label="选择知识分享卡片主题版式">${themeOptionsHtml}</select>
            </label>
            <label class="select-setting" for="share-card-author-input" style="margin:0;flex:1">署名印章
              <input id="share-card-author-input" type="text" placeholder="达芬奇Vincent · 墨图" aria-label="分享卡片作者署名">
            </label>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="share-card-copy-svg-btn">复制卡片 SVG</button>
              <button type="button" class="small-command" id="share-card-download-svg-btn">导出 SVG</button>
              <button type="button" class="primary-command" id="share-card-download-png-btn">导出高清 PNG</button>
            </div>
          </div>
          <textarea id="share-card-custom-text" class="ai-sr-anki-import-input" rows="2" placeholder="可自由微调卡片金句内容（自动净化双链语法）..." aria-label="分享卡片精选正文"></textarea>
          <div class="segmented-control ux-pill-bar" id="share-card-stats-bar" aria-label="分享卡片尺寸与字数统计"></div>
          <div class="mindmap-stage-viewport share-card-preview-stage" id="share-card-preview-stage" role="region" aria-label="知识金句分享卡片实时预览"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#share-card-close-btn')?.addEventListener('click', () => find('#share-card-dialog')?.close());
      find('#share-card-theme-select')?.addEventListener('change', () => renderShareCardPreview());
      find('#share-card-author-input')?.addEventListener('input', () => renderShareCardPreview());
      find('#share-card-custom-text')?.addEventListener('input', () => renderShareCardPreview());
      find('#share-card-copy-svg-btn')?.addEventListener('click', async () => {
        if (!activeShareCardRendered?.svg) renderShareCardPreview();
        const svgMarkup = activeShareCardRendered?.svg || '';
        window.__inkloomLastCopiedShareCardSvg = svgMarkup;
        await navigator.clipboard?.writeText(svgMarkup).catch(() => {});
        ctx.toast('已复制知识分享卡片矢量 SVG 到剪贴板');
      });
      find('#share-card-download-svg-btn')?.addEventListener('click', () => {
        if (!activeShareCardRendered?.svg) renderShareCardPreview();
        const svgMarkup = activeShareCardRendered?.svg || '';
        const safeStem = (activeShareCardRendered?.title || '墨图知识卡片').replace(/[\\/:*?"<>|]+/g, '-');
        const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${safeStem}-卡片.svg`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1200);
        ctx.toast(`已导出知识卡片 SVG：${safeStem}-卡片.svg`);
      });
      find('#share-card-download-png-btn')?.addEventListener('click', async () => {
        if (!activeShareCardRendered?.svg) renderShareCardPreview();
        const rendered = activeShareCardRendered;
        if (!rendered?.svg) return;
        const safeStem = (rendered.title || '墨图知识卡片').replace(/[\\/:*?"<>|]+/g, '-');
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = rendered.width * scale;
        canvas.height = rendered.height * scale;
        const ctx2d = canvas.getContext('2d');
        const svgBlob = new Blob([rendered.svg], { type: 'image/svg+xml;charset=utf-8' });
        const svgUrl = URL.createObjectURL(svgBlob);
        try {
          await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              ctx2d.scale(scale, scale);
              ctx2d.drawImage(img, 0, 0, rendered.width, rendered.height);
              resolve();
            };
            img.onerror = reject;
            img.src = svgUrl;
          });
          const pngDataUrl = canvas.toDataURL('image/png');
          window.__inkloomLastExportedShareCardPng = pngDataUrl;
          const link = document.createElement('a');
          link.href = pngDataUrl;
          link.download = `${safeStem}-卡片.png`;
          link.click();
          ctx.toast(`已导出 2x 高清知识卡片 PNG（${canvas.width}×${canvas.height} px）`);
        } catch (err) {
          ctx.showError(err);
        } finally {
          URL.revokeObjectURL(svgUrl);
        }
      });
    });
  }

  function renderShareCardPreview() {
    const stage = find('#share-card-preview-stage');
    const statsBar = find('#share-card-stats-bar');
    if (!stage || !statsBar) return;
    const theme = find('#share-card-theme-select')?.value || 'scroll-light';
    const customAuthor = find('#share-card-author-input')?.value?.trim() || '';
    const customExcerpt = find('#share-card-custom-text')?.value?.trim() || '';
    const activeId = ctx.getActiveNoteId();
    const activeNode = ctx.getVaultGraph()?.nodeMap.get(activeId);
    const docName = ctx.getDocumentInfo().name;

    activeShareCardRendered = renderKnowledgeShareCardSvg(
      {
        id: activeId,
        title: activeNode?.cleanTitle || activeNode?.title || docName,
        name: docName,
        source: ctx.getDocumentSource(),
        tags: activeNode?.tags || [],
        date: activeNode?.date || localDate(),
      },
      {
        theme,
        selectionText: customExcerpt,
        customAuthor,
      },
    );

    statsBar.replaceChildren();
    for (const [labelText, tone] of [
      [`主题 · ${activeShareCardRendered.themeName}`, 'teal'],
      [`尺寸 · ${activeShareCardRendered.width} × ${activeShareCardRendered.height} px`, 'blue'],
      [`排版 · ${activeShareCardRendered.lineCount} 行金句`, 'emerald'],
      [`原文字数 · ${activeShareCardRendered.wordCount} 字`, 'amber'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = labelText;
      statsBar.append(pill);
    }
    stage.innerHTML = activeShareCardRendered.svg;
  }

  function openShareCardDialog({ fromSelection = false } = {}) {
    ctx.flushRichEditor();
    const dialog = ensureShareCardDialog();
    const selTools = find('#selection-tools');
    if (selTools) selTools.hidden = true;

    let selectedText = '';
    if (fromSelection) {
      const sel = ctx.getSelection();
      const docSrc = ctx.getDocumentSource();
      selectedText = (sel.to > sel.from ? docSrc.slice(sel.from, sel.to) : '') || window.getSelection?.()?.toString?.() || '';
    }
    const activeId = ctx.getActiveNoteId();
    const activeNode = ctx.getVaultGraph()?.nodeMap.get(activeId);
    const docName = ctx.getDocumentInfo().name;
    const payload = extractNoteKnowledgeCardPayload(
      {
        id: activeId,
        title: activeNode?.cleanTitle || activeNode?.title || docName,
        name: docName,
        source: ctx.getDocumentSource(),
        tags: activeNode?.tags || [],
        date: activeNode?.date || localDate(),
      },
      { selectionText: selectedText },
    );

    const authorInput = find('#share-card-author-input');
    if (authorInput && !authorInput.value.trim()) {
      authorInput.value = payload.author;
    }
    const customText = find('#share-card-custom-text');
    if (customText) {
      customText.value = payload.excerptText;
    }
    renderShareCardPreview();
    if (!dialog.open) dialog.showModal();
  }

  // 4. Note Line Diff & Hunk Revert Dialog
  function ensureNoteDiffDialog() {
    return mountLazyDialogElement('note-diff-dialog', `
      <dialog id="note-diff-dialog" class="quick-switcher-dialog note-diff-dialog" aria-labelledby="note-diff-title">
        <div class="dialog-heading">
          <h2 id="note-diff-title">🕒 当前笔记逐行历史 Diff 与段落级局部回滚</h2>
          <button type="button" class="icon-button" id="note-diff-close" aria-label="关闭版本对比">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="note-diff-baseline-select" style="margin:0;flex:1">对比基线版本
              <select id="note-diff-baseline-select">
                <option value="saved">💾 已保存磁盘基线版（对比当前未保存改动）</option>
                <option value="initial">🕒 本次打开初始版（对比打开以来的改动）</option>
              </select>
            </label>
            <button type="button" class="small-command" id="note-diff-revert-all">全部还原至基线</button>
          </div>
          <div class="segmented-control ux-pill-bar" id="note-diff-stats-bar" aria-label="版本差异统计胶囊"></div>
          <div class="note-diff-hunks-list" id="note-diff-hunks-list" role="region" aria-label="逐行差异与局部回滚列表"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#note-diff-close')?.addEventListener('click', () => find('#note-diff-dialog')?.close());
      find('#note-diff-baseline-select')?.addEventListener('change', () => renderNoteDiffDialog());
      find('#note-diff-revert-all')?.addEventListener('click', () => {
        const mode = find('#note-diff-baseline-select')?.value || 'saved';
        const curSrc = ctx.getDocumentSource();
        const reverted = revertDiffHunk(curSrc, ctx.getSelectedDiffBaselineSource(mode), 'all');
        if (reverted.reverted) {
          ctx.changeDocument(minimalChange(curSrc, reverted.source), 'command');
          ctx.flushRichEditor();
          renderNoteDiffDialog();
          ctx.toast('已将当前笔记还原至所选基线版本（可按 Ctrl+Z 撤销）');
        }
      });
    });
  }

  function renderNoteDiffDialog() {
    const mode = find('#note-diff-baseline-select')?.value || 'saved';
    const baselineSource = ctx.getSelectedDiffBaselineSource(mode);
    const diff = computeNoteLineDiff(baselineSource, ctx.getDocumentSource());
    const statsBar = find('#note-diff-stats-bar');
    const hunksList = find('#note-diff-hunks-list');
    const revertAllBtn = find('#note-diff-revert-all');
    if (!statsBar || !hunksList) return;

    if (revertAllBtn) revertAllBtn.disabled = diff.identical;
    statsBar.replaceChildren();
    for (const [label, tone] of [
      [`变更块 ${diff.stats.hunks} 处`, 'teal'],
      [`新增 +${diff.stats.added} 行`, 'emerald'],
      [`删除 -${diff.stats.removed} 行`, 'rose'],
      [`未变更 ${diff.stats.unchanged} 行`, 'slate'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = label;
      statsBar.append(pill);
    }

    hunksList.replaceChildren();
    if (diff.identical) {
      const empty = document.createElement('p');
      empty.className = 'search-results-empty';
      empty.textContent = '当前笔记内容与所选基线版本完全一致，无增删差异。';
      hunksList.append(empty);
      return;
    }

    for (const hunk of diff.hunks) {
      const card = document.createElement('article');
      card.className = 'note-diff-hunk-card';
      card.dataset.diffHunkId = hunk.id;
      const head = document.createElement('div');
      head.className = 'note-diff-hunk-head';
      const title = document.createElement('strong');
      title.textContent = `${hunk.header} （${hunk.summary}）`;
      const revertBtn = document.createElement('button');
      revertBtn.type = 'button';
      revertBtn.className = 'small-command';
      revertBtn.dataset.revertHunk = hunk.id;
      revertBtn.textContent = '还原此更改块';
      revertBtn.onclick = () => {
        const curMode = find('#note-diff-baseline-select')?.value || 'saved';
        const curSrc = ctx.getDocumentSource();
        const reverted = revertDiffHunk(curSrc, ctx.getSelectedDiffBaselineSource(curMode), hunk.id);
        if (reverted.reverted) {
          ctx.changeDocument(minimalChange(curSrc, reverted.source), 'command');
          ctx.flushRichEditor();
          renderNoteDiffDialog();
          ctx.toast(`已局部还原更改块 ${hunk.id}（可按 Ctrl+Z 撤销）`);
        }
      };
      head.append(title, revertBtn);

      const linesBox = document.createElement('div');
      linesBox.className = 'note-diff-lines';
      for (const line of hunk.lines) {
        const row = document.createElement('div');
        row.className = 'note-diff-line ' + (line.type === 'del' ? 'is-del' : 'is-add');
        const prefix = line.type === 'del' ? '-' : '+';
        row.textContent = `${prefix} ${line.text}`;
        linesBox.append(row);
      }
      card.append(head, linesBox);
      hunksList.append(card);
    }
  }

  function openNoteDiffDialog() {
    ctx.flushRichEditor();
    ctx.ensureNoteHistoryBaselines();
    const dialog = ensureNoteDiffDialog();
    renderNoteDiffDialog();
    if (!dialog.open) dialog.showModal();
  }

  // 5. Multi-Window Docking Dialog
  function ensureMultiWindowDialog() {
    return mountLazyDialogElement('multi-window-dialog', `
      <dialog id="multi-window-dialog" class="quick-switcher-dialog multi-window-dialog" aria-labelledby="multi-window-title">
        <div class="dialog-heading">
          <h2 id="multi-window-title">🪟 跨原生窗口多屏协同与副窗口管理</h2>
          <button type="button" class="icon-button" id="multi-window-close" aria-label="关闭多屏协同管理">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <small id="multi-window-summary">主副窗口共享单实例 VaultStore 锁与实时同步总线（支持向下拖拽顶部页签水泡直接拆出副窗口）</small>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="mw-spawn-note-btn">↗ 拆出当前笔记</button>
              <button type="button" class="small-command" id="mw-spawn-graph-btn">↗ 拆出知识星图</button>
              <button type="button" class="small-command" id="mw-spawn-whiteboard-btn">↗ 拆出手绘白板</button>
              <button type="button" class="small-command" id="mw-spawn-reader-btn">↗ 拆出原件精读</button>
              <button type="button" class="small-command" id="multi-window-sync-test-btn">⚡ 广播跨窗同步</button>
              <button type="button" class="small-command danger-command" id="multi-window-close-all-btn">关闭全部副窗口</button>
            </div>
          </div>
          <div class="note-diff-hunks-list" id="multi-window-list" role="region" aria-label="当前活跃窗口列表"></div>
          <div class="ai-citation-card" id="multi-window-sync-log" aria-label="跨窗口同步总线状态">暂无跨窗口同步事件</div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      ctx.docking.setMultiWindowDialogRenderer(renderMultiWindowDialog);
      find('#multi-window-close')?.addEventListener('click', () => find('#multi-window-dialog')?.close());
      find('#mw-spawn-note-btn')?.addEventListener('click', () => ctx.docking.openTargetInSecondaryWindow({ targetType: 'note' }).catch(ctx.showError));
      find('#mw-spawn-graph-btn')?.addEventListener('click', () => ctx.docking.openTargetInSecondaryWindow({ targetType: 'graph', title: '万象知识星图' }).catch(ctx.showError));
      find('#mw-spawn-whiteboard-btn')?.addEventListener('click', () => ctx.docking.openTargetInSecondaryWindow({ targetType: 'whiteboard', title: 'Excalidraw 手绘白板' }).catch(ctx.showError));
      find('#mw-spawn-reader-btn')?.addEventListener('click', () => ctx.docking.openTargetInSecondaryWindow({ targetType: 'reader', title: 'PDF / EPUB 原件精读', relativePath: 'raw/智能制造与双链溯源规范.pdf', readerPage: 1 }).catch(ctx.showError));
      find('#multi-window-sync-test-btn')?.addEventListener('click', () => ctx.docking.broadcastSyncTest().catch(ctx.showError));
      find('#multi-window-close-all-btn')?.addEventListener('click', () => ctx.docking.closeSecondaryWindowById('all').catch(ctx.showError));
    });
  }

  function renderMultiWindowDialog() {
    const listEl = find('#multi-window-list');
    const summaryEl = find('#multi-window-summary');
    const logEl = find('#multi-window-sync-log');
    if (!listEl) return;
    const state = ctx.docking.multiWindowState;
    const secondaryCount = state.windows.filter(w => w.isSecondary).length;
    if (summaryEl) {
      summaryEl.textContent = `当前活跃窗口：共 ${state.activeWindowCount} 个（主工作区 1 个 · 独立副窗口 ${secondaryCount} 个）`;
    }
    if (logEl) {
      logEl.textContent = state.lastSyncMessage;
    }
    listEl.replaceChildren();
    const typeLabels = {
      note: '📄 笔记工作窗',
      graph: '🕸️ 万象知识星图',
      whiteboard: '🎨 Excalidraw 白板',
      reader: '📖 原件精读器',
    };
    for (const win of state.windows) {
      const card = document.createElement('div');
      card.className = 'note-diff-hunk-card multi-window-item-card';
      card.dataset.windowEntryId = win.windowId;
      card.dataset.windowSecondary = String(Boolean(win.isSecondary));
      const head = document.createElement('div');
      head.className = 'note-diff-hunk-head';
      const badgeText = win.isSecondary ? (typeLabels[win.targetType] || '🪟 独立副窗口') : '🏠 主工作区窗口';
      const titleStrong = document.createElement('strong');
      titleStrong.textContent = `${badgeText} · ${win.title || '主工作区'}`;
      head.append(titleStrong);
      if (win.isSecondary) {
        const closeSubBtn = document.createElement('button');
        closeSubBtn.type = 'button';
        closeSubBtn.className = 'small-command';
        closeSubBtn.dataset.closeWindowId = win.windowId;
        closeSubBtn.textContent = '关闭副窗口';
        closeSubBtn.onclick = () => {
          ctx.docking.closeSecondaryWindowById(win.windowId).catch(ctx.showError);
        };
        head.append(closeSubBtn);
      } else {
        const primaryBadge = document.createElement('small');
        primaryBadge.textContent = `窗口 ID: ${String(win.windowId).slice(0, 8)}`;
        head.append(primaryBadge);
      }
      card.append(head);
      listEl.append(card);
    }
  }

  async function openMultiWindowDialog() {
    await ctx.docking.refreshWindowsList();
    const dialog = ensureMultiWindowDialog();
    renderMultiWindowDialog();
    if (!dialog.open) dialog.showModal();
  }

  return {
    openSlidePresenter,
    openMindmapPresenter,
    openShareCardDialog,
    openNoteDiffDialog,
    openMultiWindowDialog,
  };
}
