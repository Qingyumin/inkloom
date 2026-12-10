import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import { linkUnlinkedMention, localDate } from '../../../core/vault-graph.mjs';
import { discoverSmartWikiLinks, applySmartWikiLinks, buildLlmWikiLinkPrompt } from '../../../core/smart-wikilinks.mjs';
import { computeLiveSmartConnections, moveMarkdownHeadingSection } from '../../../core/in-place-copilot.mjs';
import {
  extractFlashcardsFromNotes,
  applyFlashcardReviewToSource,
  selectDueMicroFlashcards,
  previewFlashcardIntervals,
  clampTargetRetention,
  DEFAULT_FSRS5_WEIGHTS,
  normalizeFsrsWeights,
} from '../../../core/spaced-repetition.mjs';
import { parseDocumentSourceLink } from '../../../core/research-notes.mjs';
import { collectVaultCompanionSources } from '../../../core/source-live-preview.mjs';
import { escapeHtml } from '../shell/app-template.js';

export function createRightContextController(ctx) {
  const find = selector => document.querySelector(selector);
  let contextTab = 'backlinks';
  let inspirationSubMode = 'cosine';
  let companionSubMode = 'citations';
  let companionSearchQuery = '';
  let companionSearchChunks = [];
  let companionSearchBusy = false;
  let companionSearchSeq = 0;
  let companionSearchTimer = null;
  let companionCiteFilter = '';
  let backlinksDrawerTab = 'linked';
  let backlinksDrawerCollapsed = false;
  let smartWikiLinkLlmConfirmed = null;
  let smartWikiLinkBusy = false;
  let cachedAwakeningState = {
    noteId: '',
    cacheKey: '',
    items: [],
  };
  let awakeningRequestSeq = 0;
  let awakeningDebounceTimer = null;

  function renderBacklinksDrawer() {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    const settings = ctx.getSettings();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const drawer = find('#backlinks-drawer');
    drawer.dataset.enabled = String(settings.showBacklinksFooter === true);
    drawer.classList.toggle('collapsed', backlinksDrawerCollapsed);
    find('#backlinks-collapse-btn').textContent = backlinksDrawerCollapsed ? '展开脉络' : '收起脉络';
    for (const tab of drawer.querySelectorAll('[data-backlinks-tab]')) {
      const active = tab.dataset.backlinksTab === backlinksDrawerTab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    const body = find('#backlinks-drawer-body');
    if (body) body.setAttribute('aria-labelledby', `backlinks-tab-${backlinksDrawerTab}`);
    body.hidden = backlinksDrawerCollapsed;
    body.replaceChildren();
    if (backlinksDrawerCollapsed) return;

    if (backlinksDrawerTab === 'linked') {
      const backlinks = vaultGraph.backlinksByNote.get(activeNoteIdentity) || [];
      if (!backlinks.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '暂无其他笔记通过 [[双链]] 引用本篇。';
        body.append(empty);
        return;
      }
      for (const item of backlinks) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'backlink-card';
        card.dataset.jumpNoteId = item.sourceId;
        card.dataset.jumpOffset = String(item.from);
        const head = document.createElement('div');
        head.className = 'backlink-card-head';
        head.innerHTML = `<span>${escapeHtml(item.sourceTitle)}</span><small style="color:var(--ui-muted)">Ln ${item.line}</small>`;
        const snippet = document.createElement('div');
        snippet.className = 'backlink-card-snippet';
        snippet.textContent = item.snippet;
        card.append(head, snippet);
        body.append(card);
      }
    } else {
      const mentions = vaultGraph.unlinkedMentionsByNote.get(activeNoteIdentity) || [];
      if (!mentions.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '全库暂无未加双链的同名潜在提及。';
        body.append(empty);
        return;
      }
      for (const [idx, item] of mentions.entries()) {
        const card = document.createElement('div');
        card.className = 'backlink-card';
        const head = document.createElement('div');
        head.className = 'backlink-card-head';
        const titleBtn = document.createElement('button');
        titleBtn.type = 'button';
        titleBtn.dataset.jumpNoteId = item.sourceId;
        titleBtn.dataset.jumpOffset = String(item.from);
        titleBtn.style.fontWeight = '600';
        titleBtn.textContent = `💡 ${item.sourceTitle} (Ln ${item.line})`;
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'mention-link-button';
        linkBtn.dataset.convertMentionIndex = String(idx);
        linkBtn.textContent = '设为双链';
        head.append(titleBtn, linkBtn);
        const snippet = document.createElement('div');
        snippet.className = 'backlink-card-snippet';
        snippet.textContent = item.snippet;
        card.append(head, snippet);
        body.append(card);
      }
    }
  }

  async function convertUnlinkedMentionToWikiLink(mentionIndex) {
    const vaultGraph = ctx.getVaultGraph();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const mentions = vaultGraph?.unlinkedMentionsByNote.get(activeNoteIdentity) || [];
    const mention = mentions[mentionIndex];
    if (!mention) return;
    const vaultState = ctx.getVaultState();
    const sourceNote = vaultState.notes.find(n => n.id === mention.sourceId);
    if (!sourceNote) return;
    const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
    const converted = linkUnlinkedMention(sourceNote.source, mention, activeNode?.cleanTitle || activeNode?.title);
    if (!converted) {
      ctx.toast('未能在原位置定位该提及文本。', true);
      return;
    }
    const expectedSource = sourceNote.source;
    const entry = ctx.getWorkspaceEntry(sourceNote.id);
    if (entry && (entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty)) {
      throw new Error('引用笔记仍有未保存修改，请先保存再关联。');
    }
    await ctx.updateBackgroundNoteSource(sourceNote.id, converted.nextSource, expectedSource);
    if (entry?.state) {
      entry.state.session.replace(minimalChange(entry.state.session.source, converted.nextSource));
      entry.state.savedRevision = entry.state.session.revision;
      entry.rendered = null;
    }
    await ctx.rebuildVaultGraph();
    ctx.toast(`已在《${sourceNote.name}》中将「${mention.matchedTerm}」转为双链`);
  }

  function renderContextMicroFlashcards() {
    const titleEl = find('#context-micro-sr-title');
    const bodyEl = find('#context-micro-sr-body');
    const vaultGraph = ctx.getVaultGraph();
    if (!titleEl || !bodyEl || !vaultGraph) return;
    let srAlgo = 'fsrs';
    let srRetention = 0.90;
    let srWeights = null;
    try {
      srAlgo = window.localStorage.getItem('inkloom:sr-algorithm') === 'sm2' ? 'sm2' : 'fsrs';
      const rawRet = window.localStorage.getItem('inkloom:sr-retention');
      if (rawRet) srRetention = clampTargetRetention(Number(rawRet));
      const rawW = window.localStorage.getItem('inkloom:sr-custom-weights');
      if (rawW) {
        const parsedW = JSON.parse(rawW);
        if (Array.isArray(parsedW) && parsedW.length >= 17) srWeights = normalizeFsrsWeights(parsedW);
      }
    } catch {
      // Default to FSRS-5 R=0.90
    }
    const srData = extractFlashcardsFromNotes(vaultGraph.notes || [], { today: localDate() });
    const effectiveWeights = srWeights || srData.reviewLog?.optimizedWeights || DEFAULT_FSRS5_WEIGHTS;
    const dueMicroCards = selectDueMicroFlashcards(srData.cards || [], { limit: 3 });
    titleEl.textContent = `🧠 今日到期微闪卡 (${dueMicroCards.length}/${srData.dueCards})`;
    bodyEl.replaceChildren();
    if (!dueMicroCards.length) {
      bodyEl.innerHTML = `<p class="search-results-empty">今日待复习闪卡已清零（全库共 ${srData.totalCards} 张）</p>`;
      return;
    }
    for (const card of dueMicroCards) {
      const previews = previewFlashcardIntervals(card.schedule, {
        algorithm: srAlgo,
        requestRetention: srRetention,
        weights: effectiveWeights,
      });
      const item = document.createElement('div');
      item.className = 'context-micro-sr-card';
      item.dataset.microCardId = card.id;
      const qEl = document.createElement('strong');
      qEl.className = 'context-micro-sr-front';
      qEl.textContent = `问：${card.front}`;
      const aEl = document.createElement('div');
      aEl.className = 'context-micro-sr-back';
      aEl.hidden = true;
      aEl.textContent = `答：${card.backPlain}`;
      const actions = document.createElement('div');
      actions.className = 'context-micro-sr-actions';

      const flipBtn = document.createElement('button');
      flipBtn.type = 'button';
      flipBtn.className = 'mention-link-btn context-micro-sr-flip';
      flipBtn.textContent = '翻转';
      flipBtn.onclick = () => {
        aEl.hidden = !aEl.hidden;
      };

      const gradeCard = async (grade, label) => {
        try {
          const reviewOpts = { algorithm: srAlgo, requestRetention: srRetention, weights: effectiveWeights, cardKey: card.cardKey };
          if (card.noteId === ctx.getActiveNoteId()) {
            ctx.flushRichEditor();
            const curSrc = ctx.getDocumentSource();
            const updated = applyFlashcardReviewToSource(curSrc, card.lineNum, grade, reviewOpts);
            ctx.changeDocument(minimalChange(curSrc, updated.source), 'command');
            ctx.flushRichEditor();
            await ctx.save();
            ctx.toast(`微闪卡「${label}」已回写（下次到期：${updated.schedule.due}）`);
          } else {
            const noteRecord = ctx.getVaultState().notes.find(n => n.id === card.noteId);
            if (!noteRecord) return;
            const updated = applyFlashcardReviewToSource(noteRecord.source, card.lineNum, grade, reviewOpts);
            await ctx.updateBackgroundNoteSource(card.noteId, updated.source, noteRecord.source);
            await ctx.rebuildVaultGraph();
            ctx.toast(`微闪卡「${label}」已回写至《${card.noteTitle}》（下次到期：${updated.schedule.due}）`);
          }
          renderRightContextPanel();
        } catch (err) {
          ctx.toast(err?.message || '微闪卡回写失败', true);
        }
      };

      const againBtn = document.createElement('button');
      againBtn.type = 'button';
      againBtn.className = 'mention-link-btn context-micro-sr-grade';
      againBtn.dataset.microGrade = 'again';
      againBtn.textContent = `重来 (${previews.again.interval}天)`;
      againBtn.onclick = () => void gradeCard('again', '重来');

      const goodBtn = document.createElement('button');
      goodBtn.type = 'button';
      goodBtn.className = 'mention-link-btn context-micro-sr-grade';
      goodBtn.dataset.microGrade = 'good';
      goodBtn.textContent = `掌握 (${previews.good.interval}天)`;
      goodBtn.onclick = () => void gradeCard('good', '掌握');

      const srcBtn = document.createElement('button');
      srcBtn.type = 'button';
      srcBtn.className = 'mention-link-btn context-micro-sr-source';
      srcBtn.textContent = '来源';
      srcBtn.title = `打开《${card.noteTitle}》`;
      srcBtn.onclick = () => void ctx.openVaultNoteById(card.noteId).catch(ctx.showError);

      actions.append(flipBtn, againBtn, goodBtn, srcBtn);
      item.append(qEl, aEl, actions);
      bodyEl.append(item);
    }
  }

  function populateThermodynamicAwakeningCards(awakeList, awakenedItems = [], isLoading = false) {
    awakeList.replaceChildren();
    if (!awakenedItems.length) {
      const empty = document.createElement('p');
      empty.className = 'search-results-empty';
      empty.textContent = isLoading
        ? '正在后台 Worker 计算跨期热传导共鸣...'
        : '当前暂无可唤醒的跨期共鸣笔记。';
      awakeList.append(empty);
      return;
    }
    for (const [idx, item] of awakenedItems.entries()) {
      const card = document.createElement('div');
      card.className = 'live-inspiration-card is-awakened is-compact';
      card.dataset.awakenedNoteId = item.noteId;
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'context-link-row is-clean-card';
      const dormantText = item.dormantLabel || (
        item.dormantDays === null || item.dormantDays === undefined
          ? '未标日期'
          : (item.dormantDays === 0 ? '今日记录' : `潜伏 ${item.dormantDays}天`)
      );
      openBtn.innerHTML = `<div class="ctx-card-top"><strong class="ctx-card-title" title="${escapeHtml(item.cleanTitle)}">${escapeHtml(item.cleanTitle)}</strong><span class="ctx-card-badge is-amber">${escapeHtml(dormantText)} · R=${item.awakeningScore}</span></div><div class="ctx-card-sec">§ ${escapeHtml(item.heading)}</div><p class="ctx-card-snippet">${escapeHtml(item.snippet)}</p>`;
      openBtn.onclick = () => ctx.openVaultNoteById(item.noteId).catch(ctx.showError);
      const actions = document.createElement('div');
      actions.className = 'live-inspiration-actions';
      const wakePinBtn = document.createElement('button');
      wakePinBtn.type = 'button';
      wakePinBtn.className = 'small-command';
      wakePinBtn.dataset.awakePinIndex = String(idx);
      wakePinBtn.textContent = '对照';
      wakePinBtn.title = `在分屏对照栏打开《${item.cleanTitle}》，不离开当前写作`;
      wakePinBtn.onclick = () => {
        ctx.toggleReferencePane(item.noteId);
      };
      const wakeCiteBtn = document.createElement('button');
      wakeCiteBtn.type = 'button';
      wakeCiteBtn.className = 'small-command';
      wakeCiteBtn.dataset.awakeCiteIndex = String(idx);
      wakeCiteBtn.textContent = '唤醒引用';
      wakeCiteBtn.onclick = () => {
        ctx.insert(`\n\n> 🔥 [跨期共振唤醒] ${item.snippet} — ${item.citation}\n`, false);
        ctx.toast(`已唤醒并引用《${item.cleanTitle}》`);
      };
      const wakeLinkBtn = document.createElement('button');
      wakeLinkBtn.type = 'button';
      wakeLinkBtn.className = 'small-command';
      wakeLinkBtn.dataset.awakeLinkIndex = String(idx);
      wakeLinkBtn.textContent = '插入双链';
      wakeLinkBtn.onclick = () => {
        ctx.insert(` ${item.citation} `, false);
        ctx.toast(`已插入跨期共振双链 ${item.citation}`);
      };
      actions.append(wakePinBtn, wakeCiteBtn, wakeLinkBtn);
      card.append(openBtn, actions);
      awakeList.append(card);
    }
  }

  function scheduleWorkerThermodynamicAwakening(awakeKey, immediate = false) {
    clearTimeout(awakeningDebounceTimer);
    const runWorkerQuery = () => {
      const reqSeq = ++awakeningRequestSeq;
      const pinnedRef = ctx.getPinnedReferenceNoteId();
      const secondaryIds = pinnedRef && !String(pinnedRef).startsWith('raw:')
        ? [pinnedRef]
        : [];
      const targetNoteId = ctx.getActiveNoteId();
      const draftSnapshot = ctx.getDocumentSource();

      ctx.queryVaultIndex('ai', {
        subkind: 'thermodynamic-awakening',
        activeNoteId: targetNoteId,
        secondarySourceIds: secondaryIds,
        draftSource: draftSnapshot,
        limit: 3,
      }, { key: 'context-thermodynamic-awakening' }).then(res => {
        if (reqSeq !== awakeningRequestSeq) return;
        const items = res?.awakened || [];
        cachedAwakeningState = {
          noteId: targetNoteId,
          cacheKey: awakeKey,
          items,
        };
        const liveList = find('#thermodynamic-awakening-list');
        const liveBadge = document.querySelector('[data-inspire-mode="awakening"] b');
        if (liveBadge) liveBadge.textContent = String(items.length);
        if (liveList) populateThermodynamicAwakeningCards(liveList, items, false);
      }).catch(err => {
        if (err?.code === 'TASK_CANCELLED' || err?.name === 'AbortError') return;
      });
    };

    if (immediate) runWorkerQuery();
    else awakeningDebounceTimer = setTimeout(runWorkerQuery, 150);
  }

  function renderRightContextPanel() {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    renderContextMicroFlashcards();
    const activeNoteIdentity = ctx.getActiveNoteId();
    const settings = ctx.getSettings();
    const docSource = ctx.getDocumentSource();
    const docName = ctx.getDocumentInfo().name;
    const backlinks = vaultGraph.backlinksByNote.get(activeNoteIdentity) || [];
    const outgoing = vaultGraph.outgoingByNote.get(activeNoteIdentity) || [];
    const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
    const headings = activeNode?.headings || [];

    find('#side-in-count').textContent = `${backlinks.length}`;
    find('#side-out-count').textContent = `${outgoing.length}`;
    find('#side-heading-count').textContent = `${headings.length}`;
    const mentions = vaultGraph.unlinkedMentionsByNote.get(activeNoteIdentity) || [];
    const smartMode = settings.smartWikiLinkMode || 'semi-auto';
    const smartEngine = settings.smartWikiLinkEngine || 'offline-cosine';
    const smartSuggestions = smartMode === 'manual' ? [] : discoverSmartWikiLinks(
      vaultGraph.notes || [],
      { id: activeNoteIdentity, title: docName, source: docSource },
      { engine: smartEngine, llmConfirmedTargets: smartWikiLinkLlmConfirmed },
    );
    const totalMentions = String(mentions.length + smartSuggestions.length);
    find('#side-mention-count').textContent = totalMentions;
    const inspirations = computeLiveSmartConnections({
      activeNoteId: activeNoteIdentity,
      activeTitle: docName,
      source: docSource,
      cursorOffset: ctx.getSelection().from,
      notes: vaultGraph.notes || [],
      limit: 3,
    });
    const sideInsp = find('#side-inspiration-count'); if (sideInsp) sideInsp.textContent = `${inspirations.length}`;
    const allCompanionSources = collectVaultCompanionSources(vaultGraph.notes || [], {
      activeNoteId: activeNoteIdentity,
      limit: 60,
    });
    const sideComp = find('#side-companion-count'); if (sideComp) sideComp.textContent = `${allCompanionSources.length}`;
    const dewIn = find('#dew-in-count'); if (dewIn) dewIn.textContent = `${backlinks.length}`;
    const dewOut = find('#dew-out-count'); if (dewOut) dewOut.textContent = `${outgoing.length}`;
    const dewHead = find('#dew-heading-count'); if (dewHead) dewHead.textContent = `${headings.length}`;
    const dewMen = find('#dew-mention-count'); if (dewMen) dewMen.textContent = totalMentions;
    const dewInsp = find('#dew-inspiration-count'); if (dewInsp) dewInsp.textContent = `${inspirations.length}`;
    const dewComp = find('#dew-companion-count'); if (dewComp) dewComp.textContent = `${allCompanionSources.length}`;

    for (const btn of document.querySelectorAll('[data-context-tab]')) {
      const active = btn.dataset.contextTab === contextTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const pill of document.querySelectorAll('[data-right-dewdrop]')) {
      const active = pill.dataset.rightDewdrop === contextTab;
      pill.classList.toggle('active', active);
      pill.setAttribute('aria-pressed', String(active));
    }
    ctx.renderTopDewdropTabs();

    const list = find('#context-list');
    list.setAttribute('aria-labelledby', `ctx-tab-${contextTab}`);
    list.replaceChildren();
    if (contextTab === 'backlinks') {
      if (!backlinks.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '暂无反向链接';
        list.append(empty);
        return;
      }
      for (const item of backlinks) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'context-link-row';
        row.dataset.jumpNoteId = item.sourceId;
        row.dataset.jumpOffset = String(item.from);
        row.innerHTML = `<strong>← ${escapeHtml(item.sourceTitle)}</strong><small>${escapeHtml(item.snippet)}</small>`;
        list.append(row);
      }
    } else if (contextTab === 'outgoing') {
      if (!outgoing.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '本篇尚未包含 [[双链]] 出链';
        list.append(empty);
        return;
      }
      for (const item of outgoing) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'context-link-row';
        row.dataset.followTarget = item.target;
        row.dataset.followHeading = item.heading || '';
        row.dataset.followGhost = String(item.ghost);
        row.innerHTML = `<strong>→ ${escapeHtml(item.display)} ${item.ghost ? '<span style="color:#b87628">(待建)</span>' : ''}</strong><small>${escapeHtml(item.snippet)}</small>`;
        list.append(row);
      }
    } else if (contextTab === 'mentions') {
      const activeMentionSubMode = settings.mentionSubMode || 'smart';
      const subModeBar = document.createElement('div');
      subModeBar.className = 'context-submode-bar';
      subModeBar.setAttribute('role', 'tablist');
      subModeBar.setAttribute('aria-label', '提及与补链视图切换');
      for (const [mKey, mLabel] of [
        ['smart', `✨ 智能补链 (${smartSuggestions.length})`],
        ['incoming', `🔗 跨篇提及 (${mentions.length})`],
      ]) {
        const isSelected = activeMentionSubMode === mKey;
        const mBtn = document.createElement('button');
        mBtn.type = 'button';
        mBtn.setAttribute('role', 'tab');
        mBtn.className = 'context-submode-pill' + (isSelected ? ' is-active' : '');
        mBtn.dataset.mentionSubmode = mKey;
        mBtn.setAttribute('aria-selected', String(isSelected));
        mBtn.tabIndex = isSelected ? 0 : -1;
        mBtn.textContent = mLabel;
        mBtn.onclick = () => {
          settings.mentionSubMode = mKey;
          renderRightContextPanel();
        };
        subModeBar.append(mBtn);
      }
      list.append(subModeBar);

      const smartPanel = document.createElement('section');
      smartPanel.className = 'smart-wikilink-panel';
      smartPanel.id = 'smart-wikilink-panel';
      smartPanel.hidden = activeMentionSubMode !== 'smart';
      const controls = document.createElement('div');
      controls.className = 'smart-wikilink-controls is-compact-grid';

      const selectRow = document.createElement('div');
      selectRow.className = 'smart-wikilink-select-row';

      const modeSelect = document.createElement('select');
      modeSelect.id = 'smart-wikilink-mode';
      modeSelect.setAttribute('aria-label', '双链触发模式');
      modeSelect.append(
        new Option('半自动提醒', 'semi-auto'),
        new Option('全自动补链', 'auto'),
        new Option('纯手工双链', 'manual'),
      );
      modeSelect.value = smartMode;
      modeSelect.onchange = () => {
        settings.smartWikiLinkMode = modeSelect.value;
        ctx.applySettings();
        renderRightContextPanel();
      };

      const engineSelect = document.createElement('select');
      engineSelect.id = 'smart-wikilink-engine';
      engineSelect.setAttribute('aria-label', '双链识别引擎');
      engineSelect.append(
        new Option('离线余弦+词法', 'offline-cosine'),
        new Option('本地 SmolLM2', 'local-llm'),
        new Option('在线 Gemini 4', 'online-llm'),
      );
      engineSelect.value = smartEngine;
      engineSelect.onchange = () => {
        settings.smartWikiLinkEngine = engineSelect.value;
        smartWikiLinkLlmConfirmed = null;
        ctx.applySettings();
        renderRightContextPanel();
      };
      selectRow.append(modeSelect, engineSelect);

      const actionRow = document.createElement('div');
      actionRow.className = 'smart-wikilink-actions';
      const scanBtn = document.createElement('button');
      scanBtn.type = 'button';
      scanBtn.className = 'small-command';
      scanBtn.id = 'smart-wikilink-scan';
      scanBtn.disabled = smartWikiLinkBusy;
      scanBtn.textContent = smartWikiLinkBusy ? '分析中...' : '智能扫描';
      scanBtn.onclick = async () => {
        if (smartWikiLinkBusy) return;
        smartWikiLinkBusy = true;
        renderRightContextPanel();
        try {
          if (settings.smartWikiLinkMode === 'manual') settings.smartWikiLinkMode = 'semi-auto';
          const curSource = ctx.getDocumentSource();
          const baseCandidates = discoverSmartWikiLinks(ctx.getVaultGraph()?.notes || [], { id: ctx.getActiveNoteId(), title: ctx.getDocumentInfo().name, source: curSource }, { engine: 'offline-cosine' });
          const curEngine = settings.smartWikiLinkEngine || 'offline-cosine';
          if ((curEngine === 'local-llm' || curEngine === 'online-llm') && baseCandidates.length) {
            const prompt = buildLlmWikiLinkPrompt(curSource, baseCandidates);
            const aiCfg = settings.pluginSettings?.['ai-assistant']?.['provider-config'] || {};
            const reqPayload = curEngine === 'local-llm'
              ? { provider: 'local-gguf', endpoint: 'http://127.0.0.1:11435/v1/chat/completions', model: 'smollm2:135m-instruct-q4_0', maxTokens: 32, ...prompt }
              : { provider: aiCfg.provider && aiCfg.provider !== 'local-grounded' ? aiCfg.provider : 'openai-compatible', endpoint: aiCfg.endpoint && !aiCfg.endpoint.startsWith('local:') ? aiCfg.endpoint : 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: aiCfg.model || 'gemini-4', maxTokens: 48, ...prompt };
            let llmUnavailable = false;
            try {
              const resp = await ctx.call('aiCompleteHttp', reqPayload);
              const confirmedSet = new Set();
              const replyText = String(resp?.answer || '').toLocaleLowerCase();
              for (const cand of baseCandidates) {
                if (replyText.includes(cand.targetTitle.toLocaleLowerCase()) || replyText.includes(cand.targetStem.toLocaleLowerCase()) || replyText.includes(cand.matchedTerm.toLocaleLowerCase())) {
                  confirmedSet.add(cand.targetId);
                }
              }
              smartWikiLinkLlmConfirmed = confirmedSet;
            } catch {
              smartWikiLinkLlmConfirmed = new Set();
              llmUnavailable = true;
            }
            ctx.toast(llmUnavailable
              ? `模型服务未连接，已按本地词面与语义发现 ${baseCandidates.length} 处双链候选`
              : `已发现 ${baseCandidates.length} 处可补充双链（模型确认 ${smartWikiLinkLlmConfirmed.size} 处）`);
          } else {
            smartWikiLinkLlmConfirmed = new Set();
            ctx.toast(`已发现 ${baseCandidates.length} 处可补充双链`);
          }
        } finally {
          smartWikiLinkBusy = false;
          renderRightContextPanel();
        }
      };

      const applyAllBtn = document.createElement('button');
      applyAllBtn.type = 'button';
      applyAllBtn.className = 'small-command';
      applyAllBtn.id = 'smart-wikilink-apply-all';
      applyAllBtn.disabled = smartWikiLinkBusy || !smartSuggestions.length;
      applyAllBtn.textContent = '一键自动补链';
      applyAllBtn.onclick = () => {
        ctx.flushRichEditor();
        const curSrc = ctx.getDocumentSource();
        const result = applySmartWikiLinks(curSrc, smartSuggestions, { minScore: 0.35 });
        if (result.appliedCount > 0) {
          ctx.changeDocument(minimalChange(curSrc, result.source), 'command');
          ctx.toast(`已自动补充 ${result.appliedCount} 处双链（可按 Ctrl+Z 撤销）`);
          renderRightContextPanel();
        } else {
          ctx.toast('当前笔记暂无可自动补充的高置信度双链');
        }
      };

      actionRow.append(scanBtn, applyAllBtn);
      controls.append(selectRow, actionRow);
      smartPanel.append(controls);

      const suggestionList = document.createElement('div');
      suggestionList.id = 'smart-wikilink-suggestions';
      suggestionList.className = 'smart-connections-list';
      if (smartMode === 'manual') {
        const msg = document.createElement('p');
        msg.className = 'search-results-empty';
        msg.textContent = '当前为纯手工双链模式；切换为「半自动」或「全自动」可启用双链推荐。';
        suggestionList.append(msg);
      } else if (!smartSuggestions.length) {
        const msg = document.createElement('p');
        msg.className = 'search-results-empty';
        msg.textContent = '本篇正文暂无待补充的双链建议。';
        suggestionList.append(msg);
      } else {
        for (const [idx, item] of smartSuggestions.entries()) {
          const matchPct = Math.max(55, Math.min(99, Math.round(Number(item.score || 0.72) * 100)));
          const row = document.createElement('div');
          row.className = 'smart-connection-card is-clean-card smart-suggestion-row';
          row.dataset.smartSuggestionId = item.targetId;
          const topRow = document.createElement('div');
          topRow.className = 'smart-clean-card-top';
          const infoBtn = document.createElement('button');
          infoBtn.type = 'button';
          infoBtn.className = 'context-link-row smart-clean-title-btn';
          infoBtn.innerHTML = `<strong>「${escapeHtml(item.matchedTerm)}」 → [[${escapeHtml(item.targetStem)}]]</strong>`;
          infoBtn.onclick = () => ctx.reveal(item.from, item.to);
          infoBtn.onmouseenter = () => ctx.scheduleWikiPopover({ target: item.targetStem, display: item.targetTitle, rect: infoBtn.getBoundingClientRect(), extraBadge: `匹配 ${matchPct}%` });
          infoBtn.onmouseleave = () => ctx.hideWikiPopoverDelayed();
          const badge = document.createElement('span');
          badge.className = 'smart-cosine-badge';
          badge.textContent = `匹配 ${matchPct}%`;
          topRow.append(infoBtn, badge);

          const footRow = document.createElement('div');
          footRow.className = 'smart-clean-card-foot';
          const metaSmall = document.createElement('small');
          metaSmall.className = 'smart-clean-meta';
          metaSmall.textContent = `点击定位正文 · 目标：《${item.targetTitle}》`;
          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = 'small-command smart-insert-btn';
          applyBtn.dataset.applySmartIndex = String(idx);
          applyBtn.textContent = '+ 补链';
          applyBtn.onclick = () => {
            ctx.flushRichEditor();
            const curSrc = ctx.getDocumentSource();
            const applied = applySmartWikiLinks(curSrc, [item], { onlyUnlinkedTargets: false, minScore: 0.2 });
            if (applied.appliedCount > 0) {
              ctx.changeDocument(minimalChange(curSrc, applied.source), 'command');
              ctx.toast(`已将「${item.matchedTerm}」补充为 ${item.replacement}`);
              renderRightContextPanel();
            }
          };
          footRow.append(metaSmall, applyBtn);
          row.append(topRow, footRow);
          suggestionList.append(row);
        }
      }
      smartPanel.append(suggestionList);
      list.append(smartPanel);

      const incomingWrap = document.createElement('section');
      incomingWrap.className = 'smart-connections-list';
      incomingWrap.hidden = activeMentionSubMode !== 'incoming';
      if (!mentions.length) {
        const msg = document.createElement('p');
        msg.className = 'search-results-empty';
        msg.textContent = '其他笔记暂无未加双链的本篇标题提及。';
        incomingWrap.append(msg);
      } else {
        for (const [index, item] of mentions.entries()) {
          const row = document.createElement('div');
          row.className = 'context-mention-row';
          const open = document.createElement('button');
          open.type = 'button';
          open.className = 'context-link-row';
          open.dataset.jumpNoteId = item.sourceId;
          open.dataset.jumpOffset = String(item.from);
          open.innerHTML = `<strong>${escapeHtml(item.sourceTitle)}</strong><small>${escapeHtml(item.snippet)}</small>`;
          const link = document.createElement('button');
          link.type = 'button';
          link.className = 'small-command';
          link.dataset.convertMentionIndex = String(index);
          link.textContent = '建立链接';
          row.append(open, link);
          incomingWrap.append(row);
        }
      }
      list.append(incomingWrap);
    } else if (contextTab === 'inspiration') {
      const inspirePanel = document.createElement('section');
      inspirePanel.className = 'live-smart-connections-panel';
      inspirePanel.id = 'live-smart-connections-panel';

      const pinnedRef = ctx.getPinnedReferenceNoteId() || '';
      const awakeKey = `${vaultGraph.version}:${activeNoteIdentity}:${pinnedRef}:${docSource.length}:${docSource.slice(-48)}`;
      const hasWarmForNote = cachedAwakeningState.noteId === activeNoteIdentity;
      const awakenedItems = hasWarmForNote ? cachedAwakeningState.items : [];
      const needsWorkerCompute = cachedAwakeningState.cacheKey !== awakeKey;

      const subSwitchBar = document.createElement('div');
      subSwitchBar.className = 'context-submode-bar';
      subSwitchBar.setAttribute('role', 'tablist');
      subSwitchBar.setAttribute('aria-label', '灵感推荐引擎切换');

      const cosineTabBtn = document.createElement('button');
      cosineTabBtn.type = 'button';
      cosineTabBtn.setAttribute('role', 'tab');
      cosineTabBtn.className = 'context-submode-pill' + (inspirationSubMode === 'cosine' ? ' is-active' : '');
      cosineTabBtn.dataset.inspireMode = 'cosine';
      cosineTabBtn.setAttribute('aria-selected', String(inspirationSubMode === 'cosine'));
      cosineTabBtn.tabIndex = inspirationSubMode === 'cosine' ? 0 : -1;
      cosineTabBtn.innerHTML = `<span>💡 语义共鸣</span><b>${inspirations.length}</b>`;

      const awakeTabBtn = document.createElement('button');
      awakeTabBtn.type = 'button';
      awakeTabBtn.setAttribute('role', 'tab');
      awakeTabBtn.className = 'context-submode-pill' + (inspirationSubMode === 'awakening' ? ' is-active' : '');
      awakeTabBtn.dataset.inspireMode = 'awakening';
      awakeTabBtn.setAttribute('aria-selected', String(inspirationSubMode === 'awakening'));
      awakeTabBtn.tabIndex = inspirationSubMode === 'awakening' ? 0 : -1;
      awakeTabBtn.innerHTML = `<span>🔥 跨期唤醒</span><b>${awakenedItems.length}</b>`;

      subSwitchBar.append(cosineTabBtn, awakeTabBtn);
      inspirePanel.append(subSwitchBar);

      const cosineContainer = document.createElement('div');
      cosineContainer.className = 'context-submode-pane';
      cosineContainer.id = 'live-cosine-list';
      cosineContainer.hidden = inspirationSubMode !== 'cosine';

      if (!inspirations.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '当前段落暂无跨笔记高共鸣摘录。';
        cosineContainer.append(empty);
      } else {
        for (const [idx, item] of inspirations.entries()) {
          const card = document.createElement('div');
          card.className = 'live-inspiration-card is-compact';
          card.dataset.inspirationNoteId = item.noteId;
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'context-link-row is-clean-card';
          const matchPct = Math.min(99, Math.max(62, Math.round((item.cosine * 0.65 + Math.min(1, item.score) * 0.35) * 100)));
          openBtn.innerHTML = `<div class="ctx-card-top"><strong class="ctx-card-title" title="${escapeHtml(item.noteTitle)}">${escapeHtml(item.noteTitle)}</strong><span class="ctx-card-badge is-teal">共鸣 ${matchPct}%</span></div><div class="ctx-card-sec">§ ${escapeHtml(item.heading)}</div><p class="ctx-card-snippet">${escapeHtml(item.snippet)}</p>`;
          openBtn.onclick = () => ctx.openVaultNoteById(item.noteId, item.heading !== '核心段落' ? item.heading : '', item.from).catch(ctx.showError);
          const actions = document.createElement('div');
          actions.className = 'live-inspiration-actions';
          const pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'small-command';
          pinBtn.dataset.inspirePinIndex = String(idx);
          pinBtn.textContent = '对照';
          pinBtn.title = `在分屏对照栏打开《${item.noteTitle}》，不离开当前写作`;
          pinBtn.onclick = () => {
            ctx.toggleReferencePane(item.noteId);
          };
          const quoteBtn = document.createElement('button');
          quoteBtn.type = 'button';
          quoteBtn.className = 'small-command';
          quoteBtn.dataset.inspireQuoteIndex = String(idx);
          quoteBtn.textContent = '引用段落';
          quoteBtn.onclick = () => {
            ctx.insert(`\n\n> ${item.snippet} — ${item.citation}\n`, false);
            ctx.toast(`已从《${item.noteTitle}》插入灵感摘录引用`);
          };
          const linkBtn = document.createElement('button');
          linkBtn.type = 'button';
          linkBtn.className = 'small-command';
          linkBtn.dataset.inspireLinkIndex = String(idx);
          linkBtn.textContent = '插入双链';
          linkBtn.onclick = () => {
            ctx.insert(` ${item.citation} `, false);
            ctx.toast(`已插入双链 ${item.citation}`);
          };
          actions.append(pinBtn, quoteBtn, linkBtn);
          card.append(openBtn, actions);
          cosineContainer.append(card);
        }
      }

      const awakeList = document.createElement('div');
      awakeList.className = 'context-submode-pane';
      awakeList.id = 'thermodynamic-awakening-list';
      awakeList.hidden = inspirationSubMode !== 'awakening';
      populateThermodynamicAwakeningCards(awakeList, awakenedItems, !hasWarmForNote && needsWorkerCompute);

      if (needsWorkerCompute) {
        scheduleWorkerThermodynamicAwakening(awakeKey, !hasWarmForNote);
      }

      cosineTabBtn.onclick = () => {
        inspirationSubMode = 'cosine';
        cosineTabBtn.classList.add('is-active');
        cosineTabBtn.setAttribute('aria-selected', 'true');
        cosineTabBtn.tabIndex = 0;
        awakeTabBtn.classList.remove('is-active');
        awakeTabBtn.setAttribute('aria-selected', 'false');
        awakeTabBtn.tabIndex = -1;
        cosineContainer.hidden = false;
        awakeList.hidden = true;
      };
      awakeTabBtn.onclick = () => {
        inspirationSubMode = 'awakening';
        awakeTabBtn.classList.add('is-active');
        awakeTabBtn.setAttribute('aria-selected', 'true');
        awakeTabBtn.tabIndex = 0;
        cosineTabBtn.classList.remove('is-active');
        cosineTabBtn.setAttribute('aria-selected', 'false');
        cosineTabBtn.tabIndex = -1;
        cosineContainer.hidden = true;
        awakeList.hidden = false;
      };

      inspirePanel.append(cosineContainer, awakeList);
      list.append(inspirePanel);
    } else if (contextTab === 'companion') {
      const activeElId = document.activeElement?.id || '';
      const selectionStart = document.activeElement?.selectionStart ?? null;
      const selectionEnd = document.activeElement?.selectionEnd ?? null;

      const companionPanel = document.createElement('section');
      companionPanel.className = 'live-smart-connections-panel context-companion-panel';
      companionPanel.id = 'context-companion-panel';

      const subBar = document.createElement('div');
      subBar.className = 'context-submode-bar';
      subBar.setAttribute('role', 'tablist');
      subBar.setAttribute('aria-label', '非模态伴随工具切换');

      const citeTabBtn = document.createElement('button');
      citeTabBtn.type = 'button';
      citeTabBtn.setAttribute('role', 'tab');
      citeTabBtn.className = 'context-submode-pill' + (companionSubMode === 'citations' ? ' is-active' : '');
      citeTabBtn.dataset.companionMode = 'citations';
      citeTabBtn.setAttribute('aria-selected', String(companionSubMode === 'citations'));
      citeTabBtn.tabIndex = companionSubMode === 'citations' ? 0 : -1;
      citeTabBtn.innerHTML = `<span>📚 文献引文</span><b>${allCompanionSources.length}</b>`;

      const searchTabBtn = document.createElement('button');
      searchTabBtn.type = 'button';
      searchTabBtn.setAttribute('role', 'tab');
      searchTabBtn.className = 'context-submode-pill' + (companionSubMode === 'search' ? ' is-active' : '');
      searchTabBtn.dataset.companionMode = 'search';
      searchTabBtn.setAttribute('aria-selected', String(companionSubMode === 'search'));
      searchTabBtn.tabIndex = companionSubMode === 'search' ? 0 : -1;
      searchTabBtn.innerHTML = `<span>🔎 段落快查</span><b id="companion-search-hit-count">${companionSearchChunks.length}</b>`;

      subBar.append(citeTabBtn, searchTabBtn);
      companionPanel.append(subBar);

      // Pane 1: Literature & Excerpt Citations (Non-Modal)
      const citePane = document.createElement('div');
      citePane.className = 'context-submode-pane';
      citePane.id = 'context-companion-citations-pane';
      citePane.hidden = companionSubMode !== 'citations';

      const citeFilterInput = document.createElement('input');
      citeFilterInput.type = 'search';
      citeFilterInput.id = 'context-companion-cite-filter';
      citeFilterInput.className = 'vault-filter-input';
      citeFilterInput.placeholder = '筛选题录、@citekey、作者或摘录…';
      citeFilterInput.setAttribute('aria-label', '筛选伴随文献与摘录');
      citeFilterInput.value = companionCiteFilter;

      const citeList = document.createElement('div');
      citeList.className = 'context-submode-pane';
      citeList.id = 'context-companion-cite-list';

      const renderCompanionCiteCards = () => {
        citeList.replaceChildren();
        const filtered = collectVaultCompanionSources(vaultGraph.notes || [], {
          query: companionCiteFilter,
          activeNoteId: activeNoteIdentity,
          limit: 24,
        });
        if (!filtered.length) {
          const empty = document.createElement('p');
          empty.className = 'search-results-empty';
          empty.textContent = companionCiteFilter
            ? '未匹配到符合条件的文献或摘录笔记。'
            : '当前知识库暂无题录（sources/）或摘录（excerpts/）笔记。';
          citeList.append(empty);
          return;
        }
        for (const [idx, srcItem] of filtered.entries()) {
          const card = document.createElement('div');
          card.className = 'live-inspiration-card is-compact';
          card.dataset.companionSourceId = srcItem.noteId;
          const badgeText = srcItem.citeKey
            ? `@${srcItem.citeKey}`
            : (srcItem.kind === 'excerpt' ? '可溯源摘录' : '文献资料');
          const metaLine = [srcItem.author, srcItem.year, srcItem.doi ? `DOI:${srcItem.doi}` : ''].filter(Boolean).join(' · ') || srcItem.relativePath;

          const headBtn = document.createElement('button');
          headBtn.type = 'button';
          headBtn.className = 'context-link-row is-clean-card';
          headBtn.innerHTML =
            `<div class="ctx-card-top"><strong class="ctx-card-title" title="${escapeHtml(srcItem.title)}">${escapeHtml(srcItem.title)}</strong><span class="ctx-card-badge ${srcItem.kind === 'excerpt' ? 'is-amber' : 'is-teal'}">${escapeHtml(badgeText)}</span></div>` +
            `<div class="ctx-card-sec">${escapeHtml(metaLine)}</div>` +
            (srcItem.snippet ? `<p class="ctx-card-snippet">${escapeHtml(srcItem.snippet)}</p>` : '');
          headBtn.onclick = () => {
            if (srcItem.rawFile) {
              ctx.openRawDocumentInReferencePane(srcItem.rawFile, { page: srcItem.readerPage, cfi: srcItem.readerCfi }).catch(ctx.showError);
            } else {
              ctx.toggleReferencePane(srcItem.noteId);
            }
          };

          const actions = document.createElement('div');
          actions.className = 'live-inspiration-actions';

          const pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'small-command';
          pinBtn.dataset.companionSourcePin = String(idx);
          pinBtn.textContent = '对照';
          pinBtn.title = srcItem.rawFile
            ? `在分屏对照栏打开原件 ${srcItem.rawFile}`
            : `在分屏对照栏打开《${srcItem.title}》`;
          pinBtn.onclick = () => {
            if (srcItem.rawFile) {
              ctx.openRawDocumentInReferencePane(srcItem.rawFile, { page: srcItem.readerPage, cfi: srcItem.readerCfi }).catch(ctx.showError);
            } else {
              ctx.toggleReferencePane(srcItem.noteId);
            }
          };

          const inlineCiteBtn = document.createElement('button');
          inlineCiteBtn.type = 'button';
          inlineCiteBtn.className = 'small-command';
          inlineCiteBtn.dataset.companionCiteInline = String(idx);
          inlineCiteBtn.textContent = srcItem.citeKey ? '插入 [@key]' : '插入引文';
          inlineCiteBtn.onclick = () => {
            ctx.insert(` ${srcItem.inlineCitation} `, false);
            ctx.toast(`已插入文献引文 ${srcItem.inlineCitation}`);
          };

          const gbtBtn = document.createElement('button');
          gbtBtn.type = 'button';
          gbtBtn.className = 'small-command';
          gbtBtn.dataset.companionCiteGbt = String(idx);
          gbtBtn.textContent = '国标引文';
          gbtBtn.title = '按 GB/T 7714 格式插入当前笔记光标处';
          gbtBtn.onclick = () => {
            ctx.insert(`\n- ${srcItem.gbtCitation}\n`, false);
            ctx.toast(`已插入 GB/T 7714 参考文献条目：《${srcItem.title}》`);
          };

          actions.append(pinBtn, inlineCiteBtn, gbtBtn);
          card.append(headBtn, actions);
          citeList.append(card);
        }
      };

      citeFilterInput.oninput = () => {
        companionCiteFilter = citeFilterInput.value;
        renderCompanionCiteCards();
      };
      renderCompanionCiteCards();
      citePane.append(citeFilterInput, citeList);

      // Pane 2: Non-Modal Cross-Vault Passage Quick Search
      const searchPane = document.createElement('div');
      searchPane.className = 'context-submode-pane';
      searchPane.id = 'context-companion-search-pane';
      searchPane.hidden = companionSubMode !== 'search';

      const searchBarRow = document.createElement('div');
      searchBarRow.className = 'inline-tag-input-row';
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.id = 'context-companion-search-input';
      searchInput.className = 'vault-filter-input';
      searchInput.placeholder = '跨库检索段落或原句（按回车快查）…';
      searchInput.setAttribute('aria-label', '伴随跨库段落检索词');
      searchInput.value = companionSearchQuery;

      const searchRunBtn = document.createElement('button');
      searchRunBtn.type = 'button';
      searchRunBtn.id = 'context-companion-search-btn';
      searchRunBtn.className = 'small-command';
      searchRunBtn.textContent = '快查';
      searchBarRow.append(searchInput, searchRunBtn);

      const searchResultsWrap = document.createElement('div');
      searchResultsWrap.className = 'context-submode-pane';
      searchResultsWrap.id = 'context-companion-search-results';

      const populateCompanionSearchResults = () => {
        const liveWrap = find('#context-companion-search-results') || searchResultsWrap;
        liveWrap.replaceChildren();
        const badgeEl = find('#companion-search-hit-count');
        if (badgeEl) badgeEl.textContent = String(companionSearchChunks.length);
        if (companionSearchBusy) {
          const loading = document.createElement('p');
          loading.className = 'search-results-empty';
          loading.textContent = '正在后台检索跨库关联段落…';
          liveWrap.append(loading);
          return;
        }
        if (!companionSearchQuery.trim()) {
          const hint = document.createElement('p');
          hint.className = 'search-results-empty';
          hint.textContent = '输入关键词跨库查找段落，无需离开当前写作画布即可分屏对照或插入引文。';
          liveWrap.append(hint);
          return;
        }
        if (!companionSearchChunks.length) {
          const empty = document.createElement('p');
          empty.className = 'search-results-empty';
          empty.textContent = '未命中匹配的公开/内控笔记段落（机密与加密笔记已隔离）。';
          liveWrap.append(empty);
          return;
        }
        for (const [idx, chunk] of companionSearchChunks.entries()) {
          const card = document.createElement('div');
          card.className = 'live-inspiration-card is-compact';
          card.dataset.companionHitId = chunk.noteId;
          const excerptClean = String(chunk.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
          const headBtn = document.createElement('button');
          headBtn.type = 'button';
          headBtn.className = 'context-link-row is-clean-card';
          headBtn.innerHTML =
            `<div class="ctx-card-top"><strong class="ctx-card-title" title="${escapeHtml(chunk.title)}">${escapeHtml(chunk.title)}</strong><span class="ctx-card-badge is-teal">Ln ${chunk.lineFrom || 1}</span></div>` +
            `<div class="ctx-card-sec">§ ${escapeHtml(chunk.heading || '正文段落')}</div>` +
            `<p class="ctx-card-snippet">${escapeHtml(excerptClean)}</p>`;
          headBtn.onclick = () => {
            ctx.toggleReferencePane(chunk.noteId);
          };

          const actions = document.createElement('div');
          actions.className = 'live-inspiration-actions';
          const pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'small-command';
          pinBtn.dataset.companionHitPin = String(idx);
          pinBtn.textContent = '对照';
          pinBtn.onclick = () => {
            ctx.toggleReferencePane(chunk.noteId);
          };
          const quoteBtn = document.createElement('button');
          quoteBtn.type = 'button';
          quoteBtn.className = 'small-command';
          quoteBtn.dataset.companionHitQuote = String(idx);
          quoteBtn.textContent = '插入引文';
          quoteBtn.onclick = () => {
            ctx.insert(`\n\n> ${excerptClean} — ${chunk.citation}\n`, false);
            ctx.toast(`已从《${chunk.title}》插入段落引文`);
          };
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'small-command';
          openBtn.dataset.companionHitOpen = String(idx);
          openBtn.textContent = '跳转';
          openBtn.onclick = () => {
            ctx.openVaultNoteById(chunk.noteId, '', chunk.from ?? 0).catch(ctx.showError);
          };
          actions.append(pinBtn, quoteBtn, openBtn);
          card.append(headBtn, actions);
          liveWrap.append(card);
        }
      };

      const executeCompanionSearch = (immediate, attempt = 0) => {
        clearTimeout(companionSearchTimer);
        const q = String(searchInput.value || companionSearchQuery || '').trim();
        companionSearchQuery = q;
        if (!q) {
          companionSearchChunks = [];
          companionSearchBusy = false;
          populateCompanionSearchResults();
          return;
        }
        const run = () => {
          const seq = ++companionSearchSeq;
          companionSearchBusy = true;
          populateCompanionSearchResults();
          ctx.queryVaultIndex('ai', {
            subkind: 'search',
            query: q,
            mode: 'hybrid',
            limit: 8,
            scope: { kind: 'vault', activeNoteId: ctx.getActiveNoteId() },
          }, { key: 'context-companion-search' }).then(res => {
            if (seq !== companionSearchSeq) return;
            companionSearchChunks = (res?.chunks || []).filter(c => c.noteId !== ctx.getActiveNoteId());
            companionSearchBusy = false;
            populateCompanionSearchResults();
          }).catch(err => {
            if (seq !== companionSearchSeq) return;
            if ((err?.code === 'TASK_CANCELLED' || err?.name === 'AbortError') && attempt < 4) {
              companionSearchTimer = setTimeout(() => executeCompanionSearch(true, attempt + 1), 140 * (attempt + 1));
              return;
            }
            companionSearchBusy = false;
            populateCompanionSearchResults();
          });
        };
        if (immediate) run();
        else companionSearchTimer = setTimeout(run, 130);
      };

      searchInput.oninput = () => {
        if (!ctx.isComposing?.()) executeCompanionSearch(false);
      };
      searchInput.oncompositionend = () => executeCompanionSearch(false);
      searchInput.onkeydown = event => {
        if (ctx.isComposing?.() || ctx.shouldSuppressImeKeydown?.(event)) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          executeCompanionSearch(true);
        }
      };
      searchRunBtn.onclick = () => executeCompanionSearch(true);

      populateCompanionSearchResults();
      searchPane.append(searchBarRow, searchResultsWrap);

      citeTabBtn.onclick = () => {
        companionSubMode = 'citations';
        citeTabBtn.classList.add('is-active');
        citeTabBtn.setAttribute('aria-selected', 'true');
        citeTabBtn.tabIndex = 0;
        searchTabBtn.classList.remove('is-active');
        searchTabBtn.setAttribute('aria-selected', 'false');
        searchTabBtn.tabIndex = -1;
        citePane.hidden = false;
        searchPane.hidden = true;
      };
      searchTabBtn.onclick = () => {
        companionSubMode = 'search';
        searchTabBtn.classList.add('is-active');
        searchTabBtn.setAttribute('aria-selected', 'true');
        searchTabBtn.tabIndex = 0;
        citeTabBtn.classList.remove('is-active');
        citeTabBtn.setAttribute('aria-selected', 'false');
        citeTabBtn.tabIndex = -1;
        citePane.hidden = true;
        searchPane.hidden = false;
        searchInput.focus();
      };

      companionPanel.append(citePane, searchPane);
      list.append(companionPanel);

      if (activeElId === 'context-companion-cite-filter' || activeElId === 'context-companion-search-input') {
        const restored = find('#' + activeElId);
        if (restored && !restored.closest('[hidden]')) {
          restored.focus({ preventScroll: true });
          if (Number.isInteger(selectionStart) && Number.isInteger(selectionEnd)) {
            try { restored.setSelectionRange(selectionStart, selectionEnd); } catch {}
          }
        }
      }
    } else {
      if (!headings.length) {
        const empty = document.createElement('p');
        empty.className = 'search-results-empty';
        empty.textContent = '暂无章节标题';
        list.append(empty);
        return;
      }
      for (const [hIdx, h] of headings.entries()) {
        const row = document.createElement('div');
        row.className = 'context-heading-item-row';
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'context-link-row';
        jumpBtn.style.paddingLeft = `${8 + (h.level - 1) * 10}px`;
        jumpBtn.innerHTML = `<strong>H${h.level} · ${escapeHtml(h.text)}</strong>`;
        jumpBtn.onclick = () => ctx.reveal(h.from, h.from);

        const moveWrap = document.createElement('div');
        moveWrap.className = 'context-heading-moves';
        for (const [dir, symbol, label] of [['up', '↑', '上移此章节'], ['down', '↓', '下移此章节']]) {
          const mBtn = document.createElement('button');
          mBtn.type = 'button';
          mBtn.className = 'heading-move-btn';
          mBtn.dataset.moveHeadingIndex = String(hIdx);
          mBtn.dataset.moveHeadingDir = dir;
          mBtn.title = `${label}（连同子内容整块无损移动）`;
          mBtn.textContent = symbol;
          mBtn.onclick = evt => {
            evt.stopPropagation();
            ctx.flushRichEditor();
            const curSrc = ctx.getDocumentSource();
            const moved = moveMarkdownHeadingSection(curSrc, h.text, dir);
            if (moved.changed) {
              ctx.changeDocument(minimalChange(curSrc, moved.source), 'command');
              ctx.flushRichEditor();
              ctx.toast(`已${dir === 'up' ? '上移' : '下移'}章节「${moved.movedTitle}」（可按 Ctrl+Z 撤销）`);
              renderRightContextPanel();
            } else {
              ctx.toast('当前章节已处于同级边界，无法继续移动');
            }
          };
          moveWrap.append(mBtn);
        }
        row.append(jumpBtn, moveWrap);
        list.append(row);
      }
    }
  }

  return {
    getContextTab: () => contextTab,
    setContextTab: tab => { contextTab = tab; renderRightContextPanel(); },
    getSmartWikiLinkLlmConfirmed: () => smartWikiLinkLlmConfirmed,
    toggleBacklinksDrawer: () => { backlinksDrawerCollapsed = !backlinksDrawerCollapsed; renderBacklinksDrawer(); },
    setBacklinksDrawerTab: tab => { backlinksDrawerTab = tab; backlinksDrawerCollapsed = false; renderBacklinksDrawer(); },
    renderBacklinksDrawer,
    convertUnlinkedMentionToWikiLink,
    renderRightContextPanel,
  };
}
