import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/literata/400.css';
import '@fontsource/literata/600.css';
import 'prosemirror-view/style/prosemirror.css';
import 'prosemirror-tables/style/tables.css';
import './inkloom.css';
import { DocumentSession, minimalChange, serializeHighlights, restoreHighlights } from '../../vendor/inklet/core/document.mjs';
import { RecoveryWriter } from '../../vendor/inklet/core/recovery.mjs';
import { DocumentWorkspace, createDocumentState } from '../../vendor/inklet/core/workspace.mjs';
import { shortcutCommands, shortcutFor } from '../../vendor/inklet/core/shortcuts.mjs';
import { SourceEditor } from '../../vendor/inklet/app/src/source-editor.js';
import { RichEditor } from '../../vendor/inklet/app/src/rich-editor.js';
import { ScrollSynchronizer } from '../../vendor/inklet/app/src/scroll-sync.js';
import { ReadingPositionTracker, resolveReadingPosition } from '../../vendor/inklet/app/src/reading-position.js';
import { outlineOf, wordStatistics } from '../../vendor/inklet/app/src/markdown.js';
import { codePalette } from '../../vendor/inklet/app/src/code-highlighting.js';
import { headingIntent } from '../../vendor/inklet/app/src/document-toc.js';
import { paneCodeColors } from '../../vendor/inklet/app/src/appearance.js';
import { isImagePlaceholder } from '../../vendor/inklet/app/src/image-references.js';
import {
  purifyWikiLinksForExport, unescapeWikiLinksInMarkdown, normalizeRichMarkdownChange, stripNumericPrefix,
  updateFrontMatterProperties, planVaultRename, planVaultMove, planVaultFolderMove,
  localDate, parseVaultNote, parseFrontMatter, parseWikiLinkBody,
} from '../../core/vault-graph.mjs';
import { mountPhaseTwo } from './phase-two.js';
import { wikiLinkPlugin } from './wikilink-plugin.js';
import { call, assetUrl, desktop, selectDocument, digest } from './bridge.js';
import { createStarterVaultNotes } from './sample-vault.js';
import { IncrementalVaultIndex, hydrateGraph } from '../../core/vault-index.mjs';
import { VaultIndexClient } from './vault-index-client.js';
import { mountWorkbench } from './workbench.js';
import { computeBatchTagPatch } from '../../core/database-query.mjs';
import { WorkspaceAppearance } from './appearance-workspace.js';
import { createEmbedResolver, ensureBlockReference, selectNoteContent } from '../../core/note-embeds.mjs';
import {
  resolveLiveSyncedBlockSlice,
  applyLiveSyncedBlockPatch,
  buildLiveSyncedBlockRollback,
} from '../../core/live-block-canvas-dag.mjs';
import { renderNoteEmbed, renderInlineDataviewWidget, renderInlineBasesQueryWidget } from './note-embed-view.js';
import { excerptNote, noteReference, parseDocumentSourceLink } from '../../core/research-notes.mjs';
import { createRawPdfNavigationBridge } from './shell/raw-pdf-navigation-bridge.js';
import { discoverSmartWikiLinks, applySmartWikiLinks } from '../../core/smart-wikilinks.mjs';
import { parseSecondaryWindowUrl } from '../../core/multi-window-docking.mjs';
import { mountUserGuide } from './user-guide.js';
import { mountSpeechReader } from './speech-panel.js';
import { releaseNotes } from './shell/release-notes.js';
import { interfaceThemes, themes, readingFonts, decorateShellIcons, buildInkloomShellHtml } from './shell/app-template.js';
import { createVaultTreeController } from './shell/vault-tree-controller.js';
import { createQuickSwitcherAndDockingController } from './shell/quick-switcher-docking.js';
import { createInlineCopilotController } from './editor/inline-copilot-controller.js';
import { createInlineGuardrailController } from './editor/inline-guardrail-controller.js';
import { createSearchDiagramExportController } from './editor/search-diagram-export.js';
import { createSourceLivePreviewController } from './editor/source-live-preview.js';
import { createRightContextController } from './context-dock/right-context-controller.js';
import { createReferencePaneController } from './context-dock/reference-pane-controller.js';
import { createLazyDialogsGateway } from './dialogs/lazy-dialog-loader.js';
import { createAiConfigDispatcher, bindKiwiPulseStatus, createStreamingAiComplete } from './shell/ai-host-bridge.js';
import { createSidebarMotionController } from './shell/sidebar-motion-controller.js';
import { createShellInteractionController } from './shell/shell-interaction-controller.js';
import { auditAriaMatrixSnapshot } from '../../core/ime-a11y-guard.mjs';

let startupError;
let appearance;
const startupState = await call('hello').catch(error => { startupError = error; return {}; });
const starterNotes = createStarterVaultNotes('2026-10-21');
let vaultState = startupState.vault || {
  vaultName: '墨图示例知识库 (Starter Vault)',
  vaultPath: 'vault://starter-vault',
  notes: starterNotes,
};

const startupSession = startupState.session || null;
const defaultDoc = vaultState.notes?.[0]
  ? { id: vaultState.notes[0].id, name: vaultState.notes[0].name, path: vaultState.notes[0].path, relativePath: vaultState.notes[0].relativePath, text: vaultState.notes[0].source }
  : { id: 'vault-00', name: starterNotes[0].name, path: 'vault://' + starterNotes[0].relativePath, relativePath: starterNotes[0].relativePath, text: starterNotes[0].source };
const startupDocument = startupSession
  ? { ...startupSession.info, id: startupSession.documentId, text: startupSession.session.source }
  : startupState.document || defaultDoc;

let documentSession = startupSession ? DocumentSession.restore(startupSession.session) : new DocumentSession(startupDocument.text || '');
const startupHighlights = restoreHighlights(documentSession.source, startupDocument.annotations?.marks, !!startupDocument.hash && startupDocument.annotations?.textHash === startupDocument.hash);
if (!startupSession) {
  documentSession.highlights = startupHighlights.highlights;
  documentSession.unresolved = startupHighlights.unresolved;
}

let settings = {
  leftTheme: 'ink', rightTheme: 'white', backgroundPaletteVersion: 2, interfaceTheme: 'neutral',
  ctrlWheelZoom: true, separateWindows: false, embedImages: false, restoreReadingPosition: false,
  fontSize: 15, readingFont: 'sans', lineHeight: 1.75, paragraphGap: 1, readingWidth: 760,
  paperTexture: false, opacity: 0.3, source: false, rich: true, sidebar: true, contextSidebar: false,
  outlineSide: 'left', shortcuts: {}, focus: false, typewriter: false, syncScroll: true,
  searchResults: false, compress: false, localGraphDepth: 1, localGraphTags: false,
  slashMenu: true, sourceLivePreview: true, calloutStyle: 'soft', autoUpdateLinks: true, databaseCompact: false, databaseView: 'table',
  disabledPlugins: ['sandbox-inspector'], activityLabels: false, textNavigation: false, pluginSafeMode: false,
  formattingToolbar: false, showBacklinksFooter: false,
};

let documentInfo = {
  name: startupDocument.name,
  path: startupDocument.path || null,
  relativePath: startupDocument.relativePath || startupDocument.name,
  hash: startupDocument.hash || null,
};
let savedRevision = startupSession ? startupSession.savedRevision : startupDocument.restored ? -1 : 0;
let activePane = 'rich';
let selection = { from: 0, to: 0 };
let outlineTimer;
let outlineEntries = [];
let outlineItems = [];
let outlineModel = null;
let activeOutlineItem = null;
let outlineFollowFrame = null;
let recoveryWriter;
let speechReader;
const workspaceEnabled = true;
const multipleWindows = desktop && startupState.multipleWindows === true;
let recoveryDocumentId = startupDocument.id || crypto.randomUUID().replaceAll('-', '');
let activeNoteIdentity = startupDocument.noteId || vaultState.notes.find(note => note.path?.toLowerCase() === startupDocument.path?.toLowerCase())?.id || recoveryDocumentId;
selectDocument(recoveryDocumentId);

const workspace = new DocumentWorkspace({
  load: entry => call('loadDocument', { documentId: entry.id }),
  write: (id, snapshot) => workspace.entries.get(id)?.placeholder ? Promise.resolve({ documentId: id, revision: snapshot.session.revision, persisted: true }) : call('storeSession', { documentId: id, snapshot }),
  read: id => call('readSession', { documentId: id }),
  beforeActivate: id => call('activateDocument', { documentId: id }),
});
for (const info of startupState.documents || []) workspace.add(info);
const initialEntry = workspace.add({ id: recoveryDocumentId, ...documentInfo });
initialEntry.state = { ...createDocumentState(startupDocument), ...startupSession, session: documentSession, savedRevision };
initialEntry.placeholder = startupDocument.placeholder === true;
workspace.activeId = recoveryDocumentId;

let workspaceBusy = false;
let vaultMutationBusy = false;
let shellInteraction = null;
let phaseTwo = null;
let workbench = null;
let userGuide = null;
const compactViewport = matchMedia('(max-width:860px)');
let compactSidebar = '';
let statusTimer;
let closingWorkspace = false;
let navigationTab = 'vault';
let graphVersion = 1;
let vaultGraph = hydrateGraph(new IncrementalVaultIndex().snapshot());
const vaultIndex = new VaultIndexClient();
let recoveryState = 'idle';
let codeColorScope = 'default';
let saving = false;
let embeddingSave = false;
let scrollSync;
let readingTracker;
let readingRestoreRequest = 0;
let toastTimer;

document.querySelector('#app').innerHTML = buildInkloomShellHtml(releaseNotes);
decorateShellIcons();
const find = selector => document.querySelector(selector);

let sessionInitialWordBaseline = null;
let sessionPositiveDeltaWords = 0;
let lastDocumentTotalWords = 0;
const noteInitialSourceById = new Map();
const noteSavedBaselineById = new Map();

let vaultTree;
let docking;
let inlineCopilot;
let inlineGuardrail;
let searchExport;
let sourceLivePreview;
let rightContext;
let referencePane;
let lazyDialogs;
shellInteraction = createShellInteractionController({
  find,
  getSettings: () => settings,
  applySettings: (persist = true) => applySettings(persist),
  getAppearance: () => appearance,
  getCodeColorScope: () => codeColorScope,
  setCodeColorScope: next => { codeColorScope = next; },
  getSourceEditor: () => sourceEditor,
  getRichEditor: () => richEditor,
  getActivePane: () => activePane,
  getWorkbench: () => workbench,
  getVaultTree: () => vaultTree,
  getDocking: () => docking,
  getInlineCopilot: () => inlineCopilot,
  getRightContext: () => rightContext,
  getUserGuide: () => userGuide,
  getSourceLivePreview: () => sourceLivePreview,
  setNavigationTab: tab => setNavigationTab(tab),
  toggleSidebar: (side, visible) => toggleSidebar(side, visible),
  toggleGlobalGraph: show => toggleGlobalGraph(show),
  openVaultNoteById: (id, heading, offset) => openVaultNoteById(id, heading, offset),
  closeActiveNoteTab: () => closeActiveNoteTab(),
  followWikiLink: link => followWikiLink(link),
  paint: color => paint(color),
  action: name => action(name),
  showError: err => showError(err),
});
const imeGuard = shellInteraction.imeGuard;
const isImeComposingNow = () => shellInteraction.isComposing();
const announcePolite = (msg, prefix = '') => shellInteraction.announcePolite(msg, prefix);

async function updateBackgroundNoteSource(noteId, nextSource, expectedSource) {
  const target = (vaultState?.notes || []).find(n => n.id === noteId);
  if (!target) return null;
  const res = await call('updateVaultNoteSource', {
    noteId: target.id,
    path: target.path,
    relativePath: target.relativePath,
    expectedSource: expectedSource ?? target.source,
    source: nextSource,
  });
  if (res?.vault) vaultState = res.vault;
  else target.source = nextSource;
  return res;
}

const appContext = {
  desktop,
  call,
  assetUrl,
  toast: (msg, err = false) => toast(msg, err),
  showError: err => showError(err),
  getStartupState: () => startupState,
  getVaultState: () => vaultState,
  setVaultState: next => { vaultState = next; },
  getVaultGraph: () => vaultGraph,
  getSettings: () => settings,
  persistSettings: () => call('settings', settings).catch(showError),
  applySettings: (persist = true) => applySettings(persist),
  getActiveNoteId: () => activeNoteIdentity,
  getDocumentSession: () => documentSession,
  getDocumentSource: () => documentSession.source,
  getDocumentInfo: () => documentInfo,
  getSelection: () => selection,
  setSelectionRange: (from, to) => { selection = { from, to }; },
  getAppearance: () => appearance,
  getWorkbench: () => workbench,
  getOpenedEntries: () => [...workspace.entries.values()],
  getWorkspaceEntry: id => workspace.entries.get(id),
  getLazyDialogs: () => lazyDialogs,
  get docking() { return docking; },
  isDirty: () => dirty(),
  isComposing: () => isImeComposingNow(),
  shouldSuppressImeKeydown: event => imeGuard.shouldSuppressKeydown(event),
  runAfterIme: (key, fn) => imeGuard.runOrDefer(key, fn),
  announcePolite: (msg, prefix = '') => announcePolite(msg, prefix),
  rememberDialogOpener: (container, opener = document.activeElement) => shellInteraction.rememberDialogOpener(container, opener),
  restoreFocusAfterOverlayClose: container => shellInteraction.restoreFocusAfterOverlayClose(container),
  getActiveEditorContentDom: () => (activePane === 'source' ? sourceEditor?.view?.contentDOM : richEditor?.view?.dom),
  getGuardrailIssues: () => inlineGuardrail?.getIssues() || [],
  getGuardrailVersion: () => inlineGuardrail?.getVersion() || 0,
  onClickGuardrail: (issueId, rect) => inlineGuardrail?.openForIssue(issueId, rect),
  refreshEditorsGuardrail: () => {
    sourceLivePreview?.refreshGuardrail?.();
    richEditor?.refresh();
  },
  save: (saveAs = false) => save(saveAs),
  flushRichEditor: () => richEditor?.flush(),
  flushRecoveryWriter: () => recoveryWriter?.flush().catch(() => {}),
  getRichParsed: () => richEditor?.parsed,
  getRichDom: () => richEditor?.view?.dom,
  hasEditorFocus: () => Boolean(sourceEditor?.view?.hasFocus || richEditor?.view?.hasFocus()),
  getActiveEditorAnchor: () => (activePane === 'source' ? sourceEditor?.anchor : richEditor?.anchor),
  focusAndRevealActivePane: cursor => {
    if (activePane === 'source') { sourceEditor.reveal(cursor); sourceEditor.focus(); }
    else { richEditor.reveal(cursor); richEditor.focus(); }
  },
  refreshEditorsSearch: () => { sourceEditor?.refreshSearch(); richEditor?.refreshSearch(); },
  syncEditorsAfterBatchReplace: previous => {
    sourceEditor.replace(minimalChange(previous, documentSession.source));
    richEditor.load(documentSession.source);
  },
  notifyChanged: () => changed(),
  syncActiveNoteIntoVault: () => syncActiveNoteIntoVault(),
  changeDocument: (change, origin) => changeDocument(change, origin),
  insert: (text, replace = true) => insert(text, replace),
  reveal: (from, to = from) => reveal(from, to),
  setNavigationTab: tab => setNavigationTab(tab),
  syncNavTabsCapsule: () => sidebarMotion?.syncNavTabsCapsule(),
  toggleGlobalGraph: show => toggleGlobalGraph(show),
  openVaultNoteById: (id, heading = '', offset = null) => openVaultNoteById(id, heading, offset),
  createAndOpenVaultNote: (title, folder = '', customSource = '') => createAndOpenVaultNote(title, folder, customSource),
  createPluginNote: (title, opts = {}) => createPluginNote(title, opts),
  createVaultFolderAndReveal: folderPath => createVaultFolderAndReveal(folderPath),
  moveNoteToFolder: (noteId, targetFolder) => moveNoteToFolder(noteId, targetFolder),
  moveFolderToTarget: opts => moveFolderToTarget(opts),
  batchUpdateVaultNotes: (ids, patch) => batchUpdateVaultNotes(ids, patch),
  batchMoveVaultNotesToFolder: (ids, folder) => batchMoveVaultNotesToFolder(ids, folder),
  executeVaultDeletePlan: plan => executeVaultDeletePlan(plan),
  revealVaultItemInExplorer: opts => revealVaultItemInExplorer(opts),
  updateNoteProperties: (id, patch) => updateNoteProperties(id, patch),
  updateBackgroundNoteSource,
  rebuildVaultGraph: (reset = false) => rebuildVaultGraph(reset),
  refreshExternalVault: (force = false) => refreshExternalVault(force),
  applyCrossWindowLiveUpdate: nextSource => {
    changeDocument(minimalChange(documentSession.source, nextSource), 'command');
    savedRevision = documentSession.revision;
    richEditor.flush();
    syncActiveNoteIntoVault();
    void rebuildVaultGraph();
  },
  followWikiLink: link => followWikiLink(link),
  action: name => action(name),
  queryVaultIndex: (kind, payload, opts) => vaultIndex.query(kind, payload, opts),
  renderVaultSidebar: () => vaultTree?.renderVaultSidebar(),
  collectAllKnownFolders: () => vaultTree?.collectAllKnownFolders() || [],
  getSelectedTreeFolderPath: () => vaultTree?.getSelectedTreeFolderPath() || '',
  renderTopDewdropTabs: () => docking?.renderTopDewdropTabs(),
  pushQuickSwitcherMru: entry => docking?.pushQuickSwitcherMru(entry),
  openTargetInSecondaryWindow: spec => docking.openTargetInSecondaryWindow(spec),
  getPinnedReferenceNoteId: () => referencePane?.getPinnedReferenceNoteId() || '',
  openRawDocumentInReferencePane: (rawPath, opts) => referencePane.openRawDocumentInReferencePane(rawPath, opts),
  toggleReferencePane: (targetId = '') => referencePane.toggleReferencePane(targetId),
  scheduleWikiPopover: info => inlineCopilot.scheduleWikiPopover(info),
  hideWikiPopoverDelayed: () => inlineCopilot.hideWikiPopoverDelayed(),
  openMindmapPresenter: opts => lazyDialogs.openMindmapPresenter(opts),
  ensureNoteHistoryBaselines: () => ensureNoteHistoryBaselines(),
  resolveWikiTarget: (target, heading) => resolveWikiTarget(target, heading),
  getSelectedDiffBaselineSource: (mode = 'saved') => getSelectedDiffBaselineSource(mode),
};

