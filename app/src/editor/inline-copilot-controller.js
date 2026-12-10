import { Check, Hash } from 'lucide';
import { createLucideElement, escapeHtml } from '../shell/app-template.js';
import { createStreamingAiComplete } from '../shell/ai-host-bridge.js';
import { minimalChange } from '../../../vendor/inklet/core/document.mjs';
import { parseFrontMatter, stripNumericPrefix, completeWikiLink } from '../../../core/vault-graph.mjs';
import { selectNoteContent } from '../../../core/note-embeds.mjs';
import { detectWikiLinkTrigger } from '../wikilink-plugin.js';
import {
  PRIVACY_LEVELS,
  getNotePrivacyState,
  canAiAccessNote,
  encryptNoteSourceAesGcm,
  decryptNoteSourceAesGcm,
} from '../../../core/karpathy-wiki-chronicle.mjs';
import {
  INLINE_AI_ACTIONS,
  transformSelectedTextWithAi,
  buildInlineAiPrompt,
  inferNotePropertiesFromContent,
  computeLiveSmartConnections,
  sortMarkdownTableInSource,
  appendOrUpdateTableSummaryRow,
  alignMarkdownTableColumnInSource,
  extractMarkdownTableColumnFromSource,
  formatPomodoroClock,
} from '../../../core/in-place-copilot.mjs';
import { buildActiveSkillPromptDirective, parseSkillRuntimeProfile } from '../../../core/skill-qa-evolution.mjs';

