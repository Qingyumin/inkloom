const AI_CONFIG_RPC_ROUTES = {
  save: 'aiSaveSecret',
  'local-status': 'aiLocalLlmStatus',
  'local-start': 'aiStartLocalLlm',
  'local-select': 'aiSelectLocalLlm',
  'local-download': 'aiDownloadLocalLlm',
  'local-cancel-download': 'aiCancelLocalLlmDownload',
  'local-stop': 'aiStopLocalLlm',
  'scan-raw': 'scanRawFiles',
  'list-reading-docs': 'listReadingDocuments',
  'read-raw': 'readRawFile',
  'import-raw': 'importRawFile',
  'scan-assets': 'scanVaultAssets',
  'read-asset': 'readVaultAsset',
  'save-asset': 'saveVaultAsset',
  'delete-assets': 'deleteVaultAssets',
  'ocr-status': 'ocrStatus',
  'ocr-recognize': 'ocrRecognizeRaw',
  'embed-status': 'aiEmbedStatus',
  'embed-batch': 'aiEmbedHttp',
  'vector-sqlite-status': 'vectorSqliteStatus',
  'vector-sqlite-read': 'vectorSqliteRead',
  'vector-sqlite-write': 'vectorSqliteWrite',
  'mcp-sync-policy': 'mcpSyncPolicy',
  'mcp-read-audit': 'mcpReadAudit',
  'mcp-client-status': 'mcpClientStatus',
  'mcp-write-client-config': 'mcpWriteClientConfig',
  'mcp-rollback-client-config': 'mcpRollbackClientConfig',
  'mcp-probe-runtime': 'mcpProbeRuntime',
  'e2ee-cas-status': 'e2eeSyncCasStatus',
  'e2ee-cas-push': 'e2eeSyncCasPush',
  'e2ee-cas-pull': 'e2eeSyncCasPull',
  'companion-pwa-export': 'companionPwaExportBundle',
  'companion-pwa-status': 'companionPwaStatus',
  'publish-garden-export': 'publishGardenExportBundle',
  'publish-garden-status': 'publishGardenStatus',
  'publish-garden-clean': 'publishGardenCleanBundle',
  'team-canon-export': 'teamCanonExportBundle',
  'team-canon-status': 'teamCanonStatus',
  'team-canon-unmount': 'teamCanonUnmountBundle',
};

const PROTECTED_SYSTEM_WIKI = new Set([
  'wiki/index.md',
  'wiki/log.md',
  'wiki/rules.md',
  'wiki/evolution-ledger.md',
]);