vaultTree = createVaultTreeController(appContext);
docking = createQuickSwitcherAndDockingController(appContext);
inlineCopilot = createInlineCopilotController(appContext);
inlineGuardrail = createInlineGuardrailController(appContext);
searchExport = createSearchDiagramExportController(appContext);
rightContext = createRightContextController(appContext);
referencePane = createReferencePaneController(appContext);
lazyDialogs = createLazyDialogsGateway(appContext);

const common = {
  source: documentSession.source,
  marks: () => documentSession.highlights,
  codeColors: () => settings.codeColors || {},
  undo: () => history('undo'),
  redo: () => history('redo'),
  save: () => save(),
  search: () => searchExport.toggleSearch(true),
  focus: pane => { activePane = pane; },
  selection: setSelection,
  typewriter: () => settings.typewriter,
  paste: event => searchExport.pasteImages(event),
  drop: event => searchExport.dropFiles(event),
  scroll: pane => synchronizeScroll(pane),
};

const sourceEditor = new SourceEditor(find('#source-editor'), {
  ...common,
  matches: searchExport.matchesForSource,
  change: changes => {
    for (const change of [...changes].reverse()) changeDocument(change, 'source');
  },
  codeColors: () => paneCodeColors(appearance?.activePack() ? (appearance.mode() === 'dark' ? 'graphite' : 'white') : settings.leftTheme, settings.codeColors),
  dark: () => appearance?.activePack() ? appearance.mode() === 'dark' : themes[settings.leftTheme]?.family === 'dark',
});

const richEditor = new RichEditor(find('#rich-editor'), {
  ...common,
  matches: searchExport.matchesForRich,
  sourceText: () => documentSession.source,
  codeColors: () => paneCodeColors(appearance?.activePack() ? (appearance.mode() === 'dark' ? 'graphite' : 'white') : settings.rightTheme, settings.codeColors),
  diagramTheme: () => (appearance?.activePack() ? appearance.mode() === 'dark' : themes[settings.rightTheme]?.family === 'dark') ? 'dark' : 'neutral',
  parsed: updateWordCount,
  navigate: reveal,
  diagram: (code, edit) => searchExport.openDiagramPreview(code, edit).catch(showError),
  change: change => changeDocument(change, 'rich'),
  edit: (...args) => vaultTree.openCodeDialog(...args),
  asset: assetUrl,
  image: (path, alt) => searchExport.openImagePreview(path, alt).catch(showError),
  imageError: (path, image) => { if (desktop && image.isConnected && !/^(?:https?:|data:|\/\/)/i.test(path)) find('#image-access').hidden = false; },
  imageLoaded: () => { if (!find('#rich-editor .image-missing')) find('#image-access').hidden = true; },
  link: url => {
    if (typeof url === 'string' && url.startsWith('#inkloom-reader?')) {
      const loc = parseDocumentSourceLink(url);
      if (loc) {
        window.__inkloomPendingReaderTarget = loc;
        window.__inkloomPendingSubTab = { viewId: 'research-desk:research-view', subKey: 'reader' };
        workbench?.openViewById('research-desk:research-view')
          .then(() => window.dispatchEvent(new CustomEvent('inkloom:research-open-reader', { detail: loc })))
          .catch(showError);
      }
      return;
    }
    if (/^https?:\/\//i.test(url)) call('external', { url }).catch(showError);
  },
});
const rawRichFlush = richEditor.flush.bind(richEditor);
richEditor.flush = (force = false) => {
  if (!force && richEditor.pending !== undefined && isImeComposingNow()) {
    clearTimeout(richEditor.timer);
    richEditor.timer = setTimeout(() => richEditor.flush(), 64);
    return;
  }
  return rawRichFlush();
};

const rawPdfBridge = createRawPdfNavigationBridge({
  call,
  getVaultState: () => vaultState,
  getVaultGraph: () => vaultGraph,
  syncActiveNoteIntoVault: () => syncActiveNoteIntoVault(),
  getWorkbench: () => workbench,
  openVaultNoteById: (id, heading, offset) => openVaultNoteById(id, heading, offset),
  refreshEditors: () => { graphVersion++; sourceLivePreview?.refresh(); richEditor?.refresh(); },
  toast: msg => toast(msg),
  showError: err => showError(err),
  getLazyDialogs: () => lazyDialogs,
});

const resolveWikiTarget = (target, heading) => {
  if (!vaultGraph) return { exists: true };
  if (!target && heading) return { exists: true, noteId: activeNoteIdentity };
  const pdfTarget = rawPdfBridge.resolvePdfWikiLink(target, heading);
  if (pdfTarget) return pdfTarget;
  const targetId = vaultGraph.resolveTargetId(target, activeNoteIdentity);
  return { exists: Boolean(targetId && vaultGraph.nodeMap.get(targetId)?.exists), noteId: targetId };
};
sourceLivePreview = createSourceLivePreviewController(sourceEditor, appContext);
resolveWikiTarget.version = () => graphVersion;
let embedResolverVersion = -1; let embedResolver;
const liveSyncedBlockUndoMap = new Map();

function liveSyncUndoKey(noteId, fragment = '') {
  return `${noteId || ''}#${String(fragment || '').trim()}`;
}

function getLiveTargetNoteRecord(noteId) {
  if (!noteId) return null;
  const rawNote = vaultState?.notes?.find(n => n.id === noteId);
  const gNode = vaultGraph?.nodeMap?.get(noteId);
  if (!rawNote && !gNode) return null;
  const liveSource = noteId === activeNoteIdentity && typeof documentSession?.source === 'string'
    ? documentSession.source
    : (rawNote?.source ?? gNode?.source ?? '');
  return {
    ...(gNode || {}),
    ...(rawNote || {}),
    source: liveSource,
  };
}

async function commitTargetNoteSourceMutation(targetNote, expectedSource, nextSource, successToastMessage) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) {
    throw new Error('请先完成当前编辑或保存操作后再执行同步回写。');
  }
  richEditor.flush();
  const entry = findWorkspaceNote(targetNote);
  if (entry && entry.id !== recoveryDocumentId && (entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty)) {
    throw new Error('目标源笔记在后台标签页存在未保存修改，请先保存该标签页后再原位同步。');
  }

  if (targetNote.id === activeNoteIdentity || entry?.id === recoveryDocumentId) {
    changeDocument(minimalChange(documentSession.source, nextSource), 'command');
    richEditor.flush();
    await save();
    toast(successToastMessage);
    return;
  }

  vaultMutationBusy = true;
  try {
    const result = await call('updateVaultNoteSource', {
      noteId: targetNote.id,
      path: targetNote.path,
      relativePath: targetNote.relativePath,
      expectedSource,
      source: nextSource,
    });
    if (result?.vault) {
      vaultState = result.vault;
    } else {
      const found = vaultState?.notes?.find(item => item.id === targetNote.id);
      if (found) found.source = nextSource;
    }
    if (entry?.state) {
      entry.state.session.replace(minimalChange(entry.state.session.source, nextSource));
      entry.state.savedRevision = entry.state.session.revision;
      if (result?.hash) entry.state.info.hash = result.hash;
      entry.dirty = false;
      entry.rendered = null;
    } else if (entry) {
      entry.stored = false;
      entry.rendered = null;
    }
    await rebuildVaultGraph();
    // Refresh rich editor widget decorations immediately so updated synced block renders in-place
    if (richEditor?.view) {
      richEditor.view.dispatch(richEditor.view.state.tr.setMeta('inkloom-embed-sync-refresh', Date.now()));
    }
    toast(successToastMessage);
  } finally {
    vaultMutationBusy = false;
  }
}

const liveEmbedSyncBridge = {
  inspect(model) {
    if (!model?.noteId || model.status !== 'ready') return null;
    const targetNote = getLiveTargetNoteRecord(model.noteId);
    if (!targetNote) return null;
    const fragment = model.reference?.heading || '';
    const slice = resolveLiveSyncedBlockSlice(targetNote, fragment);
    const undoKey = liveSyncUndoKey(model.noteId, fragment);
    return {
      ...slice,
      canUndo: liveSyncedBlockUndoMap.has(undoKey),
    };
  },
  async save(model, draftText, inspectedSlice) {
    const targetNote = getLiveTargetNoteRecord(model?.noteId);
    if (!targetNote) return { ok: false, message: '源笔记已不存在。' };
    const fragment = model.reference?.heading || '';
    const patch = applyLiveSyncedBlockPatch({
      targetNote,
      fragment,
      nextContent: draftText,
      expectedFingerprint: inspectedSlice?.expectedFingerprint || '',
      hostNoteId: activeNoteIdentity || '',
      rawNotes: collectVaultNotesForInlineDataview(),
    });
    if (!patch.ok) return patch;
    if (!patch.changed) return { ok: true, changed: false };
    liveSyncedBlockUndoMap.set(liveSyncUndoKey(model.noteId, fragment), patch.undoRecord);
    try {
      await commitTargetNoteSourceMutation(
        targetNote,
        patch.previousSource,
        patch.nextSource,
        `已原子同步回写至《${model.name}》`,
      );
    } catch (error) {
      liveSyncedBlockUndoMap.delete(liveSyncUndoKey(model.noteId, fragment));
      throw error;
    }
    return { ok: true, changed: true };
  },
  async undo(model) {
    const fragment = model?.reference?.heading || '';
    const undoKey = liveSyncUndoKey(model?.noteId, fragment);
    const undoRecord = liveSyncedBlockUndoMap.get(undoKey);
    if (!undoRecord) return;
    const targetNote = getLiveTargetNoteRecord(model.noteId);
    if (!targetNote) throw new Error('源笔记已不存在，无法回退。');
    const rollback = buildLiveSyncedBlockRollback(targetNote, undoRecord);
    if (!rollback.ok) {
      showError(rollback.message);
      return;
    }
    liveSyncedBlockUndoMap.delete(undoKey);
    try {
      await commitTargetNoteSourceMutation(
        targetNote,
        targetNote.source,
        rollback.restoredSource,
        `已撤销对《${model.name}》的原位同步回写`,
      );
    } catch (error) {
      liveSyncedBlockUndoMap.set(undoKey, undoRecord);
      throw error;
    }
  },
};

function embeddedNoteView(reference, sharedBudget, options) {
  if (embedResolverVersion !== graphVersion) { embedResolver = createEmbedResolver(vaultGraph?.notes || []); embedResolverVersion = graphVersion; }
  return renderNoteEmbed(embedResolver(reference, activeNoteIdentity, sharedBudget), {
    open: (id, heading) => openVaultNoteById(id, heading).catch(showError),
    asset: assetUrl,
    external: url => call('external', { url }).catch(showError),
    theme: appearance?.mode() === 'dark' ? 'dark' : 'neutral',
    inline: Boolean(options?.inline),
    liveSync: liveEmbedSyncBridge,
  });
}

function collectVaultNotesForInlineDataview() {
  const rawNotes = vaultState?.notes || [];
  return rawNotes.map(n => {
    const gNode = vaultGraph?.nodeMap?.get(n.id);
    const liveSource = n.id === activeNoteIdentity && typeof documentSession?.source === 'string'
      ? documentSession.source
      : n.source;
    return gNode
      ? { ...gNode, ...n, source: liveSource, metadata: gNode.metadata || n.metadata }
      : { ...n, source: liveSource };
  });
}

function inlineDataviewBlockView(dqlText) {
  return renderInlineDataviewWidget(dqlText, collectVaultNotesForInlineDataview(), {
    onOpenNote: id => openVaultNoteById(id).catch(showError),
    onFollowWikiLink: link => followWikiLink({
      target: link.target || '',
      heading: link.heading || '',
      alias: link.alias || '',
      display: link.display || link.target || '',
      ghost: false,
    }).catch(showError),
  });
}

function inlineBasesQueryBlockView(queryText) {
  return renderInlineBasesQueryWidget(queryText, collectVaultNotesForInlineDataview(), {
    activeNoteId: activeNoteIdentity || '',
    onOpenNote: id => openVaultNoteById(id).catch(showError),
    onFollowWikiLink: link => followWikiLink({
      target: link.target || '',
      heading: link.heading || '',
      alias: link.alias || '',
      display: link.display || link.target || '',
      ghost: false,
    }).catch(showError),
    onUpdateProperty: (id, patch) => updateNoteProperties(id, patch).catch(showError),
  });
}

richEditor.plugins.push(wikiLinkPlugin({
  resolveTarget: resolveWikiTarget,
  getCalloutStyle: () => settings.calloutStyle || 'soft',
  onFollowLink: link => followWikiLink(link).catch(showError),
  onHoverLink: info => inlineCopilot.scheduleWikiPopover(info),
  onLeaveLink: () => inlineCopilot.hideWikiPopoverDelayed(),
  onClickTag: tag => vaultTree.filterByTag(tag),
  embedView: embeddedNoteView,
  dataviewView: inlineDataviewBlockView,
  basesQueryView: inlineBasesQueryBlockView,
  getGuardrailIssues: () => inlineGuardrail?.getIssues() || [],
  getGuardrailVersion: () => inlineGuardrail?.getVersion() || 0,
  onClickGuardrail: (issueId, rect) => inlineGuardrail?.openForIssue(issueId, rect),
}));
richEditor.load(documentSession.source, richEditor.parsed);

scrollSync = new ScrollSynchronizer({
  source: sourceEditor,
  rich: richEditor,
  enabled: () => settings.syncScroll && settings.source && settings.rich,
  visible: pane => pane === 'source' ? settings.source : settings.rich,
});

readingTracker = new ReadingPositionTracker({
  current: () => ({ id: recoveryDocumentId, path: documentInfo.path }),
  read: id => desktop ? call('readReadingPosition', { documentId: id }) : Promise.resolve(null),
  write: (id, position) => desktop ? call('saveReadingPosition', { documentId: id, position }) : Promise.resolve(),
  capture: captureReadingPosition,
  available: point => {
    find('#reading-return-button').disabled = !point;
    find('#reading-return-button').title = point ? '回到上次阅读位置' : '暂无阅读记录';
  },
  onError: () => {},
});

function syncActiveNoteIntoVault() {
  const existing = vaultState.notes.find(n => n.id === activeNoteIdentity || (documentInfo.path && n.path?.toLowerCase() === documentInfo.path.toLowerCase()));
  if (existing) {
    activeNoteIdentity = existing.id;
    existing.source = documentSession.source;
    existing.name = documentInfo.name;
    if (documentInfo.path) existing.path = documentInfo.path;
    if (!dirty() && documentInfo.hash) existing.hash = documentInfo.hash;
  }
}

