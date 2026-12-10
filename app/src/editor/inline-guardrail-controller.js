import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import {
  buildVaultGuardrailTruthIndex,
  scanInlineGuardrailIssues,
  applyInlineGuardrailFix,
} from '../../../core/inline-fact-guardrail.mjs';

export function createInlineGuardrailController(ctx) {
  const find = selector => document.querySelector(selector);

  let cachedOtherNotesSig = '';
  let cachedActiveId = '';
  let cachedTruthIndex = null;
  let currentIssues = [];
  let guardrailVersion = 0;
  let selectedIndex = 0;
  let scanTimer = null;
  let lastUndoRecord = null;
  const sessionIgnoredKeys = new Set();

  function isEditorStageVisible() {
    const stage = find('#editor-stage');
    const pluginStage = find('#plugin-stage');
    if (!stage || stage.hidden || (pluginStage && !pluginStage.hidden) || ctx.getWorkbench()?.activeTarget) {
      return false;
    }
    return true;
  }

  function computeOtherNotesSignature(rawNotes, activeId) {
    let h = 2166136261;
    let count = 0;
    for (let i = 0; i < rawNotes.length; i++) {
      const n = rawNotes[i];
      if (!n || n.id === activeId) continue;
      count++;
      const key = `${n.id}:${n.hash || (n.source ? n.source.length : 0)}:${n.relativePath || n.name || ''}`;
      for (let j = 0; j < key.length; j++) {
        h ^= key.charCodeAt(j);
        h = Math.imul(h, 16777619);
      }
    }
    return `${count}:${h >>> 0}`;
  }

  function ensureTruthIndex() {
    const graph = ctx.getVaultGraph();
    const activeId = ctx.getActiveNoteId() || '';
    const rawNotes = ctx.getVaultState()?.notes || [];
    const otherSig = computeOtherNotesSignature(rawNotes, activeId);
    if (cachedTruthIndex && cachedOtherNotesSig === otherSig && cachedActiveId === activeId) {
      return cachedTruthIndex;
    }
    if (rawNotes.length > 1500) {
      cachedOtherNotesSig = otherSig;
      cachedActiveId = activeId;
      cachedTruthIndex = {
        exactLinkKeys: new Set(),
        linkCandidates: [],
        resolvedArbitrations: new Map(),
        claimsByGroup: new Map(),
        stats: { indexedPublicClaimGroups: 0, resolvedArbitrationCount: 0, linkCandidateCount: 0 },
      };
      return cachedTruthIndex;
    }
    const mergedNotes = rawNotes.map(n => {
      const gNode = graph?.nodeMap?.get(n.id);
      return gNode ? { ...gNode, ...n, metadata: gNode.metadata || n.metadata } : n;
    });
    cachedOtherNotesSig = otherSig;
    cachedActiveId = activeId;
    cachedTruthIndex = buildVaultGuardrailTruthIndex(mergedNotes, { excludeNoteId: activeId });
    return cachedTruthIndex;
  }

  function resolveActiveNoteMeta() {
    const activeId = ctx.getActiveNoteId() || '';
    const gNode = ctx.getVaultGraph()?.nodeMap?.get(activeId);
    const info = ctx.getDocumentInfo?.() || {};
    return {
      id: activeId,
      title: gNode?.title || info.name || '',
      cleanTitle: gNode?.cleanTitle || info.name || '',
      name: info.name || gNode?.name || '',
      relativePath: gNode?.relativePath || info.relativePath || info.name || '',
      date: gNode?.date || gNode?.metadata?.date || '',
      status: gNode?.status || gNode?.metadata?.status || '',
    };
  }

  function renderPill() {
    const pill = find('#inline-guardrail-pill');
    if (!pill) return;

    const activeId = ctx.getActiveNoteId() || '';
    const hasUndo = Boolean(lastUndoRecord && lastUndoRecord.noteId === activeId);

    if (currentIssues.length === 0 && !hasUndo) {
      pill.hidden = true;
      pill.setAttribute('aria-expanded', 'false');
      return;
    }

    pill.hidden = false;
    const pop = find('#inline-guardrail-popover');
    pill.setAttribute('aria-expanded', String(Boolean(pop && !pop.hidden)));

    if (currentIssues.length > 0) {
      const hasHigh = currentIssues.some(i => i.kind === 'resolved-arbitration-drift');
      const onlyLinks = currentIssues.every(i => i.kind === 'repairable-wikilink');
      pill.dataset.pillTone = hasHigh ? 'rose' : onlyLinks ? 'teal' : 'amber';
      pill.textContent = onlyLinks
        ? `🔗 ${currentIssues.length} 处断链可对齐`
        : `⚡ ${currentIssues.length} 处口径/双链护栏`;
    } else if (hasUndo) {
      pill.dataset.pillTone = 'teal';
      pill.textContent = '↩ 撤销护栏改写';
    }
  }

  function positionPopoverNearRect(anchorRect) {
    const pop = find('#inline-guardrail-popover');
    if (!pop) return;
    const pad = 12;
    const popRect = pop.getBoundingClientRect();
    const popW = popRect.width || 400;
    const popH = popRect.height || 230;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;

    let left = anchorRect ? anchorRect.left : (vw - popW - 24);
    let top = anchorRect ? (anchorRect.bottom + 8) : 84;

    if (left + popW + pad > vw) left = Math.max(pad, vw - popW - pad);
    if (left < pad) left = pad;
    if (top + popH + pad > vh && anchorRect) {
      top = Math.max(pad, anchorRect.top - popH - 8);
    }
    if (top < pad) top = pad;

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function renderPopoverContent() {
    const pop = find('#inline-guardrail-popover');
    if (!pop || pop.hidden) return;

    const activeId = ctx.getActiveNoteId() || '';
    const hasUndo = Boolean(lastUndoRecord && lastUndoRecord.noteId === activeId);

    if (currentIssues.length === 0) {
      pop.hidden = true;
      renderPill();
      return;
    }

    if (selectedIndex < 0 || selectedIndex >= currentIssues.length) {
      selectedIndex = 0;
    }
    const issue = currentIssues[selectedIndex];

    const badge = find('#inline-guardrail-badge');
    const subj = find('#inline-guardrail-subject');
    const idxLabel = find('#inline-guardrail-index-label');
    const prevBtn = find('#inline-guardrail-prev-btn');
    const nextBtn = find('#inline-guardrail-next-btn');
    const curVal = find('#inline-guardrail-current-val');
    const canCaption = find('#inline-guardrail-canonical-caption');
    const canVal = find('#inline-guardrail-canonical-val');
    const evSource = find('#inline-guardrail-evidence-source');
    const evSnippet = find('#inline-guardrail-evidence-snippet');
    const jumpBtn = find('#inline-guardrail-jump-btn');
    const primaryBtn = find('#inline-guardrail-primary-btn');
    const secondaryBtn = find('#inline-guardrail-secondary-btn');
    const undoBtn = find('#inline-guardrail-undo-btn');

    if (badge) {
      badge.textContent = issue.kindLabel;
      badge.dataset.pillTone = issue.kind === 'resolved-arbitration-drift'
        ? 'rose'
        : issue.kind === 'repairable-wikilink'
          ? 'teal'
          : 'amber';
    }
    if (subj) {
      subj.textContent = issue.kind === 'repairable-wikilink'
        ? `[[${issue.subject}]] · 第 ${issue.lineNumber} 行`
        : `${issue.subject} · ${issue.attribute}（第 ${issue.lineNumber} 行）`;
    }
    if (idxLabel) idxLabel.textContent = `${selectedIndex + 1} / ${currentIssues.length}`;
    if (prevBtn) prevBtn.disabled = currentIssues.length <= 1;
    if (nextBtn) nextBtn.disabled = currentIssues.length <= 1;

    if (curVal) curVal.textContent = issue.currentValue;
    if (canCaption) {
      canCaption.textContent = issue.kind === 'resolved-arbitration-drift'
        ? 'KIWI 已裁决权威口径'
        : issue.kind === 'repairable-wikilink'
          ? '库内对齐目标'
          : '全库参照口径';
    }
    if (canVal) canVal.textContent = issue.canonicalValue;

    if (evSource) {
      evSource.textContent = issue.arbitrationTitle
        ? `证据溯源：《${issue.evidenceTitle}》第 ${issue.evidenceLine} 行 · 裁决单《${issue.arbitrationTitle}》`
        : `证据溯源：《${issue.evidenceTitle}》第 ${issue.evidenceLine} 行`;
    }
    if (evSnippet) evSnippet.textContent = issue.evidenceSnippet || '';
    if (jumpBtn) jumpBtn.hidden = !issue.evidenceNoteId;

    if (primaryBtn) primaryBtn.textContent = issue.primaryActionLabel;
    if (secondaryBtn) {
      if (issue.secondaryActionType && issue.secondaryActionLabel) {
        secondaryBtn.hidden = false;
        secondaryBtn.textContent = issue.secondaryActionLabel;
      } else {
        secondaryBtn.hidden = true;
      }
    }
    if (undoBtn) undoBtn.hidden = !hasUndo;
  }

  function hidePopover(restoreFocus = false) {
    const pop = find('#inline-guardrail-popover');
    if (pop && !pop.hidden) {
      pop.hidden = true;
      renderPill();
      if (restoreFocus) {
        ctx.restoreFocusAfterOverlayClose?.(pop);
      }
    }
  }

  function openPopoverForIssue(issueId = '', anchorRect = null) {
    if (!isEditorStageVisible()) return;
    const activeId = ctx.getActiveNoteId() || '';
    if (currentIssues.length === 0) {
      if (lastUndoRecord && lastUndoRecord.noteId === activeId) {
        undoLastGuardrailFix();
      }
      return;
    }

    if (issueId) {
      const idx = currentIssues.findIndex(i => i.id === issueId);
      if (idx >= 0) selectedIndex = idx;
    } else if (selectedIndex >= currentIssues.length) {
      selectedIndex = 0;
    }

    const issue = currentIssues[selectedIndex];
    if (issue && !anchorRect) {
      ctx.reveal?.(issue.from, issue.to);
    }

    const pop = find('#inline-guardrail-popover');
    if (!pop) return;
    ctx.rememberDialogOpener?.(pop, document.activeElement);
    pop.hidden = false;
    renderPopoverContent();
    renderPill();

    const fallbackRect = anchorRect || find('#inline-guardrail-pill')?.getBoundingClientRect() || null;
    requestAnimationFrame(() => positionPopoverNearRect(fallbackRect));
  }

  function runScanNow() {
    if (ctx.isComposing?.()) return;
    const source = ctx.getDocumentSource?.() || '';
    if (!source) {
      if (currentIssues.length > 0) {
        currentIssues = [];
        guardrailVersion++;
        ctx.refreshEditorsGuardrail?.();
      }
      hidePopover();
      renderPill();
      return;
    }

    const truthIndex = ensureTruthIndex();
    const meta = resolveActiveNoteMeta();
    const nextIssues = scanInlineGuardrailIssues(source, meta, truthIndex, {
      ignoredKeys: sessionIgnoredKeys,
      resolveTarget: (target, heading) => ctx.resolveWikiTarget(target, heading),
    });

    const prevSig = currentIssues.map(i => `${i.id}:${i.kind}:${i.canonicalValue}`).join('|');
    const nextSig = nextIssues.map(i => `${i.id}:${i.kind}:${i.canonicalValue}`).join('|');
    currentIssues = nextIssues;

    if (prevSig !== nextSig) {
      guardrailVersion++;
      ctx.refreshEditorsGuardrail?.();
    }

    renderPill();
    const pop = find('#inline-guardrail-popover');
    if (pop && !pop.hidden) {
      renderPopoverContent();
    }
  }

  function scheduleScan(delayMs = 180) {
    clearTimeout(scanTimer);
    if (ctx.isComposing?.()) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      runScanNow();
    }, delayMs);
  }

  function invalidateTruthIndexAndScan() {
    scheduleScan(90);
  }

  function applyIssueAction(actionType = '') {
    if (!currentIssues.length || ctx.isComposing?.()) return;
    const issue = currentIssues[selectedIndex] || currentIssues[0];
    if (!issue) return;

    ctx.flushRichEditor?.();
    const before = ctx.getDocumentSource();
    const res = applyInlineGuardrailFix(before, issue, actionType || issue.primaryActionType);
    if (!res.ok) {
      ctx.toast?.('当前段落内容已变动，已重新扫描护栏状态');
      runScanNow();
      return;
    }

    lastUndoRecord = {
      noteId: ctx.getActiveNoteId() || '',
      previousSource: before,
      appliedSource: res.nextSource,
      summary: res.summary,
    };

    ctx.changeDocument(res.change || minimalChange(before, res.nextSource), 'command');
    ctx.toast?.(`⚡ ${res.summary}`);
    runScanNow();
  }

  function undoLastGuardrailFix() {
    const activeId = ctx.getActiveNoteId() || '';
    if (!lastUndoRecord || lastUndoRecord.noteId !== activeId || ctx.isComposing?.()) return;
    ctx.flushRichEditor?.();
    const current = ctx.getDocumentSource();
    const target = lastUndoRecord.previousSource;
    lastUndoRecord = null;
    if (current !== target) {
      ctx.changeDocument(minimalChange(current, target), 'command');
      ctx.toast?.('↩ 已撤销上次原位护栏改写');
    }
    runScanNow();
  }

  function ignoreCurrentIssue() {
    const issue = currentIssues[selectedIndex];
    if (!issue) return;
    sessionIgnoredKeys.add(issue.ignoreKey);
    ctx.toast?.('已在本轮会话忽略该处提示');
    runScanNow();
  }

  async function jumpToEvidence() {
    const issue = currentIssues[selectedIndex];
    if (!issue?.evidenceNoteId) return;
    hidePopover();

    const targetId = issue.evidenceNoteId;
    const evidenceNote = (ctx.getVaultState()?.notes || []).find(n => n.id === targetId)
      || ctx.getVaultGraph()?.nodeMap?.get(targetId);

    let targetOffset = null;
    if (evidenceNote?.source && issue.evidenceLine > 1) {
      const lines = String(evidenceNote.source).split('\n');
      let acc = 0;
      const maxIdx = Math.min(lines.length, issue.evidenceLine - 1);
      for (let i = 0; i < maxIdx; i++) acc += lines[i].length + 1;
      targetOffset = acc;
    }

    await ctx.openVaultNoteById(targetId, '', targetOffset);
  }

  function bindEvents() {
    find('#inline-guardrail-pill')?.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const pop = find('#inline-guardrail-popover');
      if (pop && !pop.hidden) {
        hidePopover();
        return;
      }
      openPopoverForIssue('', event.currentTarget.getBoundingClientRect());
    });

    find('#inline-guardrail-close-btn')?.addEventListener('click', () => hidePopover());

    find('#inline-guardrail-prev-btn')?.addEventListener('click', () => {
      if (!currentIssues.length) return;
      selectedIndex = (selectedIndex - 1 + currentIssues.length) % currentIssues.length;
      const issue = currentIssues[selectedIndex];
      if (issue) ctx.reveal?.(issue.from, issue.to);
      renderPopoverContent();
    });

    find('#inline-guardrail-next-btn')?.addEventListener('click', () => {
      if (!currentIssues.length) return;
      selectedIndex = (selectedIndex + 1) % currentIssues.length;
      const issue = currentIssues[selectedIndex];
      if (issue) ctx.reveal?.(issue.from, issue.to);
      renderPopoverContent();
    });

    find('#inline-guardrail-primary-btn')?.addEventListener('click', () => {
      const issue = currentIssues[selectedIndex];
      if (issue) applyIssueAction(issue.primaryActionType);
    });

    find('#inline-guardrail-secondary-btn')?.addEventListener('click', () => {
      const issue = currentIssues[selectedIndex];
      if (issue?.secondaryActionType) applyIssueAction(issue.secondaryActionType);
    });

    find('#inline-guardrail-ignore-btn')?.addEventListener('click', () => ignoreCurrentIssue());
    find('#inline-guardrail-undo-btn')?.addEventListener('click', () => undoLastGuardrailFix());
    find('#inline-guardrail-jump-btn')?.addEventListener('click', () => {
      jumpToEvidence().catch(ctx.showError);
    });

    document.addEventListener('pointerdown', event => {
      const pop = find('#inline-guardrail-popover');
      if (!pop || pop.hidden) return;
      const target = event.target;
      if (
        pop.contains(target) ||
        target?.closest?.('#inline-guardrail-pill') ||
        target?.closest?.('.cm-kiwi-guardrail-mark') ||
        target?.closest?.('.pm-kiwi-guardrail-mark')
      ) {
        return;
      }
      hidePopover();
    });

    document.addEventListener('keydown', event => {
      if (ctx.shouldSuppressImeKeydown?.(event)) return;
      if (event.key === 'Escape') {
        const pop = find('#inline-guardrail-popover');
        if (pop && !pop.hidden) {
          event.preventDefault();
          event.stopPropagation();
          hidePopover(true);
        }
      }
    });

    document.addEventListener('compositionend', () => {
      scheduleScan(120);
    });
  }

  bindEvents();

  return {
    getIssues: () => currentIssues,
    getVersion: () => guardrailVersion,
    openForIssue: (issueId, rect) => openPopoverForIssue(issueId, rect),
    hidePopover,
    scheduleScan,
    runScanNow,
    invalidateTruthIndexAndScan,
    undoLastGuardrailFix,
  };
}