export function createAiConfigDispatcher({
  call,
  revealVaultItemInExplorer,
  getVaultNotes,
  executeVaultDeletePlan,
}) {
  return async (action, payload = {}) => {
    const rpcMethod = AI_CONFIG_RPC_ROUTES[action];
    if (rpcMethod) return call(rpcMethod, payload);
    if (action === 'reveal-raw') {
      return revealVaultItemInExplorer({ relativePath: 'raw', isFolder: true });
    }
    if (action === 'kiwi-delete-generated') {
      const relSet = new Set(
        (Array.isArray(payload?.relativePaths) ? payload.relativePaths : [])
          .map(p => String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase())
          .filter(p => (p.startsWith('wiki/') || p.startsWith('skills/')) && !PROTECTED_SYSTEM_WIKI.has(p)),
      );
      if (!relSet.size) return { deletedCount: 0 };
      const notes = getVaultNotes() || [];
      const matched = notes.filter(n => relSet.has(String(n.relativePath || '').replaceAll('\\', '/').toLowerCase()));
      if (!matched.length) return { deletedCount: 0 };
      await executeVaultDeletePlan({
        mode: 'notes',
        backgroundOnly: true,
        deletedNotes: matched.map(n => ({ noteId: n.id, path: n.path, relativePath: n.relativePath })),
        updates: [],
        cleanedReferenceCount: 0,
      });
      return { deletedCount: matched.length };
    }
    if (action === 'anki-delete-imported-note') {
      const rel = String(payload?.relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
      if (!rel || (!rel.startsWith('wiki/anki-imports/') && !rel.startsWith('flashcards/')) || rel.includes('..')) {
        return { deletedCount: 0 };
      }
      const notes = getVaultNotes() || [];
      const matched = notes.filter(n => String(n.relativePath || '').replaceAll('\\', '/').toLowerCase() === rel);
      if (!matched.length) return { deletedCount: 0 };
      await executeVaultDeletePlan({
        mode: 'notes',
        backgroundOnly: true,
        deletedNotes: matched.map(n => ({ noteId: n.id, path: n.path, relativePath: n.relativePath })),
        updates: [],
        cleanedReferenceCount: 0,
      });
      return { deletedCount: matched.length };
    }
    if (action === 'anki-active-note-meta') {
      const notes = getVaultNotes() || [];
      const id = String(payload?.noteId || '');
      const found = notes.find(n => n.id === id);
      return found ? { id: found.id, relativePath: String(found.relativePath || '').replaceAll('\\', '/') } : null;
    }
    if (action === 'companion-delete-captured-notes') {
      const relSet = new Set(
        (Array.isArray(payload?.relativePaths) ? payload.relativePaths : [])
          .map(p => String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase())
          .filter(p => (p.startsWith('inbox/') || p === 'wiki/fsrs-review-log.md') && !p.includes('..')),
      );
      if (!relSet.size) return { deletedCount: 0 };
      const notes = getVaultNotes() || [];
      const matched = notes.filter(n => relSet.has(String(n.relativePath || '').replaceAll('\\', '/').toLowerCase()));
      if (!matched.length) return { deletedCount: 0 };
      await executeVaultDeletePlan({
        mode: 'notes',
        backgroundOnly: true,
        deletedNotes: matched.map(n => ({ noteId: n.id, path: n.path, relativePath: n.relativePath })),
        updates: [],
        cleanedReferenceCount: 0,
      });
      return { deletedCount: matched.length };
    }
    return call('aiSecretStatus');
  };
}

export function bindKiwiPulseStatus(find) {
  window.addEventListener('inkloom:kiwi-pulse', evt => {
    const pill = find('#status-kiwi-pulse');
    if (!pill) return;
    const safeCount = Number(evt.detail?.safeActionCount || 0);
    if (safeCount > 0) {
      pill.hidden = false;
      pill.textContent = `🧬 KIWI · ${safeCount} 项待自进化`;
    } else {
      pill.hidden = true;
      pill.textContent = '';
    }
  });
}

let aiStreamSeq = 0;

function makeAbortError(msg = '已取消模型流式生成') {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

export function createStreamingAiComplete(call) {
  return async (payload = {}, runtime = {}) => {
    const signal = runtime?.signal || null;
    if (signal?.aborted) throw makeAbortError();

    const onToken = typeof runtime?.onToken === 'function' ? runtime.onToken : null;
    const wantStream = Boolean(payload?.stream || onToken);
    if (!wantStream && !signal) {
      return call('aiCompleteHttp', payload);
    }

    aiStreamSeq += 1;
    const streamId = payload?.streamId || `aistream-${Date.now().toString(36)}-${aiStreamSeq}`;
    const rpcPayload = wantStream
      ? { ...payload, stream: true, streamId }
      : { ...payload, streamId };

    let onChunk = null;
    if (wantStream && onToken) {
      onChunk = evt => {
        const detail = evt?.detail;
        if (!detail || detail.streamId !== streamId) return;
        try {
          onToken(detail);
        } catch {}
      };
      window.addEventListener('inkloom:aiStreamChunk', onChunk);
    }

    let abortCleanup = null;
    const abortRace = signal
      ? new Promise((_, reject) => {
          const triggerAbort = () => {
            void call('cancelAiComplete', { streamId }).catch(() => {});
            reject(makeAbortError());
          };
          if (signal.aborted) {
            triggerAbort();
            return;
          }
          signal.addEventListener('abort', triggerAbort, { once: true });
          abortCleanup = () => signal.removeEventListener('abort', triggerAbort);
        })
      : null;

    try {
      const rpcPromise = call('aiCompleteHttp', rpcPayload);
      if (abortRace) {
        rpcPromise.catch(() => {});
        return await Promise.race([rpcPromise, abortRace]);
      }
      return await rpcPromise;
    } finally {
      if (onChunk) window.removeEventListener('inkloom:aiStreamChunk', onChunk);
      if (abortCleanup) abortCleanup();
    }
  };
}