function showVaultWarnings(message = '') {
  const conflicts = [...workspace.entries.values()].filter(entry => entry.externalConflict);
  const warnings = vaultState.warnings || [];
  const recovery = vaultState.pendingRecovery || [];
  const text = [message, vaultGraph?.cacheError ? `索引缓存：${vaultGraph.cacheError}。原始笔记未改动，可刷新重建。` : '', conflicts.length ? `${conflicts.length} 篇笔记有外部变化，编辑内容已保留。请另存副本后核对磁盘版本。` : '', warnings.length ? `${warnings.length} 项扫描警告：${warnings[0]}` : '', recovery.length ? `发现 ${recovery.length} 项未完成改名事务，备份：${recovery[0]}` : ''].filter(Boolean).join(' ');
  find('#vault-change-notice').hidden = !text; find('#vault-change-text').textContent = text;
  find('#vault-change-notice').title = [...warnings, ...recovery].join('\n');
}

let refreshPending = false;
let refreshingVault = false;
async function refreshExternalVault(force = false) {
  if (saving || vaultMutationBusy || workspaceBusy || isImeComposingNow() || refreshingVault) { refreshPending = true; return; }
  refreshingVault = true; refreshPending = false;
  richEditor.flush(); captureDocumentState();
  const previous = new Map(vaultState.notes.map(note => [note.id, note]));
  try {
    const next = await call(force ? 'rescanVault' : 'vaultInfo');
    if (!next || next.vaultPath !== vaultState.vaultPath) return;
    const latest = new Map(next.notes.map(note => [note.id, note]));
    let activeReload = null;
    for (const entry of workspace.entries.values()) {
      const oldNote = [...previous.values()].find(note => note.path?.toLowerCase() === entry.info.path?.toLowerCase());
      if (!oldNote) continue;
      const newNote = latest.get(oldNote.id);
      const isDirty = entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty;
      const baseline = entry.state?.info.hash || entry.info.hash || oldNote.hash;
      const changed = !newNote || newNote.path !== oldNote.path || (baseline && newNote.hash ? newNote.hash !== baseline : newNote.source !== oldNote.source);
      if (!changed) { entry.externalConflict = false; continue; }
      if (isDirty) { entry.externalConflict = true; if (newNote && entry.state) newNote.source = entry.state.session.source; continue; }
      if (!newNote) { entry.externalConflict = true; continue; }
      const previousRevision = entry.state?.session.revision;
      const record = await call('reloadVaultNote', { documentId: entry.id, path: newNote.path });
      if (entry.state?.session.revision !== previousRevision) { entry.externalConflict = true; if (entry.state) newNote.source = entry.state.session.source; continue; }
      const state = createDocumentState(record); state.info.relativePath = record.relativePath; state.info.noteId = newNote.id;
      entry.state = state; entry.info = { ...entry.info, ...state.info }; entry.rendered = null; entry.stored = false; entry.externalConflict = false;
      if (entry.id === recoveryDocumentId) activeReload = entry;
    }
    vaultState = next;
    if (activeReload) {
      workspace.activeId = null; recoveryDocumentId = null; activeNoteIdentity = null; documentInfo = { name: '', path: null, hash: null };
      recoveryWriter?.reset(); clearTimeout(outlineTimer);
      if (!await switchDocument(activeReload.id)) throw new Error('笔记已更新，请从导航重新打开。');
    }
    showVaultWarnings(); await rebuildVaultGraph(force);
  } catch (error) { showVaultWarnings(error.message); }
  finally { refreshingVault = false; }
}

async function rebuildVaultGraph(reset = false) {
  syncActiveNoteIntoVault();
  find('#vault-graph-status').textContent = '索引更新中';
  let next;
  try { next = await vaultIndex.update(vaultState, activeNoteIdentity, reset); }
  catch (error) { find('#vault-graph-status').textContent = '索引失败'; find('#vault-graph-status').title = error.message; showVaultWarnings(error.message); return; }
  if (!next) return;
  vaultGraph = next;
  find('#vault-graph-status').dataset.parsedNotes = String(next.counters.parsed);
  find('#vault-graph-status').dataset.relinkedNotes = String(next.counters.relinked);
  find('#vault-graph-status').dataset.hydratedNotes = String(next.counters.hydrated);
  find('#vault-graph-status').dataset.rejectedCache = String(next.counters.rejectedCache || 0);
  graphVersion++;
  inlineGuardrail?.invalidateTruthIndexAndScan();
  sourceLivePreview?.refresh();
  richEditor.refresh();
  vaultTree.renderVaultSidebar();
  inlineCopilot.renderNoteContextBar();
  rightContext.renderBacklinksDrawer();
  rightContext.renderRightContextPanel();
  if (!find('#reference-pane').hidden) referencePane.renderReferencePane();
  find('#vault-graph-status').textContent = `${vaultGraph.stats.totalNotes} 笔记 · ${vaultGraph.stats.totalLinks} 双链`;
  find('#vault-graph-status').title = vaultGraph.cacheError ? `缓存不可用：${vaultGraph.cacheError}` : `索引版本 ${vaultGraph.version}`;
  void rawPdfBridge.refreshRawFileCache();
  phaseTwo?.refresh();
  showVaultWarnings();
  workbench?.changed({ version: vaultGraph.version, activeId: activeNoteIdentity });
}

function toggleGlobalGraph(show = workbench?.activeTarget !== 'graph') {
  if (show) { if (workbench?.activeTarget !== 'graph') workbench?.openGraph().catch(showError); return; }
  if (workbench?.activeTarget === 'graph') workbench.closeView(false);
  find('#editor-stage').hidden = false; find('#backlinks-drawer').hidden = false;
  sourceEditor?.view?.requestMeasure();
  workbench?.refresh();
}

async function openVaultNoteById(noteId, targetHeading = '', targetOffset = null) {
  let targetNode = vaultGraph?.nodeMap.get(noteId);
  if (!targetNode?.exists) { const committed = vaultState.notes.find(note => note.id === noteId); if (committed) targetNode = parseVaultNote(committed); }
  if (!targetNode?.exists) throw new Error('笔记不在当前知识库中');
  const openedEntry = [...workspace.entries.values()].find(entry => entry.info.path?.toLowerCase() === targetNode.path?.toLowerCase());
  const documentId = openedEntry?.id || noteId;
  if (documentId !== recoveryDocumentId) {
    if (!openedEntry) {
      const opened = await call('openVaultNote', {
        noteId: targetNode.id,
        path: targetNode.path,
        relativePath: targetNode.relativePath,
      });
      if (!await addOpenedDocuments(opened)) return false;
    } else {
      try {
        if (!await switchDocument(documentId, false, true)) return false;
      } catch (error) {
        if (!String(error?.message || error).includes('文档已关闭')) {
          showError(error);
          return false;
        }
        workspace.remove(documentId);
        const opened = await call('openVaultNote', {
          noteId: targetNode.id,
          path: targetNode.path,
          relativePath: targetNode.relativePath,
        });
        if (!await addOpenedDocuments(opened)) return false;
      }
    }
  }
  if (targetHeading.startsWith('^')) {
    const block = selectNoteContent({ source: documentSession.source }, targetHeading);
    if (block.status === 'ready') reveal(block.from, block.from); else toast('来源块已不存在或标识不唯一');
  } else if (targetHeading) {
    const headings = outlineOf(richEditor.parsed);
    const match = headings.find(h => h.text.trim().toLowerCase() === targetHeading.trim().toLowerCase() || h.text.includes(targetHeading));
    if (match) reveal(match.from, match.from);
  } else if (Number.isInteger(targetOffset) && targetOffset >= 0) {
    reveal(targetOffset, targetOffset);
  }
  if (compactViewport.matches) { compactSidebar = ''; applySettings(false); }
  workbench?.closeView();
  if (targetNode.metadata?.category === 'whiteboard' && workbench?.host.plugins.get('whiteboard')?.state === 'enabled') await workbench.openWhiteboard();
  else toggleGlobalGraph(false);
  docking.pushQuickSwitcherMru({
    kind: 'note',
    noteId: targetNode.id,
    title: targetNode.title,
    folder: targetNode.folder,
    heading: targetHeading && !targetHeading.startsWith('^') ? targetHeading : '',
  });
  return true;
}

async function createAndOpenVaultNote(title, folder = '', customSource = '') {
  const cleaned = String(title || '').trim();
  if (!cleaned) return null;
  if (dirty() && !await save()) return null;
  const created = await call('createVaultNote', { title: cleaned, folder, ...(customSource ? { source: customSource } : {}) });
  if (!created) return null;
  if (created.vault) vaultState = created.vault;
  if (!await addOpenedDocuments({ documents: [created.document] }, false, true)) throw new Error('笔记已创建，但打开未完成，请从目录打开。');
  rebuildVaultGraph();
  toast(`已创建并打开《${created.note.name}》`);
  return created.note;
}

async function followWikiLink({ target, heading, ghost }) {
  inlineCopilot.hideWikiPopover();
  if (await rawPdfBridge.openPdfWikiLinkIfMatch(target, heading)) return;
  if (!target && heading) {
    if (heading.startsWith('^')) { const block = selectNoteContent({ source: documentSession.source }, heading); if (block.status === 'ready') reveal(block.from, block.from); else toast('来源块已不存在或标识不唯一'); return; }
    const headings = outlineOf(richEditor.parsed);
    const found = headings.find(h => h.text.trim().toLowerCase() === heading.trim().toLowerCase() || h.text.includes(heading));
    if (found) reveal(found.from, found.from);
    return;
  }
  const targetId = vaultGraph?.resolveTargetId(target, activeNoteIdentity);
  if (targetId && vaultGraph.nodeMap.get(targetId)?.exists) {
    await openVaultNoteById(targetId, heading);
    return;
  }
  if (ghost || !targetId) {
    await createAndOpenVaultNote(target);
  }
}

function captureReadingPosition() {
  const pane = settings.rich ? 'rich' : settings.source ? 'source' : null;
  if (!pane || !documentInfo.path) return null;
  const anchor = scrollSync.capture(pane);
  if (!anchor) return null;
  const position = anchor.edge === 'end' ? documentSession.source.length : anchor.edge === 'start' ? 0 : anchor.text ?? anchor.from ?? 0;
  const headings = outlineOf(richEditor.parsed);
  const heading = headings.findLast(item => item.from <= position);
  const occurrence = heading ? headings.filter(item => item.from < heading.from && item.text === heading.text && item.level === heading.level).length : 0;
  return {
    Hash: dirty() ? null : documentInfo.hash,
    SourcePosition: position,
    Heading: heading?.text.slice(0, 512) || '',
    HeadingLevel: heading?.level || 0,
    HeadingOccurrence: occurrence,
    BlockProgress: anchor.progress || 0,
    HasTextAnchor: Number.isInteger(anchor.text),
    TextProgress: anchor.lineProgress || 0,
    ActivePane: pane,
    FallbackScrollTop: scrollSync.container(pane).scrollTop,
  };
}

