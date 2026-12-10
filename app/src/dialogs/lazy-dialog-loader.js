export function createLazyDialogsGateway(ctx) {
  let maintenancePromise = null;
  let presenterPromise = null;
  let capturePromise = null;

  function getMaintenance() {
    if (!maintenancePromise) {
      maintenancePromise = import('./vault-maintenance-dialogs.js')
        .then(mod => mod.createVaultMaintenanceDialogs(ctx))
        .catch(err => { maintenancePromise = null; throw err; });
    }
    return maintenancePromise;
  }

  function getPresenter() {
    if (!presenterPromise) {
      presenterPromise = import('./presenter-diff-dialogs.js')
        .then(mod => mod.createPresenterAndDiffDialogs(ctx))
        .catch(err => { presenterPromise = null; throw err; });
    }
    return presenterPromise;
  }

  function getCapture() {
    if (!capturePromise) {
      capturePromise = import('./capture-import-dialogs.js')
        .then(mod => mod.createCaptureAndImportDialogs(ctx))
        .catch(err => { capturePromise = null; throw err; });
    }
    return capturePromise;
  }

  return {
    openVaultArchiveDialog: async () => (await getMaintenance()).openVaultArchiveDialog(),
    openEmbedInspectorDialog: async scope => (await getMaintenance()).openEmbedInspectorDialog(scope),
    openVaultReplaceDialog: async () => (await getMaintenance()).openVaultReplaceDialog(),
    openYamlSchemaDialog: async () => (await getMaintenance()).openYamlSchemaDialog(),
    openAssetManagerDialog: async () => (await getMaintenance()).openAssetManagerDialog(),
    openReleaseUpgraderDialog: async () => (await getMaintenance()).openReleaseUpgraderDialog(),
    openSlidePresenter: async () => (await getPresenter()).openSlidePresenter(),
    openMindmapPresenter: async opts => (await getPresenter()).openMindmapPresenter(opts),
    openShareCardDialog: async opts => (await getPresenter()).openShareCardDialog(opts),
    openNoteDiffDialog: async () => (await getPresenter()).openNoteDiffDialog(),
    openMultiWindowDialog: async () => (await getPresenter()).openMultiWindowDialog(),
    openWebClipperDialog: async () => (await getCapture()).openWebClipperDialog(),
    drainIncomingClipperQueue: async () => (await getCapture()).drainIncomingClipperQueue(),
    openOneNoteComDialog: async () => (await getCapture()).openOneNoteComDialog(),
  };
}