export function createInlineCopilotController(ctx) {
  const find = selector => document.querySelector(selector);
  let suggestItems = [];
  let suggestIndex = 0;
  let activeTrigger = null;
  let hoverPopoverTimer = null;
  let inlineAiSelectionRange = null;
  let pointerSelectingInEditor = false;
  let pointerDownCoords = null;
  let pointerDraggedInEditor = false;
  let pomodoroTimerId = null;
  let pomodoroRemainingSec = 1500;
  let pomodoroRunning = false;
  let noteMetaMenuOpen = false;
  let noteMetaMenuOwnerId = '';

  function isMarkdownEditorStageActive() {
    const stage = find('#editor-stage');
    const pluginStage = find('#plugin-stage');
    if (!stage || stage.hidden || (pluginStage && !pluginStage.hidden) || ctx.getWorkbench()?.activeTarget || find('dialog[open]')) return false;
    return true;
  }

  function hideInlinePropertyPopover(restoreFocus = false) {
    const pop = find('#inline-property-popover');
    const wasPopOpen = Boolean(pop && !pop.hidden);
    if (pop) pop.hidden = true;
    const privPop = find('#inline-privacy-popover');
    const wasPrivOpen = Boolean(privPop && !privPop.hidden);
    if (privPop) privPop.hidden = true;
    if (restoreFocus && (wasPopOpen || wasPrivOpen)) {
      ctx.restoreFocusAfterOverlayClose?.(wasPopOpen ? pop : privPop);
    }
  }

  function openInlinePrivacyPopover(anchorEl) {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph || !isMarkdownEditorStageActive()) return;
    const activeNoteIdentity = ctx.getActiveNoteId();
    const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
    if (!activeNode?.exists) return;
    const pop = find('#inline-privacy-popover');
    if (!pop) return;
    const propPop = find('#inline-property-popover');
    if (propPop) propPop.hidden = true;
    const metaMenu = find('#note-meta-summary-menu');
    if (metaMenu) {
      metaMenu.open = false;
      noteMetaMenuOpen = false;
    }

    const currentState = getNotePrivacyState(ctx.getDocumentSource());
    const optionsWrap = find('#inline-privacy-options');
    const descEl = find('#inline-privacy-desc');
    const statusMsg = find('#privacy-status-msg');
    const passInput = find('#privacy-passphrase-input');
    const encryptBtn = find('#privacy-encrypt-btn');
    const unlockBtn = find('#privacy-unlock-btn');

    optionsWrap.replaceChildren();
    for (const def of PRIVACY_LEVELS) {
      const isSelected = currentState.level === def.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ux-pill-option';
      btn.dataset.pillTone = def.tone;
      btn.dataset.privacyLevel = def.id;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.append(Object.assign(document.createElement('span'), { textContent: def.label }));
      btn.onclick = async () => {
        try {
          await ctx.updateNoteProperties(activeNoteIdentity, { privacy: def.id });
          if (descEl) descEl.textContent = def.description;
          if (statusMsg) statusMsg.textContent = `✅ 已切换隐私隔离级别为：${def.label}`;
          renderNoteContextBar();
          openInlinePrivacyPopover(find('#inline-privacy-pill') || anchorEl);
        } catch (err) {
          ctx.showError(err);
        }
      };
      optionsWrap.append(btn);
    }

    const activeDef = PRIVACY_LEVELS.find(item => item.id === currentState.level) || PRIVACY_LEVELS[0];
    if (descEl) descEl.textContent = activeDef.description;
    if (statusMsg) {
      statusMsg.textContent = currentState.isEncrypted
        ? '🔒 当前正文已使用 PBKDF2-HMAC-SHA256 + AES-256-GCM 认证加密保护'
        : '🔓 当前正文处于明文可编辑状态（输入口令点击「🔒 加密正文」即可加密落盘）';
    }
    encryptBtn.disabled = currentState.isEncrypted;
    unlockBtn.disabled = !currentState.isEncrypted;

    encryptBtn.onclick = async () => {
      try {
        const pass = String(passInput.value || '').trim();
        if (pass.length < 4) {
          statusMsg.textContent = '⚠️ 请输入至少 4 位自定义加密口令（系统不内置默认口令）';
          passInput.focus();
          return;
        }
        ctx.flushRichEditor();
        const src = ctx.getDocumentSource();
        const res = await encryptNoteSourceAesGcm(src, pass);
        ctx.changeDocument(minimalChange(src, res.encryptedSource), 'command');
        await ctx.save();
        statusMsg.textContent = `✅ 已通过 ${res.algorithm} 加密 ${res.plainCharCount} 字正文并落盘`;
        renderNoteContextBar();
        openInlinePrivacyPopover(find('#inline-privacy-pill') || anchorEl);
      } catch (err) {
        statusMsg.textContent = '⚠️ ' + (err.message || String(err));
      }
    };

    unlockBtn.onclick = async () => {
      try {
        const pass = String(passInput.value || '').trim();
        if (pass.length < 4) {
          statusMsg.textContent = '⚠️ 请输入加密时设置的口令以解锁正文';
          passInput.focus();
          return;
        }
        const src = ctx.getDocumentSource();
        const res = await decryptNoteSourceAesGcm(src, pass);
        ctx.changeDocument(minimalChange(src, res.decryptedSource), 'command');
        await ctx.save();
        statusMsg.textContent = '✅ AES-256-GCM 认证标签校验通过，正文已会话级无损解密';
        renderNoteContextBar();
        openInlinePrivacyPopover(find('#inline-privacy-pill') || anchorEl);
      } catch (err) {
        statusMsg.textContent = '⚠️ ' + (err.message || String(err));
      }
    };

    const rect = (anchorEl || find('#note-properties-pills')).getBoundingClientRect();
    ctx.rememberDialogOpener?.(pop, anchorEl || document.activeElement);
    pop.hidden = false;
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 400, rect.left)) + 'px';
    pop.style.top = Math.max(46, Math.min(window.innerHeight - 260, rect.bottom + 6)) + 'px';
  }

  function openInlinePropertyPopover(anchorEl, focusTagInput = false) {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph || !isMarkdownEditorStageActive()) return;
    const activeNoteIdentity = ctx.getActiveNoteId();
    const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
    if (!activeNode?.exists) return;
    const pop = find('#inline-property-popover');
    if (!pop) return;
    const privPop = find('#inline-privacy-popover');
    if (privPop) privPop.hidden = true;
    const metaMenu = find('#note-meta-summary-menu');
    if (metaMenu) {
      metaMenu.open = false;
      noteMetaMenuOpen = false;
    }

    const statusWrap = find('#inline-status-options');
    statusWrap.replaceChildren();
    const statusDefs = [
      ['草稿', 'slate'],
      ['未开始', 'amber'],
      ['进行中', 'blue'],
      ['已完成', 'emerald'],
      ['归档', 'purple'],
    ];
    for (const [statusVal, tone] of statusDefs) {
      const isSelected = activeNode.status === statusVal;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ux-pill-option';
      btn.dataset.pillTone = tone;
      btn.dataset.inlineStatus = statusVal;
      btn.setAttribute('aria-selected', String(isSelected));
      if (isSelected) btn.append(createLucideElement(Check, { width: 13, height: 13, 'aria-hidden': 'true' }));
      btn.append(Object.assign(document.createElement('span'), { textContent: statusVal }));
      btn.onclick = async () => {
        try {
          await ctx.updateNoteProperties(activeNoteIdentity, { status: statusVal });
          hideInlinePropertyPopover();
        } catch (err) {
          ctx.showError(err);
        }
      };
      statusWrap.append(btn);
    }

    const tagWrap = find('#inline-tag-suggestions');
    tagWrap.replaceChildren();
    const currentTags = new Set(activeNode.tags || []);
    const allCandidateTags = [...new Set([...currentTags, ...(vaultGraph.tagsIndex || []).map(t => t.tag)])].slice(0, 14);
    for (const tag of allCandidateTags) {
      const active = currentTags.has(tag);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ux-pill-option';
      btn.dataset.pillTone = active ? 'teal' : 'slate';
      btn.dataset.toggleInlineTag = tag;
      btn.setAttribute('aria-selected', String(active));
      btn.append(createLucideElement(Hash, { width: 13, height: 13, 'aria-hidden': 'true' }), Object.assign(document.createElement('span'), { textContent: tag }));
      btn.onclick = async () => {
        try {
          const nextTags = active ? [...currentTags].filter(t => t !== tag) : [...currentTags, tag];
          await ctx.updateNoteProperties(activeNoteIdentity, { tags: nextTags });
          openInlinePropertyPopover(anchorEl, false);
        } catch (err) {
          ctx.showError(err);
        }
      };
      tagWrap.append(btn);
    }

    const tagInput = find('#inline-tag-input');
    const tagAddBtn = find('#inline-tag-add-btn');
    const submitNewTag = async () => {
      const val = String(tagInput.value || '').replace(/^#+/, '').trim();
      if (!val) return;
      tagInput.value = '';
      try {
        const nextTags = [...new Set([...(ctx.getVaultGraph()?.nodeMap.get(activeNoteIdentity)?.tags || []), val])];
        await ctx.updateNoteProperties(activeNoteIdentity, { tags: nextTags });
        openInlinePropertyPopover(anchorEl, true);
      } catch (err) {
        ctx.showError(err);
      }
    };
    tagAddBtn.onclick = submitNewTag;
    tagInput.onkeydown = event => {
      if (ctx.shouldSuppressImeKeydown?.(event)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        void submitNewTag();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        hideInlinePropertyPopover(true);
      }
    };

    const rect = (anchorEl || find('#note-properties-pills')).getBoundingClientRect();
    ctx.rememberDialogOpener?.(pop, anchorEl || document.activeElement);
    pop.hidden = false;
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 360, rect.left)) + 'px';
    pop.style.top = Math.max(46, Math.min(window.innerHeight - 240, rect.bottom + 6)) + 'px';
    if (focusTagInput) tagInput.focus();
  }

  function renderNoteContextBar() {
    ctx.getAppearance()?.applyBanner();
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    const activeNoteIdentity = ctx.getActiveNoteId();
    const docSource = ctx.getDocumentSource() || '';
    const docName = ctx.getDocumentInfo().name;
    const activeNode = vaultGraph.nodeMap.get(activeNoteIdentity);
    find('#note-folder-badge').textContent = activeNode?.folder || '本地知识库';
    const fmTitle = parseFrontMatter(docSource).metadata?.title;
    find('#note-title-badge').textContent = activeNode?.title || fmTitle || stripNumericPrefix(docName);

    const pills = find('#note-properties-pills');
    const prevMenu = find('#note-meta-summary-menu');
    if (prevMenu && noteMetaMenuOwnerId === activeNoteIdentity) {
      noteMetaMenuOpen = prevMenu.open;
    } else if (noteMetaMenuOwnerId !== activeNoteIdentity) {
      noteMetaMenuOpen = false;
      noteMetaMenuOwnerId = activeNoteIdentity || '';
    }
    pills.replaceChildren();
    if (activeNode?.exists) {
      const statusPill = document.createElement('button');
      statusPill.type = 'button';
      statusPill.id = 'inline-status-pill';
      statusPill.className = 'property-pill interactive-property-pill';
      statusPill.dataset.pillKind = 'status';
      statusPill.title = '点击原位切换笔记状态';
      statusPill.textContent = activeNode.status || '设状态';
      statusPill.onclick = event => {
        event.stopPropagation();
        const pop = find('#inline-property-popover');
        if (pop && !pop.hidden) hideInlinePropertyPopover();
        else openInlinePropertyPopover(statusPill, false);
      };
      pills.append(statusPill);

      const metaMenu = document.createElement('details');
      metaMenu.className = 'ux-popover-menu note-meta-summary-menu';
      metaMenu.id = 'note-meta-summary-menu';
      metaMenu.open = noteMetaMenuOpen;
      metaMenu.addEventListener('toggle', () => {
        if (metaMenu.isConnected) {
          noteMetaMenuOpen = metaMenu.open;
          if (metaMenu.open) hideInlinePropertyPopover();
        }
      });

      const tagCount = (activeNode.tags || []).length;
      const hasSummary = Boolean(activeNode.metadata?.summary);
      const metaTrigger = document.createElement('summary');
      metaTrigger.className = 'property-pill interactive-property-pill note-meta-summary-trigger';
      metaTrigger.id = 'note-meta-summary-trigger';
      metaTrigger.setAttribute('aria-label', '展开笔记标签、别名与 AI 属性抽屉');
      metaTrigger.textContent = tagCount > 0
        ? `🏷️ ${tagCount} 标签${hasSummary ? ' · 含题要' : ''} ▾`
        : `🏷️ 标签与属性${hasSummary ? ' · 含题要' : ''} ▾`;

      const metaPanel = document.createElement('div');
      metaPanel.className = 'ux-popover-panel note-meta-summary-panel';
      metaPanel.id = 'note-meta-summary-panel';
      metaPanel.setAttribute('role', 'menu');

      const tagsGroup = document.createElement('div');
      tagsGroup.className = 'ux-popover-group note-meta-tags-group';
      for (const tag of activeNode.tags || []) {
        const tagPill = document.createElement('button');
        tagPill.type = 'button';
        tagPill.className = 'property-pill tag-pill';
        tagPill.dataset.pillKind = 'tag';
        tagPill.dataset.tagFilter = tag;
        tagPill.textContent = `#${tag}`;
        tagsGroup.append(tagPill);
      }
      const addTagPill = document.createElement('button');
      addTagPill.type = 'button';
      addTagPill.id = 'inline-add-tag-pill';
      addTagPill.className = 'property-pill interactive-property-pill';
      addTagPill.dataset.pillKind = 'action';
      addTagPill.title = '原位新增或切换 #标签胶囊';
      addTagPill.textContent = '+ 标签';
      addTagPill.onclick = event => {
        event.stopPropagation();
        metaMenu.open = false;
        openInlinePropertyPopover(metaTrigger, true);
      };
      tagsGroup.append(addTagPill);
      metaPanel.append(tagsGroup);

      if (activeNode.aliases?.length || activeNode.metadata?.summary) {
        const infoGroup = document.createElement('div');
        infoGroup.className = 'ux-popover-group note-meta-info-group';
        if (activeNode.aliases?.length) {
          const aliasPill = document.createElement('span');
          aliasPill.className = 'property-pill';
          aliasPill.dataset.pillKind = 'alias';
          aliasPill.textContent = `别名 · ${activeNode.aliases.join(' / ')}`;
          infoGroup.append(aliasPill);
        }
        if (activeNode.metadata?.summary) {
          const summaryPill = document.createElement('span');
          summaryPill.className = 'property-pill';
          summaryPill.id = 'inline-summary-pill';
          summaryPill.dataset.pillKind = 'summary';
          summaryPill.dataset.pillTone = 'emerald';
          summaryPill.title = activeNode.metadata.summary;
          summaryPill.textContent = `题要 · ${activeNode.metadata.summary.slice(0, 32)}${activeNode.metadata.summary.length > 32 ? '…' : ''}`;
          infoGroup.append(summaryPill);
        }
        metaPanel.append(infoGroup);
      }

      const aiGroup = document.createElement('div');
      aiGroup.className = 'ux-popover-group';
      const aiAutofillPill = document.createElement('button');
      aiAutofillPill.type = 'button';
      aiAutofillPill.id = 'inline-ai-autofill-pill';
      aiAutofillPill.className = 'ux-popover-item';
      aiAutofillPill.dataset.pillKind = 'ai-autofill';
      aiAutofillPill.title = '基于正文自动推断并回写 YAML 状态、#标签、别名与百字题要';
      aiAutofillPill.textContent = '✨ AI 智能填充标签与百字题要';
      aiAutofillPill.onclick = async event => {
        event.stopPropagation();
        noteMetaMenuOpen = true;
        try {
          ctx.flushRichEditor();
          const inferred = inferNotePropertiesFromContent({
            title: ctx.getDocumentInfo().name,
            source: ctx.getDocumentSource(),
            folder: activeNode.folder,
            existingMetadata: activeNode.metadata,
            vaultTags: vaultGraph.tagsIndex || [],
            vaultNotes: vaultGraph.notes || [],
          });
          await ctx.updateNoteProperties(activeNoteIdentity, inferred.patch);
          ctx.toast(`✨ AI 已智能填充属性：状态「${inferred.status}」· ${inferred.tags.length} 枚标签 · 题要已写回 YAML`);
        } catch (err) {
          ctx.showError(err);
        }
      };
      aiGroup.append(aiAutofillPill);
      metaPanel.append(aiGroup);

      metaMenu.append(metaTrigger, metaPanel);
      pills.append(metaMenu);

      const sourceFileAttr = activeNode.metadata?.source_file || parseFrontMatter(docSource).metadata?.source_file;
      if (sourceFileAttr) {
        const rawSourcePill = document.createElement('button');
        rawSourcePill.type = 'button';
        rawSourcePill.id = 'inline-raw-source-pill';
        rawSourcePill.className = 'property-pill interactive-property-pill';
        rawSourcePill.dataset.pillKind = 'raw-source';
        rawSourcePill.dataset.pillTone = 'amber';
        rawSourcePill.dataset.rawSourcePath = String(sourceFileAttr);
        const shortRawName = String(sourceFileAttr).split('/').pop();
        rawSourcePill.title = `在分屏对照栏打开原始资料：${sourceFileAttr}`;
        rawSourcePill.textContent = `📄 ${shortRawName}`;
        rawSourcePill.onclick = event => {
          event.stopPropagation();
          void ctx.openRawDocumentInReferencePane(String(sourceFileAttr));
        };
        pills.append(rawSourcePill);
      }

      const privState = getNotePrivacyState(docSource || activeNode);
      const privacyPill = document.createElement('button');
      privacyPill.type = 'button';
      privacyPill.id = 'inline-privacy-pill';
      privacyPill.className = 'property-pill interactive-property-pill';
      privacyPill.dataset.pillKind = 'privacy';
      privacyPill.dataset.pillTone = privState.tone;
      privacyPill.dataset.privacyState = privState.level;
      privacyPill.dataset.encrypted = String(privState.isEncrypted);
      privacyPill.title = privState.badge;
      privacyPill.textContent = privState.shortLabel;
      privacyPill.onclick = event => {
        event.stopPropagation();
        const privPop = find('#inline-privacy-popover');
        if (privPop && !privPop.hidden) hideInlinePropertyPopover();
        else openInlinePrivacyPopover(privacyPill);
      };
      pills.append(privacyPill);
    }

    const starBtn = find('#star-note-button');
    const isStarred = Boolean(activeNode?.starred);
    starBtn.classList.toggle('active', isStarred);
    starBtn.setAttribute('aria-pressed', String(isStarred));
    starBtn.title = isStarred ? '取消星标' : '星标笔记';
    starBtn.setAttribute('aria-label', starBtn.title);

    const backlinks = vaultGraph.backlinksByNote.get(activeNoteIdentity) || [];
    const mentions = vaultGraph.unlinkedMentionsByNote.get(activeNoteIdentity) || [];
    find('#backlinks-count').textContent = `${backlinks.length}`;
    find('#mentions-count').textContent = `${mentions.length}`;
  }

  let inlineAiReqSeq = 0;
  let inlineAiAbortController = null;

  function resolveActiveAiEndpointConfig() {
    const settings = ctx.getSettings?.() || {};
    const aiCfg = settings.pluginSettings?.['ai-assistant']?.['provider-config'] || {};
    if (aiCfg.provider && aiCfg.provider !== 'local-grounded') {
      const endpoint = aiCfg.endpoint || (
        aiCfg.provider === 'local-gguf'
          ? 'http://127.0.0.1:11435/v1/chat/completions'
          : aiCfg.provider === 'ollama'
            ? 'http://127.0.0.1:11434/api/chat'
            : ''
      );
      if (!endpoint) return null;
      const isLocal = aiCfg.provider === 'local-gguf'
        || aiCfg.provider === 'ollama'
        || /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(String(endpoint));
      return {
        provider: aiCfg.provider,
        endpoint,
        model: aiCfg.model || 'smollm2:135m-instruct-q4_0',
        apiKey: aiCfg.apiKey || '',
        isLocal,
      };
    }
    if (settings.smartWikiLinkEngine === 'local-llm') {
      return {
        provider: 'local-gguf',
        endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
        model: 'smollm2:135m-instruct-q4_0',
        apiKey: '',
        isLocal: true,
      };
    }
    return null;
  }

  function hideInlineAiPopover(restoreFocus = false) {
    inlineAiReqSeq++;
    if (inlineAiAbortController) {
      inlineAiAbortController.abort();
      inlineAiAbortController = null;
    }
    const pop = find('#inline-ai-popover');
    const wasOpen = Boolean(pop && !pop.hidden);
    if (pop) pop.hidden = true;
    inlineAiSelectionRange = null;
    if (restoreFocus && wasOpen) {
      ctx.restoreFocusAfterOverlayClose?.(pop);
    }
  }

  async function openInlineAiPopover(actionId, anchorEl) {
    const selection = ctx.getSelection();
    const docSource = ctx.getDocumentSource();
    const selectedText = docSource.slice(selection.from, selection.to);
    if (selection.from >= selection.to || !selectedText.trim()) return;
    inlineAiSelectionRange = { from: selection.from, to: selection.to };
    const pop = find('#inline-ai-popover');
    if (!pop) return;
    const reqSeq = ++inlineAiReqSeq;
    const actionMeta = INLINE_AI_ACTIONS.find(a => a.id === actionId) || INLINE_AI_ACTIONS[0];
    const docName = ctx.getDocumentInfo().name;
    const related = computeLiveSmartConnections({
      activeNoteId: ctx.getActiveNoteId(),
      activeTitle: docName,
      source: docSource,
      cursorOffset: selection.from,
      notes: ctx.getVaultGraph()?.notes || [],
      limit: 1,
    });
    const localResult = transformSelectedTextWithAi(actionId, selectedText, {
      noteTitle: docName,
      relatedCitation: related[0]?.citation || '',
    });

    find('#inline-ai-title').textContent = `✨ ${actionMeta.label} · 原位预览`;
    const summaryBadge = find('#inline-ai-summary');
    summaryBadge.dataset.pillTone = actionMeta.tone;
    const previewInput = find('#inline-ai-preview-text');
    previewInput.value = localResult.output;
    let userEditedPreview = false;
    previewInput.oninput = () => { userEditedPreview = true; };

    const activeProviderCfg = resolveActiveAiEndpointConfig();
    const notePrivacyAllowed = activeProviderCfg
      ? canAiAccessNote({ source: docSource }, activeProviderCfg)
      : true;

    if (!activeProviderCfg) {
      summaryBadge.textContent = `本地规则整理（未配置模型） · ${localResult.summary}`;
    } else if (!notePrivacyAllowed) {
      summaryBadge.textContent = `🔒 隐私策略保护（仅运行本地规则） · ${localResult.summary}`;
    } else {
      summaryBadge.textContent = `⏳ 正在请求模型生成…（当前为本地规则草稿）`;
    }

    const rect = (anchorEl || find('#selection-tools')).getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 400, rect.left)) + 'px';
    pop.style.top = Math.max(54, Math.min(window.innerHeight - 260, rect.bottom + 8)) + 'px';

    find('#inline-ai-replace-btn').onclick = () => {
      if (!inlineAiSelectionRange) return;
      const beforeSource = ctx.getDocumentSource();
      const replacement = previewInput.value;
      const { from, to } = inlineAiSelectionRange;
      hideInlineAiPopover();
      hideSelectionTools();
      ctx.changeDocument({ from, to, insert: replacement }, 'command');
      ctx.setSelectionRange(from + replacement.length, from + replacement.length);
      ctx.flushRichEditor();
      const afterSource = ctx.getDocumentSource();
      window.dispatchEvent(new CustomEvent('inkloom:revision-applied', {
        detail: {
          noteId: ctx.getActiveNoteId(),
          noteTitle: docName,
          beforeSource,
          afterSource,
          mode: `inline-${actionId}`,
        },
      }));
      ctx.toast(`已应用「${actionMeta.label}」替换选区（可按 Ctrl+Z 撤销）`);
    };
    find('#inline-ai-insert-below-btn').onclick = () => {
      if (!inlineAiSelectionRange) return;
      const addition = '\n\n' + previewInput.value;
      const { to } = inlineAiSelectionRange;
      hideInlineAiPopover();
      hideSelectionTools();
      ctx.changeDocument({ from: to, to, insert: addition }, 'command');
      ctx.setSelectionRange(to + addition.length, to + addition.length);
      ctx.flushRichEditor();
      ctx.toast(`已将「${actionMeta.label}」结果插入到选区下方`);
    };
    find('#inline-ai-cancel-btn').onclick = () => {
      hideInlineAiPopover(true);
    };

    if (activeProviderCfg && notePrivacyAllowed && typeof ctx.call === 'function') {
      if (inlineAiAbortController) inlineAiAbortController.abort();
      const abortCtrl = new AbortController();
      inlineAiAbortController = abortCtrl;
      const streamComplete = createStreamingAiComplete(ctx.call);
      const vaultNotes = ctx.getVaultGraph()?.notes || [];
      const activeSkills = vaultNotes
        .filter(n => n?.metadata?.category === 'skill' || String(n?.relativePath || '').replaceAll('\\', '/').toLowerCase().startsWith('skills/'))
        .map(n => parseSkillRuntimeProfile(n));
      const skillDirectiveObj = buildActiveSkillPromptDirective(activeSkills);
      const prompt = buildInlineAiPrompt(actionId, selectedText, {
        noteTitle: docName,
        skillDirective: skillDirectiveObj.directiveBlock,
      });
      try {
        const resp = await streamComplete({
          provider: activeProviderCfg.provider,
          endpoint: activeProviderCfg.endpoint,
          model: activeProviderCfg.model,
          apiKey: activeProviderCfg.apiKey,
          maxTokens: 320,
          stream: true,
          ...prompt,
        }, {
          signal: abortCtrl.signal,
          onToken: chunk => {
            if (reqSeq !== inlineAiReqSeq || pop.hidden || userEditedPreview) return;
            const liveText = String(chunk?.text || '').trim();
            if (liveText) {
              previewInput.value = liveText;
              summaryBadge.textContent = `⚡ 流式生成中（首字 ${chunk.ttftMs ?? 0} ms · ${chunk.chunkCount ?? 1} 帧 · ${activeProviderCfg.model}）`;
            }
          },
        });
        const answer = String(resp?.answer || '').trim();
        if (reqSeq === inlineAiReqSeq && !pop.hidden && answer && !userEditedPreview) {
          previewInput.value = answer;
          const telemetry = resp?.streamed ? ` · 首字 ${resp.ttftMs ?? 0} ms / ${resp.chunkCount ?? 1} 帧` : '';
          summaryBadge.textContent = `${activeProviderCfg.isLocal ? '本地小模型生成' : '在线模型生成'}（${activeProviderCfg.model}${telemetry}）`;
        } else if (reqSeq === inlineAiReqSeq && !pop.hidden && !answer) {
          summaryBadge.textContent = `模型返回为空，保留本地规则整理 · ${localResult.summary}`;
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && reqSeq === inlineAiReqSeq && !pop.hidden) {
          summaryBadge.textContent = `模型未连接，保留本地规则整理 · ${localResult.summary}`;
        }
      } finally {
        if (inlineAiAbortController === abortCtrl) inlineAiAbortController = null;
      }
    }
  }

  function hideSelectionTools() {
    clearTimeout(window.selectionTimer);
    const toolbar = find('#selection-tools');
    if (toolbar) toolbar.hidden = true;
  }

  function showSelectionToolsFromMouse() {
    clearTimeout(window.selectionTimer);
    window.selectionTimer = setTimeout(() => {
      const toolbar = find('#selection-tools');
      if (!toolbar) return;
      if (!isMarkdownEditorStageActive() || document.activeElement?.closest('.search-panel')) {
        toolbar.hidden = true;
        return;
      }
      const selection = ctx.getSelection();
      const selectedText = ctx.getDocumentSource().slice(selection.from, selection.to);
      if (selection.from >= selection.to || !selectedText.trim()) {
        toolbar.hidden = true;
        return;
      }
      if (!ctx.hasEditorFocus()) {
        toolbar.hidden = true;
        return;
      }
      try {
        const anchor = ctx.getActiveEditorAnchor();
        if (!anchor || (anchor.top === 0 && anchor.left === 0)) {
          toolbar.hidden = true;
          return;
        }
        toolbar.hidden = false;
        const width = toolbar.offsetWidth || 220;
        toolbar.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left - 30)) + 'px';
        toolbar.style.top = Math.max(72, anchor.top - 52) + 'px';
      } catch {
        toolbar.hidden = true;
      }
    }, 60);
  }

  function scheduleWikiPopover(info) {
    clearTimeout(hoverPopoverTimer);
    hoverPopoverTimer = setTimeout(() => showWikiPopover(info), 220);
  }

  function hideWikiPopoverDelayed() {
    clearTimeout(hoverPopoverTimer);
    hoverPopoverTimer = setTimeout(() => {
      if (!find('#wikilink-popover:hover')) hideWikiPopover();
    }, 220);
  }

  function hideWikiPopover() {
    clearTimeout(hoverPopoverTimer);
    const pop = find('#wikilink-popover');
    if (pop) pop.hidden = true;
  }

  function showWikiPopover({ target, heading, display, rect, extraBadge = '' }) {
    const vaultGraph = ctx.getVaultGraph();
    if (!vaultGraph) return;
    const activeNoteIdentity = ctx.getActiveNoteId();
    const targetId = target ? vaultGraph.resolveTargetId(target, activeNoteIdentity) : activeNoteIdentity;
    const node = targetId ? vaultGraph.nodeMap.get(targetId) : null;
    const popover = find('#wikilink-popover');
    find('#popover-title').textContent = node ? node.title : stripNumericPrefix(target || display);
    find('#popover-badge').textContent = node?.exists
      ? `${node.folder} · ${node.inDegree} 入链 / ${node.outDegree || 0} 出链${extraBadge ? ' · ' + extraBadge : ''}`
      : '待建主题';
    const tagsWrap = find('#popover-tags');
    tagsWrap.replaceChildren();
    for (const tag of node?.tags || []) {
      const pill = document.createElement('span');
      pill.className = 'property-pill';
      pill.textContent = '#' + tag;
      tagsWrap.append(pill);
    }
    let previewText = node?.excerpt || '';
    if (node?.exists && heading) {
      const sec = selectNoteContent(node, heading);
      if (sec.status === 'ready' && sec.markdown) {
        previewText = `定位 #${heading}：${sec.markdown.replace(/\s+/g, ' ').slice(0, 180)}`;
      } else {
        previewText = `定位章节：#${heading} — ${node.excerpt}`;
      }
    }
    find('#popover-excerpt').textContent = node?.exists
      ? previewText
      : '该双链指向的笔记尚未创建，点击下方按钮可立即新建并自动织入知识图谱。';
    const pinBtn = find('#popover-pin-btn');
    if (pinBtn) {
      pinBtn.hidden = !node?.exists;
      pinBtn.onclick = () => {
        hideWikiPopover();
        if (node?.id) ctx.toggleReferencePane(node.id);
      };
    }
    const btn = find('#popover-open-btn');
    btn.textContent = node?.exists ? (heading ? `跳转到 #${heading}` : '打开此笔记') : '立即创建此笔记';
    btn.onclick = () => {
      hideWikiPopover();
      ctx.followWikiLink({ target, heading, ghost: !node?.exists }).catch(ctx.showError);
    };
    popover.hidden = false;
    const left = Math.max(12, Math.min(window.innerWidth - 336, rect.left));
    const top = rect.bottom + 180 < window.innerHeight ? rect.bottom + 8 : Math.max(12, rect.top - 165);
    popover.style.left = left + 'px';
    popover.style.top = top + 'px';
  }

  function syncWikiEditorAria(expanded, activeIdx = -1) {
    const dom = ctx.getActiveEditorContentDom?.();
    if (!dom) return;
    if (!expanded || activeIdx < 0) {
      if (dom.getAttribute('aria-controls') === 'wikilink-suggest') {
        dom.removeAttribute('aria-controls');
        dom.removeAttribute('aria-activedescendant');
      }
      return;
    }
    dom.setAttribute('aria-controls', 'wikilink-suggest');
    dom.setAttribute('aria-activedescendant', `wikilink-opt-${activeIdx}`);
  }

  function updateWikiAutocomplete() {
    const menu = find('#wikilink-suggest');
    if (!menu) return;
    if (ctx.isComposing?.()) {
      menu.hidden = true;
      activeTrigger = null;
      syncWikiEditorAria(false);
      return;
    }
    const docSource = ctx.getDocumentSource();
    const selection = ctx.getSelection();
    const vaultGraph = ctx.getVaultGraph();
    const trigger = detectWikiLinkTrigger(docSource, selection.from);
    if (!trigger || !vaultGraph || ctx.getWorkbench()?.activeTarget || find('dialog[open]')) {
      menu.hidden = true;
      activeTrigger = null;
      syncWikiEditorAria(false);
      return;
    }
    activeTrigger = trigger;
    suggestItems = completeWikiLink(vaultGraph, trigger.query, ctx.getActiveNoteId());
    if (!suggestItems.length) {
      menu.hidden = true;
      syncWikiEditorAria(false);
      return;
    }
    suggestIndex = Math.min(suggestIndex, suggestItems.length - 1);
    menu.replaceChildren();
    for (const [idx, item] of suggestItems.entries()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.id = `wikilink-opt-${idx}`;
      row.className = 'wikilink-suggest-item' + (idx === suggestIndex ? ' active' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(idx === suggestIndex));
      row.innerHTML = `<strong>[[${escapeHtml(item.label)}]]</strong><small>${escapeHtml(item.subtitle)}</small>`;
      row.addEventListener('pointerdown', event => {
        event.preventDefault();
        applyWikiSuggestion(item);
      });
      menu.append(row);
    }
    syncWikiEditorAria(true, suggestIndex);
    try {
      const coords = ctx.getActiveEditorAnchor();
      menu.hidden = false;
      menu.style.left = Math.max(12, Math.min(window.innerWidth - 324, (coords?.left || 240))) + 'px';
      menu.style.top = Math.max(68, Math.min(window.innerHeight - 270, (coords?.bottom || coords?.top || 160) + 8)) + 'px';
    } catch {
      menu.hidden = false;
      menu.style.left = '280px';
      menu.style.top = '160px';
    }
  }

  function applyWikiSuggestion(item) {
    if (!activeTrigger || !item) return;
    const { from, to } = activeTrigger;
    const insertText = item.insertText;
    find('#wikilink-suggest').hidden = true;
    syncWikiEditorAria(false);
    activeTrigger = null;
    ctx.changeDocument({ from, to, insert: insertText }, 'command');
    const cursor = from + insertText.length;
    ctx.setSelectionRange(cursor, cursor);
    ctx.flushRichEditor();
    ctx.focusAndRevealActivePane(cursor);
  }

  function handleAutocompleteKeydown(event) {
    if (ctx.isComposing?.() || ctx.shouldSuppressImeKeydown?.(event)) return false;
    if (event.key === 'Escape') {
      const propPop = find('#inline-property-popover');
      const privPop = find('#inline-privacy-popover');
      if ((propPop && !propPop.hidden) || (privPop && !privPop.hidden)) {
        event.preventDefault();
        hideInlinePropertyPopover(true);
        return true;
      }
      const aiPop = find('#inline-ai-popover');
      if (aiPop && !aiPop.hidden) {
        event.preventDefault();
        hideInlineAiPopover(true);
        return true;
      }
    }
    const suggestMenu = find('#wikilink-suggest');
    if (!suggestMenu || suggestMenu.hidden || !suggestItems.length) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      suggestIndex = (suggestIndex + 1) % suggestItems.length;
      updateWikiAutocomplete();
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length;
      updateWikiAutocomplete();
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      applyWikiSuggestion(suggestItems[suggestIndex]);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      suggestMenu.hidden = true;
      syncWikiEditorAria(false);
      activeTrigger = null;
      return true;
    }
    return false;
  }

  function togglePomodoroTimer() {
    const pill = find('#pomodoro-pill');
    const clock = find('#pomodoro-clock');
    if (!pill || !clock) return;
    if (pomodoroRunning) {
      clearInterval(pomodoroTimerId);
      pomodoroTimerId = null;
      pomodoroRunning = false;
      pill.setAttribute('aria-pressed', 'false');
      ctx.toast('心流番茄钟已暂停');
      return;
    }
    if (pomodoroRemainingSec <= 0) pomodoroRemainingSec = 1500;
    pomodoroRunning = true;
    pill.setAttribute('aria-pressed', 'true');
    clock.textContent = formatPomodoroClock(pomodoroRemainingSec);
    clearInterval(pomodoroTimerId);
    pomodoroTimerId = setInterval(() => {
      pomodoroRemainingSec = Math.max(0, pomodoroRemainingSec - 1);
      clock.textContent = formatPomodoroClock(pomodoroRemainingSec);
      if (pomodoroRemainingSec <= 0) {
        clearInterval(pomodoroTimerId);
        pomodoroTimerId = null;
        pomodoroRunning = false;
        pill.setAttribute('aria-pressed', 'false');
        pomodoroRemainingSec = 1500;
        clock.textContent = formatPomodoroClock(pomodoroRemainingSec);
        ctx.toast('🍅 25 分钟心流番茄钟已完成！');
      }
    }, 1000);
    ctx.toast('🍅 已启动 25 分钟心流番茄钟');
  }

  async function handleTableOrCodeAction(name) {
    const selection = ctx.getSelection();
    if (name === 'table-summary') {
      ctx.flushRichEditor();
      const src = ctx.getDocumentSource();
      const res = appendOrUpdateTableSummaryRow(src, selection.from);
      if (!res.rowCount) {
        ctx.toast('当前笔记未检测到可汇总的 Markdown 表格', true);
        return true;
      }
      if (res.changed) {
        ctx.changeDocument(minimalChange(src, res.source), 'command');
        ctx.flushRichEditor();
      }
      ctx.toast(`已为 ${res.rowCount} 行表格自动生成 Σ 合计/均值汇总行（识别 ${res.numericColumns} 个数值列）`);
      return true;
    }
    if (name === 'table-sort-asc' || name === 'table-sort-desc') {
      ctx.flushRichEditor();
      const src = ctx.getDocumentSource();
      const dir = name === 'table-sort-desc' ? 'desc' : 'asc';
      const sorted = sortMarkdownTableInSource(src, selection.from, dir);
      if (!sorted.sortedRows) {
        ctx.toast('当前笔记未检测到可排序的 Markdown 表格', true);
        return true;
      }
      if (sorted.changed) {
        ctx.changeDocument(minimalChange(src, sorted.source), 'command');
        ctx.flushRichEditor();
      }
      ctx.toast(`已按「${sorted.columnHeader}」${dir === 'desc' ? '降序' : '升序'}排列 ${sorted.sortedRows} 行数据`);
      return true;
    }
    if (name === 'table-align-left' || name === 'table-align-center' || name === 'table-align-right') {
      ctx.flushRichEditor();
      const src = ctx.getDocumentSource();
      const align = name === 'table-align-center' ? 'center' : name === 'table-align-right' ? 'right' : 'left';
      const aligned = alignMarkdownTableColumnInSource(src, selection.from, align);
      if (!aligned.columnHeader) {
        ctx.toast('当前笔记未检测到可对齐的 Markdown 表格', true);
        return true;
      }
      if (aligned.changed) {
        ctx.changeDocument(minimalChange(src, aligned.source), 'command');
        ctx.flushRichEditor();
      }
      const alignLabel = align === 'center' ? '居中对齐' : align === 'right' ? '右对齐' : '左对齐';
      ctx.toast(`已将「${aligned.columnHeader}」列设为${alignLabel}`);
      return true;
    }
    if (name === 'table-copy-column') {
      ctx.flushRichEditor();
      const extracted = extractMarkdownTableColumnFromSource(ctx.getDocumentSource(), selection.from);
      if (!extracted.found) {
        ctx.toast('当前笔记未检测到可复制列的 Markdown 表格', true);
        return true;
      }
      window.__inkloomLastCopiedText = extracted.text;
      await navigator.clipboard?.writeText(extracted.text).catch(() => {});
      ctx.toast(`已复制「${extracted.columnHeader}」列（共 ${extracted.values.length} 行数据）`);
      return true;
    }
    if (name === 'copy-code-block') {
      ctx.flushRichEditor();
      const fences = [...ctx.getDocumentSource().matchAll(/```[^\r\n]*\r?\n([\s\S]*?)```/g)];
      if (!fences.length) {
        ctx.toast('当前笔记未检测到可复制的代码块', true);
        return true;
      }
      const targetFence = fences.find(m => selection.from >= m.index && selection.from <= m.index + m[0].length) || fences.at(-1);
      const codeBody = (targetFence[1] || '').replace(/\r?\n$/, '');
      window.__inkloomLastCopiedText = codeBody;
      await navigator.clipboard?.writeText(codeBody).catch(() => {});
      ctx.toast('已复制代码块源码到剪贴板');
      return true;
    }
    return false;
  }

  function bindPointerSelectionEvents() {
    document.addEventListener('pointerdown', event => {
      if (!event.target.closest('#inline-property-popover, #inline-privacy-popover, #inline-status-pill, #inline-add-tag-pill, #inline-privacy-pill')) {
        hideInlinePropertyPopover();
      }
      if (event.target.closest('#inline-ai-popover')) {
        return;
      }
      if (!event.target.closest('#selection-tools')) {
        hideInlineAiPopover();
      }
      if (event.target.closest('#selection-tools')) {
        event.preventDefault();
        return;
      }
      hideSelectionTools();
      if (event.button === 0 && event.target.closest('#source-editor, #rich-editor') && isMarkdownEditorStageActive()) {
        pointerSelectingInEditor = true;
        pointerDraggedInEditor = false;
        pointerDownCoords = { x: event.clientX, y: event.clientY };
      } else {
        pointerSelectingInEditor = false;
        pointerDraggedInEditor = false;
        pointerDownCoords = null;
      }
    });
    document.addEventListener('pointermove', event => {
      if (!pointerSelectingInEditor || !pointerDownCoords) return;
      if (Math.hypot(event.clientX - pointerDownCoords.x, event.clientY - pointerDownCoords.y) >= 4) {
        pointerDraggedInEditor = true;
      }
    });
    document.addEventListener('pointerup', () => {
      if (!pointerSelectingInEditor) return;
      const dragged = pointerDraggedInEditor;
      pointerSelectingInEditor = false;
      pointerDraggedInEditor = false;
      pointerDownCoords = null;
      if (dragged) showSelectionToolsFromMouse();
    });
    document.addEventListener('dblclick', event => {
      if (event.target.closest('#source-editor, #rich-editor') && isMarkdownEditorStageActive()) {
        showSelectionToolsFromMouse();
      }
    });
    document.addEventListener('wheel', () => {
      hideSelectionTools();
      hideInlinePropertyPopover();
    }, { passive: true });
  }

  return {
    isMarkdownEditorStageActive,
    hideInlinePropertyPopover,
    openInlinePrivacyPopover,
    openInlinePropertyPopover,
    renderNoteContextBar,
    hideInlineAiPopover,
    openInlineAiPopover,
    hideSelectionTools,
    showSelectionToolsFromMouse,
    scheduleWikiPopover,
    hideWikiPopoverDelayed,
    hideWikiPopover,
    showWikiPopover,
    updateWikiAutocomplete,
    applyWikiSuggestion,
    handleAutocompleteKeydown,
    togglePomodoroTimer,
    handleTableOrCodeAction,
    bindPointerSelectionEvents,
  };
}