async function moveToReadingPosition(point) {
  const request = ++readingRestoreRequest;
  const id = recoveryDocumentId;
  readingTracker.suspend();
  scrollSync.reset();
  try {
    await document.fonts.ready;
    if (request !== readingRestoreRequest || id !== recoveryDocumentId) return;
    richEditor.flush();
    const anchor = resolveReadingPosition(point, {
      hash: dirty() ? null : documentInfo.hash,
      sourceLength: documentSession.source.length,
      headings: outlineOf(richEditor.parsed),
      ranges: richEditor.parsed.ranges,
    });
    const range = !anchor.edge && richEditor.parsed.ranges.find(item => item.from === anchor.from);
    if (range) richEditor.tables.ensure(range.position + 1);
    for (let frame = 0; frame < 8; frame++) {
      if (request !== readingRestoreRequest || id !== recoveryDocumentId) return;
      scrollSync.apply('source', anchor);
      scrollSync.apply('rich', anchor);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    scheduleOutlineFollow();
  } finally {
    if (request === readingRestoreRequest) readingTracker.suspended = false;
  }
}

async function initializeReadingPosition(restore = true) {
  const id = recoveryDocumentId;
  const first = await readingTracker.open();
  if (id === recoveryDocumentId && first && restore && settings.restoreReadingPosition && !dirty() && readingTracker.previous) {
    await moveToReadingPosition(readingTracker.previous);
  }
}

if (desktop) {
  recoveryWriter = new RecoveryWriter({
    snapshot: () => dirty() ? {
      documentId: recoveryDocumentId,
      revision: documentSession.revision,
      text: documentSession.source,
      name: documentInfo.name,
      path: documentInfo.path,
      hash: documentInfo.hash,
      annotations: annotationPayload(),
    } : null,
    write: call,
    onState: state => { recoveryState = state; updateStatus(); },
    onError: () => toast('恢复副本写入失败，请立即保存文档。', true),
  });
}

function captureDocumentState() {
  const entry = workspace.active;
  if (!entry?.state) return;
  entry.state.session = documentSession;
  entry.state.info = { ...documentInfo };
  entry.state.savedRevision = savedRevision;
  entry.state.selection = { ...selection };
  entry.state.view = { sourceTop: sourceEditor.view.scrollDOM.scrollTop, richTop: find('#rich-editor').scrollTop, activePane };
  entry.state.search = { query: find('#search-input').value, replacement: find('#replace-input')?.value || '' };
  entry.dirty = dirty();
  entry.info = { ...entry.info, ...documentInfo };
  if (entry.dirty || documentInfo.path) entry.placeholder = false;
}

function workspaceEntries() {
  return [...workspace.entries.values()].filter(entry => !entry.placeholder);
}

function setNavigationTab(tab) {
  navigationTab = tab;
  find('#navigation-title').textContent = ({ vault: '文件', tags: '标签', starred: '星标', outline: '大纲' })[tab] || '文件';
  for (const btn of document.querySelectorAll('[data-tab]')) {
    const selected = btn.dataset.tab === tab;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
  }
  find('#vault-panel').style.display = tab === 'vault' ? 'flex' : 'none';
  find('#tags-panel').hidden = tab !== 'tags';
  find('#starred-panel').hidden = tab !== 'starred';
  find('#outline').hidden = tab !== 'outline';
  if (tab === 'outline') updateNavigation();
  else vaultTree.renderVaultSidebar();
  sidebarMotion?.syncNavTabsCapsule();
  requestAnimationFrame(() => sidebarMotion?.syncNavTabsCapsule());
  workbench?.refresh();
}

async function switchDocument(id, internal = false, propagateError = false) {
  if (id === recoveryDocumentId && documentSession === workspace.entries.get(id)?.state?.session && documentInfo === workspace.entries.get(id)?.state?.info) return true;
  if (workspaceBusy || saving || searchExport.isImageImportBusy() || isImeComposingNow() || (vaultMutationBusy && !internal)) return false;
  speechReader?.stop();
  workspaceBusy = true;
  find('#workspace').inert = true;
  find('#workspace').setAttribute('aria-busy', 'true');
  try {
    richEditor.flush();
    await readingTracker.flush().catch(() => {});
    captureDocumentState();
    syncActiveNoteIntoVault();
    if (!workspace.active?.pinned) await recoveryWriter?.flush();
    clearTimeout(outlineTimer);
    scrollSync.reset();
    const previous = workspace.active;
    if (previous && documentSession.source.length <= 128 * 1024) previous.rendered = richEditor.parsed;
    recoveryWriter?.reset();
    const entry = await workspace.activate(id);
    const hasReadingView = !!entry.state.view;
    recoveryDocumentId = id;
    selectDocument(id);
    documentSession = entry.state.session;
    documentInfo = entry.state.info;
    activeNoteIdentity = documentInfo.noteId || vaultState.notes.find(note => note.path?.toLowerCase() === documentInfo.path?.toLowerCase())?.id || id;
    savedRevision = entry.state.savedRevision;
    selection = { ...entry.state.selection };
    activePane = entry.state.view?.activePane || 'rich';
    find('#image-access').hidden = true;
    richEditor.pending = undefined;
    searchExport.resetSearchStateOnSwitch();
    sourceEditor.setText(documentSession.source);
    richEditor.load(documentSession.source, entry.rendered);
    searchExport.postDocumentToSearchWorker(documentSession.source, documentSession.revision);
    sourceEditor.view.dispatch({ selection: { anchor: Math.min(selection.from, documentSession.source.length), head: Math.min(selection.to, documentSession.source.length) } });
    richEditor.reveal(selection.from, selection.to, true, false);
    const view = entry.state.view;
    sourceEditor.view.scrollDOM.scrollTop = view?.sourceTop || 0;
    find('#rich-editor').scrollTop = view?.richTop || 0;
    find('#selection-tools').hidden = true;
    find('#table-tools').hidden = true;
    inlineCopilot.hideWikiPopover();
    inlineGuardrail?.hidePopover();
    find('#wikilink-suggest').hidden = true;
    updateStatus();
    updateNavigation();
    rebuildVaultGraph();
    searchExport.invalidateSearch();
    if (desktop && workspaceEnabled && previous && previous.id !== id) await call('releaseDocument', { documentId: previous.id });
    await initializeReadingPosition(!hasReadingView);
    workbench?.activeChanged({ id: activeNoteIdentity });
    announcePolite(`已打开笔记 ${stripNumericPrefix(documentInfo.name || '')}`);
    return true;
  } catch (error) {
    if (propagateError) throw error;
    showError(error);
    return false;
  } finally {
    workspaceBusy = false;
    find('#workspace').inert = closingWorkspace || vaultMutationBusy;
    find('#workspace').removeAttribute('aria-busy');
  }
}

async function addOpenedDocuments(data, restored = false, internal = false) {
  if (!data) return false;
  if (data.vault) vaultState = data.vault;
  const records = data.documents || [data];
  let selected;
  for (const record of records) {
    const id = record.id || crypto.randomUUID().replaceAll('-', '');
    const entry = workspace.add({ ...record, id }, typeof record.text === 'string' ? createDocumentState(record, restored || record.restored === true) : null);
    if (entry.state && record.relativePath) entry.state.info.relativePath = record.relativePath;
    if (entry.state && record.noteId) entry.state.info.noteId = record.noteId;
    entry.placeholder = record.placeholder === true;
    selected = entry;
  }
  if (!selected) return false;
  const switched = await switchDocument(selected.id, internal || closingWorkspace);
  rebuildVaultGraph();
  return switched;
}

function showError(error) {
  if (error?.name !== 'AbortError') toast(error.message || String(error), true);
}

function toast(message, error = false) {
  const element = find('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  announcePolite(message, error ? '提示异常' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, error ? 7000 : 3000);
}

function dirty() {
  return savedRevision !== documentSession.revision;
}

function annotationPayload() {
  return { version: 1, marks: [...serializeHighlights(documentSession.source, documentSession.highlights), ...documentSession.unresolved] };
}

function ensureNoteHistoryBaselines() {
  if (!activeNoteIdentity) return;
  if (!noteInitialSourceById.has(activeNoteIdentity)) {
    const committed = vaultState.notes.find(n => n.id === activeNoteIdentity)?.source ?? documentSession.source;
    noteInitialSourceById.set(activeNoteIdentity, committed);
  }
  if (!noteSavedBaselineById.has(activeNoteIdentity) || !dirty()) {
    const committed = vaultState.notes.find(n => n.id === activeNoteIdentity)?.source ?? documentSession.source;
    noteSavedBaselineById.set(activeNoteIdentity, committed);
  }
}

function getSelectedDiffBaselineSource(mode = 'saved') {
  ensureNoteHistoryBaselines();
  if (mode === 'initial') {
    return noteInitialSourceById.get(activeNoteIdentity) ?? documentSession.source;
  }
  return noteSavedBaselineById.get(activeNoteIdentity) ?? vaultState.notes.find(n => n.id === activeNoteIdentity)?.source ?? documentSession.source;
}

function updateWordCount(doc) {
  const counts = wordStatistics(doc);
  find('#word-count').textContent = counts.total.toLocaleString() + ' 字';
  find('#word-count').title = `汉字 ${counts.han.toLocaleString()} · 字母 ${counts.letters.toLocaleString()} · 数字 ${counts.numbers.toLocaleString()}`;
  if (typeof sessionPositiveDeltaWords !== 'number' || Number.isNaN(sessionPositiveDeltaWords)) {
    sessionPositiveDeltaWords = 0;
  }
  if (sessionInitialWordBaseline === null || sessionInitialWordBaseline === undefined) {
    sessionInitialWordBaseline = counts.total;
    lastDocumentTotalWords = counts.total;
  } else {
    const diff = counts.total - (lastDocumentTotalWords || counts.total);
    if (diff > 0 && diff < 2000) sessionPositiveDeltaWords += diff;
    lastDocumentTotalWords = counts.total;
  }
  const pomoWords = find('#pomodoro-words');
  if (pomoWords) pomoWords.textContent = `今日 +${sessionPositiveDeltaWords || 0} 字`;
}

function updateStatus() {
  for (const button of document.querySelectorAll('[data-action="settings"], [data-action="open-settings"]')) button.disabled = saving;
  ensureNoteHistoryBaselines();
  find('#file-name').textContent = documentInfo.name;
  find('#dirty-dot').hidden = !dirty();
  const discardBtn = find('#discard-draft-btn');
  if (discardBtn) discardBtn.hidden = !dirty();
  docking.renderTopDewdropTabs();
  const recoveryLabels = { pending: '正在保护输入...', writing: '正在写入恢复日志...', protected: '恢复副本已落盘', error: '恢复保护失败' };
  find('#save-state').textContent = saving ? '正在保存...' : dirty() ? '未保存' + (desktop ? ' · ' + (recoveryLabels[recoveryState] || '等待恢复保护') : '') : documentInfo.path ? (desktop ? '已保存到本地' : '已保存到浏览器副本') : '本地草稿';
  find('#save-state').dataset.recovery = recoveryState;
  find('#selection-count').textContent = selection.to > selection.from ? '选中 ' + (selection.to - selection.from) : '';
  const line = sourceEditor.view.state.doc.lineAt(Math.min(selection.from, sourceEditor.view.state.doc.length));
  find('#line-info').textContent = `Ln ${line.number}, Col ${Math.max(1, selection.from - line.from + 1)}`;
  find('[data-action="undo"]').disabled = !documentSession.past.length;
  find('[data-action="redo"]').disabled = !documentSession.future.length;
  document.title = (dirty() ? '* ' : '') + documentInfo.name + ' - Inkloom 墨图';
  if (workspace.active?.state) {
    workspace.active.state.savedRevision = savedRevision;
    workspace.active.state.info = { ...documentInfo };
    workspace.active.dirty = dirty();
  }
  clearTimeout(statusTimer);
  const state = { documentId: recoveryDocumentId, dirty: dirty(), name: documentInfo.name };
  if (desktop) statusTimer = setTimeout(() => call('state', state).catch(showError), 50);
  workbench?.draftChanged({ noteId: activeNoteIdentity, revision: documentSession.revision, dirty: dirty(), saving });
}

function changed() {
  speechReader?.stop();
  updateStatus();
  inlineGuardrail?.scheduleScan(160);
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(() => {
    updateNavigation();
    rebuildVaultGraph();
  }, 160);
  if (!find('#search-panel').hidden && find('#search-input').value) searchExport.scheduleSearch();
  recoveryWriter?.schedule();
}

function changeDocument(change, origin) {
  let normalizedChange = change;
  if (origin === 'rich' && typeof change?.insert === 'string') {
    normalizedChange = normalizeRichMarkdownChange(documentSession.source, change);
  }
  if (!documentSession.replace(normalizedChange)) return;
  searchExport.postChangeToSearchWorker(normalizedChange, documentSession.revision);
  if (isImeComposingNow()) {
    if (origin !== 'source') {
      const targetSnapshot = documentSession.source;
      imeGuard.runOrDefer('sync-source-after-ime', () => {
        if (sourceEditor.view.state.doc.toString() !== documentSession.source) {
          sourceEditor.replace(minimalChange(sourceEditor.view.state.doc.toString(), documentSession.source));
        } else if (targetSnapshot) {
          sourceLivePreview?.refresh();
        }
      });
    }
    if (origin !== 'rich') {
      imeGuard.runOrDefer('sync-rich-after-ime', () => richEditor.schedule(documentSession.source));
    }
    changed();
    find('#wikilink-suggest').hidden = true;
    find('#slash-menu').hidden = true;
    imeGuard.runOrDefer('post-ime-autocomplete', () => {
      sourceLivePreview?.refresh();
      inlineCopilot.updateWikiAutocomplete();
      phaseTwo?.updateSlash();
    });
    return;
  }
  if (origin !== 'source') sourceEditor.replace(normalizedChange);
  if (origin !== 'rich') richEditor.schedule(documentSession.source);
  changed();
  requestAnimationFrame(() => inlineCopilot.updateWikiAutocomplete());
  requestAnimationFrame(() => phaseTwo?.updateSlash());
}

function history(actionName) {
  richEditor.flush();
  const before = documentSession.source;
  if (!documentSession[actionName]()) return false;
  if (before !== documentSession.source) sourceEditor.replace(minimalChange(before, documentSession.source));
  richEditor.load(documentSession.source);
  sourceEditor.refresh();
  searchExport.postDocumentToSearchWorker(documentSession.source, documentSession.revision);
  changed();
  return true;
}

function setSelection(from, to) {
  selection = { from: Math.max(0, Math.min(from, to)), to: Math.min(documentSession.source.length, Math.max(from, to)) };
  updateStatus();
  if (isImeComposingNow()) {
    find('#wikilink-suggest').hidden = true;
    find('#slash-menu').hidden = true;
    imeGuard.runOrDefer('post-ime-autocomplete', () => {
      sourceLivePreview?.refresh();
      inlineCopilot.updateWikiAutocomplete();
      phaseTwo?.updateSlash();
    });
  } else {
    inlineCopilot.updateWikiAutocomplete();
    requestAnimationFrame(() => phaseTwo?.updateSlash());
  }
  if (selection.from >= selection.to || !inlineCopilot.isMarkdownEditorStageActive()) {
    inlineCopilot.hideSelectionTools();
  }
  const table = inlineCopilot.isMarkdownEditorStageActive() ? document.getSelection()?.anchorNode?.parentElement?.closest('table') : null;
  find('#table-tools').hidden = !(activePane === 'rich' && table);
}

function paint(color) {
  if (!documentSession.paint(selection.from, selection.to, color, settings.opacity)) return;
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  find('#selection-tools').hidden = true;
}

function updateNavigation() {
  const outline = find('#outline');
  outline.replaceChildren();
  const headings = outlineOf(richEditor.parsed);
  outlineEntries = headings;
  outlineItems = [];
  outlineModel = richEditor.parsed;
  activeOutlineItem = null;
  for (const [index, heading] of headings.entries()) {
    const item = document.createElement('button');
    item.textContent = heading.text || '未命名标题';
    item.className = 'outline-item';
    item.dataset.outlineFrom = String(heading.from);
    item.style.paddingLeft = 15 + Math.min(heading.level - 1, 3) * 13 + 'px';
    item.title = heading.text;
    const intent = headingIntent(headings, index);
    item.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      richEditor.navigateHeading(intent);
    });
    item.addEventListener('click', event => { if (event.detail === 0) richEditor.navigateHeading(intent); });
    outline.appendChild(item);
    outlineItems.push(item);
  }
  scheduleOutlineFollow();
}

function scheduleOutlineFollow() {
  if (outlineFollowFrame !== null || navigationTab !== 'outline' || !settings.sidebar || settings.focus) return;
  outlineFollowFrame = requestAnimationFrame(() => { outlineFollowFrame = null; followOutline(); });
}

function followOutline() {
  if (navigationTab !== 'outline' || !settings.sidebar || settings.focus || workspaceBusy || !outlineEntries.length || outlineModel !== richEditor.parsed) return;
  const pane = settings.rich ? 'rich' : settings.source ? 'source' : null;
  if (!pane) return;
  const container = pane === 'rich' ? richEditor.container : sourceEditor.view.scrollDOM;
  if (!container.clientHeight || !find('#outline').clientHeight) return;
  let position = 0;
  if (scrollSync?.navigating && scrollSync.anchor) position = scrollSync.anchor.text ?? scrollSync.anchor.from ?? 0;
  else if (pane === 'source') position = sourceEditor.topPosition;
  else {
    const range = richEditor.parsed.ranges[scrollSync.richIndex(container.getBoundingClientRect().top + 32)];
    if (!range) return;
    position = range.from;
  }
  let left = 0;
  let right = outlineEntries.length - 1;
  while (left < right) {
    const middle = Math.ceil((left + right) / 2);
    if (outlineEntries[middle].from <= position) left = middle;
    else right = middle - 1;
  }
  const item = outlineItems[left];
  if (!item) return;
  if (activeOutlineItem !== item) {
    activeOutlineItem?.removeAttribute('aria-current');
    activeOutlineItem = item;
    item.setAttribute('aria-current', 'location');
  }
}

function reveal(from, to = from) {
  readingRestoreRequest++;
  if (readingTracker) { readingTracker.suspended = false; readingTracker.intent(); }
  richEditor.flush();
  if (settings.source) sourceEditor.reveal(from, to, false);
  if (settings.rich) richEditor.reveal(from, to, true, false);
  scrollSync?.navigate(from);
  readingTracker?.moved();
  scheduleOutlineFollow();
}

function synchronizeScroll(pane) {
  scrollSync?.scroll(pane);
  readingTracker?.moved();
  if (pane === 'rich' || !settings.rich) scheduleOutlineFollow();
}

function sidebarVisible(side) {
  if (settings.focus) return false;
  return compactViewport.matches ? compactSidebar === side : Boolean(settings[side === 'left' ? 'sidebar' : 'contextSidebar']);
}

const sidebarMotion = createSidebarMotionController({
  getSettings: () => settings,
  getVaultGraph: () => vaultGraph,
  getActiveNoteId: () => activeNoteIdentity,
  getNavigationTab: () => navigationTab,
  getOutlineItems: () => outlineOf(documentSession.source),
  isCompactViewport: () => compactViewport.matches,
  sidebarVisible: side => sidebarVisible(side),
  toggleSidebar: (side, visible) => toggleSidebar(side, visible),
  setNavigationTab: tab => setNavigationTab(tab),
  filterByTag: tag => vaultTree.filterByTag(tag),
  openVaultNoteById: (id, heading) => openVaultNoteById(id, heading),
  scrollToHeadingText: text => scrollToHeadingText(text),
  persistSettings: () => call('settings', settings).catch(showError),
  showError: err => showError(err),
  toast: msg => toast(msg),
});
sidebarMotion.bindResizerEvents();
function applySidebarWidths() { sidebarMotion.applySidebarWidths(); }

function toggleSidebar(side, visible = !sidebarVisible(side)) {
  if (visible) {
    settings.focus = false;
    if (side === 'left') sidebarMotion.hideQuickPeekImmediate();
  }
  if (compactViewport.matches) compactSidebar = visible ? side : '';
  else settings[side === 'left' ? 'sidebar' : 'contextSidebar'] = visible;
  applySettings(!compactViewport.matches);
  sidebarMotion.triggerSidebarDampedTransition(side, visible);
  if (side === 'right' && visible) rightContext.renderRightContextPanel();
}

compactViewport.addEventListener('change', () => { compactSidebar = ''; applySettings(false); if (sidebarVisible('right')) rightContext.renderRightContextPanel(); });

