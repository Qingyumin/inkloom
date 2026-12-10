import { localDate } from '../../../core/vault-graph.mjs';
import {
  compileWebClipNoteMarkdown,
  resolveUniqueVaultClipTitle,
  buildSampleWebClipHtml,
} from '../../../core/web-clipper.mjs';
import {
  compileCleanroomIngestBundle,
  buildBookmarkletSnippet,
  buildSampleArxivClipHtml,
} from '../../../core/ingest-clipper-gateway.mjs';
import {
  parseOneNoteHierarchyXml,
  convertOneNotePageXmlToMarkdown,
  convertOneNoteToMarkdown,
  parseOneNoteExportPackage,
  compileOneNoteBatchMigration,
  ONENOTE_MAX_SINGLE_ASSET_BYTES,
  ONENOTE_MAX_PACKAGE_BYTES,
} from '../../../core/onenote-importer.mjs';
import { evaluateOneNoteEnvironmentProbe } from '../../../core/mcp-onenote-diagnostics.mjs';
import { renderRichMarkdownDocument } from '../shared/rich-markdown-view.js';
import { icon, escapeHtml, mountLazyDialogElement } from '../shell/app-template.js';

export function createCaptureAndImportDialogs(ctx) {
  const find = selector => document.querySelector(selector);
  let activeWebClipCompiled = null;
  let lastCleanroomIngestRollback = null;
  let clipperGatewayBusy = false;
  let oneNoteHierarchyState = null;
  let oneNoteSelectedPageIds = new Set();
  let oneNoteActivePreviewPage = null;
  const oneNotePageXmlCache = new Map();
  const oneNotePageSourceCache = new Map();
  let oneNoteSidecarAssets = null;
  let oneNotePackageDiagnostics = [];
  let oneNoteLastBatchPlan = null;
  let oneNoteImportStep = 0;
  let oneNoteImportBusy = false;
  let oneNotePreviewSequence = 0;
  let oneNoteArchive = null;
  let oneNoteLastEnvProbeReport = null;
  const oneNoteMigrationOptions = {
    deduplicateAssets: true,
    enableMathLatex: true,
    expandMergedTables: true,
  };

  // 1. Offline Web & arXiv Cleanroom Clipper + Controlled 127.0.0.1 Loopback Gateway (ITER-14)
  async function commitCleanroomBundleToVault({ html, plainText = '', customTitle = '', sourceUrl = '', autoKiwiSummary = true, openSummaryAfterSave = false }) {
    const existingNotes = ctx.getVaultState()?.notes || [];
    const existingRawRes = await ctx.call('scanRawFiles').catch(() => ({ rawFiles: [] }));
    const existingRawFiles = existingRawRes?.rawFiles || [];
    const bundle = compileCleanroomIngestBundle({
      html,
      plainText,
      customTitle,
      sourceUrl,
      clippedAt: localDate(),
      existingRawFiles,
      existingNotes,
      autoKiwiSummary,
    });

    const rollbackSnapshot = {
      rawRelativePath: bundle.rawRelativePath,
      createdNoteIds: [],
      updatedNotes: [],
    };

    await ctx.call('importRawFile', {
      fileName: bundle.rawFileName,
      source: bundle.rawMarkdown,
      base64Data: '',
    });

    let primarySummaryNote = null;
    if (autoKiwiSummary && bundle.kiwiBundle?.patches?.length) {
      for (const patch of bundle.kiwiBundle.patches) {
        const cleanRel = String(patch.relativePath || '').replaceAll('\\', '/');
        const slashIdx = cleanRel.lastIndexOf('/');
        const folder = slashIdx >= 0 ? cleanRel.slice(0, slashIdx) : 'wiki';
        const stem = (slashIdx >= 0 ? cleanRel.slice(slashIdx + 1) : cleanRel).replace(/\.md$/i, '');
        const existingTarget = (ctx.getVaultState()?.notes || []).find(
          n => String(n.relativePath || '').replaceAll('\\', '/').toLowerCase() === cleanRel.toLowerCase(),
        );
        if (existingTarget) {
          rollbackSnapshot.updatedNotes.push({
            noteId: existingTarget.id,
            relativePath: existingTarget.relativePath,
            previousSource: existingTarget.source,
          });
          await ctx.updateBackgroundNoteSource(existingTarget.id, patch.source, existingTarget.source);
          if (patch.kind === 'summary') primarySummaryNote = existingTarget;
        } else {
          const created = await ctx.createPluginNote(stem, {
            folder,
            source: patch.source,
            background: true,
          });
          if (created?.id) rollbackSnapshot.createdNoteIds.push({ noteId: created.id, relativePath: created.relativePath });
          if (patch.kind === 'summary') primarySummaryNote = created;
        }
      }
      await ctx.rebuildVaultGraph();
    }

    lastCleanroomIngestRollback = rollbackSnapshot;
    const undoBtn = find('#web-clipper-undo-ingest-btn');
    if (undoBtn) undoBtn.hidden = false;

    if (openSummaryAfterSave && primarySummaryNote?.id) {
      await ctx.openVaultNoteById(primarySummaryNote.id);
    }

    return { bundle, primarySummaryNote };
  }

  async function rollbackLastCleanroomIngest() {
    if (!lastCleanroomIngestRollback) return false;
    const snap = lastCleanroomIngestRollback;
    lastCleanroomIngestRollback = null;
    const undoBtn = find('#web-clipper-undo-ingest-btn');
    if (undoBtn) undoBtn.hidden = true;

    await ctx.call('deleteRawFile', { relativePath: snap.rawRelativePath }).catch(() => {});
    for (const upd of snap.updatedNotes) {
      await ctx.updateBackgroundNoteSource(upd.noteId, upd.previousSource).catch(() => {});
    }
    if (snap.createdNoteIds.length) {
      await ctx.executeVaultDeletePlan({
        mode: 'notes',
        deletedNotes: snap.createdNoteIds,
        updates: [],
      });
    } else {
      await ctx.rebuildVaultGraph();
    }
    ctx.toast(`已无损撤回剪藏原件 ${snap.rawRelativePath} 及其 KIWI 派生卡片`);
    return true;
  }

  async function refreshClipperGatewayStatusUi() {
    const statusBadge = find('#web-clipper-gateway-badge');
    const endpointInput = find('#web-clipper-gateway-endpoint');
    const tokenDisplay = find('#web-clipper-gateway-token');
    const toggleBtn = find('#web-clipper-gateway-toggle-btn');
    if (!statusBadge) return null;
    const status = await ctx.call('clipperGatewayStatus').catch(() => null);
    if (!status) return null;
    statusBadge.textContent = status.running
      ? `🟢 127.0.0.1:${status.port} 运行中（累计收件 ${status.totalReceivedCount || 0}）`
      : '⚪ 127.0.0.1 环回网关未启动（按需开启 · 零公网暴露）';
    statusBadge.dataset.pillTone = status.running ? 'teal' : 'slate';
    if (endpointInput) endpointInput.value = status.endpoint || 'http://127.0.0.1:17845/api/v1/clip';
    if (tokenDisplay) tokenDisplay.value = status.maskedToken || '';
    if (toggleBtn) {
      toggleBtn.textContent = status.running ? '⏹ 停止环回网关' : '▶ 启动 127.0.0.1 网关';
      toggleBtn.dataset.gatewayRunning = status.running ? 'true' : 'false';
    }
    return status;
  }

  async function drainIncomingClipperQueue() {
    if (clipperGatewayBusy) return 0;
    clipperGatewayBusy = true;
    try {
      const drained = await ctx.call('clipperGatewayDrainQueue').catch(() => ({ items: [] }));
      const items = Array.isArray(drained?.items) ? drained.items : [];
      if (!items.length) return 0;
      let ingestedCount = 0;
      for (const item of items) {
        await commitCleanroomBundleToVault({
          html: item.html || '',
          plainText: item.text || '',
          customTitle: item.title || '',
          sourceUrl: item.url || '',
          autoKiwiSummary: item.autoKiwiSummary !== false,
          openSummaryAfterSave: items.length === 1,
        });
        ingestedCount++;
      }
      await refreshClipperGatewayStatusUi();
      ctx.toast(`🌐 环回网关已净室摄取 ${ingestedCount} 篇网页/论文至 raw/ 并同步 KIWI 摘要卡`);
      return ingestedCount;
    } catch (err) {
      ctx.showError(err);
      return 0;
    } finally {
      clipperGatewayBusy = false;
    }
  }

  function ensureWebClipperDialog() {
    return mountLazyDialogElement('web-clipper-dialog', `
      <dialog id="web-clipper-dialog" class="quick-switcher-dialog web-clipper-dialog" aria-labelledby="web-clipper-title">
        <div class="dialog-heading">
          <h2 id="web-clipper-title">🌐 网页与 arXiv 净室剪藏 · 127.0.0.1 受控网关</h2>
          <button type="button" class="icon-button" id="web-clipper-close-btn" aria-label="关闭网页剪藏">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="vault-replace-inputs-row">
            <input id="web-clipper-title-input" type="text" placeholder="剪藏笔记标题（留空则自动提取网页 <title> 或 arXiv citation_title）" aria-label="剪藏笔记标题">
            <input id="web-clipper-url-input" type="url" placeholder="原文 HTTP(S) 或 arXiv 地址（自动识别 canonical / PDF 链接）" aria-label="剪藏原文地址">
          </div>
          <div class="note-diff-toolbar">
            <label class="select-setting" for="web-clipper-folder-input">存入目录
              <input id="web-clipper-folder-input" type="text" value="clips" placeholder="默认存入 clips 目录" aria-label="剪藏保存目录">
            </label>
            <label class="checkbox-setting" for="web-clipper-kiwi-auto-toggle">
              <input id="web-clipper-kiwi-auto-toggle" type="checkbox" checked>
              <span>同步落盘 raw/ 并自动触发 KIWI 摘要建卡</span>
            </label>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="web-clipper-paste-btn">📋 读取剪贴板</button>
              <button type="button" class="small-command" id="web-clipper-file-btn">📂 选择 .html</button>
              <input type="file" id="web-clipper-file-input" accept=".html,.htm,text/html" hidden>
              <details class="ux-popover-menu" id="web-clipper-gateway-menu">
                <summary class="ux-popover-trigger" id="web-clipper-gateway-trigger">🔌 127.0.0.1 网关与示例 ▾</summary>
                <div class="ux-popover-panel web-clipper-gateway-panel" role="menu">
                  <span class="ai-sr-stat-pill" id="web-clipper-gateway-badge" data-pill-tone="slate">⚪ 127.0.0.1 环回网关未启动</span>
                  <input id="web-clipper-gateway-endpoint" type="text" readonly value="http://127.0.0.1:17845/api/v1/clip" aria-label="本地环回剪藏接口地址">
                  <input id="web-clipper-gateway-token" type="text" readonly value="" aria-label="本地环回网关鉴权口令摘要">
                  <button type="button" class="small-command" id="web-clipper-gateway-toggle-btn">▶ 启动 127.0.0.1 网关</button>
                  <button type="button" class="small-command" id="web-clipper-bookmarklet-btn">🔖 复制浏览器一键剪藏书签</button>
                  <button type="button" class="small-command" id="web-clipper-rotate-token-btn">🔄 轮换 Bearer 防护口令</button>
                  <button type="button" class="small-command" id="web-clipper-sample-btn">🧪 填入富文本示例</button>
                  <button type="button" class="small-command" id="web-clipper-arxiv-sample-btn">📄 填入 arXiv 论文示例</button>
                </div>
              </details>
              <button type="button" class="small-command" id="web-clipper-preview-btn">✨ 预览净化</button>
              <button type="button" class="small-command" id="web-clipper-undo-ingest-btn" hidden>↩ 撤回上次摄取</button>
              <button type="button" class="primary-command" id="web-clipper-save-btn" disabled>📥 存入知识库并打开</button>
            </div>
          </div>
          <textarea id="web-clipper-html-input" class="ai-sr-anki-import-input" rows="4" placeholder="在此粘贴复制的网页内容、arXiv 摘要页 HTML，或启用上方 127.0.0.1 环回网关从浏览器一键推送..." aria-label="待净化网页 HTML 或富文本"></textarea>
          <small id="web-clipper-summary">离线自动剥离脚本、广告横幅与追踪像素，识别 arXiv 论文作者/摘要/PDF 链接，支持同步落盘 raw/ 并自动触发 KIWI 文献摘要卡编译。</small>
          <div class="segmented-control ux-pill-bar" id="web-clipper-stats-bar" aria-label="网页剪藏净化统计"></div>
          <textarea id="web-clipper-markdown-preview" class="ai-sr-anki-import-input" rows="7" placeholder="点击「✨ 预览净化」后在此查看或微调即将写入知识库的纯净 Markdown..." aria-label="净化后的 Markdown 预览"></textarea>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#web-clipper-close-btn')?.addEventListener('click', () => find('#web-clipper-dialog')?.close());
      find('#web-clipper-sample-btn')?.addEventListener('click', () => {
        const htmlInput = find('#web-clipper-html-input');
        const titleInput = find('#web-clipper-title-input');
        const urlInput = find('#web-clipper-url-input');
        if (titleInput) titleInput.value = '';
        if (urlInput) urlInput.value = '';
        if (htmlInput) htmlInput.value = buildSampleWebClipHtml();
        const menu = find('#web-clipper-gateway-menu');
        if (menu) menu.open = false;
        renderWebClipperPreview();
      });
      find('#web-clipper-arxiv-sample-btn')?.addEventListener('click', () => {
        const htmlInput = find('#web-clipper-html-input');
        const titleInput = find('#web-clipper-title-input');
        const urlInput = find('#web-clipper-url-input');
        if (titleInput) titleInput.value = '';
        if (urlInput) urlInput.value = 'https://arxiv.org/abs/2604.01928';
        if (htmlInput) htmlInput.value = buildSampleArxivClipHtml();
        const menu = find('#web-clipper-gateway-menu');
        if (menu) menu.open = false;
        renderWebClipperPreview();
      });
      find('#web-clipper-gateway-toggle-btn')?.addEventListener('click', async () => {
        try {
          const current = await ctx.call('clipperGatewayStatus');
          if (current?.running) {
            await ctx.call('clipperGatewayStop');
            ctx.toast('已关闭 127.0.0.1 本地环回剪藏网关');
          } else {
            const started = await ctx.call('clipperGatewayStart', {});
            ctx.toast(`已启动受控环回网关：${started.endpoint}`);
          }
          await refreshClipperGatewayStatusUi();
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#web-clipper-rotate-token-btn')?.addEventListener('click', async () => {
        try {
          await ctx.call('clipperGatewayRotateToken');
          await refreshClipperGatewayStatusUi();
          ctx.toast('已轮换 Bearer 剪藏口令，请重新复制浏览器书签');
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#web-clipper-bookmarklet-btn')?.addEventListener('click', async () => {
        try {
          let st = await ctx.call('clipperGatewayStatus');
          if (!st?.running) {
            st = await ctx.call('clipperGatewayStart', {});
            await refreshClipperGatewayStatusUi();
          }
          const snippet = buildBookmarkletSnippet({ port: st.port, token: st.token });
          window.__inkloomLastCopiedBookmarklet = snippet;
          await navigator.clipboard?.writeText?.(snippet).catch(() => {});
          ctx.toast('已复制 127.0.0.1 净室剪藏书签脚本（含 Bearer 防护口令）');
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#web-clipper-undo-ingest-btn')?.addEventListener('click', () => {
        rollbackLastCleanroomIngest().catch(ctx.showError);
      });
      find('#web-clipper-preview-btn')?.addEventListener('click', () => renderWebClipperPreview());
      find('#web-clipper-file-btn')?.addEventListener('click', () => find('#web-clipper-file-input')?.click());
      find('#web-clipper-file-input')?.addEventListener('change', async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
          const rawHtml = await file.text();
          const htmlInput = find('#web-clipper-html-input');
          const titleInput = find('#web-clipper-title-input');
          if (htmlInput) htmlInput.value = rawHtml;
          if (titleInput && !titleInput.value.trim()) {
            titleInput.value = file.name.replace(/\.(?:html?|xhtml)$/i, '');
          }
          renderWebClipperPreview();
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#web-clipper-paste-btn')?.addEventListener('click', async () => {
        try {
          let htmlPayload = '';
          if (navigator.clipboard?.read) {
            const items = await navigator.clipboard.read().catch(() => []);
            for (const item of items) {
              if (item.types.includes('text/html')) {
                const blob = await item.getType('text/html');
                htmlPayload = await blob.text();
                break;
              }
            }
          }
          if (!htmlPayload && navigator.clipboard?.readText) {
            const plain = await navigator.clipboard.readText();
            if (plain.trim()) {
              htmlPayload = /<[a-z][\s\S]*>/i.test(plain)
                ? plain
                : plain.split(/\r?\n\r?\n+/).map(p => `<p>${escapeHtml(p.trim())}</p>`).join('\n');
            }
          }
          if (!htmlPayload.trim()) throw new Error('系统剪贴板当前为空，请先复制网页段落或选择本地 .html 文件');
          const htmlInput = find('#web-clipper-html-input');
          if (htmlInput) htmlInput.value = htmlPayload;
          renderWebClipperPreview();
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#web-clipper-html-input')?.addEventListener('paste', event => {
        const richHtml = event.clipboardData?.getData('text/html') || '';
        if (richHtml && richHtml.trim()) {
          event.preventDefault();
          event.target.value = richHtml;
          renderWebClipperPreview();
        }
      });
      find('#web-clipper-markdown-preview')?.addEventListener('input', event => {
        const saveBtn = find('#web-clipper-save-btn');
        if (saveBtn) saveBtn.disabled = !String(event.target.value || '').trim();
      });
      find('#web-clipper-save-btn')?.addEventListener('click', async () => {
        const mdText = String(find('#web-clipper-markdown-preview')?.value || '').trim();
        if (!mdText) return;
        const rawFolder = find('#web-clipper-folder-input')?.value?.trim() ?? 'clips';
        const cleanFolder = rawFolder.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim();
        const baseTitle = find('#web-clipper-title-input')?.value?.trim() || activeWebClipCompiled?.title || '网页剪藏笔记';
        const customUrl = find('#web-clipper-url-input')?.value?.trim() || activeWebClipCompiled?.sourceUrl || '';
        const htmlRaw = find('#web-clipper-html-input')?.value || '';
        const autoKiwi = Boolean(find('#web-clipper-kiwi-auto-toggle')?.checked);
        const saveBtn = find('#web-clipper-save-btn');
        if (saveBtn) saveBtn.disabled = true;
        try {
          if (autoKiwi && htmlRaw.trim()) {
            const { bundle, primarySummaryNote } = await commitCleanroomBundleToVault({
              html: htmlRaw,
              customTitle: baseTitle,
              sourceUrl: customUrl,
              autoKiwiSummary: true,
              openSummaryAfterSave: false,
            });
            if (primarySummaryNote?.id) {
              await ctx.openVaultNoteById(primarySummaryNote.id);
            } else {
              const uniqueTitle = resolveUniqueVaultClipTitle(baseTitle, cleanFolder, ctx.getVaultState()?.notes || []);
              await ctx.createAndOpenVaultNote(uniqueTitle, cleanFolder, mdText + '\n');
            }
            ctx.toast(`已净室存入 ${bundle.rawRelativePath} 并生成 KIWI 文献摘要卡`);
            ctx.getWorkbench()?.closeView();
            find('#web-clipper-dialog')?.close();
            return;
          }
          const uniqueTitle = resolveUniqueVaultClipTitle(baseTitle, cleanFolder, ctx.getVaultState()?.notes || []);
          const created = await ctx.createAndOpenVaultNote(uniqueTitle, cleanFolder, mdText + '\n');
          if (created) {
            ctx.getWorkbench()?.closeView();
            find('#web-clipper-dialog')?.close();
          }
        } catch (err) {
          if (saveBtn) saveBtn.disabled = false;
          ctx.showError(err);
        }
      });
    });
  }

  function renderWebClipperPreview() {
    const htmlRaw = find('#web-clipper-html-input')?.value || '';
    const customTitle = find('#web-clipper-title-input')?.value?.trim() || '';
    const customUrl = find('#web-clipper-url-input')?.value?.trim() || '';
    const folder = find('#web-clipper-folder-input')?.value?.trim() ?? 'clips';
    const autoKiwi = Boolean(find('#web-clipper-kiwi-auto-toggle')?.checked);
    const summaryEl = find('#web-clipper-summary');
    const statsBar = find('#web-clipper-stats-bar');
    const mdPreview = find('#web-clipper-markdown-preview');
    const saveBtn = find('#web-clipper-save-btn');
    if (!statsBar || !mdPreview) return;

    try {
      const cleanroom = compileCleanroomIngestBundle({
        html: htmlRaw,
        customTitle,
        sourceUrl: customUrl,
        clippedAt: localDate(),
        existingNotes: ctx.getVaultState()?.notes || [],
        autoKiwiSummary: autoKiwi,
      });
      const compiled = compileWebClipNoteMarkdown(htmlRaw, {
        customTitle: cleanroom.title,
        sourceUrl: cleanroom.sourceUrl,
        folder,
        clippedAt: localDate(),
        existingNotes: ctx.getVaultState()?.notes || [],
      });
      activeWebClipCompiled = {
        ...compiled,
        title: cleanroom.title,
        sourceUrl: cleanroom.sourceUrl,
        arxiv: cleanroom.arxiv,
      };
      const titleInput = find('#web-clipper-title-input');
      const urlInput = find('#web-clipper-url-input');
      if (titleInput && !titleInput.value.trim()) titleInput.value = cleanroom.title;
      if (urlInput && !urlInput.value.trim() && cleanroom.sourceUrl) urlInput.value = cleanroom.sourceUrl;

      mdPreview.value = autoKiwi ? cleanroom.rawMarkdown : compiled.markdown;
      if (saveBtn) saveBtn.disabled = false;

      statsBar.replaceChildren();
      const statBadges = [
        [`正文字数 ${cleanroom.stats.wordCount} 字`, 'teal'],
        [`章节标题 ${cleanroom.stats.headingCount} 处`, 'blue'],
        [`表格 ${cleanroom.stats.tableCount} · 代码块 ${cleanroom.stats.codeBlockCount}`, 'purple'],
        [`剥离噪声节点 ${cleanroom.stats.strippedNoiseNodes} 处`, 'amber'],
      ];
      if (cleanroom.arxiv) {
        statBadges.unshift([`arXiv:${cleanroom.arxiv.arxivId}`, 'indigo']);
      }
      for (const [label, tone] of statBadges) {
        const pill = document.createElement('span');
        pill.className = 'ai-sr-stat-pill';
        pill.dataset.pillTone = tone;
        pill.textContent = label;
        statsBar.append(pill);
      }

      if (summaryEl) {
        summaryEl.textContent = autoKiwi
          ? `✨ 净室预览完成：将写入 ${cleanroom.rawRelativePath} 并同步编译 KIWI 摘要卡（共 ${cleanroom.kiwiBundle?.patches?.length || 0} 个派生文件）`
          : `✨ 净化完成：将保存为 ${compiled.folder ? `${compiled.folder}/` : ''}${compiled.suggestedTitle}.md${compiled.sourceUrl ? `（已关联来源 ${compiled.sourceUrl}）` : ''}`;
      }
    } catch (err) {
      activeWebClipCompiled = null;
      if (saveBtn) saveBtn.disabled = true;
      ctx.showError(err);
    }
  }

  function openWebClipperDialog() {
    const dialog = ensureWebClipperDialog();
    const saveBtn = find('#web-clipper-save-btn');
    const mdPreview = find('#web-clipper-markdown-preview');
    const undoBtn = find('#web-clipper-undo-ingest-btn');
    if (saveBtn) saveBtn.disabled = !String(mdPreview?.value || '').trim();
    if (undoBtn) undoBtn.hidden = !lastCleanroomIngestRollback;
    void refreshClipperGatewayStatusUi();
    void drainIncomingClipperQueue();
    if (!dialog.open) dialog.showModal();
    find('#web-clipper-html-input')?.focus();
  }

  // 2. OneNote 3-Step Staged Importer Dialog (ONENOTE-COM-001 / MAJOR-210 / ONENOTE-420)
  function showOneNoteStep(step) {
    oneNoteImportStep = step;
    for (const [index, id] of ['onenote-source-step', 'onenote-pages-step', 'onenote-review-step'].entries()) {
      const pane = find('#' + id);
      if (pane) pane.hidden = step !== index;
    }
    for (const item of document.querySelectorAll('[data-import-step]')) {
      item.setAttribute('aria-current', Number(item.dataset.importStep) === step ? 'step' : 'false');
    }
    find('#onenote-step-back').hidden = step === 0;
    find('#onenote-step-next').hidden = step !== 1;
    find('#onenote-step-next').disabled = oneNoteImportBusy || !oneNoteSelectedPageIds.size;
    find('#onenote-com-commit-btn').hidden = step !== 2;
    const isBlockedByGate = step === 2 && Boolean(oneNoteLastBatchPlan?.blocked);
    find('#onenote-com-commit-btn').disabled =
      oneNoteImportBusy || !ctx.desktop || !oneNoteSelectedPageIds.size || isBlockedByGate;
  }

  function reportOneNoteError(error) {
    find('#onenote-com-status').textContent = error.message || String(error);
    find('#onenote-com-commit-btn').disabled = true;
  }

  function resetOneNoteImportSourceState() {
    oneNotePageXmlCache.clear();
    oneNotePageSourceCache.clear();
    oneNoteSidecarAssets = null;
    oneNotePackageDiagnostics = [];
    oneNoteLastBatchPlan = null;
    oneNoteArchive = null;
    oneNoteHierarchyState = null;
    oneNoteSelectedPageIds.clear();
    oneNoteActivePreviewPage = null;
  }

  async function ensureOneNotePageSourceSpec(pageItem) {
    if (!pageItem) return null;
    if (oneNoteArchive) {
      return { kind: 'archive', content: oneNoteArchive.source, fileName: oneNoteArchive.name };
    }
    if (oneNotePageSourceCache.has(pageItem.id)) {
      return oneNotePageSourceCache.get(pageItem.id);
    }
    if (pageItem.inlinePageXml) {
      const spec = { kind: 'xml', content: pageItem.inlinePageXml, fileName: `${pageItem.name}.xml` };
      oneNotePageSourceCache.set(pageItem.id, spec);
      return spec;
    }
    let pageXml = oneNotePageXmlCache.get(pageItem.id);
    if (!pageXml) {
      const res = await ctx.call('oneNoteGetPageContent', { pageId: pageItem.id });
      if (!res?.liveComConnected || !res.xml) throw new Error('未读取到 OneNote 页面，未使用示例或替代内容。');
      pageXml = res.xml;
      oneNotePageXmlCache.set(pageItem.id, pageXml);
    }
    const spec = { kind: 'xml', content: pageXml, fileName: `${pageItem.name}.xml` };
    oneNotePageSourceCache.set(pageItem.id, spec);
    return spec;
  }

  async function buildSelectedBatchPlan() {
    if (!oneNoteHierarchyState) return null;
    const allPages = oneNoteHierarchyState.notebooks.flatMap(nb => nb.sections.flatMap(s => s.pages));
    const chosenPages = allPages.filter(p => oneNoteSelectedPageIds.has(p.id));
    const targetPages = chosenPages.length
      ? chosenPages
      : (oneNoteActivePreviewPage ? [oneNoteActivePreviewPage] : []);

    const sourceMap = new Map();
    for (const pageItem of targetPages) {
      const spec = await ensureOneNotePageSourceSpec(pageItem).catch(() => null);
      if (spec) sourceMap.set(pageItem.id, spec);
    }
    if (oneNoteActivePreviewPage && !sourceMap.has(oneNoteActivePreviewPage.id)) {
      const activeSpec = await ensureOneNotePageSourceSpec(oneNoteActivePreviewPage).catch(() => null);
      if (activeSpec) sourceMap.set(oneNoteActivePreviewPage.id, activeSpec);
    }

    const rootFolder = find('#onenote-com-target-folder')?.value.trim() || 'OneNote迁入';
    return compileOneNoteBatchMigration(targetPages, {
      getPageSource: p => sourceMap.get(p.id) || null,
      targetRootFolder: rootFolder,
      enableMathLatex: oneNoteMigrationOptions.enableMathLatex,
      expandMergedTables: oneNoteMigrationOptions.expandMergedTables,
      deduplicateAssets: oneNoteMigrationOptions.deduplicateAssets,
      maxAssetBytes: ONENOTE_MAX_SINGLE_ASSET_BYTES,
      sidecarAssets: oneNoteSidecarAssets,
      packageDiagnostics: oneNotePackageDiagnostics,
    });
  }

  function renderOneNoteIntegrityDetails(batchPlan, activeConversion) {
    const detailsEl = find('#onenote-integrity-details');
    const summaryEl = find('#onenote-integrity-summary');
    const listEl = find('#onenote-integrity-list');
    if (!detailsEl || !summaryEl || !listEl) return;

    listEl.replaceChildren();
    const checks = activeConversion?.fidelityAudit?.checks || [];
    const blocking = batchPlan?.blockingDiagnostics || activeConversion?.fidelityAudit?.blockingDiagnostics || [];
    const uniqueAssets = batchPlan?.uniqueBinaryAssets || [];

    summaryEl.textContent = blocking.length
      ? `⚠ 字节级完整性门禁：阻断 ${blocking.length} 项异常（展开查看逐项原因）`
      : `字节级完整性与 SHA-256 核验单（${checks.length} 项门禁全通过 · 待写唯一二进制 ${uniqueAssets.length} 份）`;

    for (const chk of checks) {
      const row = document.createElement('div');
      row.className = 'onenote-gate-row ' + (chk.passed ? 'is-pass' : 'is-fail');
      row.textContent = `${chk.passed ? '✓' : '⚠'} ${chk.label}`;
      listEl.append(row);
    }

    for (const diag of blocking) {
      const diagRow = document.createElement('div');
      diagRow.className = 'onenote-gate-row is-fail';
      diagRow.textContent = `⛔ [${diag.code}] ${diag.pageTitle ? `《${diag.pageTitle}》 · ` : ''}${diag.message}`;
      listEl.append(diagRow);
    }

    for (const asset of uniqueAssets.slice(0, 12)) {
      const assetRow = document.createElement('div');
      assetRow.className = 'onenote-gate-asset-row';
      assetRow.textContent = `🔒 ${asset.relativePath} · ${asset.byteLength} B · SHA-256 ${asset.sha256.slice(0, 16)}…`;
      listEl.append(assetRow);
    }

    if (blocking.length > 0) {
      detailsEl.open = true;
    } else {
      detailsEl.open = false;
    }
  }

  async function renderOneNoteComPreview() {
    const sequence = ++oneNotePreviewSequence;
    const previewBox = find('#onenote-com-preview');
    const statsGrid = find('#onenote-com-stats-grid');
    if (!previewBox || !statsGrid) return;

    const batchPlan = await buildSelectedBatchPlan();
    if (!batchPlan || sequence !== oneNotePreviewSequence) return;
    oneNoteLastBatchPlan = batchPlan;

    let converted = batchPlan.conversions.find(
      c => c.title === oneNoteActivePreviewPage?.name || batchPlan.conversions.length === 1,
    ) || batchPlan.conversions[0] || null;

    if (!converted && oneNoteActivePreviewPage) {
      const spec = await ensureOneNotePageSourceSpec(oneNoteActivePreviewPage);
      if (spec) {
        const rootFolder = find('#onenote-com-target-folder')?.value.trim() || 'OneNote迁入';
        converted = spec.kind === 'archive' && !/<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(spec.content)
          ? convertOneNoteToMarkdown(spec.content, {
              fileName: spec.fileName,
              targetFolder: rootFolder,
              enableMathLatex: oneNoteMigrationOptions.enableMathLatex,
              expandMergedTables: oneNoteMigrationOptions.expandMergedTables,
              deduplicateAssets: oneNoteMigrationOptions.deduplicateAssets,
              sidecarAssets: oneNoteSidecarAssets,
            })
          : convertOneNotePageXmlToMarkdown(spec.content, {
              notebookName: oneNoteActivePreviewPage.notebookName,
              sectionName: oneNoteActivePreviewPage.sectionName,
              sectionGroupPath: oneNoteActivePreviewPage.sectionGroupPath || [],
              parentPageTitle: oneNoteActivePreviewPage.parentPageTitle || '',
              pageLevel: oneNoteActivePreviewPage.pageLevel || 1,
              targetRootFolder: rootFolder,
              today: oneNoteActivePreviewPage.dateTime || localDate(),
              enableMathLatex: oneNoteMigrationOptions.enableMathLatex,
              expandMergedTables: oneNoteMigrationOptions.expandMergedTables,
              deduplicateAssets: oneNoteMigrationOptions.deduplicateAssets,
              sidecarAssets: oneNoteSidecarAssets,
            });
      }
    }
    if (!converted || sequence !== oneNotePreviewSequence) return;

    statsGrid.replaceChildren();
    const st = converted.stats;
    const bst = batchPlan.stats;
    const extraStruct = [];
    if (bst.totalFormulaCount || st.formulaCount) extraStruct.push(`公式 ${bst.totalFormulaCount || st.formulaCount} 处转 LaTeX`);
    if (bst.totalMergedTableCells || st.mergedTableCellCount) extraStruct.push(`合并单元格展平 ${bst.totalMergedTableCells || st.mergedTableCellCount} 处`);
    if (bst.deduplicatedAssetCount || st.deduplicatedAssetCount) extraStruct.push(`SHA-256 去重 ${bst.deduplicatedAssetCount || st.deduplicatedAssetCount} 份`);

    const auditSummary = batchPlan.blocked
      ? `⚠ 保真门禁阻断：共 ${batchPlan.blockingDiagnostics.length} 项字节/XML/超限异常（${batchPlan.blockingDiagnostics[0]?.message || '请核查'}）`
      : (converted.fidelityAudit?.summaryText || '✓ 全保真校验通过');

    for (const [k, v] of [
      ['勾选页面', `已选 ${oneNoteSelectedPageIds.size} 页（共 ${oneNoteHierarchyState?.totalPages || 0} 页 · ${oneNoteHierarchyState?.totalSections || 1} 个分区）`],
      ['画布重排', `${st.canvasBlocksLinearized} 个坐标框 → 线性章节${extraStruct.length ? `（${extraStruct.join(' · ')}）` : ''}`],
      ['提取原图', `${st.imageCount} 张（含手写墨迹 ${st.inkDrawingCount || 0} 处 SVG） → assets/onenote/`],
      ['随页附件', `${st.attachmentCount} 份（批次唯一落盘 ${bst.uniqueAttachmentWrites} 份） → attachments/onenote/`],
      ['保真认证', auditSummary],
    ]) {
      const r = document.createElement('div');
      r.className = 'chronicle-kv-row';
      const keySpan = document.createElement('span');
      keySpan.className = 'chronicle-kv-key';
      keySpan.textContent = k;
      const valSpan = document.createElement('span');
      valSpan.className = 'chronicle-kv-val';
      valSpan.textContent = v;
      r.append(keySpan, valSpan);
      statsGrid.append(r);
    }

    renderOneNoteIntegrityDetails(batchPlan, converted);

    const sectionTrail = [...(converted.sectionGroupPath || []), converted.sectionName].filter(Boolean).join(' / ');
    renderRichMarkdownDocument(previewBox, converted.markdown, {
      headerBadge: `📄 预览 · 《${converted.title}》 (${converted.notebookName} / ${sectionTrail})`,
      rawSource: converted.markdown,
      onOpenLink: link => {
        if (link.startsWith('[[')) {
          const target = link.slice(2, -2).split('|')[0];
          find('#onenote-com-dialog')?.close();
          ctx.followWikiLink({ target, heading: '', ghost: false }).catch(ctx.showError);
        }
      },
    });

    showOneNoteStep(oneNoteImportStep);
    if (batchPlan.blocked) {
      const firstErr = batchPlan.blockingDiagnostics[0]?.message || '部分图片或附件未取得原始数据或 XML 损坏';
      reportOneNoteError(new Error(`${batchPlan.blockingDiagnostics.length} 项完整性门禁未通过（${firstErr}），迁入已阻止。`));
    } else if (!ctx.desktop) {
      find('#onenote-com-status').textContent = '浏览器仅预览，实际迁入请使用 Windows 桌面版。';
    }
  }

  function renderOneNoteHierarchyTree() {
    const treeEl = find('#onenote-hierarchy-tree');
    if (!treeEl || !oneNoteHierarchyState) return;
    treeEl.replaceChildren();

    for (const nb of oneNoteHierarchyState.notebooks) {
      const nbHead = document.createElement('div');
      nbHead.className = 'onenote-tree-nb';
      nbHead.textContent = `📓 ${nb.name}`;
      treeEl.append(nbHead);

      for (const sec of nb.sections) {
        const secRow = document.createElement('div');
        secRow.className = 'onenote-tree-sec onenote-tree-sec-row';

        const secChk = document.createElement('input');
        secChk.type = 'checkbox';
        secChk.className = 'onenote-section-check';
        const secPageIds = sec.pages.map(p => p.id);
        const checkedInSec = secPageIds.filter(id => oneNoteSelectedPageIds.has(id)).length;
        secChk.checked = secPageIds.length > 0 && checkedInSec === secPageIds.length;
        secChk.indeterminate = checkedInSec > 0 && checkedInSec < secPageIds.length;
        secChk.setAttribute('aria-label', `勾选分区 ${sec.displayPath || sec.name}`);
        secChk.onchange = () => {
          for (const pid of secPageIds) {
            if (secChk.checked) oneNoteSelectedPageIds.add(pid);
            else oneNoteSelectedPageIds.delete(pid);
          }
          renderOneNoteHierarchyTree();
          find('#onenote-com-status').textContent = `已选 ${oneNoteSelectedPageIds.size} 页`;
          showOneNoteStep(oneNoteImportStep);
        };

        const secLabel = document.createElement('span');
        secLabel.textContent = `📂 ${sec.displayPath || sec.name}`;
        secRow.append(secChk, secLabel);
        treeEl.append(secRow);

        for (const page of sec.pages) {
          const isCurrent = oneNoteActivePreviewPage?.id === page.id;
          const row = document.createElement('div');
          row.className = 'compiler-source-check-row onenote-tree-page-row' + (isCurrent ? ' is-active' : '');
          row.dataset.onenotePageId = page.id;
          row.dataset.pageLevel = String(Math.min(3, Math.max(1, page.pageLevel || 1)));

          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = oneNoteSelectedPageIds.has(page.id);
          chk.setAttribute('aria-label', `勾选迁入 ${page.name}`);
          chk.onchange = () => {
            if (chk.checked) oneNoteSelectedPageIds.add(page.id);
            else oneNoteSelectedPageIds.delete(page.id);
            renderOneNoteHierarchyTree();
            find('#onenote-com-status').textContent = `已选 ${oneNoteSelectedPageIds.size} 页`;
            showOneNoteStep(oneNoteImportStep);
          };

          const previewBtn = document.createElement('button');
          previewBtn.type = 'button';
          previewBtn.className = 'onenote-page-select-btn';
          previewBtn.textContent = (page.pageLevel > 1 ? '↳ ' : '') + page.name;
          previewBtn.title = `点击预览《${page.name}》转换效果`;
          previewBtn.onclick = () => {
            oneNoteActivePreviewPage = page;
            renderOneNoteHierarchyTree();
            showOneNoteStep(2);
            void renderOneNoteComPreview().catch(reportOneNoteError);
          };

          row.append(chk, previewBtn);
          treeEl.append(row);
        }
      }
    }
  }

  async function scanOneNoteComHierarchy(customXml = '', { preselectInlinePages = false } = {}) {
    const badge = find('#onenote-com-provider-badge');
    const statusEl = find('#onenote-com-status');
    let xml = customXml;
    let liveCom = false;
    resetOneNoteImportSourceState();
    find('#onenote-hierarchy-tree').replaceChildren();
    find('#onenote-com-preview').replaceChildren();
    showOneNoteStep(0);
    badge.textContent = '正在连接';
    if (!xml) {
      const res = await ctx.call('oneNoteGetHierarchy');
      xml = res?.xml || '';
      liveCom = Boolean(res?.liveComConnected);
    }
    if (!xml) {
      badge.textContent = '未连接';
      statusEl.textContent = ctx.desktop ? '未读取到桌面 OneNote。请确认已安装并打开笔记本。' : '浏览器无法连接桌面 OneNote，可选择导出文件预览。';
      return;
    }
    oneNoteHierarchyState = parseOneNoteHierarchyXml(xml);
    oneNotePackageDiagnostics = [...(oneNoteHierarchyState.diagnostics || [])];
    const allPages = oneNoteHierarchyState.notebooks.flatMap(nb => nb.sections.flatMap(s => s.pages));
    for (const p of allPages) {
      if (p.inlinePageXml) {
        oneNotePageXmlCache.set(p.id, p.inlinePageXml);
        oneNotePageSourceCache.set(p.id, { kind: 'xml', content: p.inlinePageXml, fileName: `${p.name}.xml` });
      }
    }
    const allInline = preselectInlinePages && allPages.length > 0 && allPages.every(p => Boolean(p.inlinePageXml));
    oneNoteSelectedPageIds = allInline ? new Set(allPages.map(p => p.id)) : new Set();
    oneNoteActivePreviewPage = allPages[0] || null;

    if (badge) {
      badge.textContent = liveCom
        ? `已连接 · ${oneNoteHierarchyState.totalNotebooks} 本笔记本`
        : `已读取层级文件 · ${oneNoteHierarchyState.totalNotebooks} 本笔记本（${oneNoteHierarchyState.totalSections} 个分区）`;
    }
    if (statusEl) {
      statusEl.textContent = oneNotePackageDiagnostics.length
        ? `⚠ 检测到 ${oneNotePackageDiagnostics.length} 项 XML 结构异常：${oneNotePackageDiagnostics[0].message}`
        : `已扫描到 ${oneNoteHierarchyState.totalNotebooks} 本笔记本、${oneNoteHierarchyState.totalSections} 个分区、${oneNoteHierarchyState.totalPages} 个页面`;
    }
    renderOneNoteHierarchyTree();
    if (allPages.length) showOneNoteStep(1);
  }

  async function commitOneNoteBatchImport(openAfter = false) {
    if (!oneNoteHierarchyState || oneNoteImportBusy || !ctx.desktop || !oneNoteSelectedPageIds.size) return;
    const commitBtn = find('#onenote-com-commit-btn');
    const statusEl = find('#onenote-com-status');
    oneNoteImportBusy = true;
    showOneNoteStep(2);
    if (commitBtn) commitBtn.disabled = true;
    let importedNotes = 0;

    try {
      const batchPlan = await buildSelectedBatchPlan();
      oneNoteLastBatchPlan = batchPlan;
      if (!batchPlan || batchPlan.blocked) {
        const reason = batchPlan?.blockingDiagnostics?.[0]?.message || '部分附件缺少原始数据或 XML 损坏，本批次尚未写入。';
        throw new Error(reason);
      }

      let savedImages = 0;
      let savedAttachments = 0;
      let diskDeduplicated = 0;
      let firstCreatedId = null;

      for (const asset of batchPlan.uniqueBinaryAssets) {
        const res = await ctx.call('oneNoteSaveBinaryAsset', {
          relativePath: asset.relativePath,
          base64Data: asset.base64Data,
          expectedSha256: asset.sha256,
        });
        if (res?.sha256 && asset.sha256 && res.sha256.toLowerCase() !== asset.sha256.toLowerCase()) {
          throw new Error(`落盘文件 ${asset.relativePath} SHA-256 回读不一致`);
        }
        if (res?.deduplicated) diskDeduplicated++;
        if (asset.kind === 'image') savedImages++;
        else savedAttachments++;
      }

      for (const converted of batchPlan.conversions) {
        const created = await ctx.createPluginNote(converted.title, {
          folder: converted.folder,
          source: converted.markdown,
          background: true,
        });
        if (!firstCreatedId && created?.id) firstCreatedId = created.id;
        importedNotes++;
      }

      const dedupTotal = (batchPlan.stats.deduplicatedAssetCount || 0) + diskDeduplicated;
      const dedupSuffix = dedupTotal > 0 ? `（SHA-256 去重复用 ${dedupTotal} 处）` : '';

      if (statusEl) {
        statusEl.textContent = `✅ 已成功迁入 ${importedNotes} 篇 OneNote 笔记，落盘 ${savedImages} 张原图（assets/onenote/）与 ${savedAttachments} 份随页附件（attachments/onenote/）${dedupSuffix}`;
      }
      ctx.toast(`已从 OneNote 整本迁入 ${importedNotes} 篇笔记（含 ${savedImages} 张图片、${savedAttachments} 份附件）`);

      if (openAfter && firstCreatedId) {
        find('#onenote-com-dialog')?.close();
        await ctx.openVaultNoteById(firstCreatedId);
      }
    } catch (err) {
      reportOneNoteError(new Error(`已写入 ${importedNotes} 页；${err.message}`));
    } finally {
      oneNoteImportBusy = false;
      find('#onenote-step-back').disabled = false;
    }
  }

  function ensureOneNoteComDialog() {
    return mountLazyDialogElement('onenote-com-dialog', `
      <dialog id="onenote-com-dialog" class="quick-switcher-dialog onenote-com-dialog" aria-labelledby="onenote-com-title">
        <div class="dialog-heading">
          <h2 id="onenote-com-title">从 OneNote 迁入</h2>
          <div class="onenote-heading-actions">
            <details class="ux-popover-menu onenote-options-menu" id="onenote-options-menu">
              <summary class="ux-popover-trigger" id="onenote-options-trigger" aria-label="OneNote 迁入选项与完整性门禁菜单">迁入选项与门禁 ▾</summary>
              <div class="ux-popover-panel onenote-options-panel" role="menu">
                <label class="checkbox-setting"><input type="checkbox" id="onenote-opt-dedup" checked>SHA-256 附件与原图去重</label>
                <label class="checkbox-setting"><input type="checkbox" id="onenote-opt-math" checked>OMML / MathML 公式转 LaTeX</label>
                <label class="checkbox-setting"><input type="checkbox" id="onenote-opt-merged-tables" checked>跨列/跨行合并表格对齐展平</label>
                <p class="onenote-gate-rule-note">真字节门禁常驻开启：单文件上限 16 MiB · 导出包上限 64 MiB；损坏 XML 节点或缺失附件字节自动阻断。</p>
                <button type="button" class="small-command" id="onenote-probe-env-btn">🔍 运行本机 OneNote 环境探针</button>
                <button type="button" class="small-command" id="onenote-copy-audit-btn">复制字节核验单</button>
              </div>
            </details>
            <button type="button" class="icon-button" id="onenote-com-close" aria-label="关闭 OneNote 迁入工作台">${icon('x')}</button>
          </div>
        </div>
        <div class="onenote-com-body">
          <ol class="onenote-step-indicator" aria-label="迁入进度"><li data-import-step="0">来源</li><li data-import-step="1">页面</li><li data-import-step="2">核对</li></ol>
          <section id="onenote-source-step" class="onenote-step-pane">
            <p id="onenote-com-provider-badge" role="status">未连接</p>
            <div class="onenote-source-actions">
              <button type="button" class="phase-command" id="onenote-com-scan-btn">${icon('link')}<span>连接桌面 OneNote</span></button>
              <button type="button" class="phase-command" id="onenote-com-file-btn">${icon('folder-open')}<span>选择导出文件或压缩包</span></button>
              <input type="file" id="onenote-com-file-input" accept=".zip,.xml,.mht,.mhtml,.html,.htm" multiple hidden>
            </div>
            <details id="onenote-env-probe-details" class="onenote-integrity-details" hidden>
              <summary id="onenote-env-probe-summary">本机 OneNote 环境与导出包联调探针</summary>
              <div id="onenote-env-probe-list" class="onenote-integrity-list"></div>
            </details>
          </section>
          <section id="onenote-pages-step" class="onenote-step-pane" hidden>
            <div class="compiler-step-header-row"><strong>选择页面</strong><button type="button" class="compiler-link-action" id="onenote-select-all-btn">全选</button></div>
            <div class="onenote-hierarchy-tree" id="onenote-hierarchy-tree" aria-label="OneNote 笔记本层级"></div>
            <label class="onenote-target-field" for="onenote-com-target-folder">目标目录<input type="text" id="onenote-com-target-folder" value="OneNote迁入"></label>
          </section>
          <section id="onenote-review-step" class="onenote-step-pane" hidden>
            <div id="onenote-com-stats-grid"></div>
            <details id="onenote-integrity-details" class="onenote-integrity-details"><summary id="onenote-integrity-summary">字节级完整性与 SHA-256 核验单</summary><div id="onenote-integrity-list" class="onenote-integrity-list"></div></details>
            <details id="onenote-preview-details"><summary>页面预览</summary><article class="ai-formatted-answer" id="onenote-com-preview"></article></details>
            <label class="checkbox-setting"><input type="checkbox" id="onenote-open-after">完成后打开笔记</label>
          </section>
          <p class="ai-exec-summary" id="onenote-com-status" role="status"></p>
        </div>
        <div class="dialog-footer"><button type="button" class="small-command" id="onenote-step-back" hidden>上一步</button><button type="button" class="primary-command" id="onenote-step-next" hidden>核对迁入</button><button type="button" class="primary-command" id="onenote-com-commit-btn" hidden disabled>确认迁入</button></div>
      </dialog>
    `, dialog => {
      ctx.getAppearance()?.apply();
      find('#onenote-com-close')?.addEventListener('click', () => { if (!oneNoteImportBusy) dialog.close(); });
      dialog.addEventListener('cancel', event => { if (oneNoteImportBusy) event.preventDefault(); });
      find('#onenote-com-scan-btn')?.addEventListener('click', () => scanOneNoteComHierarchy().catch(reportOneNoteError));
      find('#onenote-step-back').addEventListener('click', () => { if (!oneNoteImportBusy) showOneNoteStep(Math.max(0, oneNoteImportStep - 1)); });
      find('#onenote-step-next').addEventListener('click', () => {
        if (!oneNoteSelectedPageIds.size || oneNoteImportBusy) return;
        const pages = oneNoteHierarchyState.notebooks.flatMap(notebook => notebook.sections.flatMap(section => section.pages));
        oneNoteActivePreviewPage = pages.find(page => oneNoteSelectedPageIds.has(page.id));
        showOneNoteStep(2);
        find('#onenote-com-status').textContent = ctx.desktop ? '' : '浏览器仅预览，实际迁入请使用 Windows 桌面版。';
        void renderOneNoteComPreview().catch(reportOneNoteError);
      });
      find('#onenote-select-all-btn')?.addEventListener('click', () => {
        if (!oneNoteHierarchyState) return;
        const allPages = oneNoteHierarchyState.notebooks.flatMap(nb => nb.sections.flatMap(s => s.pages));
        oneNoteSelectedPageIds = new Set(allPages.map(p => p.id));
        renderOneNoteHierarchyTree();
        find('#onenote-com-status').textContent = `已选 ${oneNoteSelectedPageIds.size} 页`;
        showOneNoteStep(oneNoteImportStep);
      });
      for (const [id, optKey] of [
        ['#onenote-opt-dedup', 'deduplicateAssets'],
        ['#onenote-opt-math', 'enableMathLatex'],
        ['#onenote-opt-merged-tables', 'expandMergedTables'],
      ]) {
        find(id)?.addEventListener('change', event => {
          oneNoteMigrationOptions[optKey] = Boolean(event.target.checked);
          if (oneNoteImportStep === 2 && oneNoteActivePreviewPage) {
            void renderOneNoteComPreview().catch(reportOneNoteError);
          }
        });
      }
      find('#onenote-probe-env-btn')?.addEventListener('click', async () => {
        const menu = find('#onenote-options-menu');
        if (menu) menu.open = false;
        showOneNoteStep(0);
        const rawProbe = ctx.desktop
          ? await ctx.call('oneNoteProbeEnvironment').catch(() => ({ platform: 'win32', comCallable: false }))
          : {};
        const loadedPkg = oneNoteHierarchyState
          ? `${oneNoteHierarchyState.totalNotebooks} 本笔记本 / ${oneNoteHierarchyState.totalSections} 个分区 / ${oneNoteHierarchyState.totalPages} 页`
          : null;
        const report = evaluateOneNoteEnvironmentProbe(rawProbe, {
          desktop: Boolean(ctx.desktop),
          loadedPackageSummary: loadedPkg,
        });
        oneNoteLastEnvProbeReport = report;
        const detailsEl = find('#onenote-env-probe-details');
        const summaryEl = find('#onenote-env-probe-summary');
        const listEl = find('#onenote-env-probe-list');
        if (detailsEl && summaryEl && listEl) {
          detailsEl.hidden = false;
          detailsEl.open = true;
          summaryEl.textContent = `🩺 环境探针结论：${report.headline}`;
          listEl.replaceChildren();
          for (const item of report.items) {
            const row = document.createElement('div');
            row.className = 'onenote-gate-row ' + (item.status === 'pass' ? 'is-pass' : '');
            const prefix = item.status === 'pass' ? '✓' : item.status === 'warn' ? '⚠' : 'ℹ';
            row.textContent = `${prefix} ${item.label}：${item.detail}`;
            listEl.append(row);
          }
          const recRow = document.createElement('div');
          recRow.className = 'onenote-gate-asset-row';
          recRow.textContent = `💡 推荐路径：${report.recommendation}`;
          listEl.append(recRow);
        }
        find('#onenote-com-status').textContent = report.headline;
      });
      find('#onenote-copy-audit-btn')?.addEventListener('click', async () => {
        const plan = oneNoteLastBatchPlan || await buildSelectedBatchPlan().catch(() => null);
        const reportPayload = {
          environmentProbe: oneNoteLastEnvProbeReport || null,
          passed: Boolean(plan?.passed),
          stats: plan?.stats || null,
          blockingDiagnostics: plan?.blockingDiagnostics || [],
          uniqueBinaryAssets: (plan?.uniqueBinaryAssets || []).map(a => ({
            relativePath: a.relativePath,
            bytes: a.byteLength,
            sha256: a.sha256,
          })),
        };
        const text = JSON.stringify(reportPayload, null, 2);
        await navigator.clipboard?.writeText?.(text).catch(() => {});
        const menu = find('#onenote-options-menu');
        if (menu) menu.open = false;
        find('#onenote-com-status').textContent = '已复制字节完整性与环境核验单 JSON 到剪贴板';
      });
      find('#onenote-com-file-btn')?.addEventListener('click', () => find('#onenote-com-file-input')?.click());
      find('#onenote-com-file-input')?.addEventListener('change', async event => {
        const files = Array.from(event.target.files || []);
        if (!files.length) return;
        try {
          resetOneNoteImportSourceState();
          const isZipPackage = files.length === 1 && /\.zip$/i.test(files[0].name);
          if (isZipPackage || files.length > 1) {
            const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
            if (totalSize > ONENOTE_MAX_PACKAGE_BYTES) {
              throw new Error(`导出包超过 ${(ONENOTE_MAX_PACKAGE_BYTES / (1024 * 1024)).toFixed(0)} MiB 上限，未读取。`);
            }
            const pkg = isZipPackage
              ? await parseOneNoteExportPackage(new Uint8Array(await files[0].arrayBuffer()), { packageName: files[0].name })
              : await parseOneNoteExportPackage(
                  await Promise.all(files.map(async f => ({
                    name: f.name,
                    relativePath: f.webkitRelativePath || f.name,
                    bytes: new Uint8Array(await f.arrayBuffer()),
                  }))),
                  { packageName: files[0].name },
                );
            oneNoteHierarchyState = pkg.hierarchy;
            for (const [pid, spec] of pkg.pageSourceById.entries()) {
              oneNotePageSourceCache.set(pid, spec);
            }
            oneNoteSidecarAssets = pkg.sidecarAssets;
            oneNotePackageDiagnostics = pkg.diagnostics || [];
            const allPages = oneNoteHierarchyState.notebooks.flatMap(nb => nb.sections.flatMap(s => s.pages));
            if (!allPages.length) throw new Error('导出包内未发现可解析的 OneNote 页面文件（.xml / .mht / .html）。');
            oneNoteSelectedPageIds = new Set(allPages.map(p => p.id));
            oneNoteActivePreviewPage = allPages[0];
            renderOneNoteHierarchyTree();
            find('#onenote-com-provider-badge').textContent = isZipPackage
              ? `已读取导出压缩包 · ${files[0].name}（${oneNoteHierarchyState.totalSections} 个分区 / ${allPages.length} 页）`
              : `已读取多文件包 · ${files.length} 个文件（${allPages.length} 页）`;
            find('#onenote-com-status').textContent = oneNotePackageDiagnostics.length
              ? `⚠ 已扫描 ${allPages.length} 页，发现 ${oneNotePackageDiagnostics.length} 项完整性异常`
              : `已选 ${oneNoteSelectedPageIds.size} 页（含随包二进制资源 ${pkg.sidecarAssets.size} 索引项）`;
            showOneNoteStep(1);
            return;
          }

          const file = files[0];
          if (file.size > 24 * 1024 * 1024) throw new Error('导出文件超过 24 MiB，未读取。');
          const raw = await file.text();
          if (/<(?:[a-zA-Z0-9_-]+:)?(?:Notebooks|Notebook|SectionGroup|Section)\b/i.test(raw)) {
            await scanOneNoteComHierarchy(raw, { preselectInlinePages: true });
          } else if (/<(?:[a-zA-Z0-9_-]+:)?Page\b/i.test(raw)) {
            const pageId = '{IMPORTED-PAGE}';
            oneNotePageXmlCache.set(pageId, raw);
            oneNotePageSourceCache.set(pageId, { kind: 'xml', content: raw, fileName: file.name });
            const converted = convertOneNotePageXmlToMarkdown(raw, {
              notebookName: '外部导入笔记本',
              sectionName: '默认分区',
              targetRootFolder: find('#onenote-com-target-folder')?.value.trim() || 'OneNote迁入',
              enableMathLatex: oneNoteMigrationOptions.enableMathLatex,
              expandMergedTables: oneNoteMigrationOptions.expandMergedTables,
              deduplicateAssets: oneNoteMigrationOptions.deduplicateAssets,
            });
            oneNoteHierarchyState = {
              totalNotebooks: 1,
              totalSectionGroups: 0,
              totalSections: 1,
              totalPages: 1,
              notebooks: [{
                id: 'nb-imported',
                name: '外部导入笔记本',
                path: file.name,
                sections: [{
                  id: 'sec-imported',
                  name: '默认分区',
                  displayPath: '默认分区',
                  notebookName: '外部导入笔记本',
                  sectionGroupPath: [],
                  pages: [{ id: pageId, name: converted.title, notebookName: '外部导入笔记本', sectionName: '默认分区', sectionGroupPath: [], dateTime: localDate(), pageLevel: 1, inlinePageXml: raw }],
                }],
              }],
            };
            oneNoteSelectedPageIds = new Set([pageId]);
            oneNoteActivePreviewPage = oneNoteHierarchyState.notebooks[0].sections[0].pages[0];
            renderOneNoteHierarchyTree();
            find('#onenote-com-provider-badge').textContent = '已读取导出文件 · ' + file.name;
            find('#onenote-com-status').textContent = converted.fidelityAudit?.passed === false
              ? converted.fidelityAudit.summaryText
              : '已选 1 页';
            showOneNoteStep(1);
          } else {
            const converted = convertOneNoteToMarkdown(raw, {
              fileName: file.name,
              targetFolder: find('#onenote-com-target-folder')?.value.trim() || 'OneNote迁入',
              enableMathLatex: oneNoteMigrationOptions.enableMathLatex,
              expandMergedTables: oneNoteMigrationOptions.expandMergedTables,
              deduplicateAssets: oneNoteMigrationOptions.deduplicateAssets,
            });
            oneNoteArchive = { source: raw, name: file.name };
            oneNoteActivePreviewPage = { id: 'archive-file', name: converted.title, notebookName: '导出文件', sectionName: file.name, sectionGroupPath: [], pageLevel: 1 };
            oneNoteHierarchyState = {
              totalNotebooks: 1,
              totalSectionGroups: 0,
              totalSections: 1,
              totalPages: 1,
              notebooks: [{ name: '导出文件', sections: [{ name: file.name, displayPath: file.name, sectionGroupPath: [], pages: [oneNoteActivePreviewPage] }] }],
            };
            oneNoteSelectedPageIds = new Set(['archive-file']);
            renderOneNoteHierarchyTree();
            showOneNoteStep(1);
            find('#onenote-com-provider-badge').textContent = '已读取导出文件 · ' + file.name;
          }
        } catch (err) {
          reportOneNoteError(err);
        } finally {
          event.target.value = '';
        }
      });
      find('#onenote-com-commit-btn')?.addEventListener('click', () => commitOneNoteBatchImport(find('#onenote-open-after').checked).catch(reportOneNoteError));
    });
  }

  async function openOneNoteComDialog() {
    const dialog = ensureOneNoteComDialog();
    if (!dialog.open) dialog.showModal();
    showOneNoteStep(oneNoteHierarchyState ? 1 : 0);
  }

  return {
    openWebClipperDialog,
    drainIncomingClipperQueue,
    openOneNoteComDialog,
  };
}
