import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import {
  compileVaultPortableArchiveBytes,
  inspectAndVerifyVaultPortableArchive,
} from '../../../core/vault-snapshot.mjs';
import {
  inspectVaultEmbedReferences,
  repairBrokenNoteEmbedInSource,
  batchRepairNoteEmbedsInSource,
} from '../../../core/note-embeds.mjs';
import { previewVaultSearchAndReplace } from '../../../core/vault-doctor.mjs';
import {
  previewVaultYamlSchemaNormalization,
  auditVaultAssets,
  externalizeNoteInlineBase64Images,
} from '../../../core/yaml-schema-assets.mjs';
import {
  buildReleaseManifest,
  classifyAuthenticodeTrust,
  inspectOfflineUpgradeZipBytesAsync,
  compileOfflineDeltaBundleBytes,
  formatReleaseDiagnosticMarkdown,
} from '../../../core/release-delta-upgrader.mjs';
import { icon, escapeHtml, mountLazyDialogElement } from '../shell/app-template.js';
import { CURRENT_INKLOOM_VERSION } from '../shell/release-notes.js';

export function createVaultMaintenanceDialogs(ctx) {
  const find = selector => document.querySelector(selector);
  let lastArchiveBytesInMemory = null;
  let lastVerifiedVaultArchive = null;
  let activeEmbedInspectionReport = null;
  let activeVaultReplacePlan = null;
  let lastVaultReplaceRollback = null;
  let activeYamlSchemaPlan = null;
  let lastYamlSchemaRollback = null;
  let activeAssetAudit = null;
  let activeAssetFilter = 'all';
  const selectedOrphanAssetPaths = new Set();

  function buildLiveVaultNotesForInspection() {
    ctx.flushRichEditor();
    const activeId = ctx.getActiveNoteId();
    const activeSrc = ctx.getDocumentSource();
    return (ctx.getVaultState()?.notes || []).map(n =>
      n.id === activeId ? { ...n, source: activeSrc } : n,
    );
  }

  function formatByteSize(bytes = 0) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  // 1. Portable Vault Archive Dialog
  function ensureVaultArchiveDialog() {
    return mountLazyDialogElement('vault-archive-dialog', `
      <dialog id="vault-archive-dialog" class="quick-switcher-dialog vault-archive-dialog" aria-labelledby="vault-archive-title">
        <div class="dialog-heading">
          <h2 id="vault-archive-title">📦 全库便携归档 (.inkloom-vault.zip) 与 SHA-256 完整性验签还原</h2>
          <button type="button" class="icon-button" id="vault-archive-close-btn" aria-label="关闭全库便携归档">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <small id="vault-archive-summary">支持将当前知识库多级目录笔记与 SHA-256 签名清单打包为离线便携归档包，或选择归档包执行逐文件完整性验签与无损差异还原。</small>
            <div class="task-row-actions">
              <button type="button" class="primary-command" id="vault-archive-export-btn">📦 打包导出全库归档 (.zip)</button>
              <button type="button" class="small-command" id="vault-archive-verify-latest-btn" disabled>🛡️ 验签自检当前归档包</button>
              <button type="button" class="small-command" id="vault-archive-import-btn">🔍 选择归档包验签对账</button>
              <input type="file" id="vault-archive-file-input" accept=".zip,.inkloom-vault.zip" hidden>
              <button type="button" class="small-command" id="vault-archive-restore-btn" disabled>♻️ 无损还原缺失与变更笔记</button>
            </div>
          </div>
          <div class="segmented-control ux-pill-bar" id="vault-archive-stats-bar" aria-label="归档验签与对账统计"></div>
          <div class="note-diff-hunks-list" id="vault-archive-items-list" role="region" aria-label="归档文件校验与差异列表"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#vault-archive-close-btn')?.addEventListener('click', () => find('#vault-archive-dialog')?.close());
      find('#vault-archive-export-btn')?.addEventListener('click', () => {
        try {
          const liveNotes = buildLiveVaultNotesForInspection();
          const vaultState = ctx.getVaultState();
          const compiled = compileVaultPortableArchiveBytes(liveNotes, {
            vaultName: vaultState?.vaultName || '本地知识库',
            folders: vaultState?.folders || [],
            appVersion: CURRENT_INKLOOM_VERSION,
          });
          lastArchiveBytesInMemory = compiled.bytes;
          window.__inkloomLastVaultArchiveMeta = {
            fileName: compiled.fileName,
            noteCount: compiled.noteCount,
            archiveByteLength: compiled.archiveByteLength,
            manifestSha256: compiled.manifestSha256,
          };
          const verifyLatestBtn = find('#vault-archive-verify-latest-btn');
          if (verifyLatestBtn) verifyLatestBtn.disabled = false;
          const summaryEl = find('#vault-archive-summary');
          if (summaryEl) {
            summaryEl.textContent = `📦 已生成便携归档包：${compiled.fileName}（收录 ${compiled.noteCount} 篇笔记 · ${compiled.archiveByteLength} B · SHA-256: ${compiled.manifestSha256.slice(0, 16)}…）`;
          }
          const blob = new Blob([compiled.bytes], { type: 'application/zip' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = compiled.fileName;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1200);
          ctx.toast(`已打包导出《${compiled.fileName}》`);
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#vault-archive-verify-latest-btn')?.addEventListener('click', () => {
        if (!lastArchiveBytesInMemory) return;
        runVaultArchiveVerification(lastArchiveBytesInMemory).catch(ctx.showError);
      });
      find('#vault-archive-import-btn')?.addEventListener('click', () => {
        find('#vault-archive-file-input')?.click();
      });
      find('#vault-archive-file-input')?.addEventListener('change', async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          lastArchiveBytesInMemory = bytes;
          const verifyLatestBtn = find('#vault-archive-verify-latest-btn');
          if (verifyLatestBtn) verifyLatestBtn.disabled = false;
          await runVaultArchiveVerification(bytes);
        } catch (err) {
          ctx.showError(err);
        } finally {
          event.target.value = '';
        }
      });
      find('#vault-archive-restore-btn')?.addEventListener('click', async () => {
        if (!lastVerifiedVaultArchive?.valid || !lastVerifiedVaultArchive.restorableNotes?.length) return;
        const restoreBtn = find('#vault-archive-restore-btn');
        if (restoreBtn) restoreBtn.disabled = true;
        try {
          let restoredCount = 0;
          for (const item of lastVerifiedVaultArchive.restorableNotes) {
            await ctx.createPluginNote(item.stem, {
              folder: item.folder,
              source: item.source,
              background: true,
              overwrite: true,
            });
            if (item.currentNoteId && item.currentNoteId === ctx.getActiveNoteId()) {
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), item.source), 'command');
              ctx.flushRichEditor();
              await ctx.save();
            }
            restoredCount++;
          }
          await ctx.rebuildVaultGraph();
          if (lastArchiveBytesInMemory) {
            await runVaultArchiveVerification(lastArchiveBytesInMemory);
          }
          ctx.toast(`♻️ 已无损校验并还原 ${restoredCount} 篇笔记`);
        } catch (err) {
          ctx.showError(err);
        }
      });
    });
  }

  async function runVaultArchiveVerification(bytes) {
    const summaryEl = find('#vault-archive-summary');
    const statsBar = find('#vault-archive-stats-bar');
    const listEl = find('#vault-archive-items-list');
    const restoreBtn = find('#vault-archive-restore-btn');
    if (!statsBar || !listEl) return;

    const liveNotes = buildLiveVaultNotesForInspection();
    const report = await inspectAndVerifyVaultPortableArchive(bytes, liveNotes);
    lastVerifiedVaultArchive = report;

    statsBar.replaceChildren();
    listEl.replaceChildren();

    if (!report.valid) {
      if (restoreBtn) restoreBtn.disabled = true;
      if (summaryEl) summaryEl.textContent = `❌ ${report.error}`;
      const errPill = document.createElement('span');
      errPill.className = 'ai-sr-stat-pill';
      errPill.dataset.pillTone = 'rose';
      errPill.textContent = 'SHA-256 完整性校验失败 · 已阻断写入';
      statsBar.append(errPill);
      for (const bad of [...(report.missingEntries || []).map(p => ({ zipPath: p, reason: '归档缺失文件' })), ...(report.tamperedEntries || [])]) {
        const row = document.createElement('div');
        row.className = 'note-diff-hunk-card';
        row.innerHTML = `<strong>❌ ${escapeHtml(bad.zipPath)}</strong><small>${escapeHtml(bad.reason || '哈希不匹配')}</small>`;
        listEl.append(row);
      }
      return;
    }

    if (summaryEl) {
      summaryEl.textContent = `✅ 归档包《${report.manifest.vaultName}》SHA-256 签名与 ${report.verifiedEntryCount} 个文件逐项校验通过（签名：${report.manifestSha256.slice(0, 16)}…）`;
    }
    if (restoreBtn) {
      restoreBtn.disabled = report.restorableCount === 0;
    }
    for (const [txt, tone] of [
      [`✅ 验签通过 · ${report.verifiedNoteCount} 篇笔记`, 'emerald'],
      [`一致 ${report.unchangedCount} 篇`, 'teal'],
      [`变更 ${report.modifiedCount} 篇`, 'amber'],
      [`库内缺失 ${report.missingInVaultCount} 篇`, 'rose'],
      [`当前库新增 ${report.addedInVaultCount} 篇`, 'blue'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = txt;
      statsBar.append(pill);
    }

    for (const item of report.comparisonItems.slice(0, 80)) {
      const card = document.createElement('div');
      card.className = 'note-diff-hunk-card';
      card.dataset.archiveItemStatus = item.status;
      card.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><strong>${escapeHtml(item.relativePath)}</strong><span class="property-pill" data-pill-tone="${item.status === 'unchanged' ? 'emerald' : item.status === 'added-in-vault' ? 'blue' : 'amber'}">${escapeHtml(item.statusLabel)}</span></div><small>SHA-256: <code>${escapeHtml(item.sha256.slice(0, 20))}…</code> · ${item.bytes} B</small>`;
      listEl.append(card);
    }
  }

  function openVaultArchiveDialog() {
    const dialog = ensureVaultArchiveDialog();
    const verifyLatestBtn = find('#vault-archive-verify-latest-btn');
    if (verifyLatestBtn) verifyLatestBtn.disabled = !lastArchiveBytesInMemory;
    const statsBar = find('#vault-archive-stats-bar');
    const listEl = find('#vault-archive-items-list');
    if (statsBar && !statsBar.children.length) {
      const liveNotes = buildLiveVaultNotesForInspection();
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = 'teal';
      pill.textContent = `当前知识库《${ctx.getVaultState()?.vaultName || '本地知识库'}》 · 共 ${liveNotes.length} 篇笔记`;
      statsBar.append(pill);
    }
    if (listEl && !listEl.children.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = '点击上方「📦 打包导出全库归档 (.zip)」生成带 64 位 SHA-256 签名清单的便携包，或选择已有归档包进行完整性核验。';
      listEl.append(empty);
    }
    if (!dialog.open) dialog.showModal();
  }

  // 2. Embed Inspector Dialog
  function ensureEmbedInspectorDialog() {
    return mountLazyDialogElement('embed-inspector-dialog', `
      <dialog id="embed-inspector-dialog" class="quick-switcher-dialog embed-inspector-dialog" aria-labelledby="embed-inspector-title">
        <div class="dialog-heading">
          <h2 id="embed-inspector-title">🔗 跨笔记块引用与章节内嵌巡检对比台</h2>
          <button type="button" class="icon-button" id="embed-inspector-close-btn" aria-label="关闭内嵌引用巡检">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="embed-inspector-scope-select" style="margin:0;flex:1">巡检范围
              <select id="embed-inspector-scope-select" aria-label="选择跨笔记内嵌引用巡检范围">
                <option value="note">📄 当前笔记 ![[块/章节]] 内嵌引用</option>
                <option value="vault">🌐 全库全部跨笔记内嵌引用</option>
              </select>
            </label>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="embed-inspector-refresh-btn">刷新扫描</button>
              <button type="button" class="primary-command" id="embed-inspector-repair-all-btn" disabled>🔧 一键修复可对齐锚点</button>
            </div>
          </div>
          <div class="segmented-control ux-pill-bar" id="embed-inspector-stats-bar" aria-label="跨笔记内嵌引用健康统计"></div>
          <div class="note-diff-hunks-list" id="embed-inspector-list" role="region" aria-label="跨笔记内嵌引用明细列表"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#embed-inspector-close-btn')?.addEventListener('click', () => find('#embed-inspector-dialog')?.close());
      find('#embed-inspector-scope-select')?.addEventListener('change', () => renderEmbedInspectorDialog());
      find('#embed-inspector-refresh-btn')?.addEventListener('click', () => renderEmbedInspectorDialog());
      find('#embed-inspector-list')?.addEventListener('click', async event => {
        const jumpBtn = event.target.closest('[data-embed-jump-index]');
        if (jumpBtn && activeEmbedInspectionReport) {
          const item = activeEmbedInspectionReport.items[Number(jumpBtn.dataset.embedJumpIndex)];
          if (item?.targetNoteId) {
            find('#embed-inspector-dialog')?.close();
            await ctx.openVaultNoteById(item.targetNoteId, item.status === 'ready' ? item.fragment : '').catch(ctx.showError);
          }
          return;
        }
        const repairBtn = event.target.closest('[data-embed-repair-index]');
        if (repairBtn && activeEmbedInspectionReport) {
          const item = activeEmbedInspectionReport.items[Number(repairBtn.dataset.embedRepairIndex)];
          if (!item?.repairable) return;
          try {
            if (item.hostNoteId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              const curSrc = ctx.getDocumentSource();
              const repaired = repairBrokenNoteEmbedInSource(curSrc, item);
              if (repaired.changed) {
                ctx.changeDocument(minimalChange(curSrc, repaired.source), 'command');
                ctx.flushRichEditor();
                await ctx.save();
              }
            } else {
              const hostNote = (ctx.getVaultState()?.notes || []).find(n => n.id === item.hostNoteId);
              if (!hostNote) throw new Error('未找到宿主笔记');
              const repaired = repairBrokenNoteEmbedInSource(hostNote.source, item);
              if (repaired.changed) {
                await ctx.updateBackgroundNoteSource(hostNote.id, repaired.source, hostNote.source);
                await ctx.rebuildVaultGraph();
              }
            }
            renderEmbedInspectorDialog();
            ctx.toast(`✨ 已同步修复内嵌锚点为 #${item.suggestedFragment}`);
          } catch (err) {
            ctx.showError(err);
          }
        }
      });
      find('#embed-inspector-repair-all-btn')?.addEventListener('click', async () => {
        if (!activeEmbedInspectionReport?.repairableCount) return;
        try {
          const grouped = new Map();
          for (const item of activeEmbedInspectionReport.items.filter(i => i.repairable)) {
            if (!grouped.has(item.hostNoteId)) grouped.set(item.hostNoteId, []);
            grouped.get(item.hostNoteId).push(item);
          }
          let totalRepaired = 0;
          for (const [hostId, hostItems] of grouped.entries()) {
            if (hostId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              const curSrc = ctx.getDocumentSource();
              const batch = batchRepairNoteEmbedsInSource(curSrc, hostItems);
              if (batch.changed) {
                ctx.changeDocument(minimalChange(curSrc, batch.source), 'command');
                ctx.flushRichEditor();
                await ctx.save();
                totalRepaired += batch.repairedCount;
              }
            } else {
              const hostNote = (ctx.getVaultState()?.notes || []).find(n => n.id === hostId);
              if (!hostNote) continue;
              const batch = batchRepairNoteEmbedsInSource(hostNote.source, hostItems);
              if (batch.changed) {
                await ctx.updateBackgroundNoteSource(hostNote.id, batch.source, hostNote.source);
                totalRepaired += batch.repairedCount;
              }
            }
          }
          await ctx.rebuildVaultGraph();
          renderEmbedInspectorDialog();
          ctx.toast(`🔧 已批量对齐修复 ${totalRepaired} 处跨笔记内嵌引用`);
        } catch (err) {
          ctx.showError(err);
        }
      });
    });
  }

  function renderEmbedInspectorDialog() {
    const scope = find('#embed-inspector-scope-select')?.value || 'note';
    const statsBar = find('#embed-inspector-stats-bar');
    const listEl = find('#embed-inspector-list');
    const repairAllBtn = find('#embed-inspector-repair-all-btn');
    if (!statsBar || !listEl) return;

    const liveNotes = buildLiveVaultNotesForInspection();
    const report = inspectVaultEmbedReferences(liveNotes, {
      focusNoteId: scope === 'note' ? ctx.getActiveNoteId() : '',
    });
    activeEmbedInspectionReport = report;

    if (repairAllBtn) repairAllBtn.disabled = report.repairableCount === 0;
    statsBar.replaceChildren();
    for (const [txt, tone] of [
      [`总内嵌引用 ${report.totalEmbeds} 处`, 'teal'],
      [`正常同步 ${report.healthyCount} 处`, 'emerald'],
      [`断链/改名 ${report.brokenCount} 处`, report.brokenCount > 0 ? 'rose' : 'blue'],
      [`可自动对齐 ${report.repairableCount} 处`, 'amber'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = txt;
      statsBar.append(pill);
    }

    listEl.replaceChildren();
    if (!report.items.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = scope === 'note'
        ? '当前笔记暂无 ![[笔记#章节]] 或 ![[笔记#^block-id]] 内嵌引用，可切换上方下拉框巡检「全库全部跨笔记内嵌引用」。'
        : '全库当前未检测到跨笔记内嵌引用。';
      listEl.append(empty);
      return;
    }

    for (const [idx, item] of report.items.entries()) {
      const card = document.createElement('div');
      card.className = 'note-diff-hunk-card embed-inspector-card';
      card.dataset.embedStatus = item.status;
      const headRow = document.createElement('div');
      headRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap';
      const titleEl = document.createElement('strong');
      titleEl.textContent = `《${item.hostTitle}》 第 ${item.lineNum} 行 · ${item.raw}`;
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'task-row-actions';

      if (item.targetNoteId) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'small-command';
        jumpBtn.dataset.embedJumpIndex = String(idx);
        jumpBtn.textContent = '↗ 跳至源笔记';
        actionsWrap.append(jumpBtn);
      }

      if (item.repairable) {
        const fixBtn = document.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'primary-command';
        fixBtn.dataset.embedRepairIndex = String(idx);
        fixBtn.textContent = `✨ 修复为 #${item.suggestedFragment}`;
        actionsWrap.append(fixBtn);
      }

      headRow.append(titleEl, actionsWrap);
      card.append(headRow);

      const detailEl = document.createElement('small');
      if (item.status === 'ready') {
        detailEl.textContent = `✅ 已同步《${item.targetTitle}》${item.fragment ? ` · 锚点「${item.fragment}」` : ''}（共 ${item.previewLineCount} 行）：${item.previewExcerpt}`;
      } else {
        detailEl.textContent = `⚠️ 状态：${item.status}${item.suggestionReason ? ` — ${item.suggestionReason}` : ''}`;
      }
      card.append(detailEl);
      listEl.append(card);
    }
  }

  function openEmbedInspectorDialog(defaultScope = '') {
    const dialog = ensureEmbedInspectorDialog();
    const scopeSelect = find('#embed-inspector-scope-select');
    if (scopeSelect && (defaultScope === 'note' || defaultScope === 'vault')) {
      scopeSelect.value = defaultScope;
    }
    renderEmbedInspectorDialog();
    if (!dialog.open) dialog.showModal();
  }

  // 3. Vault Controlled Search & Replace Dialog
  function ensureVaultReplaceDialog() {
    return mountLazyDialogElement('vault-replace-dialog', `
      <dialog id="vault-replace-dialog" class="quick-switcher-dialog vault-replace-dialog" aria-labelledby="vault-replace-title">
        <div class="dialog-heading">
          <h2 id="vault-replace-title">🔍 全库跨文件受控预览查找替换与 YAML 属性改名</h2>
          <button type="button" class="icon-button" id="vault-replace-close-btn" aria-label="关闭全库查找替换">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="vault-replace-mode" style="margin:0;flex:1">替换模式
              <select id="vault-replace-mode" aria-label="选择全库替换模式">
                <option value="text">📝 跨文件正文查找与正则替换（保护代码块与双链目标）</option>
                <option value="yaml-key">🏷️ YAML Frontmatter 属性键名批量重命名</option>
              </select>
            </label>
            <label class="select-setting" for="vault-replace-folder" style="margin:0;flex:1">限定目录（可选）
              <input id="vault-replace-folder" type="text" placeholder="留空扫描全库，如：notes" aria-label="全库替换限定目录">
            </label>
          </div>
          <div class="vault-replace-inputs-row">
            <input id="vault-replace-query" type="text" placeholder="查找内容（或正则表达式 / 原 YAML 属性键名）..." aria-label="全库查找内容">
            <input id="vault-replace-replacement" type="text" placeholder="替换为（支持 $1 分组 / 新 YAML 属性键名）..." aria-label="全库替换为">
          </div>
          <div class="vault-replace-options-row" id="vault-replace-text-options">
            <label class="checkbox-setting"><input type="checkbox" id="vault-replace-regex">正则表达式</label>
            <label class="checkbox-setting"><input type="checkbox" id="vault-replace-case">区分大小写</label>
            <label class="checkbox-setting"><input type="checkbox" id="vault-replace-skip-code" checked>跳过代码块</label>
            <label class="checkbox-setting"><input type="checkbox" id="vault-replace-protect-links" checked>保护 [[双链]] 目标</label>
          </div>
          <div class="note-diff-toolbar">
            <small id="vault-replace-summary">先预览逐行红绿差异，确认无误后再批量写入；执行后自动保留内存安全回退点支持一键整批撤销。</small>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="vault-replace-preview-btn">🔍 预览全库差异</button>
              <button type="button" class="primary-command" id="vault-replace-apply-btn" disabled>✅ 执行受控替换</button>
              <button type="button" class="small-command" id="vault-replace-undo-btn" disabled>↩️ 撤销上次批量替换</button>
            </div>
          </div>
          <div class="segmented-control ux-pill-bar" id="vault-replace-stats-bar" aria-label="全库查找替换统计"></div>
          <div class="note-diff-hunks-list" id="vault-replace-preview-list" role="region" aria-label="全库查找替换逐行差异预览"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#vault-replace-close-btn')?.addEventListener('click', () => find('#vault-replace-dialog')?.close());
      find('#vault-replace-mode')?.addEventListener('change', () => {
        const modeVal = find('#vault-replace-mode')?.value || 'text';
        const textOpts = find('#vault-replace-text-options');
        if (textOpts) textOpts.hidden = modeVal === 'yaml-key';
        activeVaultReplacePlan = null;
        const applyBtn = find('#vault-replace-apply-btn');
        if (applyBtn) applyBtn.disabled = true;
      });
      find('#vault-replace-preview-btn')?.addEventListener('click', () => renderVaultReplacePreview());
      find('#vault-replace-apply-btn')?.addEventListener('click', async () => {
        if (!activeVaultReplacePlan?.notePlans?.length) return;
        const applyBtn = find('#vault-replace-apply-btn');
        if (applyBtn) applyBtn.disabled = true;
        try {
          const planToApply = activeVaultReplacePlan;
          let appliedFiles = 0;
          for (const plan of planToApply.notePlans) {
            if (plan.noteId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), plan.nextSource), 'command');
              ctx.flushRichEditor();
              await ctx.save();
              appliedFiles++;
            } else {
              const target = (ctx.getVaultState()?.notes || []).find(n => n.id === plan.noteId);
              if (!target) continue;
              await ctx.updateBackgroundNoteSource(target.id, plan.nextSource, target.source);
              appliedFiles++;
            }
          }
          lastVaultReplaceRollback = planToApply.rollbackSnapshot;
          activeVaultReplacePlan = null;
          await ctx.rebuildVaultGraph();
          const undoBtn = find('#vault-replace-undo-btn');
          if (undoBtn) undoBtn.disabled = !lastVaultReplaceRollback?.entries?.length;
          const summaryEl = find('#vault-replace-summary');
          if (summaryEl) {
            summaryEl.textContent = `✅ 已完成受控批量替换：共更新 ${appliedFiles} 篇笔记（${planToApply.totalReplacements} 处），可随时点击右侧「↩️ 撤销上次批量替换」一键无损回退`;
          }
          ctx.toast(`✅ 已批量替换 ${appliedFiles} 篇笔记（共 ${planToApply.totalReplacements} 处）`);
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#vault-replace-undo-btn')?.addEventListener('click', async () => {
        if (!lastVaultReplaceRollback?.entries?.length) return;
        const undoBtn = find('#vault-replace-undo-btn');
        if (undoBtn) undoBtn.disabled = true;
        try {
          const snap = lastVaultReplaceRollback;
          let revertedFiles = 0;
          for (const entry of snap.entries) {
            if (entry.noteId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), entry.originalSource), 'command');
              ctx.flushRichEditor();
              await ctx.save();
              revertedFiles++;
            } else {
              const target = (ctx.getVaultState()?.notes || []).find(n => n.id === entry.noteId);
              if (!target) continue;
              await ctx.updateBackgroundNoteSource(target.id, entry.originalSource, target.source);
              revertedFiles++;
            }
          }
          lastVaultReplaceRollback = null;
          await ctx.rebuildVaultGraph();
          const summaryEl = find('#vault-replace-summary');
          if (summaryEl) {
            summaryEl.textContent = `↩️ 已无损撤销上次批量替换，共还原 ${revertedFiles} 篇笔记至替换前原文`;
          }
          ctx.toast(`↩️ 已整批回退 ${revertedFiles} 篇笔记`);
        } catch (err) {
          ctx.showError(err);
        }
      });
    });
  }

  function renderVaultReplacePreview() {
    const mode = find('#vault-replace-mode')?.value || 'text';
    const query = find('#vault-replace-query')?.value ?? '';
    const replacement = find('#vault-replace-replacement')?.value ?? '';
    const folderPrefix = find('#vault-replace-folder')?.value ?? '';
    const useRegex = Boolean(find('#vault-replace-regex')?.checked);
    const caseSensitive = Boolean(find('#vault-replace-case')?.checked);
    const skipCodeBlocks = Boolean(find('#vault-replace-skip-code')?.checked);
    const protectWikiLinkTargets = Boolean(find('#vault-replace-protect-links')?.checked);

    const summaryEl = find('#vault-replace-summary');
    const statsBar = find('#vault-replace-stats-bar');
    const listEl = find('#vault-replace-preview-list');
    const applyBtn = find('#vault-replace-apply-btn');
    if (!statsBar || !listEl) return;

    try {
      const liveNotes = buildLiveVaultNotesForInspection();
      const preview = previewVaultSearchAndReplace(liveNotes, {
        mode,
        query,
        replacement,
        useRegex,
        caseSensitive,
        folderPrefix,
        skipCodeBlocks,
        protectWikiLinkTargets,
      });
      activeVaultReplacePlan = preview;
      if (applyBtn) applyBtn.disabled = preview.totalReplacements === 0;

      statsBar.replaceChildren();
      for (const [txt, tone] of [
        [`扫描笔记 ${preview.totalScannedNotes} 篇`, 'teal'],
        [`命中文件 ${preview.matchedNoteCount} 篇`, 'blue'],
        [`待替换 ${preview.totalReplacements} 处`, preview.totalReplacements > 0 ? 'amber' : 'emerald'],
        [mode === 'yaml-key' ? '模式 · YAML 键重命名' : `保护 · ${protectWikiLinkTargets ? '双链已保护' : '全匹配'}`, 'purple'],
      ]) {
        const pill = document.createElement('span');
        pill.className = 'ai-sr-stat-pill';
        pill.dataset.pillTone = tone;
        pill.textContent = txt;
        statsBar.append(pill);
      }

      if (summaryEl) {
        summaryEl.textContent = preview.totalReplacements > 0
          ? `🔍 预览就绪：共在 ${preview.matchedNoteCount} 篇笔记中命中 ${preview.totalReplacements} 处可安全替换项`
          : '未命中任何可替换项，请调整查找词或过滤范围';
      }

      listEl.replaceChildren();
      if (!preview.notePlans.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-state';
        empty.textContent = '当前条件下暂无匹配结果。';
        listEl.append(empty);
        return;
      }

      for (const plan of preview.notePlans.slice(0, 60)) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card vault-replace-card';
        card.dataset.replaceNoteId = plan.noteId;
        const head = document.createElement('div');
        head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px';
        head.innerHTML = `<strong>《${escapeHtml(plan.title)}》 <small style="font-weight:400;opacity:0.75">(${escapeHtml(plan.relativePath)})</small></strong><span class="property-pill" data-pill-tone="amber">${plan.replacementCount} 处变更</span>`;
        card.append(head);

        const diffWrap = document.createElement('div');
        diffWrap.className = 'vault-replace-diff-lines';
        for (const diff of plan.lineDiffs) {
          const lineBox = document.createElement('div');
          lineBox.className = 'vault-replace-diff-pair';
          lineBox.innerHTML =
            `<div class="diff-line diff-removed"><span>L${diff.lineNum} -</span><code>${escapeHtml(diff.beforeLine)}</code></div>` +
            `<div class="diff-line diff-added"><span>L${diff.lineNum} +</span><code>${escapeHtml(diff.afterLine)}</code></div>`;
          diffWrap.append(lineBox);
        }
        card.append(diffWrap);
        listEl.append(card);
      }
    } catch (err) {
      activeVaultReplacePlan = null;
      if (applyBtn) applyBtn.disabled = true;
      ctx.showError(err);
    }
  }

  function openVaultReplaceDialog() {
    const dialog = ensureVaultReplaceDialog();
    const queryInput = find('#vault-replace-query');
    const replaceInput = find('#vault-replace-replacement');
    const localSearchVal = find('#search-input')?.value || '';
    const localReplaceVal = find('#replace-input')?.value || '';
    if (queryInput && !queryInput.value && localSearchVal) {
      queryInput.value = localSearchVal;
    }
    if (replaceInput && !replaceInput.value && localReplaceVal) {
      replaceInput.value = localReplaceVal;
    }
    const undoBtn = find('#vault-replace-undo-btn');
    if (undoBtn) undoBtn.disabled = !lastVaultReplaceRollback?.entries?.length;
    const modeVal = find('#vault-replace-mode')?.value || 'text';
    const textOpts = find('#vault-replace-text-options');
    if (textOpts) textOpts.hidden = modeVal === 'yaml-key';
    if (!dialog.open) dialog.showModal();
    queryInput?.focus();
  }

  // 4. YAML Schema Normalizer Dialog
  function ensureYamlSchemaDialog() {
    return mountLazyDialogElement('yaml-schema-dialog', `
      <dialog id="yaml-schema-dialog" class="quick-switcher-dialog yaml-schema-dialog" aria-labelledby="yaml-schema-title">
        <div class="dialog-heading">
          <h2 id="yaml-schema-title">🧬 全库 YAML 属性模式规范器与元数据一致性体检</h2>
          <button type="button" class="icon-button" id="yaml-schema-close-btn" aria-label="关闭属性模式规范器">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <label class="select-setting" for="yaml-schema-folder-input">限定目录（可选）
              <input id="yaml-schema-folder-input" type="text" placeholder="留空扫描全库，如：notes" aria-label="YAML 规范化限定目录">
            </label>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="yaml-schema-scan-btn">🔍 扫描属性模式与差异</button>
              <button type="button" class="primary-command" id="yaml-schema-apply-btn" disabled>✅ 执行受控规范化</button>
              <button type="button" class="small-command" id="yaml-schema-undo-btn" disabled>↩️ 撤销上次属性规范化</button>
            </div>
          </div>
          <div class="vault-replace-options-row" id="yaml-schema-options-row">
            <label class="checkbox-setting"><input type="checkbox" id="yaml-schema-opt-dates" checked>统一日期 YYYY-MM-DD</label>
            <label class="checkbox-setting"><input type="checkbox" id="yaml-schema-opt-lists" checked>规范化 tags / aliases 数组</label>
            <label class="checkbox-setting"><input type="checkbox" id="yaml-schema-opt-status" checked>对齐 status 同义枚举</label>
            <label class="checkbox-setting"><input type="checkbox" id="yaml-schema-opt-numbers" checked>修正数值字段引号</label>
            <label class="checkbox-setting"><input type="checkbox" id="yaml-schema-opt-empty" checked>清理空白冗余属性键</label>
          </div>
          <small id="yaml-schema-summary">保留 YAML 注释、UTF-8 BOM 与 CRLF 行尾，缺失日期绝不虚构，非法公历日期（如 02-30）仅预警不篡改。</small>
          <div class="segmented-control ux-pill-bar" id="yaml-schema-stats-bar" aria-label="全库 YAML 属性模式统计"></div>
          <div class="note-diff-hunks-list" id="yaml-schema-preview-list" role="region" aria-label="YAML 属性模式与待规范化笔记明细"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#yaml-schema-close-btn')?.addEventListener('click', () => find('#yaml-schema-dialog')?.close());
      find('#yaml-schema-scan-btn')?.addEventListener('click', () => renderYamlSchemaPreview());
      find('#yaml-schema-options-row')?.addEventListener('change', () => renderYamlSchemaPreview());
      find('#yaml-schema-apply-btn')?.addEventListener('click', async () => {
        if (!activeYamlSchemaPlan?.notePlans?.length) return;
        const applyBtn = find('#yaml-schema-apply-btn');
        if (applyBtn) applyBtn.disabled = true;
        try {
          const planToApply = activeYamlSchemaPlan;
          let updatedCount = 0;
          for (const plan of planToApply.notePlans) {
            if (plan.noteId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), plan.nextSource), 'command');
              ctx.flushRichEditor();
              await ctx.save();
              updatedCount++;
            } else {
              const target = (ctx.getVaultState()?.notes || []).find(n => n.id === plan.noteId);
              if (!target) continue;
              await ctx.updateBackgroundNoteSource(target.id, plan.nextSource, target.source);
              updatedCount++;
            }
          }
          lastYamlSchemaRollback = planToApply.rollbackSnapshot;
          activeYamlSchemaPlan = null;
          await ctx.rebuildVaultGraph();
          const undoBtn = find('#yaml-schema-undo-btn');
          if (undoBtn) undoBtn.disabled = !lastYamlSchemaRollback?.entries?.length;
          renderYamlSchemaPreview();
          const summaryEl = find('#yaml-schema-summary');
          if (summaryEl) {
            summaryEl.textContent = `✅ 已完成 YAML 属性规范化：共更新 ${updatedCount} 篇笔记（${planToApply.totalFieldChanges} 项属性），可点击右侧「↩️ 撤销上次属性规范化」一键回退`;
          }
          ctx.toast(`✅ 已规范化 ${updatedCount} 篇笔记的 YAML 元数据`);
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#yaml-schema-undo-btn')?.addEventListener('click', async () => {
        if (!lastYamlSchemaRollback?.entries?.length) return;
        const undoBtn = find('#yaml-schema-undo-btn');
        if (undoBtn) undoBtn.disabled = true;
        try {
          const snap = lastYamlSchemaRollback;
          let reverted = 0;
          for (const entry of snap.entries) {
            if (entry.noteId === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), entry.originalSource), 'command');
              ctx.flushRichEditor();
              await ctx.save();
              reverted++;
            } else {
              const target = (ctx.getVaultState()?.notes || []).find(n => n.id === entry.noteId);
              if (!target) continue;
              await ctx.updateBackgroundNoteSource(target.id, entry.originalSource, target.source);
              reverted++;
            }
          }
          lastYamlSchemaRollback = null;
          await ctx.rebuildVaultGraph();
          renderYamlSchemaPreview();
          const summaryEl = find('#yaml-schema-summary');
          if (summaryEl) {
            summaryEl.textContent = `↩️ 已无损撤销上次属性规范化，共还原 ${reverted} 篇笔记至原文件字节`;
          }
          ctx.toast(`↩️ 已回退 ${reverted} 篇笔记的 YAML 属性`);
        } catch (err) {
          ctx.showError(err);
        }
      });
    });
  }

  function renderYamlSchemaPreview() {
    const folderPrefix = find('#yaml-schema-folder-input')?.value?.trim() || '';
    const normalizeDates = Boolean(find('#yaml-schema-opt-dates')?.checked);
    const normalizeTagsAndAliases = Boolean(find('#yaml-schema-opt-lists')?.checked);
    const normalizeStatusSynonyms = Boolean(find('#yaml-schema-opt-status')?.checked);
    const coerceNumericKeys = Boolean(find('#yaml-schema-opt-numbers')?.checked);
    const pruneEmptyKeys = Boolean(find('#yaml-schema-opt-empty')?.checked);

    const summaryEl = find('#yaml-schema-summary');
    const statsBar = find('#yaml-schema-stats-bar');
    const listEl = find('#yaml-schema-preview-list');
    const applyBtn = find('#yaml-schema-apply-btn');
    if (!statsBar || !listEl) return;

    try {
      const liveNotes = buildLiveVaultNotesForInspection();
      const preview = previewVaultYamlSchemaNormalization(liveNotes, {
        folderPrefix,
        normalizeDates,
        normalizeTagsAndAliases,
        normalizeStatusSynonyms,
        coerceNumericKeys,
        pruneEmptyKeys,
      });
      activeYamlSchemaPlan = preview;
      if (applyBtn) applyBtn.disabled = preview.affectedNoteCount === 0;

      statsBar.replaceChildren();
      for (const [txt, tone] of [
        [`扫描笔记 ${preview.scannedNoteCount} 篇`, 'teal'],
        [`属性键 ${preview.discoveredKeyCount} 项`, 'blue'],
        [`待规范化 ${preview.affectedNoteCount} 篇 (${preview.totalFieldChanges} 处)`, preview.affectedNoteCount > 0 ? 'amber' : 'emerald'],
        [`异常预警 ${preview.invalidWarnings.length} 项`, preview.invalidWarnings.length > 0 ? 'rose' : 'emerald'],
      ]) {
        const pill = document.createElement('span');
        pill.className = 'ai-sr-stat-pill';
        pill.dataset.pillTone = tone;
        pill.textContent = txt;
        statsBar.append(pill);
      }

      if (summaryEl) {
        summaryEl.textContent = preview.affectedNoteCount > 0
          ? `🧬 检测到 ${preview.affectedNoteCount} 篇笔记共 ${preview.totalFieldChanges} 处属性可自动规范化（保留注释与 BOM/CRLF）`
          : '✅ 当前扫描范围内全部 YAML Frontmatter 属性格式均已规范一致';
      }

      listEl.replaceChildren();
      if (preview.schemaSummary.length) {
        const schemaCard = document.createElement('div');
        schemaCard.className = 'note-diff-hunk-card';
        schemaCard.dataset.yamlSchemaSection = 'schema-overview';
        const head = document.createElement('strong');
        head.textContent = `📊 全库属性键模式概览（Top ${Math.min(12, preview.schemaSummary.length)} 项）`;
        const badgesWrap = document.createElement('div');
        badgesWrap.className = 'vault-replace-options-row';
        for (const item of preview.schemaSummary.slice(0, 12)) {
          const chip = document.createElement('span');
          chip.className = 'property-pill';
          chip.dataset.pillTone = item.anomalyCount > 0 ? 'amber' : 'teal';
          chip.textContent = `${item.key}: ${item.dominantType} (${item.noteCount}篇${item.anomalyCount ? ` · 待修${item.anomalyCount}` : ''})`;
          badgesWrap.append(chip);
        }
        schemaCard.append(head, badgesWrap);
        listEl.append(schemaCard);
      }

      for (const warn of preview.invalidWarnings) {
        const warnCard = document.createElement('div');
        warnCard.className = 'note-diff-hunk-card';
        warnCard.dataset.yamlSchemaWarning = warn.noteId;
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'home-task-title';
        openBtn.textContent = `⚠ 《${warn.title}》 (${warn.relativePath}) — ${warn.reason}`;
        openBtn.onclick = () => {
          find('#yaml-schema-dialog')?.close();
          ctx.openVaultNoteById(warn.noteId).catch(ctx.showError);
        };
        warnCard.append(openBtn);
        listEl.append(warnCard);
      }

      for (const plan of preview.notePlans.slice(0, 60)) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card';
        card.dataset.yamlPlanNoteId = plan.noteId;
        const head = document.createElement('div');
        head.className = 'note-diff-hunk-head';
        const titleStrong = document.createElement('strong');
        titleStrong.textContent = `《${plan.title}》 (${plan.relativePath})`;
        const countBadge = document.createElement('span');
        countBadge.className = 'property-pill';
        countBadge.dataset.pillTone = 'amber';
        countBadge.textContent = `${plan.changeCount} 项规范化`;
        head.append(titleStrong, countBadge);
        card.append(head);

        const diffWrap = document.createElement('div');
        diffWrap.className = 'vault-replace-diff-lines';
        for (const ch of plan.changes) {
          const lineBox = document.createElement('div');
          lineBox.className = 'vault-replace-diff-pair';
          lineBox.innerHTML =
            `<div class="diff-line diff-removed"><span>${escapeHtml(ch.key)} -</span><code>${escapeHtml(ch.beforeDisplay)}</code></div>` +
            `<div class="diff-line diff-added"><span>${escapeHtml(ch.key)} +</span><code>${escapeHtml(ch.afterDisplay)}</code></div>`;
          diffWrap.append(lineBox);
        }
        card.append(diffWrap);
        listEl.append(card);
      }
    } catch (err) {
      activeYamlSchemaPlan = null;
      if (applyBtn) applyBtn.disabled = true;
      ctx.showError(err);
    }
  }

  function openYamlSchemaDialog() {
    const dialog = ensureYamlSchemaDialog();
    const undoBtn = find('#yaml-schema-undo-btn');
    if (undoBtn) undoBtn.disabled = !lastYamlSchemaRollback?.entries?.length;
    renderYamlSchemaPreview();
    if (!dialog.open) dialog.showModal();
    find('#yaml-schema-scan-btn')?.focus();
  }

  // 5. Asset Manager Dialog
  function ensureAssetManagerDialog() {
    return mountLazyDialogElement('asset-manager-dialog', `
      <dialog id="asset-manager-dialog" class="quick-switcher-dialog asset-manager-dialog" aria-labelledby="asset-manager-title">
        <div class="dialog-heading">
          <h2 id="asset-manager-title">🖼️ 笔记本地图片与附件管家 · 孤立附件与 Base64 瘦身</h2>
          <button type="button" class="icon-button" id="asset-manager-close-btn" aria-label="关闭图片与附件管家">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <div class="segmented-control ux-pill-bar" id="asset-manager-filter-bar" role="tablist" aria-label="附件管家筛选分类">
              <button type="button" class="ux-pill-option" role="tab" data-asset-filter="all" data-pill-tone="teal" aria-selected="true" tabindex="0">全部概览</button>
              <button type="button" class="ux-pill-option" role="tab" data-asset-filter="inline" data-pill-tone="purple" aria-selected="false" tabindex="-1">内嵌 Base64</button>
              <button type="button" class="ux-pill-option" role="tab" data-asset-filter="orphan" data-pill-tone="amber" aria-selected="false" tabindex="-1">孤立未引用</button>
              <button type="button" class="ux-pill-option" role="tab" data-asset-filter="broken" data-pill-tone="rose" aria-selected="false" tabindex="-1">失效路径</button>
              <button type="button" class="ux-pill-option" role="tab" data-asset-filter="referenced" data-pill-tone="emerald" aria-selected="false" tabindex="-1">正常引用</button>
            </div>
            <div class="task-row-actions">
              <button type="button" class="small-command" id="asset-manager-scan-btn">🔄 重新扫描</button>
              <button type="button" class="primary-command" id="asset-manager-extract-base64-btn" disabled>📦 转存内嵌 Base64 为本地图</button>
              <button type="button" class="small-command" id="asset-manager-clean-orphans-btn" disabled>🗑️ 清理已勾选孤立附件</button>
            </div>
          </div>
          <small id="asset-manager-summary">自动保护 raw/ 只读研究资料仓与代码块内示例语法；支持将笔记内嵌大体积 Base64 图片转存至 assets/ 相对路径。</small>
          <div class="segmented-control ux-pill-bar" id="asset-manager-stats-bar" aria-label="本地图片与附件扫描统计"></div>
          <div class="note-diff-hunks-list" id="asset-manager-list" role="region" aria-label="本地图片与附件巡检明细列表"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#asset-manager-close-btn')?.addEventListener('click', () => find('#asset-manager-dialog')?.close());
      find('#asset-manager-scan-btn')?.addEventListener('click', () => {
        refreshAssetManagerScan().catch(ctx.showError);
      });
      find('#asset-manager-filter-bar')?.addEventListener('click', event => {
        const btn = event.target.closest('[data-asset-filter]');
        if (!btn) return;
        activeAssetFilter = btn.dataset.assetFilter || 'all';
        renderAssetManagerList();
      });
      find('#asset-manager-extract-base64-btn')?.addEventListener('click', async () => {
        const extractBtn = find('#asset-manager-extract-base64-btn');
        if (extractBtn) extractBtn.disabled = true;
        try {
          const liveNotes = buildLiveVaultNotesForInspection();
          let savedAssetsCount = 0;
          let updatedNotesCount = 0;
          for (const note of liveNotes) {
            const extRes = externalizeNoteInlineBase64Images(note, { targetFolder: 'assets', minInlineBytes: 0 });
            if (!extRes.changed || !extRes.extractedAssets.length) continue;
            for (const asset of extRes.extractedAssets) {
              await ctx.call('saveVaultAsset', {
                relativePath: asset.relativePath,
                base64Data: asset.base64Data,
                mimeType: asset.mimeType,
              });
              savedAssetsCount++;
            }
            if (note.id === ctx.getActiveNoteId()) {
              ctx.flushRichEditor();
              ctx.changeDocument(minimalChange(ctx.getDocumentSource(), extRes.nextSource), 'command');
              ctx.flushRichEditor();
              await ctx.save();
            } else {
              const target = (ctx.getVaultState()?.notes || []).find(n => n.id === note.id);
              if (target) {
                await ctx.updateBackgroundNoteSource(target.id, extRes.nextSource, target.source);
              }
            }
            updatedNotesCount++;
          }
          await ctx.rebuildVaultGraph();
          await refreshAssetManagerScan();
          const summaryEl = find('#asset-manager-summary');
          if (summaryEl) {
            summaryEl.textContent = `📦 已成功将 ${updatedNotesCount} 篇笔记中的 ${savedAssetsCount} 张内嵌 Base64 图片转存至 assets/ 目录并改写相对链接`;
          }
          ctx.toast(`📦 已外置转存 ${savedAssetsCount} 张本地图片至 assets/`);
        } catch (err) {
          ctx.showError(err);
        }
      });
      find('#asset-manager-clean-orphans-btn')?.addEventListener('click', async () => {
        if (!selectedOrphanAssetPaths.size) return;
        const cleanBtn = find('#asset-manager-clean-orphans-btn');
        if (cleanBtn) cleanBtn.disabled = true;
        try {
          const toDelete = [...selectedOrphanAssetPaths];
          const res = await ctx.call('deleteVaultAssets', { relativePaths: toDelete });
          selectedOrphanAssetPaths.clear();
          await refreshAssetManagerScan();
          const summaryEl = find('#asset-manager-summary');
          if (summaryEl) {
            summaryEl.textContent = `🗑️ 已安全清理 ${res?.deletedCount || 0} 个未引用孤立附件（释放 ${formatByteSize(res?.freedBytes || 0)}）`;
          }
          ctx.toast(`🗑️ 已清理 ${res?.deletedCount || 0} 个孤立附件`);
        } catch (err) {
          ctx.showError(err);
        }
      });
    });
  }

  async function refreshAssetManagerScan() {
    const summaryEl = find('#asset-manager-summary');
    const statsBar = find('#asset-manager-stats-bar');
    const extractBtn = find('#asset-manager-extract-base64-btn');
    const cleanBtn = find('#asset-manager-clean-orphans-btn');
    if (!statsBar) return;

    const [assetResp, rawResp] = await Promise.all([
      ctx.call('scanVaultAssets').catch(() => ({ assets: [] })),
      ctx.call('scanRawFiles').catch(() => ({ rawFiles: [] })),
    ]);
    const liveNotes = buildLiveVaultNotesForInspection();
    const audit = auditVaultAssets(liveNotes, assetResp?.assets || [], {
      rawFiles: rawResp?.rawFiles || [],
      minInlineBytes: 0,
    });
    activeAssetAudit = audit;

    const currentOrphanSet = new Set(audit.orphanAssets.map(a => a.relativePath));
    for (const sel of [...selectedOrphanAssetPaths]) {
      if (!currentOrphanSet.has(sel)) selectedOrphanAssetPaths.delete(sel);
    }

    if (extractBtn) extractBtn.disabled = audit.inlineBase64Count === 0;
    if (cleanBtn) cleanBtn.disabled = selectedOrphanAssetPaths.size === 0;

    statsBar.replaceChildren();
    for (const [txt, tone] of [
      [`本地附件 ${audit.totalAssetFiles} 个 (${formatByteSize(audit.totalAssetBytes)})`, 'teal'],
      [`正常引用 ${audit.referencedCount} 个`, 'emerald'],
      [`孤立未引用 ${audit.orphanCount} 个 (${formatByteSize(audit.orphanBytes)})`, audit.orphanCount > 0 ? 'amber' : 'blue'],
      [`失效路径 ${audit.brokenCount} 处`, audit.brokenCount > 0 ? 'rose' : 'emerald'],
      [`内嵌 Base64 图 ${audit.inlineBase64Count} 处`, audit.inlineBase64Count > 0 ? 'purple' : 'blue'],
    ]) {
      const pill = document.createElement('span');
      pill.className = 'ai-sr-stat-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = txt;
      statsBar.append(pill);
    }

    if (summaryEl) {
      summaryEl.textContent = `🖼️ 扫描完成：已引用附件 ${audit.referencedCount} 个 · 孤立未引用 ${audit.orphanCount} 个 · 失效路径 ${audit.brokenCount} 处 · 可外置瘦身内嵌 Base64 图 ${audit.inlineBase64Count} 处`;
    }
    renderAssetManagerList();
  }

  function renderAssetManagerList() {
    const listEl = find('#asset-manager-list');
    const cleanBtn = find('#asset-manager-clean-orphans-btn');
    const filterBar = find('#asset-manager-filter-bar');
    if (!listEl || !activeAssetAudit) return;

    if (filterBar) {
      for (const btn of filterBar.querySelectorAll('[data-asset-filter]')) {
        const selected = btn.dataset.assetFilter === activeAssetFilter;
        btn.setAttribute('aria-selected', String(selected));
        btn.tabIndex = selected ? 0 : -1;
      }
    }
    if (cleanBtn) cleanBtn.disabled = selectedOrphanAssetPaths.size === 0;

    listEl.replaceChildren();
    const audit = activeAssetAudit;
    const showInline = activeAssetFilter === 'all' || activeAssetFilter === 'inline';
    const showOrphan = activeAssetFilter === 'all' || activeAssetFilter === 'orphan';
    const showBroken = activeAssetFilter === 'all' || activeAssetFilter === 'broken';
    const showReferenced = activeAssetFilter === 'all' || activeAssetFilter === 'referenced';

    if (showInline) {
      for (const img of audit.inlineBase64Images) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card';
        card.dataset.assetItemKind = 'inline-base64';
        const head = document.createElement('div');
        head.className = 'note-diff-hunk-head';
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'home-task-title';
        jumpBtn.textContent = `📦 内嵌 Base64 图：《${img.noteTitle}》第 ${img.lineNum} 行 → 将转存为 ${img.suggestedAssetPath}`;
        jumpBtn.onclick = () => {
          find('#asset-manager-dialog')?.close();
          ctx.openVaultNoteById(img.noteId).catch(ctx.showError);
        };
        const sizePill = document.createElement('span');
        sizePill.className = 'property-pill';
        sizePill.dataset.pillTone = 'purple';
        sizePill.textContent = `${img.mimeType} · 约 ${formatByteSize(img.estimatedBytes)}`;
        head.append(jumpBtn, sizePill);
        card.append(head);
        listEl.append(card);
      }
    }

    if (showOrphan) {
      for (const orphan of audit.orphanAssets) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card';
        card.dataset.assetItemKind = 'orphan';
        card.dataset.orphanPath = orphan.relativePath;
        const head = document.createElement('div');
        head.className = 'note-diff-hunk-head';
        const label = document.createElement('label');
        label.className = 'checkbox-setting';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.dataset.orphanCheckbox = orphan.relativePath;
        cb.checked = selectedOrphanAssetPaths.has(orphan.relativePath);
        cb.onchange = () => {
          if (cb.checked) selectedOrphanAssetPaths.add(orphan.relativePath);
          else selectedOrphanAssetPaths.delete(orphan.relativePath);
          if (cleanBtn) cleanBtn.disabled = selectedOrphanAssetPaths.size === 0;
        };
        const textSpan = document.createElement('span');
        textSpan.textContent = `🧹 孤立未引用附件：${orphan.relativePath}`;
        label.append(cb, textSpan);
        const sizePill = document.createElement('span');
        sizePill.className = 'property-pill';
        sizePill.dataset.pillTone = 'amber';
        sizePill.textContent = formatByteSize(orphan.sizeBytes);
        head.append(label, sizePill);
        card.append(head);
        listEl.append(card);
      }
    }

    if (showBroken) {
      for (const brk of audit.brokenReferences) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card';
        card.dataset.assetItemKind = 'broken';
        const head = document.createElement('div');
        head.className = 'note-diff-hunk-head';
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'home-task-title';
        jumpBtn.textContent = `❌ 失效图片/附件路径：《${brk.noteTitle}》第 ${brk.lineNum} 行 → ${brk.rawTarget}`;
        jumpBtn.onclick = () => {
          find('#asset-manager-dialog')?.close();
          ctx.openVaultNoteById(brk.noteId).catch(ctx.showError);
        };
        const pill = document.createElement('span');
        pill.className = 'property-pill';
        pill.dataset.pillTone = 'rose';
        pill.textContent = '缺失目标文件';
        head.append(jumpBtn, pill);
        card.append(head);
        listEl.append(card);
      }
    }

    if (showReferenced) {
      for (const ref of audit.referencedAssets) {
        const card = document.createElement('div');
        card.className = 'note-diff-hunk-card';
        card.dataset.assetItemKind = 'referenced';
        const head = document.createElement('div');
        head.className = 'note-diff-hunk-head';
        const titleStrong = document.createElement('strong');
        titleStrong.textContent = `✅ ${ref.relativePath}（被 ${ref.referencedBy.map(r => `《${r.noteTitle}》`).slice(0, 3).join('、')} 等 ${ref.referencedBy.length} 处引用）`;
        const pill = document.createElement('span');
        pill.className = 'property-pill';
        pill.dataset.pillTone = 'emerald';
        pill.textContent = formatByteSize(ref.sizeBytes);
        head.append(titleStrong, pill);
        card.append(head);
        listEl.append(card);
      }
    }

    if (!listEl.children.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = '当前筛选分类下暂无条目。';
      listEl.append(empty);
    }
  }

  async function openAssetManagerDialog() {
    const dialog = ensureAssetManagerDialog();
    activeAssetFilter = 'all';
    selectedOrphanAssetPaths.clear();
    if (!dialog.open) dialog.showModal();
    await refreshAssetManagerScan().catch(ctx.showError);
  }

  // 6. Version Signature Guide & GGUF-Preserving Offline Delta Upgrader (RELEASE-001)
  let releaseNativeStatus = null;
  let releaseInspectedUpgrade = null;
  let releaseInspectedZipBytes = null;

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function buildBrowserBaselineManifest() {
    const enc = new TextEncoder();
    return buildReleaseManifest({
      version: CURRENT_INKLOOM_VERSION,
      releaseName: `Inkloom-${CURRENT_INKLOOM_VERSION}`,
      authenticode: { authenticodeStatus: 'NotSigned', hasCertificate: false },
      files: [
        { path: 'Inkloom.exe', content: enc.encode(`MZ-INKLOOM-${CURRENT_INKLOOM_VERSION}-PORTABLE`) },
        { path: 'Inkloom.resources', content: enc.encode(`INKLOOM-RESOURCES-${CURRENT_INKLOOM_VERSION}`) },
        { path: 'WebView2Loader.dll', content: enc.encode('WEBVIEW2-LOADER-SHARED-X64') },
      ],
    });
  }

  function getActiveBaselineManifest() {
    if (releaseNativeStatus?.stagedManifest?.schema === 'inkloom.release-manifest/v1') {
      return releaseNativeStatus.stagedManifest;
    }
    if (releaseNativeStatus?.currentManifest?.schema === 'inkloom.release-manifest/v1') {
      return releaseNativeStatus.currentManifest;
    }
    return buildBrowserBaselineManifest();
  }

  function buildSmartScreenStepsForClass(authClass) {
    if (authClass.tier === 'commercial-trusted') {
      return [
        '当前 Inkloom.exe 已附带通过操作系统信任链校验的代码签名证书，Windows SmartScreen 默认直接放行。',
        '每次离线升级仍强制执行 release-manifest.json 全文件 SHA-256 完整性对账。',
      ];
    }
    if (authClass.tier === 'self-signed') {
      return [
        '开发者自签名版本：若尚未将公钥 .cer 导入本机「当前用户 → 受信任的根证书颁发机构」，Windows SmartScreen 可能提示未知发布者。',
        '核对与本发行版同目录的 release-manifest.json SHA-256 指纹一致后，可在 SmartScreen 点击「更多信息 → 仍要运行」安全启动。',
      ];
    }
    if (authClass.tier === 'invalid-signature') {
      return [
        '警告：检测到二进制签名损坏或篡改，请勿运行该文件，离线差分升级器已自动阻断写入。',
      ];
    }
    return [
      '开源便携未签名版：Windows SmartScreen 首次启动新版本时可能显示「Windows 已保护你的电脑」。',
      '请先在本窗口核验升级包 release-manifest.json 全部文件 SHA-256 通过后，点击 SmartScreen「更多信息 → 仍要运行」即可安全使用。',
    ];
  }

  function renderReleaseUpgraderDialog() {
    const summaryEl = find('#release-upgrader-summary');
    const pillsEl = find('#release-upgrader-stats-bar');
    const listEl = find('#release-upgrader-items-list');
    const stageBtn = find('#release-upgrader-stage-btn');
    const rollbackBtn = find('#release-upgrader-rollback-btn');
    const revealBtn = find('#release-upgrader-reveal-btn');
    if (!summaryEl || !pillsEl || !listEl) return;

    const baselineManifest = getActiveBaselineManifest();
    const authClass = classifyAuthenticodeTrust(
      releaseNativeStatus?.authenticode || baselineManifest?.authenticode || {},
    );
    const authTone = authClass.tier === 'commercial-trusted'
      ? 'emerald'
      : authClass.tier === 'invalid-signature'
        ? 'rose'
        : 'amber';
    const ggufModels = Array.isArray(releaseNativeStatus?.ggufModels) ? releaseNativeStatus.ggufModels : [];
    const ggufTotalBytes = Number(releaseNativeStatus?.ggufTotalBytes) || 0;
    const canRollback = Boolean(releaseNativeStatus?.canRollbackStaged);

    if (stageBtn) {
      stageBtn.disabled = !(ctx.desktop && releaseInspectedUpgrade?.ok && releaseInspectedZipBytes?.length);
    }
    if (rollbackBtn) {
      rollbackBtn.disabled = !(ctx.desktop && canRollback);
    }
    if (revealBtn) {
      revealBtn.hidden = !ctx.desktop;
    }

    summaryEl.textContent = ctx.desktop
      ? `当前版本 v${CURRENT_INKLOOM_VERSION} · ${authClass.badge} · 已保护本地 GGUF 模型 ${ggufModels.length} 个（${formatByteSize(ggufTotalBytes)}）与外部知识库零改动。离线差分仅写入独立 staged-release 目录，绝不覆盖正在运行的程序。`
      : `当前预览环境 v${CURRENT_INKLOOM_VERSION} · 支持离线 .zip / .inkloom-delta.zip 清单 SHA-256 验签与文件级差分计算对账；Windows 桌面端支持暂存应用与原子回滚。`;

    pillsEl.replaceChildren();
    const pillSpecs = [
      [`版本 v${CURRENT_INKLOOM_VERSION}`, 'teal'],
      [authClass.badge, authTone],
      [`GGUF 模型仓保护 (${ggufModels.length})`, 'emerald'],
      [
        releaseInspectedUpgrade
          ? (releaseInspectedUpgrade.ok
            ? `升级包 v${releaseInspectedUpgrade.targetManifest?.version} 验签通过`
            : '升级包验签阻断')
          : '待选离线升级包',
        releaseInspectedUpgrade ? (releaseInspectedUpgrade.ok ? 'emerald' : 'rose') : 'amber',
      ],
    ];
    for (const [label, tone] of pillSpecs) {
      const pill = document.createElement('span');
      pill.className = 'property-pill';
      pill.dataset.pillTone = tone;
      pill.textContent = label;
      pillsEl.append(pill);
    }

    listEl.replaceChildren();

    // Card 1: Authenticode & SmartScreen Honest Guidance
    const authCard = document.createElement('div');
    authCard.className = 'note-diff-hunk-card';
    authCard.id = 'release-authenticode-guide-card';
    const authHead = document.createElement('div');
    authHead.className = 'note-diff-hunk-head';
    const authTitle = document.createElement('strong');
    authTitle.textContent = `🔐 Windows 证书与 SmartScreen 诚实引导：${authClass.badge}`;
    const authBadge = document.createElement('span');
    authBadge.className = 'property-pill';
    authBadge.dataset.pillTone = authTone;
    authBadge.textContent = authClass.authenticodeStatus || 'NotSigned';
    authHead.append(authTitle, authBadge);
    const authSummary = document.createElement('p');
    authSummary.textContent = authClass.honestDisclosure;
    const authGuideList = document.createElement('ul');
    for (const step of buildSmartScreenStepsForClass(authClass)) {
      const li = document.createElement('li');
      li.textContent = step;
      authGuideList.append(li);
    }
    authCard.append(authHead, authSummary, authGuideList);
    listEl.append(authCard);

    // Card 2: Protected Local GGUF & User Vaults Guardrail
    const guardCard = document.createElement('div');
    guardCard.className = 'note-diff-hunk-card';
    guardCard.id = 'release-gguf-guard-card';
    const guardHead = document.createElement('div');
    guardHead.className = 'note-diff-hunk-head';
    const guardTitle = document.createElement('strong');
    guardTitle.textContent = '🛡️ 本地 GGUF 小模型仓、DPAPI 密钥与多知识库零触碰隔离清单';
    const guardPill = document.createElement('span');
    guardPill.className = 'property-pill';
    guardPill.dataset.pillTone = 'emerald';
    guardPill.textContent = '100% 物理隔离只读保护';
    guardHead.append(guardTitle, guardPill);
    const guardDesc = document.createElement('p');
    const vaultLabel = ctx.getVaultState()?.vaultPath || ctx.getVaultState()?.vaultName || '当前知识库';
    guardDesc.textContent = ggufModels.length
      ? `已锁定保护本地模型权重：${ggufModels.map(m => `${m.fileName} (${formatByteSize(m.bytes)})`).join('、')}；同时强制拦截任何针对 settings.json、ai-secret.dpapi、StarterVault 与知识库（${vaultLabel}）的写入请求。`
      : `本地模型目录（local-llm/models/*.gguf）、settings.json、ai-secret.dpapi、StarterVault 与外部知识库（${vaultLabel}）均处于硬隔离白名单之外；离线差分升级绝不清理或覆盖已下载的 GGUF 模型权重。`;
    guardCard.append(guardHead, guardDesc);
    listEl.append(guardCard);

    // Card 3: Inspected Delta Plan (if loaded or simulated)
    if (releaseInspectedUpgrade) {
      const deltaCard = document.createElement('div');
      deltaCard.className = 'note-diff-hunk-card';
      deltaCard.id = 'release-delta-plan-card';
      const deltaHead = document.createElement('div');
      deltaHead.className = 'note-diff-hunk-head';
      const deltaTitle = document.createElement('strong');
      deltaTitle.textContent = releaseInspectedUpgrade.ok
        ? `📦 离线升级包差分对账（${releaseInspectedUpgrade.bundleKind === 'delta' ? '紧凑差分包 .inkloom-delta.zip' : '完整发行包 .zip'} → v${releaseInspectedUpgrade.targetManifest?.version}）`
        : '❌ 离线升级包验签未通过（已阻断暂存应用）';
      const savingsPct = releaseInspectedUpgrade.plan
        ? Math.round((releaseInspectedUpgrade.plan.bandwidthSavingsRatio || 0) * 100)
        : 0;
      const deltaPill = document.createElement('span');
      deltaPill.className = 'property-pill';
      deltaPill.dataset.pillTone = releaseInspectedUpgrade.ok ? 'teal' : 'rose';
      deltaPill.textContent = releaseInspectedUpgrade.ok
        ? `节省 ${savingsPct}% 体积`
        : '安全阻断';
      deltaHead.append(deltaTitle, deltaPill);
      deltaCard.append(deltaHead);

      if (!releaseInspectedUpgrade.ok) {
        const errP = document.createElement('p');
        errP.textContent = (releaseInspectedUpgrade.verification?.issues || []).join('；');
        deltaCard.append(errP);
      } else {
        const plan = releaseInspectedUpgrade.plan;
        const statP = document.createElement('p');
        statP.textContent = `版本方向：${plan.fromVersion || '未记录'} → ${plan.toVersion}（${plan.direction}） · 免重写复用 ${plan.unchangedCount} 项（${formatByteSize(plan.savedUnchangedBytes)}） · 增量更新 ${plan.updatedCount} 项 · 新增 ${plan.addedCount} 项 · 清理旧版残留 ${plan.obsoleteCount} 项 · 需写入净载荷 ${formatByteSize(plan.deltaWriteBytes)}。`;
        deltaCard.append(statP);
      }
      listEl.append(deltaCard);
    }

    // Card 4: Staged Release Status (Desktop)
    if (ctx.desktop && (releaseNativeStatus?.stagedManifest || canRollback)) {
      const stagedCard = document.createElement('div');
      stagedCard.className = 'note-diff-hunk-card';
      stagedCard.id = 'release-staged-status-card';
      const stagedHead = document.createElement('div');
      stagedHead.className = 'note-diff-hunk-head';
      const stagedTitle = document.createElement('strong');
      stagedTitle.textContent = `✅ 已就绪的离线暂存版本：v${releaseNativeStatus?.stagedManifest?.version || '未知'}`;
      const stagedBadge = document.createElement('span');
      stagedBadge.className = 'property-pill';
      stagedBadge.dataset.pillTone = 'emerald';
      stagedBadge.textContent = canRollback ? '支持一键原子回滚' : '已暂存';
      stagedHead.append(stagedTitle, stagedBadge);
      const stagedInfo = document.createElement('p');
      stagedInfo.textContent = `暂存路径：${releaseNativeStatus?.stagedRoot || ''}。退出当前窗口后可直接从该目录启动新版 Inkloom.exe，或将其中文件覆盖至便携目录，全程不触碰本地 GGUF 模型与知识库。`;
      stagedCard.append(stagedHead, stagedInfo);
      listEl.append(stagedCard);
    }
  }

  async function refreshReleaseUpgraderState() {
    if (ctx.desktop) {
      releaseNativeStatus = await ctx.call('releaseInspectStatus');
    } else {
      releaseNativeStatus = {
        desktop: false,
        hasInstalledManifest: true,
        currentManifest: buildBrowserBaselineManifest(),
        authenticode: { authenticodeStatus: 'NotSigned', hasCertificate: false },
        ggufModels: [],
        ggufTotalBytes: 0,
        canRollbackStaged: false,
      };
    }
    renderReleaseUpgraderDialog();
  }

  function ensureReleaseUpgraderDialog() {
    return mountLazyDialogElement('release-upgrader-dialog', `
      <dialog id="release-upgrader-dialog" class="quick-switcher-dialog vault-archive-dialog" aria-labelledby="release-upgrader-title">
        <div class="dialog-heading">
          <h2 id="release-upgrader-title">🛡️ 版本证书验签引导与保留 GGUF 模型仓的离线差分升级器</h2>
          <button type="button" class="icon-button" id="release-upgrader-close-btn" aria-label="关闭离线差分升级器">${icon('x')}</button>
        </div>
        <div class="note-diff-body">
          <div class="note-diff-toolbar">
            <small id="release-upgrader-summary">正在核验当前发行版 SHA-256 清单、Windows Authenticode 签名状态与本地 GGUF 模型仓隔离保护…</small>
            <div class="task-row-actions">
              <button type="button" class="primary-command" id="release-upgrader-pick-btn">🔍 选择离线升级包验签 (.zip)</button>
              <input type="file" id="release-upgrader-file-input" accept=".zip,.inkloom-delta.zip" hidden>
              <button type="button" class="small-command" id="release-upgrader-selfcheck-btn">🧪 演练生成并验签差分升级包</button>
              <button type="button" class="small-command" id="release-upgrader-stage-btn" disabled>🚀 暂存应用差分升级（保留 GGUF）</button>
              <button type="button" class="small-command" id="release-upgrader-rollback-btn" disabled>⏪ 原子回滚暂存区</button>
              <button type="button" class="small-command" id="release-upgrader-copy-diag-btn">📋 复制验签诊断单</button>
              <button type="button" class="small-command" id="release-upgrader-reveal-btn" hidden>📂 打开暂存目录</button>
            </div>
          </div>
          <div class="segmented-control ux-pill-bar" id="release-upgrader-stats-bar" aria-label="证书信任等级与差分对账统计"></div>
          <div class="note-diff-hunks-list" id="release-upgrader-items-list" role="region" aria-label="证书引导、模型仓保护与离线差分对账详情"></div>
        </div>
      </dialog>
    `, () => {
      ctx.getAppearance()?.apply();
      find('#release-upgrader-close-btn')?.addEventListener('click', () => find('#release-upgrader-dialog')?.close());
      find('#release-upgrader-pick-btn')?.addEventListener('click', () => {
        const input = find('#release-upgrader-file-input');
        if (input) {
          input.value = '';
          input.click();
        }
      });

      find('#release-upgrader-file-input')?.addEventListener('change', async event => {
        const file = event.target?.files?.[0];
        if (!file) return;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          releaseInspectedZipBytes = bytes;
          releaseInspectedUpgrade = await inspectOfflineUpgradeZipBytesAsync(bytes, getActiveBaselineManifest());
          renderReleaseUpgraderDialog();
          ctx.toast(
            releaseInspectedUpgrade.ok
              ? `升级包 v${releaseInspectedUpgrade.targetManifest?.version} SHA-256 验签通过`
              : '升级包验签未通过，已安全阻断',
            !releaseInspectedUpgrade.ok,
          );
        } catch (err) {
          ctx.showError(err);
        }
      });

      find('#release-upgrader-selfcheck-btn')?.addEventListener('click', async () => {
        try {
          const baseline = getActiveBaselineManifest();
          const enc = new TextEncoder();
          const parts = String(CURRENT_INKLOOM_VERSION || '6.0.0').split('.').map(n => Number(n) || 0);
          const nextPatchVersion = `${parts[0]}.${parts[1] || 0}.${(parts[2] || 0) + 1}`;
          const simulatedFiles = [
            {
              path: 'Inkloom.exe',
              content: enc.encode(`MZ-INKLOOM-SIMULATED-STAGE-${nextPatchVersion}`),
            },
            {
              path: 'Inkloom.resources',
              content: enc.encode(`INKLOOM-RESOURCES-SIMULATED-${nextPatchVersion}`),
            },
            {
              path: 'docs/OFFLINE-DELTA-SELFCHECK.md',
              content: enc.encode(`# Offline Delta Self-Check v${nextPatchVersion}\nPreserves local GGUF models.\n`),
            },
          ];

          // Preserve any unchanged file from an existing staged manifest so C# staged apply can reuse it on disk
          const stagedUnchanged = releaseNativeStatus?.stagedManifest?.files
            ? releaseNativeStatus.stagedManifest.files.filter(
                f => !simulatedFiles.some(sf => sf.path.toLowerCase() === f.path.toLowerCase()),
              )
            : [];

          const tempChangedManifest = buildReleaseManifest({
            version: nextPatchVersion,
            releaseName: `Inkloom-${nextPatchVersion}`,
            authenticode: baseline.authenticode || { authenticodeStatus: 'NotSigned' },
            files: simulatedFiles,
          });
          const mergedFiles = [...tempChangedManifest.files, ...stagedUnchanged]
            .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
          const canonicalLines = [
            `schema=${tempChangedManifest.schema}`,
            `version=${tempChangedManifest.version}`,
            `releaseName=${tempChangedManifest.releaseName}`,
            `fileCount=${mergedFiles.length}`,
            ...mergedFiles.map(f => `${f.path}|${f.bytes}|${f.sha256}`),
          ].join('\n');
          const canonBuf = await crypto.subtle.digest('SHA-256', enc.encode(canonicalLines));
          const payloadSha256 = Array.from(new Uint8Array(canonBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
          const targetManifest = {
            ...tempChangedManifest,
            fileCount: mergedFiles.length,
            totalBytes: mergedFiles.reduce((s, f) => s + f.bytes, 0),
            payloadSha256,
            files: mergedFiles,
          };

          const compareBaseline = releaseNativeStatus?.stagedManifest?.schema === 'inkloom.release-manifest/v1'
            ? releaseNativeStatus.stagedManifest
            : buildBrowserBaselineManifest();
          const compiled = compileOfflineDeltaBundleBytes(
            compareBaseline,
            targetManifest,
            new Map(simulatedFiles.map(f => [f.path, f.content])),
          );
          releaseInspectedZipBytes = compiled.zipBytes;
          releaseInspectedUpgrade = await inspectOfflineUpgradeZipBytesAsync(compiled.zipBytes, compareBaseline);
          renderReleaseUpgraderDialog();
          ctx.toast(`已生成并验签演练差分包 v${nextPatchVersion}（增量更新 ${releaseInspectedUpgrade.plan?.updatedCount || 0} 项、新增 ${releaseInspectedUpgrade.plan?.addedCount || 0} 项）`);
        } catch (err) {
          ctx.showError(err);
        }
      });

      find('#release-upgrader-stage-btn')?.addEventListener('click', async () => {
        if (!ctx.desktop || !releaseInspectedUpgrade?.ok || !releaseInspectedZipBytes?.length) return;
        try {
          const b64 = uint8ToBase64(releaseInspectedZipBytes);
          const res = await ctx.call('releaseApplyStagedDelta', { base64Data: b64 });
          await refreshReleaseUpgraderState();
          ctx.toast(`已在独立暂存目录完成差分升级（更新 ${res.updatedCount} 项、新增 ${res.addedCount} 项，GGUF 模型仓零改动）`);
        } catch (err) {
          ctx.showError(err);
        }
      });

      find('#release-upgrader-rollback-btn')?.addEventListener('click', async () => {
        if (!ctx.desktop) return;
        try {
          const res = await ctx.call('releaseRollbackStagedDelta');
          await refreshReleaseUpgraderState();
          ctx.toast(`已原子回滚暂存目录（恢复 ${res.restoredFileCount} 项、移除新增 ${res.removedAddedCount} 项）`);
        } catch (err) {
          ctx.showError(err);
        }
      });

      find('#release-upgrader-copy-diag-btn')?.addEventListener('click', async () => {
        try {
          const md = formatReleaseDiagnosticMarkdown({
            hostStatus: {
              desktop: Boolean(ctx.desktop),
              currentVersion: CURRENT_INKLOOM_VERSION,
              authenticode: releaseNativeStatus?.authenticode || { authenticodeStatus: 'NotSigned' },
              ggufModels: releaseNativeStatus?.ggufModels || [],
            },
            inspection: releaseInspectedUpgrade,
          });
          window.__inkloomLastReleaseDiagMarkdown = md;
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(md).catch(() => {});
          }
          ctx.toast('已复制版本验签与离线差分诊断单 Markdown');
        } catch (err) {
          ctx.showError(err);
        }
      });

      find('#release-upgrader-reveal-btn')?.addEventListener('click', async () => {
        if (!ctx.desktop) return;
        await ctx.call('releaseRevealStagedFolder').catch(ctx.showError);
      });
    });
  }

  async function openReleaseUpgraderDialog() {
    const dialog = ensureReleaseUpgraderDialog();
    if (!dialog.open) dialog.showModal();
    await refreshReleaseUpgraderState().catch(ctx.showError);
  }

  return {
    openVaultArchiveDialog,
    openEmbedInspectorDialog,
    openVaultReplaceDialog,
    openYamlSchemaDialog,
    openAssetManagerDialog,
    openReleaseUpgraderDialog,
  };
}