function applySettings(persist = true) {
  if (!interfaceThemes[settings.interfaceTheme]) settings.interfaceTheme = 'neutral';
  const shell = interfaceThemes[settings.interfaceTheme];
  document.documentElement.dataset.interfaceTheme = settings.interfaceTheme;
  document.documentElement.dataset.uiMode = shell.family === 'dark' ? 'dark' : 'light';
  for (const token of ['base', 'secondary', 'ink', 'muted', 'accent']) {
    document.documentElement.style.setProperty('--ui-' + token, shell[token]);
  }
  find('#interface-family-input').value = shell.family;
  for (const option of document.querySelectorAll('[data-interface-theme]')) {
    if (option === document.documentElement) continue;
    option.setAttribute('aria-pressed', String(option.dataset.interfaceTheme === settings.interfaceTheme));
    option.hidden = interfaceThemes[option.dataset.interfaceTheme].family !== shell.family;
  }
  const sourceBackground = themes[settings.leftTheme] || themes.gray;
  const readingBackground = themes[settings.rightTheme] || themes.gray;
  find('#diagram-viewport').dataset.paperMode = readingBackground.family === 'dark' ? 'dark' : 'light';
  find('#diagram-viewport').style.backgroundColor = readingBackground.value;
  for (const [selector, theme] of [['.source-pane', sourceBackground], ['.rich-pane', readingBackground]]) {
    const pane = find(selector);
    pane.dataset.paperMode = theme.family === 'dark' ? 'dark' : 'light';
    for (const [token, value] of Object.entries({ bg: theme.value, ink: theme.ink || '#1b1f25', muted: theme.muted || '#555d68', accent: theme.accent || '#2b313a' })) {
      pane.style.setProperty('--pane-' + token, value);
    }
  }
  find('#source-family-input').value = sourceBackground.family;
  find('#reader-family-input').value = readingBackground.family;
  document.documentElement.style.setProperty('--source-bg', sourceBackground.value);
  document.documentElement.style.setProperty('--reader-bg', readingBackground.value);
  document.documentElement.style.setProperty('--reading-size', Math.max(14, Math.min(24, settings.fontSize)) + 'px');
  document.documentElement.style.setProperty('--reading-font', readingFonts[settings.readingFont] || readingFonts.book);
  document.documentElement.style.setProperty('--reading-line-height', Math.max(1.6, Math.min(2.6, Number(settings.lineHeight) || 2.05)));
  document.documentElement.style.setProperty('--reading-paragraph-gap', Math.max(0.5, Math.min(1.6, Number(settings.paragraphGap) || 1)) + 'em');
  document.documentElement.style.setProperty('--reading-width', Math.max(520, Math.min(960, Number(settings.readingWidth) || 740)) + 'px');
  find('.source-pane').dataset.paper = String(sourceBackground.paper && settings.paperTexture !== false);
  find('.rich-pane').dataset.paper = String(readingBackground.paper && settings.paperTexture !== false);
  document.body.classList.toggle('hide-sidebar', !sidebarVisible('left'));
  document.body.classList.toggle('hide-context-sidebar', !sidebarVisible('right'));
  find('#sidebar-toggle').setAttribute('aria-expanded', String(sidebarVisible('left')));
  find('#context-sidebar-toggle').setAttribute('aria-expanded', String(sidebarVisible('right')));
  find('#formatting-toolbar').hidden = !settings.formattingToolbar;
  find('[data-action="formatting-toolbar"]').setAttribute('aria-expanded', String(Boolean(settings.formattingToolbar)));
  find('#backlinks-drawer').dataset.enabled = String(settings.showBacklinksFooter === true);
  find('#context-sidebar-toggle').classList.toggle('active', sidebarVisible('right'));
  find('.app-body').dataset.outlineSide = settings.outlineSide === 'right' ? 'right' : 'left';
  find('#outline-side-input').value = settings.outlineSide === 'right' ? 'right' : 'left';
  document.body.classList.toggle('focus-mode', settings.focus);
  find('.source-pane').hidden = !settings.source;
  find('.rich-pane').hidden = !settings.rich;
  find('#splitter').hidden = !(settings.source && settings.rich);
  find('#workspace').classList.toggle('one-pane', !(settings.source && settings.rich));
  find('#empty-workspace').hidden = settings.source || settings.rich;
  for (const actionName of ['source', 'rich', 'focus', 'typewriter']) {
    for (const target of document.querySelectorAll('[data-action="' + actionName + '"]')) {
      target.classList.toggle('active', settings[actionName]);
      target.setAttribute('aria-pressed', String(settings[actionName]));
      if (target.getAttribute('role') === 'menuitemcheckbox') target.setAttribute('aria-checked', String(settings[actionName]));
    }
  }
  const livePreviewBtn = find('#note-source-live-preview-btn');
  if (livePreviewBtn) {
    const lpEnabled = settings.sourceLivePreview !== false;
    livePreviewBtn.classList.toggle('active', lpEnabled);
    livePreviewBtn.setAttribute('aria-pressed', String(lpEnabled));
    livePreviewBtn.setAttribute('aria-checked', String(lpEnabled));
  }
  for (const target of document.querySelectorAll('[data-theme]')) {
    const active = settings[target.dataset.themeSide] === target.dataset.theme;
    const selectedTheme = themes[settings[target.dataset.themeSide]] || themes.white;
    target.hidden = themes[target.dataset.theme].family !== selectedTheme.family;
    target.classList.toggle('active', active);
    target.setAttribute('aria-pressed', String(active));
  }
  find('#font-input').value = settings.fontSize;
  find('#font-output').textContent = settings.fontSize + ' px';
  find('#font-size').textContent = settings.fontSize;
  find('#reading-font-input').value = settings.readingFont;
  find('#line-height-input').value = settings.lineHeight;
  find('#line-height-output').textContent = Number(settings.lineHeight).toFixed(2) + ' 倍';
  find('#paragraph-gap-input').value = settings.paragraphGap;
  find('#paragraph-gap-output').textContent = Number(settings.paragraphGap).toFixed(1) + ' 倍';
  find('#reading-width-input').value = settings.readingWidth;
  find('#reading-width-output').textContent = settings.readingWidth + ' px';
  find('#paper-input').checked = settings.paperTexture !== false;
  find('#opacity-input').value = settings.opacity * 100;
  find('#opacity-output').textContent = Math.round(settings.opacity * 100) + '%';
  find('#sync-input').checked = settings.syncScroll;
  find('#restore-reading-input').checked = settings.restoreReadingPosition === true;
  find('#search-results-input').checked = settings.searchResults === true;
  find('#ctrl-wheel-input').checked = settings.ctrlWheelZoom !== false;
  sourceLivePreview?.refresh();
  find('#compress-input').checked = settings.compress;
  find('#embed-images-input').checked = settings.embedImages === true;
  const palette = codePalette(codeColorScope, settings.codeColors || {});
  for (const input of document.querySelectorAll('[data-code-color]')) input.value = palette[input.dataset.codeColor];
  appearance?.apply();
  applySidebarWidths();
  sourceEditor.refresh();
  richEditor.refresh();
  workbench?.appearanceChanged({ mode: appearance?.mode() || document.documentElement.dataset.uiMode });
  searchExport.renderSearchResults();
  scrollSync?.refresh();
  scheduleOutlineFollow();
  if (persist) call('settings', settings).catch(showError);
  phaseTwo?.refresh();
  workbench?.refresh();
}

function findWorkspaceNote(note) {
  return [...workspace.entries.values()].find(entry => entry.id === note.id || entry.info.path?.toLowerCase() === note.path?.toLowerCase());
}

async function updateNoteProperties(noteId, patch) {
  const note = vaultGraph.nodeMap.get(noteId);
  if (!note?.exists) throw new Error('目标笔记不存在。');
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush();
  const entry = findWorkspaceNote(note);
  if (entry && entry.id !== recoveryDocumentId && (entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty)) throw new Error('该笔记有未保存修改，请打开并保存后再更新状态。');
  if (entry?.id === recoveryDocumentId) {
    const next = updateFrontMatterProperties(documentSession.source, patch);
    changeDocument(minimalChange(documentSession.source, next), 'command');
    richEditor.flush();
    if (!await save()) throw new Error('属性尚未保存，当前编辑内容已保留。');
    return;
  }
  const expectedSource = note.source;
  const next = updateFrontMatterProperties(expectedSource, patch);
  vaultMutationBusy = true;
  try {
    const result = await call('updateVaultNoteSource', { noteId: note.id, path: note.path, relativePath: note.relativePath, expectedSource, source: next });
    if (result.vault) vaultState = result.vault;
    else vaultState.notes.find(item => item.id === note.id).source = next;
    if (entry?.state) {
      entry.state.session.replace(minimalChange(entry.state.session.source, next));
      entry.state.savedRevision = entry.state.session.revision; entry.state.info.hash = result.hash;
      entry.dirty = false; entry.rendered = null;
    } else if (entry) { entry.stored = false; entry.rendered = null; }
    rebuildVaultGraph();
    toast(desktop ? '属性已保存到 Markdown' : '属性已保存到浏览器副本');
  } finally { vaultMutationBusy = false; }
}

async function updatePluginProperties(noteId, version, patch) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作');
  richEditor.flush();
  const note = vaultGraph.nodeMap.get(noteId); if (!note?.exists) throw new Error('笔记已不存在');
  const entry = findWorkspaceNote(note);
  const modified = () => entry && (entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty);
  if (modified()) throw new Error('笔记有未保存修改，请先保存后再更新状态');
  const source = note.source; const actual = await digest(source);
  if (actual !== version || note.source !== source || modified()) throw new Error('笔记版本已变化，请刷新视图后重试');
  await updateNoteProperties(noteId, patch);
  await rebuildVaultGraph();
  const saved = vaultState.notes.find(item => item.id === noteId);
  return { id: noteId, version: await digest(saved?.source || ''), saved: true };
}

async function writePluginNote(noteId, version, source) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作');
  richEditor.flush(); captureDocumentState();
  const note = vaultState.notes.find(note => note.id === noteId); if (!note) throw new Error('笔记不存在');
  const entry = findWorkspaceNote(note);
  const modified = () => entry && (entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty);
  const expectedSource = note.source;
  if (modified() || await digest(expectedSource) !== version || note.source !== expectedSource || modified()) throw new Error('笔记版本已变化或含未保存修改');
  vaultMutationBusy = true; find('#workspace').inert = true;
  try {
    if (entry?.id === recoveryDocumentId) {
      changeDocument(minimalChange(documentSession.source, source), 'command'); richEditor.flush();
      if (!await save()) throw new Error('笔记尚未保存，编辑内容已保留');
    } else {
      const result = await call('updateVaultNoteSource', { noteId, path: note.path, relativePath: note.relativePath, expectedSource, source });
      if (result.vault) vaultState = result.vault;
      if (entry?.state) { entry.state.session.replace(minimalChange(entry.state.session.source, source)); entry.state.savedRevision = entry.state.session.revision; entry.state.info.hash = result.hash; entry.dirty = false; entry.rendered = null; }
      else if (entry) { entry.stored = false; entry.rendered = null; }
    }
    await rebuildVaultGraph(); return { id: noteId, version: await digest(vaultState.notes.find(note => note.id === noteId)?.source ?? source), saved: true };
  } finally { vaultMutationBusy = false; find('#workspace').inert = closingWorkspace; }
}

async function createPluginNote(title, options = {}) {
  if (!options.background && !options.overwrite) return createAndOpenVaultNote(title, options.folder || '', options.source || '');
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前操作');
  vaultMutationBusy = true;
  let result;
  try {
    const exclusive = options.overwrite ? false : (options.exclusive ?? true);
    result = await call('createVaultNote', { title, ...options, background: true, exclusive, overwrite: Boolean(options.overwrite) });
    if (!result?.note || !result.vault) throw new Error('未收到已保存的笔记结果');
    vaultState = result.vault; await rebuildVaultGraph();
  } finally { vaultMutationBusy = false; }
  if (!options.background && result?.note?.id) {
    await openVaultNoteById(result.note.id);
  }
  return result.note;
}

async function createVaultFolderAndReveal(folderPath = '') {
  const cleaned = String(folderPath || '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('目录名称无效，不能包含 . 或 .. 路径段');
  }
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  vaultMutationBusy = true;
  try {
    const res = await call('createVaultFolder', { folder: cleaned });
    if (res?.vault) vaultState = res.vault;
    const vaultKey = vaultState.vaultId || vaultState.vaultPath;
    const collapsed = new Set(settings.vaultTreeCollapsed?.[vaultKey] || []);
    const parts = cleaned.split('/');
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      collapsed.delete(prefix);
    }
    settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: [...collapsed] };
    void call('settings', settings).catch(showError);
    vaultTree.invalidateSidebarSignature();
    await rebuildVaultGraph();
    vaultTree.renderVaultSidebar();
    toast(`已创建目录：${res?.folder || cleaned}`);
    return res?.folder || cleaned;
  } finally {
    vaultMutationBusy = false;
  }
}

async function revealVaultItemInExplorer({ path = '', relativePath = '', isFolder = false } = {}) {
  const res = await call('revealVaultItem', { path, relativePath, isFolder });
  const targetLabel = relativePath || (isFolder ? (vaultState.vaultName || '知识库根目录') : (documentInfo.name || '当前笔记'));
  toast(desktop ? `已在本地文件夹中定位：${targetLabel}` : `已定位知识库路径：${res?.fullPath || targetLabel}`);
  return res;
}

async function executeVaultDeletePlan(plan) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush(); captureDocumentState();
  const deletedSet = new Set((plan.deletedNotes || []).map(n => n.noteId));
  if (!plan.backgroundOnly) {
    for (const entry of workspace.entries.values()) {
      const isDirty = entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty;
      if (isDirty && !deletedSet.has(entry.id) && !deletedSet.has(entry.info?.noteId)) {
        throw new Error('其他已打开笔记仍有未保存修改，请先保存后再执行删除。');
      }
    }
  }
  vaultMutationBusy = true; find('#workspace').inert = true;
  let result;
  try {
    await recoveryWriter?.flush();
    clearTimeout(statusTimer);
    if (deletedSet.has(activeNoteIdentity) || deletedSet.has(recoveryDocumentId)) {
      savedRevision = documentSession.revision;
      if (workspace.active) workspace.active.dirty = false;
      await call('state', { name: documentInfo.name, dirty: false }).catch(() => {});
    }
    result = await call('deleteVaultItems', plan);
    if (!result?.vault) throw new Error('删除操作未返回更新后的知识库状态。');
    recoveryWriter?.reset();
    const invalidated = new Set([
      ...(result.invalidatedIds || []),
      ...deletedSet,
      ...(plan.updates || []).map(u => u.noteId),
    ]);
    const activeWasInvalidated = !recoveryDocumentId || invalidated.has(recoveryDocumentId) || invalidated.has(activeNoteIdentity);
    for (const id of invalidated) workspace.remove(id);
    for (const entry of [...workspace.entries.values()]) {
      if (deletedSet.has(entry.info?.noteId)) workspace.remove(entry.id);
    }
    if (!plan.backgroundOnly || activeWasInvalidated) {
      workspace.activeId = null; activeNoteIdentity = null; recoveryDocumentId = null; selectDocument(null);
      documentSession = new DocumentSession(); savedRevision = 0;
      documentInfo = { name: '', path: null, hash: null };
    }
    vaultState = result.vault;
    result.__preserveActive = Boolean(plan.backgroundOnly && !activeWasInvalidated);
  } finally {
    vaultMutationBusy = false; find('#workspace').inert = false;
  }
  if (result?.document && !result.__preserveActive) {
    await addOpenedDocuments({ documents: [result.document] }, false, true);
  }
  vaultTree.invalidateSidebarSignature();
  await rebuildVaultGraph();
  vaultTree.renderVaultSidebar();
  docking.renderTopDewdropTabs();
  toast(`已删除 ${plan.deletedNotes.length} 篇笔记${plan.cleanedReferenceCount ? `，并同步清理 ${plan.cleanedReferenceCount} 处引用` : ''}`);
  return result;
}

async function renameNote(noteId, newTitle, updateLinks) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush(); captureDocumentState();
  if ([...workspace.entries.values()].some(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty)) throw new Error('请先保存所有涉及的笔记，再执行重命名；当前修改未丢弃。');
  const plan = planVaultRename(vaultState.notes, noteId, newTitle, updateLinks);
  const previous = { name: documentInfo.name, path: documentInfo.path };
  vaultMutationBusy = true; find('#workspace').inert = true;
  let result;
  try {
    await recoveryWriter?.flush();
    clearTimeout(statusTimer);
    result = await call('renameVaultNote', plan);
    if (!result?.vault || !result.document) throw new Error('重命名未返回已保存结果。');
    recoveryWriter?.reset();
    const invalidated = new Set(result.invalidatedIds || plan.updates.map(update => update.noteId));
    for (const id of invalidated) workspace.remove(id);
    recoveryDocumentId = null; selectDocument(null);
    documentSession = new DocumentSession(); savedRevision = 0;
    documentInfo = { name: '', path: null, hash: null };
    vaultState = result.vault;
  } finally { vaultMutationBusy = false; find('#workspace').inert = false; }
  if (!await addOpenedDocuments({ documents: [result.document] })) throw new Error('文件已重命名，但重新打开未完成，请从知识库打开。');
  toast('已重命名 ' + previous.name + '，更新 ' + (result.rewrittenLinks ?? plan.rewrittenLinks) + ' 处双链');
}

