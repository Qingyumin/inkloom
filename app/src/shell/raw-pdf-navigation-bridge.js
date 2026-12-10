import {
  parsePdfWikiLinkLocator,
  scanPdfCitationsInVault,
} from '../../../core/ingest-clipper-gateway.mjs';

export function createRawPdfNavigationBridge({
  call,
  getVaultState,
  getVaultGraph,
  syncActiveNoteIntoVault,
  getWorkbench,
  openVaultNoteById,
  refreshEditors,
  toast,
  showError,
  getLazyDialogs,
}) {
  let cachedRawFilePaths = new Set();

  async function refreshRawFileCache() {
    try {
      const res = await call('scanRawFiles');
      const nextSet = new Set();
      for (const item of res?.rawFiles || []) {
        const rel = String(item.relativePath || '').replaceAll('\\', '/').trim();
        if (rel) nextSet.add(rel.toLowerCase());
      }
      if (nextSet.size !== cachedRawFilePaths.size || [...nextSet].some(k => !cachedRawFilePaths.has(k))) {
        cachedRawFilePaths = nextSet;
        refreshEditors?.();
      }
    } catch {}
  }

  function matchCachedRawPdfPath(rawTarget = '') {
    const clean = String(rawTarget || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
    if (!/\.pdf$/i.test(clean)) return null;
    const normalized = clean.startsWith('raw/') ? clean : `raw/${clean}`;
    for (const candidate of cachedRawFilePaths) {
      if (candidate === normalized.toLowerCase() || candidate.endsWith('/' + clean.toLowerCase())) {
        return normalized;
      }
    }
    return cachedRawFilePaths.size === 0 ? normalized : null;
  }

  function resolvePdfWikiLink(target, heading) {
    const pdfLocator = parsePdfWikiLinkLocator(target, heading);
    if (!pdfLocator) return null;
    const matchedPdf = matchCachedRawPdfPath(pdfLocator.relativePath);
    if (!matchedPdf) return null;
    return { exists: true, noteId: `raw:${matchedPdf}`, isPdfTarget: true };
  }

  async function openPdfWikiLinkIfMatch(target, heading) {
    const pdfLocator = parsePdfWikiLinkLocator(target, heading);
    if (!pdfLocator) return false;
    const matchedPdf = matchCachedRawPdfPath(pdfLocator.relativePath) || pdfLocator.relativePath;
    const readerLoc = { ...pdfLocator, relativePath: matchedPdf };
    const wasResearchActive = getWorkbench()?.activeTarget === 'research';
    window.__inkloomPendingReaderTarget = readerLoc;
    window.__inkloomPendingSubTab = { viewId: 'research-desk:research-view', subKey: 'reader' };
    await getWorkbench()?.openViewById('research-desk:research-view');
    if (wasResearchActive) {
      window.dispatchEvent(new CustomEvent('inkloom:research-open-reader', { detail: readerLoc }));
    }
    return true;
  }

  window.__inkloomScanPdfCitations = (relativePath, options = {}) => {
    syncActiveNoteIntoVault();
    const graph = getVaultGraph();
    const liveNotes = (getVaultState()?.notes || []).map(note => {
      const gNode = graph?.nodeMap?.get(note.id);
      return {
        ...note,
        title: gNode?.cleanTitle || gNode?.title || note.name?.replace(/\.md$/i, '') || '未命名笔记',
      };
    });
    return scanPdfCitationsInVault(liveNotes, relativePath, options);
  };

  window.__inkloomOpenNoteAtOffset = async (noteId, charOffset = 0, lineNum = 1) => {
    const opened = await openVaultNoteById(noteId, '', Number.isInteger(charOffset) ? charOffset : 0);
    if (opened && lineNum > 0) toast(`已回跳至引用笔记第 ${lineNum} 行`);
    return opened;
  };

  window.addEventListener('inkloom:clipperQueueChanged', () => {
    getLazyDialogs()?.drainIncomingClipperQueue?.().catch(showError);
  });

  return {
    refreshRawFileCache,
    resolvePdfWikiLink,
    openPdfWikiLinkIfMatch,
  };
}
