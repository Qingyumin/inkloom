import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import '../../app/node_modules/@excalidraw/excalidraw/dist/prod/index.css';
import { createElement, Save, FolderOpen, Code2, Download, ZoomIn, FilePlus2, GitBranch } from 'lucide';
import { validateWhiteboard, whiteboardFromMarkdown, updateWhiteboardMarkdown } from '../../core/whiteboard-document.mjs';
import { createWhiteboardNoteCardElements, extractWhiteboardNoteCards, exportWhiteboardSceneToJsonCanvas } from '../../core/spatial-canvas-graph.mjs';
import {
  analyzeCanvasDagTopology,
  compileCanvasDagManuscript,
  buildCanvasDagGbnfRequest,
} from '../../core/live-block-canvas-dag.mjs';

function element(tag, className = '', text) { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; }
function button(icon, label, action) { const node = element('button', 'icon-button'); node.type = 'button'; node.title = label; node.setAttribute('aria-label', label); node.append(createElement(icon, { width: 16, height: 16 })); node.onclick = action; return node; }
async function download(blob, name, handle) {
  if (handle) { const writable = await handle.createWritable(); try { await writable.write(blob); await writable.close(); } catch (error) { await writable.abort().catch(() => {}); throw error; } return; }
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountWhiteboard(api, container, scope, library) {
  let document = api.activeDocument(); const id = document.id; let source = document.source; let revision = document.revision; let scene = whiteboardFromMarkdown(source).scene; let last = JSON.stringify(scene); let editor; let writing = false; let blocked = false; let ready = false; let interacted = false;
  const root = element('section', 'whiteboard-stage'); root.id = 'whiteboard-stage'; root.setAttribute('aria-label', '白板编辑器'); const toolbar = element('header', 'whiteboard-toolbar'); const name = element('strong', '', document.name.replace(/\.(md|markdown)$/i, '')); const status = element('span', 'home-status', document.dirty ? '未保存' : '已保存'); status.id = 'whiteboard-save-state';
  const error = element('p', 'database-error'); error.id = 'whiteboard-error'; error.hidden = true; error.setAttribute('role', 'alert');
  const fail = reason => { if (!scope.signal.aborted && reason.name !== 'AbortError') { error.hidden = false; error.textContent = reason.message; } };
  let saving = false;
  async function save() {
    if (blocked || saving || scope.signal.aborted) return; saving = true; host.inert = true; status.textContent = '正在保存'; for (const control of toolbar.querySelectorAll('button, select')) control.disabled = true;
    try { const result = await api.saveActiveDocument(id); status.textContent = result.saved ? '已保存' : '未保存'; } catch (reason) { fail(reason); }
    finally { saving = false; host.inert = false; for (const control of toolbar.querySelectorAll('button, select')) control.disabled = false; }
  }
  const saveButton = button(Save, '保存白板', () => void save()); saveButton.id = 'whiteboard-save';
  const noteSelect = element('select'); noteSelect.id = 'whiteboard-note-select'; noteSelect.setAttribute('aria-label', '选择要插入白板的知识库笔记');
  noteSelect.append(new Option('选择笔记卡片...', ''));
  for (const item of (api.query({ limit: 100 }) || []).filter(n => n.id !== id && !n.folder?.startsWith('whiteboards'))) {
    noteSelect.append(new Option(item.title, item.id));
  }
  if (noteSelect.options.length > 1) noteSelect.selectedIndex = 1;
  const insertNoteCardBtn = element('button', 'small-command whiteboard-insert-card-btn', '+ 笔记卡片');
  insertNoteCardBtn.type = 'button'; insertNoteCardBtn.id = 'whiteboard-insert-note-card'; insertNoteCardBtn.title = '将选定 Markdown 笔记作为卡片插入白板画布';
  const noteCardsBar = element('div', 'whiteboard-note-cards-bar'); noteCardsBar.id = 'whiteboard-note-cards-bar'; noteCardsBar.hidden = true;
  let lastInsertedRect = null;

  function renderNoteCardsBar(elementsList) {
    const cards = extractWhiteboardNoteCards(elementsList || scene.elements || []);
    noteCardsBar.replaceChildren();
    if (!cards.length) {
      noteCardsBar.hidden = true;
      return;
    }
    noteCardsBar.hidden = false;
    noteCardsBar.append(element('small', 'whiteboard-cards-label', `画布已混排 ${cards.length} 张笔记卡片（点击直达原文）：`));
    for (const card of cards) {
      const chip = element('button', 'ux-pill-option whiteboard-note-card-chip', `📄 ${card.display} ↗`);
      chip.type = 'button';
      chip.dataset.wbCardTarget = card.target;
      chip.dataset.pillTone = 'teal';
      chip.onclick = async () => {
        try {
          if (status.textContent === '未保存') await save();
          await api.openLink(card.link);
        } catch (reason) { fail(reason); }
      };
      noteCardsBar.append(chip);
    }
  }

  insertNoteCardBtn.onclick = async () => {
    if (blocked || saving || !noteSelect.value) return;
    error.hidden = true;
    try {
      const targetId = noteSelect.value;
      const noteMeta = (api.query({ limit: 100 }) || []).find(n => n.id === targetId) || { id: targetId, title: noteSelect.selectedOptions[0]?.textContent || '笔记' };
      let rawSource = '';
      try { const loaded = await api.read(targetId, { signal: scope.signal }); rawSource = loaded?.source || ''; } catch { }
      const currentElements = editor ? editor.getSceneElementsIncludingDeleted() : scene.elements;
      const card = createWhiteboardNoteCardElements(
        { ...noteMeta, source: rawSource },
        currentElements,
        { connectFromRect: lastInsertedRect },
      );
      lastInsertedRect = card.rectElement;
      const nextElements = [...currentElements, ...card.elements];
      const nextScene = validateWhiteboard({
        type: 'excalidraw',
        version: 2,
        elements: nextElements,
        files: editor ? editor.getFiles() : scene.files,
        appState: editor ? editor.getAppState() : scene.appState,
      });
      const updated = updateWhiteboardMarkdown(source, nextScene);
      writing = true;
      interacted = true;
      const result = api.updateActiveDocument(id, revision, updated);
      source = updated; revision = result.revision; scene = nextScene; last = JSON.stringify(nextScene);
      status.textContent = '未保存';
      root.dataset.elements = String(nextElements.filter(el => !el.isDeleted).length);
      editor?.updateScene({ elements: nextScene.elements });
      renderNoteCardsBar(nextScene.elements);
    } catch (reason) { fail(reason); }
    finally { writing = false; }
  };

  const exportMenu = element('select'); exportMenu.id = 'whiteboard-export-format'; exportMenu.setAttribute('aria-label', '白板导出格式'); exportMenu.append(new Option('Excalidraw', 'excalidraw'), new Option('Obsidian Canvas (.canvas)', 'canvas'), new Option('PNG', 'png'), new Option('SVG', 'svg'));
  const exportButton = button(Download, '导出白板', async () => {
    if (!editor) return; exportButton.disabled = true;
    try {
      const filename = document.name.replace(/\.(md|markdown)$/i, '') + '.' + exportMenu.value;
      const handle = window.showSaveFilePicker ? await window.showSaveFilePicker({ suggestedName: filename }) : null;
      const current = validateWhiteboard({ type: 'excalidraw', version: 2, elements: editor.getSceneElementsIncludingDeleted(), files: editor.getFiles(), appState: editor.getAppState() }); let blob;
      if (exportMenu.value === 'excalidraw') blob = new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' });
      else if (exportMenu.value === 'canvas') blob = new Blob([JSON.stringify(exportWhiteboardSceneToJsonCanvas(current), null, 2)], { type: 'application/json' });
      else if (exportMenu.value === 'png') blob = await exportToBlob({ elements: current.elements, files: current.files, appState: { ...current.appState, exportBackground: true }, mimeType: 'image/png', maxWidthOrHeight: 2400 });
      else { const svg = await exportToSvg({ elements: current.elements, files: current.files, appState: { ...current.appState, exportBackground: true }, exportPadding: 20 }); blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' }); }
      if (!scope.signal.aborted) await download(blob, filename, handle);
    } catch (reason) { fail(reason); } finally { exportButton.disabled = false; }
  });
  const dagMenu = element('details', 'ux-popover-menu whiteboard-dag-menu');
  dagMenu.id = 'whiteboard-dag-menu';
  const dagTrigger = element('summary', 'small-command ux-popover-trigger whiteboard-dag-trigger');
  dagTrigger.id = 'whiteboard-dag-trigger';
  dagTrigger.append(createElement(GitBranch, { width: 14, height: 14 }), ' DAG 编译成稿 ▾');
  const dagSheet = element('div', 'ux-popover-panel whiteboard-dag-sheet');
  dagSheet.id = 'whiteboard-dag-sheet';

  const dagHeading = element('div', 'whiteboard-dag-heading', '白板空间拓扑 (DAG) 编译器');
  const dagSummary = element('p', 'whiteboard-dag-summary', '正在扫描白板节点与有向连接...');
  dagSummary.id = 'whiteboard-dag-summary';

  const dagControlsRow = element('div', 'whiteboard-dag-controls');
  const dagModeSelect = element('select', 'whiteboard-dag-mode-select');
  dagModeSelect.id = 'whiteboard-dag-mode';
  dagModeSelect.setAttribute('aria-label', '选择 DAG 编译产物形态');
  dagModeSelect.append(
    new Option('分章推演长稿 (wiki/canvas)', 'manuscript'),
    new Option('拓扑幻灯片大纲 (--- 分页)', 'slides'),
  );
  dagControlsRow.append(dagModeSelect);

  const dagActionsRow = element('div', 'whiteboard-dag-actions');
  const dagCompileBtn = element('button', 'small-command primary-command', '一键编译写入');
  dagCompileBtn.type = 'button';
  dagCompileBtn.id = 'whiteboard-dag-compile-btn';

  const dagOpenResultBtn = element('button', 'small-command', '打开成稿 ↗');
  dagOpenResultBtn.type = 'button';
  dagOpenResultBtn.id = 'whiteboard-dag-open-btn';
  dagOpenResultBtn.hidden = true;

  const dagUndoBtn = element('button', 'small-command', '↩ 撤销编译');
  dagUndoBtn.type = 'button';
  dagUndoBtn.id = 'whiteboard-dag-undo-btn';
  dagUndoBtn.hidden = true;

  const dagResultNote = element('p', 'whiteboard-dag-result');
  dagResultNote.id = 'whiteboard-dag-result';
  dagResultNote.hidden = true;

  let lastCompiledNoteId = '';
  const syncDagUndoVisibility = () => {
    const savedUndo = api.getSetting('canvas-dag-last-undo');
    dagUndoBtn.hidden = !savedUndo || !savedUndo.relativePath;
    if (savedUndo?.noteId) {
      lastCompiledNoteId = savedUndo.noteId;
      dagOpenResultBtn.hidden = false;
    }
  };
  syncDagUndoVisibility();

  const readCurrentSceneForDag = () => ({
    type: 'excalidraw',
    version: 2,
    title: name.textContent || '空间白板推演',
    elements: editor ? editor.getSceneElementsIncludingDeleted() : scene.elements,
  });

  const refreshDagPreview = async () => {
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const snap = await api.queryAi({ subkind: 'vault-notes-snapshot' }, { signal: scope.signal, key: 'wb-dag-preview' });
        if (scope.signal.aborted) return null;
        const dag = analyzeCanvasDagTopology(readCurrentSceneForDag(), snap?.notes || [], {
          boardTitle: name.textContent || '空间白板推演',
        });
        if (dag.nodeCount === 0) {
          dagSummary.textContent = '当前画布暂无可编译的笔记卡片或文本节点（插入笔记卡片并连线后即可按拓扑序成稿）。';
          dagCompileBtn.disabled = true;
        } else {
          const extra = [];
          if (dag.cycleBrokenCount > 0) extra.push(`自动破环 ${dag.cycleBrokenCount} 处`);
          if (dag.excludedPrivateCount > 0) extra.push(`PRIV-001 隔离 ${dag.excludedPrivateCount} 篇机密笔记`);
          dagSummary.textContent = `已识别 ${dag.nodeCount} 个节点 · ${dag.edgeCount} 条有向推导边 · 拓扑深度 ${dag.maxDepth + 1} 层${extra.length ? `（${extra.join('，')}）` : ''}`;
          dagCompileBtn.disabled = false;
        }
        return { dag, notes: snap?.notes || [] };
      } catch (reason) {
        if (scope.signal.aborted) return null;
        const msg = String(reason?.message || reason || '');
        if ((reason?.name === 'AbortError' || msg.includes('Index not ready') || msg.includes('Index updating')) && attempt < 14) {
          await new Promise(resolve => setTimeout(resolve, 120));
          continue;
        }
        if (reason?.name !== 'AbortError') {
          dagSummary.textContent = '拓扑扫描暂不可用：' + msg;
        }
        return null;
      }
    }
    return null;
  };

  dagMenu.addEventListener('toggle', () => {
    if (dagMenu.open) {
      syncDagUndoVisibility();
      void refreshDagPreview();
    }
  });

  dagCompileBtn.onclick = async () => {
    if (blocked || saving) return;
    dagCompileBtn.disabled = true;
    dagUndoBtn.disabled = true;
    error.hidden = true;
    try {
      if (status.textContent === '未保存') await save();
      const preview = await refreshDagPreview();
      if (!preview || preview.dag.nodeCount === 0) {
        throw new Error('画布中没有可编译的有效卡片或文本节点。');
      }

      // Optional local GGUF GBNF synthesis if local llama-server is running
      let llmSynthesis = null;
      try {
        const localStatus = await api.aiConfig('local-status');
        if (localStatus?.running && localStatus?.endpoint) {
          const gbnfBuilt = buildCanvasDagGbnfRequest(preview.dag, {
            provider: 'local-gguf',
            endpoint: localStatus.endpoint,
            model: localStatus.activeModelId || '',
          });
          const aiRes = await api.aiComplete(gbnfBuilt.payload, { signal: scope.signal, key: 'wb-dag-gbnf' });
          const rawJson = String(aiRes?.answer || '').trim();
          if (rawJson.startsWith('{')) {
            llmSynthesis = JSON.parse(rawJson);
          }
        }
      } catch {
        llmSynthesis = null;
      }

      const mode = dagModeSelect.value === 'slides' ? 'slides' : 'manuscript';
      const compiled = compileCanvasDagManuscript(readCurrentSceneForDag(), preview.notes, {
        mode,
        boardTitle: name.textContent || '空间白板推演',
        precomputedDag: preview.dag,
        llmSynthesis,
      });

      const existing = preview.notes.find(
        n => String(n.relativePath || '').replaceAll('\\', '/').toLowerCase() === compiled.relativePath.toLowerCase(),
      );

      let writtenId = '';
      if (existing) {
        const currentLoaded = await api.read(existing.id, { signal: scope.signal });
        await api.write(existing.id, currentLoaded.version, compiled.markdown);
        writtenId = existing.id;
        await api.setSetting('canvas-dag-last-undo', {
          existedBefore: true,
          noteId: existing.id,
          relativePath: existing.relativePath || compiled.relativePath,
          previousSource: currentLoaded.source,
          createdAt: new Date().toISOString(),
        });
      } else {
        const created = await api.createNote(compiled.fileName, {
          folder: compiled.folder,
          source: compiled.markdown,
          background: true,
          overwrite: true,
        });
        writtenId = created.id;
        await api.setSetting('canvas-dag-last-undo', {
          existedBefore: false,
          noteId: created.id,
          relativePath: created.relativePath || compiled.relativePath,
          previousSource: '',
          createdAt: new Date().toISOString(),
        });
      }

      lastCompiledNoteId = writtenId;
      dagResultNote.hidden = false;
      dagResultNote.textContent = `✓ 已生成《${compiled.relativePath}》（${compiled.dag.nodeCount} 节）`;
      dagOpenResultBtn.hidden = !writtenId;
      syncDagUndoVisibility();
    } catch (reason) {
      fail(reason);
    } finally {
      dagCompileBtn.disabled = false;
      dagUndoBtn.disabled = false;
    }
  };

  dagOpenResultBtn.onclick = async () => {
    if (!lastCompiledNoteId) return;
    dagMenu.open = false;
    try {
      if (status.textContent === '未保存') await save();
      await api.open(lastCompiledNoteId);
    } catch (reason) {
      fail(reason);
    }
  };

  dagUndoBtn.onclick = async () => {
    const savedUndo = api.getSetting('canvas-dag-last-undo');
    if (!savedUndo || !savedUndo.relativePath) return;
    dagUndoBtn.disabled = true;
    try {
      if (savedUndo.existedBefore && savedUndo.noteId) {
        const currentLoaded = await api.read(savedUndo.noteId, { signal: scope.signal });
        await api.write(savedUndo.noteId, currentLoaded.version, savedUndo.previousSource || '');
      } else {
        await api.aiConfig('kiwi-delete-generated', { relativePaths: [savedUndo.relativePath] });
      }
      await api.setSetting('canvas-dag-last-undo', null);
      lastCompiledNoteId = '';
      dagOpenResultBtn.hidden = true;
      dagUndoBtn.hidden = true;
      dagResultNote.hidden = false;
      dagResultNote.textContent = `↩ 已无损回退《${savedUndo.relativePath}》`;
    } catch (reason) {
      fail(reason);
    } finally {
      dagUndoBtn.disabled = false;
    }
  };

  dagActionsRow.append(dagCompileBtn, dagOpenResultBtn, dagUndoBtn);
  dagSheet.append(dagHeading, dagSummary, dagControlsRow, dagActionsRow, dagResultNote);
  dagMenu.append(dagTrigger, dagSheet);

  toolbar.append(button(FolderOpen, '所有白板', library), name, status, noteSelect, insertNoteCardBtn, dagMenu, button(ZoomIn, '白板适应窗口', () => editor?.scrollToContent(undefined, { fitToContent: true, animate: false })), button(Code2, '查看白板源文', () => api.navigate('write')), saveButton, exportMenu, exportButton);
  const host = element('div', 'whiteboard-canvas-host'); host.id = 'whiteboard-canvas-host'; root.append(toolbar, noteCardsBar, error, host); container.append(root); const react = createRoot(host);
  renderNoteCardsBar(scene.elements);
  for (const event of ['pointerdown', 'keydown', 'paste', 'drop']) host.addEventListener(event, () => { interacted = true; }, { capture: true, signal: scope.signal });
  let fitFrame; let width = host.clientWidth; let height = host.clientHeight;
  const resize = new ResizeObserver(() => { const nextWidth = host.clientWidth; const nextHeight = host.clientHeight; if (Math.abs(nextWidth - width) > 80 || Math.abs(nextHeight - height) > 80) { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => { if (!scope.signal.aborted) editor?.scrollToContent(undefined, { fitToContent: true, animate: false }); }); } width = nextWidth; height = nextHeight; }); resize.observe(host); scope.own(() => { resize.disconnect(); cancelAnimationFrame(fitFrame); });
  function changed(elements, appState, files) {
    if (!ready || writing || blocked || scope.signal.aborted) return;
    try {
      const next = validateWhiteboard({ type: 'excalidraw', version: 2, elements, files, appState }); const serialized = JSON.stringify(next); if (serialized === last) return;
      if (!interacted) { scene = next; last = serialized; return; }
      const updated = updateWhiteboardMarkdown(source, next); writing = true;
      const result = api.updateActiveDocument(id, revision, updated); source = updated; revision = result.revision; scene = next; last = serialized; status.textContent = '未保存'; root.dataset.elements = String(elements.filter(element => !element.isDeleted).length); error.hidden = true;
      renderNoteCardsBar(next.elements);
    } catch (reason) { blocked = true; editor?.updateScene({ elements: scene.elements, appState: { viewModeEnabled: true } }); fail(reason); }
    finally { writing = false; }
  }
  react.render(React.createElement(Excalidraw, {
    initialData: { ...scene, scrollToContent: true }, langCode: 'zh-CN', aiEnabled: false, handleKeyboardGlobally: false, detectScroll: true,
    UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } },
    validateEmbeddable: () => false,
    libraryItems: api.getSetting('library') || [], onLibraryChange: items => api.setSetting('library', items).catch(fail),
    excalidrawAPI: value => { editor = value; ready = true; root.dataset.ready = 'true'; root.dataset.elements = String(scene.elements.filter(element => !element.isDeleted).length); },
    onChange: changed,
    onLinkOpen: (element, event) => { event.preventDefault(); void api.openLink(element.link).catch(fail); },
  }));
  root.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { const handled = event.defaultPrevented; event.preventDefault(); event.stopPropagation(); if (!handled) void save(); } }, { capture: true, signal: scope.signal });
  const sync = () => {
    if (writing || scope.signal.aborted) return; const current = api.activeDocument(); if (!current || current.id !== id) { blocked = true; editor?.updateScene({ appState: { viewModeEnabled: true } }); return; }
    status.textContent = current.dirty ? '未保存' : '已保存';
    if (current.revision === revision) return;
    try { const updated = whiteboardFromMarkdown(current.source).scene; source = current.source; revision = current.revision; scene = updated; last = JSON.stringify(updated); writing = true; editor?.addFiles(Object.values(updated.files)); editor?.updateScene({ elements: updated.elements, appState: updated.appState }); editor?.history.clear(); blocked = false; }
    catch (reason) { blocked = true; fail(reason); } finally { writing = false; }
  };
  scope.own(api.on('workspace.draft', sync)); scope.own(api.on('workspace.active', sync));
  return () => { ready = false; react.unmount(); root.remove(); };
}