async function moveNoteToFolder(noteId, targetFolder) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush(); captureDocumentState();
  if ([...workspace.entries.values()].some(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty)) {
    throw new Error('请先保存所有涉及的笔记，再执行移动；当前修改未丢弃。');
  }
  const plan = planVaultMove(vaultState.notes, noteId, targetFolder, true);
  vaultMutationBusy = true; find('#workspace').inert = true;
  let result;
  try {
    await recoveryWriter?.flush();
    clearTimeout(statusTimer);
    result = await call('moveVaultNote', plan);
    if (!result?.vault || !result.document) throw new Error('移动操作未返回已保存结果。');
    recoveryWriter?.reset();
    const invalidated = new Set(result.invalidatedIds || plan.updates.map(update => update.noteId));
    for (const id of invalidated) workspace.remove(id);
    recoveryDocumentId = null; selectDocument(null);
    documentSession = new DocumentSession(); savedRevision = 0;
    documentInfo = { name: '', path: null, hash: null };
    vaultState = result.vault;
    const vaultKey = vaultState.vaultId || vaultState.vaultPath;
    const collapsed = new Set(settings.vaultTreeCollapsed?.[vaultKey] || []);
    const parts = String(plan.targetFolder || '').split('/').filter(Boolean);
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      collapsed.delete(prefix);
    }
    settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: [...collapsed] };
    void call('settings', settings).catch(showError);
  } finally {
    vaultMutationBusy = false; find('#workspace').inert = false;
  }
  if (!await addOpenedDocuments({ documents: [result.document] })) throw new Error('笔记已移动，但重新打开未完成，请从知识库打开。');
  vaultTree.invalidateSidebarSignature();
  await rebuildVaultGraph();
  vaultTree.renderVaultSidebar();
  toast(`已移动至「${plan.targetFolder || '/'}」${plan.rewrittenLinks ? `，并同步更新 ${plan.rewrittenLinks} 处路径双链` : ''}`);
  return result;
}

async function batchUpdateVaultNotes(noteIds = [], { addTag = '', removeTag = '', status = '' } = {}) {
  const ids = [...new Set(noteIds)].filter(Boolean);
  if (!ids.length) return;
  for (const id of ids) {
    const note = vaultGraph?.nodeMap.get(id);
    if (!note?.exists) continue;
    const patch = {};
    if (addTag || removeTag) {
      patch.tags = computeBatchTagPatch(note.tags || [], { addTag, removeTag });
    }
    if (status) {
      patch.status = status;
    }
    if (Object.keys(patch).length) {
      await updateNoteProperties(id, patch);
    }
  }
  await rebuildVaultGraph();
  vaultTree.invalidateSidebarSignature();
  vaultTree.renderVaultSidebar();
  toast(`已对 ${ids.length} 篇笔记完成批量属性更新`);
}

async function batchMoveVaultNotesToFolder(noteIds = [], targetFolder = '') {
  const ids = [...new Set(noteIds)].filter(Boolean);
  if (!ids.length) return;
  let totalRewritten = 0;
  for (const id of ids) {
    const note = vaultState.notes.find(n => n.id === id);
    if (!note) continue;
    const currentFolder = note.relativePath.includes('/') ? note.relativePath.split('/').slice(0, -1).join('/') : '';
    const cleanTarget = String(targetFolder || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    if (currentFolder.toLowerCase() === cleanTarget.toLowerCase()) continue;
    const res = await moveNoteToFolder(id, cleanTarget);
    totalRewritten += Number(res?.rewrittenLinks || 0);
  }
  toast(`已批量移动 ${ids.length} 篇笔记至「${targetFolder || '/'}」${totalRewritten ? `，并更新 ${totalRewritten} 处路径双链` : ''}`);
}
window.__inkloomBatchMoveNotesToFolder = (noteIds, targetFolder) => batchMoveVaultNotesToFolder(noteIds, targetFolder);

async function moveFolderToTarget({
  sourceFolder = '',
  targetParentFolder = '',
  newFolderName = '',
  targetFolderPath = '',
} = {}) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush(); captureDocumentState();
  if ([...workspace.entries.values()].some(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty)) {
    throw new Error('请先保存所有未保存笔记，再执行目录重命名或移动；当前修改未丢弃。');
  }
  const plan = planVaultFolderMove(vaultState.notes, {
    sourceFolder,
    targetParentFolder,
    newFolderName,
    targetFolderPath,
    knownFolders: vaultState.folders || [],
    autoUpdateLinks: true,
  });
  vaultMutationBusy = true; find('#workspace').inert = true;
  let result;
  try {
    await recoveryWriter?.flush();
    clearTimeout(statusTimer);
    result = await call('moveVaultFolder', plan);
    if (!result?.vault) throw new Error('目录移动未返回已保存结果。');
    recoveryWriter?.reset();
    const invalidated = new Set(result.invalidatedIds || [
      ...plan.movedNotes.map(m => m.noteId),
      ...plan.updates.map(u => u.noteId),
    ]);
    for (const id of invalidated) workspace.remove(id);
    if (result.document) {
      recoveryDocumentId = null; selectDocument(null);
      documentSession = new DocumentSession(); savedRevision = 0;
      documentInfo = { name: '', path: null, hash: null };
    }
    vaultState = result.vault;
    const vaultKey = vaultState.vaultId || vaultState.vaultPath;
    const srcLower = plan.sourceFolder.toLowerCase();
    const nextCollapsed = new Set();
    for (const c of (settings.vaultTreeCollapsed?.[vaultKey] || [])) {
      const cl = String(c || '').toLowerCase();
      if (cl === srcLower) continue;
      if (cl.startsWith(srcLower + '/')) {
        nextCollapsed.add(`${plan.newFolderPath}/${c.slice(plan.sourceFolder.length + 1)}`);
      } else {
        nextCollapsed.add(c);
      }
    }
    const parts = String(plan.newFolderPath || '').split('/').filter(Boolean);
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      nextCollapsed.delete(prefix);
    }
    settings.vaultTreeCollapsed = { ...settings.vaultTreeCollapsed, [vaultKey]: [...nextCollapsed] };
    void call('settings', settings).catch(showError);
  } finally {
    vaultMutationBusy = false; find('#workspace').inert = false;
  }
  if (result?.document) {
    await addOpenedDocuments({ documents: [result.document] }, false, true);
  }
  vaultTree.invalidateSidebarSignature();
  await rebuildVaultGraph();
  vaultTree.renderVaultSidebar();
  toast(`已将目录「${plan.sourceFolder}」更新为「${plan.newFolderPath}」（移动 ${plan.movedNotes.length} 篇笔记${plan.rewrittenLinks ? ` · 更新 ${plan.rewrittenLinks} 处路径双链` : ''}）`);
  return result;
}

function requireCleanWorkspace() {
  richEditor.flush(); captureDocumentState();
  if ([...workspace.entries.values()].some(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty)) throw new Error('有未保存笔记，请先保存或关闭后操作。');
}

async function adoptVaultWorkspace(result) {
  const ids = result.invalidatedIds || [...workspace.entries.keys()];
  workspace.activeId = null; recoveryDocumentId = null; activeNoteIdentity = null; documentInfo = { name: '', path: null, hash: null };
  selectDocument(null); recoveryWriter?.reset(); clearTimeout(statusTimer); clearTimeout(outlineTimer);
  for (const id of ids) workspace.remove(id);
  documentSession = new DocumentSession(); savedRevision = 0; vaultState = result.vault;
  if (result.openingWarning) vaultState.warnings = [...(vaultState.warnings || []), result.openingWarning];
  vaultIndex.dispose(); vaultGraph = null; vaultTree.invalidateSidebarSignature(); workbench?.closeView();
  sourceEditor.setText(''); richEditor.load('', richEditor.parsed);
  if (result.document && !await addOpenedDocuments({ documents: [result.document] }, false, true)) throw new Error('知识库已切换，但文档打开失败，请从导航重新打开。');
  await rebuildVaultGraph(); showVaultWarnings();
}

async function openManagedVault(path) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  requireCleanWorkspace(); vaultMutationBusy = true; find('#workspace').inert = true;
  try {
    await readingTracker.flush().catch(() => {}); await recoveryWriter?.flush(); requireCleanWorkspace();
    const result = await call('openVault', path ? { path } : {}); if (!result) return false;
    if (result.vault) await adoptVaultWorkspace(result);
    else {
      const ids = [...workspace.entries.keys()]; await call('closeDocuments', { ids, discard: false });
      const first = result.notes[0]; const opened = first ? await call('openVaultNote', { noteId: first.id, path: first.path, relativePath: first.relativePath }) : { documents: [await call('new')] };
      await adoptVaultWorkspace({ vault: result, document: opened.documents[0], invalidatedIds: ids });
    }
    toast(`已加载知识库：${vaultState.vaultName}`); return true;
  } finally { vaultMutationBusy = false; find('#workspace').inert = closingWorkspace; }
}

async function restoreManagedRecovery(id, token) {
  if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  requireCleanWorkspace(); vaultMutationBusy = true; find('#workspace').inert = true;
  try { await readingTracker.flush().catch(() => {}); await recoveryWriter?.flush(); requireCleanWorkspace(); const result = await call('restoreVaultRecovery', { id, token }); await adoptVaultWorkspace(result); toast('已恢复改名前版本，备份保留'); }
  finally { vaultMutationBusy = false; find('#workspace').inert = closingWorkspace; }
}

async function save(saveAs = false) {
  if (saving) return false;
  if (!saveAs && workspace.active?.externalConflict) { showError(new Error('磁盘版本已变化，未覆盖。请使用“另存为”保留当前内容后再核对。')); return false; }
  saving = true;
  updateStatus();
  let revision = documentSession.revision;
  const previousInert = find('#workspace').inert;
  try {
    await readingTracker.flush().catch(() => {});
    await recoveryWriter?.flush().catch(() => {});
    richEditor.flush();
    if (settings.smartWikiLinkMode === 'auto' && vaultGraph && vaultGraph.nodeMap.get(activeNoteIdentity)?.metadata?.category !== 'whiteboard') {
      const autoCandidates = discoverSmartWikiLinks(
        vaultGraph.notes || [],
        { id: activeNoteIdentity, title: documentInfo.name, source: documentSession.source },
        { engine: settings.smartWikiLinkEngine || 'offline-cosine', minScore: 0.45, llmConfirmedTargets: rightContext.getSmartWikiLinkLlmConfirmed() },
      );
      const autoApplied = applySmartWikiLinks(documentSession.source, autoCandidates, { minScore: 0.45 });
      if (autoApplied.appliedCount > 0) {
        changeDocument(minimalChange(documentSession.source, autoApplied.source), 'command');
        richEditor.flush();
      }
    }
    revision = documentSession.revision;
    const savingSession = documentSession;
    let text = documentSession.source;
    let annotations = annotationPayload();
    let prepared;
    let relocated;
    const resources = [];
    richEditor.parsed.doc.descendants(node => { if (node.type.name === 'image' && !isImagePlaceholder(node.attrs.src)) resources.push(node.attrs.src); });
    if (settings.embedImages) {
      embeddingSave = true; find('#workspace').inert = true;
      const { embedDocumentImages } = await import('../../vendor/inklet/app/src/embedded-images.js');
      const { prepareEmbeddedAsset } = await import('../../vendor/inklet/app/src/export-document.js');
      prepared = await embedDocumentImages(text, { readAsset: path => call('readAsset', { path }), convertAsset: prepareEmbeddedAsset, allowMissingImages: true });
      if (prepared.issues.length) {
        const dialog = find('#save-images-dialog'); const list = find('#save-image-issues'); list.replaceChildren();
        for (const issue of prepared.issues) { const item = document.createElement('li'); item.textContent = issue.displayPath + '；' + issue.message; list.append(item); }
        dialog.returnValue = '';
        const confirmed = new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'save'), { once: true })); dialog.showModal();
        if (!await confirmed) return false;
      }
      if (documentSession !== savingSession || revision !== documentSession.revision) throw new Error('内嵌处理期间笔记已变化，未写入旧结果。');
      text = prepared.source;
      if (prepared.changes.length) {
        relocated = restoreHighlights(text, serializeHighlights(documentSession.source, documentSession.highlights)); relocated.unresolved.push(...documentSession.unresolved);
        annotations = { version: 1, marks: [...serializeHighlights(text, relocated.highlights), ...relocated.unresolved] };
      }
    }
    const result = await call('save', { text, name: documentInfo.name, hash: documentInfo.hash, annotations, resources: prepared ? [] : resources, saveAs });
    if (!result) return false;
    if (prepared?.changes.length) {
      documentSession.replaceBatch(prepared.changes, relocated); revision = documentSession.revision;
      sourceEditor.setText(documentSession.source); richEditor.load(documentSession.source);
      searchExport.postDocumentToSearchWorker(documentSession.source, revision);
    }
    documentInfo = { ...documentInfo, ...result };
    savedRevision = revision;
    if (workspace.active) {
      workspace.active.info = { ...workspace.active.info, ...documentInfo };
      if (workspace.active.state) workspace.active.state.info = { ...workspace.active.state.info, ...documentInfo };
      workspace.active.externalConflict = false;
    }
    clearTimeout(outlineTimer);
    syncActiveNoteIntoVault();
    await rebuildVaultGraph();
    recoveryWriter?.reset();
    toast(desktop ? '已保存到本地知识库' : '已保存到浏览器副本');
    return true;
  } catch (error) {
    showError(error);
    return false;
  } finally {
    saving = false;
    embeddingSave = false; find('#workspace').inert = previousInert;
    updateStatus();
  }
}

async function discardActiveNoteChanges() {
  if (!dirty()) return false;
  richEditor.flush();
  const savedSource = noteSavedBaselineById.get(activeNoteIdentity) ?? vaultState.notes.find(n => n.id === activeNoteIdentity)?.source ?? documentSession.source;
  const before = documentSession.source;
  if (before !== savedSource) {
    documentSession.replace(minimalChange(before, savedSource));
    sourceEditor.setText(savedSource);
    richEditor.load(savedSource);
    searchExport.postDocumentToSearchWorker(savedSource, documentSession.revision);
  }
  savedRevision = documentSession.revision;
  if (workspace.active?.state) {
    workspace.active.state.savedRevision = savedRevision;
    workspace.active.dirty = false;
  }
  recoveryWriter?.reset();
  syncActiveNoteIntoVault();
  updateStatus();
  updateNavigation();
  await rebuildVaultGraph();
  toast('已放弃未保存修改，恢复至已保存版本');
  return true;
}

