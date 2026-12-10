import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import { outlineOf, imageInsertion } from '../../../vendor/inklet/app/src/markdown.js';
import { groupSearchMatches } from '../../../vendor/inklet/app/src/search-engine.js';
import { renderMarkup } from '../../../vendor/inklet/app/src/renderers.js';
import { stripNumericPrefix, localDate } from '../../../core/vault-graph.mjs';
import { SUPPORTED_RAW_EXTENSIONS, detectRawFileFormat, uint8ArrayToBase64 } from '../../../core/raw-document-ingestor.mjs';
import {
  compileComplexMarkdownForPublication,
  auditComplexSyntaxPublicationRoundTrip,
} from '../../../core/publication-roundtrip.mjs';
import { convertDelimitedTextToMarkdownTable } from '../../../core/in-place-copilot.mjs';
import { escapeHtml, themes } from '../shell/app-template.js';

export function createSearchDiagramExportController(ctx) {
  const find = selector => document.querySelector(selector);
  const searchWorker = new Worker(new URL('../../../vendor/inklet/app/src/search-worker.js', import.meta.url), { type: 'module' });
  let results = [];
  let totalResults = 0;
  let selectedResult = -1;
  let resultsRevision = -1;
  let searchGroups = [];
  let searchId = 0;
  let searchTimer = null;
  let imageImportBusy = false;
  let diagramZoom = 0.8;
  let diagramSize = null;
  let diagramRequest = 0;
  let diagramEdit = null;
  let currentDiagramCode = '';
  let exportController = null;
  let exportImageConfirmation = null;

  const matchesForSource = () => results;
  const matchesForRich = () => selectedResult >= 250 ? [...results.slice(0, 250), results[selectedResult]] : results.slice(0, 250);

  searchWorker.onmessage = event => {
    const session = ctx.getDocumentSession();
    if (find('#search-panel').hidden || event.data.id !== searchId || event.data.revision !== session.revision) return;
    results = event.data.matches.slice(0, 5000);
    totalResults = event.data.count;
    selectedResult = -1;
    resultsRevision = session.revision;
    find('#search-count').textContent = totalResults.toLocaleString() + ' 处';
    find('#search-time').textContent = Math.round(event.data.duration) + ' ms';
    ctx.refreshEditorsSearch();
    renderSearchResults();
  };

  function postDocumentToSearchWorker(source, revision) {
    searchWorker.postMessage({ type: 'document', source, revision });
  }

  function postChangeToSearchWorker(change, revision) {
    searchWorker.postMessage({ type: 'change', change, revision });
  }

  function resetSearchStateOnSwitch() {
    clearTimeout(searchTimer);
    results = [];
    totalResults = 0;
    selectedResult = -1;
    resultsRevision = -1;
    searchId++;
    searchGroups = [];
  }

  function toggleSearch(show = find('#search-panel').hidden) {
    find('#search-panel').hidden = !show;
    if (show) {
      find('#selection-tools').hidden = true;
      find('#search-input').focus();
      find('#search-input').select();
      scheduleSearch();
    } else {
      clearTimeout(searchTimer);
      searchId++;
      invalidateSearch();
    }
  }

  function renderSearchResults() {
    const settings = ctx.getSettings();
    const session = ctx.getDocumentSession();
    const panel = find('#search-results-panel');
    panel.hidden = settings.searchResults !== true || find('#search-panel').hidden || !settings.rich;
    const list = find('#search-results-list');
    list.replaceChildren();
    searchGroups = [];
    if (panel.hidden) return;
    if (results.length && resultsRevision === session.revision) {
      ctx.flushRichEditor();
      searchGroups = groupSearchMatches(results, outlineOf(ctx.getRichParsed()));
    }
    find('#search-results-summary').textContent = `${totalResults.toLocaleString()} 处 · ${searchGroups.length} 个位置`;
    for (const [index, group] of searchGroups.entries()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'search-result-heading';
      row.dataset.groupIndex = index;
      row.innerHTML = `<span class="search-result-title">${escapeHtml(group.title)}</span><span class="search-result-count">${group.count}</span>`;
      row.addEventListener('click', () => selectMatch(group.firstMatch));
      list.append(row);
    }
  }

  function invalidateSearch() {
    results = [];
    totalResults = 0;
    selectedResult = -1;
    resultsRevision = -1;
    find('#search-count').textContent = '0 处';
    find('#search-time').textContent = '';
    ctx.refreshEditorsSearch();
    renderSearchResults();
  }

  function scheduleSearch() {
    clearTimeout(searchTimer);
    searchId++;
    invalidateSearch();
    if (find('#search-panel').hidden || !find('#search-input').value) return;
    find('#search-count').textContent = '查找中...';
    const revision = ctx.getDocumentSession().revision;
    searchTimer = setTimeout(() => {
      searchWorker.postMessage({
        type: 'search',
        id: searchId,
        revision,
        query: find('#search-input').value,
        options: { sensitive: find('#case-toggle').getAttribute('aria-pressed') === 'true' },
      });
    }, 60);
  }

  function nextMatch(direction) {
    if (!results.length || resultsRevision !== ctx.getDocumentSession().revision) return;
    selectMatch((selectedResult + direction + results.length) % results.length);
  }

  function selectMatch(index) {
    if (!results[index] || resultsRevision !== ctx.getDocumentSession().revision) return;
    selectedResult = index;
    const match = results[selectedResult];
    ctx.reveal(match.from, match.to);
    find('#search-count').textContent = (selectedResult + 1) + ' / ' + totalResults.toLocaleString();
  }

  function replaceCurrent() {
    if (!results.length || resultsRevision !== ctx.getDocumentSession().revision) return;
    if (selectedResult < 0) nextMatch(1);
    const match = results[selectedResult];
    ctx.changeDocument({ ...match, insert: find('#replace-input').value }, 'command');
    results = [];
    selectedResult = -1;
    scheduleSearch();
  }

  async function replaceAll() {
    const session = ctx.getDocumentSession();
    if (!results.length || resultsRevision !== session.revision) return;
    const replacement = find('#replace-input').value;
    const count = results.length;
    const previous = session.source;
    if (session.replaceBatch(results.map(match => ({ ...match, insert: replacement })))) {
      ctx.syncEditorsAfterBatchReplace(previous);
      postDocumentToSearchWorker(session.source, session.revision);
      ctx.notifyChanged();
    }
    results = [];
    scheduleSearch();
    ctx.toast('已替换 ' + count + ' 处');
  }

  function resizeDiagramPreview() {
    if (!find('#diagram-dialog').open) return;
    const viewport = find('#diagram-viewport');
    const width = diagramSize?.width || Math.max(180, viewport.clientWidth - 40);
    find('#diagram-stage').style.width = Math.round(width * diagramZoom) + 'px';
    find('#diagram-stage').style.height = diagramSize ? Math.round(diagramSize.height * diagramZoom) + 'px' : '';
    find('#diagram-zoom').textContent = Math.round(diagramZoom * 100) + '%';
  }

  async function openDiagramPreview(code, edit) {
    const request = ++diagramRequest;
    diagramZoom = 0.8;
    diagramEdit = edit;
    diagramSize = null;
    currentDiagramCode = String(code || '');
    find('#diagram-title').textContent = '图表';
    find('[data-action="diagram-source"]').hidden = !edit;
    const copySrcBtn = find('[data-action="diagram-copy-source"]');
    if (copySrcBtn) copySrcBtn.hidden = false;
    find('#diagram-stage').textContent = '正在准备图表...';
    if (!find('#diagram-dialog').open) find('#diagram-dialog').showModal();
    resizeDiagramPreview();
    const settings = ctx.getSettings();
    const markup = await renderMarkup('mermaid', code, themes[settings.rightTheme]?.family === 'dark' ? 'dark' : 'neutral');
    if (request !== diagramRequest || !find('#diagram-dialog').open) return;
    find('#diagram-stage').innerHTML = markup;
    const box = find('#diagram-stage > svg')?.viewBox.baseVal;
    if (box?.width > 0 && box.height > 0) diagramSize = { width: box.width, height: box.height };
    resizeDiagramPreview();
  }

  async function openImagePreview(path, alt) {
    const request = ++diagramRequest;
    diagramZoom = 0.8;
    diagramSize = null;
    diagramEdit = null;
    currentDiagramCode = String(path || '');
    find('[data-action="diagram-source"]').hidden = true;
    const copySrcBtn = find('[data-action="diagram-copy-source"]');
    if (copySrcBtn) copySrcBtn.hidden = true;
    find('#diagram-title').textContent = alt || '图片';
    if (!find('#diagram-dialog').open) find('#diagram-dialog').showModal();
    const image = new Image();
    image.alt = alt || '图片';
    image.src = ctx.assetUrl(path);
    try { await image.decode(); } catch { return; }
    if (request !== diagramRequest || !find('#diagram-dialog').open) return;
    diagramSize = { width: image.naturalWidth, height: image.naturalHeight };
    find('#diagram-stage').replaceChildren(image);
    resizeDiagramPreview();
  }

  async function handleDiagramAction(name) {
    if (name === 'diagram-close') { find('#diagram-dialog').close(); return true; }
    if (name === 'diagram-source') { const edit = diagramEdit; find('#diagram-dialog').close(); edit?.(); return true; }
    if (name === 'diagram-copy-source') {
      const codeText = currentDiagramCode || '';
      window.__inkloomLastCopiedText = codeText;
      await navigator.clipboard?.writeText(codeText).catch(() => {});
      ctx.toast('已复制 Mermaid 图表源码到剪贴板');
      return true;
    }
    if (name === 'diagram-copy-image') {
      const svgEl = find('#diagram-stage > svg');
      const svgMarkup = svgEl ? new XMLSerializer().serializeToString(svgEl) : (find('#diagram-stage')?.innerHTML || '');
      window.__inkloomLastCopiedDiagramSvg = svgMarkup;
      await navigator.clipboard?.writeText(svgMarkup).catch(() => {});
      ctx.toast('已复制高清矢量图表 (SVG) 到剪贴板');
      return true;
    }
    if (['diagram-zoom-in', 'diagram-zoom-out', 'diagram-fit'].includes(name)) {
      diagramZoom = name === 'diagram-fit'
        ? Math.max(0.25, Math.min(4, (find('#diagram-viewport').clientWidth - 40) / (diagramSize?.width || 600)))
        : Math.max(0.25, Math.min(4, diagramZoom * (name === 'diagram-zoom-in' ? 1.25 : 0.8)));
      resizeDiagramPreview();
      return true;
    }
    return false;
  }

  async function importImages(files) {
    if (imageImportBusy) return;
    imageImportBusy = true;
    try {
      const settings = ctx.getSettings();
      for (const file of files) {
        if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) continue;
        if (file.size > 25 * 1024 * 1024) throw new Error('单张图片不能超过 25 MB。');
        let image = file;
        if (settings.compress && file.type !== 'image/gif') {
          const bitmap = await createImageBitmap(file);
          if (Math.max(bitmap.width, bitmap.height) > 1920) {
            const scale = 1920 / Math.max(bitmap.width, bitmap.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(bitmap.width * scale);
            canvas.height = Math.round(bitmap.height * scale);
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            image = await new Promise(resolve => canvas.toBlob(resolve, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88));
            if (!image) throw new Error('图片压缩失败，未插入。');
          }
          bitmap.close();
        }
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(image);
        });
        const result = await ctx.call('importImage', { name: file.name || '图片', mime: image.type, data: dataUrl.split(',')[1] });
        if (result) {
          const selection = ctx.getSelection();
          const inserted = imageInsertion(ctx.getDocumentSource(), selection.from, selection.to, { src: result.path, alt: file.name || '图片' });
          if (inserted.change) ctx.changeDocument(inserted.change, 'command');
        }
      }
    } finally {
      imageImportBusy = false;
    }
  }

  function pasteImages(event) {
    const pastedText = event.clipboardData?.getData('text/plain') || '';
    const pastedHtml = event.clipboardData?.getData('text/html') || '';
    if (pastedText.includes('\t') || /<table[\s>]/i.test(pastedHtml) || (pastedText.includes(',') && pastedText.includes('\n'))) {
      const converted = convertDelimitedTextToMarkdownTable(pastedText, pastedHtml);
      if (converted?.markdown) {
        event.preventDefault();
        ctx.insert('\n\n' + converted.markdown + '\n\n');
        ctx.toast(`已将剪贴板 ${converted.rowCount} 行 × ${converted.columns} 列数据智能转换为 Markdown 表格`);
        return true;
      }
    }
    const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
    if (files.length) {
      event.preventDefault();
      importImages(files).catch(ctx.showError);
      return true;
    }
    return false;
  }

  async function importRawDocumentsFromDrop(files = []) {
    let importedCount = 0;
    let lastPath = '';
    for (const file of files) {
      if (file.size > 16 * 1024 * 1024) throw new Error(`文件 ${file.name} 超过 16 MB 上限`);
      const fmt = detectRawFileFormat(file.name);
      const buf = new Uint8Array(await file.arrayBuffer());
      const payload = fmt.binary
        ? { fileName: file.name, base64Data: uint8ArrayToBase64(buf), source: '', sizeBytes: buf.byteLength }
        : { fileName: file.name, base64Data: '', source: new TextDecoder('utf-8').decode(buf), sizeBytes: buf.byteLength };
      const res = await ctx.call('importRawFile', payload);
      if (res?.vault) ctx.setVaultState(res.vault);
      lastPath = res?.importedPath || `raw/${file.name}`;
      importedCount++;
    }
    if (importedCount > 0) {
      await ctx.rebuildVaultGraph();
      ctx.renderVaultSidebar();
      ctx.toast(`已将 ${importedCount} 份资料存入 ${lastPath}（可在「智识 → Karpathy 知识编译器」一键摄取生成 Wiki）`);
    }
  }

  function dropFiles(event) {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return false;
    event.preventDefault();
    const images = files.filter(file => file.type.startsWith('image/'));
    if (images.length) importImages(images).catch(ctx.showError);
    const rawDocs = files.filter(file => {
      if (file.type.startsWith('image/')) return false;
      const lower = String(file.name || '').toLowerCase();
      return SUPPORTED_RAW_EXTENSIONS.some(ext => lower.endsWith(ext));
    });
    if (rawDocs.length) importRawDocumentsFromDrop(rawDocs).catch(ctx.showError);
    return true;
  }

  function resetExportConfirmation() {
    exportImageConfirmation = null;
    find('#export-status').textContent = '';
    find('#export-submit').textContent = '导出';
    const scopeField = find('#export-wiki-scope-field');
    const fmt = find('#export-format')?.value || 'pdf';
    if (scopeField) scopeField.hidden = fmt !== 'wiki-html' && fmt !== 'epub';
  }

  function openExportDialog() {
    resetExportConfirmation();
    find('#export-dialog').showModal();
  }

  function closeExportDialog() {
    exportController?.abort();
    find('#export-dialog').close();
  }

  function bindEvents() {
    find('#search-input')?.addEventListener('input', scheduleSearch);
    find('#search-input')?.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); nextMatch(event.shiftKey ? -1 : 1); }
      if (event.key === 'Escape') toggleSearch(false);
    });
    find('#case-toggle')?.addEventListener('click', event => {
      const target = event.currentTarget;
      target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
      scheduleSearch();
    });
    find('#image-input')?.addEventListener('change', async event => {
      try { await importImages([...event.target.files]); }
      catch (error) { ctx.showError(error); }
      finally { event.target.value = ''; }
    });
    find('#export-dialog')?.addEventListener('close', () => {
      exportController?.abort();
      const rtMenu = find('#export-roundtrip-menu');
      if (rtMenu) rtMenu.open = false;
      resetExportConfirmation();
    });
    find('#export-format')?.addEventListener('change', resetExportConfirmation);
    find('#export-roundtrip-run-btn')?.addEventListener('click', async () => {
      const resultBox = find('#export-roundtrip-result');
      const runBtn = find('#export-roundtrip-run-btn');
      if (!resultBox || !runBtn) return;
      runBtn.disabled = true;
      try {
        ctx.flushRichEditor();
        ctx.syncActiveNoteIntoVault();
        const { compileEpub3PackageBytes } = await import('../../../core/publication-presenter.mjs');
        const vaultGraph = ctx.getVaultGraph();
        const activeNoteIdentity = ctx.getActiveNoteId();
        const documentInfo = ctx.getDocumentInfo();
        const audit = await auditComplexSyntaxPublicationRoundTrip(ctx.getDocumentSource(), {
          vaultNotes: vaultGraph?.notes || ctx.getVaultState().notes || [],
          activeNoteId: activeNoteIdentity,
          title: documentInfo.name || '当前笔记',
          epubCompiler: compileEpub3PackageBytes,
        });
        resultBox.textContent =
          `${audit.summaryText} · EPUB 3.0 (${audit.formats.epub3.chapterCount} 章 / ${audit.formats.epub3.archiveBytes} B, XHTML 严谨闭合=${audit.formats.epub3.passed ? 'PASS' : 'FAIL'})`;
      } catch (err) {
        resultBox.textContent = `⚠️ 预检异常：${err?.message || String(err)}`;
      } finally {
        runBtn.disabled = false;
      }
    });
    find('#export-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      if (exportController) return;
      exportController = new AbortController();
      const controller = exportController;
      const format = find('#export-format').value;
      const documentInfo = ctx.getDocumentInfo();
      const name = documentInfo.name;
      const path = documentInfo.path;
      find('#export-submit').disabled = true;
      find('#export-format').disabled = true;
      find('#export-status').textContent = '正在净化双链并准备完整文档...';
      try {
        if (format === 'wiki-html' || format === 'epub') {
          ctx.flushRichEditor();
          ctx.syncActiveNoteIntoVault();
          const { compileSingleFileWikiHtml, compileEpub3PackageBytes } = await import('../../../core/publication-presenter.mjs');
          const scope = find('#export-wiki-scope')?.value || 'linked';
          const vaultGraph = ctx.getVaultGraph();
          const activeNoteIdentity = ctx.getActiveNoteId();
          const allNotes = ctx.getVaultState().notes || [];
          let selectedNotes = allNotes;
          if (scope === 'folder') {
            const activeFolder = vaultGraph?.nodeMap.get(activeNoteIdentity)?.folder || '根目录';
            selectedNotes = allNotes.filter(n => (vaultGraph?.nodeMap.get(n.id)?.folder || '根目录') === activeFolder);
          } else if (scope === 'linked') {
            const linkedIds = new Set([activeNoteIdentity]);
            for (const item of vaultGraph?.backlinksByNote.get(activeNoteIdentity) || []) linkedIds.add(item.sourceId);
            for (const item of vaultGraph?.outgoingByNote.get(activeNoteIdentity) || []) {
              const tid = vaultGraph.resolveTargetId(item.target, activeNoteIdentity);
              if (tid) linkedIds.add(tid);
            }
            selectedNotes = allNotes.filter(n => linkedIds.has(n.id));
          }
          if (!selectedNotes.length) selectedNotes = [{ id: activeNoteIdentity || 'active', name, source: ctx.getDocumentSource() }];
          if (format === 'epub') {
            const epubPkg = compileEpub3PackageBytes(selectedNotes, {
              bookTitle: stripNumericPrefix(name) || '墨图电子书',
              vaultNotes: vaultGraph?.notes || allNotes,
            });
            const result = await ctx.call('export', {
              format: 'epub',
              name: `${name.replace(/\.(md|markdown|txt)$/i, '')}`,
              data: epubPkg.base64Data,
            });
            if (result) {
              find('#export-dialog').close();
              ctx.toast(`已打包导出包含 ${epubPkg.chapterCount} 章（${epubPkg.totalWords} 字）的 EPUB 3.0 电子书 (.epub)`);
            } else {
              find('#export-status').textContent = '已取消导出';
            }
            return;
          }
          const wikiHtml = compileSingleFileWikiHtml(selectedNotes, {
            activeNoteId: activeNoteIdentity,
            siteTitle: `${stripNumericPrefix(name) || '墨图知识库'} · 离线知识微站`,
            exportedAt: localDate(),
            vaultNotes: vaultGraph?.notes || allNotes,
          });
          const result = await ctx.call('export', {
            format: 'html',
            name: `${name.replace(/\.(md|markdown|txt)$/i, '')}-wiki`,
            html: wikiHtml,
          });
          if (result) {
            find('#export-dialog').close();
            ctx.toast(`已导出包含 ${selectedNotes.length} 篇笔记的单文件离线知识微站 (.html)`);
          } else {
            find('#export-status').textContent = '已取消导出';
          }
          return;
        }
        const vaultGraph = ctx.getVaultGraph();
        const activeNoteIdentity = ctx.getActiveNoteId();
        const compiled = compileComplexMarkdownForPublication(ctx.getDocumentSource(), {
          mode: 'commonmark',
          vaultNotes: vaultGraph?.notes || [],
          activeNoteId: activeNoteIdentity,
          strictEmbeds: true,
        });
        const text = ctx.getAppearance()?.exportSource(compiled.source) || compiled.source;
        const confirmed = exportImageConfirmation?.source === text && exportImageConfirmation.path === path && exportImageConfirmation.format === format;
        await ctx.flushRecoveryWriter();
        const { prepareExport, createWord, captureReadingTypography } = await import('../../../vendor/inklet/app/src/export-document.js');
        const typography = format === 'docx' ? await captureReadingTypography(ctx.getRichDom()) : undefined;
        const snapshot = await prepareExport(text, {
          title: name.replace(/\.(md|markdown|txt)$/i, ''),
          colors: ctx.getSettings().codeColors || {},
          typography,
          allowMissingImages: confirmed ? new Set(exportImageConfirmation.issues.map(issue => issue.path)) : false,
          signal: controller.signal,
          readAsset: assetPath => ctx.call('readAsset', { path: assetPath }),
          onProgress: (current, total) => { find('#export-status').textContent = `正在生成图片与图表 ${current}/${total}`; },
        });
        controller.signal.throwIfAborted();
        find('#export-status').textContent = '正在生成 ' + format.toUpperCase() + '...';
        const payload = format === 'docx' ? { format, name, data: await createWord(snapshot) } : { format, name, html: snapshot.html };
        controller.signal.throwIfAborted();
        const result = await ctx.call('export', payload);
        if (result) {
          find('#export-dialog').close();
          ctx.toast('已净化双链并导出 ' + format.toUpperCase());
        } else {
          find('#export-status').textContent = '已取消导出';
        }
      } catch (error) {
        if (error.name !== 'AbortError') {
          find('#export-status').textContent = error.message;
          ctx.showError(error);
        }
      } finally {
        if (exportController === controller) exportController = null;
        find('#export-submit').disabled = false;
        find('#export-format').disabled = false;
      }
    });
  }

  return {
    matchesForSource,
    matchesForRich,
    postDocumentToSearchWorker,
    postChangeToSearchWorker,
    resetSearchStateOnSwitch,
    toggleSearch,
    renderSearchResults,
    invalidateSearch,
    scheduleSearch,
    nextMatch,
    selectMatch,
    replaceCurrent,
    replaceAll,
    resizeDiagramPreview,
    openDiagramPreview,
    openImagePreview,
    handleDiagramAction,
    isImageImportBusy: () => imageImportBusy,
    importImages,
    pasteImages,
    dropFiles,
    openExportDialog,
    closeExportDialog,
    resetExportConfirmation,
    bindEvents,
  };
}
