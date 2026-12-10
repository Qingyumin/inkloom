import { stripNumericPrefix, localDate } from '../../../core/vault-graph.mjs';
import {
  parseRawDocumentFile,
  parseRawDocumentFileSync,
  createStarterRawFiles,
} from '../../../core/raw-document-ingestor.mjs';
import {
  formatSplitReaderCitationBlock,
  detectDocumentHashDrift,
  syncDocumentSourceHashInMarkdown,
} from '../../../core/research-notes.mjs';

export function createReferencePaneController(ctx) {
  const find = selector => document.querySelector(selector);
  let pinnedReferenceNoteId = '';
  let cachedReferenceRawFiles = null;
  const cachedParsedReadingDocs = new Map();
  const referenceReaderSectionByPath = new Map();
  const ocrCacheBySha256 = new Map();

  async function ensureReferenceRawFiles(force = false) {
    if (force) cachedParsedReadingDocs.clear();
    if (!force && Array.isArray(cachedReferenceRawFiles) && cachedReferenceRawFiles.length) {
      return cachedReferenceRawFiles;
    }
    try {
      const [scanRes, readingRes] = await Promise.all([
        ctx.call('scanRawFiles').catch(() => ({ rawFiles: [] })),
        ctx.call('listReadingDocuments').catch(() => ({ rawFiles: [] })),
      ]);
      const merged = new Map();
      for (const item of [...(scanRes?.rawFiles || []), ...(readingRes?.rawFiles || [])]) {
        if (item?.relativePath) merged.set(item.relativePath.toLowerCase(), item);
      }
      if (merged.size > 0) {
        cachedReferenceRawFiles = [...merged.values()];
        return cachedReferenceRawFiles;
      }
    } catch {}
    cachedReferenceRawFiles = createStarterRawFiles(localDate());
    return cachedReferenceRawFiles;
  }

  async function parseRawDocumentWithNativeOcr(rawRecord = {}) {
    const initialParsed = await parseRawDocumentFile(rawRecord);
    if (!initialParsed.needsOpticalOcr || !rawRecord.relativePath) {
      return initialParsed;
    }
    const cacheKey = rawRecord.sha256 || rawRecord.relativePath;
    let ocrResult = ocrCacheBySha256.get(cacheKey);
    if (!ocrResult) {
      ocrResult = await ctx.call('ocrRecognizeRaw', { relativePath: rawRecord.relativePath }).catch(() => null);
      if (ocrResult) ocrCacheBySha256.set(cacheKey, ocrResult);
    }
    if (ocrResult?.supported && Array.isArray(ocrResult.boxes) && ocrResult.boxes.length > 0) {
      return parseRawDocumentFile({ ...rawRecord, ocrResult });
    }
    return initialParsed;
  }

  async function openRawDocumentInReferencePane(rawPath = '', options = {}) {
    const cleanRel = String(rawPath || '').replaceAll('\\', '/').replace(/^\/+/, '');
    if (!cleanRel) return;
    await ensureReferenceRawFiles(true);
    if (Number.isInteger(options.page) && options.page >= 1) {
      referenceReaderSectionByPath.set(cleanRel.toLowerCase(), options.page - 1);
    } else if (typeof options.sectionIndex === 'number' && options.sectionIndex >= 0) {
      referenceReaderSectionByPath.set(cleanRel.toLowerCase(), options.sectionIndex);
    } else if (options.cfi) {
      referenceReaderSectionByPath.set(cleanRel.toLowerCase() + ':cfi', options.cfi);
    }
    ctx.getWorkbench()?.closeView();
    ctx.toggleGlobalGraph(false);
    toggleReferencePane('raw:' + cleanRel);
    ctx.pushQuickSwitcherMru({
      kind: 'raw',
      relativePath: cleanRel,
      title: cleanRel.split('/').pop()?.replace(/\.(pdf|epub)$/i, '') || cleanRel,
      page: Number.isInteger(options.page) && options.page >= 1 ? options.page : 1,
      cfi: options.cfi || '',
    });
    ctx.toast(`已在分屏对照栏打开原始资料：${cleanRel}`);
  }

  function toggleReferencePane(targetId = '') {
    const pane = find('#reference-pane');
    const pinToggle = find('#pin-reference-button');
    if (!targetId && !pane.hidden) {
      pane.hidden = true;
      pinnedReferenceNoteId = '';
      pinToggle?.setAttribute('aria-pressed', 'false');
      return;
    }
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const candidates = (vaultGraph?.notes || []).filter(n => n.exists && n.metadata?.category !== 'whiteboard');
    if (!candidates.length && !String(targetId || '').startsWith('raw:')) return;
    if (targetId && String(targetId).startsWith('raw:')) {
      pinnedReferenceNoteId = String(targetId);
    } else if (targetId && candidates.some(n => n.id === targetId)) {
      pinnedReferenceNoteId = targetId;
    } else if (!pinnedReferenceNoteId || (!String(pinnedReferenceNoteId).startsWith('raw:') && !candidates.some(n => n.id === pinnedReferenceNoteId))) {
      const other = candidates.find(n => n.id !== activeNoteIdentity) || candidates[0];
      pinnedReferenceNoteId = other?.id || '';
    }
    pane.hidden = false;
    pinToggle?.setAttribute('aria-pressed', 'true');
    if (!cachedReferenceRawFiles) {
      void ensureReferenceRawFiles().then(() => {
        if (!pane.hidden) renderReferencePane();
      });
    }
    renderReferencePane();
  }

  function renderReferencePane() {
    const pane = find('#reference-pane');
    const vaultGraph = ctx.getVaultGraph();
    if (!pane || pane.hidden || !vaultGraph) return;
    const settings = ctx.getSettings();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const select = find('#reference-note-select');
    const body = find('#reference-pane-body');
    const citeBtn = find('#reference-cite-btn');
    const closeBtn = find('#reference-close-btn');
    const sideBtn = find('#reference-side-btn');
    pane.dataset.side = settings.referenceSide === 'left' ? 'left' : 'right';
    sideBtn.title = pane.dataset.side === 'left' ? '参考栏移至右侧' : '参考栏移至左侧';
    sideBtn.onclick = () => {
      settings.referenceSide = pane.dataset.side === 'left' ? 'right' : 'left';
      pane.dataset.side = settings.referenceSide;
      void ctx.persistSettings();
    };
    const candidates = (vaultGraph.notes || []).filter(n => n.exists && n.metadata?.category !== 'whiteboard');
    const rawList = Array.isArray(cachedReferenceRawFiles) && cachedReferenceRawFiles.length
      ? cachedReferenceRawFiles
      : createStarterRawFiles(localDate());
    if (!candidates.length && !rawList.length) {
      pane.hidden = true;
      return;
    }
    const isRawSelected = String(pinnedReferenceNoteId || '').startsWith('raw:');
    if (!isRawSelected && !candidates.some(n => n.id === pinnedReferenceNoteId)) {
      pinnedReferenceNoteId = (candidates.find(n => n.id !== activeNoteIdentity) || candidates[0])?.id || ('raw:' + rawList[0]?.relativePath);
    }
    select.replaceChildren();
    for (const n of candidates) {
      select.append(new Option(`${n.title} (${n.folder})`, n.id));
    }
    if (rawList.length) {
      const rawGroup = document.createElement('optgroup');
      rawGroup.label = '📦 raw/ 原始资料仓（只读异构原件）';
      for (const rItem of rawList) {
        const optVal = 'raw:' + rItem.relativePath;
        rawGroup.append(new Option(`📦 ${rItem.name} (${rItem.relativePath})`, optVal));
      }
      select.append(rawGroup);
    }
    select.value = pinnedReferenceNoteId;
    select.onchange = () => {
      pinnedReferenceNoteId = select.value;
      renderReferencePane();
    };
    closeBtn.onclick = () => toggleReferencePane('');

    if (String(pinnedReferenceNoteId || '').startsWith('raw:')) {
      const targetRel = String(pinnedReferenceNoteId).slice(4);
      const isReadingDoc = /\.(pdf|epub)$/i.test(targetRel);
      if (isReadingDoc) {
        const cacheKey = targetRel.toLowerCase();
        const cachedEntry = cachedParsedReadingDocs.get(cacheKey);
        if (!cachedEntry) {
          body.replaceChildren();
          const loadingEl = document.createElement('p');
          loadingEl.className = 'empty-state';
          loadingEl.textContent = `正在载入原件 ${targetRel}...`;
          body.append(loadingEl);
          void (async () => {
            try {
              const rawRecord = await ctx.call('readRawFile', { relativePath: targetRel });
              const parsedDoc = await parseRawDocumentWithNativeOcr(rawRecord);
              cachedParsedReadingDocs.set(cacheKey, { rawRecord, parsedDoc });
              if (!pane.hidden && pinnedReferenceNoteId === 'raw:' + targetRel) renderReferencePane();
            } catch (err) {
              ctx.showError(err);
            }
          })();
          return;
        }

        const { rawRecord, parsedDoc } = cachedEntry;
        const isPdf = /\.pdf$/i.test(rawRecord.relativePath);
        const sections = Array.isArray(parsedDoc.sections) && parsedDoc.sections.length
          ? parsedDoc.sections
          : [{ heading: parsedDoc.title || rawRecord.name, location: isPdf ? 'Page 1' : 'epubcfi(/6/2!/4/2/1:0)', page: 1, cfi: 'epubcfi(/6/2!/4/2/1:0)', text: '（未提取到正文段落）' }];
        const pendingCfi = referenceReaderSectionByPath.get(cacheKey + ':cfi');
        if (pendingCfi) {
          const cfiIdx = sections.findIndex(s => s.cfi === pendingCfi || s.location === pendingCfi);
          if (cfiIdx >= 0) referenceReaderSectionByPath.set(cacheKey, cfiIdx);
          referenceReaderSectionByPath.delete(cacheKey + ':cfi');
        }
        const secIdx = Math.max(0, Math.min(sections.length - 1, Number(referenceReaderSectionByPath.get(cacheKey) || 0)));
        referenceReaderSectionByPath.set(cacheKey, secIdx);
        const activeSec = sections[secIdx] || sections[0];
        const currentPageNum = Number(activeSec.page) || (secIdx + 1);
        const currentCfi = activeSec.cfi || (typeof activeSec.location === 'string' && activeSec.location.startsWith('epubcfi(') ? activeSec.location : `epubcfi(/6/${(secIdx + 1) * 2}!/4/2/1:0)`);
        const cleanBookTitle = parsedDoc.title || rawRecord.name.replace(/\.(pdf|epub)$/i, '');

        body.replaceChildren();
        const metaBar = document.createElement('div');
        metaBar.className = 'reference-raw-meta-bar';
        metaBar.id = 'reference-raw-meta-bar';
        const badgeEl = document.createElement('span');
        badgeEl.className = 'compiler-format-badge is-' + parsedDoc.format;
        badgeEl.textContent = parsedDoc.formatBadge;
        const hashSmall = document.createElement('small');
        hashSmall.textContent = `SHA-256: ${String(rawRecord.sha256 || '').slice(0, 12)}…`;
        const navRow = document.createElement('div');
        navRow.className = 'reference-reader-toolbar';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'small-command';
        prevBtn.id = 'reference-reader-prev-btn';
        prevBtn.textContent = isPdf ? '◀ 上页' : '◀ 上章';
        prevBtn.disabled = secIdx <= 0;
        prevBtn.onclick = () => {
          referenceReaderSectionByPath.set(cacheKey, Math.max(0, secIdx - 1));
          renderReferencePane();
        };
        const secSelect = document.createElement('select');
        secSelect.id = 'reference-reader-section-select';
        secSelect.setAttribute('aria-label', isPdf ? '选择分屏页码' : '选择分屏章节');
        for (const [idx, sec] of sections.entries()) {
          const label = isPdf
            ? `第 ${sec.page || idx + 1} 页 · ${(sec.heading || '').replace(/^\[Page\s+\d+\]\s*/i, '') || '正文'}`
            : `${idx + 1}. ${sec.heading || `第 ${idx + 1} 章`}`;
          secSelect.append(new Option(label, String(idx), idx === secIdx, idx === secIdx));
        }
        secSelect.onchange = () => {
          referenceReaderSectionByPath.set(cacheKey, Number(secSelect.value) || 0);
          renderReferencePane();
        };
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'small-command';
        nextBtn.id = 'reference-reader-next-btn';
        nextBtn.textContent = isPdf ? '下页 ▶' : '下章 ▶';
        nextBtn.disabled = secIdx >= sections.length - 1;
        nextBtn.onclick = () => {
          referenceReaderSectionByPath.set(cacheKey, Math.min(sections.length - 1, secIdx + 1));
          renderReferencePane();
        };
        const locCode = document.createElement('code');
        locCode.id = 'reference-reader-locator';
        locCode.className = 'research-reader-locator-code';
        locCode.textContent = isPdf ? `Page ${currentPageNum}` : currentCfi;
        navRow.append(prevBtn, secSelect, nextBtn, locCode);
        metaBar.append(badgeEl, hashSmall, navRow);
        body.append(metaBar);

        const activeSourceText = ctx.getDocumentSource() || '';
        const hashMap = new Map([[rawRecord.relativePath.toLowerCase(), rawRecord.sha256]]);
        const activeDrift = detectDocumentHashDrift({ source: activeSourceText }, hashMap);
        if (activeDrift.drifted && activeDrift.relativePath.toLowerCase() === rawRecord.relativePath.toLowerCase()) {
          const driftBar = document.createElement('div');
          driftBar.className = 'raw-hash-drift-banner';
          driftBar.id = 'reference-hash-drift-banner';
          const driftLabel = document.createElement('span');
          driftLabel.textContent = `⚠ ${activeDrift.label}`;
          const syncBtn = document.createElement('button');
          syncBtn.type = 'button';
          syncBtn.className = 'small-command primary-command';
          syncBtn.id = 'reference-sync-hash-btn';
          syncBtn.textContent = '一键核对同步';
          syncBtn.onclick = () => {
            const curSrc = ctx.getDocumentSource() || '';
            const updated = syncDocumentSourceHashInMarkdown(curSrc, {
              relativePath: rawRecord.relativePath,
              oldHash: activeDrift.recordedHash,
              newHash: rawRecord.sha256,
            });
            ctx.changeDocument({ from: 0, to: curSrc.length, insert: updated }, 'hash-sync');
            renderReferencePane();
            ctx.toast(`已将当前笔记中的原件哈希同步为 ${rawRecord.sha256.slice(0, 12)}…`);
          };
          driftBar.append(driftLabel, syncBtn);
          body.append(driftBar);
        }

        const paragraphs = String(activeSec.body || activeSec.text || '')
          .split(/\n{2,}/)
          .map(p => p.trim())
          .filter(Boolean);
        const displayParas = paragraphs.length ? paragraphs : [activeSec.heading || cleanBookTitle];

        for (const [pIdx, pText] of displayParas.entries()) {
          const item = document.createElement('div');
          item.className = 'reference-block-card is-raw-source-block';
          item.dataset.refBlockIndex = String(pIdx);
          const textEl = document.createElement('p');
          textEl.textContent = pText.slice(0, 320);
          const quoteBtn = document.createElement('button');
          quoteBtn.type = 'button';
          quoteBtn.className = 'small-command';
          quoteBtn.dataset.quoteRefBlock = String(pIdx);
          quoteBtn.textContent = '引用此段';
          quoteBtn.onclick = () => {
            const citationMd = formatSplitReaderCitationBlock({
              title: cleanBookTitle,
              relativePath: rawRecord.relativePath,
              sourceHash: rawRecord.sha256,
              page: isPdf ? currentPageNum : undefined,
              cfi: !isPdf ? currentCfi : undefined,
              chapter: activeSec.heading || '',
              text: pText,
            });
            ctx.insert(`\n\n${citationMd}\n`);
            ctx.toast(`已从《${cleanBookTitle}》插入可溯源引文`);
          };
          item.append(textEl, quoteBtn);
          body.append(item);
        }

        citeBtn.onclick = () => {
          const firstText = displayParas[0] || cleanBookTitle;
          const citationMd = formatSplitReaderCitationBlock({
            title: cleanBookTitle,
            relativePath: rawRecord.relativePath,
            sourceHash: rawRecord.sha256,
            page: isPdf ? currentPageNum : undefined,
            cfi: !isPdf ? currentCfi : undefined,
            chapter: activeSec.heading || '',
            text: firstText,
          });
          ctx.insert(`\n\n${citationMd}\n`);
          ctx.toast(`已从《${cleanBookTitle}》插入可溯源引文`);
        };
        return;
      }

      const rawItem = rawList.find(item => item.relativePath.toLowerCase() === targetRel.toLowerCase()) || {
        name: targetRel.split('/').pop(),
        relativePath: targetRel,
        source: `# ${targetRel}\n\n原始资料文件：${targetRel}`,
      };
      const parsedRaw = parseRawDocumentFileSync(rawItem);
      body.replaceChildren();

      const metaBar = document.createElement('div');
      metaBar.className = 'reference-raw-meta-bar';
      metaBar.id = 'reference-raw-meta-bar';
      const badgeEl = document.createElement('span');
      badgeEl.className = 'compiler-format-badge is-' + parsedRaw.format;
      badgeEl.textContent = parsedRaw.formatBadge;
      const pathSmall = document.createElement('small');
      pathSmall.textContent = `${parsedRaw.relativePath} · 只读原件 (${parsedRaw.sections.length} 节)`;
      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'small-command';
      revealBtn.id = 'reference-reveal-raw-btn';
      revealBtn.textContent = '定位原件';
      revealBtn.onclick = () => {
        void ctx.revealVaultItemInExplorer({ path: parsedRaw.relativePath, relativePath: parsedRaw.relativePath, isFolder: false }).catch(ctx.showError);
      };
      metaBar.append(badgeEl, pathSmall, revealBtn);
      body.append(metaBar);

      const rawBlocks = (parsedRaw.sections || []).map(sec => ({
        heading: sec.heading || parsedRaw.title,
        location: sec.location || '第 1 节',
        text: `${sec.heading ? `【${sec.heading} · ${sec.location}】 ` : ''}${sec.body || ''}`.trim(),
      })).filter(b => b.text);

      for (const [idx, blk] of rawBlocks.entries()) {
        const item = document.createElement('div');
        item.className = 'reference-block-card is-raw-source-block';
        item.dataset.refBlockIndex = String(idx);
        const textEl = document.createElement('p');
        textEl.textContent = blk.text.slice(0, 280);
        const quoteBtn = document.createElement('button');
        quoteBtn.type = 'button';
        quoteBtn.className = 'small-command';
        quoteBtn.dataset.quoteRefBlock = String(idx);
        quoteBtn.textContent = '引用此段';
        quoteBtn.onclick = () => {
          const cleaned = blk.text.replace(/\s+/g, ' ').trim().slice(0, 180);
          ctx.insert(`\n\n> ${cleaned} — 出处：\`${parsedRaw.relativePath}\`（${blk.location}）\n`);
          ctx.toast(`已从原始资料《${parsedRaw.name}》插入带出处摘录`);
        };
        item.append(textEl, quoteBtn);
        body.append(item);
      }

      citeBtn.onclick = () => {
        const firstBlk = rawBlocks[0] || { text: parsedRaw.title, location: '第 1 节' };
        const cleaned = firstBlk.text.replace(/\s+/g, ' ').trim().slice(0, 180);
        ctx.insert(`\n\n> ${cleaned} — 出处：\`${parsedRaw.relativePath}\`（${firstBlk.location}）\n`);
        ctx.toast(`已从原始资料《${parsedRaw.name}》插入带出处摘录`);
      };
      return;
    }

    const refNode = vaultGraph.nodeMap.get(pinnedReferenceNoteId);
    const rawNote = ctx.getVaultState().notes.find(n => n.id === pinnedReferenceNoteId);
    const fullSource = String(rawNote?.source || refNode?.source || '');
    const cleanTitle = stripNumericPrefix(refNode?.cleanTitle || refNode?.title || '参考笔记');
    const blocks = fullSource
      .replace(/^\uFEFF/, '')
      .replace(/^---[\s\S]*?\n---\n?/, '')
      .split(/\n{2,}/)
      .map(b => b.trim())
      .filter(Boolean)
      .slice(0, 30);

    body.replaceChildren();
    for (const [idx, block] of blocks.entries()) {
      const item = document.createElement('div');
      item.className = 'reference-block-card';
      item.dataset.refBlockIndex = String(idx);
      const textEl = document.createElement('p');
      textEl.textContent = block.slice(0, 260);
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'small-command';
      quoteBtn.dataset.quoteRefBlock = String(idx);
      quoteBtn.textContent = '引用此段';
      quoteBtn.onclick = () => {
        const cleaned = block.replace(/^#+\s+/, '').replace(/\s+/g, ' ').trim().slice(0, 180);
        ctx.insert(`\n\n> ${cleaned} — [[${cleanTitle}]]\n`);
        ctx.toast(`已从《${cleanTitle}》插入对照摘录`);
      };
      item.append(textEl, quoteBtn);
      body.append(item);
    }

    citeBtn.onclick = () => {
      const excerpt = (refNode?.excerpt || blocks[0] || cleanTitle).replace(/\s+/g, ' ').trim().slice(0, 180);
      ctx.insert(`\n\n> ${excerpt} — [[${cleanTitle}]]\n`);
      ctx.toast(`已从《${cleanTitle}》插入对照摘录`);
    };
  }

  function bindEvents() {
    window.__inkloomOpenRawInSplitPane = (rawPath, options = {}) => {
      void openRawDocumentInReferencePane(rawPath, options).catch(ctx.showError);
    };
  }

  return {
    getPinnedReferenceNoteId: () => pinnedReferenceNoteId,
    ensureReferenceRawFiles,
    parseRawDocumentWithNativeOcr,
    openRawDocumentInReferencePane,
    toggleReferencePane,
    renderReferencePane,
    bindEvents,
  };
}