async function closeActiveNoteTab() {
  if (workspaceBusy || saving || vaultMutationBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作。');
  richEditor.flush(); captureDocumentState();
  const closingEntry = workspace.active; if (!closingEntry) return;
  const nextEntry = workspaceEntries().find(entry => entry.id !== closingEntry.id);
  const finishClose = async () => {
    if (nextEntry) { if (!await switchDocument(nextEntry.id, false, true)) throw new Error('切换笔记未完成，页签已保留。'); }
    else if (!await addOpenedDocuments({ documents: [await call('new')] })) throw new Error('新建空白页签未完成，原页签已保留。');
    await call('closeDocuments', { ids: [closingEntry.id], discard: false });
    workspace.remove(closingEntry.id); updateNavigation(); docking.renderTopDewdropTabs();
  };
  if (!dirty()) {
    await finishClose();
    return;
  }
  const dialog = find('#edit-dialog');
  vaultTree.resetEditDialogFooter('保存并关闭页签');
  find('#edit-title').textContent = '关闭或还原未保存笔记';
  find('#edit-content').replaceChildren();
  const desc = document.createElement('p');
  desc.textContent = `当前笔记《${documentInfo.name}》有未保存的修改，参考 Obsidian 页签保护机制，请选择操作方式：`;
  find('#edit-content').append(desc);
  const discardBtn = find('#edit-discard-btn');
  if (discardBtn) {
    discardBtn.hidden = false;
    discardBtn.textContent = '不保存并放弃修改';
    discardBtn.onclick = async () => {
      dialog.close();
      await discardActiveNoteChanges();
      await finishClose();
    };
  }
  vaultTree.setDialogApply(async () => {
    if (!await save()) throw new Error('保存未完成，当前页签已保留。');
    await finishClose();
  });
  dialog.showModal();
}

function insert(text, replace = true) {
  richEditor.flush();
  const bodyStart = parseFrontMatter(documentSession.source).bodyFrom || 0;
  const from = selection.from === 0 && bodyStart > 0 ? documentSession.source.length : Math.max(bodyStart, selection.from);
  const to = replace ? Math.max(from, selection.to) : from;
  changeDocument({ from, to, insert: text }, 'command');
  selection = { from: from + text.length, to: from + text.length };
  richEditor.flush();
  if (activePane === 'source') { sourceEditor.reveal(selection.from); sourceEditor.focus(); }
  else { richEditor.reveal(selection.from); richEditor.focus(); }
}

function format(actionName) {
  if (activePane === 'rich' && richEditor.format(actionName)) return;
  const selected = documentSession.source.slice(selection.from, selection.to);
  const wrappers = { bold: '**', italic: '*', strike: '~~', code: '`' };
  if (wrappers[actionName]) { insert(wrappers[actionName] + (selected || '文字') + wrappers[actionName]); return; }
  const prefixes = { heading: '## ', bullet: '- ', ordered: '1. ', quote: '> ' };
  if (prefixes[actionName]) {
    const start = documentSession.source.lastIndexOf('\n', selection.from - 1) + 1;
    const endIndex = documentSession.source.indexOf('\n', selection.to);
    const end = endIndex < 0 ? documentSession.source.length : endIndex;
    changeDocument({ from: start, to: end, insert: documentSession.source.slice(start, end).split('\n').map(line => prefixes[actionName] + line).join('\n') }, 'command');
  }
}

async function action(name) {
  if (name === 'read-aloud' || name === 'speak-selection') {
    find('#note-tools-menu').open = false;
    find('#selection-tools').hidden = true;
    await speechReader?.start(name === 'speak-selection' ? 'selection' : 'document');
    return;
  }
  if (embeddingSave || workspaceBusy || closingWorkspace || vaultMutationBusy) return;
  if (name === 'quick-switcher') { docking.openQuickSwitcher(); return; }
  if (name === 'open-vault-doctor-hub') {
    window.__inkloomPendingSubTab = { viewId: 'ai-assistant:ai-view', subKey: 'doctor' };
    await workbench?.openViewById('ai-assistant:ai-view');
    window.dispatchEvent(new CustomEvent('inkloom:ai-switch-tab', { detail: 'doctor' }));
    return;
  }
  if (name === 'open-kiwi-lint') {
    window.__inkloomPendingSubTab = { viewId: 'ai-assistant:ai-view', subKey: 'compiler' };
    await workbench?.openViewById('ai-assistant:ai-view');
    window.dispatchEvent(new CustomEvent('inkloom:ai-switch-tab', { detail: 'compiler' }));
    window.dispatchEvent(new CustomEvent('inkloom:kiwi-open-lint'));
    return;
  }
  if (name === 'source-live-preview') {
    settings.sourceLivePreview = settings.sourceLivePreview === false;
    applySettings();
    toast(settings.sourceLivePreview ? '已开启源码栏双链与任务轻量预览' : '已切换源码栏为纯原始 Markdown 显示');
    return;
  }
  if (name === 'quick-append') { docking.openQuickAppendDialog(); return; }
  if (name === 'web-clipper') { await lazyDialogs.openWebClipperDialog(); return; }
  if (name === 'yaml-schema-normalizer') { await lazyDialogs.openYamlSchemaDialog(); return; }
  if (name === 'asset-manager') { await lazyDialogs.openAssetManagerDialog(); return; }
  if (name === 'vault-archive') { await lazyDialogs.openVaultArchiveDialog(); return; }
  if (name === 'release-upgrader') { await lazyDialogs.openReleaseUpgraderDialog(); return; }
  if (name === 'embed-inspector') { await lazyDialogs.openEmbedInspectorDialog('note'); return; }
  if (name === 'vault-search-replace') { await lazyDialogs.openVaultReplaceDialog(); return; }
  if (name === 'onenote-import') { await lazyDialogs.openOneNoteComDialog(); return; }
  if (name === 'discard-draft') { await discardActiveNoteChanges(); return; }
  if (name === 'close-active-tab') { await closeActiveNoteTab(); return; }
  if (name === 'slide-present') { await lazyDialogs.openSlidePresenter(); return; }
  if (name === 'mindmap-present') { await lazyDialogs.openMindmapPresenter({ mode: 'note' }); return; }
  if (name === 'share-card') { await lazyDialogs.openShareCardDialog({ fromSelection: false }); return; }
  if (name === 'share-selection-card') { await lazyDialogs.openShareCardDialog({ fromSelection: true }); return; }
  if (name === 'vault-expand-deep') { vaultTree.applyFolderTreeRecursiveAction(vaultTree.getSelectedTreeFolderPath() || '', 'expand-all', true); return; }
  if (name === 'vault-collapse-all') { vaultTree.applyFolderTreeRecursiveAction(vaultTree.getSelectedTreeFolderPath() || '', 'collapse-all', true); return; }
  if (name === 'note-version-diff') { await lazyDialogs.openNoteDiffDialog(); return; }
  if (name === 'open-in-new-window') { await docking.openTargetInSecondaryWindow({ targetType: 'note' }); return; }
  if (name === 'manage-multi-windows') { await lazyDialogs.openMultiWindowDialog(); return; }
  if (name === 'toggle-pomodoro') { inlineCopilot.togglePomodoroTimer(); return; }
  if (await inlineCopilot.handleTableOrCodeAction(name)) return;
  if (name === 'formatting-toolbar') { settings.formattingToolbar = !settings.formattingToolbar; applySettings(); return; }
  if (name === 'vault-refresh') { await refreshExternalVault(true); return; }
  if (name === 'vault-manage') { find('#settings-dialog').showModal(); await phaseTwo?.openVaultManager(); return; }
  if (name === 'toggle-reference-pane') { referencePane.toggleReferencePane(); return; }
  if (name === 'toggle-global-graph') { toggleGlobalGraph(); return; }
  if (name === 'toggle-context-sidebar') { toggleSidebar('right'); return; }
  if (name === 'sidebar') { toggleSidebar('left'); return; }
  if (name === 'toggle-backlinks-drawer') { rightContext.toggleBacklinksDrawer(); return; }
  if (name === 'toggle-star') {
    const res = await call('toggleVaultStar', { noteId: activeNoteIdentity, path: documentInfo.path });
    if (res?.vault) vaultState = res.vault;
    else {
      const target = vaultState.notes.find(n => n.id === activeNoteIdentity);
      if (target) target.starred = !target.starred;
    }
    rebuildVaultGraph();
    return;
  }
  if (name === 'daily-note') {
    if (dirty() && !await save()) return;
    const res = await call('openDailyNote', { date: localDate() });
    if (res?.vault) vaultState = res.vault;
    if (res?.document) await addOpenedDocuments({ documents: [res.document] });
    workbench?.closeView();
    toast('已打开今日手记');
    return;
  }
  if (name === 'periodic-weekly' || name === 'periodic-monthly' || name === 'periodic-quarterly') {
    const periodKind = name.slice('periodic-'.length);
    await docking.openOrCreatePeriodicNote(periodKind);
    return;
  }
  if (name === 'vault-open') {
    await openManagedVault();
    return;
  }
  if (name === 'vault-new-note' || name === 'new') {
    vaultTree.openNewNoteDialog('');
    return;
  }
  if (name === 'vault-new-folder') {
    const activeFolder = vaultGraph?.nodeMap.get(activeNoteIdentity)?.folder || '';
    vaultTree.openNewFolderDialog(activeFolder && activeFolder !== '根目录' && activeFolder !== '待建节点' ? activeFolder : '');
    return;
  }
  if (name === 'vault-reveal-active') {
    const activeNote = vaultGraph?.nodeMap.get(activeNoteIdentity);
    await revealVaultItemInExplorer({
      path: activeNote?.path || documentInfo.path || '',
      relativePath: activeNote?.relativePath || documentInfo.relativePath || '',
      isFolder: false,
    });
    return;
  }
  if (name === 'vault-delete-note') {
    if (!activeNoteIdentity) throw new Error('当前没有选中的知识库笔记');
    vaultTree.openDeleteVaultDialog({ noteId: activeNoteIdentity });
    return;
  }
  if (name === 'collect-research-excerpt') {
    if (!activeNoteIdentity || selection.to <= selection.from) throw new Error('请在已保存的知识库笔记中选择正文');
    richEditor.flush(); const note = vaultGraph.nodeMap.get(activeNoteIdentity); noteReference(note.relativePath); const text = documentSession.source.slice(selection.from, selection.to); if (text.length > 20000) throw new Error('摘录超过 20000 字符');
    const anchored = ensureBlockReference(documentSession.source, selection.from, 'block-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12));
    if (anchored.changed) changeDocument(minimalChange(documentSession.source, anchored.source), 'command');
    if (!await save() || activeNoteIdentity !== note.id) throw new Error('来源位置尚未保存，未创建摘录');
    const source = excerptNote({ title: note.title + ' · 摘录', sourceTitle: note.title, relativePath: note.relativePath, blockId: anchored.id, text });
    await createPluginNote('摘录 ' + crypto.randomUUID(), { folder: 'excerpts', source, background: true }); toast('摘录已保存到研究资料'); return;
  }
  if (name === 'copy-block-reference') {
    if (!activeNoteIdentity) throw new Error('请先将笔记保存到知识库');
    richEditor.flush(); const note = vaultGraph.nodeMap.get(activeNoteIdentity); noteReference(note.relativePath);
    const anchored = ensureBlockReference(documentSession.source, selection.from, 'block-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12));
    if (anchored.changed) changeDocument(minimalChange(documentSession.source, anchored.source), 'command');
    const reference = noteReference(note.relativePath, anchored.id);
    await navigator.clipboard.writeText(reference); toast('已复制块引用'); return;
  }
  if (name === 'insert-wikilink') {
    const defaultTarget = vaultGraph?.notes.find(n => n.id !== activeNoteIdentity)?.cleanTitle || '00-墨图导览与万象星图';
    vaultTree.openCodeDialog('wikilink', defaultTarget, val => {
      const trimmed = val.trim();
      if (trimmed) insert(`[[${trimmed}]]`);
    });
    return;
  }
  if (name === 'reading-start' || name === 'reading-return') {
    await readingTracker.flush().catch(() => {});
    if (name === 'reading-return' && !readingTracker.previous) return;
    await moveToReadingPosition(name === 'reading-start' ? null : readingTracker.previous);
    return;
  }
  if (await searchExport.handleDiagramAction(name)) return;
  if (name === 'open') {
    const opened = await call('open');
    if (opened) await addOpenedDocuments(opened);
    return;
  }
  if (name === 'save') return save();
  if (name === 'save-as') return save(true);
  if (name === 'undo' || name === 'redo') return history(name);
  if (['source', 'rich', 'focus', 'typewriter'].includes(name)) {
    settings[name] = !settings[name];
    applySettings();
    return;
  }
  if (name === 'settings' || name === 'open-settings') { applySettings(false); find('#settings-dialog').showModal(); phaseTwo?.refreshManagement(); return; }
  if (name === 'open-guide') { userGuide?.open(); return; }
  if (name === 'about') { find('#about-dialog').showModal(); return; }
  if (name === 'shortcuts') { shellInteraction.renderShortcuts(settings.shortcuts); find('#shortcuts-dialog').showModal(); return; }
  if (name === 'shortcuts-reset') { shellInteraction.renderShortcuts({}); return; }
  if (name === 'code-colors-reset') {
    settings.codeColors = { ...settings.codeColors };
    delete settings.codeColors[codeColorScope];
    applySettings();
    return;
  }
  if (name === 'unify-theme') { settings.leftTheme = settings.rightTheme; applySettings(); return; }
  if (name === 'zoom-in' || name === 'zoom-out') {
    settings.fontSize = Math.max(14, Math.min(24, settings.fontSize + (name === 'zoom-in' ? 1 : -1)));
    applySettings();
    return;
  }
  if (name === 'search') return searchExport.toggleSearch(true);
  if (name === 'search-close') return searchExport.toggleSearch(false);
  if (name === 'next' || name === 'previous') return searchExport.nextMatch(name === 'next' ? 1 : -1);
  if (name === 'replace') return searchExport.replaceCurrent();
  if (name === 'replace-all') return searchExport.replaceAll();
  if (name === 'clear-highlight') return paint(null);
  if (name === 'edit-close') { find('#edit-dialog').close(); return; }
  if (name === 'image') { find('#image-input').click(); return; }
  if (name === 'dismiss-images') { find('#image-access').hidden = true; return; }
  if (name === 'retry-images') { for (const image of find('#rich-editor').querySelectorAll('img[data-image-source]')) image.src = assetUrl(image.dataset.imageSource); return; }
  if (name === 'table') return vaultTree.tableDialog();
  if (name === 'math') return vaultTree.openCodeDialog('math_block', 'E = mc^2', text => insert('\n\n$$\n' + text + '\n$$\n\n'));
  if (name === 'diagram') return vaultTree.openCodeDialog('mermaid', 'flowchart LR\n  A[落笔] --> B[成图]', text => insert('\n\n```mermaid\n' + text + '\n```\n\n'));
  if (name === 'code-block') return vaultTree.openCodeDialog('code', '', (text, language) => insert('\n\n```' + (language === 'plaintext' ? '' : language) + '\n' + text + '\n```\n\n'));
  if (name === 'print') { searchExport.openExportDialog(); return; }
  if (name === 'export-close') { searchExport.closeExportDialog(); return; }
  format(name);
}

vaultTree.bindEvents();
docking.bindEvents();
inlineCopilot.bindPointerSelectionEvents();
searchExport.bindEvents();
referencePane.bindEvents();
shellInteraction.bindGlobalEvents();

window.addEventListener('inkloom:openYamlSchemaNormalizer', () => {
  void lazyDialogs.openYamlSchemaDialog().catch(showError);
});

window.addEventListener('inkloom:openVaultMaintenanceTool', event => {
  const tool = event.detail?.tool || '';
  if (tool === 'yaml-schema') void lazyDialogs.openYamlSchemaDialog().catch(showError);
  else if (tool === 'asset-manager') void lazyDialogs.openAssetManagerDialog().catch(showError);
  else if (tool === 'embed-inspector') void lazyDialogs.openEmbedInspectorDialog('vault').catch(showError);
  else if (tool === 'vault-replace') void lazyDialogs.openVaultReplaceDialog().catch(showError);
  else if (tool === 'vault-archive') void lazyDialogs.openVaultArchiveDialog().catch(showError);
  else if (tool === 'release-upgrader') void lazyDialogs.openReleaseUpgraderDialog().catch(showError);
});

async function closeSafely() {
  if (saving || workspaceBusy || vaultMutationBusy || isImeComposingNow() || find('dialog[open]')) { await call('cancelClose'); return; }
  richEditor.flush(); captureDocumentState();
  const modified = [...workspace.entries.values()].filter(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty);
  if (!modified.length) { await call('finishClose'); return; }
  const dialog = find('#edit-dialog');
  vaultTree.resetEditDialogFooter('保存并退出');
  find('#edit-title').textContent = '关闭前保存修改';
  find('#edit-content').replaceChildren();
  const hint = document.createElement('p');
  hint.style.color = 'var(--ui-muted)';
  hint.textContent = '以下笔记存在未保存的草稿修改，您可以选择保存后退出、不保存直接退出或取消留在当前页面：';
  const text = document.createElement('p');
  text.style.fontWeight = '600';
  text.textContent = modified.map(entry => entry.info.name).join('、');
  find('#edit-content').append(hint, text);
  const discardBtn = find('#edit-discard-btn');
  if (discardBtn) {
    discardBtn.hidden = false;
    discardBtn.textContent = '不保存直接退出';
    discardBtn.onclick = async () => {
      try {
        if (dirty()) await discardActiveNoteChanges();
        for (const entry of modified) {
          entry.dirty = false;
          if (entry.state) entry.state.savedRevision = entry.state.session.revision;
        }
        dialog.close();
        await call('finishClose', { discard: true });
      } catch (error) {
        showError(error);
      }
    };
  }
  vaultTree.setDialogApply(async () => {
    for (const entry of modified) if (!await switchDocument(entry.id, true) || !await save()) throw new Error('保存未完成，窗口保留。');
    await call('finishClose');
  });
  dialog.addEventListener('close', () => call('cancelClose').catch(() => {}), { once: true }); dialog.showModal();
}
window.addEventListener('inkloom:closeWorkspace', () => closeSafely().catch(showError));
window.addEventListener('inkloom:vaultChanged', event => { refreshPending = true; if (event.detail?.rescanRequired) refreshExternalVault(true).catch(showError); else refreshExternalVault().catch(showError); });
const refreshTimer = setInterval(() => { if (refreshPending) refreshExternalVault().catch(showError); }, 1000);
window.addEventListener('pagehide', () => { speechReader?.dispose(); clearInterval(refreshTimer); vaultIndex.dispose(); workbench?.dispose(); }, { once: true });
window.addEventListener('beforeunload', event => {
  captureDocumentState();
  if (!desktop && [...workspace.entries.values()].some(entry => entry.state ? entry.state.session.revision !== entry.state.savedRevision : entry.dirty)) { event.preventDefault(); event.returnValue = ''; }
});

appearance = new WorkspaceAppearance({
  settings: () => settings, vault: () => vaultState,
  activeNote: () => vaultGraph?.nodeMap.get(activeNoteIdentity), noteById: id => vaultGraph?.nodeMap.get(id),
  refresh: () => applySettings(false),
  save: async next => {
    const previous = settings; settings = { ...settings, appearance: next };
    try { await call('settings', settings); }
    catch (error) { settings = previous; applySettings(false); throw error; }
  },
});
applySettings(false);
updateStatus();
updateNavigation();
setNavigationTab('vault');
searchExport.postDocumentToSearchWorker(documentSession.source, documentSession.revision);

Promise.resolve(startupState).then(async response => {
  if (response.settings) settings = { ...settings, ...response.settings };
  if (response.vault && Array.isArray(response.vault.notes) && response.vault.notes.length) {
    vaultState = response.vault;
  }
  applySettings(false);
  await rebuildVaultGraph();
  phaseTwo = mountPhaseTwo({
    appearance, activeNote: () => vaultGraph?.nodeMap.get(activeNoteIdentity),
    exportAppearance: async (pack, name) => {
      if (desktop) return call('exportAppearance', { name, json: JSON.stringify(pack, null, 2) });
      const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); return true;
    },
    desktop, openVault: openManagedVault, rescan: () => refreshExternalVault(true),
    workspacePreferences: () => desktop ? call('vaultWorkspacePreferences') : Promise.resolve({ recentVaults: [], startupMode: 'first' }),
    taskDiagnostics: () => vaultIndex.queries.diagnostics(), cancelQueries: () => vaultIndex.queries.cancelAll('用户取消后台读取'),
    runtimeMetrics: () => desktop ? call('runtimeMetrics') : Promise.resolve(null),
    setStartup: (mode, noteId) => call('setVaultStartup', { mode, noteId }),
    forgetRecent: path => call('forgetRecentVault', { path }),
    exportIdentity: path => call('exportVaultIdentity', { path }), previewIdentity: path => call('previewVaultIdentity', { path }),
    importIdentity: async token => {
      if (vaultMutationBusy || saving || workspaceBusy) throw new Error('请先完成当前操作');
      requireCleanWorkspace(); vaultMutationBusy = true; find('#workspace').inert = true;
      try {
        const result = await call('importVaultIdentity', { token }); vaultState = result.vault;
        for (const entry of workspace.entries.values()) {
          const note = vaultState.notes.find(note => note.path?.toLowerCase() === entry.info.path?.toLowerCase());
          if (note) { entry.info.noteId = note.id; if (entry.state) entry.state.info.noteId = note.id; }
        }
        activeNoteIdentity = vaultState.notes.find(note => note.path?.toLowerCase() === documentInfo.path?.toLowerCase())?.id || null; documentInfo.noteId = activeNoteIdentity;
        await rebuildVaultGraph(true); return result.imported;
      } finally { vaultMutationBusy = false; find('#workspace').inert = closingWorkspace; }
    },
    listRecovery: query => desktop ? call('listVaultRecovery', query) : Promise.resolve({ items: [], total: 0 }),
    previewRecovery: id => call('previewVaultRecovery', { id }), restoreRecovery: restoreManagedRecovery,
    openRecoveryDirectory: id => call('openRecoveryDirectory', { id }),
    get settings() { return settings; }, get graph() { return vaultGraph; }, get vault() { return vaultState; },
    get viewOpen() { return Boolean(workbench?.activeTarget); },
    get activeId() { return activeNoteIdentity; }, get source() { return documentSession.source; }, get cursor() { return selection.from; },
    get editorFocused() { return sourceEditor.view.hasFocus || richEditor.view.hasFocus(); },
    get anchor() { return activePane === 'source' ? sourceEditor.anchor : richEditor.anchor; },
    get activeEditorContentDom() { return appContext.getActiveEditorContentDom(); },
    isComposing: () => isImeComposingNow(),
    shouldSuppressImeKeydown: event => imeGuard.shouldSuppressKeydown(event),
    announcePolite: (msg, prefix = '') => announcePolite(msg, prefix),
    error: showError, hideGraph: () => toggleGlobalGraph(false), openNote: openVaultNoteById, viewChanged: () => workbench?.refresh(),
    changeSettings: patch => { settings = { ...settings, ...patch }; applySettings(); },
    updateProperties: updateNoteProperties, rename: renameNote,
    edit: (change, cursor) => { changeDocument(change, 'command'); richEditor.flush(); selection = { from: cursor, to: cursor }; if (activePane === 'source') { sourceEditor.reveal(cursor); sourceEditor.focus(); } else { richEditor.reveal(cursor); richEditor.focus(); } },
    aiComplete: createStreamingAiComplete(call),
    toast: (msg, err = false) => toast(msg, err),
    showEdit: (title, apply) => { vaultTree.resetEditDialogFooter('确定'); find('#edit-title').textContent = title; vaultTree.setDialogApply(apply); find('#edit-dialog').showModal(); },
  });
  speechReader = mountSpeechReader({
    desktop, call, editor: richEditor, toast,
    getDocument: () => ({ id: recoveryDocumentId, revision: documentSession.revision, source: documentSession.source }),
    getSelection: () => ({ ...selection }), getConfig: () => settings.speech,
    saveConfig: async speech => {
      const previous = settings.speech; settings.speech = speech;
      try { await call('settings', settings); }
      catch (error) { settings.speech = previous; throw error; }
    },
  });
  workbench = await mountWorkbench({
    settings: () => settings,
    decorateIcons: () => appearance?.applyIcons(),
    contextContainer: find('#context-plugin-slot'), contextVisible: () => sidebarVisible('right'),
    changeSettings: async patch => {
      const previous = settings; const next = { ...settings, ...patch }; settings = next; applySettings(false);
      try { await call('settings', settings); } catch (error) { if (settings === next) { settings = previous; applySettings(false); } throw error; }
    },
    query: (query = {}) => vaultGraph.notes.filter(note => !query.orphan || note.orphan).slice(0, Math.min(250, Math.max(1, query.limit || 100))).map(note => ({ id: note.id, title: note.title, folder: note.folder, tags: note.tags, degree: note.degree, version: vaultState.notes.find(raw => raw.id === note.id)?.hash || '' })),
    queryAsync: (query, runtime) => vaultIndex.query('notes', query, runtime),
    queryDatabase: (query, runtime) => vaultIndex.query('database', query, runtime),
    updateProperties: updatePluginProperties,
    promoteEdge: async (sourceId, targetId, reason = '') => {
      if (vaultMutationBusy || saving || workspaceBusy || isImeComposingNow()) throw new Error('请先完成当前编辑操作');
      richEditor.flush();
      const sourceNote = vaultState.notes.find(n => n.id === sourceId);
      const targetNode = vaultGraph?.nodeMap.get(targetId);
      if (!sourceNote || !targetNode?.exists) throw new Error('目标笔记不存在');
      const targetClean = stripNumericPrefix(targetNode.cleanTitle || targetNode.title || targetNode.name);
      const linkToken = `[[${targetClean}]]`;
      if ((sourceNote.source || '').includes(linkToken)) {
        return { promoted: false, alreadyLinked: true };
      }
      const lineToAppend = `\n\n- 关联脉络：${linkToken}${reason ? `（${reason}）` : ''}\n`;
      const nextSource = String(sourceNote.source || '').trimEnd() + lineToAppend;
      const version = await digest(sourceNote.source || '');
      await writePluginNote(sourceId, version, nextSource);
      toast(`已采纳关系并写入双链：${stripNumericPrefix(sourceNote.name)} → ${linkToken}`);
      return { promoted: true, sourceId, targetId, targetTitle: targetClean };
    },
    queryGraph: (query, runtime) => vaultIndex.query('graph', { ...query, activeId: activeNoteIdentity }, runtime),
    queryWorkspace: (query, runtime) => vaultIndex.query('workspace', query, runtime),
    queryAi: async (query = {}, runtime) => {
      const selText = selection.to > selection.from ? documentSession.source.slice(selection.from, selection.to) : '';
      const scope = query.scope ? { ...query.scope, selectionText: query.scope.selectionText ?? selText } : { kind: 'vault', activeNoteId: activeNoteIdentity, selectionText: selText };
      let extra = {};
      if ((query.subkind === 'karpathy-compiler' || query.subkind === 'kiwi-evolution') && !Array.isArray(query.rawFiles) && !query.skipRawScan) {
        const scanned = await call('scanRawFiles').catch(() => ({ rawFiles: [] }));
        const parsedRawFiles = [];
        for (const rf of scanned?.rawFiles || []) {
          parsedRawFiles.push(await referencePane.parseRawDocumentWithNativeOcr(rf));
        }
        extra = { rawFiles: parsedRawFiles };
      }
      return vaultIndex.query('ai', { ...query, ...extra, scope }, runtime);
    },
    aiConfig: createAiConfigDispatcher({
      call,
      revealVaultItemInExplorer,
      getVaultNotes: () => vaultState?.notes || [],
      executeVaultDeletePlan,
    }),
    aiComplete: createStreamingAiComplete(call),
    createNote: createPluginNote,
    read: (id, runtime) => vaultIndex.query('read', { id }, runtime),
    write: writePluginNote,
    activeDocument: () => activeNoteIdentity ? { id: activeNoteIdentity, source: documentSession.source, revision: documentSession.revision, dirty: dirty(), name: documentInfo.name, selection: selection.to > selection.from ? documentSession.source.slice(selection.from, selection.to) : '' } : null,
    updateActiveDocument: (id, revision, source) => {
      if (id !== activeNoteIdentity || revision !== documentSession.revision || vaultMutationBusy || saving || workspaceBusy || isImeComposingNow() || closingWorkspace) throw new Error('当前文档已变化或正在处理，请重新载入后再编辑');
      changeDocument(minimalChange(documentSession.source, source), 'command'); return { id, revision: documentSession.revision, dirty: dirty() };
    },
    saveActiveDocument: async id => { if (id !== activeNoteIdentity) throw new Error('当前文档已切换'); const saved = await save(); return { id, saved, revision: documentSession.revision, dirty: dirty() }; },
    open: openVaultNoteById,
    openLink: async link => {
      if (typeof link === 'string' && link.startsWith('#inkloom-reader?')) {
        const loc = parseDocumentSourceLink(link);
        if (!loc) throw new Error('原件定位链接无效');
        const wasResearchActive = workbench?.activeTarget === 'research';
        window.__inkloomPendingReaderTarget = loc;
        window.__inkloomPendingSubTab = { viewId: 'research-desk:research-view', subKey: 'reader' };
        await workbench?.openViewById('research-desk:research-view');
        if (wasResearchActive) {
          window.dispatchEvent(new CustomEvent('inkloom:research-open-reader', { detail: loc }));
        }
        return true;
      }
      if (!link.startsWith('[[')) return call('external', { url: link });
      const reference = parseWikiLinkBody(link.slice(2, -2));
      if (await rawPdfBridge.openPdfWikiLinkIfMatch(reference.target, reference.heading)) return true;
      const id = reference.target ? vaultGraph.resolveTargetId(reference.target, activeNoteIdentity) : activeNoteIdentity;
      if (!id || !vaultGraph.nodeMap.get(id)?.exists) throw new Error('笔记引用不存在或不唯一');
      if (!await openVaultNoteById(id, reference.heading)) throw new Error('笔记尚未打开');
    },
    refreshVault: () => refreshExternalVault(true),
    failure: showError,
    shortcutInUse: value => ['Ctrl+K', 'Ctrl+G', ...shortcutCommands.map(command => shortcutFor(command, settings.shortcuts || {}))].includes(value),
    activeView: () => workbench?.activeTarget || (sidebarVisible('left') ? navigationTab : 'write'),
    navigate: async target => {
      if (['vault', 'tags', 'starred', 'outline'].includes(target)) {
        const editorWasHidden = Boolean(find('#editor-stage')?.hidden);
        const visible = editorWasHidden ? true : !(sidebarVisible('left') && navigationTab === target);
        toggleGlobalGraph(false);
        setNavigationTab(target);
        toggleSidebar('left', visible);
      }
      else if (target === 'graph') toggleGlobalGraph();
      else if (target === 'database') await workbench.openDatabase();
      else if (target === 'daily') await action('daily-note');
      else if (target === 'new-note') await action('vault-new-note');
      else if (target === 'ai') await workbench.openViewById('ai-assistant:ai-view');
      else if (target === 'research') await workbench.openViewById('research-desk:research-view');
      else if (target === 'periodic:weekly') await docking.openOrCreatePeriodicNote('weekly');
      else if (target === 'periodic:monthly') await docking.openOrCreatePeriodicNote('monthly');
      else if (target === 'periodic:quarterly') await docking.openOrCreatePeriodicNote('quarterly');
      else if (target === 'search') docking.openQuickSwitcher();
      else if (target === 'write') toggleGlobalGraph(false);
      else throw new Error('未知工作台视图');
    },
  });
  userGuide = mountUserGuide({
    insertSnippet: text => { toggleGlobalGraph(false); insert(text); },
    openView: viewId => workbench?.openViewById(viewId).catch(showError),
  });
  await initializeReadingPosition(!startupSession && !startupDocument.restored);
  if (response.windows) {
    docking.multiWindowState.windowId = response.windowId || docking.multiWindowState.windowId;
    docking.multiWindowState.isSecondary = Boolean(response.isSecondary);
    docking.multiWindowState.activeWindowCount = Number(response.activeWindowCount) || 1;
    docking.multiWindowState.windows = response.windows;
    docking.updateMultiWindowBadge();
  }
  const bootSecondarySpec = parseSecondaryWindowUrl(window.location?.href || '');
  if (bootSecondarySpec.isSecondary) {
    if (bootSecondarySpec.targetType === 'graph') {
      toggleGlobalGraph(true);
    } else if (bootSecondarySpec.targetType === 'reader') {
      window.__inkloomPendingReaderTarget = {
        relativePath: bootSecondarySpec.relativePath || 'raw/智能制造与双链溯源规范.pdf',
        page: bootSecondarySpec.readerPage || 1,
        cfi: bootSecondarySpec.readerCfi || undefined,
      };
      window.__inkloomPendingSubTab = { viewId: 'research-desk:research-view', subKey: 'reader' };
      await workbench?.openViewById('research-desk:research-view');
    } else if (bootSecondarySpec.targetType === 'whiteboard') {
      await workbench?.openViewById('whiteboard-studio:whiteboard-view');
    } else if (bootSecondarySpec.targetId && vaultGraph?.nodeMap.get(bootSecondarySpec.targetId)?.exists) {
      await openVaultNoteById(bootSecondarySpec.targetId);
    }
  } else if (!startupSession && !startupDocument.restored && sessionStorage.getItem('inkloom.start-shown') !== '1' && settings.pluginSettings?.['workspace-home']?.['open-on-start'] !== false && workbench.host.plugins.get('workspace-home')?.state === 'enabled') {
    const wsPrefs = desktop ? await call('vaultWorkspacePreferences').catch(() => ({ startupMode: 'first' })) : { startupMode: 'first' };
    if ((wsPrefs?.startupMode || 'first') === 'first') {
      sessionStorage.setItem('inkloom.start-shown', '1');
      await workbench.openHome();
    }
  }
  if (desktop) await call('ready');
  performance.mark('inkloom-ready');
  if (startupError) showError(startupError);
}).catch(showError);

bindKiwiPulseStatus(find);

if (__INKLOOM_TEST__) window.inkloomTest = {
  get vaultGraph() { return vaultGraph; },
  get vaultState() { return vaultState; },
  get activeNoteId() { return activeNoteIdentity; },
  get source() { return documentSession.source; },
  get settings() { return settings; },
  get sourceEditor() { return sourceEditor; },
  get richEditor() { return richEditor; },
  get workspace() { return workspace; },
  get pluginHost() { return workbench?.host; },
  get imeGuard() { return imeGuard; },
  auditAriaSnapshot: snap => auditAriaMatrixSnapshot(snap),
  openNote: (id, heading) => openVaultNoteById(id, heading),
  createNote: (title, folder) => createAndOpenVaultNote(title, folder),
  toggleGlobalGraph: show => toggleGlobalGraph(show),
  convertMention: idx => rightContext.convertUnlinkedMentionToWikiLink(idx),
  purifyForExport: text => purifyWikiLinksForExport(text ?? documentSession.source),
  setTheme: (interfaceTheme, rightTheme) => {
    if (interfaceTheme) settings.interfaceTheme = interfaceTheme;
    if (rightTheme) settings.rightTheme = rightTheme;
    applySettings(false);
  },
  updateProperties: updateNoteProperties,
  rename: renameNote,
  save: () => save(),
  invoke: call,
  select: (from, to, pane = 'source') => { activePane = pane; selection = { from, to }; if (pane === 'source') { sourceEditor.reveal(from, to); sourceEditor.focus(); } else { richEditor.reveal(from, to); richEditor.focus(); } },
  triggerAutocomplete: (text, pos) => {
    changeDocument({ from: 0, to: documentSession.source.length, insert: text }, 'source');
    setSelection(pos, pos);
  },
};
if (__INKLOOM_TEST__) window.inkletTest = window.inkloomTest;
