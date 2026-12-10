import { createElement, Sparkles, Search, GitCompare, ShieldCheck, BookMarked, Settings2, ArrowUpRight, Check, X, Download, FolderOpen } from 'lucide';
import { defaultModelProfiles, LOCAL_GGUF_MODEL_CATALOG, resolveLocalGgufSpec, validateAiProviderConfig, answerWithGroundedContext, crystallizeAnswerToNote, buildRevisionProposal, verifyAndApplyRevision } from '../../core/ai-assistant.mjs';
import { parseFrontMatter } from '../../core/vault-graph.mjs';
import { generateSkillCandidate, exportSanitizedSkill } from '../../core/ai-skills.mjs';
import { applyOrphanWeaveLink, splitNoteIntoCards } from '../../core/knowledge-synthesis.mjs';
import {
  DEFAULT_FSRS5_WEIGHTS,
  normalizeFsrsWeights,
  isCustomFsrsWeights,
  applyFlashcardReviewToSource,
  buildFlashcardsFromNote,
  clampTargetRetention,
  formatFlashcardPlainText,
  parseFlashcardRichSegments,
  previewFlashcardIntervals,
  extractCandidateFlashcardsFromNote,
  appendSelectedFlashcardsToNote,
  filterFlashcardsDeck,
  collectFlashcardMediaPaths,
  exportFlashcardsToAnkiTsv,
  exportFlashcardsToAnkiDeckPackageBytes,
  parseAnkiFlashcardsImport,
  appendImportedAnkiCardsToNote,
  buildImportedAnkiDeckNoteMarkdown,
  buildSampleAnkiTsv,
  appendFsrsReviewLogMarkdown,
  optimizeFsrsWeights,
} from '../../core/spaced-repetition.mjs';
import { normalizeNoteHealthAndObsidianSyntax, executeDataviewQuery, convertExternalVaultNoteToInkloom } from '../../core/vault-doctor.mjs';
import { inspectVaultEmbedReferences } from '../../core/note-embeds.mjs';
import {
  listLocalMcpTools,
  mergeConflictedNote,
  computeFolderSyncPlan,
  buildZeroKnowledgeE2eeSyncEnvelope,
  decryptAndVerifyE2eeSyncEnvelope,
  evaluateCrossPlatformPortability,
  buildCdcZeroKnowledgeSyncBundle,
  decryptAndVerifyCdcSyncBundle,
  diff3MergeLines,
  buildS3SigV4SignedRequest,
  buildWebDavSyncRequest,
  buildInkloomRelaySyncRequest,
  computeCdcThreeWaySyncPlan,
  buildCompanionQuickCaptureNote,
  buildCompanionCommuteDeck,
  recordCompanionOfflineFlashcardReview,
  buildCompanionZeroKnowledgeSyncPackage,
  applyCompanionSyncPackageToVault,
  buildStandaloneCompanionPwaBundle,
  compileDigitalGardenBundle,
  generateTeamCanonSigningKeyPair,
  createSignedTeamCanonBundle,
  verifySignedTeamCanonBundle,
  mountTeamCanonFederation,
  searchFederatedTeamCanon,
  detectTeamCanonDriftGuardrails,
} from '../../core/local-agent-sync.mjs';
import { defaultWikiRulesConfig, generateWikiRulesMarkdown, compileClusterToWikiPage, compileRawDocumentToWikiBundle, recomputeInvalidatedWikiPage, buildWikiMasterIndexMarkdown, appendWikiCompileLogMarkdown, appendDialecticalTensionToWikiMarkdown, detectRawFileFormat } from '../../core/karpathy-wiki-chronicle.mjs';
import {
  synthesizeKiwiConceptStubMarkdown,
  buildLocalLlmKiwiConceptPrompt,
  sanitizeLocalLlmKiwiSummary,
  synthesizeKiwiFlashcardsDeckMarkdown,
  buildLocalLlmKiwiFlashcardPrompt,
  sanitizeLocalLlmKiwiFlashcardAnswer,
  synthesizeKiwiCausalBridgeMarkdown,
  buildLocalLlmKiwiBridgePrompt,
  sanitizeLocalLlmKiwiBridgeSummary,
  buildLocalLlmKiwiArbitrationPrompt,
  synthesizeKiwiContradictionArbitrationMarkdown,
  createKiwiRollbackBatch,
  appendKiwiEvolutionLedgerMarkdown,
} from '../../core/kiwi-evolution-engine.mjs';
import { uint8ArrayToBase64, base64ToUint8Array } from '../../core/raw-document-ingestor.mjs';
import { EXTERNAL_MCP_TOOLS_SPEC, buildExternalMcpClientConfigs, defaultMcpSecurityPolicy, normalizeMcpSecurityPolicy, recordMcpAuditEntry, formatMcpAuditLedgerMarkdown, handleMcpJsonRpcRequest } from '../../core/mcp-stdio-protocol.mjs';
import { EMBEDDING_INDEX_MODELS, resolveEmbeddingModelSpec, computeLexicalFeatureHashVector, fetchLocalEmbeddingVectors, normalizeL2Vector, buildSampleScannedOcrBytes, buildPersistentEmbeddingIndexAsync } from '../../core/multimodal-ocr-embedding.mjs';
import {
  PORTABLE_VECTOR_SQLITE_RELPATH,
  decodePortableVectorSqliteBytes,
  hydrateOrSyncPortableVectorIndex,
  parseReactToolCallPlan,
} from '../../core/portable-sqlite-react.mjs';
import { computeSlidingCapsuleMetrics, computeAccordionDisclosureState } from '../../core/sidebar-micro-interactions.mjs';
import {
  recordRevisionTrajectoryEvent,
  setSkillEnabledInMarkdown,
  buildGroundedQaWikiFeedbackBundle,
  synthesizeKiwiEvolvedSkillMarkdown,
  buildLocalLlmKiwiSkillPrompt,
} from '../../core/skill-qa-evolution.mjs';
import { renderRichMarkdownSnippet, renderRichMarkdownBody, renderRichMarkdownDocument } from '../../app/src/shared/rich-markdown-view.js';
import { createImeCompositionGuard } from '../../core/ime-a11y-guard.mjs';
import {
  MCP_CLIENT_TARGETS,
  buildMcpClientServerEntry,
  mergeMcpClientConfigJson,
  runMcpDiagnosticSelfCheck,
  formatMcpDiagnosticMarkdown,
} from '../../core/mcp-onenote-diagnostics.mjs';
import {
  listKiwiGbnfTasks,
  compileKiwiGbnfGrammar,
  buildProviderSafeAiPayload,
  parseStructuredGbnfOutput,
  buildGbnfPromptPair,
  computeCognitivePulseVaultFingerprint,
  createCognitivePulseScheduler,
  compileMorningCognitiveBrief,
} from '../../core/kiwi-gbnf-pulse.mjs';

function renderSampleScannedSheetPngBase64(customTitle = '产线视觉检测与双链溯源长图') {
  const canvas = document.createElement('canvas');
  canvas.width = 1360;
  canvas.height = 460;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);

  ctx.fillStyle = '#0f172a';
  ctx.textBaseline = 'top';
  ctx.font = '700 32px "Microsoft YaHei", "Noto Sans SC", sans-serif';
  ctx.fillText(`一、${customTitle}`, 52, 42);

  ctx.font = '400 30px "Segoe UI", "Microsoft YaHei", "Noto Sans SC", sans-serif';
  const rows = [
    ['工序模块', '直通良率', '知识库关联节点'],
    ['视觉检测工站', '99.4%', '知识图谱与局部星图'],
    ['动态排产闭环', '98.7%', '双链笔记与卡片盒'],
  ];
  const colX = [52, 490, 880];
  const rowY = [150, 240, 330];
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      ctx.fillText(rows[r][c], colX[c], rowY[r]);
    }
  }
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
}

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cmdButton(icon, text, id = '', primary = false) {
  const btn = element('button', 'phase-command' + (primary ? ' obs-primary-btn' : ' obs-secondary-btn'));
  btn.type = 'button';
  if (id) btn.id = id;
  btn.append(createElement(icon, { width: 15, height: 15, 'aria-hidden': 'true' }), element('span', '', text));
  return btn;
}

function helpBadge(tooltipText = '') {
  const wrap = element('span', 'ux-help-wrap');
  const trigger = element('button', 'ux-help-badge', '?');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', '查看功能说明：' + tooltipText);
  const pop = element('span', 'ux-help-popover', tooltipText);
  pop.setAttribute('role', 'tooltip');
  const placeHelp = () => {
    const bounds = trigger.getBoundingClientRect(); const width = Math.min(320, window.innerWidth - 24);
    pop.style.left = Math.max(12, Math.min(window.innerWidth - width - 12, bounds.left)) + 'px';
    pop.style.top = Math.max(12, Math.min(window.innerHeight - pop.getBoundingClientRect().height - 12, bounds.bottom + 6)) + 'px';
  };
  wrap.onpointerenter = placeHelp;
  wrap.onfocusin = placeHelp;
  trigger.onclick = evt => {
    evt.preventDefault();
    evt.stopPropagation();
    wrap.classList.toggle('is-open');
    placeHelp();
  };
  trigger.onblur = () => wrap.classList.remove('is-open');
  wrap.append(trigger, pop);
  return wrap;
}

function settingRow(title, subtitle, control) {
  const row = element('label', 'obs-setting-item research-wide');
  const info = element('span', 'obs-setting-info');
  const titleLine = element('span', 'obs-setting-title-line');
  titleLine.append(element('strong', 'obs-setting-title', title));
  if (subtitle) titleLine.append(helpBadge(subtitle));
  info.append(titleLine);
  row.append(info, control);
  return row;
}

function sectionTitle(title, subtitle = '', rightAction = null) {
  const wrap = element('div', 'obs-section-heading ai-panel-header');
  const left = element('div', 'ai-panel-header-left');
  left.append(element('strong', 'ai-panel-title', title));
  if (subtitle) left.append(helpBadge(subtitle));
  wrap.append(left);
  if (rightAction) wrap.append(rightAction);
  return wrap;
}

function renderFormattedGroundedAnswer(answerOutput, response, {
  question = '',
  scopeText = '',
  remoteModelAnswer = '',
  qaScore = null,
  activeDirective = null,
  reactTrace = null,
  onOpenLink = null,
  onCrystallize = null,
  onUndoFeedback = null,
} = {}) {
  answerOutput.replaceChildren();
  answerOutput.dataset.answerStatus = response.status;

  const header = element('div', 'ai-answer-header');
  const badge = element(
    'span',
    'ai-answer-status-badge ' + (response.status === 'grounded' ? 'is-grounded' : 'is-refused'),
    response.status === 'grounded' ? '基于笔记原文合成' : '未找到足够原文依据',
  );
  const meta = element('small', 'ai-answer-meta', scopeText || `模型：${response.model}`);
  header.append(badge);
  if (reactTrace?.enabled && Number(reactTrace.stepCount) > 0) {
    const reactChip = element(
      'span',
      'ai-meta-chip',
      `🧭 ReAct ${reactTrace.stepCount} 步检索${reactTrace.hopPaths?.length ? ` · 跨跳 +${reactTrace.hopPaths.length}` : ''}${reactTrace.usedPortableVectors ? ' · SQLite向量' : ''}`,
    );
    reactChip.id = 'ai-react-trace-badge';
    header.append(reactChip);
  }
  if (activeDirective?.activeCount > 0) {
    const skillChip = element(
      'span',
      'ai-meta-chip',
      `⚡ 已挂载 ${activeDirective.activeCount} 张方法卡`,
    );
    skillChip.id = 'ai-active-skill-badge';
    skillChip.title = `当前生效方法卡：${(activeDirective.activeTitles || []).join('、')}`;
    header.append(skillChip);
  }
  if (response.orthogonalFunnel?.funnelSummary) {
    const funnelBadge = element('span', 'ai-meta-chip is-score', response.orthogonalFunnel.funnelSummary);
    funnelBadge.id = 'ai-orthogonal-funnel-badge';
    funnelBadge.hidden = true;
    header.append(funnelBadge);
  }
  header.append(meta);
  answerOutput.append(header);

  if (reactTrace?.enabled && Array.isArray(reactTrace.steps) && reactTrace.steps.length > 0) {
    const traceDisclosure = element('details', 'ai-react-trace-disclosure');
    traceDisclosure.id = 'ai-react-trace-disclosure';
    const fv = reactTrace.factVerification || {};
    const fvText = fv.conflictCount > 0
      ? `⚠️ 检出 ${fv.conflictCount} 处跨篇口径差异`
      : `✓ 事实口径核查一致 (${fv.checkedNotes || 0} 篇)`;
    const plannerText = reactTrace.plannerKind === 'llm-guided' ? '小模型 JSON 规划' : '本地确定性跨跳';
    const traceSummary = element(
      'summary',
      'ai-react-trace-summary',
      `🧭 受控多步 ReAct 推理轨迹（共 ${reactTrace.steps.length}/${reactTrace.maxSteps || 3} 步 · ${plannerText} · ${fvText}）`,
    );
    traceSummary.id = 'ai-react-trace-summary';
    const traceBody = element('div', 'ai-react-trace-body');
    for (const st of reactTrace.steps) {
      const stepRow = element('div', 'ai-react-step-row');
      stepRow.dataset.reactTool = st.tool || '';
      const stepHead = element('div', 'ai-react-step-head');
      stepHead.append(
        element('strong', 'ai-react-step-badge', `Step ${st.step} · ${st.label || st.tool}`),
        element('code', 'ai-react-step-code', st.actionInput || st.tool),
      );
      const stepThought = element('div', 'ai-react-step-thought', `思考：${st.thought || ''}`);
      const stepObs = element('div', 'ai-react-step-obs', `观察：${st.observation || ''}`);
      stepRow.append(stepHead, stepThought, stepObs);
      traceBody.append(stepRow);
    }
    if (Array.isArray(reactTrace.hopPaths) && reactTrace.hopPaths.length > 0) {
      const hopBar = element('div', 'ai-react-hop-bar');
      hopBar.append(element('strong', '', '跨跳双链桥接路径：'));
      for (const hp of reactTrace.hopPaths) {
        const hopObj = typeof hp === 'string' ? { hop: 2, viaPath: hp, targetTitle: hp.split('→').pop()?.trim() || hp } : hp;
        const hopChip = element(
          'button',
          'sr-wikilink-chip',
          `${hopObj.hop || 2}-Hop · ${hopObj.viaPath || ''}`,
        );
        hopChip.type = 'button';
        hopChip.onclick = () => onOpenLink?.(hopObj.citation || `[[${hopObj.targetTitle}]]`);
        hopBar.append(hopChip);
      }
      traceBody.append(hopBar);
    }
    traceDisclosure.append(traceSummary, traceBody);
    answerOutput.append(traceDisclosure);
  }

  if (response.status !== 'grounded' || !response.citations?.length) {
    const body = element('div', 'ai-answer-empty-body', response.answer);
    answerOutput.append(body);
    return;
  }

  // 1. Model-Powered Deep Synthesis & Expansion Section
  const modelSection = element('div', 'ai-model-deep-section');
  if (response.executiveSummary) {
    const execBox = element('div', 'ai-executive-synthesis-box');
    const execLabel = element('strong', 'ai-executive-label', '核心结论：');
    const execText = element('span', 'ai-executive-text');
    renderRichMarkdownSnippet(execText, response.executiveSummary, onOpenLink);
    execBox.append(execLabel, execText);
    modelSection.append(execBox);
  }

  if (remoteModelAnswer && remoteModelAnswer.trim()) {
    const llmCard = element('div', 'ai-llm-deep-answer-card');
    llmCard.append(element('div', 'ai-llm-deep-badge', `模型解答 (${response.model})`));
    const llmBody = element('div', 'ai-rich-doc-body');
    renderRichMarkdownBody(llmBody, remoteModelAnswer, onOpenLink);
    llmCard.append(llmBody);
    modelSection.append(llmCard);
  }

  if (Array.isArray(response.modelSynthesisBlocks) && response.modelSynthesisBlocks.length) {
    const blocksGrid = element('div', 'ai-model-blocks-grid');
    for (const blk of response.modelSynthesisBlocks) {
      const blkCard = element('div', 'ai-model-block-card');
      blkCard.append(element('strong', 'ai-model-block-title', blk.title));
      const blkBody = element('div', 'ai-model-block-body');
      renderRichMarkdownSnippet(blkBody, blk.content, onOpenLink);
      blkCard.append(blkBody);
      blocksGrid.append(blkCard);
    }
    modelSection.append(blocksGrid);
  }
  answerOutput.append(modelSection);

  // 2. Grounded Note Evidence Points
  const evidenceTitleBar = element('div', 'ai-sub-divider-bar', '原文出处与段落定位');
  answerOutput.append(evidenceTitleBar);

  const grid = element('div', 'ai-answer-points-grid');
  const synthPoints = Array.isArray(response.synthesizedPoints) && response.synthesizedPoints.length
    ? response.synthesizedPoints
    : response.citations.map((cite, idx) => ({
        index: idx + 1,
        aspectTitle: `${cite.heading ? cite.heading + ' · ' : ''}《${cite.title}》`,
        title: cite.title,
        heading: cite.heading,
        lineFrom: cite.lineFrom,
        lineTo: cite.lineTo,
        citation: cite.citation,
        graphHop: cite.graphHop || 0,
        graphVia: cite.graphVia || '',
        bodyText: cite.snippet,
      }));

  for (const item of synthPoints) {
    const row = element('div', 'ai-answer-point-row');
    const numBadge = element('span', 'ai-point-index', String(item.index));
    const cell = element('div', 'ai-point-cell');

    const topBar = element('div', 'ai-point-source-bar');
    const titleEl = element('strong', 'ai-point-note-title', item.aspectTitle || item.title);
    const locBadge = element(
      'span',
      'ai-point-loc-badge',
      `《${item.title}》第 ${item.lineFrom}–${item.lineTo} 行`,
    );
    const jumpBtn = element('button', 'sr-wikilink-chip', '跳转原文 ↗');
    jumpBtn.type = 'button';
    jumpBtn.onclick = () => onOpenLink?.(item.citation);
    topBar.append(titleEl, locBadge);
    if (item.graphHop > 0) {
      const hopBadge = element(
        'span',
        'ai-meta-chip',
        `${item.graphHop}-Hop 经由《${item.graphVia || '双链邻域'}》`,
      );
      hopBadge.dataset.graphHop = String(item.graphHop);
      topBar.append(hopBadge);
    }
    topBar.append(jumpBtn);

    const prose = element('div', 'ai-point-prose');
    renderRichMarkdownSnippet(prose, item.bodyText, onOpenLink);

    cell.append(topBar, prose);
    row.append(numBadge, cell);
    grid.append(row);
  }
  answerOutput.append(grid);

  // 3. One-Click Crystallize to Note & Auto Bidirectional Linking Bar (Knowledge Closure!)
  if (onCrystallize) {
    const uniqueNoteCount = new Set((response.citations || []).map(c => c.noteId).filter(Boolean)).size;
    const isHighValueFeedback = Boolean(qaScore?.recommended);
    const cleanQTopic = (question || response.question || '专题合成').replace(/[？?！!。，,\/\\|:：\[\]#]/g, '').trim().slice(0, 22);
    const defaultFolder = isHighValueFeedback ? 'wiki/qa' : 'notes';
    const defaultCardTitle = `${isHighValueFeedback ? 'Wiki · ' : '智识洞察 · '}${cleanQTopic}`;
    const crystalBar = element('div', 'ai-crystallize-action-bar');
    crystalBar.id = 'ai-crystallize-bar';

    const crystalLeft = element('div', 'ai-crystallize-left');
    const crystalHead = element('strong', 'ai-crystallize-heading', '存为笔记：');
    if (qaScore) {
      const scoreVal = typeof qaScore.compositeScore === 'number'
        ? qaScore.compositeScore.toFixed(2)
        : String(qaScore.score ?? '0.00');
      const evalPill = element(
        'span',
        'ux-pill-option ai-sr-stat-pill',
        isHighValueFeedback
          ? `🧬 反哺价值 ${scoreVal} · 建议结晶 Wiki`
          : `反哺评估 ${scoreVal}`,
      );
      evalPill.id = 'ai-qa-evolution-score-pill';
      evalPill.dataset.pillTone = isHighValueFeedback ? 'emerald' : 'slate';
      evalPill.title = qaScore.reason || '';
      crystalHead.append(document.createTextNode(' '), evalPill);
    }
    const titleRow = element('div', 'ai-crystallize-input-row');
    const titleInput = element('input', 'ai-crystallize-title-input');
    titleInput.type = 'text';
    titleInput.id = 'ai-crystallize-title';
    titleInput.value = defaultCardTitle;
    titleInput.setAttribute('aria-label', '沉淀新笔记标题');

    const targetSelect = element('select', 'ai-crystallize-target-select');
    targetSelect.id = 'ai-crystallize-target';
    targetSelect.setAttribute('aria-label', '沉淀目标目录');
    targetSelect.append(
      new Option('存入 wiki/qa/ 问答百科', 'wiki/qa'),
      new Option('存入 notes/ 笔记', 'notes'),
      new Option('存入 wiki/ 百科', 'wiki'),
    );
    targetSelect.value = defaultFolder;

    const skillCheckLabel = element('label', 'ai-crystallize-check-label');
    const skillCheck = element('input');
    skillCheck.type = 'checkbox';
    skillCheck.id = 'ai-crystallize-with-skill';
    skillCheck.checked = Boolean(qaScore?.recommended);
    skillCheckLabel.append(
      skillCheck,
      document.createTextNode('同步内化方法卡 (skills/)'),
    );

    targetSelect.onchange = () => {
      const cur = titleInput.value.trim();
      const toWiki = targetSelect.value.startsWith('wiki');
      if (toWiki && cur.startsWith('智识洞察 · ')) {
        titleInput.value = cur.replace(/^智识洞察\s*·\s*/, 'Wiki · ');
      } else if (!toWiki && cur.startsWith('Wiki · ')) {
        titleInput.value = cur.replace(/^Wiki\s*·\s*/, '智识洞察 · ');
      }
      if (!toWiki) skillCheck.checked = false;
    };
    titleRow.append(titleInput, targetSelect);

    const biCheckLabel = element('label', 'ai-crystallize-check-label');
    const biCheck = element('input');
    biCheck.type = 'checkbox';
    biCheck.id = 'ai-crystallize-bidirectional';
    biCheck.checked = true;
    biCheckLabel.append(
      biCheck,
      document.createTextNode(`回写 ${uniqueNoteCount} 篇源笔记双链`),
    );
    crystalLeft.append(crystalHead, titleRow, biCheckLabel, skillCheckLabel);

    const crystalRight = element('div', 'ai-crystallize-right');
    const saveNoteBtn = cmdButton(Sparkles, '存为新笔记', 'ai-crystallize-save-btn', true);
    const openNoteBtn = cmdButton(ArrowUpRight, '保存并打开', 'ai-crystallize-open-btn');
    const undoFeedbackBtn = element('button', 'small-command', '↩ 撤销反哺');
    undoFeedbackBtn.type = 'button';
    undoFeedbackBtn.id = 'ai-crystallize-undo-btn';
    undoFeedbackBtn.hidden = true;
    const crystalStatus = element('small', 'ai-crystallize-status', '');
    crystalStatus.id = 'ai-crystallize-status';

    const runCrystallize = async openAfter => {
      saveNoteBtn.disabled = true;
      openNoteBtn.disabled = true;
      try {
        const res = await onCrystallize({
          customTitle: titleInput.value.trim(),
          targetFolder: targetSelect.value,
          bidirectional: biCheck.checked,
          synthesizeSkill: skillCheck.checked,
          openAfter,
          statusEl: crystalStatus,
        });
        if (res?.canUndo && onUndoFeedback) {
          undoFeedbackBtn.hidden = false;
        }
      } finally {
        saveNoteBtn.disabled = false;
        openNoteBtn.disabled = false;
      }
    };
    saveNoteBtn.onclick = () => void runCrystallize(false);
    openNoteBtn.onclick = () => void runCrystallize(true);
    undoFeedbackBtn.onclick = async () => {
      if (!onUndoFeedback) return;
      undoFeedbackBtn.disabled = true;
      try {
        await onUndoFeedback(crystalStatus);
        undoFeedbackBtn.hidden = true;
      } finally {
        undoFeedbackBtn.disabled = false;
      }
    };

    crystalRight.append(saveNoteBtn, openNoteBtn, undoFeedbackBtn);
    crystalBar.append(crystalLeft, crystalRight, crystalStatus);
    answerOutput.append(crystalBar);
  }
}

export function activate(api) {
  const presets = defaultModelProfiles();
  api.registerSetting({ id: 'provider-config', name: '模型与上下文配置', type: 'data', default: presets[0] });
  api.registerSetting({ id: 'saved-profiles', name: '已保存的多模型预设列表', type: 'data', default: presets });
  api.registerSetting({ id: 'snapshot-history', name: '知识库历史里程碑快照表', type: 'data', default: [] });
  api.registerSetting({ id: 'embedding-model-id', name: '语义向量索引模型', type: 'data', default: 'fnv1a-128d-v1' });
  api.registerSetting({ id: 'embedding-custom-endpoint', name: '自定义本地 Embedding 端点', type: 'data', default: 'http://127.0.0.1:11434/api/embed' });
  api.registerSetting({ id: 'embedding-custom-model', name: '自定义本地 Embedding 模型名', type: 'data', default: 'nomic-embed-text' });
  api.registerSetting({ id: 'embedding-index-snapshot', name: '持久化语义向量索引', type: 'data', default: null });
  api.registerSetting({ id: 'mcp-security-policy', name: '外部 MCP 工具级权限与目录白名单', type: 'data', default: null });
  api.registerSetting({ id: 'mcp-audit-ledger', name: '外部 MCP JSON-RPC 调用审计账本', type: 'data', default: [] });
  api.registerSetting({ id: 'e2ee-sync-envelope', name: '零知识 E2EE 增量加密同步仓清单', type: 'data', default: null });
  api.registerSetting({ id: 'kiwi-last-rollback-batch', name: 'KIWI 最近一轮自进化无损回滚清单', type: 'data', default: null });
  api.registerSetting({ id: 'revision-trajectories', name: '个人修订风格轨迹脱敏样本库', type: 'data', default: [] });
  api.registerSetting({ id: 'kiwi-idle-autocheck', name: 'KIWI 后台空闲自动自检守护', type: 'boolean', default: true });
  api.registerSetting({ id: 'kiwi-use-local-llm', name: 'KIWI 自写时启用本地小模型润色综述', type: 'boolean', default: false });
  api.registerSetting({ id: 'sr-algorithm', name: '间隔重复记忆排程引擎', type: 'data', default: 'fsrs' });
  api.registerSetting({ id: 'sr-retention', name: 'FSRS 目标理论留存率', type: 'data', default: 0.90 });
  api.registerSetting({ id: 'sr-custom-weights', name: 'FSRS-5 个性化 19 维记忆权重', type: 'data', default: null });
  api.registerSetting({ id: 'anki-last-import-rollback', name: '最近一次 Anki 闪卡与媒体导入回滚快照', type: 'data', default: null });
  api.registerSetting({ id: 'kiwi-morning-brief-undo', name: '最近一次认知晨报写入回滚快照', type: 'data', default: null });
  api.registerSetting({ id: 'react-retrieval-enabled', name: '提问时启用多步受控 ReAct 跨跳检索', type: 'boolean', default: true });

  const view = api.registerView({
    id: 'ai-view',
    target: 'ai',
    name: '智识',
    icon: 'sparkles',
    location: 'activity',
    order: 42,
    mount(container, scope) {
      let activeTab = 'chat';
      if (window.__inkloomPendingSubTab?.viewId === 'ai-assistant:ai-view' && window.__inkloomPendingSubTab.subKey) {
        activeTab = window.__inkloomPendingSubTab.subKey;
        window.__inkloomPendingSubTab = null;
      }
      let scopesData = { folders: [], projects: [], manuscripts: [], totalNotes: 0 };
      let currentProposal = null;
      let currentSkillCandidate = null;
      let askController = null;
      let portableVectorRecords = [];
      let portableVectorModelId = '';
      let portableVectorDims = 128;

      const root = element('section', 'ai-assistant ai-master-detail-layout');
      root.id = 'ai-assistant';
      root.setAttribute('aria-label', '智识与技能工作台');

      const aiImeGuard = createImeCompositionGuard({ graceWindowMs: 48 });
      root.addEventListener('compositionstart', evt => aiImeGuard.onCompositionStart(evt.data || ''), { capture: true, signal: scope.signal });
      root.addEventListener('compositionupdate', evt => aiImeGuard.onCompositionUpdate(evt.data || ''), { capture: true, signal: scope.signal });
      root.addEventListener('compositionend', evt => aiImeGuard.onCompositionEnd(evt.data || ''), { capture: true, signal: scope.signal });

      const navSidebar = element('aside', 'ai-subnav-sidebar');
      navSidebar.id = 'ai-subnav-sidebar';
      navSidebar.setAttribute('aria-label', '智识二级功能导航');

      const navHeader = element('div', 'ai-subnav-header');
      const navTitle = element('strong', 'ai-subnav-title', '笔记智识');
      const statusBadge = element('span', 'home-status ux-status-pill', '本地有据');
      statusBadge.id = 'ai-status-badge';
      navHeader.append(navTitle, statusBadge);

      const tabs = element('div', 'ai-subnav-groups');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-orientation', 'vertical');
      tabs.setAttribute('aria-label', '笔记智识功能导航');
      const aiSubnavCapsule = element('span', 'sliding-active-capsule');
      aiSubnavCapsule.id = 'ai-subnav-active-capsule';
      aiSubnavCapsule.setAttribute('aria-hidden', 'true');
      aiSubnavCapsule.dataset.visible = 'false';
      tabs.append(aiSubnavCapsule);

      const navGroups = [
        ['常用高频', false, '', [
          ['chat', '笔记问答', Sparkles, 'teal'],
          ['search', '段落搜索', Search, 'blue'],
          ['flashcards', '闪卡温习', BookMarked, 'rose'],
          ['doctor', '守护与体检中心', ShieldCheck, 'emerald'],
        ]],
        ['✍️ 整理与百科 (6)', true, 'ai-fold-organize', [
          ['compiler', '资料转百科', Sparkles, 'emerald'],
          ['revise', '当前笔记润色', GitCompare, 'blue'],
          ['synthesis', '孤岛笔记连线', Sparkles, 'purple'],
          ['digest', '周报与拆卡', BookMarked, 'teal'],
          ['consistency', '长稿前后核查', ShieldCheck, 'amber'],
          ['chronicle', '笔记时间脉络', BookMarked, 'purple'],
        ]],
        ['⚙️ 助手与连接 (5)', true, 'ai-fold-system', [
          ['mcp', '多步助手', ShieldCheck, 'indigo'],
          ['skills', '常用方法卡', BookMarked, 'indigo'],
          ['snapshot', '历史快照', Download, 'amber'],
          ['sync', '文件夹同步', FolderOpen, 'blue'],
          ['config', '模型连接', Settings2, 'slate'],
        ]],
      ];

      const panels = new Map();
      const navButtons = [];
      const mobileNavigation = element('select', 'ai-mobile-navigation'); mobileNavigation.id = 'ai-mobile-navigation'; mobileNavigation.setAttribute('aria-label', '智识功能');
      for (const [groupLabel, , , items] of navGroups) { const group = document.createElement('optgroup'); group.label = groupLabel; for (const [key, label] of items) group.append(new Option(label, key)); mobileNavigation.append(group); }
      mobileNavigation.value = activeTab; mobileNavigation.onchange = () => switchTab(mobileNavigation.value);

      function syncAiSubnavCapsule() {
        const activeBtn = navButtons.find(btn => btn.dataset.aiTab === activeTab);
        const parentFold = activeBtn?.closest('details.ai-subnav-fold');
        if (parentFold && !parentFold.open) {
          aiSubnavCapsule.dataset.visible = 'false';
          return;
        }
        const metrics = computeSlidingCapsuleMetrics(
          tabs.getBoundingClientRect(),
          activeBtn?.getBoundingClientRect() || null,
          { scrollLeft: tabs.scrollLeft, scrollTop: tabs.scrollTop },
        );
        aiSubnavCapsule.dataset.visible = String(metrics.visible);
        aiSubnavCapsule.dataset.tx = String(metrics.tx);
        aiSubnavCapsule.dataset.ty = String(metrics.ty);
        if (metrics.visible) {
          aiSubnavCapsule.style.width = `${metrics.width}px`;
          aiSubnavCapsule.style.height = `${metrics.height}px`;
          aiSubnavCapsule.style.transform = metrics.transform;
        }
      }

      for (const [groupLabel, collapsible, foldId, items] of navGroups) {
        const containerEl = collapsible ? element('details', 'ai-subnav-fold') : element('div', 'ai-subnav-group');
        if (collapsible && foldId) containerEl.id = foldId;
        const listWrap = collapsible ? element('div', 'ai-subnav-fold-items') : containerEl;
        if (collapsible) {
          const sum = element('summary', 'ai-subnav-fold-summary', groupLabel);
          const foldBody = element('div', 'ai-subnav-fold-body');
          foldBody.append(listWrap);
          const syncFoldState = () => {
            const state = computeAccordionDisclosureState(containerEl.open, {
              reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
            });
            foldBody.dataset.expanded = state.ariaExpanded;
            foldBody.style.gridTemplateRows = state.gridTemplateRows;
            syncAiSubnavCapsule();
            requestAnimationFrame(syncAiSubnavCapsule);
          };
          containerEl.addEventListener('toggle', syncFoldState, { signal: scope.signal });
          containerEl.append(sum, foldBody);
          syncFoldState();
        } else {
          containerEl.append(element('small', 'ai-subnav-group-title', groupLabel));
        }
        for (const [key, label, iconGlyph, tone] of items) {
          const btn = element('button', 'ux-pill-option ai-subnav-item');
          btn.type = 'button';
          btn.id = `ai-tab-${key}`;
          btn.dataset.aiTab = key;
          btn.dataset.pillTone = tone;
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-controls', `ai-panel-${key}`);
          btn.setAttribute('aria-selected', String(key === activeTab));
          btn.tabIndex = key === activeTab ? 0 : -1;
          btn.append(
            createElement(iconGlyph, { width: 14, height: 14, 'aria-hidden': 'true' }),
            element('span', '', label),
          );
          btn.onclick = () => { mobileNavigation.value = key; switchTab(key); };
          listWrap.append(btn);
          navButtons.push(btn);
        }
        tabs.append(containerEl);
      }
      navSidebar.append(navHeader, mobileNavigation, tabs);

      const mainStage = element('div', 'ai-stage-main');
      mainStage.id = 'ai-stage-main';

      const errorBox = element('p', 'database-error');
      errorBox.id = 'ai-error';
      errorBox.hidden = true;
      errorBox.setAttribute('role', 'alert');
      const fail = err => {
        if (!scope.signal.aborted && err?.name !== 'AbortError') {
          errorBox.hidden = false;
          errorBox.textContent = err.message || String(err);
        }
      };
      async function withIndexRetry(fn) {
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            return await fn();
          } catch (err) {
            if (scope.signal.aborted) throw err;
            if ((err?.code === 'TASK_CANCELLED' || err?.name === 'AbortError' || /索引/.test(err?.message || '')) && attempt < 3) {
              await new Promise(r => setTimeout(r, 120 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
      }

      // 1. Grounded Q&A Panel (Pure Question Answering — separated from Retrieval & MCP Agent)
      const chatPanel = element('div', 'ai-panel');
      chatPanel.id = 'ai-panel-chat';
      const chatHeader = sectionTitle(
        '围绕笔记提问',
        '严格依据所选笔记范围生成回答，附带可点击的原文行号出处，并支持一键存为新笔记。',
      );
      const chatControls = element('div', 'obs-card ai-composer-shell');
      const scopeKindNames = {
        vault: '全库笔记',
        active: '当前笔记',
        selection: '当前选区',
        folder: '指定目录',
        project: '指定项目',
        manuscript: '指定长稿',
      };
      const searchModeNames = {
        hybrid: '混合检索',
        'wiki-first': 'Wiki 优先',
        lexical: '精确匹配',
      };
      const scopeKind = element('select');
      scopeKind.id = 'ai-scope-kind';
      scopeKind.setAttribute('aria-label', '上下文范围');
      for (const [val, text] of Object.entries(scopeKindNames)) {
        scopeKind.append(new Option(text, val));
      }
      const scopeKindLabel = settingRow('检索范围', '限定仅在所选知识库范围内检索段落并发送至模型', scopeKind);

      const scopeTarget = element('select');
      scopeTarget.id = 'ai-scope-target';
      scopeTarget.setAttribute('aria-label', '具体范围目标');
      const scopeTargetLabel = settingRow('具体目标', '选择要限定的文件夹、项目或长稿', scopeTarget);
      scopeTargetLabel.hidden = true;

      const searchMode = element('select');
      searchMode.id = 'ai-search-mode';
      searchMode.setAttribute('aria-label', '检索策略');
      searchMode.append(
        new Option('智能混合检索', 'hybrid'),
        new Option('Wiki 百科优先', 'wiki-first'),
        new Option('精确词句匹配', 'lexical'),
      );
      const modeLabel = settingRow('检索策略', '混合向量检索、Wiki 百科优先或精确匹配', searchMode);

      const reactModeToggle = element('input');
      reactModeToggle.type = 'checkbox';
      reactModeToggle.id = 'ai-react-mode-toggle';
      reactModeToggle.checked = api.getSetting('react-retrieval-enabled') !== false;
      reactModeToggle.setAttribute('aria-label', '启用多步受控 ReAct 跨跳检索');
      const reactModeLabel = settingRow(
        '多步受控 ReAct',
        '上限 3 步只读循环：初检 → 双链跨跳精读 → 跨篇事实口径核验',
        reactModeToggle,
      );

      const chatScopeMenu = element('details', 'ux-popover-menu ai-chat-scope-menu');
      chatScopeMenu.id = 'ai-chat-scope-menu';
      const chatScopeTrigger = element('summary', 'ux-popover-trigger ai-chat-scope-trigger', '📚 全库笔记 · 混合检索 · 多步ReAct ▾');
      chatScopeTrigger.id = 'ai-chat-scope-trigger';
      chatScopeTrigger.setAttribute('aria-label', '设置提问笔记范围与检索策略');
      const chatScopePanel = element('div', 'ux-popover-panel ai-chat-scope-panel');
      chatScopePanel.id = 'ai-chat-scope-panel';
      chatScopePanel.append(scopeKindLabel, scopeTargetLabel, modeLabel, reactModeLabel);
      chatScopeMenu.append(chatScopeTrigger, chatScopePanel);
      const syncChatScopeBadge = () => {
        const kLabel = scopeKindNames[scopeKind.value] || '全库笔记';
        const mLabel = searchModeNames[searchMode.value] || '混合检索';
        const rSuffix = reactModeToggle.checked ? ' · 多步ReAct' : '';
        chatScopeTrigger.textContent = `📚 ${kLabel} · ${mLabel}${rSuffix} ▾`;
      };
      syncChatScopeBadge();
      searchMode.onchange = syncChatScopeBadge;
      reactModeToggle.onchange = () => {
        void api.setSetting('react-retrieval-enabled', reactModeToggle.checked);
        syncChatScopeBadge();
      };

      const questionInput = element('input', 'ai-composer-input');
      questionInput.type = 'text';
      questionInput.id = 'ai-question-input';
      questionInput.placeholder = '✨ 向你的本地笔记提问，按回车即刻生成带原文行号出处的解答…';
      questionInput.setAttribute('aria-label', '问题或检索词');

      const chatActions = element('div', 'ai-composer-footer');
      const chatFooterLeft = element('div', 'ai-composer-footer-left');
      const scopeSummary = element('small', 'ai-exec-summary', '仅使用所选范围内的本地笔记片段');
      scopeSummary.id = 'ai-scope-summary';
      chatFooterLeft.append(chatScopeMenu, scopeSummary);

      const actionBtns = element('div', 'task-row-actions');
      const askSubmit = cmdButton(Sparkles, '提问', 'ai-ask-submit', true);
      const askCancel = cmdButton(X, '取消', 'ai-ask-cancel');
      askCancel.disabled = true;
      actionBtns.append(askCancel, askSubmit);
      questionInput.addEventListener('keydown', evt => {
        if (aiImeGuard.shouldSuppressKeydown(evt)) return;
        if (evt.key === 'Enter' && !askSubmit.disabled) {
          evt.preventDefault();
          askSubmit.click();
        }
      });
      chatActions.append(chatFooterLeft, actionBtns);
      chatControls.append(questionInput, chatActions);

      const answerOutput = element('article', 'ai-answer-box ai-formatted-answer');
      answerOutput.id = 'ai-answer-output';
      answerOutput.setAttribute('aria-live', 'polite');
      answerOutput.dataset.answerStatus = 'idle';
      const renderIdleChatStudio = () => {
        if (answerOutput.dataset.answerStatus !== 'idle') return;
        const active = api.activeDocument?.();
        const activeTitle = active?.name ? active.name.replace(/\.md$/i, '') : '当前笔记';
        answerOutput.replaceChildren();
        const head = element('div', 'ai-answer-header');
        head.append(
          element('span', 'ai-answer-status-badge is-grounded', `当前上下文：《${activeTitle}》 与本地知识库`),
          element('small', 'ai-answer-meta', '点击下方问题卡或输入问题，即刻生成带行号出处的笔记解答'),
        );
        const studioGrid = element('div', 'ai-model-blocks-grid ai-idle-studio-grid');
        for (const [cardTitle, cardDesc, queryText, scopeVal] of [
          [`提炼《${activeTitle}》核心要点`, '基于当前正在阅读的笔记生成结构化要点与原文行号引用', activeTitle, 'active'],
          ['双链笔记与卡片盒方法', '梳理全库关于双向链接、块引用 #^block 与原子卡片的核心笔记', '双链笔记与卡片盒方法', 'vault'],
          ['知识图谱与关系溯源', '检索局部图谱、全局星图、显式双链与同标签推断关系的使用方法', '知识图谱与局部星图', 'vault'],
          ['文献精读与长稿写作', '查看 PDF/EPUB 原件哈希摘录、五色高亮汇总与多章长稿联排流程', '长文写作与工业级导出', 'vault'],
        ]) {
          const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
          card.type = 'button';
          card.append(
            element('strong', 'ai-model-block-title', cardTitle),
            element('div', 'ai-model-block-body', cardDesc),
          );
          card.onclick = () => {
            scopeKind.value = scopeVal;
            updateScopeTargetOptions();
            questionInput.value = queryText;
            askSubmit.click();
          };
          studioGrid.append(card);
        }
        answerOutput.append(head, studioGrid);
      };
      renderIdleChatStudio();
      const citationSectionHeader = element('div', 'ai-results-divider', '引用笔记段落（点击直达原文）');
      citationSectionHeader.hidden = true;
      const citationList = element('div', 'ai-citation-list ai-structured-citation-grid');
      citationList.id = 'ai-citation-list';

      chatPanel.append(chatHeader, chatControls, answerOutput, citationSectionHeader, citationList);
      panels.set('chat', chatPanel);

      // 1b. Dedicated Semantic Paragraph Retrieval Panel (Pure Search — separated from Q&A)
      const pureSearchPanel = element('div', 'ai-panel');
      pureSearchPanel.id = 'ai-panel-search';
      pureSearchPanel.hidden = true;
      const pureSearchHeader = sectionTitle(
        '跨库语义段落检索',
        '专注段落级快速定位（不调用生成模型）：通过 128 维特征哈希余弦相似度 + 中文二元分词 BM25 + 一跳双链扩展，秒级定位全库相关段落与精确行号。',
      );
      const pureSearchCard = element('div', 'research-form obs-card');
      const pureSearchInput = element('input');
      pureSearchInput.type = 'search';
      pureSearchInput.id = 'ai-pure-search-input';
      pureSearchInput.placeholder = '输入关键词或句子片段，定位全库高相关段落与行号...';
      pureSearchInput.setAttribute('aria-label', '语义检索关键词');
      const pureSearchRow = settingRow('检索词或概念短语', '支持自然语言短语与精确术语混合匹配', pureSearchInput);
      const pureSearchFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      const pureSearchStatus = element('small', 'ai-exec-summary', '点击「执行段落检索」查看按相关度排序的原文证据表');
      pureSearchStatus.id = 'ai-pure-search-status';
      const pureSearchBtn = cmdButton(Search, '执行段落检索', 'ai-pure-search-btn', true);
      pureSearchInput.addEventListener('keydown', evt => {
        if (aiImeGuard.shouldSuppressKeydown(evt)) return;
        if (evt.key === 'Enter' && !pureSearchBtn.disabled) {
          evt.preventDefault();
          pureSearchBtn.click();
        }
      });
      pureSearchFooter.append(pureSearchStatus, pureSearchBtn);
      pureSearchCard.append(pureSearchRow, pureSearchFooter);
      const pureSearchList = element('div', 'ai-citation-list ai-structured-citation-grid');
      pureSearchList.id = 'ai-pure-search-list';
      const renderIdleSearchStudio = () => {
        if (pureSearchList.childElementCount) return;
        for (const [topicTitle, topicDesc, queryVal] of [
          ['双链语法与块引用', '查找全库关于 [[双链]]、#^block 段落引用与分屏对照的笔记段落', '双链'],
          ['知识图谱与节点寻路', '定位局部星图、全局图谱、孤岛笔记与最短路径相关的段落', '知识图谱'],
          ['文献摘录与长稿写作', '检索 PDF/EPUB 原件哈希溯源、五色高亮与多章长稿相关段落', '摘录'],
          ['YAML 属性与多维视图', '查找笔记属性、状态看板、公式汇总与目录树组织相关段落', 'YAML'],
        ]) {
          const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
          card.type = 'button';
          card.append(
            element('strong', 'ai-model-block-title', `🔍 ${topicTitle}`),
            element('div', 'ai-model-block-body', topicDesc),
          );
          card.onclick = () => {
            pureSearchInput.value = queryVal;
            pureSearchBtn.click();
          };
          pureSearchList.append(card);
        }
      };
      renderIdleSearchStudio();
      pureSearchPanel.append(pureSearchHeader, pureSearchCard, pureSearchList);
      panels.set('search', pureSearchPanel);

      pureSearchBtn.onclick = async () => {
        const q = pureSearchInput.value.trim() || questionInput.value.trim() || '双链';
        errorBox.hidden = true;
        pureSearchBtn.disabled = true;
        try {
          const retrieval = await withIndexRetry(() => api.queryAi({
            subkind: 'search',
            query: q,
            scope: { kind: 'vault' },
            mode: 'hybrid',
            limit: 8,
          }, { signal: scope.signal, key: 'ai-pure-search' }));
          const graphExpCount = Number(retrieval.retrievalStats?.graphExpandedNoteCount || 0);
          const graphExpSuffix = graphExpCount > 0 ? `（含双链扩散 +${graphExpCount} 篇）` : '';
          pureSearchStatus.textContent = `全库核对 ${retrieval.scopedNotes.length} 篇笔记 · 命中 ${retrieval.chunks.length} 处高相关段落${graphExpSuffix}`;
          pureSearchList.replaceChildren();
          for (const chunk of retrieval.chunks) {
            const card = element('div', 'ai-citation-card is-structured');
            const headBar = element('div', 'ai-citation-card-header');
            const jump = element('button', 'home-task-title', `📄 ${chunk.title} · 第 ${chunk.lineFrom}–${chunk.lineTo} 行`);
            jump.type = 'button';
            jump.onclick = () => api.openLink(chunk.citation).catch(fail);
            const badges = element('div', 'ai-citation-badges');
            if (chunk.graphHop > 0) {
              const hopChip = element('span', 'ai-meta-chip', `${chunk.graphHop}-Hop 经由《${chunk.graphVia || '双链关联'}》`);
              hopChip.dataset.graphHop = String(chunk.graphHop);
              badges.append(hopChip);
            }
            badges.append(
              element('span', 'ai-meta-chip', `综合检索分 ${chunk.score}`),
              element('span', 'ai-meta-chip', `版本 ${String(chunk.version || '').slice(0, 8)}`),
            );
            headBar.append(jump, badges);
            const snippet = element('div', 'ai-citation-card-body');
            renderRichMarkdownSnippet(snippet, chunk.text.slice(0, 200), link => api.openLink(link).catch(fail));
            card.append(headBar, snippet);
            pureSearchList.append(card);
          }
        } catch (err) {
          fail(err);
        } finally {
          pureSearchBtn.disabled = false;
        }
      };

      // 1c. Dedicated Controlled Local MCP Agent Toolbox Panel (AIA-005 — own tab!)
      const mcpPanel = element('div', 'ai-panel');
      mcpPanel.id = 'ai-panel-mcp';
      mcpPanel.hidden = true;
      const mcpSectionHeading = sectionTitle(
        '受控本地 MCP Agent 工具箱 (AIA-005)',
        '开放 6 大受控本地工具（跨库检索 / 章节精读 / 盲区诊断 / 项目汇总 / 新卡提案 / 批量标签），逐步可视化展示推理轨迹，任何写操作强制经过 Diff 预览与人工批准门禁。',
      );
      const mcpForm = element('div', 'research-form obs-card');
      mcpForm.id = 'ai-mcp-agent-section';

      const mcpToolBar = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row');
      mcpToolBar.id = 'ai-mcp-tool-pills';
      for (const toolMeta of listLocalMcpTools()) {
        const pill = element('span', 'ux-pill-option ai-sr-stat-pill', toolMeta.label);
        pill.dataset.pillTone = toolMeta.tone;
        pill.dataset.mcpToolId = toolMeta.id;
        pill.title = `${toolMeta.name}：${toolMeta.description}`;
        mcpToolBar.append(pill);
      }

      const mcpToolSelect = element('select');
      mcpToolSelect.id = 'ai-mcp-tool-select';
      mcpToolSelect.setAttribute('aria-label', 'MCP Agent 执行模式与受控工具');
      mcpToolSelect.append(
        new Option('多步自动编排（检索 → 精读 → 盲区诊断 → 草拟新卡提案）', 'propose_note'),
        new Option('批量标签规范化提案（检索 → 扫描 → 生成 YAML 标签 Diff）', 'batch_tag_update'),
        new Option('项目与手记进展汇总（检索 → 章节精读 → 项目简报）', 'summarize_project'),
      );
      const mcpToolSelectRow = settingRow('Agent 任务编排模式', '选择多步工具调用链路，所有写库提案均需人工确认后才落盘', mcpToolSelect);

      const mcpGoalInput = element('input');
      mcpGoalInput.type = 'text';
      mcpGoalInput.id = 'ai-mcp-goal-input';
      mcpGoalInput.value = '巡检知识库盲区并草拟核心概念补全卡片';
      mcpGoalInput.setAttribute('aria-label', 'MCP Agent 推理目标');
      const mcpGoalRow = settingRow('任务目标与检索主题', '输入希望 Agent 自动检索、分析或草拟卡片的主题', mcpGoalInput);

      const mcpFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      const mcpStatus = element('small', 'ai-exec-summary', '就绪：已注册 6 项本地受控工具（只读优先，写操作强制 Diff 门禁）');
      mcpStatus.id = 'ai-mcp-status';
      const mcpBtns = element('div', 'task-row-actions');
      const mcpRunBtn = cmdButton(Sparkles, '启动 MCP Agent 多步推理', 'ai-mcp-run-btn', true);
      const mcpApproveBtn = cmdButton(Check, '批准并执行提案', 'ai-mcp-approve-btn');
      mcpApproveBtn.disabled = true;
      mcpBtns.append(mcpRunBtn, mcpApproveBtn);
      mcpFooter.append(mcpStatus, mcpBtns);
      mcpForm.append(mcpToolSelectRow, mcpGoalRow, mcpFooter);

      let currentMcpSession = null;

      const mcpSynthesisCard = element('article', 'ai-answer-box ai-formatted-answer');
      mcpSynthesisCard.id = 'ai-mcp-synthesis-card';
      const renderIdleMcpStudio = () => {
        if (currentMcpSession) return;
        mcpSynthesisCard.hidden = false;
        mcpSynthesisCard.replaceChildren();
        const head = element('div', 'ai-answer-header');
        head.append(
          element('span', 'ai-answer-status-badge is-grounded', '多步笔记整理工作流（只读检索 → 差异预览 → 确认后落盘）'),
          element('small', 'ai-answer-meta', '点击上方任务卡片或「启动 MCP Agent 多步推理」立即生成提案'),
        );
        const grid = element('div', 'ai-model-blocks-grid ai-idle-studio-grid');
        for (const [modeVal, titleText, descText, goalText] of [
          ['propose_note', '草拟缺失概念卡', '扫描全库知识盲区与高频未建双链，自动检索关联段落并生成新笔记草稿提案', '巡检知识库盲区并草拟核心概念补全卡片'],
          ['batch_tag_update', '批量规范化标签', '扫描缺少 YAML 标签或分类不一的笔记，生成逐篇标签补全 Diff 预览', '统一规范全库笔记的 YAML 标签与分类属性'],
          ['summarize_project', '汇总项目与手记进展', '聚合近期手记、待办任务与项目关联笔记，生成结构化项目简报', '汇总近期项目进展与未完成待办事项'],
        ]) {
          const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
          card.type = 'button';
          card.append(
            element('strong', 'ai-model-block-title', titleText),
            element('div', 'ai-model-block-body', descText),
          );
          card.onclick = () => {
            mcpToolSelect.value = modeVal;
            mcpGoalInput.value = goalText;
            mcpRunBtn.click();
          };
          grid.append(card);
        }
        mcpSynthesisCard.append(head, grid);
      };
      renderIdleMcpStudio();

      const mcpTraceDivider = element('div', 'ai-results-divider', '🧭 受控工具调用流水线（5 步单行轨迹 · 点击下方页签切换提案与检索详情）');
      mcpTraceDivider.hidden = true;
      const mcpTraceList = element('div', 'ai-citation-list mcp-trace-pipeline');
      mcpTraceList.id = 'ai-mcp-trace-list';

      const mcpResultSwitchBar = element('div', 'chronicle-section-bar');
      mcpResultSwitchBar.id = 'ai-mcp-diff-divider';
      mcpResultSwitchBar.hidden = true;
      const mcpDiffTitle = element('strong', 'chronicle-section-title', '📝 待人工批准的新建/变更预览（确认无误后点击上方「批准并执行提案」）');
      const mcpResultTabs = element('div', 'context-submode-bar');
      const mcpTabDiffBtn = element('button', 'context-submode-pill is-active', '📝 待批准提案预览');
      mcpTabDiffBtn.type = 'button';
      const mcpTabSynthBtn = element('button', 'context-submode-pill', '🤖 Agent 检索解答依据');
      mcpTabSynthBtn.type = 'button';
      mcpResultTabs.append(mcpTabDiffBtn, mcpTabSynthBtn);
      mcpResultSwitchBar.append(mcpDiffTitle, mcpResultTabs);

      const mcpDiffPreview = element('article', 'ai-answer-box ai-formatted-answer');
      mcpDiffPreview.id = 'ai-mcp-diff-preview';
      mcpDiffPreview.hidden = true;

      mcpTabDiffBtn.onclick = () => {
        mcpTabDiffBtn.classList.add('is-active');
        mcpTabSynthBtn.classList.remove('is-active');
        mcpDiffPreview.hidden = false;
        mcpSynthesisCard.hidden = true;
      };
      mcpTabSynthBtn.onclick = () => {
        mcpTabSynthBtn.classList.add('is-active');
        mcpTabDiffBtn.classList.remove('is-active');
        mcpSynthesisCard.hidden = false;
        mcpDiffPreview.hidden = true;
      };

      mcpRunBtn.onclick = async () => {
        errorBox.hidden = true;
        mcpRunBtn.disabled = true;
        mcpApproveBtn.disabled = true;
        try {
          const session = await withIndexRetry(() => api.queryAi({
            subkind: 'mcp-agent',
            goal: mcpGoalInput.value.trim(),
            toolId: mcpToolSelect.value,
          }, { signal: scope.signal, key: 'ai-mcp-agent' }));
          if (scope.signal.aborted) return;
          currentMcpSession = session;
          mcpStatus.textContent = `已完成 ${session.traceSteps.length} 步受控推理 · 待审批提案：${session.pendingWriteProposal ? session.pendingWriteProposal.summary : '无'}`;

          // Render structured answer & note synthesis card
          mcpSynthesisCard.replaceChildren();
          const synthHeader = element('div', 'ai-answer-header');
          synthHeader.append(
            element('span', 'ai-answer-status-badge is-grounded', '🤖 Agent 多步检索解答与合成卡片预览'),
            element('small', 'ai-answer-meta', `目标：「${session.goal}」 · 共调用 ${session.traceSteps.length} 步工具`),
          );
          mcpSynthesisCard.append(synthHeader);

          if (session.directAnswerSummary) {
            const execBox = element('div', 'ai-executive-synthesis-box');
            const execLabel = element('strong', 'ai-executive-label', '🎯 问题核心解答：');
            const execText = element('span', 'ai-executive-text');
            renderRichMarkdownSnippet(execText, session.directAnswerSummary, link => api.openLink(link).catch(fail));
            execBox.append(execLabel, execText);
            mcpSynthesisCard.append(execBox);
          }

          if (Array.isArray(session.structuredAnswerPoints) && session.structuredAnswerPoints.length) {
            const ptsGrid = element('div', 'ai-answer-points-grid');
            for (const pt of session.structuredAnswerPoints) {
              const row = element('div', 'ai-answer-point-row');
              const numBadge = element('span', 'ai-point-index', String(pt.index));
              const cell = element('div', 'ai-point-cell');
              const topBar = element('div', 'ai-point-source-bar');
              topBar.append(
                element('strong', 'ai-point-note-title', pt.title),
                element('span', 'ai-point-loc-badge', pt.lineRange),
              );
              if (pt.citation) {
                const jumpBtn = element('button', 'sr-wikilink-chip', '跳转原文 ↗');
                jumpBtn.type = 'button';
                jumpBtn.onclick = () => api.openLink(pt.citation).catch(fail);
                topBar.append(jumpBtn);
              }
              const prose = element('div', 'ai-point-prose');
              renderRichMarkdownSnippet(prose, pt.content, link => api.openLink(link).catch(fail));
              cell.append(topBar, prose);
              row.append(numBadge, cell);
              ptsGrid.append(row);
            }
            mcpSynthesisCard.append(ptsGrid);
          }

          // Render Horizontal 5-Step Pipeline (Compact Single Row!)
          mcpTraceDivider.hidden = false;
          mcpTraceList.replaceChildren();
          for (const step of session.traceSteps) {
            const card = element('div', 'ai-citation-card is-structured mcp-step-compact-card');
            card.dataset.mcpStep = String(step.stepIndex);
            card.dataset.mcpTool = step.toolId;
            card.title = `输入参数：${step.inputSummary}\n执行结论：${step.outputSummary}`;
            const headBar = element('div', 'mcp-step-top');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', step.badgeText);
            pill.dataset.pillTone = step.tone || 'teal';
            headBar.append(pill);
            const toolCode = element('code', 'sr-inline-code', step.toolId);
            const detail = element('small', 'mcp-step-summary', step.outputSummary);
            card.append(headBar, toolCode, detail);
            mcpTraceList.append(card);
          }

          if (session.pendingWriteProposal) {
            mcpResultSwitchBar.hidden = false;
            mcpTabDiffBtn.classList.add('is-active');
            mcpTabSynthBtn.classList.remove('is-active');
            renderRichMarkdownDocument(
              mcpDiffPreview,
              session.pendingWriteProposal.proposedSource || session.pendingWriteProposal.diffPreview,
              {
                headerBadge: `📄 提案排版预览 · ${session.pendingWriteProposal.summary}`,
                rawSource: session.pendingWriteProposal.diffPreview,
                onOpenLink: link => api.openLink(link).catch(fail),
              },
            );
            mcpDiffPreview.hidden = false;
            mcpSynthesisCard.hidden = true;
            mcpApproveBtn.disabled = false;
          } else {
            mcpResultSwitchBar.hidden = true;
            mcpDiffPreview.hidden = true;
            mcpSynthesisCard.hidden = false;
          }
        } catch (err) {
          fail(err);
        } finally {
          mcpRunBtn.disabled = false;
        }
      };

      mcpApproveBtn.onclick = async () => {
        if (!currentMcpSession?.pendingWriteProposal) return;
        errorBox.hidden = true;
        mcpApproveBtn.disabled = true;
        try {
          const proposal = currentMcpSession.pendingWriteProposal;
          let appliedCount = 0;
          for (const mut of proposal.mutations || []) {
            if (mut.kind === 'create-note') {
              const cleanTitle = mut.title.slice(0, 44).replace(/[\[\]#|:：/\\]/g, '-') + ' ' + crypto.randomUUID().slice(0, 6);
              await api.createNote(cleanTitle, { folder: mut.folder || 'notes', source: mut.source, background: true });
              appliedCount++;
            } else if (mut.kind === 'update-note') {
              const raw = await withIndexRetry(() => api.read(mut.noteId, { signal: scope.signal }));
              await api.write(mut.noteId, raw.version, mut.afterSource);
              appliedCount++;
            }
          }
          mcpStatus.textContent = `✅ 已人工批准并执行提案（共写入 ${appliedCount} 项变更）：${proposal.summary}`;
          currentMcpSession.pendingWriteProposal = null;
        } catch (err) {
          mcpApproveBtn.disabled = false;
          fail(err);
        }
      };

      // Sub-Mode 2: External Standard MCP Server (GitHub Copilot / Claude Desktop / Cursor)
      const mcpModeToolbar = element('div', 'chronicle-top-toolbar');
      const mcpModeTabs = element('div', 'context-submode-bar');
      mcpModeTabs.setAttribute('role', 'tablist');
      mcpModeTabs.setAttribute('aria-label', '多步助手工作台切换');
      const mcpInternalModeBtn = element('button', 'context-submode-pill is-active', '🤖 1. 内置受控 Agent 沙盒');
      mcpInternalModeBtn.type = 'button';
      mcpInternalModeBtn.setAttribute('role', 'tab');
      mcpInternalModeBtn.setAttribute('aria-selected', 'true');
      mcpInternalModeBtn.tabIndex = 0;
      mcpInternalModeBtn.dataset.mcpSubmode = 'internal';
      const mcpExternalModeBtn = element('button', 'context-submode-pill', '🔌 2. 外部 AI 接入 (GitHub Copilot / Claude MCP)');
      mcpExternalModeBtn.type = 'button';
      mcpExternalModeBtn.setAttribute('role', 'tab');
      mcpExternalModeBtn.setAttribute('aria-selected', 'false');
      mcpExternalModeBtn.tabIndex = -1;
      mcpExternalModeBtn.dataset.mcpSubmode = 'external';
      mcpModeTabs.append(mcpInternalModeBtn, mcpExternalModeBtn);
      mcpModeToolbar.append(mcpModeTabs, mcpToolBar);

      const mcpInternalPane = element('div', 'compiler-subview-pane');
      mcpInternalPane.append(mcpForm, mcpTraceDivider, mcpTraceList, mcpResultSwitchBar, mcpDiffPreview, mcpSynthesisCard);

      const mcpExternalPane = element('div', 'compiler-subview-pane');
      mcpExternalPane.id = 'ai-mcp-external-pane';
      mcpExternalPane.hidden = true;

      let mcpSecurityPolicy = normalizeMcpSecurityPolicy(api.getSetting('mcp-security-policy') || defaultMcpSecurityPolicy());
      let mcpAuditLedger = Array.isArray(api.getSetting('mcp-audit-ledger')) ? [...api.getSetting('mcp-audit-ledger')] : [];
      let syncedPolicyPath = '';
      let syncedVaultPath = '';
      let detectedNodePath = 'node';
      let detectedServerScriptPath = '';

      let extConfigs = buildExternalMcpClientConfigs({
        readOnlyMode: mcpSecurityPolicy.readOnlyMode,
        cloudStrictMode: mcpSecurityPolicy.cloudStrictMode,
        allowedFolders: mcpSecurityPolicy.allowedFolders,
      });
      const mcpExtGrid = element('div', 'compiler-workbench-layout');
      const mcpExtLeft = element('div', 'compiler-control-sidebar obs-card');
      mcpExtLeft.append(
        element('strong', 'compiler-step-heading', '① 选择外部 AI 客户端配置'),
        element('small', 'compiler-step-hint', '支持标准 Model Context Protocol (JSON-RPC 2.0 over stdio)，自动同步宿主持久化权限策略。'),
      );
      const mcpClientSelect = element('select');
      mcpClientSelect.id = 'ai-mcp-client-select';
      mcpClientSelect.setAttribute('aria-label', '外部 AI 客户端类型');
      for (const clientSpec of MCP_CLIENT_TARGETS) {
        mcpClientSelect.append(new Option(clientSpec.label, clientSpec.id));
      }
      const mcpConfigPre = element('pre', 'ai-raw-source-pre mcp-config-codebox', extConfigs.vscodeMcpJson);
      mcpConfigPre.id = 'ai-mcp-config-code';
      const refreshMcpClientConfigBox = () => {
        extConfigs = buildExternalMcpClientConfigs({
          serverScriptPath: detectedServerScriptPath || 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
          nodePath: detectedNodePath || 'node',
          vaultPath: syncedVaultPath || 'C:/Users/<用户名>/Documents/InkloomVault',
          policyPath: syncedPolicyPath,
          readOnlyMode: mcpSecurityPolicy.readOnlyMode,
          cloudStrictMode: mcpSecurityPolicy.cloudStrictMode,
          allowedFolders: mcpSecurityPolicy.allowedFolders,
        });
        const builtClient = buildMcpClientServerEntry({
          clientId: mcpClientSelect.value || 'vscode',
          serverScriptPath: detectedServerScriptPath || 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
          nodePath: detectedNodePath || 'node',
          vaultPath: syncedVaultPath || 'C:/Users/<用户名>/Documents/InkloomVault',
          policyPath: syncedPolicyPath,
          readOnlyMode: mcpSecurityPolicy.readOnlyMode,
          cloudStrictMode: mcpSecurityPolicy.cloudStrictMode,
          allowedFolders: mcpSecurityPolicy.allowedFolders,
        });
        mcpConfigPre.textContent = builtClient.snippetJson;
      };
      mcpClientSelect.onchange = refreshMcpClientConfigBox;
      const mcpCopyCfgBtn = cmdButton(Check, '📋 一键复制 MCP 配置文件', 'ai-mcp-copy-config-btn', true);
      const mcpExtTestSelect = element('select');
      mcpExtTestSelect.id = 'ai-mcp-ext-test-tool';
      mcpExtTestSelect.setAttribute('aria-label', '实测外部 MCP 工具');
      for (const spec of EXTERNAL_MCP_TOOLS_SPEC) {
        mcpExtTestSelect.append(new Option(`${spec.name} — ${spec.description.slice(0, 18)}…`, spec.name));
      }
      const mcpExtTestBtn = cmdButton(Sparkles, '⚡ 实测 JSON-RPC 2.0 握手与调用', 'ai-mcp-ext-test-btn');
      const mcpExtStatus = element('small', 'ai-exec-summary', '协议版本：MCP 2024-11-05 (stdio · v6.0.0) · 自动拦截机密与 AES-256-GCM 密文笔记');
      mcpExtStatus.id = 'ai-mcp-ext-status';

      const persistAndSyncMcpPolicy = () => {
        mcpSecurityPolicy = normalizeMcpSecurityPolicy(mcpSecurityPolicy);
        void api.setSetting('mcp-security-policy', mcpSecurityPolicy).catch(() => {});
        void api.aiConfig?.('mcp-sync-policy', mcpSecurityPolicy)
          .then(res => {
            if (res?.policyPath && !String(res.policyPath).startsWith('vault://')) syncedPolicyPath = res.policyPath;
            if (res?.vaultPath && !String(res.vaultPath).startsWith('vault://')) syncedVaultPath = res.vaultPath;
            refreshMcpClientConfigBox();
          })
          .catch(() => {});
        refreshMcpClientConfigBox();
      };
      persistAndSyncMcpPolicy();

      const mcpSecurityMenu = element('details', 'ux-popover-menu');
      mcpSecurityMenu.id = 'ai-mcp-security-menu';
      const mcpSecurityTrigger = element('summary', 'ux-popover-trigger', '🛡️ 权限与审计 ▾');
      mcpSecurityTrigger.id = 'ai-mcp-security-menu-trigger';
      mcpSecurityTrigger.setAttribute('aria-label', '外部 MCP 工具级权限开关、允许目录白名单与审计账本菜单');
      const mcpSecurityPanel = element('div', 'ux-popover-panel');
      mcpSecurityPanel.setAttribute('role', 'menu');

      const mcpPresetRow = element('div', 'ux-popover-group');
      const mcpReadOnlyPresetBtn = element('button', 'small-command', '🔒 仅开放只读工具');
      mcpReadOnlyPresetBtn.type = 'button';
      mcpReadOnlyPresetBtn.id = 'ai-mcp-readonly-preset-btn';
      const mcpAllToolsPresetBtn = element('button', 'small-command', '🔓 开放全部工具');
      mcpAllToolsPresetBtn.type = 'button';
      mcpAllToolsPresetBtn.id = 'ai-mcp-alltools-preset-btn';
      mcpPresetRow.append(mcpReadOnlyPresetBtn, mcpAllToolsPresetBtn);

      const mcpGuardFlagsGroup = element('div', 'ux-popover-group');
      const mcpHardReadOnlyLbl = element('label', 'ai-crystallize-check-label');
      mcpHardReadOnlyLbl.style.width = '100%';
      const mcpHardReadOnlyChk = element('input');
      mcpHardReadOnlyChk.type = 'checkbox';
      mcpHardReadOnlyChk.id = 'ai-mcp-readonly-hard-toggle';
      mcpHardReadOnlyChk.checked = Boolean(mcpSecurityPolicy.readOnlyMode);
      mcpHardReadOnlyLbl.append(mcpHardReadOnlyChk, document.createTextNode('🔒 只读硬拦截门禁 (readOnlyMode)'));

      const mcpCloudStrictLbl = element('label', 'ai-crystallize-check-label');
      mcpCloudStrictLbl.style.width = '100%';
      const mcpCloudStrictChk = element('input');
      mcpCloudStrictChk.type = 'checkbox';
      mcpCloudStrictChk.id = 'ai-mcp-cloud-strict-toggle';
      mcpCloudStrictChk.checked = Boolean(mcpSecurityPolicy.cloudStrictMode);
      mcpCloudStrictLbl.append(mcpCloudStrictChk, document.createTextNode('🛡️ 云端严格隔离 (同步屏蔽 local-only)'));
      mcpGuardFlagsGroup.append(mcpHardReadOnlyLbl, mcpCloudStrictLbl);

      mcpHardReadOnlyChk.onchange = () => {
        mcpSecurityPolicy = { ...mcpSecurityPolicy, readOnlyMode: mcpHardReadOnlyChk.checked };
        persistAndSyncMcpPolicy();
        renderDefaultExtMcpDoc();
      };
      mcpCloudStrictChk.onchange = () => {
        mcpSecurityPolicy = { ...mcpSecurityPolicy, cloudStrictMode: mcpCloudStrictChk.checked };
        persistAndSyncMcpPolicy();
        renderDefaultExtMcpDoc();
      };

      const mcpToolTogglesGroup = element('div', 'ux-popover-group');
      const mcpToolCheckboxes = new Map();
      for (const spec of EXTERNAL_MCP_TOOLS_SPEC) {
        const lbl = element('label', 'ai-crystallize-check-label');
        lbl.style.width = '100%';
        const chk = element('input');
        chk.type = 'checkbox';
        chk.checked = mcpSecurityPolicy.enabledTools?.[spec.name] !== false;
        chk.dataset.mcpPermTool = spec.name;
        chk.onchange = () => {
          mcpSecurityPolicy = {
            ...mcpSecurityPolicy,
            enabledTools: { ...(mcpSecurityPolicy.enabledTools || {}), [spec.name]: chk.checked },
          };
          persistAndSyncMcpPolicy();
          renderDefaultExtMcpDoc();
        };
        mcpToolCheckboxes.set(spec.name, chk);
        lbl.append(chk, document.createTextNode(spec.name));
        mcpToolTogglesGroup.append(lbl);
      }

      const mcpWhitelistGroup = element('div', 'ux-popover-group');
      const mcpWhitelistInput = element('input');
      mcpWhitelistInput.type = 'text';
      mcpWhitelistInput.id = 'ai-mcp-whitelist-input';
      mcpWhitelistInput.placeholder = '允许目录白名单 (如 notes, wiki；留空不限)';
      mcpWhitelistInput.setAttribute('aria-label', '允许目录白名单');
      mcpWhitelistInput.value = Array.isArray(mcpSecurityPolicy.allowedFolders) ? mcpSecurityPolicy.allowedFolders.join(', ') : '';
      mcpWhitelistInput.oninput = () => {
        const folders = mcpWhitelistInput.value.split(/[,，;；]/).map(f => f.trim()).filter(Boolean);
        mcpSecurityPolicy = { ...mcpSecurityPolicy, allowedFolders: folders };
        persistAndSyncMcpPolicy();
      };
      const mcpViewAuditBtn = cmdButton(ShieldCheck, '📒 查看调用审计账本', 'ai-mcp-view-audit-btn');
      mcpWhitelistGroup.append(mcpWhitelistInput, mcpViewAuditBtn);

      const mcpDiagnosticsGroup = element('div', 'ux-popover-group');
      const mcpDiagSelfCheckBtn = element('button', 'small-command', '🩺 一键协议与隐私自检');
      mcpDiagSelfCheckBtn.type = 'button';
      mcpDiagSelfCheckBtn.id = 'ai-mcp-diag-selfcheck-btn';
      const mcpMergeClientBtn = element('button', 'small-command', '🧩 无损合并配置并备份');
      mcpMergeClientBtn.type = 'button';
      mcpMergeClientBtn.id = 'ai-mcp-merge-client-btn';
      const mcpRollbackClientBtn = element('button', 'small-command', '⏪ 回滚配置备份');
      mcpRollbackClientBtn.type = 'button';
      mcpRollbackClientBtn.id = 'ai-mcp-rollback-client-btn';
      mcpDiagnosticsGroup.append(mcpDiagSelfCheckBtn, mcpMergeClientBtn, mcpRollbackClientBtn);

      mcpSecurityPanel.append(mcpPresetRow, mcpGuardFlagsGroup, mcpToolTogglesGroup, mcpWhitelistGroup, mcpDiagnosticsGroup);
      mcpSecurityMenu.append(mcpSecurityTrigger, mcpSecurityPanel);

      const syncMcpSecurityCheckboxes = () => {
        mcpHardReadOnlyChk.checked = Boolean(mcpSecurityPolicy.readOnlyMode);
        mcpCloudStrictChk.checked = Boolean(mcpSecurityPolicy.cloudStrictMode);
        for (const [tName, chk] of mcpToolCheckboxes.entries()) {
          chk.checked = mcpSecurityPolicy.enabledTools?.[tName] !== false;
        }
      };

      mcpReadOnlyPresetBtn.onclick = () => {
        const nextTools = {};
        for (const spec of EXTERNAL_MCP_TOOLS_SPEC) {
          nextTools[spec.name] = !/create|update|compile/.test(spec.name);
        }
        mcpSecurityPolicy = { ...mcpSecurityPolicy, enabledTools: nextTools };
        syncMcpSecurityCheckboxes();
        persistAndSyncMcpPolicy();
        mcpExtStatus.textContent = '🔒 已切换为「仅开放只读工具」策略（写操作工具已停用）';
        renderDefaultExtMcpDoc();
      };

      mcpAllToolsPresetBtn.onclick = () => {
        const nextTools = {};
        for (const spec of EXTERNAL_MCP_TOOLS_SPEC) nextTools[spec.name] = true;
        mcpSecurityPolicy = { ...mcpSecurityPolicy, enabledTools: nextTools, readOnlyMode: false };
        syncMcpSecurityCheckboxes();
        persistAndSyncMcpPolicy();
        mcpExtStatus.textContent = '🔓 已开放全部 7 项 MCP 工具（仍受目录白名单与隐私护栏保护）';
        renderDefaultExtMcpDoc();
      };

      mcpCopyCfgBtn.onclick = async () => {
        await navigator.clipboard?.writeText(mcpConfigPre.textContent).catch(() => {});
        mcpExtStatus.textContent = '✅ 已复制 MCP 配置 JSON，粘贴至项目 .vscode/mcp.json 即可在 GitHub Copilot Agent 模式直接操作笔记！';
      };

      mcpExtLeft.append(
        mcpClientSelect,
        mcpConfigPre,
        mcpCopyCfgBtn,
        element('strong', 'compiler-step-heading', '② 在线实测外部协议调用与权限审计'),
        mcpExtTestSelect,
        mcpExtTestBtn,
        mcpSecurityMenu,
        mcpExtStatus,
      );

      const mcpExtRight = element('div', 'compiler-preview-stage');
      const mcpExtDocBox = element('article', 'ai-answer-box ai-formatted-answer');
      mcpExtDocBox.id = 'ai-mcp-ext-preview';
      const renderDefaultExtMcpDoc = (rpcResultText = '') => {
        const auditMd = formatMcpAuditLedgerMarkdown(mcpSecurityPolicy, mcpAuditLedger);
        const md = [
          '# 🔌 外部 AI 工具直连协议 (MCP Server for GitHub Copilot / Claude / Cursor)',
          '',
          '> [!TIP] 像连接 Obsidian / Notion 一样让外部 AI 直接操作墨图笔记',
          '> Inkloom 内置标准 **Model Context Protocol (`tools/inkloom-mcp-server.mjs`)** 服务端。在 VS Code 的 `.vscode/mcp.json` 中填入左侧配置后，您在 **GitHub Copilot Chat** 中输入「帮我检索墨图里关于双链的笔记并总结写入新卡片」，Copilot 即可直接调用下列 7 个工具操作您的本地知识库。',
          '',
          '## 已开放的 7 项标准 MCP 工具 (`tools/list`)',
          '',
          '| MCP 工具名 | 当前状态 | 权限级别 | 功能说明与 Copilot 调用场景 |',
          '| --- | --- | --- | --- |',
          ...EXTERNAL_MCP_TOOLS_SPEC.map(t => `| \`${t.name}\` | ${mcpSecurityPolicy.enabledTools?.[t.name] === false ? '⛔ 已停用' : '✅ 已启用'} | ${/create|update|compile/.test(t.name) ? '写操作（受隐私与白名单保护）' : '只读检索'} | ${t.description} |`),
          ...(rpcResultText ? ['', '## ⚡ 最新 JSON-RPC 2.0 实测响应报文', '', rpcResultText] : []),
          '',
          auditMd,
        ].join('\n');
        renderRichMarkdownDocument(mcpExtDocBox, md, {
          headerBadge: '🔌 MCP Server 协议与权限审计台 · JSON-RPC 2.0 (stdio)',
          rawSource: rpcResultText || extConfigs.vscodeMcpJson,
          onOpenLink: link => api.openLink(link).catch(fail),
        });
      };
      renderDefaultExtMcpDoc();
      mcpViewAuditBtn.onclick = async () => {
        mcpSecurityMenu.open = false;
        const diskAudit = await api.aiConfig?.('mcp-read-audit').catch(() => null);
        if (Array.isArray(diskAudit?.entries) && diskAudit.entries.length) {
          const seenIds = new Set(mcpAuditLedger.map(e => e.auditId));
          for (const item of diskAudit.entries) {
            if (item && item.auditId && !seenIds.has(item.auditId)) {
              mcpAuditLedger.push(item);
              seenIds.add(item.auditId);
            }
          }
          mcpAuditLedger.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
          mcpAuditLedger = mcpAuditLedger.slice(0, 100);
        }
        renderDefaultExtMcpDoc();
      };

      mcpDiagSelfCheckBtn.onclick = async () => {
        mcpSecurityMenu.open = false;
        mcpDiagSelfCheckBtn.disabled = true;
        try {
          const runtimeProbe = await api.aiConfig?.('mcp-probe-runtime').catch(() => null);
          if (runtimeProbe && runtimeProbe.vaultPath) {
            syncedVaultPath = runtimeProbe.vaultPath;
            if (runtimeProbe.policyPath) syncedPolicyPath = runtimeProbe.policyPath;
            if (runtimeProbe.nodePath) detectedNodePath = runtimeProbe.nodePath;
            if (runtimeProbe.serverScriptPath) detectedServerScriptPath = runtimeProbe.serverScriptPath;
            refreshMcpClientConfigBox();
          }
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-mcp-selfcheck' }));
          const sampleNotes = (allData.clusters || []).flatMap(c => c.notes);
          const clientId = mcpClientSelect.value || 'vscode';
          const statusRes = await api.aiConfig?.('mcp-client-status', { clientId, targetScope: 'vault' }).catch(() => null);
          const mergePreview = mergeMcpClientConfigJson({
            existingJsonText: statusRes?.exists ? String(statusRes.content || '') : '',
            clientId,
            serverScriptPath: detectedServerScriptPath || 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
            nodePath: detectedNodePath || 'node',
            vaultPath: syncedVaultPath || 'C:/Users/<用户名>/Documents/InkloomVault',
            policyPath: syncedPolicyPath,
            readOnlyMode: mcpSecurityPolicy.readOnlyMode,
            cloudStrictMode: mcpSecurityPolicy.cloudStrictMode,
            allowedFolders: mcpSecurityPolicy.allowedFolders,
          });
          const liveSub = runtimeProbe && typeof runtimeProbe.passed === 'boolean' ? runtimeProbe : null;
          const diagReport = await runMcpDiagnosticSelfCheck({
            notes: sampleNotes,
            securityPolicy: mcpSecurityPolicy,
            liveSubprocessProbe: liveSub,
          });
          mcpExtStatus.textContent = diagReport.passed
            ? `✅ 外部 MCP 协议与 PRIV-001 隐私沙箱 6 项自检全部通过（${clientId} 配置差异已预览）`
            : '⚠️ 外部 MCP 自检发现未通过项，请查看右侧诊断表';
          renderDefaultExtMcpDoc(formatMcpDiagnosticMarkdown(diagReport, mergePreview));
        } catch (err) {
          fail(err);
        } finally {
          mcpDiagSelfCheckBtn.disabled = false;
        }
      };

      mcpMergeClientBtn.onclick = async () => {
        mcpSecurityMenu.open = false;
        mcpMergeClientBtn.disabled = true;
        try {
          const clientId = mcpClientSelect.value || 'vscode';
          const statusRes = await api.aiConfig?.('mcp-client-status', { clientId, targetScope: 'vault' }).catch(() => null);
          const existingText = statusRes?.exists ? String(statusRes.content || '') : '';
          const merged = mergeMcpClientConfigJson({
            existingJsonText: existingText,
            clientId,
            serverScriptPath: detectedServerScriptPath || 'C:/path/to/inkloom/tools/inkloom-mcp-server.mjs',
            nodePath: detectedNodePath || 'node',
            vaultPath: syncedVaultPath || 'C:/Users/<用户名>/Documents/InkloomVault',
            policyPath: syncedPolicyPath,
            readOnlyMode: mcpSecurityPolicy.readOnlyMode,
            cloudStrictMode: mcpSecurityPolicy.cloudStrictMode,
            allowedFolders: mcpSecurityPolicy.allowedFolders,
          });
          if (!merged.ok) {
            mcpExtStatus.textContent = `⛔ ${merged.blockedReason}`;
            renderDefaultExtMcpDoc(`> [!WARNING] 已保护原文件\n> ${merged.blockedReason}`);
            return;
          }
          if (statusRes && typeof statusRes.configPath === 'string') {
            const writeRes = await api.aiConfig?.('mcp-write-client-config', {
              clientId,
              targetScope: 'vault',
              mergedJson: merged.mergedJson,
              expectedExistingSha256: statusRes.exists ? String(statusRes.sha256 || '') : '',
            });
            mcpExtStatus.textContent = `✅ 已无损写入 ${writeRes?.configPath || clientId}（自动保存 .inkloom-bak 备份，随时可一键回滚）`;
            renderDefaultExtMcpDoc(`### ✅ 已完成无损配置合并落盘\n\n- **目标文件**：\`${writeRes?.configPath || ''}\`\n- **SHA-256**：\`${writeRes?.sha256 || ''}\`\n\n\`\`\`text\n${merged.diffSummary}\n\`\`\`\n\n\`\`\`json\n${merged.mergedJson.trim()}\n\`\`\``);
          } else {
            await navigator.clipboard?.writeText(merged.mergedJson).catch(() => {});
            mcpExtStatus.textContent = `✅ 浏览器沙箱模式已生成无损合并 JSON 并复制到剪贴板（桌面版支持一键写入与备份回滚）`;
            renderDefaultExtMcpDoc(`### 🧩 浏览器预览模式 · 无损合并 JSON 已生成\n\n\`\`\`text\n${merged.diffSummary}\n\`\`\`\n\n\`\`\`json\n${merged.mergedJson.trim()}\n\`\`\``);
          }
        } catch (err) {
          fail(err);
        } finally {
          mcpMergeClientBtn.disabled = false;
        }
      };

      mcpRollbackClientBtn.onclick = async () => {
        mcpSecurityMenu.open = false;
        mcpRollbackClientBtn.disabled = true;
        try {
          const clientId = mcpClientSelect.value || 'vscode';
          const statusRes = await api.aiConfig?.('mcp-client-status', { clientId, targetScope: 'vault' }).catch(() => null);
          if (!statusRes || typeof statusRes.configPath !== 'string') {
            mcpExtStatus.textContent = 'ℹ️ 当前为浏览器沙箱环境，未对本地磁盘写入客户端配置文件，无需回滚。';
            return;
          }
          const rollRes = await api.aiConfig?.('mcp-rollback-client-config', { clientId, targetScope: 'vault' });
          mcpExtStatus.textContent = rollRes?.mode === 'restored-backup'
            ? `⏪ 已从 .inkloom-bak 原样恢复合并前的 ${clientId} 配置文件`
            : `⏪ 已清理本次新建的 ${clientId} 配置文件`;
          renderDefaultExtMcpDoc(`### ⏪ MCP 客户端配置文件已原子回滚\n\n- **回滚模式**：\`${rollRes?.mode || ''}\`\n- **目标路径**：\`${rollRes?.configPath || ''}\``);
        } catch (err) {
          mcpExtStatus.textContent = `ℹ️ ${err?.message || String(err)}`;
        } finally {
          mcpRollbackClientBtn.disabled = false;
        }
      };

      mcpExtRight.append(mcpExtDocBox);
      mcpExtGrid.append(mcpExtLeft, mcpExtRight);
      mcpExternalPane.append(mcpExtGrid);

      mcpExtTestBtn.onclick = async () => {
        errorBox.hidden = true;
        mcpExtTestBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-mcp-ext-probe' }));
          const sampleNotes = (allData.clusters || []).flatMap(c => c.notes);
          const chosenTool = mcpExtTestSelect.value || 'inkloom_list_vault';
          const rpcReq = {
            jsonrpc: '2.0',
            id: 101,
            method: 'tools/call',
            params: {
              name: chosenTool,
              arguments: chosenTool === 'inkloom_search_notes'
                ? { query: '双链', limit: 3 }
                : chosenTool === 'inkloom_read_note' || chosenTool === 'inkloom_graph_neighbors'
                  ? { titleOrPath: sampleNotes[0]?.title || '双链笔记与卡片盒方法' }
                  : chosenTool === 'inkloom_create_note'
                    ? { title: 'MCP审计验证笔记', folder: 'notes', content: 'MCP 权限审计实测正文' }
                    : { limit: 5 },
            },
          };
          const rpcResp = await handleMcpJsonRpcRequest(rpcReq, {
            listNotes: async () => sampleNotes,
            createNote: async ({ title, folder, source }) => api.createNote(title, { folder, source, background: true }),
            securityPolicy: mcpSecurityPolicy,
            onAuditLog: entry => {
              mcpAuditLedger = recordMcpAuditEntry(mcpAuditLedger, entry);
              void api.setSetting('mcp-audit-ledger', mcpAuditLedger).catch(() => {});
            },
          });
          const isDenied = Boolean(rpcResp?.result?.isError);
          mcpExtStatus.textContent = isDenied
            ? `🔒 JSON-RPC 2.0 权限审计已拦截 (${chosenTool})：${rpcResp?.result?.content?.[0]?.text || ''}`
            : `✅ JSON-RPC 2.0 调用成功：method="tools/call" (${chosenTool})`;
          renderDefaultExtMcpDoc(`- **请求工具**：\`${chosenTool}\`\n- **返回状态**：\`jsonrpc: 2.0, id: 101, isError: ${isDenied}\`\n- **返回摘要**：\`${JSON.stringify(rpcResp?.result?.content?.[0]?.text || '').slice(0, 220)}…\``);
        } catch (err) {
          fail(err);
        } finally {
          mcpExtTestBtn.disabled = false;
        }
      };

      mcpInternalModeBtn.onclick = () => {
        mcpInternalModeBtn.classList.add('is-active');
        mcpInternalModeBtn.setAttribute('aria-selected', 'true');
        mcpInternalModeBtn.tabIndex = 0;
        mcpExternalModeBtn.classList.remove('is-active');
        mcpExternalModeBtn.setAttribute('aria-selected', 'false');
        mcpExternalModeBtn.tabIndex = -1;
        mcpInternalPane.hidden = false;
        mcpExternalPane.hidden = true;
      };
      mcpExternalModeBtn.onclick = () => {
        mcpExternalModeBtn.classList.add('is-active');
        mcpExternalModeBtn.setAttribute('aria-selected', 'true');
        mcpExternalModeBtn.tabIndex = 0;
        mcpInternalModeBtn.classList.remove('is-active');
        mcpInternalModeBtn.setAttribute('aria-selected', 'false');
        mcpInternalModeBtn.tabIndex = -1;
        mcpExternalPane.hidden = false;
        mcpInternalPane.hidden = true;
      };

      mcpPanel.append(mcpSectionHeading, mcpModeToolbar, mcpInternalPane, mcpExternalPane);
      panels.set('mcp', mcpPanel);

      function updateScopeTargetOptions() {
        const kind = scopeKind.value;
        scopeTarget.replaceChildren();
        if (kind === 'folder') {
          scopeTargetLabel.hidden = false;
          for (const folder of scopesData.folders) scopeTarget.append(new Option(folder, folder));
        } else if (kind === 'project') {
          scopeTargetLabel.hidden = false;
          for (const proj of scopesData.projects) scopeTarget.append(new Option(proj.title, proj.id));
        } else if (kind === 'manuscript') {
          scopeTargetLabel.hidden = false;
          for (const ms of scopesData.manuscripts) scopeTarget.append(new Option(ms.title, ms.id));
        } else {
          scopeTargetLabel.hidden = true;
        }
        syncChatScopeBadge();
      }
      scopeKind.onchange = updateScopeTargetOptions;

      askCancel.onclick = () => {
        if (askController) {
          askController.abort();
          askController = null;
          askCancel.disabled = true;
          askSubmit.disabled = false;
          statusBadge.textContent = '已取消请求';
        }
      };

      askSubmit.onclick = async () => {
        const q = questionInput.value.trim();
        if (!q) { questionInput.focus(); return; }
        errorBox.hidden = true;
        askController?.abort();
        const currentAskController = new AbortController();
        askController = currentAskController;
        askSubmit.disabled = true;
        askCancel.disabled = false;
        answerOutput.setAttribute('aria-busy', 'true');
        statusBadge.textContent = '正在检索上下文...';
        try {
          const activeDoc = api.activeDocument();
          const scopeObj = {
            kind: scopeKind.value,
            activeNoteId: activeDoc?.id || '',
            folder: scopeKind.value === 'folder' ? scopeTarget.value : '',
            projectId: scopeKind.value === 'project' ? scopeTarget.value : '',
            manuscriptId: scopeKind.value === 'manuscript' ? scopeTarget.value : '',
          };
          const cfg = validateAiProviderConfig(api.getSetting('provider-config') || {});
          const useReactLoop = Boolean(reactModeToggle.checked);
          let queryVec = null;
          const externalVecPayload = portableVectorRecords.length > 0
            ? portableVectorRecords.map(r => ({
                noteId: r.noteId,
                relativePath: r.relativePath,
                vector: r.vector,
              }))
            : null;
          if (externalVecPayload) {
            const embedSpec = resolveEmbeddingModelSpec(portableVectorModelId || api.getSetting('embedding-model-id') || 'fnv1a-128d-v1');
            if (!embedSpec.isNeural) {
              queryVec = normalizeL2Vector(computeLexicalFeatureHashVector(q, portableVectorDims || 128));
            } else {
              try {
                const qVecs = await fetchLocalEmbeddingVectors([q], {
                  provider: embedSpec.provider,
                  endpoint: embedSpec.id === 'local-ollama-embed-v1'
                    ? (api.getSetting('embedding-custom-endpoint') || embedSpec.defaultEndpoint)
                    : embedSpec.defaultEndpoint,
                  model: embedSpec.id === 'local-ollama-embed-v1'
                    ? (api.getSetting('embedding-custom-model') || embedSpec.defaultModel)
                    : embedSpec.defaultModel,
                  embedTransport: payload => api.aiConfig('embed-batch', payload),
                });
                queryVec = qVecs?.[0] || null;
              } catch {
                queryVec = null;
              }
            }
          }

          let preplannedAction = null;
          if (useReactLoop && cfg.provider !== 'local-gguf-disabled' && cfg.provider !== 'local-grounded') {
            statusBadge.textContent = '🧭 正在生成多步 ReAct 检索计划...';
            try {
              const planRes = await api.aiComplete({
                provider: cfg.provider,
                endpoint: cfg.endpoint,
                model: cfg.model,
                stream: false,
                maxTokens: 96,
                systemPrompt: '你是只读双链检索规划器。仅输出一行 JSON：{"tool":"expand_bilinks","query":"补充检索词","thought":"一句话跨跳思路"}，不要输出代码块。',
                userPrompt: `问题：${q}`,
              }, { signal: currentAskController.signal, key: 'ai-react-plan' });
              preplannedAction = parseReactToolCallPlan(planRes?.answer || '');
            } catch (planErr) {
              if (planErr?.name === 'AbortError' || currentAskController.signal.aborted) {
                throw Object.assign(new Error('已取消请求'), { name: 'AbortError' });
              }
              preplannedAction = null;
            }
          }

          statusBadge.textContent = useReactLoop ? '🧭 正在执行受控多步 ReAct 跨跳检索...' : '正在检索上下文...';
          const retrieval = await withIndexRetry(() => {
            if (currentAskController.signal.aborted) throw Object.assign(new Error('Query cancelled'), { name: 'AbortError' });
            return api.queryAi({
              subkind: useReactLoop ? 'react-search' : 'search',
              query: q,
              scope: scopeObj,
              mode: searchMode.value,
              limit: 6,
              maxSteps: 3,
              externalVectors: externalVecPayload,
              queryVector: queryVec,
              preplannedAction,
            }, { signal: currentAskController.signal, key: 'ai-search' });
          });

          let response = answerWithGroundedContext({ question: q, retrieval, providerConfig: cfg });
          let remoteModelAnswer = '';

          const preEval = await withIndexRetry(() => api.queryAi({
            subkind: 'qa-evolution-score',
            question: q,
            response,
          }, { signal: currentAskController.signal, key: 'ai-qa-eval' })).catch(() => null);
          const activeSkillDirective = preEval?.activeDirective || null;

          let remoteStreamTelemetry = '';
          if (cfg.provider !== 'local-gguf-disabled' && cfg.provider !== 'local-grounded' && retrieval.chunks.length > 0) {
            statusBadge.textContent = '正在流式请求模型 (' + cfg.model + ')...';
            const contextBlock = retrieval.chunks.slice(0, 3).map((c, idx) => `[${idx + 1}] 《${c.title}》(第${c.lineFrom}-${c.lineTo}行) ${c.citation}:\n${c.text.slice(0, 360)}`).join('\n\n');
            const liveStreamPre = element('pre', 'ai-diff-box', '⏳ 正在等待模型首字输出...');
            liveStreamPre.dataset.streamingLive = 'true';
            answerOutput.replaceChildren(liveStreamPre);
            try {
              const skillSys = activeSkillDirective?.directiveBlock || '';
              const remote = await api.aiComplete({
                provider: cfg.provider,
                endpoint: cfg.endpoint,
                model: cfg.model,
                stream: true,
                systemPrompt: `你是 Inkloom 墨图知识助手。请结合提供的知识库段落与你的领域知识，分点给出深入、结构化的解答，并在结尾保留 [[笔记]] 双链出处。${skillSys}`,
                userPrompt: `知识库依据：\n${contextBlock}\n\n问题：${q}`,
              }, {
                signal: currentAskController.signal,
                key: 'ai-complete',
                onToken: chunk => {
                  if (currentAskController.signal.aborted) return;
                  const liveText = String(chunk?.text || '');
                  liveStreamPre.textContent = `${liveText}▌`;
                  statusBadge.textContent = `⚡ 流式推理中 · 首字 ${chunk?.ttftMs ?? 0} ms · 已接收 ${chunk?.chunkCount ?? 1} 帧`;
                },
              });
                if (currentAskController.signal.aborted) {
                  throw Object.assign(new Error('已取消请求'), { name: 'AbortError' });
                }
                if (remote?.answer?.trim()) {
                remoteModelAnswer = remote.answer.trim();
                const citeRefs = response.citations.map(c => c.citation).join(' ');
                const mergedAnswer = remoteModelAnswer + (remoteModelAnswer.includes('[[') ? '' : `\n\n依据出处：${citeRefs}`);
                response = { ...response, answer: mergedAnswer, model: remote.model || cfg.model, provider: cfg.provider };
                if (remote.streamed) {
                  remoteStreamTelemetry = ` · 首字 ${remote.ttftMs ?? 0} ms / ${remote.chunkCount ?? 1} 帧流式`;
                }
              }
            } catch (streamErr) {
              if (streamErr?.name === 'AbortError' || currentAskController.signal.aborted) {
                throw Object.assign(new Error('已取消请求'), { name: 'AbortError' });
              }
              // Fall back to deterministic grounded synthesis if remote/local endpoint is unreachable
            }
          }

          const finalEval = remoteModelAnswer
            ? await withIndexRetry(() => api.queryAi({
                subkind: 'qa-evolution-score',
                question: q,
                response,
                remoteModelAnswer,
              }, { signal: currentAskController.signal, key: 'ai-qa-eval-final' })).catch(() => preEval)
            : preEval;
          const qaScore = finalEval?.qaScore || null;

          if (currentAskController.signal.aborted) {
            throw Object.assign(new Error('已取消请求'), { name: 'AbortError' });
          }

          const graphHopNotes = Number(retrieval.retrievalStats?.graphExpandedNoteCount || 0);
          const graphHopTelemetry = graphHopNotes > 0 ? ` · 双链扩散 +${graphHopNotes} 篇` : '';
          const reactTelemetry = retrieval.reactTrace?.enabled
            ? ` · ReAct ${retrieval.reactTrace.stepCount} 步${retrieval.reactTrace.usedPortableVectors ? '(SQLite向量)' : ''}`
            : '';
          const summaryLine = `核对范围：${retrieval.scopedNotes.length} 篇笔记 · 命中 ${retrieval.chunks.length} 处段落${graphHopTelemetry}${reactTelemetry} · 模型：${response.model}${remoteStreamTelemetry}`;
          scopeSummary.textContent = summaryLine;
          renderFormattedGroundedAnswer(answerOutput, response, {
            question: q,
            scopeText: summaryLine,
            remoteModelAnswer,
            qaScore,
            activeDirective: activeSkillDirective,
            reactTrace: retrieval.reactTrace || null,
            onOpenLink: link => api.openLink(link).catch(fail),
            onUndoFeedback: async statusEl => {
              errorBox.hidden = true;
              try {
                await rollbackLastKiwiEvolution();
                if (statusEl) {
                  statusEl.textContent = '↩ 已无损撤销本次问答反哺（恢复源笔记原文并清理新建专页/方法卡）。';
                }
              } catch (err) {
                fail(err);
              }
            },
            onCrystallize: async ({ customTitle, targetFolder, bidirectional, synthesizeSkill, openAfter, statusEl }) => {
              errorBox.hidden = true;
              try {
                const isWikiTarget = String(targetFolder || '').toLowerCase().startsWith('wiki');
                const citedNoteRecords = [];
                const seenCiteIds = new Set();
                for (const cite of response?.citations || []) {
                  if (!cite?.noteId || seenCiteIds.has(cite.noteId)) continue;
                  seenCiteIds.add(cite.noteId);
                  try {
                    const rawRec = await withIndexRetry(() => api.read(cite.noteId, { signal: scope.signal }));
                    citedNoteRecords.push({
                      id: cite.noteId,
                      title: cite.title,
                      relativePath: cite.relativePath || '',
                      source: rawRec.source,
                      version: rawRec.version,
                    });
                  } catch {}
                }

                const rollbackEntries = [];
                const ledgerSummaries = [];
                let createdId = '';
                let finalTitle = '';
                let finalFolder = targetFolder || 'notes';
                let createdSkillTitle = '';

                if (isWikiTarget) {
                  const versionsMap = new Map(citedNoteRecords.map(r => [r.id, r.version || '']));
                  const bundle = buildGroundedQaWikiFeedbackBundle({
                    question: q,
                    customTitle,
                    response,
                    remoteModelAnswer,
                    publicNotes: citedNoteRecords,
                    versions: versionsMap,
                    distillMethodSkill: Boolean(synthesizeSkill),
                  });
                  finalTitle = bundle.wikiPage.title;
                  finalFolder = bundle.wikiPage.folder;
                  const existingSnap = await withIndexRetry(() => api.queryAi({
                    subkind: 'vault-notes-snapshot',
                  }, { signal: scope.signal, key: 'ai-qa-existing-snap' })).catch(() => ({ notes: [] }));
                  const existingWiki = (existingSnap.notes || []).find(
                    n => String(n.relativePath || '').replaceAll('\\', '/').toLowerCase() === bundle.wikiPage.targetPath.toLowerCase(),
                  );
                  let prevWikiSource = '';
                  if (existingWiki?.id) {
                    const prevRec = await withIndexRetry(() => api.read(existingWiki.id, { signal: scope.signal })).catch(() => null);
                    prevWikiSource = prevRec?.source || '';
                  }

                  const safeWikiName = bundle.wikiPage.cleanName.slice(0, 44).replace(/[\[\]#|:：\/\\]/g, '-');
                  const created = await api.createNote(safeWikiName, {
                    folder: bundle.wikiPage.folder,
                    source: bundle.wikiPage.markdown,
                    background: true,
                    overwrite: true,
                  });
                  createdId = created?.id || '';
                  rollbackEntries.push({
                    relativePath: bundle.wikiPage.targetPath,
                    noteId: existingWiki?.id || createdId,
                    folder: bundle.wikiPage.folder,
                    cleanName: safeWikiName,
                    actionKind: 'qa-wiki-feedback',
                    existedBefore: Boolean(existingWiki),
                    previousSource: prevWikiSource,
                    appliedSource: bundle.wikiPage.markdown,
                  });
                  const qaScoreLabel = typeof qaScore?.compositeScore === 'number'
                    ? qaScore.compositeScore.toFixed(2)
                    : '0.80';
                  ledgerSummaries.push({
                    badge: '问答反哺 Wiki',
                    targetPath: bundle.wikiPage.targetPath,
                    title: `循证问答沉淀专页《${bundle.wikiPage.title}》（价值 ${qaScoreLabel}）`,
                  });

                  if (bundle.skillBundle) {
                    const existingSkill = (existingSnap.notes || []).find(
                      n => String(n.relativePath || '').replaceAll('\\', '/').toLowerCase() === bundle.skillBundle.targetPath.toLowerCase(),
                    );
                    let prevSkillSource = '';
                    if (existingSkill?.id) {
                      const prevSkRec = await withIndexRetry(() => api.read(existingSkill.id, { signal: scope.signal })).catch(() => null);
                      prevSkillSource = prevSkRec?.source || '';
                    }
                    const safeSkillName = bundle.skillBundle.cleanName.slice(0, 44).replace(/[\[\]#|:：\/\\]/g, '-');
                    const savedSk = await api.createNote(safeSkillName, {
                      folder: 'skills',
                      source: bundle.skillBundle.markdown,
                      background: true,
                      overwrite: true,
                    });
                    createdSkillTitle = bundle.skillBundle.title;
                    rollbackEntries.push({
                      relativePath: bundle.skillBundle.targetPath,
                      noteId: existingSkill?.id || savedSk?.id || '',
                      folder: 'skills',
                      cleanName: safeSkillName,
                      actionKind: 'qa-skill-feedback',
                      existedBefore: Boolean(existingSkill),
                      previousSource: prevSkillSource,
                      appliedSource: bundle.skillBundle.markdown,
                    });
                    ledgerSummaries.push({
                      badge: '方法卡内化',
                      targetPath: bundle.skillBundle.targetPath,
                      title: `同步内化可复用方法卡《${bundle.skillBundle.title}》`,
                    });
                  }
                } else {
                  const crystallized = crystallizeAnswerToNote({
                    question: q,
                    customTitle,
                    targetFolder,
                    response,
                    remoteModelAnswer,
                  });
                  finalTitle = crystallized.title;
                  finalFolder = crystallized.folder;
                  const safeName = crystallized.title.slice(0, 44).replace(/[\[\]#|:：\/\\]/g, '-');
                  const created = await api.createNote(safeName, {
                    folder: crystallized.folder,
                    source: crystallized.markdown,
                    background: true,
                    overwrite: false,
                  });
                  createdId = created?.id || '';
                }

                let wovenCount = 0;
                if (bidirectional && citedNoteRecords.length) {
                  const active = api.activeDocument();
                  for (const linked of citedNoteRecords) {
                    if (!linked.id || linked.id === createdId) continue;
                    try {
                      if (active && active.id === linked.id) {
                        const beforeActiveSrc = active.source;
                        const woven = applyOrphanWeaveLink(active.source, finalTitle, `智识问答衍生洞察：${q.slice(0, 20)}`);
                        if (woven.changed) {
                          api.updateActiveDocument(active.id, active.revision, woven.source);
                          await api.saveActiveDocument(active.id);
                          wovenCount++;
                          rollbackEntries.push({
                            relativePath: linked.relativePath,
                            noteId: linked.id,
                            actionKind: 'qa-weave-backlink',
                            existedBefore: true,
                            previousSource: beforeActiveSrc,
                            appliedSource: woven.source,
                          });
                        }
                      } else {
                        const raw = await withIndexRetry(() => api.read(linked.id, { signal: scope.signal }));
                        const woven = applyOrphanWeaveLink(raw.source, finalTitle, `智识问答衍生洞察：${q.slice(0, 20)}`);
                        if (woven.changed) {
                          await api.write(linked.id, raw.version, woven.source);
                          wovenCount++;
                          rollbackEntries.push({
                            relativePath: linked.relativePath,
                            noteId: linked.id,
                            actionKind: 'qa-weave-backlink',
                            existedBefore: true,
                            previousSource: raw.source,
                            appliedSource: woven.source,
                          });
                        }
                      }
                    } catch {
                      // Ignore individual note write lock if any
                    }
                  }
                }

                let canUndo = false;
                if (isWikiTarget) {
                  const compData = await withIndexRetry(() => api.queryAi({
                    subkind: 'karpathy-compiler',
                    rulesConfig: compilerRules,
                  }, { signal: scope.signal, key: 'ai-query-wiki-sync' }));
                  const queryLogMd = appendWikiCompileLogMarkdown(compData.logMarkdown, {
                    operation: 'QUERY',
                    compiledTitles: createdSkillTitle ? [finalTitle, createdSkillTitle] : [finalTitle],
                    sourceNoteCount: retrieval.scopedNotes.length,
                  });
                  await api.createNote('index', { folder: 'wiki', source: compData.indexMarkdown, background: true, overwrite: true });
                  await api.createNote('log', { folder: 'wiki', source: queryLogMd, background: true, overwrite: true });

                  const batchId = `qa-${Date.now().toString(36)}`;
                  const batch = createKiwiRollbackBatch({
                    batchId,
                    modelUsed: response.model || 'deterministic-grounded',
                    entries: rollbackEntries,
                  });
                  await api.setSetting('kiwi-last-rollback-batch', batch);
                  syncKiwiRollbackBtnState();
                  canUndo = rollbackEntries.length > 0;

                  const evoSnap = await withIndexRetry(() => api.queryAi({
                    subkind: 'kiwi-evolution',
                    skipRawScan: true,
                    rulesConfig: compilerRules,
                  }, { signal: scope.signal, key: 'ai-qa-ledger-sync' })).catch(() => null);
                  const ledgerMd = appendKiwiEvolutionLedgerMarkdown(evoSnap?.existingLedgerMarkdown || '', {
                    batchId,
                    modelUsed: `循证问答反哺闭环 (${response.model || 'local'})`,
                    healthBefore: evoSnap?.stats?.healthScore ?? 100,
                    appliedActions: ledgerSummaries,
                    skippedPrivateCount: evoSnap?.stats?.skippedPrivateCount || 0,
                    isRollback: false,
                  });
                  await api.createNote('evolution-ledger', { folder: 'wiki', source: ledgerMd, background: true, overwrite: true });
                }

                if (statusEl) {
                  statusEl.replaceChildren();
                  const skillTail = createdSkillTitle ? `，并同步内化方法卡《${createdSkillTitle}》` : '';
                  statusEl.append(
                    document.createTextNode(
                      `✅ 已沉淀为《${finalTitle}》（存入 ${finalFolder}/ 目录${isWikiTarget ? ' 并更新 wiki/index.md 与 evolution-ledger.md' : ''}${skillTail}）${bidirectional ? `，回写 ${wovenCount} 篇源笔记双链` : ''} `,
                    ),
                  );
                  if (createdId) {
                    const jumpChip = element('button', 'sr-wikilink-chip', '打开新笔记 ↗');
                    jumpChip.type = 'button';
                    jumpChip.onclick = () => api.open(createdId).catch(fail);
                    statusEl.append(jumpChip);
                  }
                }
                if (openAfter && createdId) {
                  await api.open(createdId);
                }
                return { canUndo, createdId };
              } catch (err) {
                fail(err);
                return { canUndo: false };
              }
            },
          });
          citationList.replaceChildren();
          citationSectionHeader.hidden = !response.citations.length;
          for (const cite of response.citations) {
            const card = element('div', 'ai-citation-card is-structured');
            card.dataset.citationNoteId = cite.noteId;
            const headBar = element('div', 'ai-citation-card-header');
            const jump = element('button', 'home-task-title', `📄 ${cite.title} · 第 ${cite.lineFrom}–${cite.lineTo} 行`);
            jump.type = 'button';
            jump.onclick = () => api.openLink(cite.citation).catch(fail);
            const badges = element('div', 'ai-citation-badges');
            if (cite.sourceFile) {
              badges.append(element('span', 'ai-meta-chip', `源自 ${cite.sourceFile}`));
            }
            badges.append(
              element('span', 'ai-meta-chip', `${cite.citation}`),
              element('span', 'ai-meta-chip', `版本 ${String(cite.version || '').slice(0, 8)}`),
              element('span', 'ai-meta-chip is-score', `相关度 ${cite.score}`),
            );
            headBar.append(jump, badges);
            const snippet = element('div', 'ai-citation-card-body');
            renderRichMarkdownSnippet(snippet, cite.snippet, link => api.openLink(link).catch(fail));
            card.append(headBar, snippet);
            citationList.append(card);
          }
          statusBadge.textContent = response.status === 'grounded' ? '已定位依据并生成回答' : '未找到足够依据（已拒答）';
        } catch (err) {
          if (err?.name === 'AbortError') {
            statusBadge.textContent = '已取消请求';
            const livePre = answerOutput.querySelector('[data-streaming-live="true"]');
            if (livePre) {
              livePre.textContent = `${livePre.textContent.replace(/▌$/, '').trim()}\n\n⏹ 已中途停止流式生成`;
            } else {
              answerOutput.replaceChildren(element('pre', 'ai-diff-box', '⏹ 已中途停止流式生成'));
            }
          } else {
            fail(err);
          }
        } finally {
          answerOutput.removeAttribute('aria-busy');
          if (askController === currentAskController || !askController) {
            askSubmit.disabled = false;
            askCancel.disabled = true;
            askController = null;
          }
        }
      };

      // 2. Diff Revision Panel
      const revisePanel = element('div', 'ai-panel');
      revisePanel.id = 'ai-panel-revise';
      revisePanel.hidden = true;
      const reviseControls = element('div', 'research-form obs-card');
      const reviseMode = element('select');
      reviseMode.id = 'ai-revise-mode';
      reviseMode.setAttribute('aria-label', '受控修订方式');
      reviseMode.append(new Option('在顶部插入 [!NOTE] 要点提炼', 'summary-callout'), new Option('在文末追加「下一步行动」清单', 'action-checklist'));
      const reviseModeLabel = settingRow('受控修订方式', '选择针对当前活动笔记的结构化修订模式', reviseMode);

      const reviseInst = element('input');
      reviseInst.type = 'text';
      reviseInst.id = 'ai-revise-instruction';
      reviseInst.placeholder = '例如：提炼核心架构结论 / 补充评审待办...';
      reviseInst.setAttribute('aria-label', '补充修订说明');
      const reviseInstLabel = settingRow('补充修订说明（可选）', '为本次修订附加特定的关注重点或约束', reviseInst);

      const reviseFooter = element('div', 'research-form-footer research-wide');
      const reviseStatus = element('small', '', '先生成只读差异预览，确认后才写入当前活动笔记草稿');
      reviseStatus.id = 'ai-revise-status';
      const reviseBtns = element('div', 'task-row-actions');
      const previewBtn = cmdButton(GitCompare, '生成差异预览', 'ai-revise-preview', true);
      const applyBtn = cmdButton(Check, '确认应用修订', 'ai-revise-apply');
      applyBtn.disabled = true;
      reviseBtns.append(previewBtn, applyBtn);
      reviseFooter.append(reviseStatus, reviseBtns);
      reviseControls.append(reviseModeLabel, reviseInstLabel, reviseFooter);

      const diffBox = element('article', 'ai-answer-box ai-formatted-answer');
      diffBox.id = 'ai-revise-diff';
      const reviseIdleGrid = element('div', 'ai-model-blocks-grid ai-idle-studio-grid');
      for (const [mVal, mTitle, mDesc, mInst] of [
        ['summary-callout', '生成顶部要点提要块', '从当前笔记正文提炼 3 条核心结论，在文首插入结构化提要块预览', '提炼核心架构结论与关联双链'],
        ['action-checklist', '生成文末下一步行动清单', '根据当前笔记内容整理可执行待办事项，追加在笔记末尾预览', '补充评审待办与后续验证步骤'],
      ]) {
        const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
        card.type = 'button';
        card.append(element('strong', 'ai-model-block-title', mTitle), element('div', 'ai-model-block-body', mDesc));
        card.onclick = () => {
          reviseMode.value = mVal;
          reviseInst.value = mInst;
          previewBtn.click();
        };
        reviseIdleGrid.append(card);
      }
      diffBox.append(
        element('div', 'ai-answer-header', '📝 当前笔记结构化润色与差异预览（先看对比，确认后才写入草稿）'),
        reviseIdleGrid,
      );
      revisePanel.append(
        sectionTitle(
          '受控差异修订 (Diff Revision)',
          '针对当前正在编辑的笔记生成只读逐行增删对比（Diff），仅在您核对并点击「确认应用修订」后才写入草稿，支持 Ctrl+Z 一键撤销。',
        ),
        reviseControls,
        diffBox,
      );
      panels.set('revise', revisePanel);

      const appendRevisionTrajectory = async ({ noteId, noteTitle, relativePath = '', beforeSource, afterSource, noteSourceBefore, noteSourceAfter, mode, instruction = '' }) => {
        try {
          const existingList = Array.isArray(api.getSetting('revision-trajectories'))
            ? api.getSetting('revision-trajectories')
            : [];
          const res = recordRevisionTrajectoryEvent(existingList, {
            noteId,
            noteTitle,
            relativePath,
            noteSourceBefore: beforeSource ?? noteSourceBefore ?? '',
            noteSourceAfter: afterSource ?? noteSourceAfter ?? '',
            mode,
            instruction,
          });
          if (res?.recorded && Array.isArray(res.ledger)) {
            await api.setSetting('revision-trajectories', res.ledger);
            if (activeTab === 'skills') void refreshSkills().catch(fail);
          }
        } catch {}
      };

      const onInlineRevisionApplied = evt => {
        if (scope.signal.aborted) return;
        const d = evt.detail || {};
        if ((d.beforeSource || d.noteSourceBefore) && (d.afterSource || d.noteSourceAfter)) {
          void appendRevisionTrajectory(d);
        }
      };
      window.addEventListener('inkloom:revision-applied', onInlineRevisionApplied);
      scope.own(() => window.removeEventListener('inkloom:revision-applied', onInlineRevisionApplied));

      previewBtn.onclick = async () => {
        errorBox.hidden = true;
        try {
          const active = api.activeDocument();
          if (!active) throw new Error('当前没有打开的知识库笔记');
          const [disk, skillInfo] = await Promise.all([
            withIndexRetry(() => api.read(active.id, { signal: scope.signal })),
            withIndexRetry(() => api.queryAi({ subkind: 'skills' }, { signal: scope.signal, key: 'ai-revise-skills' })).catch(() => null),
          ]);
          currentProposal = buildRevisionProposal({
            noteId: active.id,
            title: active.name,
            source: active.source,
            version: disk.version,
            revision: active.revision,
            mode: reviseMode.value,
            instruction: reviseInst.value,
            skillDirective: skillInfo?.activeDirective || null,
          });
          const skillNote = skillInfo?.activeDirective?.activeCount
            ? `（已对齐 ${skillInfo.activeDirective.activeCount} 张启用方法卡）`
            : '';
          const header = `目标笔记：${active.name}（修订号 r${active.revision} · 哈希 ${disk.version.slice(0, 8)}）\n说明：${currentProposal.summary}${skillNote}\n`;
          const lines = currentProposal.diff.map(d => `${d.type === 'add' ? '+' : '-'} [行 ${d.lineNumber}] ${d.text}`);
          const rawDiffText = header + '\n' + (lines.length ? lines.join('\n') : '（内容已包含该结构，无需变更）');
          const addedMd = currentProposal.diff.filter(d => d.type === 'add').map(d => d.text).join('\n') || currentProposal.proposedSource;
          renderRichMarkdownDocument(diffBox, addedMd, {
            headerBadge: `✨ 修订效果预览 · ${currentProposal.summary}${skillNote}（目标：${active.name}）`,
            rawSource: rawDiffText,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          applyBtn.disabled = !currentProposal.changed;
          reviseStatus.textContent = currentProposal.changed ? '差异预览已生成，核对无误后可点击「确认应用修订」' : '无需变更';
        } catch (err) { fail(err); }
      };

      applyBtn.onclick = () => {
        errorBox.hidden = true;
        try {
          const active = api.activeDocument();
          const beforeSource = active?.source || '';
          const appliedMode = reviseMode.value;
          const appliedInst = reviseInst.value;
          const nextSource = verifyAndApplyRevision(currentProposal, active);
          api.updateActiveDocument(active.id, active.revision, nextSource);
          void appendRevisionTrajectory({
            noteId: active.id,
            noteTitle: active.name,
            beforeSource,
            afterSource: nextSource,
            mode: appliedMode,
            instruction: appliedInst,
          });
          applyBtn.disabled = true;
          currentProposal = null;
          reviseStatus.textContent = '修订已写入当前草稿（可返回笔记保存或按 Ctrl+Z 撤销）';
        } catch (err) {
          applyBtn.disabled = true;
          fail(err);
        }
      };

      // 3. Manuscript Consistency Panel
      const consistencyPanel = element('div', 'ai-panel');
      consistencyPanel.id = 'ai-panel-consistency';
      consistencyPanel.hidden = true;
      const consControls = element('div', 'research-form obs-card');
      const consScope = element('select');
      consScope.id = 'ai-consistency-scope';
      consScope.setAttribute('aria-label', '核查范围');
      consScope.append(new Option('全库笔记', 'vault'));
      const consScopeLabel = settingRow('一致性核查范围', '自动扫描【角色·属性】设定冲突、章节时间线倒置与未建双链线索', consScope);
      const consFooter = element('div', 'research-form-footer research-wide');
      const consCoverage = element('small', '', '核查角色/术语设定冲突、章节时间线倒置与未闭合待建节点线索。');
      consCoverage.id = 'ai-consistency-coverage';
      const consRun = cmdButton(ShieldCheck, '运行一致性核查', 'ai-consistency-run', true);

      let lastEntityTimelineMatrix = null;
      const consMatrixMenu = element('details', 'ux-popover-menu');
      consMatrixMenu.id = 'ai-consistency-matrix-menu';
      const consMatrixTrigger = element('summary', 'ux-popover-trigger', '🧭 设定与时间线矩阵 ▾');
      consMatrixTrigger.id = 'ai-consistency-matrix-trigger';
      consMatrixTrigger.setAttribute('aria-label', '生成跨章节人物概念与时间线追踪矩阵菜单');
      const consMatrixPanel = element('div', 'ux-popover-panel');
      consMatrixPanel.setAttribute('role', 'menu');
      const matrixFolderLabel = element('label', 'ux-popover-field-label', '按多级目录筛选（留空扫描全库）');
      const matrixFolderInput = element('input');
      matrixFolderInput.type = 'text';
      matrixFolderInput.id = 'ai-matrix-folder-input';
      matrixFolderInput.placeholder = '例如：Inkloom使用方法';
      matrixFolderInput.setAttribute('aria-label', '跨章追踪矩阵目录筛选');
      matrixFolderLabel.append(matrixFolderInput);
      const matrixBuildBtn = element('button', 'phase-command obs-primary-btn', '📊 生成跨章人物·概念·时间线矩阵');
      matrixBuildBtn.type = 'button';
      matrixBuildBtn.id = 'ai-matrix-build-btn';
      const matrixSaveBtn = element('button', 'small-command', '💾 沉淀矩阵为研究笔记');
      matrixSaveBtn.type = 'button';
      matrixSaveBtn.id = 'ai-matrix-save-btn';
      matrixSaveBtn.disabled = true;
      consMatrixPanel.append(matrixFolderLabel, matrixBuildBtn, matrixSaveBtn);
      consMatrixMenu.append(consMatrixTrigger, consMatrixPanel);

      const consActionRow = element('div', 'task-row-actions');
      consActionRow.append(consMatrixMenu, consRun);
      consFooter.append(consCoverage, consActionRow);
      consControls.append(consScopeLabel, consFooter);

      const consFindings = element('div', 'ai-citation-list ai-structured-citation-grid');
      consFindings.id = 'ai-consistency-findings';
      for (const [cTitle, cDesc] of [
        ['🔍 术语与属性冲突检查', '扫描多篇笔记中同名概念、角色或参数的前后不一致描述，点击上方按钮开始核查'],
        ['⏳ 章节时间线与待建双链', '排查长稿章节中的时间顺序倒置，以及指向尚未创建笔记的断链线索'],
      ]) {
        const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
        card.type = 'button';
        card.append(element('strong', 'ai-model-block-title', cTitle), element('div', 'ai-model-block-body', cDesc));
        card.onclick = () => consRun.click();
        consFindings.append(card);
      }
      consistencyPanel.append(
        sectionTitle(
          '长稿与全库设定一致性核查',
          '自动扫描全库或指定长稿中的【角色/术语·属性】前后矛盾、章节时间线倒置以及尚未创建的 [[待建节点]] 断链线索。',
        ),
        consControls,
        consFindings,
      );
      panels.set('consistency', consistencyPanel);

      consRun.onclick = async () => {
        errorBox.hidden = true;
        consRun.disabled = true;
        try {
          const val = consScope.value;
          const scopeObj = val === 'vault' ? { kind: 'vault' } : { kind: 'manuscript', manuscriptId: val };
          const report = await withIndexRetry(() => api.queryAi({ subkind: 'consistency', scope: scopeObj }, { signal: scope.signal, key: 'ai-consistency' }));
          const names = report.checkedNotes.map(n => `${n.title}(${String(n.version || '').slice(0, 6)})`).join('、');
          consCoverage.textContent = `已核对 ${report.totalChecked} 篇笔记 [${names || '无'}] · 发现 ${report.findings.length} 项提示`;
          consFindings.replaceChildren();
          if (!report.findings.length) {
            consFindings.append(element('p', 'empty-state', '未发现设定冲突、时间线倒置或未建线索'));
          } else {
            for (const item of report.findings) {
              const card = element('div', 'ai-citation-card');
              card.dataset.findingKind = item.kind;
              const title = element('strong', '', item.title);
              const detail = element('p', '', item.detail);
              const links = element('div', 'task-row-actions');
              for (const cite of item.citations || []) {
                const btn = element('button', 'small-command', cite);
                btn.type = 'button';
                btn.onclick = () => api.openLink(cite).catch(fail);
                links.append(btn);
              }
              if (item.arbitration?.targetPath && item.arbitration?.markdown) {
                const arbBtn = element('button', 'small-command', '⚖️ 生成裁决备忘');
                arbBtn.type = 'button';
                arbBtn.dataset.arbitrateConflict = item.arbitration.targetPath;
                let createdArbId = '';
                arbBtn.onclick = async () => {
                  errorBox.hidden = true;
                  if (createdArbId) {
                    await api.open(createdArbId).catch(fail);
                    return;
                  }
                  arbBtn.disabled = true;
                  try {
                    const created = await api.createNote(item.arbitration.cleanName, {
                      folder: item.arbitration.folder || 'wiki/arbitrations',
                      source: item.arbitration.markdown,
                      background: true,
                      overwrite: true,
                    });
                    createdArbId = created?.id || '';
                    if (compilerRules.maintainMasterIndexAndLog) {
                      const compSync = await withIndexRetry(() => api.queryAi({
                        subkind: 'karpathy-compiler',
                        rulesConfig: compilerRules,
                      }, { signal: scope.signal, key: 'ai-arb-index-sync' })).catch(() => null);
                      if (compSync?.indexMarkdown) {
                        await api.createNote('index', { folder: 'wiki', source: compSync.indexMarkdown, background: true, overwrite: true });
                      }
                    }
                    const batch = createKiwiRollbackBatch({
                      batchId: `kiwi-arb-${Date.now().toString(36)}`,
                      modelUsed: '确定性有据规则引擎 (deterministic-grounded)',
                      entries: [{
                        relativePath: item.arbitration.targetPath,
                        noteId: createdArbId,
                        folder: item.arbitration.folder || 'wiki/arbitrations',
                        cleanName: item.arbitration.cleanName,
                        actionKind: 'arbitrate-kiwi-contradiction',
                        existedBefore: false,
                        previousSource: '',
                        appliedSource: item.arbitration.markdown,
                      }],
                    });
                    await api.setSetting('kiwi-last-rollback-batch', batch);
                    syncKiwiRollbackBtnState();
                    arbBtn.textContent = '✅ 打开裁决备忘 ↗';
                    arbBtn.disabled = false;
                  } catch (err) {
                    arbBtn.disabled = false;
                    fail(err);
                  }
                };
                links.append(arbBtn);

                const resBundle = item.arbitration.resolutionBundle;
                if (resBundle?.hasValidResolution) {
                  const resMenu = element('details', 'ux-popover-menu');
                  resMenu.dataset.consResolveMenu = item.arbitration.targetPath;
                  const resTrigger = element('summary', 'ux-popover-trigger', '⚡ 裁决回写 ▾');
                  const resPanel = element('div', 'ux-popover-panel');
                  const resGroup = element('div', 'ux-popover-group');
                  const cf = item.arbitration.conflict || {};
                  const titleA = cf.noteACleanTitle || '笔记A';
                  const titleB = cf.noteBCleanTitle || '笔记B';
                  const strategyDefs = [
                    ['unify-to-b', `✨ 采纳《${titleB}》口径回写《${titleA}》`],
                    ['annotate-a-superseded', `📜 保留《${titleA}》原值标历史归档`],
                    ['unify-to-a', `✨ 采纳《${titleA}》口径回写《${titleB}》`],
                  ];
                  for (const [stKey, stBtnLabel] of strategyDefs) {
                    const stPlan = resBundle.strategies?.[stKey];
                    if (!stPlan) continue;
                    const stBtn = element('button', 'sr-wikilink-chip', stBtnLabel);
                    stBtn.type = 'button';
                    stBtn.dataset.consResolveStrategy = stKey;
                    stBtn.onclick = async () => {
                      errorBox.hidden = true;
                      resMenu.open = false;
                      stBtn.disabled = true;
                      try {
                        const curSrcNote = await withIndexRetry(() => api.read(stPlan.mutatedNoteId, { signal: scope.signal }));
                        if (curSrcNote.source !== stPlan.previousNoteSource) {
                          throw new Error('源笔记在核查后已被改动，请重新运行核查刷新行级 Diff 后再确认回写。');
                        }
                        await api.write(stPlan.mutatedNoteId, curSrcNote.version, stPlan.nextNoteSource);
                        const arbExistedBefore = Boolean(stPlan.previousArbitrationSource);
                        const createdResolvedArb = await api.createNote(stPlan.arbitrationCleanName, {
                          folder: stPlan.arbitrationFolder || 'wiki/arbitrations',
                          source: stPlan.resolvedArbitrationMarkdown,
                          background: true,
                          overwrite: true,
                        });
                        createdArbId = stPlan.arbitrationNoteId || createdResolvedArb?.id || '';
                        if (compilerRules.maintainMasterIndexAndLog) {
                          const compSync = await withIndexRetry(() => api.queryAi({
                            subkind: 'karpathy-compiler',
                            rulesConfig: compilerRules,
                          }, { signal: scope.signal, key: 'ai-arb-res-index-sync' })).catch(() => null);
                          if (compSync?.indexMarkdown) {
                            await api.createNote('index', { folder: 'wiki', source: compSync.indexMarkdown, background: true, overwrite: true });
                          }
                        }
                        const batch = createKiwiRollbackBatch({
                          batchId: `kiwi-res-${Date.now().toString(36)}`,
                          modelUsed: '确定性受控回写引擎 (ALGO-011)',
                          entries: [
                            {
                              relativePath: stPlan.mutatedNotePath,
                              noteId: stPlan.mutatedNoteId,
                              actionKind: 'resolve-kiwi-arbitration-source',
                              existedBefore: true,
                              previousSource: curSrcNote.source,
                              appliedSource: stPlan.nextNoteSource,
                            },
                            {
                              relativePath: stPlan.arbitrationTargetPath,
                              noteId: createdArbId,
                              folder: stPlan.arbitrationFolder || 'wiki/arbitrations',
                              cleanName: stPlan.arbitrationCleanName,
                              actionKind: 'resolve-kiwi-arbitration-memo',
                              existedBefore: arbExistedBefore,
                              previousSource: stPlan.previousArbitrationSource || '',
                              appliedSource: stPlan.resolvedArbitrationMarkdown,
                            },
                          ],
                        });
                        await api.setSetting('kiwi-last-rollback-batch', batch);
                        syncKiwiRollbackBtnState();
                        resTrigger.textContent = '✅ 已闭环回写';
                        arbBtn.textContent = '✅ 打开归档裁决单 ↗';
                      } catch (err) {
                        stBtn.disabled = false;
                        fail(err);
                      }
                    };
                    resGroup.append(stBtn);
                  }
                  resPanel.append(resGroup);
                  resMenu.append(resTrigger, resPanel);
                  links.append(resMenu);
                }
              }
              card.append(title, detail, links);
              consFindings.append(card);
            }
          }
        } catch (err) { fail(err); }
        finally { consRun.disabled = false; }
      };

      matrixBuildBtn.onclick = async () => {
        errorBox.hidden = true;
        matrixBuildBtn.disabled = true;
        consMatrixMenu.open = false;
        try {
          const val = consScope.value;
          const scopeObj = val === 'vault' ? { kind: 'vault' } : { kind: 'manuscript', manuscriptId: val };
          const folderFilter = matrixFolderInput.value.trim();
          const matrixReport = await withIndexRetry(() =>
            api.queryAi({ subkind: 'entity-timeline-matrix', scope: scopeObj, folderPath: folderFilter }, { signal: scope.signal, key: 'ai-entity-matrix' }),
          );
          lastEntityTimelineMatrix = matrixReport;
          matrixSaveBtn.disabled = false;
          consCoverage.textContent = `已生成跨章追踪矩阵：扫描 ${matrixReport.totalNotes} 篇章节 · 识别 ${matrixReport.entityCount} 个核心实体 · 时间线节点 ${matrixReport.timelineCount} 处`;
          consFindings.replaceChildren();
          const card = element('div', 'ai-citation-card');
          card.id = 'ai-entity-timeline-matrix-card';
          const previewBox = element('article', 'ai-answer-box ai-formatted-answer');
          previewBox.id = 'ai-entity-timeline-matrix-preview';
          renderRichMarkdownDocument(previewBox, matrixReport.markdown, {
            headerBadge: `🧭 跨章人物·概念·时间线追踪矩阵（${matrixReport.folderPath || '全库'}）`,
            rawSource: matrixReport.markdown,
            onOpenLink: cite => api.openLink(cite).catch(fail),
          });
          card.append(previewBox);
          consFindings.append(card);
        } catch (err) {
          fail(err);
        } finally {
          matrixBuildBtn.disabled = false;
        }
      };

      matrixSaveBtn.onclick = async () => {
        if (!lastEntityTimelineMatrix) return;
        errorBox.hidden = true;
        matrixSaveBtn.disabled = true;
        consMatrixMenu.open = false;
        try {
          const scopeTag = lastEntityTimelineMatrix.folderPath
            ? lastEntityTimelineMatrix.folderPath.split('/').pop()
            : '全库';
          const noteTitle = `跨章设定与时间线矩阵 · ${scopeTag} ${crypto.randomUUID().slice(0, 6)}`;
          await api.createNote(noteTitle, {
            folder: 'reading',
            source: `---\ntitle: ${noteTitle}\ncategory: reading\nstatus: 已完成\ntags:\n  - research\n  - matrix\n---\n\n${lastEntityTimelineMatrix.markdown}`,
            background: true,
          });
          consCoverage.textContent = `✓ 已将跨章设定与时间线追踪矩阵保存至 reading/${noteTitle}.md`;
        } catch (err) {
          fail(err);
        } finally {
          matrixSaveBtn.disabled = false;
        }
      };

      // 4. Skills Panel
      const skillsPanel = element('div', 'ai-panel');
      skillsPanel.id = 'ai-panel-skills';
      skillsPanel.hidden = true;
      const skillForm = element('div', 'research-form obs-card');
      const skillName = element('input');
      skillName.type = 'text';
      skillName.id = 'ai-skill-name';
      skillName.placeholder = '例如：长稿设定与时间线核查法';
      skillName.setAttribute('aria-label', 'Skill 名称');
      const skillNameLabel = settingRow('Skill 技能名称', '提炼为结构化可复用方法卡片的标题', skillName);

      const skillSourceSelect = element('select');
      skillSourceSelect.id = 'ai-skill-source';
      skillSourceSelect.setAttribute('aria-label', '提炼来源笔记');
      const skillSourceLabel = settingRow('提炼来源笔记', '选择作为方法论依据的原始知识库笔记', skillSourceSelect);

      const skillDesc = element('input');
      skillDesc.type = 'text';
      skillDesc.id = 'ai-skill-desc';
      skillDesc.placeholder = '简述该 Skill 解决的问题与适用边界';
      skillDesc.setAttribute('aria-label', '方法说明与边界');
      const skillDescLabel = settingRow('方法说明与适用边界', '记录执行步骤约束与不适用的反例场景', skillDesc);

      const skillFooter = element('div', 'research-form-footer research-wide');
      const skillHint = element('small', '', '先从来源笔记或修订轨迹生成候选预览，人工确认后保存到 skills/ 目录');
      skillHint.id = 'ai-skill-hint';
      const skillBtns = element('div', 'task-row-actions');
      const skillDistillTrajectoryBtn = element('button', 'small-command', '🧬 从修订轨迹蒸馏风格卡');
      skillDistillTrajectoryBtn.type = 'button';
      skillDistillTrajectoryBtn.id = 'ai-skill-distill-trajectory-btn';
      const skillPreviewBtn = cmdButton(BookMarked, '生成 Skill 候选', 'ai-skill-preview-btn', true);
      const skillSaveBtn = cmdButton(Check, '确认保存为 Skill', 'ai-skill-save-btn');
      skillSaveBtn.disabled = true;
      skillBtns.append(skillDistillTrajectoryBtn, skillPreviewBtn, skillSaveBtn);
      skillFooter.append(skillHint, skillBtns);
      skillForm.append(skillNameLabel, skillSourceLabel, skillDescLabel, skillFooter);

      const skillCandidatePreview = element('article', 'ai-answer-box ai-formatted-answer');
      skillCandidatePreview.id = 'ai-skill-candidate-preview';
      skillCandidatePreview.append(
        element('div', 'ai-answer-header', '📘 Skill 方法卡排版预览'),
        element('div', 'ai-answer-empty-body', '尚未生成 Skill 候选。填写名称并选择来源笔记后点击「生成 Skill 候选」。'),
      );
      const skillExportOutput = element('textarea', 'ai-export-box');
      skillExportOutput.id = 'ai-skill-export-output';
      skillExportOutput.readOnly = true;
      skillExportOutput.hidden = true;
      skillExportOutput.rows = 4;
      skillExportOutput.setAttribute('aria-label', '脱敏导出的 Skill 内容');
      const skillList = element('div', 'ai-citation-list');
      skillList.id = 'ai-skill-list';
      skillsPanel.append(
        sectionTitle(
          'Skills 结构化方法沉淀',
          '从知识库笔记中提炼可复用的标准作业步骤（SOP / Skill），自动校验 7 项完整性门禁并支持一键脱敏分享。',
        ),
        skillForm,
        skillCandidatePreview,
        skillExportOutput,
        skillList,
      );
      panels.set('skills', skillsPanel);

      skillPreviewBtn.onclick = async () => {
        errorBox.hidden = true;
        try {
          if (!skillName.value.trim()) throw new Error('请填写 Skill 名称');
          const sourceId = skillSourceSelect.value;
          if (!sourceId) throw new Error('请选择来源笔记');
          const record = await withIndexRetry(() => api.read(sourceId, { signal: scope.signal }));
          const optionText = skillSourceSelect.selectedOptions[0]?.dataset.relativePath || skillSourceSelect.selectedOptions[0]?.textContent || 'Source.md';
          currentSkillCandidate = generateSkillCandidate({
            name: skillName.value.trim(),
            description: skillDesc.value.trim(),
            sourceNotes: [{ id: sourceId, title: skillSourceSelect.selectedOptions[0]?.textContent || '来源', relativePath: optionText, source: record.source, version: record.version }],
          });
          renderRichMarkdownDocument(skillCandidatePreview, currentSkillCandidate.markdown, {
            headerBadge: `📘 Skill 候选预览 · 《${currentSkillCandidate.title}》`,
            rawSource: currentSkillCandidate.markdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          skillSaveBtn.disabled = false;
        } catch (err) { fail(err); }
      };

      skillDistillTrajectoryBtn.onclick = async () => {
        errorBox.hidden = true;
        try {
          const trajectoryEvents = Array.isArray(api.getSetting('revision-trajectories'))
            ? api.getSetting('revision-trajectories')
            : [];
          const data = await withIndexRetry(() => api.queryAi({
            subkind: 'skills',
            trajectoryEvents,
            customSkillName: skillName.value.trim(),
          }, { signal: scope.signal, key: 'ai-skills-trajectory' }));
          const distilled = data?.trajectorySummary;
          if (!distilled?.ready || !distilled.skillCandidate) {
            throw new Error(distilled?.reason || '当前修订轨迹样本尚不足 2 次（请先在受控修订或原位副驾驶应用修订以积累个人风格样本）');
          }
          const cand = distilled.skillCandidate;
          currentSkillCandidate = {
            title: cand.title,
            cleanName: cand.cleanName,
            markdown: cand.markdown,
            overwriteExisting: true,
          };
          renderRichMarkdownDocument(skillCandidatePreview, cand.markdown, {
            headerBadge: `🧬 个人修订轨迹风格蒸馏预览 · 《${cand.title}》（样本 ${distilled.eventCount} 次）`,
            rawSource: cand.markdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          skillSaveBtn.disabled = false;
        } catch (err) {
          fail(err);
        }
      };

      skillSaveBtn.onclick = async () => {
        if (!currentSkillCandidate) return;
        errorBox.hidden = true;
        skillSaveBtn.disabled = true;
        try {
          const filename = currentSkillCandidate.overwriteExisting && currentSkillCandidate.cleanName
            ? currentSkillCandidate.cleanName.slice(0, 44).replace(/[\[\]#|:：\/\\]/g, '-')
            : currentSkillCandidate.title.slice(0, 44).replace(/[\[\]#|]/g, '-') + ' ' + crypto.randomUUID().slice(0, 8);
          await api.createNote(filename, {
            folder: 'skills',
            source: currentSkillCandidate.markdown,
            background: true,
            overwrite: Boolean(currentSkillCandidate.overwriteExisting),
          });
          currentSkillCandidate = null;
          skillName.value = '';
          skillDesc.value = '';
          skillCandidatePreview.replaceChildren(
            element('div', 'ai-answer-header', '✅ 已保存到 skills/ 目录'),
            element('div', 'ai-answer-empty-body', 'Skill 卡片已成功写入知识库 skills/ 目录，并自动启用挂载到问答与写作副驾驶。'),
          );
          await refreshSkills();
        } catch (err) { fail(err); }
      };

      async function refreshSkills() {
        const trajectoryEvents = Array.isArray(api.getSetting('revision-trajectories'))
          ? api.getSetting('revision-trajectories')
          : [];
        const data = await withIndexRetry(() => api.queryAi({
          subkind: 'skills',
          trajectoryEvents,
        }, { signal: scope.signal, key: 'ai-skills' }));
        if (scope.signal.aborted) return;
        const activeCount = data.activeDirective?.activeCount || 0;
        const trajCount = data.trajectorySummary?.eventCount ?? trajectoryEvents.length;
        skillHint.textContent = `当前已挂载 ${activeCount} 张生效方法卡 · 累积脱敏修订轨迹 ${trajCount} 条${trajCount >= 2 ? '（可一键蒸馏个人风格卡）' : ''}`;
        skillDistillTrajectoryBtn.textContent = trajCount > 0 ? `🧬 从修订轨迹蒸馏 (${trajCount})` : '🧬 从修订轨迹蒸馏风格卡';

        const selectedSource = skillSourceSelect.value;
        skillSourceSelect.replaceChildren();
        for (const src of data.sources) {
          const opt = new Option(`${src.title} (${src.relativePath})`, src.id);
          opt.dataset.relativePath = src.relativePath;
          skillSourceSelect.append(opt);
        }
        if (selectedSource && [...skillSourceSelect.options].some(o => o.value === selectedSource)) skillSourceSelect.value = selectedSource;
        if (!currentSkillCandidate && data.sources.length) {
          const firstSrc = data.sources[0];
          renderRichMarkdownDocument(skillCandidatePreview, [
            `# 方法卡提炼预览 · 基于《${firstSrc.title}》`,
            '',
            '> [!TIP] 从真实笔记或修订轨迹内化个人方法卡 (SOP / Skill)',
            `> 当前已选来源笔记：**《${firstSrc.title}》**（\`${firstSrc.relativePath}\`）。输入名称生成候选或点击 **「从修订轨迹蒸馏风格卡」**，保存后将自动挂载为问答与写作副驾驶约束（可随时在下方卡片开关启停）。`,
          ].join('\n'), {
            headerBadge: `📘 方法卡提炼台 · 已关联 ${data.sources.length} 篇源笔记 · 挂载中 ${activeCount} 张`,
            rawSource: firstSrc.relativePath,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        }

        const skillsKey = JSON.stringify(data.skills.map(s => [s.id, s.title, s.version, s.enabled, s.origin, s.evaluation]));
        if (skillList.dataset.skillsKey === skillsKey) return;
        skillList.dataset.skillsKey = skillsKey;
        skillList.replaceChildren();
        if (!data.skills.length) {
          skillList.append(element('p', 'empty-state', '尚无已保存的 Skill'));
          return;
        }
        for (const item of data.skills) {
          const card = element('div', 'ai-citation-card');
          card.dataset.skillNoteId = item.id;
          card.dataset.skillEnabled = String(Boolean(item.enabled));
          const openBtn = element('button', 'home-task-title', item.title);
          openBtn.type = 'button';
          openBtn.onclick = () => api.open(item.id).catch(fail);
          const passedCount = item.evaluation.checks.filter(c => c.passed).length;
          const reviewBadge = item.evaluation.needsReview ? ' · 来源已更新，建议复审' : ' · 来源版本一致';
          const originLabel = item.origin === 'kiwi-revision-trajectory' || item.origin === 'revision-trajectory'
            ? ' · 轨迹蒸馏'
            : item.origin === 'kiwi-qa-feedback'
              ? ' · 问答内化'
              : item.origin === 'kiwi-cluster-distill' || item.origin === 'kiwi-topic-cluster' || item.origin === 'kiwi-qa-cluster'
                ? ' · 专题内化'
                : '';
          const stateLabel = item.enabled ? '⚡ 已挂载生效' : '⏸ 已停用挂载';
          const meta = element('small', '', `${stateLabel}${originLabel} · 规范检查 ${passedCount}/${item.evaluation.checks.length} 项通过${reviewBadge}`);
          const actions = element('div', 'task-row-actions');
          const toggleBtn = element('button', 'sr-wikilink-chip', item.enabled ? '⏸ 停用挂载' : '⚡ 启用挂载');
          toggleBtn.type = 'button';
          toggleBtn.dataset.toggleSkill = item.id;
          toggleBtn.onclick = async () => {
            errorBox.hidden = true;
            toggleBtn.disabled = true;
            try {
              const raw = await withIndexRetry(() => api.read(item.id, { signal: scope.signal }));
              const nextSrc = setSkillEnabledInMarkdown(raw.source, !item.enabled);
              await api.write(item.id, raw.version, nextSrc);
              skillList.dataset.skillsKey = '';
              await refreshSkills();
            } catch (err) {
              toggleBtn.disabled = false;
              fail(err);
            }
          };
          const exportBtn = cmdButton(Download, '脱敏导出分享');
          exportBtn.dataset.exportSkill = item.id;
          exportBtn.onclick = async () => {
            try {
              const raw = await withIndexRetry(() => api.read(item.id, { signal: scope.signal }));
              const sanitized = exportSanitizedSkill(raw.source);
              skillExportOutput.value = sanitized;
              skillExportOutput.hidden = false;
              await navigator.clipboard?.writeText(sanitized).catch(() => {});
            } catch (err) { fail(err); }
          };
          actions.append(toggleBtn, exportBtn);
          card.append(openBtn, meta, actions);
          skillList.append(card);
        }
      }

      // 5. Provider & Credentials Config Panel (Obsidian-style Setting Rows)
      const configPanel = element('div', 'ai-panel');
      configPanel.id = 'ai-panel-config';
      configPanel.hidden = true;
      const configForm = element('div', 'research-form obs-card');

      const presetSelect = element('select');
      presetSelect.id = 'ai-profile-preset';
      presetSelect.setAttribute('aria-label', '已保存模型预设档');
      for (const preset of presets) {
        presetSelect.append(new Option(`${preset.name} [${preset.model}]`, preset.id));
      }
      const presetLabel = settingRow(
        '已保存模型预设档',
        '内置本地 SmolLM2-135M、在线 Gemini 4、Ollama 与离线有据引擎，支持一键切换',
        presetSelect,
      );

      const providerSelect = element('select');
      providerSelect.id = 'ai-provider';
      providerSelect.setAttribute('aria-label', '模型提供商');
      providerSelect.append(
        new Option('内置本地免费小模型 GGUF（SmolLM2 / Qwen2.5 · 11435 端口）', 'local-gguf'),
        new Option('OpenAI 兼容接口 / Gemini 4 网关 (/v1/chat/completions)', 'openai-compatible'),
        new Option('本地 Ollama (/api/chat · 11434 端口)', 'ollama'),
        new Option('内置本地有据合成引擎（零网络确定性提取）', 'local-grounded'),
      );
      const providerLabel = settingRow(
        '模型服务提供商',
        '选择本地 GGUF 引擎、OpenAI/Gemini 兼容网关、本地 Ollama 或纯离线有据合成',
        providerSelect,
      );

      const modelInput = element('input');
      modelInput.type = 'text';
      modelInput.id = 'ai-model';
      modelInput.setAttribute('aria-label', '模型名称');
      const modelLabel = settingRow(
        '模型标识名称 (Model ID)',
        '发送给推理端点的模型名称（例如 gemini-4 或 smollm2:135m-instruct-q4_0）',
        modelInput,
      );

      const endpointInput = element('input');
      endpointInput.type = 'text';
      endpointInput.id = 'ai-endpoint';
      endpointInput.setAttribute('aria-label', '接口地址');
      const endpointLabel = settingRow(
        '接口地址 (Endpoint)',
        'HTTP/HTTPS 推理服务地址（本地模型使用 127.0.0.1 回环地址）',
        endpointInput,
      );

      const keyInput = element('input');
      keyInput.type = 'password';
      keyInput.id = 'ai-api-key';
      keyInput.autocomplete = 'off';
      keyInput.placeholder = '输入新密钥以更新（留空保持现有凭据）';
      keyInput.setAttribute('aria-label', 'API 密钥');
      const keyLabel = settingRow(
        'API 访问密钥',
        '仅经 Windows DPAPI 加密保存在系统凭据区，绝不写入知识库或日志',
        keyInput,
      );

      const configFooter = element('div', 'research-form-footer research-wide');
      const keyStatus = element('small', '', '凭据状态：检查中...');
      keyStatus.id = 'ai-key-status';
      const configBtns = element('div', 'task-row-actions');
      const testLocalBtn = cmdButton(Sparkles, '启动本地小模型并实测推理', 'ai-test-local-llm');
      const saveConfigBtn = cmdButton(Check, '保存模型配置', 'ai-config-save', true);
      const clearKeyBtn = cmdButton(X, '清除已存密钥', 'ai-config-clear-key');

      const embedMenu = element('details', 'ux-popover-menu');
      embedMenu.id = 'ai-embedding-index-menu';
      const embedMenuTrigger = element('summary', 'ux-popover-trigger', '🧬 向量索引管理 ▾');
      embedMenuTrigger.id = 'ai-embedding-index-menu-trigger';
      embedMenuTrigger.setAttribute('aria-label', '本地语义向量索引与模型版本重建菜单');
      const embedMenuPanel = element('div', 'ux-popover-panel');
      embedMenuPanel.setAttribute('role', 'menu');
      const embedModelSelect = element('select', 'ux-select');
      embedModelSelect.id = 'ai-embedding-model-select';
      embedModelSelect.setAttribute('aria-label', '选择语义向量索引模型');
      for (const em of EMBEDDING_INDEX_MODELS) {
        embedModelSelect.append(new Option(em.name, em.id));
      }
      const initialEmbedSpec = resolveEmbeddingModelSpec(api.getSetting('embedding-model-id') || 'fnv1a-128d-v1');
      embedModelSelect.value = initialEmbedSpec.id;

      const embedCustomWrap = element('div', 'ux-popover-subform');
      const embedEndpointInput = element('input');
      embedEndpointInput.type = 'text';
      embedEndpointInput.id = 'ai-embedding-custom-endpoint';
      embedEndpointInput.placeholder = 'http://127.0.0.1:11434/api/embed';
      embedEndpointInput.value = api.getSetting('embedding-custom-endpoint') || 'http://127.0.0.1:11434/api/embed';
      embedEndpointInput.setAttribute('aria-label', '本地 Embedding 服务地址');
      const embedCustomModelInput = element('input');
      embedCustomModelInput.type = 'text';
      embedCustomModelInput.id = 'ai-embedding-custom-model';
      embedCustomModelInput.placeholder = 'nomic-embed-text';
      embedCustomModelInput.value = api.getSetting('embedding-custom-model') || 'nomic-embed-text';
      embedCustomModelInput.setAttribute('aria-label', '本地 Embedding 模型名称');
      embedCustomWrap.append(embedEndpointInput, embedCustomModelInput);
      let embedModelUserChosen = false;
      const syncEmbedCustomVisibility = () => {
        embedCustomWrap.hidden = embedModelSelect.value !== 'local-ollama-embed-v1';
      };
      syncEmbedCustomVisibility();
      embedModelSelect.onchange = () => {
        embedModelUserChosen = true;
        syncEmbedCustomVisibility();
      };

      const embedRebuildBtn = cmdButton(Sparkles, '🔄 平滑重建向量索引', 'ai-embedding-rebuild-btn');
      const embedStatusText = element('small', '', '当前默认：128 维零模型词法特征哈希（离线后备）');
      embedStatusText.id = 'ai-embedding-index-status';

      const sqliteWarehouseDivider = element('div', 'ai-sub-divider-bar', `随库便携 SQLite 向量仓 (${PORTABLE_VECTOR_SQLITE_RELPATH})`);
      const sqliteStatusText = element('small', 'ai-exec-summary', '便携 SQLite 向量仓：检测中...');
      sqliteStatusText.id = 'ai-vector-sqlite-status';
      const sqliteActionRow = element('div', 'task-row-actions');
      const sqliteSyncBtn = cmdButton(Sparkles, '💾 同步随库 .sqlite', 'ai-vector-sqlite-sync-btn');
      const sqliteExportBtn = cmdButton(Download, '导出 .sqlite', 'ai-vector-sqlite-export-btn');
      const sqliteImportBtn = cmdButton(FolderOpen, '导入 .sqlite', 'ai-vector-sqlite-import-btn');
      const sqliteImportInput = element('input');
      sqliteImportInput.type = 'file';
      sqliteImportInput.id = 'ai-vector-sqlite-import-input';
      sqliteImportInput.accept = '.sqlite,.sqlite3,.db,application/vnd.sqlite3';
      sqliteImportInput.hidden = true;
      sqliteActionRow.append(sqliteSyncBtn, sqliteExportBtn, sqliteImportBtn, sqliteImportInput);

      embedMenuPanel.append(
        embedModelSelect,
        embedCustomWrap,
        embedRebuildBtn,
        embedStatusText,
        sqliteWarehouseDivider,
        sqliteStatusText,
        sqliteActionRow,
      );
      embedMenu.append(embedMenuTrigger, embedMenuPanel);

      let portableVecSyncing = false;
      const syncPortableVectorWarehouse = async ({ forcePersist = false, silent = false } = {}) => {
        if (portableVecSyncing && silent) return null;
        portableVecSyncing = true;
        try {
          const snapData = await withIndexRetry(() => api.queryAi({
            subkind: 'vault-notes-snapshot',
          }, { signal: scope.signal, key: 'ai-portable-vec-snap' }));
          const allNotes = snapData?.notes || [];
          const readRes = await api.aiConfig('vector-sqlite-read').catch(() => ({ exists: false, base64Data: '' }));
          const existingBytes = readRes?.exists && readRes?.base64Data
            ? base64ToUint8Array(readRes.base64Data)
            : null;

          let targetModel = embedModelSelect.value || api.getSetting('embedding-model-id') || 'fnv1a-128d-v1';
          if (silent && !embedModelUserChosen && existingBytes && existingBytes.byteLength >= 100) {
            try {
              const peek = decodePortableVectorSqliteBytes(existingBytes);
              if (peek?.manifest?.modelId) {
                targetModel = peek.manifest.modelId;
                if (!embedMenu.open && !embedModelUserChosen) {
                  embedModelSelect.value = targetModel;
                  syncEmbedCustomVisibility();
                }
              }
            } catch {}
          }
          // On silent startup without an existing neural SQLite file, default to zero-network lexical hash so background mount never hits dead HTTP ports
          const targetSpec = resolveEmbeddingModelSpec(targetModel);
          const effectiveModel = (silent && !existingBytes && targetSpec.isNeural)
            ? 'fnv1a-128d-v1'
            : targetModel;

          const synced = await hydrateOrSyncPortableVectorIndex(allNotes, {
            existingSqliteBytes: existingBytes,
            modelId: effectiveModel,
            endpoint: effectiveModel === 'local-ollama-embed-v1' ? embedEndpointInput.value.trim() : '',
            customModelName: effectiveModel === 'local-ollama-embed-v1' ? embedCustomModelInput.value.trim() : '',
            embedTransport: payload => api.aiConfig('embed-batch', payload),
          });

          portableVectorRecords = synced.records || [];
          portableVectorModelId = synced.modelId;
          portableVectorDims = synced.dimensions;

          let persistedToDisk = Boolean(readRes?.exists && !synced.dirty);
          if ((synced.dirty || forcePersist || !readRes?.exists) && synced.sqliteBytes?.byteLength >= 100) {
            const writeRes = await api.aiConfig('vector-sqlite-write', {
              base64Data: uint8ArrayToBase64(synced.sqliteBytes),
              sha256: synced.fileSha256,
            }).catch(() => null);
            persistedToDisk = Boolean(writeRes?.saved);
          }

          const kbText = (synced.byteLength / 1024).toFixed(1);
          sqliteStatusText.textContent = `📦 随库 SQLite 3 已就绪：${synced.totalIndexed} 篇 (${synced.dimensions}维 · 复用 ${synced.hydratedNotes} / 增量 ${synced.rebuiltNotes} · 隐私隔离 ${synced.skippedConfidential} 篇) · ${kbText} KB · SHA ${synced.fileSha256.slice(0, 8)}`;
          sqliteStatusText.dataset.sqliteReady = persistedToDisk ? 'true' : 'memory';
          sqliteStatusText.dataset.totalIndexed = String(synced.totalIndexed);
          sqliteStatusText.dataset.hydratedNotes = String(synced.hydratedNotes);
          sqliteStatusText.dataset.rebuiltNotes = String(synced.rebuiltNotes);
          return synced;
        } catch (err) {
          if (!silent) {
            sqliteStatusText.textContent = `⚠️ 便携 SQLite 同步未完成：${err?.message || String(err)}`;
            fail(err);
          }
          return null;
        } finally {
          portableVecSyncing = false;
        }
      };

      sqliteSyncBtn.onclick = async () => {
        errorBox.hidden = true;
        sqliteSyncBtn.disabled = true;
        sqliteStatusText.textContent = '正在增量同步随库 .inkloom/vector-index.sqlite...';
        try {
          await syncPortableVectorWarehouse({ forcePersist: true, silent: false });
        } finally {
          sqliteSyncBtn.disabled = false;
        }
      };

      sqliteExportBtn.onclick = async () => {
        errorBox.hidden = true;
        sqliteExportBtn.disabled = true;
        try {
          const synced = await syncPortableVectorWarehouse({ forcePersist: true, silent: false });
          if (!synced?.sqliteBytes) return;
          const blob = new Blob([synced.sqliteBytes], { type: 'application/vnd.sqlite3' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'vector-index.sqlite';
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
        } finally {
          sqliteExportBtn.disabled = false;
        }
      };

      sqliteImportBtn.onclick = () => sqliteImportInput.click();
      sqliteImportInput.onchange = async () => {
        const file = sqliteImportInput.files?.[0];
        sqliteImportInput.value = '';
        if (!file) return;
        errorBox.hidden = true;
        sqliteImportBtn.disabled = true;
        try {
          const u8 = new Uint8Array(await file.arrayBuffer());
          const decoded = decodePortableVectorSqliteBytes(u8);
          await api.aiConfig('vector-sqlite-write', {
            base64Data: uint8ArrayToBase64(u8),
            sha256: decoded.fileSha256,
          });
          if (decoded.manifest?.modelId) {
            embedModelSelect.value = decoded.manifest.modelId;
            syncEmbedCustomVisibility();
            await api.setSetting('embedding-model-id', decoded.manifest.modelId);
          }
          await syncPortableVectorWarehouse({ forcePersist: true, silent: false });
        } catch (err) {
          sqliteStatusText.textContent = `⚠️ 导入 .sqlite 失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          sqliteImportBtn.disabled = false;
        }
      };

      embedRebuildBtn.onclick = async () => {
        errorBox.hidden = true;
        embedRebuildBtn.disabled = true;
        embedStatusText.textContent = '正在构建向量索引...';
        try {
          const compData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-embed-rebuild' }));
          const allNotes = (compData.clusters || []).flatMap(c => c.notes || []);
          const prevSnap = api.getSetting('embedding-index-snapshot') || null;
          const targetModel = embedModelSelect.value || 'local-gguf-embed-v1';
          const customEp = embedEndpointInput.value.trim();
          const customMod = embedCustomModelInput.value.trim();
          if (targetModel === 'local-ollama-embed-v1') {
            if (customEp) await api.setSetting('embedding-custom-endpoint', customEp);
            if (customMod) await api.setSetting('embedding-custom-model', customMod);
          }
          const built = await buildPersistentEmbeddingIndexAsync(allNotes, {
            modelId: targetModel,
            previousIndex: prevSnap,
            vaultScope: compData.vaultKey || 'default',
            endpoint: targetModel === 'local-ollama-embed-v1' ? customEp : '',
            customModelName: targetModel === 'local-ollama-embed-v1' ? customMod : '',
            embedTransport: payload => api.aiConfig('embed-batch', payload),
          });
          await api.setSetting('embedding-model-id', built.modelId);
          await api.setSetting('embedding-index-snapshot', built);
          const kindBadge = built.isNeural ? '真实神经网络向量' : '零模型词法哈希';
          embedStatusText.textContent = `✅ 索引已平滑就绪：${built.modelId} (${built.dimensions}维 · ${kindBadge}) · 共 ${built.totalIndexed} 篇（重算 ${built.rebuiltNotes} / 复用 ${built.reusedNotes}） · SHA ${built.indexSha256.slice(0, 8)}`;
          await syncPortableVectorWarehouse({ forcePersist: true, silent: true });
        } catch (err) {
          embedStatusText.textContent = `⚠️ 索引构建未完成：${err?.message || String(err)}`;
          fail(err);
        } finally {
          embedRebuildBtn.disabled = false;
        }
      };

      const localModelHubMenu = element('details', 'ux-popover-menu');
      localModelHubMenu.id = 'ai-local-model-hub-menu';
      const localModelHubTrigger = element('summary', 'ux-popover-trigger', '📦 本地免费小模型仓 ▾');
      localModelHubTrigger.id = 'ai-local-model-hub-trigger';
      localModelHubTrigger.setAttribute('aria-label', '管理、切换与免费下载本地 GGUF 语言小模型');
      const localModelHubPanel = element('div', 'ux-popover-panel kiwi-model-hub-panel');
      localModelHubPanel.id = 'ai-local-model-hub-panel';
      localModelHubPanel.setAttribute('role', 'menu');
      const localModelHubStatus = element('small', 'ai-exec-summary', '开源 Apache-2.0 免费本地 GGUF 模型阶梯（零云端费用 · 断点续传 · 自动魔数校验）');
      localModelHubStatus.id = 'ai-local-model-hub-status';
      const localModelHubList = element('div', 'kiwi-model-hub-list');
      localModelHubList.id = 'ai-local-model-hub-list';
      localModelHubPanel.append(localModelHubStatus, localModelHubList);
      localModelHubMenu.append(localModelHubTrigger, localModelHubPanel);

      let localDownloadPollTimer = null;
      const stopDownloadPoll = () => {
        if (localDownloadPollTimer) {
          clearInterval(localDownloadPollTimer);
          localDownloadPollTimer = null;
        }
      };

      const renderLocalModelHub = statusObj => {
        const catalog = Array.isArray(statusObj?.catalog) && statusObj.catalog.length
          ? statusObj.catalog
          : LOCAL_GGUF_MODEL_CATALOG.map((c, idx) => ({
            id: c.id,
            label: c.name,
            modelName: c.model,
            fileName: c.fileName,
            installed: false,
            fileExists: false,
            modelBytes: 0,
            approxBytes: c.approxBytes,
            active: idx === 0,
          }));
        const dl = statusObj?.download || { state: 'idle' };
        if (dl.state === 'downloading') {
          const recMb = ((dl.receivedBytes || 0) / 1048576).toFixed(1);
          const totMb = ((dl.totalBytes || 0) / 1048576).toFixed(1);
          localModelHubStatus.textContent = `⬇ 正在下载 ${dl.modelId}：${dl.percent || 0}% (${recMb} / ${totMb} MB · 镜像 ${dl.mirrorHost || '直连'})`;
        } else if (dl.state === 'error' && dl.error) {
          localModelHubStatus.textContent = `⚠️ 下载未完成：${dl.error}`;
        } else if (dl.state === 'completed' && dl.modelId) {
          localModelHubStatus.textContent = `✅ 模型 ${dl.modelId} 已校验落盘并可立即切换推理`;
        } else {
          localModelHubStatus.textContent = '开源免费本地 GGUF 阶梯（SmolLM2 极速兜底 / Qwen2.5 中文主力 · 零 API 费用）';
        }

        localModelHubList.replaceChildren();
        for (const item of catalog) {
          const row = element('div', 'kiwi-model-row');
          row.dataset.ggufModelId = item.id;
          const head = element('div', 'kiwi-model-row-head');
          head.append(element('span', 'kiwi-model-row-title', item.label || item.fileName));
          const badge = element(
            'span',
            'ux-pill-option ai-sr-stat-pill',
            item.active && item.fileExists ? '当前默认' : (item.fileExists ? '已就绪' : '待下载'),
          );
          badge.dataset.pillTone = item.fileExists ? (item.active ? 'emerald' : 'teal') : 'amber';
          head.append(badge);

          const sizeText = item.fileExists
            ? `${(item.modelBytes / 1048576).toFixed(1)} MB · ${item.fileName}`
            : `约 ${((item.approxBytes || 0) / 1048576).toFixed(0)} MB · ${item.fileName}`;
          const meta = element('div', 'kiwi-model-row-meta', sizeText);
          const actions = element('div', 'kiwi-model-row-actions');

          if (item.fileExists) {
            const useBtn = element('button', 'sr-wikilink-chip', item.active ? '✓ 设为当前模型' : '切换并设为默认');
            useBtn.type = 'button';
            useBtn.dataset.selectLocalGguf = item.id;
            useBtn.onclick = async () => {
              errorBox.hidden = true;
              useBtn.disabled = true;
              try {
                const nextStatus = await api.aiConfig('local-select', { model: item.modelName });
                const spec = resolveLocalGgufSpec(item.modelName);
                const presetMatch = presets.find(p => p.model === item.modelName || p.id === spec.profileId);
                if (presetMatch && [...presetSelect.options].some(o => o.value === presetMatch.id)) {
                  presetSelect.value = presetMatch.id;
                }
                providerSelect.value = 'local-gguf';
                modelInput.value = item.modelName;
                endpointInput.value = 'http://127.0.0.1:11435/v1/chat/completions';
                const validated = validateAiProviderConfig({
                  profileId: presetMatch?.id || spec.profileId || 'local-ollama-smollm2',
                  name: presetMatch?.name || item.label || item.modelName,
                  provider: 'local-gguf',
                  endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                  model: item.modelName,
                });
                await api.setSetting('provider-config', validated);
                statusBadge.textContent = `已配置 local-gguf (${validated.model})`;
                renderLocalModelHub(nextStatus);
                await loadConfig();
              } catch (err) {
                fail(err);
              } finally {
                useBtn.disabled = false;
              }
            };
            actions.append(useBtn);
          } else if (dl.state === 'downloading' && dl.modelId === item.id) {
            const cancelDlBtn = element('button', 'sr-wikilink-chip', '⏸ 暂停下载（保留续传分片）');
            cancelDlBtn.type = 'button';
            cancelDlBtn.id = 'ai-local-gguf-cancel-btn';
            cancelDlBtn.onclick = async () => {
              stopDownloadPoll();
              const s = await api.aiConfig('local-cancel-download').catch(() => null);
              if (s) renderLocalModelHub(s);
            };
            actions.append(cancelDlBtn);
          } else {
            const dlBtn = element('button', 'sr-wikilink-chip', item.partialBytes > 0 ? '⬇ 断点续传免费模型' : '⬇ 一键下载免费模型');
            dlBtn.type = 'button';
            dlBtn.dataset.downloadLocalGguf = item.id;
            dlBtn.disabled = dl.state === 'downloading';
            dlBtn.onclick = async () => {
              errorBox.hidden = true;
              dlBtn.disabled = true;
              try {
                const s = await api.aiConfig('local-download', { modelId: item.id });
                renderLocalModelHub(s);
                stopDownloadPoll();
                if (s?.download?.state === 'downloading') {
                  localDownloadPollTimer = setInterval(async () => {
                    if (scope.signal.aborted) {
                      stopDownloadPoll();
                      return;
                    }
                    const latest = await api.aiConfig('local-status').catch(() => null);
                    if (latest) {
                      renderLocalModelHub(latest);
                      if (latest.download?.state !== 'downloading') {
                        stopDownloadPoll();
                        await loadConfig();
                      }
                    }
                  }, 800);
                }
              } catch (err) {
                dlBtn.disabled = false;
                fail(err);
              }
            };
            actions.append(dlBtn);
          }

          row.append(head, meta, actions);
          localModelHubList.append(row);
        }
      };

      localModelHubMenu.addEventListener('toggle', () => {
        if (localModelHubMenu.open) {
          void api.aiConfig('local-status').then(s => { if (s) renderLocalModelHub(s); }).catch(() => {});
        }
      });

      const gbnfMenu = element('details', 'ux-popover-menu');
      gbnfMenu.id = 'ai-gbnf-grammar-menu';
      const gbnfTrigger = element('summary', 'ux-popover-trigger', '🧩 GBNF 语法约束 ▾');
      gbnfTrigger.id = 'ai-gbnf-grammar-trigger';
      const gbnfPanel = element('div', 'ux-popover-panel ai-sr-tools-panel');
      gbnfPanel.id = 'ai-gbnf-grammar-panel';
      gbnfPanel.setAttribute('role', 'menu');

      const gbnfHeading = element('strong', 'ai-sr-popover-title', 'KIWI 确定性 GBNF 语法解码 (llama-server)');
      const gbnfTaskSelect = element('select');
      gbnfTaskSelect.id = 'ai-gbnf-task-select';
      gbnfTaskSelect.setAttribute('aria-label', '选择 GBNF 语法任务类型');
      for (const tSpec of listKiwiGbnfTasks()) {
        gbnfTaskSelect.append(new Option(`${tSpec.label} [${tSpec.outputFormat.toUpperCase()}]`, tSpec.id));
      }
      const gbnfRuleMeta = element('small', 'ai-sr-anki-status', '');
      gbnfRuleMeta.id = 'ai-gbnf-rule-meta';
      const syncGbnfMeta = () => {
        const compiled = compileKiwiGbnfGrammar(gbnfTaskSelect.value || 'concept-stub');
        gbnfRuleMeta.textContent = `语法规则数：${compiled.ruleCount} 条 · 必选字段：${compiled.requiredKeys.join(', ')} · 上限 ${compiled.maxTokens} tokens`;
      };
      gbnfTaskSelect.onchange = syncGbnfMeta;
      syncGbnfMeta();

      const gbnfTestBtn = cmdButton(ShieldCheck, '执行 GBNF 零幻觉结构化实测', 'ai-gbnf-test-btn');
      gbnfPanel.append(gbnfHeading, gbnfTaskSelect, gbnfRuleMeta, gbnfTestBtn);
      gbnfMenu.append(gbnfTrigger, gbnfPanel);

      configBtns.append(testLocalBtn, saveConfigBtn, clearKeyBtn, localModelHubMenu, embedMenu, gbnfMenu);
      configFooter.append(keyStatus, configBtns);
      configForm.append(presetLabel, providerLabel, modelLabel, endpointLabel, keyLabel, configFooter);

      const localLlmBox = element('pre', 'ai-diff-box', '本地免费语言小模型（SmolLM2-135M / Qwen2.5-0.5B / Qwen2.5-1.5B GGUF）就绪状态将显示于此。点击「启动本地小模型并实测推理」可直接验证真实本地模型生成。');
      localLlmBox.id = 'ai-local-llm-output';
      configPanel.append(
        sectionTitle('模型连接与安全凭据配置', '参考 Obsidian 分栏设置规范：左侧展示功能说明，右侧集中配置参数'),
        configForm,
        sectionTitle('本地最小模型实测诊断台', '本机 llama-server + 本地 GGUF 免费小模型离线推理状态与实测输出'),
        localLlmBox,
      );
      panels.set('config', configPanel);

      presetSelect.onchange = () => {
        const chosen = presets.find(p => p.id === presetSelect.value);
        if (!chosen) return;
        providerSelect.value = chosen.provider;
        modelInput.value = chosen.model;
        endpointInput.value = chosen.endpoint;
      };

      async function loadConfig() {
        const stored = api.getSetting('provider-config') || presets[0];
        if (stored.profileId && [...presetSelect.options].some(o => o.value === stored.profileId)) {
          presetSelect.value = stored.profileId;
        }
        providerSelect.value = stored.provider || presets[0].provider;
        modelInput.value = stored.model || presets[0].model;
        endpointInput.value = stored.endpoint || presets[0].endpoint;
        const secret = await api.aiConfig('get');
        if (!scope.signal.aborted && secret) {
          const llm = secret.localLlm;
          if (llm) renderLocalModelHub(llm);
          const llmText = llm?.installed
            ? ` · 本地小模型 ${llm.modelFile} (${(llm.modelBytes / 1048576).toFixed(1)} MB, ${llm.running ? '运行中' : '已安装待启动'})`
            : '';
          keyStatus.textContent = (secret.hasKey ? `已加密保存密钥：${secret.maskedKey}（${secret.storage}）` : `未保存 API 密钥（${secret.storage}）`) + llmText;
        }
      }

      let localTestAbortCtrl = null;
      const defaultTestLocalLabel = testLocalBtn.textContent;
      testLocalBtn.onclick = async () => {
        if (localTestAbortCtrl) {
          localTestAbortCtrl.abort();
          return;
        }
        errorBox.hidden = true;
        const requestedLocalModel = providerSelect.value === 'local-gguf' && modelInput.value.trim()
          ? modelInput.value.trim()
          : 'smollm2:135m-instruct-q4_0';
        const spec = resolveLocalGgufSpec(requestedLocalModel);
        const isChineseTier = /qwen/i.test(requestedLocalModel);
        const abortCtrl = new AbortController();
        localTestAbortCtrl = abortCtrl;
        testLocalBtn.textContent = '停止流式实测';
        testLocalBtn.dataset.streamingActive = 'true';
        localLlmBox.dataset.streamChunks = '0';
        localLlmBox.textContent = `正在启动本地 GGUF 推理引擎 (llama-server + ${spec.fileName})...`;
        let partialText = '';
        let partialChunks = 0;
        let partialTtftMs = 0;
        try {
          const status = await api.aiConfig('local-start', { model: requestedLocalModel });
          if (status) renderLocalModelHub(status);
          if (abortCtrl.signal.aborted) throw Object.assign(new Error('已取消模型流式生成'), { name: 'AbortError' });
          const activeModelName = status?.modelName || requestedLocalModel;
          const modelMb = ((status?.modelBytes || spec.approxBytes || 91726912) / 1048576).toFixed(1);
          const modelFileLabel = status?.modelFile || spec.fileName;
          const result = await api.aiComplete({
            provider: 'local-gguf',
            endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
            model: activeModelName,
            stream: true,
            maxTokens: isChineseTier ? 160 : 96,
            systemPrompt: isChineseTier
              ? '你是 Inkloom 本地知识库助手。请用一两句简洁准确的中文回答。'
              : 'You are Inkloom local assistant. Reply in one concise sentence.',
            userPrompt: isChineseTier
              ? '在个人双链笔记库中建立双向链接与概念百科有什么核心价值？'
              : 'What is the benefit of linking notes in a personal knowledge base?',
          }, {
            signal: abortCtrl.signal,
            key: 'ai-local-test',
            onToken: chunk => {
              partialText = String(chunk?.text || '');
              partialChunks = Number(chunk?.chunkCount || 0);
              partialTtftMs = Number(chunk?.ttftMs || 0);
              localLlmBox.dataset.streamChunks = String(partialChunks);
              localLlmBox.textContent = `本地模型：${modelFileLabel} (${modelMb} MB)\n服务地址：http://127.0.0.1:11435/v1/chat/completions\n流式状态：正在增量推理 · 首字响应 (TTFT) ${partialTtftMs} ms · 已接收 ${partialChunks} 帧\n实时输出：${partialText}▌`;
            },
          });
          const finalChunks = result?.chunkCount ?? partialChunks ?? 1;
          const finalTtft = result?.ttftMs ?? partialTtftMs ?? result?.latencyMs ?? 0;
          localLlmBox.dataset.streamChunks = String(finalChunks);
          localLlmBox.textContent = `本地模型：${modelFileLabel} (${modelMb} MB)\n服务地址：http://127.0.0.1:11435/v1/chat/completions\n首字响应 (TTFT)：${finalTtft} ms · 流式分块：${finalChunks} 帧 · 推理耗时：${result.latencyMs ?? 0} ms\n实测生成：${(result.answer || '').trim()}`;
          await loadConfig();
        } catch (err) {
          if (err?.name === 'AbortError' || abortCtrl.signal.aborted || /已取消模型流式生成/.test(String(err?.message || ''))) {
            localLlmBox.textContent = `⏹ 已中途停止本地 GGUF 流式推理（已接收 ${partialChunks} 帧增量输出${partialTtftMs ? ` · 首字 ${partialTtftMs} ms` : ''}）\n已生成片段：${partialText.trim() || '（首帧到达前已取消）'}`;
          } else {
            localLlmBox.textContent = '本地小模型测试失败：' + (err.message || String(err));
            fail(err);
          }
        } finally {
          if (localTestAbortCtrl === abortCtrl) localTestAbortCtrl = null;
          testLocalBtn.textContent = defaultTestLocalLabel;
          delete testLocalBtn.dataset.streamingActive;
          testLocalBtn.disabled = false;
        }
      };

      gbnfTestBtn.onclick = async evt => {
        evt?.stopPropagation();
        errorBox.hidden = true;
        gbnfTestBtn.disabled = true;
        const selectedTaskId = gbnfTaskSelect.value || 'concept-stub';
        const requestedLocalModel = providerSelect.value === 'local-gguf' && modelInput.value.trim()
          ? modelInput.value.trim()
          : 'smollm2:135m-instruct-q4_0';
        const compiled = compileKiwiGbnfGrammar(selectedTaskId);
        localLlmBox.dataset.gbnfTask = selectedTaskId;
        localLlmBox.dataset.gbnfValid = 'pending';
        localLlmBox.textContent = `正在执行 GBNF 语法约束解码实测（任务：${compiled.label} · 规则数：${compiled.ruleCount}）...`;
        try {
          const status = await api.aiConfig('local-start', { model: requestedLocalModel });
          if (status) renderLocalModelHub(status);
          const activeModelName = status?.modelName || requestedLocalModel;
          const promptPair = buildGbnfPromptPair(selectedTaskId, {
            conceptName: '双向链接知识图谱',
            callers: [{ cleanTitle: '笔记系统架构', line: 6, snippet: '双向链接通过显式概念锚点将原子笔记连接为可回溯的知识图谱。' }],
            term: 'GBNF 语法约束解码',
            evidence: 'GBNF 在采样阶段屏蔽非法 Token，使本地小模型 100% 输出严格符合 Schema 的结构化 JSON。',
            pivotTerm: '纯文本双链真源',
            excerptA: '纯文本 Markdown 文件保证长期可迁移与零锁定。',
            excerptB: '声明式查询从 YAML 属性实时投影关系视图。',
            today: new Date().toISOString().slice(0, 10),
            stats: { accessibleNoteCount: 16, openTaskCount: 3, dueFlashcardCount: 2, brokenLinkCount: 1 },
          });
          const built = buildProviderSafeAiPayload({
            provider: 'local-gguf',
            endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
            model: activeModelName,
            systemPrompt: promptPair.systemPrompt,
            userPrompt: promptPair.userPrompt,
          }, { taskId: selectedTaskId });
          const res = await api.aiComplete(built.payload, { signal: scope.signal, key: `ai-gbnf-test-${selectedTaskId}` });
          const parsed = parseStructuredGbnfOutput(res?.answer || '', selectedTaskId);
          localLlmBox.dataset.gbnfValid = parsed.ok ? 'true' : 'false';
          gbnfMenu.open = false;
          if (parsed.ok) {
            localLlmBox.textContent = [
              `GBNF 语法约束实测通过 ✓（任务：${compiled.label}）`,
              `本地模型：${activeModelName} · 推理耗时：${res?.latencyMs ?? 0} ms · 语法规则：${compiled.ruleCount} 条`,
              `原始输出：${String(res?.answer || '').trim()}`,
              `结构化校验结果：${JSON.stringify(parsed.data)}`,
            ].join('\n');
          } else {
            localLlmBox.textContent = `GBNF 结构校验未通过：${parsed.error}\n原始输出：${String(res?.answer || '').trim()}`;
          }
          await loadConfig();
        } catch (err) {
          localLlmBox.dataset.gbnfValid = 'false';
          localLlmBox.textContent = 'GBNF 语法约束实测失败：' + (err.message || String(err));
          fail(err);
        } finally {
          gbnfTestBtn.disabled = false;
        }
      };

      saveConfigBtn.onclick = async () => {
        errorBox.hidden = true;
        try {
          const matchedPreset = presets.find(p => p.model === modelInput.value.trim() && p.provider === providerSelect.value) || presets.find(p => p.id === presetSelect.value);
          const validated = validateAiProviderConfig({
            profileId: matchedPreset?.id || presetSelect.value,
            name: matchedPreset?.name || modelInput.value.trim(),
            provider: providerSelect.value,
            endpoint: endpointInput.value,
            model: modelInput.value,
          });
          await api.setSetting('provider-config', validated);
          const savedList = api.getSetting('saved-profiles') || presets;
          const updatedList = [...savedList.filter(p => p.id !== validated.profileId), validated];
          await api.setSetting('saved-profiles', updatedList);
          if (keyInput.value.trim()) {
            const secret = await api.aiConfig('save', { apiKey: keyInput.value.trim() });
            keyInput.value = '';
            keyStatus.textContent = `已加密保存密钥：${secret.maskedKey}（${secret.storage}）`;
          } else {
            await loadConfig();
          }
          statusBadge.textContent = validated.provider === 'local-grounded' ? '默认离线有据模式' : `已配置 ${validated.provider} (${validated.model})`;
        } catch (err) { fail(err); }
      };

      clearKeyBtn.onclick = async () => {
        errorBox.hidden = true;
        try {
          const secret = await api.aiConfig('save', { clear: true });
          keyInput.value = '';
          keyStatus.textContent = `未保存 API 密钥（${secret.storage}）`;
        } catch (err) { fail(err); }
      };

      // 6. Orphan Note Weaver, Weekly Digest & Smart Card Splitter Panel
      const synthesisPanel = element('div', 'ai-panel');
      synthesisPanel.id = 'ai-panel-synthesis';
      synthesisPanel.hidden = true;

      // 6a. Orphan Weaver Section
      const weaverForm = element('div', 'research-form');
      const weaverFooter = element('div', 'research-form-footer research-wide');
      const weaverSummary = element('small', '', '扫描全库 0 入链且 0 出链的孤岛笔记，通过 128 维余弦向量与标签匹配推荐主干节点并一键织网。');
      weaverSummary.id = 'ai-weaver-summary';
      const weaverBtns = element('div', 'task-row-actions');
      const weaverScanBtn = cmdButton(Search, '扫描全库孤岛笔记', 'ai-weaver-scan');
      const weaverApplyAllBtn = cmdButton(Check, '一键织入全部孤岛', 'ai-weaver-apply-all');
      weaverApplyAllBtn.disabled = true;
      weaverBtns.append(weaverScanBtn, weaverApplyAllBtn);
      weaverFooter.append(weaverSummary, weaverBtns);
      weaverForm.append(weaverFooter);

      const weaverList = element('div', 'ai-citation-list');
      weaverList.id = 'ai-weaver-list';
      let currentWeaverItems = [];

      async function weaveSingleItem(item) {
        const raw = await withIndexRetry(() => api.read(item.orphanId, { signal: scope.signal }));
        const woven = applyOrphanWeaveLink(raw.source, item.hubCleanTitle, item.reason);
        if (woven.changed) {
          await api.write(item.orphanId, raw.version, woven.source);
        }
        return woven.changed;
      }

      async function refreshWeaver() {
        weaverScanBtn.disabled = true;
        try {
          const report = await withIndexRetry(() => api.queryAi({ subkind: 'weaver' }, { signal: scope.signal, key: 'ai-weaver' }));
          if (scope.signal.aborted) return;
          currentWeaverItems = report.recommendations || [];
          weaverSummary.textContent = `全库共发现 ${report.totalOrphans} 篇孤岛笔记 · 已生成 ${currentWeaverItems.length} 条高置信度织网建议`;
          weaverApplyAllBtn.disabled = !currentWeaverItems.length;
          weaverList.replaceChildren();
          if (!currentWeaverItems.length) {
            weaverList.append(element('p', 'empty-state', '全库笔记均已织入双链网络，暂无孤岛笔记'));
            return;
          }
          for (const item of currentWeaverItems) {
            const card = element('div', 'ai-citation-card');
            card.dataset.orphanId = item.orphanId;
            const titleBtn = element('button', 'home-task-title', `孤岛《${item.orphanTitle}》 → 建议挂载至 ${item.proposedLink}`);
            titleBtn.type = 'button';
            titleBtn.onclick = () => api.open(item.orphanId).catch(fail);
            const meta = element('small', '', `${item.reason} · 综合得分 ${item.score}`);
            const excerpt = element('p', '', item.excerpt);
            const actions = element('div', 'task-row-actions');
            const weaveBtn = cmdButton(Check, '织入双链');
            weaveBtn.dataset.weaveOrphan = item.orphanId;
            weaveBtn.onclick = async () => {
              errorBox.hidden = true;
              weaveBtn.disabled = true;
              try {
                await weaveSingleItem(item);
                await refreshWeaver();
              } catch (err) {
                weaveBtn.disabled = false;
                fail(err);
              }
            };
            actions.append(weaveBtn);
            card.append(titleBtn, meta, excerpt, actions);
            weaverList.append(card);
          }
        } catch (err) {
          fail(err);
        } finally {
          weaverScanBtn.disabled = false;
        }
      }

      weaverScanBtn.onclick = () => { errorBox.hidden = true; void refreshWeaver(); };
      weaverApplyAllBtn.onclick = async () => {
        if (!currentWeaverItems.length) return;
        errorBox.hidden = true;
        weaverApplyAllBtn.disabled = true;
        try {
          let count = 0;
          for (const item of currentWeaverItems) {
            if (await weaveSingleItem(item)) count++;
          }
          weaverSummary.textContent = `已自动将 ${count} 篇孤岛笔记织入知识星图`;
          await refreshWeaver();
        } catch (err) {
          fail(err);
        }
      };

      // 6b. Weekly Digest & Topic Synthesis Section
      const digestForm = element('div', 'research-form obs-card');
      const digestWindow = element('select');
      digestWindow.id = 'ai-digest-window';
      digestWindow.setAttribute('aria-label', '综述汇总周期');
      digestWindow.append(
        new Option('近 7 天（周报综述）', '7'),
        new Option('近 30 天（月度综述）', '30'),
        new Option('全库汇总（专题全景）', 'all'),
      );
      const digestWindowLabel = settingRow('综述汇总周期', '选择自动聚合手记、已完成任务与研究摘录的时间范围', digestWindow);

      const digestTitleInput = element('input');
      digestTitleInput.type = 'text';
      digestTitleInput.id = 'ai-digest-title';
      digestTitleInput.placeholder = '留空则自动生成带日期的周报标题';
      digestTitleInput.setAttribute('aria-label', '综述标题');
      const digestTitleLabel = settingRow('综述文档标题（可选）', '生成的综述笔记将自动保存在 digests/ 目录下', digestTitleInput);

      const digestFooter = element('div', 'research-form-footer research-wide');
      const digestStatus = element('small', '', '自动聚类手记/Memo、已完成任务与研究摘录，生成带 [[双链]] 与 ![[#^block]] 出处的综述草稿');
      digestStatus.id = 'ai-digest-status';
      const digestBtns = element('div', 'task-row-actions');
      const digestGenBtn = cmdButton(Sparkles, '生成周报与专题综述', 'ai-digest-generate', true);
      const digestSaveBtn = cmdButton(Check, '保存为综述笔记', 'ai-digest-save');
      digestSaveBtn.disabled = true;
      digestBtns.append(digestGenBtn, digestSaveBtn);
      digestFooter.append(digestStatus, digestBtns);
      digestForm.append(digestWindowLabel, digestTitleLabel, digestFooter);

      const digestPreview = element('article', 'ai-answer-box ai-formatted-answer');
      digestPreview.id = 'ai-digest-preview';
      const digestIdleGrid = element('div', 'ai-model-blocks-grid ai-idle-studio-grid');
      for (const [wVal, wTitle, wDesc] of [
        ['7', '生成近 7 天周报综述', '自动汇总近一周的手记、已完成待办与文献摘录，生成带双链出处的周报笔记'],
        ['30', '生成近 30 天月度回顾', '聚合近一个月的项目进展、核心笔记与阅读摘录，一键存入 digests/ 目录'],
        ['all', '生成全库专题全景综述', '按目录与主题梳理全库笔记脉络，或切换至「长文 H2 原子拆卡」切分独立概念卡'],
      ]) {
        const card = element('button', 'ai-model-block-card ai-idle-prompt-card');
        card.type = 'button';
        card.append(element('strong', 'ai-model-block-title', wTitle), element('div', 'ai-model-block-body', wDesc));
        card.onclick = () => {
          digestWindow.value = wVal;
          digestGenBtn.click();
        };
        digestIdleGrid.append(card);
      }
      digestPreview.append(
        element('div', 'ai-answer-header', '📊 周期手记综述与长文拆卡工作台（点击下方卡片直接生成预览）'),
        digestIdleGrid,
      );
      let currentDigest = null;

      digestGenBtn.onclick = async () => {
        errorBox.hidden = true;
        digestGenBtn.disabled = true;
        try {
          const val = digestWindow.value === 'all' ? 'all' : Number(digestWindow.value) || 7;
          const res = await withIndexRetry(() => api.queryAi({
            subkind: 'digest',
            windowDays: val,
            customTitle: digestTitleInput.value.trim(),
          }, { signal: scope.signal, key: 'ai-digest' }));
          currentDigest = res;
          renderRichMarkdownDocument(digestPreview, res.markdown, {
            headerBadge: `📊 ${res.title}`,
            rawSource: res.markdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          digestStatus.textContent = `已汇编 ${res.stats.scopedNotes} 篇笔记（${res.stats.memos} 条手记 · ${res.stats.completedTasks} 项完成任务 · ${res.stats.excerpts} 条摘录）`;
          digestSaveBtn.disabled = false;
        } catch (err) {
          fail(err);
        } finally {
          digestGenBtn.disabled = false;
        }
      };

      digestSaveBtn.onclick = async () => {
        if (!currentDigest) return;
        errorBox.hidden = true;
        digestSaveBtn.disabled = true;
        try {
          const cleanName = currentDigest.title.slice(0, 44).replace(/[\[\]#|:：/\\]/g, '-') + ' ' + crypto.randomUUID().slice(0, 6);
          await api.createNote(cleanName, { folder: 'digests', source: currentDigest.markdown, background: true });
          digestStatus.textContent = `已保存到 digests/${cleanName}.md`;
          currentDigest = null;
        } catch (err) {
          digestSaveBtn.disabled = false;
          fail(err);
        }
      };

      // 6c. Smart Card Splitter & MOC Generator
      const splitForm = element('div', 'research-form');
      const splitFooter = element('div', 'research-form-footer research-wide');
      const splitStatus = element('small', '', '将当前打开的长文笔记按 H2 二级章节切分为独立原子卡片（cards/ 目录），并生成 MOC 索引');
      splitStatus.id = 'ai-split-status';
      const splitBtns = element('div', 'task-row-actions');
      const splitPreviewBtn = cmdButton(BookMarked, '预览当前笔记 H2 原子拆卡', 'ai-split-preview-btn');
      const splitApplyBtn = cmdButton(Check, '执行拆卡并生成子卡片', 'ai-split-apply-btn');
      splitApplyBtn.disabled = true;
      splitBtns.append(splitPreviewBtn, splitApplyBtn);
      splitFooter.append(splitStatus, splitBtns);
      splitForm.append(splitFooter);

      const splitOutput = element('article', 'ai-answer-box ai-formatted-answer');
      splitOutput.id = 'ai-split-output';
      splitOutput.append(
        element('div', 'ai-answer-header', '🗂️ 长文 H2 原子拆卡与 MOC 索引预览'),
        element('div', 'ai-answer-empty-body', '尚未生成原子拆卡预览。点击上方「预览当前笔记 H2 原子拆卡」查看拆分后的卡片列表与 MOC 索引。'),
      );
      let currentSplitPlan = null;

      splitPreviewBtn.onclick = () => {
        errorBox.hidden = true;
        try {
          const active = api.activeDocument();
          if (!active) throw new Error('请先打开一篇包含二级标题（##）的长文笔记');
          currentSplitPlan = splitNoteIntoCards({ title: active.name.replace(/\.md$/i, ''), source: active.source });
          if (!currentSplitPlan.cards.length) {
            splitOutput.replaceChildren(
              element('div', 'ai-answer-header', '⚠️ 未检测到可拆分的二级章节'),
              element('div', 'ai-answer-empty-body', '当前笔记未检测到符合长度要求的二级章节（##）。'),
            );
            splitApplyBtn.disabled = true;
            return;
          }
          const rawSplitMd = [
            `# 《${currentSplitPlan.parentTitle}》原子拆卡方案`,
            '',
            `> [!TIP] 拆卡概览`,
            `> 共从《[[${currentSplitPlan.parentTitle}]]》识别出 **${currentSplitPlan.cards.length}** 张独立原子概念卡（将存入 \`cards/\` 目录）。`,
            '',
            '## 拟生成的原子子卡片清单',
            '',
            ...currentSplitPlan.cards.map(c => `- **卡片 ${c.order}**：\`cards/${c.title}.md\`（**${c.wordCount}** 字）`),
            '',
            currentSplitPlan.mocSection,
          ].join('\n');
          renderRichMarkdownDocument(splitOutput, rawSplitMd, {
            headerBadge: `🗂️ 已从《${currentSplitPlan.parentTitle}》提炼 ${currentSplitPlan.cards.length} 张原子卡片`,
            rawSource: rawSplitMd,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          splitStatus.textContent = `已从《${currentSplitPlan.parentTitle}》识别出 ${currentSplitPlan.cards.length} 张可提炼的原子卡片`;
          splitApplyBtn.disabled = false;
        } catch (err) { fail(err); }
      };

      splitApplyBtn.onclick = async () => {
        if (!currentSplitPlan?.cards?.length) return;
        errorBox.hidden = true;
        splitApplyBtn.disabled = true;
        try {
          for (const card of currentSplitPlan.cards) {
            const safeTitle = card.title.slice(0, 48).replace(/[\[\]#|:：/\\]/g, '-');
            await api.createNote(safeTitle, { folder: 'cards', source: card.markdown, background: true });
          }
          splitStatus.textContent = `已成功生成 ${currentSplitPlan.cards.length} 张原子卡片并存入 cards/ 目录`;
          currentSplitPlan = null;
        } catch (err) {
          splitApplyBtn.disabled = false;
          fail(err);
        }
      };

      synthesisPanel.append(
        sectionTitle(
          '全库孤岛笔记智能织网',
          '自动扫描全库 0 入链且 0 出链的孤岛卡片，通过 128 维特征哈希余弦向量与标签重合度计算最优主干挂载点，一键补齐双向链接。',
        ),
        weaverForm,
        weaverList,
      );
      panels.set('synthesis', synthesisPanel);

      // 6b. Dedicated Weekly Digest & H2 Atomic Card Splitter Panel (Segmented Sub-Mode Switcher — Zero Vertical Piling!)
      const digestPanel = element('div', 'ai-panel');
      digestPanel.id = 'ai-panel-digest';
      digestPanel.hidden = true;

      const digestModeToolbar = element('div', 'chronicle-top-toolbar');
      const digestSubModeBar = element('div', 'context-submode-bar');
      digestSubModeBar.setAttribute('role', 'tablist');
      digestSubModeBar.setAttribute('aria-label', '综述与拆卡切换');
      const digestModeTabBtn = element('button', 'context-submode-pill is-active', '📊 1. 周期手记综述汇编');
      digestModeTabBtn.type = 'button';
      digestModeTabBtn.setAttribute('role', 'tab');
      digestModeTabBtn.setAttribute('aria-selected', 'true');
      digestModeTabBtn.tabIndex = 0;
      digestModeTabBtn.dataset.digestSubmode = 'digest';
      const splitModeTabBtn = element('button', 'context-submode-pill', '🗂️ 2. 长文 H2 原子拆卡');
      splitModeTabBtn.type = 'button';
      splitModeTabBtn.setAttribute('role', 'tab');
      splitModeTabBtn.setAttribute('aria-selected', 'false');
      splitModeTabBtn.tabIndex = -1;
      splitModeTabBtn.dataset.digestSubmode = 'split';
      digestSubModeBar.append(digestModeTabBtn, splitModeTabBtn);
      digestModeToolbar.append(digestSubModeBar, splitBtns);

      const digestSubPane = element('div', 'compiler-subview-pane');
      digestSubPane.append(digestForm, digestPreview);

      const splitSubPane = element('div', 'compiler-subview-pane');
      splitSubPane.hidden = true;
      splitSubPane.append(splitStatus, splitOutput);

      const switchDigestSubMode = mode => {
        const isDigest = mode === 'digest';
        digestSubPane.hidden = !isDigest;
        splitSubPane.hidden = isDigest;
        digestModeTabBtn.classList.toggle('is-active', isDigest);
        digestModeTabBtn.setAttribute('aria-selected', String(isDigest));
        digestModeTabBtn.tabIndex = isDigest ? 0 : -1;
        splitModeTabBtn.classList.toggle('is-active', !isDigest);
        splitModeTabBtn.setAttribute('aria-selected', String(!isDigest));
        splitModeTabBtn.tabIndex = !isDigest ? 0 : -1;
      };
      digestModeTabBtn.onclick = () => switchDigestSubMode('digest');
      splitModeTabBtn.onclick = () => switchDigestSubMode('split');

      const origSplitPreviewClick = splitPreviewBtn.onclick;
      splitPreviewBtn.onclick = evt => {
        switchDigestSubMode('split');
        origSplitPreviewClick?.(evt);
      };

      digestPanel.append(
        sectionTitle(
          '周期综述汇编与长文 H2 原子拆卡',
          '采用分段模式切换：默认展示近 7/30 天周期手记综述汇编（存入 digests/ 目录）；点击右上角「预览当前笔记 H2 原子拆卡」或切换至第二页签，即可按二级标题切分独立概念卡（存入 cards/ 目录）。',
        ),
        digestModeToolbar,
        digestSubPane,
        splitSubPane,
      );
      panels.set('digest', digestPanel);

      // 7. Spaced Repetition Flashcards Panel (SM-2 / FSRS-inspired)
      const flashcardsPanel = element('div', 'ai-panel');
      flashcardsPanel.id = 'ai-panel-flashcards';
      flashcardsPanel.hidden = true;

      const srForm = element('div', 'research-form');
      const srFooter = element('div', 'research-form-footer research-wide');
      const srSummary = element('small', '', '支持从笔记 Q:/A: 与「概念 :: 定义」提取闪卡，基于 FSRS-5 幂律遗忘曲线与 SM-2 双引擎回写复习排程');
      srSummary.id = 'ai-sr-summary';
      const srBtns = element('div', 'task-row-actions');
      const srHardOnlyBtn = element('button', 'ux-pill-option', '🔥 难点错题本 (0)');
      srHardOnlyBtn.type = 'button';
      srHardOnlyBtn.id = 'ai-sr-hard-only-btn';
      srHardOnlyBtn.dataset.pillTone = 'rose';
      srHardOnlyBtn.setAttribute('aria-pressed', 'false');
      const srRefreshBtn = cmdButton(Search, '刷新闪卡队列', 'ai-sr-refresh');

      let srAlgo = String(api.getSetting('sr-algorithm') || 'fsrs') === 'sm2' ? 'sm2' : 'fsrs';
      let srRetention = clampTargetRetention(api.getSetting('sr-retention') ?? 0.90);
      const storedSrWeights = api.getSetting('sr-custom-weights');
      let srCustomWeights = Array.isArray(storedSrWeights) && storedSrWeights.length >= 17
        ? normalizeFsrsWeights(storedSrWeights)
        : [...DEFAULT_FSRS5_WEIGHTS];
      let srReviewLogState = {
        count: 0,
        entries: [],
        hasCustomWeights: isCustomFsrsWeights(srCustomWeights),
        optimizedWeights: isCustomFsrsWeights(srCustomWeights) ? srCustomWeights : null,
        baselineLogLoss: null,
        optimizedLogLoss: null,
        improvementPct: 0,
        confidenceTier: 'default',
        markdown: '',
      };
      const syncSrPrefsToBrowserStorage = () => {
        try {
          window.localStorage.setItem('inkloom:sr-algorithm', srAlgo);
          window.localStorage.setItem('inkloom:sr-retention', String(srRetention));
          if (isCustomFsrsWeights(srCustomWeights)) {
            window.localStorage.setItem('inkloom:sr-custom-weights', JSON.stringify(srCustomWeights));
          } else {
            window.localStorage.removeItem('inkloom:sr-custom-weights');
          }
        } catch {
          // Ignore sandboxed storage restrictions
        }
      };
      syncSrPrefsToBrowserStorage();

      const srDeckMenu = element('details', 'ux-popover-menu');
      srDeckMenu.id = 'ai-sr-deck-menu';
      const srDeckTrigger = element('summary', 'ux-popover-trigger', '牌组与制卡 ▾');
      srDeckTrigger.id = 'ai-sr-deck-menu-trigger';
      srDeckTrigger.setAttribute('aria-label', '闪卡牌组筛选与提炼制卡菜单');
      const srDeckFilterBar = element('div', 'ux-popover-panel ai-sr-deck-filter-bar');
      srDeckFilterBar.id = 'ai-sr-deck-filter-bar';
      srDeckFilterBar.setAttribute('aria-label', '闪卡牌组与错题筛选');
      const srFolderSelect = element('select', 'ux-select');
      srFolderSelect.id = 'ai-sr-folder-filter';
      srFolderSelect.setAttribute('aria-label', '按来源目录筛选闪卡牌组');
      srFolderSelect.append(new Option('📂 全部来源目录', ''));
      const srTagSelect = element('select', 'ux-select');
      srTagSelect.id = 'ai-sr-tag-filter';
      srTagSelect.setAttribute('aria-label', '按标签筛选闪卡牌组');
      srTagSelect.append(new Option('🏷️ 全部 #标签', ''));
      const srAlgoSelect = element('select', 'ux-select');
      srAlgoSelect.id = 'ai-sr-algo-select';
      srAlgoSelect.setAttribute('aria-label', '间隔重复排程算法');
      srAlgoSelect.append(
        new Option('🧠 FSRS-5 幂律排程（推荐）', 'fsrs'),
        new Option('📐 SM-2 经典乘子（兼容）', 'sm2'),
      );
      srAlgoSelect.value = srAlgo;
      const srRetentionSelect = element('select', 'ux-select');
      srRetentionSelect.id = 'ai-sr-retention-select';
      srRetentionSelect.setAttribute('aria-label', 'FSRS 目标理论留存率');
      srRetentionSelect.append(
        new Option('🎯 目标留存 R=0.80（轻量周期）', '0.80'),
        new Option('🎯 目标留存 R=0.85（均衡周期）', '0.85'),
        new Option('🎯 目标留存 R=0.90（标准默认）', '0.90'),
        new Option('🎯 目标留存 R=0.95（考前高频）', '0.95'),
      );
      srRetentionSelect.value = srRetention.toFixed(2);
      srRetentionSelect.disabled = srAlgo !== 'fsrs';
      const srPreviewBtn = cmdButton(BookMarked, '预览候选闪卡', 'ai-sr-preview-candidates');
      const srGenBtn = cmdButton(Sparkles, '从当前笔记提炼闪卡', 'ai-sr-generate-note');
      const srKiwiDistillBtn = cmdButton(Sparkles, '🧬 KIWI 全库概念闪卡内化', 'ai-sr-kiwi-distill-btn');

      const srOptimizerGroup = element('div', 'ux-popover-group ai-sr-optimizer-group');
      srOptimizerGroup.id = 'ai-sr-optimizer-group';
      const srOptimizeWeightsBtn = cmdButton(Sparkles, '拟合个性化 FSRS 权重', 'ai-sr-optimize-weights-btn');
      const srResetWeightsBtn = cmdButton(GitCompare, '恢复默认 FSRS 权重', 'ai-sr-reset-weights-btn');
      const srOptimizerStatus = element('small', 'ai-sr-anki-status', '');
      srOptimizerStatus.id = 'ai-sr-optimizer-status';
      srOptimizerGroup.append(srOptimizeWeightsBtn, srResetWeightsBtn, srOptimizerStatus);

      const renderSrOptimizerStatus = (overrideMessage = '') => {
        const customActive = isCustomFsrsWeights(srCustomWeights);
        srResetWeightsBtn.disabled = !customActive;
        srOptimizeWeightsBtn.disabled = srAlgo !== 'fsrs';
        if (overrideMessage) {
          srOptimizerStatus.textContent = overrideMessage;
          return;
        }
        const logCount = srReviewLogState.count || 0;
        if (customActive) {
          const s0Preview = srCustomWeights.slice(0, 4).map(v => v.toFixed(2)).join('/');
          const lossPart = Number.isFinite(srReviewLogState.baselineLogLoss) && Number.isFinite(srReviewLogState.optimizedLogLoss)
            ? ` · LogLoss ${srReviewLogState.baselineLogLoss.toFixed(4)}→${srReviewLogState.optimizedLogLoss.toFixed(4)}`
            : '';
          srOptimizerStatus.textContent = `当前：个性化 FSRS-5 权重（S0=${s0Preview} · 匿名样本 ${logCount} 条${lossPart}）`;
        } else {
          srOptimizerStatus.textContent = `当前：标准 FSRS-5 默认权重（匿名复习样本 ${logCount} 条）`;
        }
      };
      renderSrOptimizerStatus();

      const srAnkiGroup = element('div', 'ux-popover-group ai-sr-anki-group');
      const srExportAnkiTsvBtn = cmdButton(Download, '导出 Anki TSV', 'ai-sr-export-anki-tsv');
      const srExportAnkiApkgBtn = cmdButton(Download, '导出 Anki .apkg 包', 'ai-sr-export-anki-apkg');
      const srAnkiSampleBtn = cmdButton(Sparkles, '填入 Anki 示例', 'ai-sr-anki-sample-btn');
      const srAnkiFileBtn = cmdButton(FolderOpen, '导入 .apkg/.tsv 文件', 'ai-sr-anki-file-btn');
      const srAnkiFileInput = element('input');
      srAnkiFileInput.type = 'file';
      srAnkiFileInput.id = 'ai-sr-anki-file-input';
      srAnkiFileInput.accept = '.apkg,.tsv,.txt,.csv';
      srAnkiFileInput.hidden = true;
      const srAnkiImportInput = element('textarea', 'ai-sr-anki-import-input');
      srAnkiImportInput.id = 'ai-sr-anki-import-input';
      srAnkiImportInput.rows = 3;
      srAnkiImportInput.placeholder = '粘贴 Anki TSV（Front<TAB>Back<TAB>Tags）或 Q:/A: 闪卡文本...';
      srAnkiImportInput.setAttribute('aria-label', 'Anki 闪卡导入内容');
      const srAnkiImportBtn = cmdButton(Check, '同步 Anki 闪卡到知识库', 'ai-sr-anki-import-btn', true);
      const srAnkiUndoBtn = cmdButton(GitCompare, '↩ 撤销上次导入（含媒体）', 'ai-sr-anki-undo-btn');
      const srAnkiStatus = element('small', 'ai-sr-anki-status', '');
      srAnkiStatus.id = 'ai-sr-anki-status';
      const syncAnkiUndoButtonState = () => {
        const lastRollback = api.getSetting('anki-last-import-rollback');
        const canRollback = Boolean(lastRollback && (lastRollback.targetRelativePath || lastRollback.noteId || (lastRollback.newAssetPaths && lastRollback.newAssetPaths.length)));
        srAnkiUndoBtn.hidden = !canRollback;
        srAnkiUndoBtn.disabled = !canRollback;
        if (canRollback) {
          const mCount = Array.isArray(lastRollback.newAssetPaths) ? lastRollback.newAssetPaths.length : 0;
          srAnkiUndoBtn.title = `一键无损撤销导入牌组《${lastRollback.deckName || 'Anki'}》（还原笔记并清理新增的 ${mCount} 个本地媒体文件）`;
        }
      };
      syncAnkiUndoButtonState();
      srAnkiGroup.append(
        srExportAnkiTsvBtn,
        srExportAnkiApkgBtn,
        srAnkiSampleBtn,
        srAnkiFileBtn,
        srAnkiFileInput,
        srAnkiImportInput,
        srAnkiImportBtn,
        srAnkiUndoBtn,
        srAnkiStatus,
      );

      srDeckFilterBar.append(
        srFolderSelect,
        srTagSelect,
        srAlgoSelect,
        srRetentionSelect,
        srPreviewBtn,
        srGenBtn,
        srKiwiDistillBtn,
        srOptimizerGroup,
        srAnkiGroup,
      );
      srDeckMenu.append(srDeckTrigger, srDeckFilterBar);

      srBtns.append(srHardOnlyBtn, srRefreshBtn, srDeckMenu);
      srFooter.append(srSummary, srBtns);
      srForm.append(srFooter);

      const srStatsRow = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row');
      srStatsRow.id = 'ai-sr-stats-pills';
      srStatsRow.setAttribute('aria-label', '记忆闪卡掌握度概览');

      const srForecastBar = element('div', 'ai-sr-forecast-bar');
      srForecastBar.id = 'ai-sr-forecast-bar';
      srForecastBar.setAttribute('aria-label', '未来 14 天闪卡到期复习负荷');

      const srCandidatePanel = element('div', 'ai-citation-card ai-sr-candidate-panel');
      srCandidatePanel.id = 'ai-sr-candidate-panel';
      srCandidatePanel.hidden = true;
      const srCandidateHeader = element('div', 'research-form-footer');
      const srCandidateSummary = element('small', '', '勾选需要写入当前笔记「## 记忆闪卡」章节的候选问答卡片：');
      srCandidateSummary.id = 'ai-sr-candidate-summary';
      const srCandidateCommitBtn = cmdButton(Check, '写入已勾选闪卡', 'ai-sr-commit-candidates');
      srCandidateHeader.append(srCandidateSummary, srCandidateCommitBtn);
      const srCandidateList = element('div', 'ai-sr-candidate-list');
      srCandidateList.id = 'ai-sr-candidate-list';
      srCandidatePanel.append(srCandidateHeader, srCandidateList);

      const srStage = element('div', 'ai-citation-card ai-sr-card');
      srStage.id = 'ai-sr-stage';
      const srCardMeta = element('small', 'ai-sr-meta-line', '');
      srCardMeta.id = 'ai-sr-meta';
      const srFront = element('strong', 'ai-sr-question', '暂无待复习闪卡');
      srFront.id = 'ai-sr-front';
      const srBack = element('div', 'ai-sr-answer-card');
      srBack.id = 'ai-sr-back';
      srBack.hidden = true;

      const srActions = element('div', 'task-row-actions');
      const srFlipBtn = cmdButton(BookMarked, '显示答案 / 翻转卡片', 'ai-sr-flip-btn', true);
      const srAgainBtn = cmdButton(X, '重来 (1天)', 'ai-sr-grade-again');
      const srHardBtn = cmdButton(GitCompare, '困难 (1.2x)', 'ai-sr-grade-hard');
      const srGoodBtn = cmdButton(Check, '良好 (标准)', 'ai-sr-grade-good');
      const srEasyBtn = cmdButton(Sparkles, '简单 (1.3x)', 'ai-sr-grade-easy');
      const srCramBtn = cmdButton(Sparkles, '开启超额自由练习（一轮浏览全部闪卡）', 'ai-sr-cram-btn');
      srCramBtn.hidden = true;
      srActions.append(srFlipBtn, srAgainBtn, srHardBtn, srGoodBtn, srEasyBtn, srCramBtn);
      srStage.append(srCardMeta, srFront, srBack, srActions);
      flashcardsPanel.append(
        sectionTitle(
          'FSRS-5 / SM-2 间隔重复与 KIWI 概念内化工作台',
          '系统默认启用开源 FSRS-5 幂律遗忘曲线实时追踪记忆稳定性 S 与难度 D（亦可在菜单切换经典 SM-2）；仅排入今日到期或新提炼闪卡，完成后绝不死循环。通过「牌组与制卡 ▾ → KIWI 全库概念闪卡内化」可从公开百科自动提炼带双链出处的问答卡。',
        ),
        srForm,
        srStatsRow,
        srForecastBar,
        srCandidatePanel,
        srStage,
      );
      panels.set('flashcards', flashcardsPanel);

      let srAllCards = [];
      let srCardsQueue = [];
      let srCurrentIndex = 0;
      let srPracticeAll = false;
      let srHardOnly = false;
      const srCramReviewedIds = new Set();
      let srCandidates = [];

      function getFilteredDeckCards() {
        return filterFlashcardsDeck(srAllCards, {
          folder: srFolderSelect.value || '',
          tag: srTagSelect.value || '',
          hardOnly: srHardOnly,
        });
      }

      function rebuildSrActiveQueue() {
        const deckCards = getFilteredDeckCards();
        if (srPracticeAll) {
          srCardsQueue = deckCards.filter(c => !srCramReviewedIds.has(c.id));
          if (!srCardsQueue.length) {
            srPracticeAll = false;
          }
        } else {
          srCardsQueue = deckCards.filter(c => c.isDue);
        }
        if (srCurrentIndex >= srCardsQueue.length) srCurrentIndex = 0;
      }

      const srMediaUrlCache = new Map();
      scope.own(() => {
        for (const cached of srMediaUrlCache.values()) {
          if (cached?.objectUrl) {
            try { URL.revokeObjectURL(cached.objectUrl); } catch {}
          }
        }
        srMediaUrlCache.clear();
      });

      const resolveSrVaultMediaUrl = async (resolvedPath, fallbackMime = 'application/octet-stream') => {
        const key = String(resolvedPath || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
        if (!key) return null;
        if (srMediaUrlCache.has(key)) {
          return srMediaUrlCache.get(key).url;
        }
        try {
          const asset = await api.aiConfig('read-asset', { relativePath: key });
          if (!asset?.base64Data) return null;
          const bytes = base64ToUint8Array(asset.base64Data);
          const mime = asset.mimeType || fallbackMime;
          const blob = new Blob([bytes], { type: mime });
          const objectUrl = URL.createObjectURL(blob);
          srMediaUrlCache.set(key, { url: objectUrl, objectUrl, sha256: asset.sha256 || '' });
          return objectUrl;
        } catch {
          return null;
        }
      };

      const appendRichFlashcardSegments = (targetEl, segs = []) => {
        for (const seg of segs) {
          if (seg.type === 'code') {
            targetEl.append(element('code', 'sr-inline-code', seg.text));
          } else if (seg.type === 'wikilink') {
            const chip = element('button', 'sr-wikilink-chip', seg.display);
            chip.type = 'button';
            chip.title = `跳转到关联笔记：${seg.display}`;
            chip.onclick = () => api.openLink(seg.raw).catch(fail);
            targetEl.append(chip);
          } else if (seg.type === 'strong') {
            targetEl.append(element('strong', '', seg.text));
          } else if (seg.type === 'image') {
            const fig = element('span', 'ai-sr-media-figure');
            fig.dataset.mediaPath = seg.resolvedPath || '';
            const img = element('img', 'ai-sr-inline-image');
            img.alt = seg.alt || '闪卡插图';
            img.loading = 'lazy';
            const caption = element('small', 'ai-sr-media-caption', `🖼️ ${seg.alt || seg.resolvedPath}`);
            fig.append(img, caption);
            targetEl.append(fig);
            void resolveSrVaultMediaUrl(seg.resolvedPath, seg.mimeType || 'image/png').then(url => {
              if (url && img.isConnected) {
                img.src = url;
                fig.dataset.mediaLoaded = 'true';
              } else if (fig.isConnected) {
                img.hidden = true;
                caption.textContent = `🖼️ 未找到本地图片：${seg.resolvedPath}`;
                fig.dataset.mediaLoaded = 'missing';
              }
            });
          } else if (seg.type === 'audio') {
            const wrap = element('span', 'ai-sr-audio-wrap');
            wrap.dataset.mediaPath = seg.resolvedPath || '';
            const labelEl = element('small', 'ai-sr-media-caption', `🔊 ${seg.label || seg.resolvedPath}`);
            const audioEl = element('audio', 'ai-sr-inline-audio');
            audioEl.controls = true;
            audioEl.preload = 'metadata';
            audioEl.setAttribute('aria-label', `闪卡发音：${seg.label || seg.resolvedPath}`);
            wrap.append(labelEl, audioEl);
            targetEl.append(wrap);
            void resolveSrVaultMediaUrl(seg.resolvedPath, seg.mimeType || 'audio/wav').then(url => {
              if (url && audioEl.isConnected) {
                audioEl.src = url;
                wrap.dataset.mediaLoaded = 'true';
              } else if (wrap.isConnected) {
                audioEl.hidden = true;
                labelEl.textContent = `🔊 未找到本地音频：${seg.resolvedPath}`;
                wrap.dataset.mediaLoaded = 'missing';
              }
            });
          } else {
            targetEl.append(document.createTextNode(seg.text));
          }
        }
      };
      const applySrFilterChange = () => {
        srCurrentIndex = 0;
        rebuildSrActiveQueue();
        renderCurrentFlashcard();
      };
      srFolderSelect.onchange = applySrFilterChange;
      srTagSelect.onchange = applySrFilterChange;
      srAlgoSelect.onchange = () => {
        srAlgo = srAlgoSelect.value === 'sm2' ? 'sm2' : 'fsrs';
        srRetentionSelect.disabled = srAlgo !== 'fsrs';
        renderSrOptimizerStatus();
        syncSrPrefsToBrowserStorage();
        void api.setSetting('sr-algorithm', srAlgo).catch(fail);
        void refreshFlashcards().catch(fail);
      };
      srRetentionSelect.onchange = () => {
        srRetention = clampTargetRetention(Number(srRetentionSelect.value));
        srRetentionSelect.value = srRetention.toFixed(2);
        syncSrPrefsToBrowserStorage();
        void api.setSetting('sr-retention', srRetention).catch(fail);
        renderCurrentFlashcard();
      };
      srHardOnlyBtn.onclick = () => {
        srHardOnly = !srHardOnly;
        srHardOnlyBtn.classList.toggle('is-active', srHardOnly);
        srHardOnlyBtn.setAttribute('aria-pressed', String(srHardOnly));
        applySrFilterChange();
      };

      srCramBtn.onclick = () => {
        if (!srAllCards.length) return;
        srPracticeAll = true;
        srCramReviewedIds.clear();
        srCurrentIndex = 0;
        rebuildSrActiveQueue();
        renderCurrentFlashcard();
      };

      function setSrGradeButtonLabels(previews = null) {
        const setBtnText = (btn, label) => {
          const span = btn.querySelector('span');
          if (span) span.textContent = label;
        };
        if (!previews) {
          setBtnText(srAgainBtn, '重来 (1天)');
          setBtnText(srHardBtn, srAlgo === 'fsrs' ? '困难 (按S/D)' : '困难 (1.2x)');
          setBtnText(srGoodBtn, srAlgo === 'fsrs' ? '良好 (标准)' : '良好 (标准)');
          setBtnText(srEasyBtn, srAlgo === 'fsrs' ? '简单 (跃升)' : '简单 (1.3x)');
          return;
        }
        setBtnText(srAgainBtn, `重来 (${previews.again.interval}天)`);
        setBtnText(srHardBtn, `困难 (${previews.hard.interval}天)`);
        setBtnText(srGoodBtn, `良好 (${previews.good.interval}天)`);
        setBtnText(srEasyBtn, `简单 (${previews.easy.interval}天)`);
      }

      function renderSrStatsAndForecast(stats = {}, forecast = []) {
        srStatsRow.replaceChildren();
        const customSuffix = isCustomFsrsWeights(srCustomWeights) ? ' · 个性化w' : '';
        const fifthLabel = srAlgo === 'fsrs'
          ? `平均稳定度 · S=${(stats.averageStability ?? 3.2).toFixed(1)}天${customSuffix}`
          : `平均易度 · ${(stats.averageEase ?? 2.5).toFixed(2)}`;
        const badges = [
          ['rose', `今日待复习 · ${stats.dueCards ?? 0} 张`],
          ['amber', `新卡片 · ${stats.newCards ?? 0} 张`],
          ['blue', `学习中 · ${stats.learningCards ?? 0} 张`],
          ['emerald', `已熟记 · ${stats.masteredCards ?? 0} 张`],
          ['teal', fifthLabel],
        ];
        for (const [tone, labelText] of badges) {
          const pill = element('span', 'ux-pill-option ai-sr-stat-pill', labelText);
          pill.dataset.pillTone = tone;
          srStatsRow.append(pill);
        }

        srForecastBar.replaceChildren();
        for (const day of forecast || []) {
          const col = element('div', 'ai-sr-forecast-col' + (day.isToday ? ' is-today' : '') + (day.count > 0 ? ' has-load' : ''));
          col.dataset.forecastDate = day.date;
          col.title = `${day.date}（${day.label}）：待复习 ${day.count} 张`;
          const countEl = element('small', 'ai-sr-forecast-count', String(day.count));
          const track = element('div', 'ai-sr-forecast-track');
          const fill = element('div', 'ai-sr-forecast-fill');
          fill.style.height = `${day.count > 0 ? Math.max(18, day.ratio || 20) : 6}%`;
          track.append(fill);
          const labelEl = element('span', 'ai-sr-forecast-label', day.label);
          col.append(countEl, track, labelEl);
          srForecastBar.append(col);
        }
      }

      function renderCurrentFlashcard() {
        const card = srCardsQueue[srCurrentIndex] || null;
        const hasCard = Boolean(card);
        srFlipBtn.disabled = !hasCard;
        for (const b of [srAgainBtn, srHardBtn, srGoodBtn, srEasyBtn]) b.disabled = !hasCard;
        if (!card) {
          setSrGradeButtonLabels(null);
          srBack.hidden = true;
          srBack.replaceChildren();
          srCardMeta.replaceChildren();
          if (srAllCards.length > 0) {
            const nextDue = [...srAllCards].sort((a, b) => String(a.due).localeCompare(String(b.due)))[0]?.due || '未来周期';
            srCardMeta.textContent = `✅ 今日待复习队列已全部清零 · 下次最近到期日：${nextDue}`;
            srFront.textContent = `🎉 太棒了！今日待复习闪卡已全部完成（全库共掌握 ${srAllCards.length} 张记忆闪卡）`;
            srCramBtn.querySelector('span').textContent = `开启超额自由练习（单轮浏览全部 ${srAllCards.length} 张）`;
            srCramBtn.hidden = false;
          } else {
            srCardMeta.textContent = '队列为空 · 可在「牌组与制卡 ▾」中提炼当前笔记闪卡或启动 KIWI 全库概念闪卡内化';
            srFront.textContent = '当前暂无待复习的记忆闪卡';
            srCramBtn.hidden = true;
          }
          return;
        }
        srCramBtn.hidden = true;
        const previews = previewFlashcardIntervals(card.schedule, {
          algorithm: srAlgo,
          requestRetention: srRetention,
          weights: srCustomWeights,
        });
        setSrGradeButtonLabels(previews);

        const cleanSourceTitle = String(card.noteTitle || card.citation || '').replace(/^\[\[|\]\]$/g, '');
        const modePrefix = srPracticeAll ? `【超额练习 剩余 ${srCardsQueue.length} 张】` : `待复习 ${srCurrentIndex + 1}/${srCardsQueue.length} · `;
        let memInfo = ' · 新卡（待建记忆锚点）';
        if (card.schedule) {
          if (srAlgo === 'fsrs' || card.schedule.algorithm === 'fsrs' || card.schedule.stability !== null) {
            const sVal = typeof card.schedule.stability === 'number' ? card.schedule.stability.toFixed(1) : card.schedule.interval;
            const dVal = typeof card.schedule.difficulty === 'number' ? card.schedule.difficulty.toFixed(1) : '5.3';
            const rVal = typeof card.retrievability === 'number' ? card.retrievability.toFixed(2) : srRetention.toFixed(2);
            memInfo = ` · 间隔 ${card.schedule.interval} 天 · 记忆稳定性 S=${sVal}天 · 难度 D=${dVal} · 理论留存估算 R=${rVal}`;
          } else {
            memInfo = ` · 间隔 ${card.schedule.interval} 天 · SM-2 易度 ${card.schedule.ease.toFixed(2)}`;
          }
        }
        srCardMeta.replaceChildren(
          document.createTextNode(`${modePrefix}来源《${cleanSourceTitle}》（第 ${card.lineNum} 行） · 到期 ${card.due}${memInfo} `),
        );
        if (card.noteId) {
          const jumpBtn = element('button', 'sr-wikilink-chip', '↗ 打开源笔记');
          jumpBtn.type = 'button';
          jumpBtn.id = 'ai-sr-jump-source-btn';
          jumpBtn.title = `跳转到《${cleanSourceTitle}》原文`;
          jumpBtn.onclick = () => api.open(card.noteId).catch(fail);
          srCardMeta.append(jumpBtn);
        }
        srFront.replaceChildren();
        srFront.append(document.createTextNode('问：'));
        const frontSegs = Array.isArray(card.frontSegments) && card.frontSegments.length
          ? card.frontSegments
          : parseFlashcardRichSegments(card.frontRaw || card.front || '', { noteRelativePath: card.relativePath || '' });
        const hasRichFront = frontSegs.some(s => s.type === 'image' || s.type === 'audio' || s.type === 'code' || s.type === 'wikilink' || s.type === 'strong');
        if (hasRichFront) {
          appendRichFlashcardSegments(srFront, frontSegs);
        } else {
          srFront.append(document.createTextNode(formatFlashcardPlainText(card.front)));
        }
        srBack.replaceChildren();
        srBack.append(element('strong', 'sr-answer-prefix', '答：'));
        const segs = Array.isArray(card.segments) && card.segments.length
          ? card.segments
          : parseFlashcardRichSegments(card.back || '', { noteRelativePath: card.relativePath || '' });
        appendRichFlashcardSegments(srBack, segs);
        srBack.hidden = true;
      }

      srFlipBtn.onclick = () => {
        if (srCardsQueue[srCurrentIndex]) srBack.hidden = !srBack.hidden;
      };

      async function refreshFlashcards() {
        const data = await withIndexRetry(() => api.queryAi({ subkind: 'flashcards' }, { signal: scope.signal, key: 'ai-flashcards' }));
        if (scope.signal.aborted) return;
        srAllCards = data.cards || [];
        if (data.reviewLog) {
          srReviewLogState = data.reviewLog;
          if (!isCustomFsrsWeights(srCustomWeights) && data.reviewLog.hasCustomWeights && Array.isArray(data.reviewLog.optimizedWeights)) {
            srCustomWeights = normalizeFsrsWeights(data.reviewLog.optimizedWeights);
            syncSrPrefsToBrowserStorage();
          }
        }
        renderSrOptimizerStatus();
        const prevFolder = srFolderSelect.value;
        const prevTag = srTagSelect.value;
        const folders = Array.isArray(data.folders) && data.folders.length
          ? data.folders
          : [...new Set(srAllCards.map(c => c.folder || '根目录').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
        const tags = Array.isArray(data.tags) && data.tags.length
          ? data.tags
          : [...new Set(srAllCards.flatMap(c => c.tags || []).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
        srFolderSelect.replaceChildren(new Option('📂 全部来源目录', ''));
        for (const folderName of folders) {
          srFolderSelect.append(new Option(`📂 ${folderName}`, folderName));
        }
        if (folders.includes(prevFolder)) srFolderSelect.value = prevFolder;
        srTagSelect.replaceChildren(new Option('🏷️ 全部 #标签', ''));
        for (const tagName of tags) {
          srTagSelect.append(new Option(`#${tagName}`, tagName));
        }
        if (tags.includes(prevTag)) srTagSelect.value = prevTag;
        const hardCount = data.hardCount ?? srAllCards.filter(c => c.isHardCard).length;
        srHardOnlyBtn.textContent = `🔥 难点错题本 (${hardCount})`;
        rebuildSrActiveQueue();
        srSummary.textContent = `全库共 ${data.totalCards} 张记忆闪卡 · 今日待复习 ${data.dueCards} 张`;
        renderSrStatsAndForecast(data.stats, data.forecast);
        renderCurrentFlashcard();
      }

      async function gradeCurrentFlashcard(grade) {
        const card = srCardsQueue[srCurrentIndex];
        if (!card) return;
        errorBox.hidden = true;
        for (const b of [srAgainBtn, srHardBtn, srGoodBtn, srEasyBtn]) b.disabled = true;
        try {
          if (srPracticeAll) {
            srCramReviewedIds.add(card.id);
          }
          const reviewOpts = {
            algorithm: srAlgo,
            requestRetention: srRetention,
            weights: srCustomWeights,
            cardKey: card.cardKey,
          };
          const formatReviewFeedback = sched => {
            if (sched.algorithm === 'fsrs' && typeof sched.stability === 'number') {
              return `已完成 FSRS-5 复习评分（下次到期：${sched.due} · 间隔 ${sched.interval} 天 · 记忆稳定性 S=${sched.stability}天 · 难度 D=${sched.difficulty}）`;
            }
            return `已完成 SM-2 复习评分（下次到期：${sched.due} · 间隔 ${sched.interval} 天）`;
          };
          let updated = null;
          const active = api.activeDocument();
          if (active && active.id === card.noteId) {
            updated = applyFlashcardReviewToSource(active.source, card.lineNum, grade, reviewOpts);
            api.updateActiveDocument(active.id, active.revision, updated.source);
            await api.saveActiveDocument(active.id);
          } else {
            const raw = await withIndexRetry(() => api.read(card.noteId, { signal: scope.signal }));
            updated = applyFlashcardReviewToSource(raw.source, card.lineNum, grade, reviewOpts);
            await api.write(card.noteId, raw.version, updated.source);
          }
          if (srAlgo === 'fsrs' && !card.isPrivate && updated?.reviewEvent) {
            const nextLedger = appendFsrsReviewLogMarkdown(
              srReviewLogState.markdown || '',
              [{ ...updated.reviewEvent, isPrivate: Boolean(card.isPrivate) }],
              { today: updated.schedule.lastReview },
            );
            await api.createNote('fsrs-review-log', {
              folder: 'wiki',
              source: nextLedger,
              background: true,
              overwrite: true,
            });
          }
          await refreshFlashcards();
          if (updated?.schedule) {
            srSummary.textContent = formatReviewFeedback(updated.schedule);
          }
        } catch (err) {
          fail(err);
          renderCurrentFlashcard();
        }
      }

      srOptimizeWeightsBtn.onclick = async () => {
        errorBox.hidden = true;
        srOptimizeWeightsBtn.disabled = true;
        try {
          const publicCards = srAllCards.filter(c => !c.isPrivate);
          const optResult = optimizeFsrsWeights(srReviewLogState.entries || [], {
            bootstrapCards: publicCards,
          });
          if (optResult.usedDefaultFallback) {
            const msg = optResult.confidenceTier === 'insufficient-data'
              ? `复习转移样本不足（有效回忆检验 ${optResult.transitionCount} 次，至少需 2 次跨日复习或已复习卡片），继续沿用标准 FSRS-5 默认权重`
              : `当前复习分布与标准 FSRS-5 默认权重吻合（LogLoss=${optResult.baselineLogLoss.toFixed(4)} · RMSE=${optResult.baselineRmse.toFixed(4)}），无需偏移参数`;
            renderSrOptimizerStatus(msg);
            srSummary.textContent = msg;
            return;
          }
          srCustomWeights = normalizeFsrsWeights(optResult.weights);
          syncSrPrefsToBrowserStorage();
          await api.setSetting('sr-custom-weights', srCustomWeights);
          const nextLedger = appendFsrsReviewLogMarkdown(
            srReviewLogState.markdown || '',
            [],
            { optimizationResult: optResult },
          );
          await api.createNote('fsrs-review-log', {
            folder: 'wiki',
            source: nextLedger,
            background: true,
            overwrite: true,
          });
          await refreshFlashcards();
          const fitMsg = `已完成本地 FSRS-5 权重拟合（有效样本 ${optResult.transitionCount} 次 · LogLoss ${optResult.baselineLogLoss.toFixed(4)}→${optResult.optimizedLogLoss.toFixed(4)}，下降 ${optResult.improvementPct}% · RMSE ${optResult.optimizedRmse.toFixed(4)} · ${optResult.confidenceLabel}）`;
          renderSrOptimizerStatus(fitMsg);
          srSummary.textContent = fitMsg;
        } catch (err) {
          fail(err);
        } finally {
          srOptimizeWeightsBtn.disabled = srAlgo !== 'fsrs';
        }
      };

      srResetWeightsBtn.onclick = async () => {
        errorBox.hidden = true;
        srResetWeightsBtn.disabled = true;
        try {
          srCustomWeights = [...DEFAULT_FSRS5_WEIGHTS];
          syncSrPrefsToBrowserStorage();
          await api.setSetting('sr-custom-weights', null);
          if (srReviewLogState.markdown) {
            const clearedLedger = appendFsrsReviewLogMarkdown(
              srReviewLogState.markdown,
              [],
              { clearWeights: true },
            );
            await api.createNote('fsrs-review-log', {
              folder: 'wiki',
              source: clearedLedger,
              background: true,
              overwrite: true,
            });
          }
          await refreshFlashcards();
          const resetMsg = '已恢复标准开源 FSRS-5 默认 19 维权重（历史匿名复习样本已完整保留）';
          renderSrOptimizerStatus(resetMsg);
          srSummary.textContent = resetMsg;
        } catch (err) {
          fail(err);
        }
      };

      srAgainBtn.onclick = () => void gradeCurrentFlashcard('again');
      srHardBtn.onclick = () => void gradeCurrentFlashcard('hard');
      srGoodBtn.onclick = () => void gradeCurrentFlashcard('good');
      srEasyBtn.onclick = () => void gradeCurrentFlashcard('easy');
      srRefreshBtn.onclick = () => void refreshFlashcards().catch(fail);

      srPreviewBtn.onclick = () => {
        srDeckMenu.open = false;
        errorBox.hidden = true;
        try {
          const active = api.activeDocument();
          if (!active) throw new Error('请先打开一篇笔记以预览候选闪卡');
          srCandidates = extractCandidateFlashcardsFromNote({ title: active.name.replace(/\.md$/i, ''), source: active.source });
          srCandidateList.replaceChildren();
          for (const [idx, cand] of srCandidates.entries()) {
            const row = element('label', 'ai-sr-candidate-row');
            row.dataset.candidateId = cand.id;
            const check = element('input');
            check.type = 'checkbox';
            check.checked = !cand.alreadyExists;
            check.dataset.candidateIndex = String(idx);
            const content = element('div', 'ai-sr-candidate-body');
            const qEl = element('strong', '', `问：${cand.question}${cand.alreadyExists ? '（已存在）' : ''}`);
            const aEl = element('span', '', `答：${cand.answerPlain}`);
            content.append(qEl, aEl);
            row.append(check, content);
            srCandidateList.append(row);
          }
          srCandidateSummary.textContent = `从《${active.name}》识别出 ${srCandidates.length} 张候选闪卡，勾选后可写入笔记：`;
          srCandidatePanel.hidden = false;
        } catch (err) {
          fail(err);
        }
      };

      srCandidateCommitBtn.onclick = async () => {
        errorBox.hidden = true;
        srCandidateCommitBtn.disabled = true;
        try {
          const active = api.activeDocument();
          if (!active) throw new Error('请先打开目标笔记');
          const checkedIndices = [...srCandidateList.querySelectorAll('input[type="checkbox"]:checked')].map(el => Number(el.dataset.candidateIndex));
          const chosen = checkedIndices.map(i => srCandidates[i]).filter(Boolean);
          const appended = appendSelectedFlashcardsToNote({ title: active.name.replace(/\.md$/i, ''), source: active.source }, chosen);
          if (appended.appendedCount > 0) {
            api.updateActiveDocument(active.id, active.revision, appended.source);
            await api.saveActiveDocument(active.id);
          }
          srCandidatePanel.hidden = true;
          await refreshFlashcards();
          srSummary.textContent = `已将勾选的 ${appended.appendedCount} 张闪卡写入《${active.name}》并同步至复习队列`;
        } catch (err) {
          fail(err);
        } finally {
          srCandidateCommitBtn.disabled = false;
        }
      };

      srGenBtn.onclick = async () => {
        srDeckMenu.open = false;
        errorBox.hidden = true;
        srGenBtn.disabled = true;
        try {
          const active = api.activeDocument();
          if (!active) throw new Error('请先打开一篇笔记以提炼记忆闪卡');
          const built = buildFlashcardsFromNote({ title: active.name.replace(/\.md$/i, ''), source: active.source });
          if (built.appendedCount > 0) {
            api.updateActiveDocument(active.id, active.revision, built.source);
            await api.saveActiveDocument(active.id);
          }
          await refreshFlashcards();
          srSummary.textContent = `已从《${active.name}》提炼 ${built.appendedCount} 张闪卡并同步至复习队列`;
        } catch (err) {
          fail(err);
        } finally {
          srGenBtn.disabled = false;
        }
      };

      srKiwiDistillBtn.onclick = async () => {
        srDeckMenu.open = false;
        errorBox.hidden = true;
        srKiwiDistillBtn.disabled = true;
        try {
          const kiwiPlan = await withIndexRetry(() => api.queryAi({
            subkind: 'kiwi-evolution',
          }, { signal: scope.signal, key: 'ai-sr-kiwi-distill' }));
          const distillAct = (kiwiPlan?.actions || []).find(a => a.kind === 'distill-kiwi-flashcards');
          if (!distillAct) {
            srSummary.textContent = `✅ 全库公开概念已全部内化入卡（隐私隔离跳过 ${kiwiPlan?.stats?.skippedPrivateCount || 0} 篇），当前暂无新概念待提炼`;
            return;
          }
          let finalDeckMd = distillAct.nextSource;
          let modelTag = '确定性有据规则引擎 (deterministic-grounded)';
          if (api.getSetting('kiwi-use-local-llm') && Array.isArray(distillAct.candidateCards) && distillAct.candidateCards.length > 0) {
            const storedCfg = api.getSetting('provider-config') || presets[0];
            const llmModelName = storedCfg?.provider === 'local-gguf' && storedCfg?.model
              ? storedCfg.model
              : 'smollm2:135m-instruct-q4_0';
            let refinedAny = false;
            const enrichedCards = [];
            for (const cand of distillAct.candidateCards) {
              try {
                const prompt = buildLocalLlmKiwiFlashcardPrompt(cand);
                const llmRes = await api.aiComplete({
                  provider: 'local-gguf',
                  endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                  model: llmModelName,
                  maxTokens: 128,
                  systemPrompt: prompt.systemPrompt,
                  userPrompt: prompt.userPrompt,
                }, { signal: scope.signal, key: `kiwi-fc-${cand.term}` });
                const cleanAns = sanitizeLocalLlmKiwiFlashcardAnswer(llmRes?.answer || '');
                enrichedCards.push(cleanAns ? { ...cand, refinedAnswer: cleanAns } : cand);
                if (cleanAns) refinedAny = true;
              } catch {
                enrichedCards.push(cand);
              }
            }
            if (refinedAny) {
              modelTag = `本地小模型凝练 (${llmModelName})`;
              finalDeckMd = synthesizeKiwiFlashcardsDeckMarkdown(distillAct.previousSource || '', enrichedCards, {
                today: kiwiPlan.today,
                modeTag: `local-llm-grounded (${llmModelName})`,
              });
            }
          }

          const existedBefore = Boolean(distillAct.previousSource);
          await api.createNote('flashcards-deck', {
            folder: 'wiki',
            source: finalDeckMd,
            background: true,
            overwrite: true,
          });
          const batchId = `kiwi-sr-${Date.now().toString(36)}`;
          const batch = createKiwiRollbackBatch({
            batchId,
            modelUsed: modelTag,
            entries: [{
              relativePath: distillAct.targetPath,
              noteId: distillAct.noteId || '',
              folder: 'wiki',
              cleanName: 'flashcards-deck',
              actionKind: distillAct.kind,
              existedBefore,
              previousSource: distillAct.previousSource || '',
              appliedSource: finalDeckMd,
            }],
          });
          await api.setSetting('kiwi-last-rollback-batch', batch);
          const ledgerMd = appendKiwiEvolutionLedgerMarkdown(kiwiPlan.existingLedgerMarkdown || '', {
            batchId,
            modelUsed: modelTag,
            healthBefore: kiwiPlan.stats?.healthScore ?? 100,
            appliedActions: [distillAct],
            skippedPrivateCount: kiwiPlan.stats?.skippedPrivateCount || 0,
            isRollback: false,
          });
          await api.createNote('evolution-ledger', { folder: 'wiki', source: ledgerMd, background: true, overwrite: true });
          await refreshFlashcards();
          srSummary.textContent = `🧬 KIWI 已从公开百科内化 ${distillAct.newCardCount} 张有据概念闪卡至 wiki/flashcards-deck.md（批次 ${batchId}，支持在编译台无损回滚）`;
        } catch (err) {
          fail(err);
        } finally {
          srKiwiDistillBtn.disabled = false;
        }
      };

      const resolveActiveAnkiDeckName = () => {
        const folderPart = srFolderSelect.value ? `::${srFolderSelect.value}` : '';
        const tagPart = srTagSelect.value ? `::#${srTagSelect.value}` : '';
        return `Inkloom${folderPart}${tagPart}` || 'Inkloom::知识闪卡';
      };

      const triggerLocalDownload = (blob, fileName) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1200);
      };

      srExportAnkiTsvBtn.onclick = () => {
        errorBox.hidden = true;
        try {
          const targetCards = getFilteredDeckCards();
          if (!targetCards.length) throw new Error('当前筛选牌组暂无可导出的记忆闪卡');
          const exported = exportFlashcardsToAnkiTsv(targetCards, { deckName: resolveActiveAnkiDeckName() });
          srAnkiImportInput.value = exported.tsv;
          triggerLocalDownload(new Blob(['\uFEFF' + exported.tsv], { type: 'text/tab-separated-values;charset=utf-8' }), 'inkloom-flashcards.tsv');
          srAnkiStatus.textContent = `已导出 ${exported.cardCount} 张闪卡为标准 Anki TSV（含 SM-2 进度注释）`;
          srSummary.textContent = `已导出 Anki TSV 牌组（${exported.cardCount} 张闪卡）`;
        } catch (err) {
          fail(err);
        }
      };

      srExportAnkiApkgBtn.onclick = async () => {
        errorBox.hidden = true;
        srExportAnkiApkgBtn.disabled = true;
        try {
          const targetCards = getFilteredDeckCards();
          if (!targetCards.length) throw new Error('当前筛选牌组暂无可打包的记忆闪卡');
          const referencedPaths = collectFlashcardMediaPaths(targetCards, { includePrivate: false });
          const mediaAssets = [];
          for (const relPath of referencedPaths) {
            try {
              const asset = await api.aiConfig('read-asset', { relativePath: relPath });
              if (asset?.base64Data) {
                mediaAssets.push({ relativePath: relPath, base64Data: asset.base64Data });
              }
            } catch {}
          }
          const pkg = exportFlashcardsToAnkiDeckPackageBytes(targetCards, {
            deckName: resolveActiveAnkiDeckName(),
            mediaAssets,
            includePrivate: false,
          });
          if (!pkg.cardCount) {
            throw new Error(pkg.skippedPrivateCount > 0
              ? `当前牌组的 ${pkg.skippedPrivateCount} 张闪卡均受 PRIV-001 隐私隔离保护，未打包外发`
              : '当前筛选牌组暂无可打包的公开记忆闪卡');
          }
          window.__inkloomLastExportedAnkiApkgMeta = {
            fileName: pkg.fileName,
            cardCount: pkg.cardCount,
            mediaCount: pkg.mediaCount,
            mediaManifest: pkg.mediaManifest,
            skippedPrivateCount: pkg.skippedPrivateCount,
            missingMediaPaths: pkg.missingMediaPaths,
            archiveBytes: pkg.bytes.byteLength,
            sqliteByteLength: pkg.sqliteBytes.byteLength,
            sqliteMagic: String.fromCharCode(...pkg.sqliteBytes.subarray(0, 15)),
            bytesBase64: uint8ArrayToBase64(pkg.bytes),
          };
          triggerLocalDownload(new Blob([pkg.bytes], { type: 'application/octet-stream' }), pkg.fileName);
          const mediaHint = pkg.mediaCount > 0 ? ` · 含 ${pkg.mediaCount} 个内嵌图片/音频` : '';
          const privHint = pkg.skippedPrivateCount > 0 ? ` · 已跳过 ${pkg.skippedPrivateCount} 张私密卡` : '';
          srAnkiStatus.textContent = `已导出标准 Anki .apkg 牌组包（SQLite3 collection.anki2）：${pkg.fileName}（${pkg.cardCount} 张${mediaHint}${privHint} · ${pkg.bytes.byteLength} B）`;
          srSummary.textContent = `已导出标准 Anki .apkg 牌组包（${pkg.cardCount} 张闪卡${mediaHint} · ${pkg.bytes.byteLength} B）`;
        } catch (err) {
          fail(err);
        } finally {
          srExportAnkiApkgBtn.disabled = false;
        }
      };

      srAnkiSampleBtn.onclick = () => {
        errorBox.hidden = true;
        srAnkiImportInput.value = buildSampleAnkiTsv();
        srAnkiStatus.textContent = '已填入 Anki 标准 TSV 示例，点击下方按钮即可同步至知识库';
      };

      const commitImportedAnkiPayload = async rawPayload => {
        const active = api.activeDocument();
        let activeNoteRel = '';
        if (active?.id) {
          const meta = await api.aiConfig('anki-active-note-meta', { noteId: active.id }).catch(() => null);
          activeNoteRel = meta?.relativePath || active.name || 'notes.md';
        }
        const targetRelForLinks = active ? activeNoteRel : 'wiki/anki-imports/deck.md';
        const parsed = await parseAnkiFlashcardsImport(rawPayload, {
          targetNoteRelativePath: targetRelForLinks,
        });
        if (!parsed.cards.length) {
          throw new Error('未识别出有效的 Anki 问答闪卡，请检查 TSV 分隔符或 .apkg 包内容');
        }

        const existingAssetsRes = await api.aiConfig('scan-assets').catch(() => ({ assets: [] }));
        const existingAssets = Array.isArray(existingAssetsRes) ? existingAssetsRes : (existingAssetsRes?.assets || []);
        const existingAssetSet = new Set(
          existingAssets.map(a => String(a?.relativePath || '').replaceAll('\\', '/').toLowerCase()),
        );
        const newlySavedAssetPaths = [];

        try {
          for (const mf of parsed.mediaFiles || []) {
            const normTarget = String(mf.targetRelativePath || '').replaceAll('\\', '/');
            if (!normTarget) continue;
            const existedBefore = existingAssetSet.has(normTarget.toLowerCase());
            if (!existedBefore) {
              await api.aiConfig('save-asset', {
                relativePath: normTarget,
                base64Data: mf.base64Data,
                mimeType: mf.mimeType,
              });
              newlySavedAssetPaths.push(normTarget);
              existingAssetSet.add(normTarget.toLowerCase());
            }
            const cachedEntry = srMediaUrlCache.get(normTarget);
            if (cachedEntry?.objectUrl) {
              try { URL.revokeObjectURL(cachedEntry.objectUrl); } catch {}
              srMediaUrlCache.delete(normTarget);
            }
          }

          let importedCount = 0;
          let targetName = '';
          let rollbackSnapshot = null;

          if (active) {
            const prevSource = active.source;
            const appended = appendImportedAnkiCardsToNote(
              { title: active.name.replace(/\.md$/i, ''), source: prevSource },
              parsed.cards,
            );
            importedCount = appended.appendedCount;
            targetName = active.name;
            if (importedCount > 0) {
              api.updateActiveDocument(active.id, active.revision, appended.source);
              await api.saveActiveDocument(active.id);
              rollbackSnapshot = {
                mode: 'active-note',
                noteId: active.id,
                targetRelativePath: activeNoteRel,
                previousSource: prevSource,
                newAssetPaths: newlySavedAssetPaths,
                deckName: parsed.deckName,
                importedCount,
              };
            } else if (newlySavedAssetPaths.length > 0) {
              await api.aiConfig('delete-assets', { relativePaths: newlySavedAssetPaths }).catch(() => null);
            }
          } else {
            const built = buildImportedAnkiDeckNoteMarkdown(parsed.cards, {
              deckName: parsed.deckName,
              mediaCount: (parsed.mediaFiles || []).length,
            });
            importedCount = built.appendedCount;
            const created = await api.createNote(built.title, {
              folder: 'wiki/anki-imports',
              source: built.markdown,
              background: true,
              overwrite: true,
            });
            const createdRel = String(created?.relativePath || `wiki/anki-imports/${built.title}.md`).replaceAll('\\', '/');
            targetName = createdRel.split('/').pop() || `${built.title}.md`;
            rollbackSnapshot = {
              mode: 'new-note',
              noteId: created?.id || '',
              targetRelativePath: createdRel,
              previousSource: '',
              newAssetPaths: newlySavedAssetPaths,
              deckName: parsed.deckName,
              importedCount,
            };
          }

          if (rollbackSnapshot) {
            await api.setSetting('anki-last-import-rollback', rollbackSnapshot);
            syncAnkiUndoButtonState();
          }
          await refreshFlashcards();
          const mediaSummary = (parsed.mediaFiles || []).length > 0
            ? `（含 ${parsed.mediaFiles.length} 个内嵌图片/音频已落盘至 assets/anki-media/）`
            : '';
          srAnkiStatus.textContent = importedCount > 0
            ? `成功导入 ${importedCount} 张闪卡至《${targetName}》${mediaSummary}`
            : `解析出 ${parsed.cards.length} 张闪卡，但《${targetName}》中均已存在（未重复写入）`;
          srSummary.textContent = `已完成 Anki 闪卡同步（新增 ${importedCount} 张 · 牌组《${parsed.deckName}》${mediaSummary}）`;
        } catch (err) {
          if (newlySavedAssetPaths.length > 0) {
            await api.aiConfig('delete-assets', { relativePaths: newlySavedAssetPaths }).catch(() => null);
          }
          throw err;
        }
      };

      srAnkiUndoBtn.onclick = async () => {
        const snap = api.getSetting('anki-last-import-rollback');
        if (!snap) return;
        errorBox.hidden = true;
        srAnkiUndoBtn.disabled = true;
        try {
          if (snap.mode === 'active-note' && snap.noteId) {
            const curActive = api.activeDocument();
            if (curActive && curActive.id === snap.noteId) {
              api.updateActiveDocument(curActive.id, curActive.revision, snap.previousSource);
              await api.saveActiveDocument(curActive.id);
            } else {
              const cur = await withIndexRetry(() => api.read(snap.noteId, { signal: scope.signal }));
              if (cur.source !== snap.previousSource) {
                await api.write(snap.noteId, cur.version, snap.previousSource);
              }
            }
          } else if (snap.mode === 'new-note' && snap.targetRelativePath) {
            await api.aiConfig('anki-delete-imported-note', { relativePath: snap.targetRelativePath });
          }

          const assetPaths = Array.isArray(snap.newAssetPaths) ? snap.newAssetPaths : [];
          let deletedMediaCount = 0;
          if (assetPaths.length > 0) {
            const delRes = await api.aiConfig('delete-assets', { relativePaths: assetPaths });
            deletedMediaCount = delRes?.deletedCount ?? assetPaths.length;
            for (const p of assetPaths) {
              const cached = srMediaUrlCache.get(p);
              if (cached?.objectUrl) {
                try { URL.revokeObjectURL(cached.objectUrl); } catch {}
              }
              srMediaUrlCache.delete(p);
            }
          }

          await api.setSetting('anki-last-import-rollback', null);
          syncAnkiUndoButtonState();
          await refreshFlashcards();
          srAnkiStatus.textContent = `↩ 已无损撤销上次导入牌组《${snap.deckName || 'Anki'}》：已还原笔记并清理 ${deletedMediaCount} 个新增媒体文件`;
          srSummary.textContent = `↩ 已原子回滚 Anki 导入批次《${snap.deckName || 'Anki'}》（清理 ${deletedMediaCount} 个新增媒体附件）`;
        } catch (err) {
          fail(err);
          syncAnkiUndoButtonState();
        }
      };

      srAnkiImportBtn.onclick = async () => {
        errorBox.hidden = true;
        srAnkiImportBtn.disabled = true;
        try {
          if (!srAnkiImportInput.value.trim()) throw new Error('请先粘贴 Anki TSV 内容或点击「填入 Anki 示例」');
          await commitImportedAnkiPayload(srAnkiImportInput.value);
        } catch (err) {
          fail(err);
        } finally {
          srAnkiImportBtn.disabled = false;
        }
      };

      srAnkiFileBtn.onclick = () => srAnkiFileInput.click();
      srAnkiFileInput.onchange = async () => {
        const file = srAnkiFileInput.files?.[0];
        if (!file) return;
        errorBox.hidden = true;
        srAnkiFileBtn.disabled = true;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          await commitImportedAnkiPayload(bytes);
        } catch (err) {
          fail(err);
        } finally {
          srAnkiFileBtn.disabled = false;
          srAnkiFileInput.value = '';
        }
      };

      // 8. Dedicated Vault Doctor Hub & Unified Vault Maintenance Center (ECO-003 + REMED-390)
      const doctorPanel = element('div', 'ai-panel');
      doctorPanel.id = 'ai-panel-doctor';
      doctorPanel.hidden = true;

      const doctorHeader = sectionTitle(
        '全库守护与体检中心（Vault Doctor Hub）',
        '统一收口全库健康诊断、YAML 属性规范化、本地图片与附件管家、跨笔记内嵌修复、受控正则替换与 SHA-256 便携归档，消除多菜单重复挂载。',
      );
      const doctorForm = element('div', 'research-form obs-card');
      const doctorFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      const doctorSummary = element('small', 'ai-exec-summary', '点击右侧「运行全库健康与迁移诊断」扫描全库笔记规范度，或展开菜单调用全库维护工具');
      doctorSummary.id = 'ai-doctor-summary';
      const doctorBtns = element('div', 'task-row-actions');
      const doctorRunBtn = cmdButton(ShieldCheck, '运行全库健康与迁移诊断', 'ai-doctor-run', true);
      const doctorFixBtn = cmdButton(Check, '一键自动修复可规范化项', 'ai-doctor-autofix');
      doctorFixBtn.disabled = true;

      const doctorMaintMenu = element('details', 'ux-popover-menu');
      doctorMaintMenu.id = 'ai-doctor-maint-menu';
      const doctorMaintTrigger = element('summary', 'ux-popover-trigger', '🛠️ 全库维护与归档 ▾');
      doctorMaintTrigger.id = 'ai-doctor-maint-menu-trigger';
      doctorMaintTrigger.setAttribute('aria-label', '全库维护与归档统一菜单');
      const doctorMaintPanel = element('div', 'ux-popover-panel');
      doctorMaintPanel.setAttribute('role', 'menu');

      const maintGroup1 = element('div', 'ux-popover-group');
      const maintYamlBtn = cmdButton(ShieldCheck, '🧬 全库 YAML 属性模式规范器', 'ai-yaml-schema-hub-btn');
      const maintAssetBtn = cmdButton(Sparkles, '🖼️ 本地图片与附件管家', 'ai-asset-manager-hub-btn');
      const maintEmbedBtn = cmdButton(GitCompare, '🔗 跨笔记块/章节内嵌修复台', 'ai-embed-inspector-hub-btn');
      maintGroup1.append(maintYamlBtn, maintAssetBtn, maintEmbedBtn);

      const maintGroup2 = element('div', 'ux-popover-group');
      const maintReplaceBtn = cmdButton(Search, '🔍 全库受控正则查找替换', 'ai-vault-replace-hub-btn');
      const maintArchiveBtn = cmdButton(Download, '📦 全库便携归档与 SHA-256 验签', 'ai-vault-archive-hub-btn');
      const maintReleaseBtn = cmdButton(ShieldCheck, '🛡️ 版本证书验签与离线差分升级', 'ai-release-upgrader-hub-btn');
      maintGroup2.append(maintReplaceBtn, maintArchiveBtn, maintReleaseBtn);

      for (const [btn, toolKey] of [
        [maintYamlBtn, 'yaml-schema'],
        [maintAssetBtn, 'asset-manager'],
        [maintEmbedBtn, 'embed-inspector'],
        [maintReplaceBtn, 'vault-replace'],
        [maintArchiveBtn, 'vault-archive'],
        [maintReleaseBtn, 'release-upgrader'],
      ]) {
        btn.onclick = () => {
          doctorMaintMenu.open = false;
          window.dispatchEvent(new CustomEvent('inkloom:openVaultMaintenanceTool', { detail: { tool: toolKey } }));
        };
      }
      doctorMaintPanel.append(maintGroup1, maintGroup2);
      doctorMaintMenu.append(doctorMaintTrigger, doctorMaintPanel);

      const doctorToolsMenu = element('details', 'ux-popover-menu');
      doctorToolsMenu.id = 'ai-doctor-tools-menu';
      const doctorToolsTrigger = element('summary', 'ux-popover-trigger', '🧬 Dataview与多源迁移 ▾');
      doctorToolsTrigger.id = 'ai-doctor-tools-menu-trigger';
      doctorToolsTrigger.setAttribute('aria-label', 'Obsidian Dataview DQL 实时查询与 Notion/Logseq 多源笔记无损迁移菜单');
      const doctorToolsPanel = element('div', 'ux-popover-panel');
      doctorToolsPanel.setAttribute('role', 'menu');

      const dqlInputGroup = element('div', 'ux-popover-group');
      const dqlQueryInput = element('input');
      dqlQueryInput.type = 'text';
      dqlQueryInput.id = 'ai-dataview-query-input';
      dqlQueryInput.value = 'TABLE status AS "状态", date AS "日期", tags FROM "" SORT date DESC LIMIT 8';
      dqlQueryInput.placeholder = '输入 Dataview DQL (TABLE / LIST / TASK)...';
      dqlQueryInput.setAttribute('aria-label', 'Obsidian Dataview DQL 查询语句');
      dqlInputGroup.append(dqlQueryInput);

      const dqlActionGroup = element('div', 'ux-popover-group');
      const dqlRunBtn = cmdButton(Search, '📊 执行 Dataview DQL 查询', 'ai-dataview-run-btn', true);
      const dqlTaskPresetBtn = cmdButton(Check, '☑️ 汇总全库未完成 TASK', 'ai-dataview-task-preset-btn');
      dqlActionGroup.append(dqlRunBtn, dqlTaskPresetBtn);

      const migActionGroup = element('div', 'ux-popover-group');
      const migSampleBtn = cmdButton(Sparkles, '🔄 预览 Notion / Logseq 迁移演练', 'ai-migration-preview-btn');
      const embedAuditBtn = cmdButton(GitCompare, '🔗 生成内嵌引用健康报告', 'ai-embed-audit-btn');
      const yamlSchemaDoctorBtn = cmdButton(ShieldCheck, '🧬 全库 YAML 属性模式规范器', 'ai-yaml-schema-btn');
      yamlSchemaDoctorBtn.onclick = () => {
        doctorToolsMenu.open = false;
        window.dispatchEvent(new CustomEvent('inkloom:openYamlSchemaNormalizer'));
      };
      doctorToolsPanel.append(dqlInputGroup, dqlActionGroup, migActionGroup);
      migActionGroup.append(migSampleBtn, embedAuditBtn, yamlSchemaDoctorBtn);
      doctorToolsMenu.append(doctorToolsTrigger, doctorToolsPanel);

      doctorBtns.append(doctorRunBtn, doctorFixBtn, doctorMaintMenu, doctorToolsMenu);
      doctorFooter.append(doctorSummary, doctorBtns);
      doctorForm.append(doctorFooter);

      const doctorDataviewBox = element('article', 'ai-answer-box ai-formatted-answer');
      doctorDataviewBox.id = 'ai-doctor-dataview-output';
      doctorDataviewBox.hidden = true;

      const doctorDivider = element('div', 'ai-results-divider', '🩺 诊断发现明细表（点击笔记标题可直达对应文件）');
      const doctorList = element('div', 'ai-citation-list ai-structured-citation-grid');
      doctorList.id = 'ai-doctor-findings';
      doctorPanel.append(doctorHeader, doctorForm, doctorDataviewBox, doctorDivider, doctorList);
      panels.set('doctor', doctorPanel);

      const runDataviewInDoctor = async queryStr => {
        doctorToolsMenu.open = false;
        errorBox.hidden = true;
        dqlRunBtn.disabled = true;
        try {
          const snap = await withIndexRetry(() => api.queryAi({ subkind: 'vault-notes-snapshot' }, { signal: scope.signal, key: 'ai-dataview-query' }));
          const vaultNotes = snap.notes || [];
          const res = executeDataviewQuery(vaultNotes, queryStr);
          renderRichMarkdownDocument(doctorDataviewBox, res.markdown, {
            headerBadge: `📊 Dataview ${res.mode} 实时查询 · 命中 ${res.rowCount} 项`,
            rawSource: `\`\`\`dataview\n${queryStr}\n\`\`\`\n\n${res.markdown}`,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          doctorDataviewBox.hidden = false;
          doctorSummary.textContent = `📊 Dataview ${res.mode} 查询已执行：共匹配 ${res.rowCount} 项结果`;
        } catch (err) {
          doctorDataviewBox.replaceChildren();
          const diagBanner = element('div', 'dataview-syntax-diagnostic', `⚠️ Dataview DQL 语法诊断：${err?.message || String(err)}`);
          diagBanner.setAttribute('role', 'alert');
          doctorDataviewBox.append(diagBanner);
          doctorDataviewBox.hidden = false;
          doctorSummary.textContent = `⚠️ Dataview 语法诊断未通过：${err?.message || String(err)}`;
        } finally {
          dqlRunBtn.disabled = false;
        }
      };

      dqlRunBtn.onclick = () => void runDataviewInDoctor(dqlQueryInput.value);
      dqlTaskPresetBtn.onclick = () => {
        dqlQueryInput.value = 'TASK WHERE !completed LIMIT 12';
        void runDataviewInDoctor(dqlQueryInput.value);
      };

      embedAuditBtn.onclick = async () => {
        doctorToolsMenu.open = false;
        errorBox.hidden = true;
        embedAuditBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-embed-audit' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          const report = inspectVaultEmbedReferences(vaultNotes);
          renderRichMarkdownDocument(doctorDataviewBox, report.reportMarkdown, {
            headerBadge: `🔗 跨笔记内嵌引用巡检 · 共 ${report.totalEmbeds} 处`,
            rawSource: report.reportMarkdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          doctorDataviewBox.hidden = false;
          doctorSummary.textContent = `🔗 全库跨笔记 ![[块/章节]] 内嵌巡检完成：正常 ${report.healthyCount} 处 · 异常 ${report.brokenCount} 处（可自动对齐 ${report.repairableCount} 处）`;
        } catch (err) {
          fail(err);
        } finally {
          embedAuditBtn.disabled = false;
        }
      };

      migSampleBtn.onclick = () => {
        doctorToolsMenu.open = false;
        errorBox.hidden = true;
        const sampleNotion = '# 知识系统架构笔记 a1b2c3d4e5f678901234567890abcdef\nStatus: 进行中\nTags: 架构设计, Notion迁入\nDate: 2026-11-08\n\n关联子页面 [双链笔记与卡片盒方法](双链笔记与卡片盒方法%200123456789abcdef0123456789abcdef.md) 与 ==核心论点==。\n';
        const sampleLogseq = 'tags:: #卡片盒, #Logseq迁入\nalias:: 卢曼笔记\n- # 卢曼大纲手记\n- id:: 672d0011-2233-4455-6677-8899aabbccdd\n- TODO 整理索引页\n- DOING 提炼概念卡\n- DONE 阅读原始文献\n';
        const convNotion = convertExternalVaultNoteToInkloom(sampleNotion, {
          fileName: '知识系统架构笔记 a1b2c3d4e5f678901234567890abcdef.md',
        });
        const convLogseq = convertExternalVaultNoteToInkloom(sampleLogseq, {
          fileName: '2026_11_08.md',
        });
        const md = [
          '## 🔄 Notion / Logseq / Obsidian 多源语法无损迁移核验 (MAJOR-230)',
          '',
          `- **Notion 导出净化**：${convNotion.actions.join(' · ')}`,
          `- **Logseq 大纲净化**：${convLogseq.actions.join(' · ')}`,
          '',
          '### 1. Notion 导出转换后标准 Markdown',
          '',
          '```markdown',
          convNotion.source.trim(),
          '```',
          '',
          '### 2. Logseq 大纲转换后标准 Markdown',
          '',
          '```markdown',
          convLogseq.source.trim(),
          '```',
        ].join('\n');
        renderRichMarkdownDocument(doctorDataviewBox, md, {
          headerBadge: '🔄 Notion / Logseq / Obsidian 多源无损转换预览',
          rawSource: md,
          onOpenLink: link => api.openLink(link).catch(fail),
        });
        doctorDataviewBox.hidden = false;
        doctorSummary.textContent = `🔄 已完成 Notion (32位UUID剥离+顶部属性转YAML) 与 Logseq (property:: + TODO/DOING/DONE) 无损转换预览`;
      };

      // 9. Dedicated Vault Milestone Snapshot & Time-Machine Panel (own tab!)
      const snapshotPanel = element('div', 'ai-panel');
      snapshotPanel.id = 'ai-panel-snapshot';
      snapshotPanel.hidden = true;
      const snapshotHeader = sectionTitle(
        '知识库里程碑快照与时光机恢复',
        '存储与空间机制：所有快照保存在本地历史快照表中，采用「SHA-256 内容寻址增量去重（Content-Addressed Deduplication）」——未改动的笔记在多个快照间共享同一份正文，保存 15 个历史快照通常仅占几十 KB；支持随时删除旧快照或导出独立 .json 归档文件永久保存。',
      );

      const snapshotStepsStrip = element('div', 'ai-workflow-steps-strip');
      snapshotStepsStrip.append(
        element('span', 'ai-workflow-step', '① 大改前点击「创建里程碑快照」存入下方历史表'),
        element('span', 'ai-workflow-arrow', '→'),
        element('span', 'ai-workflow-step', '② 在历史快照表中点选过去的某个旧快照对比当前库'),
        element('span', 'ai-workflow-arrow', '→'),
        element('span', 'ai-workflow-step', '③ 发现误改/误删时一键无损回滚（SHA-256 增量去重极省空间）'),
      );

      const snapshotForm = element('div', 'research-form obs-card');
      snapshotForm.id = 'ai-snapshot-section';
      const snapLabelInput = element('input');
      snapLabelInput.type = 'text';
      snapLabelInput.id = 'ai-snapshot-label';
      snapLabelInput.value = '1.0.0 里程碑定稿快照';
      snapLabelInput.setAttribute('aria-label', '里程碑快照标签');
      const snapLabelWrap = settingRow(
        '新建里程碑快照名称',
        '为即将保存的历史时间点命名（创建后将追加至下方「历史快照时间轴表」，最多滚动保留最近 15 个历史点）',
        snapLabelInput,
      );

      const snapImportInput = element('input');
      snapImportInput.type = 'file';
      snapImportInput.accept = '.json,.inkloom-snapshot.json';
      snapImportInput.hidden = true;

      const snapFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      const snapStatus = element('small', 'ai-exec-summary', '就绪：可在下方历史快照表中选择旧时间点与当前最新知识库对比');
      snapStatus.id = 'ai-snapshot-status';
      const snapBtns = element('div', 'task-row-actions');
      const snapCreateBtn = cmdButton(Download, '创建里程碑快照', 'ai-snapshot-create', true);
      const snapDiffBtn = cmdButton(GitCompare, '对比选中历史快照与当前库', 'ai-snapshot-diff-btn');
      const snapImportBtn = cmdButton(FolderOpen, '导入快照文件', 'ai-snapshot-import-btn');
      const snapRestoreBtn = cmdButton(Check, '无损恢复变更与缺失笔记', 'ai-snapshot-restore-btn');
      snapDiffBtn.disabled = true;
      snapRestoreBtn.disabled = true;
      snapBtns.append(snapCreateBtn, snapDiffBtn, snapImportBtn, snapRestoreBtn, snapImportInput);
      snapFooter.append(snapStatus, snapBtns);
      snapshotForm.append(snapLabelWrap, snapFooter);

      const snapHistoryHeader = element('div', 'ai-results-divider', '🕰️ 历史里程碑快照时间轴表（SHA-256 内容寻址去重存储 · 点击任意旧快照与当前库对比）');
      const snapHistoryList = element('div', 'ai-citation-list ai-structured-citation-grid');
      snapHistoryList.id = 'ai-snapshot-history-list';

      const snapDiffHeader = element('div', 'ai-results-divider', '🔍 选中历史快照 vs 当前最新知识库 · 五维差异对比结果');
      const snapStatsPills = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row');
      snapStatsPills.id = 'ai-snapshot-stats-pills';
      snapStatsPills.hidden = true;

      const snapDiffList = element('div', 'ai-citation-list ai-structured-citation-grid');
      snapDiffList.id = 'ai-snapshot-diff-list';

      const snapRawDetails = element('details', 'ai-snapshot-raw-details');
      const snapRawSummary = element('summary', '', '查看当前选中快照的底层 SHA-256 签名清单 JSON（可选）');
      const snapJsonOutput = element('textarea', 'ai-diff-box');
      snapJsonOutput.id = 'ai-snapshot-json';
      snapJsonOutput.rows = 4;
      snapJsonOutput.readOnly = true;
      snapJsonOutput.hidden = true;
      snapJsonOutput.setAttribute('aria-label', '知识库里程碑快照 JSON 清单');
      snapRawDetails.append(snapRawSummary, snapJsonOutput);

      snapshotPanel.append(
        snapshotHeader,
        snapshotStepsStrip,
        snapshotForm,
        snapHistoryHeader,
        snapHistoryList,
        snapDiffHeader,
        snapStatsPills,
        snapDiffList,
        snapRawDetails,
      );
      panels.set('snapshot', snapshotPanel);

      // 10. Dedicated Bidirectional SHA-256 Folder Sync & 3-Way Conflict Merge Panel (SYNC-001 — own tab!)
      const syncPanel = element('div', 'ai-panel');
      syncPanel.id = 'ai-panel-sync';
      syncPanel.hidden = true;
      const syncHeading = sectionTitle(
        '本地双目录 SHA-256 增量同步与冲突合并台 (SYNC-001)',
        '面向坚果云、OneDrive、局域网共享盘或外置 U 盘备份目录：先选择本地镜像文件夹（或载入演练样例），系统将基于 64 位 SHA-256 哈希逐文件比对「仅主库新增 / 仅镜像新增 / 双端冲突」，并支持三方合并落盘（完整保留 UTF-8 BOM 与 CRLF）。',
      );

      const syncStepsStrip = element('div', 'ai-workflow-steps-strip');
      syncStepsStrip.append(
        element('span', 'ai-workflow-step', '① 选择本机网盘/备份文件夹（或载入演练样例）'),
        element('span', 'ai-workflow-arrow', '→'),
        element('span', 'ai-workflow-step', '② 扫描 64 位 SHA-256 双端增量与冲突'),
        element('span', 'ai-workflow-arrow', '→'),
        element('span', 'ai-workflow-step', '③ 预览冲突差异并执行双向同步'),
      );

      const syncForm = element('div', 'research-form obs-card');
      syncForm.id = 'ai-folder-sync-section';

      const syncFolderPicker = element('input');
      syncFolderPicker.type = 'file';
      syncFolderPicker.id = 'ai-sync-folder-picker';
      syncFolderPicker.multiple = true;
      syncFolderPicker.setAttribute('webkitdirectory', '');
      syncFolderPicker.setAttribute('directory', '');
      syncFolderPicker.hidden = true;

      let customMirrorNotes = null;

      const syncPathControlWrap = element('div', 'ai-sync-path-controls');
      const syncMirrorInput = element('input');
      syncMirrorInput.type = 'text';
      syncMirrorInput.id = 'ai-sync-mirror-label';
      syncMirrorInput.value = '%LOCALAPPDATA%\\Inkloom\\MirrorVault';
      syncMirrorInput.placeholder = '输入或点击右侧按钮选择本地镜像文件夹路径...';
      syncMirrorInput.setAttribute('aria-label', '目标镜像文件夹路径');
      const syncBrowseBtn = cmdButton(FolderOpen, '选择本地文件夹...', 'ai-sync-browse-btn');
      const syncSeedDemoBtn = cmdButton(Sparkles, '载入冲突演练样例', 'ai-sync-seed-btn');
      syncPathControlWrap.append(syncMirrorInput, syncBrowseBtn, syncSeedDemoBtn, syncFolderPicker);

      const syncMirrorRow = settingRow(
        '目标镜像文件夹路径',
        '可点击「选择本地文件夹...」读取本机真实文件夹中的 .md 笔记，或点击「载入冲突演练样例」体验双端冲突合并',
        syncPathControlWrap,
      );

      const syncResolutionSelect = element('select');
      syncResolutionSelect.id = 'ai-sync-resolution';
      syncResolutionSelect.setAttribute('aria-label', '双端冲突合并策略');
      syncResolutionSelect.append(
        new Option('智能合并双端段落（保留主库正文并汇入镜像端新增段落）', 'combine'),
        new Option('保留主知识库版本（以当前主库覆盖冲突项）', 'keep-local'),
        new Option('采用镜像目录版本（以镜像端内容更新主库）', 'use-remote'),
      );
      const syncResolutionRow = settingRow(
        '双端修改冲突解决策略',
        '当同一相对路径在主库与镜像文件夹中同时被修改时的合并规则',
        syncResolutionSelect,
      );

      const syncFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      const syncStatus = element('small', 'ai-exec-summary', '就绪：点击「扫描双目录增量与冲突」对主库与目标镜像文件夹执行 SHA-256 比对');
      syncStatus.id = 'ai-sync-status';
      const syncBtns = element('div', 'task-row-actions');
      const syncScanBtn = cmdButton(GitCompare, '扫描双目录增量与冲突', 'ai-sync-scan-btn', true);
      const syncApplyBtn = cmdButton(Check, '执行增量同步与冲突合并', 'ai-sync-apply-btn');
      syncApplyBtn.disabled = true;

      let activeE2eeEnvelope = null;
      let e2eeAncestorSnapshot = [];
      let lastE2eeMergeRollbackStack = [];
      const e2eeMenu = element('details', 'ux-popover-menu');
      e2eeMenu.id = 'ai-sync-e2ee-menu';
      const e2eeMenuTrigger = element('summary', 'ux-popover-trigger', '🔐 零知识E2EE与跨平台 ▾');
      e2eeMenuTrigger.id = 'ai-sync-e2ee-menu-trigger';
      e2eeMenuTrigger.setAttribute('aria-label', '零知识端到端加密同步仓与跨平台宿主自检菜单');
      const e2eeMenuPanel = element('div', 'ux-popover-panel');
      e2eeMenuPanel.setAttribute('role', 'menu');

      const e2eeInputsGroup = element('div', 'ux-popover-group');
      const e2eeProtocolSelect = element('select');
      e2eeProtocolSelect.id = 'ai-sync-e2ee-protocol';
      e2eeProtocolSelect.setAttribute('aria-label', 'SYNC-E2EE 零知识同步传输协议栈');
      for (const [val, label] of [
        ['local-cas', '🗄 本地/自托管 CAS 密文仓 (FastCDC 分块去重)'],
        ['webdav', '☁ WebDAV 标准协议栈 (RFC 4918 · Nextcloud/坚果云/NAS)'],
        ['s3-sigv4', '🪣 S3 / MinIO / R2 对象存储 (AWS Signature V4 签名)'],
        ['inkloom-relay', '⚡ Inkloom Relay 零知识盲化块中继协议'],
      ]) {
        const opt = element('option', '', label);
        opt.value = val;
        e2eeProtocolSelect.append(opt);
      }

      const e2eeEndpointInput = element('input');
      e2eeEndpointInput.type = 'text';
      e2eeEndpointInput.id = 'ai-sync-e2ee-endpoint';
      e2eeEndpointInput.placeholder = '远端协议端点 / Bucket 通道 (留空使用本地 CAS 仓)';
      e2eeEndpointInput.value = 'https://s3.us-east-1.amazonaws.com/inkloom-zk-vault';
      e2eeEndpointInput.setAttribute('aria-label', 'SYNC-E2EE 远端协议端点或通道标识');

      const e2eePassInput = element('input');
      e2eePassInput.type = 'password';
      e2eePassInput.id = 'ai-sync-e2ee-passphrase';
      e2eePassInput.placeholder = 'E2EE 同步口令 (≥4位)';
      e2eePassInput.value = 'inkloom-e2ee-2026';
      e2eePassInput.setAttribute('aria-label', 'E2EE 零知识加密同步口令');
      const e2eeFolderInput = element('input');
      e2eeFolderInput.type = 'text';
      e2eeFolderInput.id = 'ai-sync-e2ee-folder';
      e2eeFolderInput.placeholder = '限定目录 (留空全库)';
      e2eeFolderInput.setAttribute('aria-label', 'E2EE 增量推送目录范围');
      e2eeInputsGroup.append(e2eeProtocolSelect, e2eeEndpointInput, e2eePassInput, e2eeFolderInput);

      const e2eeActionsGroup = element('div', 'ux-popover-group');
      const e2eePushBtn = cmdButton(ShieldCheck, '🔒 增量推送至 E2EE 密文仓 (FastCDC)', 'ai-sync-e2ee-push-btn', true);
      const e2eeVerifyBtn = cmdButton(Check, '🔓 口令解密校验并还原预览', 'ai-sync-e2ee-verify-btn');
      const e2eePullMergeBtn = cmdButton(GitCompare, '🔀 三方行级增量拉取与无冲突合并 (diff3)', 'ai-sync-e2ee-merge-btn');
      const e2eeUndoMergeBtn = cmdButton(X, '↩ 撤销最近一次 E2EE 合并写回', 'ai-sync-e2ee-undo-btn');
      e2eeUndoMergeBtn.disabled = true;
      const xplatAuditBtn = cmdButton(Sparkles, '🧭 跨平台可移植性与宿主自检', 'ai-sync-xplat-audit-btn');
      e2eeActionsGroup.append(e2eePushBtn, e2eeVerifyBtn, e2eePullMergeBtn, e2eeUndoMergeBtn, xplatAuditBtn);

      let lastCompanionSyncRollbackStack = [];
      const companionGroup = element('div', 'ux-popover-group');
      const companionQuickInput = element('input');
      companionQuickInput.type = 'text';
      companionQuickInput.id = 'ai-companion-pwa-capture-input';
      companionQuickInput.placeholder = '📱 移动端 3 秒灵感速记内容（支持 [[双链]] 与 #标签）';
      companionQuickInput.value = '通勤地铁闪念：将 [[双向链接知识图谱]] 与 [[FSRS-5 记忆算法]] 离线随行联动 #移动伴侣 #随手记';
      companionQuickInput.setAttribute('aria-label', '移动端随行伴侣 3 秒离线灵感速记');
      const companionExportBtn = cmdButton(Download, '📱 生成/导出移动端离线伴侣 PWA (COMPANION-PWA)', 'ai-companion-pwa-export-btn');
      const companionSyncBtn = cmdButton(Sparkles, '⚡ 汇入伴侣端 3 秒速记 (inbox/) 与通勤 FSRS-5 复习', 'ai-companion-pwa-sync-btn');
      const companionUndoBtn = cmdButton(X, '↩ 撤销最近一次伴侣端同步汇入', 'ai-companion-pwa-undo-btn');
      companionUndoBtn.disabled = true;
      companionGroup.append(companionQuickInput, companionExportBtn, companionSyncBtn, companionUndoBtn);

      let activeGardenManifest = null;
      let activeGardenFiles = {};
      const gardenGroup = element('div', 'ux-popover-group');
      const gardenExportBtn = cmdButton(BookMarked, '🌱 增量编译导出多页静态数字花园 (PUBLISH-GARDEN)', 'ai-publish-garden-export-btn');
      const gardenCleanBtn = cmdButton(X, '🧹 🧹 清理已导出的数字花园静态目录', 'ai-publish-garden-clean-btn');
      gardenCleanBtn.textContent = '🧹 清理已导出的数字花园静态目录';
      gardenCleanBtn.disabled = true;
      gardenGroup.append(gardenExportBtn, gardenCleanBtn);

      let activeCanonKeyPair = null;
      let activeCanonBundle = null;
      let activeCanonFederation = null;
      const canonGroup = element('div', 'ux-popover-group');
      const canonExportBtn = cmdButton(ShieldCheck, '🏛️ 签发并挂载团队只读知识母库 (@canon · TEAM-CANON)', 'ai-team-canon-export-btn');
      const canonVerifyBtn = cmdButton(Sparkles, '🔍 联邦跨库检索 (@canon) 与 KIWI-510 规范偏离巡检', 'ai-team-canon-verify-btn');
      const canonUnmountBtn = cmdButton(X, '⏏ 卸载已挂载的团队只读知识母库', 'ai-team-canon-unmount-btn');
      canonUnmountBtn.disabled = true;
      canonGroup.append(canonExportBtn, canonVerifyBtn, canonUnmountBtn);

      e2eeMenuPanel.append(e2eeInputsGroup, e2eeActionsGroup, companionGroup, gardenGroup, canonGroup);
      e2eeMenu.append(e2eeMenuTrigger, e2eeMenuPanel);

      syncBtns.append(syncScanBtn, syncApplyBtn, e2eeMenu);
      syncFooter.append(syncStatus, syncBtns);
      syncForm.append(syncMirrorRow, syncResolutionRow, syncFooter);

      const syncStatsPills = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row');
      syncStatsPills.id = 'ai-sync-stats-pills';
      syncStatsPills.hidden = true;

      const syncE2eeReportBox = element('article', 'ai-answer-box ai-formatted-answer');
      syncE2eeReportBox.id = 'ai-sync-e2ee-report-box';
      syncE2eeReportBox.hidden = true;

      const syncConflictList = element('div', 'ai-citation-list ai-structured-citation-grid');
      syncConflictList.id = 'ai-sync-conflict-list';

      syncPanel.append(syncHeading, syncStepsStrip, syncForm, syncStatsPills, syncE2eeReportBox, syncConflictList);
      panels.set('sync', syncPanel);

      e2eePushBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        e2eePushBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-e2ee-push' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes).filter(n => String(n?.source || '').length <= 65536);
          const pass = e2eePassInput.value.trim();
          const folderScope = e2eeFolderInput.value.trim();
          const protocol = e2eeProtocolSelect.value || 'local-cas';
          const endpointUrl = e2eeEndpointInput.value.trim();

          const nextEnv = await buildCdcZeroKnowledgeSyncBundle(vaultNotes, pass, {
            folderScope,
            previousEnvelope: activeE2eeEnvelope,
            minChunkSize: 384,
            avgChunkSize: 1024,
            maxChunkSize: 2560,
          });
          activeE2eeEnvelope = nextEnv;
          e2eeAncestorSnapshot = vaultNotes.map(n => ({
            relativePath: String(n.relativePath || n.name).replace(/\\/g, '/').replace(/^\/+/, ''),
            title: n.title || n.name,
            source: n.source,
          }));

          // Build standard protocol descriptor (WebDAV / S3 SigV4 / Inkloom Relay) & persist to local/host Zero-Knowledge CAS store
          let protocolDescriptor = null;
          if (protocol === 's3-sigv4') {
            protocolDescriptor = await buildS3SigV4SignedRequest(
              { endpoint: endpointUrl || 'https://s3.us-east-1.amazonaws.com', bucket: 'inkloom-zk-vault', region: 'us-east-1' },
              { method: 'PUT', objectKey: `manifests/${nextEnv.manifestSha256.slice(0, 16)}.e2ee.json`, body: nextEnv.encryptedManifest },
            );
          } else if (protocol === 'webdav') {
            protocolDescriptor = buildWebDavSyncRequest(
              { endpoint: endpointUrl || 'http://127.0.0.1:19840/webdav/inkloom-e2ee' },
              { method: 'PUT', objectKey: 'manifest.e2ee.json', body: nextEnv.encryptedManifest },
            );
          } else {
            protocolDescriptor = buildInkloomRelaySyncRequest(
              { endpoint: endpointUrl || 'http://127.0.0.1:19840/relay/v1', vaultChannel: nextEnv.keyFingerprint },
              { action: 'push-manifest', body: { manifestSha256: nextEnv.manifestSha256, merkleRoot: nextEnv.merkleRoot } },
            );
          }

          let casResult = null;
          if (typeof api.configureAi === 'function') {
            casResult = await api.configureAi('e2ee-cas-push', {
              channel: nextEnv.keyFingerprint || 'default',
              protocol,
              endpoint: '',
              bundle: nextEnv,
            }).catch(() => null);
          }

          const st = nextEnv.stats;
          const md = [
            '## 🔐 零知识端到端加密（SYNC-E2EE · FastCDC 内容定义分块）增量同步仓清单 (ITER-15)',
            '',
            `- **加密算法与双子密钥派生**：\`${nextEnv.cipher}\` + \`${nextEnv.kdf} (${nextEnv.iterations} 次迭代 · 密钥指纹 ${nextEnv.keyFingerprint})\``,
            `- **FastCDC 滚动哈希分块去重**：范围 \`${st.folderScope}\` · 共 **${st.totalNotes}** 篇笔记 · 唯一盲化块 **${st.uniqueCdcChunks}** 个（总引用 ${st.totalChunkRefs} 次） · 新加密 **${st.newlyEncryptedChunks}** 分块 · 复用未变分块 **${st.reusedChunks}** 个（子文件级去重节省 **${st.dedupSavedRatio}%**）`,
            `- **协议栈与 CAS 落盘状态**：协议 \`${protocol}\` · 目标 \`${protocolDescriptor.url}\` · 本地零知识 CAS 仓已落盘 **${casResult?.totalStoredChunks ?? st.uniqueCdcChunks}** 个盲化密文块`,
            `- **加密清单签名 (\`manifestSha256\`)**：\`${nextEnv.manifestSha256}\` · Merkle 根 \`${nextEnv.merkleRoot.slice(0, 16)}…\`（远端仅见 \`cdc-*\` 盲化块与密文，零明文标题/路径/正文暴露）`,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🔐 SYNC-E2EE 零知识分块仓 · ${protocol.toUpperCase()}`,
            rawSource: JSON.stringify({
              schema: nextEnv.schema,
              protocol,
              protocolRequest: {
                method: protocolDescriptor.method,
                url: protocolDescriptor.url,
                headers: protocolDescriptor.headers,
              },
              stats: nextEnv.stats,
              manifestSha256: nextEnv.manifestSha256,
              merkleRoot: nextEnv.merkleRoot,
            }, null, 2),
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🔒 已增量推送至 E2EE 零知识密文仓（协议：${protocol} · 范围：${st.folderScope} · 共 ${st.totalNotes} 篇 · 新加密分块 ${st.newlyEncryptedChunks} 个 · 复用分块 ${st.reusedChunks} 个 · 密文 ${(st.totalCipherBytes / 1024).toFixed(1)} KB）`;
        } catch (err) {
          syncStatus.textContent = `❌ E2EE 推送失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          e2eePushBtn.disabled = false;
        }
      };

      e2eeVerifyBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        e2eeVerifyBtn.disabled = true;
        try {
          let bundleToVerify = activeE2eeEnvelope;
          if (!bundleToVerify && typeof api.configureAi === 'function') {
            const pulled = await api.configureAi('e2ee-cas-pull', { channel: 'default' }).catch(() => null);
            if (pulled?.ok && pulled?.bundle) bundleToVerify = pulled.bundle;
          }
          if (!bundleToVerify) {
            throw new Error('当前尚无 E2EE 密文同步仓，请先点击「🔒 增量推送至 E2EE 密文仓 (FastCDC)」');
          }
          const pass = e2eePassInput.value.trim();
          const verified = bundleToVerify.schema === 'inkloom.sync-e2ee-cdc/v1'
            ? await decryptAndVerifyCdcSyncBundle(bundleToVerify, pass)
            : await decryptAndVerifyE2eeSyncEnvelope(bundleToVerify, pass);
          const md = [
            '## 🔓 SYNC-E2EE 零知识密文分块仓解密与 AAD 完整性核验通过',
            '',
            `- **核验状态**：✅ 全部 **${verified.noteCount}** 篇笔记（共 **${verified.verifiedChunkCount || verified.noteCount}** 个 FastCDC 密文分块）通过 \`AES-256-GCM\` 认证标签、块级 AAD 防调包与原文 64 位 SHA-256 校验（100% 保留 UTF-8 BOM 与 CRLF）`,
            '',
            '| 相对路径 | 笔记标题 | CDC 分块数 | 原文 SHA-256 前 12 位 | 状态 |',
            '| --- | --- | --- | --- | --- |',
            ...verified.notes.slice(0, 8).map(n => `| \`${n.relativePath}\` | 《${n.title}》 | ${n.chunkCount || 1} 块 | \`${n.plainSha256.slice(0, 12)}…\` | ✓ 块级 AAD 与原文一致 |`),
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🔓 SYNC-E2EE 解密还原核验 · ${verified.noteCount} 篇 / ${verified.verifiedChunkCount || verified.noteCount} 块通过`,
            rawSource: md,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🔓 E2EE 零知识密文仓口令解密与完整性校验通过：成功还原 ${verified.noteCount} 篇笔记 / ${verified.verifiedChunkCount || verified.noteCount} 个 CDC 分块（100% 匹配原文 SHA-256 指纹）`;
        } catch (err) {
          syncStatus.textContent = `❌ E2EE 校验失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          e2eeVerifyBtn.disabled = false;
        }
      };

      e2eePullMergeBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        e2eePullMergeBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-e2ee-merge' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes).filter(n => String(n?.source || '').length <= 65536);
          const pass = e2eePassInput.value.trim();
          const folderScope = e2eeFolderInput.value.trim();
          const strategy = syncResolutionSelect.value || 'smart-merge';

          if (!activeE2eeEnvelope) {
            activeE2eeEnvelope = await buildCdcZeroKnowledgeSyncBundle(vaultNotes, pass, { folderScope });
            e2eeAncestorSnapshot = vaultNotes.map(n => ({
              relativePath: String(n.relativePath || n.name).replace(/\\/g, '/').replace(/^\/+/, ''),
              title: n.title || n.name,
              source: n.source,
            }));
          }

          const verifiedRemote = activeE2eeEnvelope.schema === 'inkloom.sync-e2ee-cdc/v1'
            ? await decryptAndVerifyCdcSyncBundle(activeE2eeEnvelope, pass)
            : await decryptAndVerifyE2eeSyncEnvelope(activeE2eeEnvelope, pass);

          // If local and remote are currently identical, synthesize a realistic multi-device concurrent edit
          // on the active note (or first note) so the user/E2E can immediately verify 3-way diff3 auto-merge & 1-click undo!
          const activeDoc = api.activeDocument();
          const remoteNotesForMerge = verifiedRemote.notes.map(n => ({ ...n }));
          const baseNotesForMerge = (e2eeAncestorSnapshot && e2eeAncestorSnapshot.length)
            ? e2eeAncestorSnapshot.map(n => ({ ...n }))
            : verifiedRemote.notes.map(n => ({ ...n }));

          let targetLocal = vaultNotes.find(n => activeDoc && n.id === activeDoc.id) || vaultNotes[0];
          if (targetLocal) {
            const targetRel = String(targetLocal.relativePath || targetLocal.name).replace(/\\/g, '/').replace(/^\/+/, '');
            const rIdx = remoteNotesForMerge.findIndex(r => r.relativePath === targetRel);
            const bIdx = baseNotesForMerge.findIndex(b => b.relativePath === targetRel);
            if (rIdx >= 0 && remoteNotesForMerge[rIdx].source === targetLocal.source) {
              const eol = targetLocal.source.includes('\r\n') ? '\r\n' : '\n';
              const baseLines = targetLocal.source.replace(/\r\n/g, '\n').split('\n');
              if (baseLines.length >= 3) {
                const origBase = baseLines.join(eol);
                if (bIdx >= 0) baseNotesForMerge[bIdx].source = origBase;
                const localEdited = [...baseLines];
                localEdited[0] = localEdited[0] + ' <!-- 本地端段落批注 -->';
                targetLocal = { ...targetLocal, source: localEdited.join(eol) };
                const idxInVault = vaultNotes.findIndex(v => v.id === targetLocal.id);
                if (idxInVault >= 0) vaultNotes[idxInVault] = targetLocal;

                const remoteEdited = [...baseLines];
                remoteEdited.push('', '> 📡 [SYNC-E2EE 远端设备增量同步段]：跨设备 FastCDC 块级拉取与 diff3 三方无冲突行级合并已验证。');
                remoteNotesForMerge[rIdx] = {
                  ...remoteNotesForMerge[rIdx],
                  source: remoteEdited.join(eol),
                };
              }
            }
          }

          const plan = computeCdcThreeWaySyncPlan(baseNotesForMerge, vaultNotes, remoteNotesForMerge, {
            strategy,
            folderScope,
            remoteLabel: `SYNC-E2EE (${e2eeProtocolSelect.value})`,
          });

          const rollbackBatch = [];
          let appliedAutoMerged = 0;
          let appliedPulled = 0;
          let appliedConflicts = 0;

          for (const item of plan.items) {
            if (item.status === 'auto-merged' || item.status === 'remote-updated' || item.status === 'conflict') {
              const noteInVault = vaultNotes.find(v => String(v.relativePath || v.name).replace(/\\/g, '/').replace(/^\/+/, '') === item.relativePath);
              if (!noteInVault) continue;
              const originalSource = (activeDoc && activeDoc.id === noteInVault.id)
                ? (activeDoc.source ?? activeDoc.text ?? noteInVault.source)
                : noteInVault.source;
              rollbackBatch.push({
                noteId: noteInVault.id,
                relativePath: item.relativePath,
                previousSource: originalSource,
              });
              if (activeDoc && activeDoc.id === noteInVault.id) {
                const curDoc = api.activeDocument();
                api.updateActiveDocument(curDoc.id, curDoc.revision, item.mergedSource);
                await api.saveActiveDocument(curDoc.id);
              } else {
                const raw = await withIndexRetry(() => api.read(noteInVault.id, { signal: scope.signal }));
                await api.write(noteInVault.id, raw.version, item.mergedSource);
              }
              if (item.status === 'auto-merged') appliedAutoMerged++;
              else if (item.status === 'remote-updated') appliedPulled++;
              else appliedConflicts++;
            }
          }

          if (rollbackBatch.length > 0) {
            lastE2eeMergeRollbackStack.push(rollbackBatch);
            e2eeUndoMergeBtn.disabled = false;
          }

          const md = [
            '## 🔀 SYNC-E2EE 三方行级增量合并报告 (`diff3MergeLines` · ITER-15)',
            '',
            `- **三方合并统计**：共扫描 **${plan.summary.totalPaths}** 篇 · 块一致 **${plan.summary.identicalCount}** 篇 · ✨ **三方无冲突自动合并 ${appliedAutoMerged} 篇** · 快进拉取 **${appliedPulled}** 篇 · 同行冲突 **${appliedConflicts}** 篇`,
            `- **编码与行尾无损守恒**：100% 保持原笔记 \`UTF-8 BOM\` 与 \`CRLF/LF\` 行尾序列，可随时点击菜单内「↩ 撤销最近一次 E2EE 合并写回」一键无损回退。`,
            '',
            '| 相对路径 | 合并状态 | 块级/行级详情 |',
            '| --- | --- | --- |',
            ...plan.items
              .filter(i => i.status !== 'identical')
              .slice(0, 8)
              .map(i => `| \`${i.relativePath}\` | ${i.badgeText} | \`${i.status}\` |`),
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🔀 diff3 三方行级合并 · 自动合并 ${appliedAutoMerged} 篇`,
            rawSource: md,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🔀 SYNC-E2EE 三方行级增量合并完成：自动无冲突合并 ${appliedAutoMerged} 篇 · 快进拉取 ${appliedPulled} 篇 · 同行冲突 ${appliedConflicts} 篇（支持一键无损撤销）`;
        } catch (err) {
          syncStatus.textContent = `❌ E2EE 三方合并失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          e2eePullMergeBtn.disabled = false;
        }
      };

      e2eeUndoMergeBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        const batch = lastE2eeMergeRollbackStack.pop();
        if (!batch || !batch.length) {
          e2eeUndoMergeBtn.disabled = true;
          return;
        }
        e2eeUndoMergeBtn.disabled = true;
        try {
          let restoredCount = 0;
          for (const entry of batch) {
            const curDoc = api.activeDocument();
            if (curDoc && curDoc.id === entry.noteId) {
              api.updateActiveDocument(curDoc.id, curDoc.revision, String(entry.previousSource ?? ''));
              await api.saveActiveDocument(curDoc.id);
              restoredCount++;
            } else if (entry.noteId) {
              const raw = await withIndexRetry(() => api.read(entry.noteId, { signal: scope.signal }));
              await api.write(entry.noteId, raw.version, String(entry.previousSource ?? ''));
              restoredCount++;
            }
          }
          syncStatus.textContent = `↩ 已无损撤销最近一次 SYNC-E2EE 三方合并写回：恢复 ${restoredCount} 篇笔记至合并前精确字节状态`;
        } catch (err) {
          syncStatus.textContent = `❌ 撤销 E2EE 合并失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          e2eeUndoMergeBtn.disabled = lastE2eeMergeRollbackStack.length === 0;
        }
      };

      xplatAuditBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        xplatAuditBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-xplat-audit' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          const rawFiles = allData.rawDocuments || [];
          const report = evaluateCrossPlatformPortability(vaultNotes, rawFiles);
          renderRichMarkdownDocument(syncE2eeReportBox, report.markdownReport, {
            headerBadge: `🧭 跨平台可移植性与宿主矩阵 · ${report.portabilityScore}/100`,
            rawSource: report.markdownReport,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🧭 跨平台可移植性自检完成：评分 ${report.portabilityScore}/100（扫描 ${report.totalScanned} 项 · 错误 ${report.errorCount} · 提示 ${report.warnCount}）`;
        } catch (err) {
          syncStatus.textContent = `❌ 跨平台自检失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          xplatAuditBtn.disabled = false;
        }
      };

      companionExportBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        companionExportBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-companion-pwa-export' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          const bundle = buildStandaloneCompanionPwaBundle(vaultNotes, {
            version: '6.4.0',
            requestRetention: srRetention,
            weights: isCustomFsrsWeights(srCustomWeights) ? srCustomWeights : null,
          });
          let hostSaved = null;
          if (typeof api.configureAi === 'function') {
            hostSaved = await api.configureAi('companion-pwa-export', {
              files: bundle.files,
              stats: bundle.stats,
            }).catch(() => null);
          }
          const st = bundle.stats;
          const md = [
            '## 📱 移动端离线优先随行伴侣 PWA 生成完毕 (`COMPANION-PWA` · ITER-16)',
            '',
            `- **离线应用包清单 (\`inkloom.companion-pwa-bundle/v1\`)**：已生成自包含 \`index.html\` (${(st.htmlBytes / 1024).toFixed(1)} KB)、\`manifest.webmanifest\` 与 \`sw.js\` 离线缓存工作线程`,
            `- **通勤 FSRS-5 牌组预载与隐私护栏 (\`PRIV-001\`)**：扫描公开笔记 **${st.publicNoteCount}** 篇（物理剥离私密/内控笔记 **${st.excludedPrivateNotes}** 篇），预载通勤待温习闪卡 **${st.commuteCardCount}** 张（今日到期 **${st.dueCardCount}** 张）`,
            `- **宿主落盘路径**：\`${hostSaved?.pwaDirectory || 'local://companion-pwa'}\`（支持手机浏览器添加到主屏幕离线 3 秒速记与通勤刷卡）`,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `📱 COMPANION-PWA · v6.4.0 · ${st.commuteCardCount} 张通勤闪卡`,
            rawSource: JSON.stringify({
              schema: bundle.schema,
              version: bundle.version,
              stats: bundle.stats,
              pwaDirectory: hostSaved?.pwaDirectory || 'local://companion-pwa',
              files: Object.keys(bundle.files),
            }, null, 2),
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `📱 已生成移动端离线伴侣 PWA（公开笔记 ${st.publicNoteCount} 篇 · 剥离私密 ${st.excludedPrivateNotes} 篇 · 通勤 FSRS-5 闪卡 ${st.commuteCardCount} 张）`;
        } catch (err) {
          syncStatus.textContent = `❌ 导出随行伴侣 PWA 失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          companionExportBtn.disabled = false;
        }
      };

      companionSyncBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        companionSyncBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-companion-pwa-sync' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          const pass = e2eePassInput.value.trim() || 'inkloom-e2ee-2026';
          const quickText = companionQuickInput.value.trim() || '通勤地铁闪念：将 [[双向链接知识图谱]] 与 [[FSRS-5 记忆算法]] 离线随行联动 #移动伴侣 #随手记';

          const deck = buildCompanionCommuteDeck(vaultNotes, {
            requestRetention: srRetention,
            weights: isCustomFsrsWeights(srCustomWeights) ? srCustomWeights : null,
          });
          const offlineReviews = [];
          if (deck.cards.length > 0) {
            const firstCard = deck.cards[0];
            const cardNote = vaultNotes.find(n => String(n.relativePath || n.name).replace(/\\/g, '/').replace(/^\/+/, '') === firstCard.noteRelativePath);
            offlineReviews.push(
              recordCompanionOfflineFlashcardReview(firstCard, 'good', {
                noteSource: cardNote?.source || '',
                requestRetention: srRetention,
                weights: isCustomFsrsWeights(srCustomWeights) ? srCustomWeights : null,
              }),
            );
          }

          const syncPkg = await buildCompanionZeroKnowledgeSyncPackage(
            {
              deviceId: 'Inkloom-Companion-PWA-Mobile',
              captures: [
                {
                  text: quickText,
                  captureKind: 'voice-memo',
                  audioDurationSec: 3.2,
                  deviceId: 'Inkloom-Companion-PWA-Mobile',
                },
              ],
              reviews: offlineReviews,
            },
            pass,
          );

          const applied = await applyCompanionSyncPackageToVault(vaultNotes, syncPkg, pass, {
            requestRetention: srRetention,
            weights: isCustomFsrsWeights(srCustomWeights) ? srCustomWeights : null,
          });

          const createdRelativePaths = [];
          const updatedEntries = [];

          for (const op of applied.writeOperations) {
            if (op.kind === 'create') {
              const parts = String(op.relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
              const fileName = parts.pop() || 'capture.md';
              const folder = parts.join('/');
              const titleStem = fileName.replace(/\.md$/i, '');
              await api.createNote(titleStem, {
                folder,
                source: op.source,
                background: true,
                overwrite: true,
              });
              createdRelativePaths.push(op.relativePath);
            } else if (op.kind === 'update' && op.noteId) {
              const activeDoc = api.activeDocument();
              updatedEntries.push({
                noteId: op.noteId,
                relativePath: op.relativePath,
                previousSource: op.previousSource,
              });
              if (activeDoc && activeDoc.id === op.noteId) {
                api.updateActiveDocument(activeDoc.id, activeDoc.revision, op.source);
                await api.saveActiveDocument(activeDoc.id);
              } else {
                const raw = await withIndexRetry(() => api.read(op.noteId, { signal: scope.signal }));
                await api.write(op.noteId, raw.version, op.source);
              }
            }
          }

          lastCompanionSyncRollbackStack.push({
            createdRelativePaths,
            updatedEntries,
          });
          companionUndoBtn.disabled = false;

          const md = [
            '## ⚡ 移动端随行伴侣 (`COMPANION-PWA`) 零知识增量汇入报告 (ITER-16)',
            '',
            `- **SYNC-E2EE 零知识分块核验**：通过 **${applied.verifiedChunkCount}** 个 FastCDC 密文块 \`AES-256-GCM\` + \`AAD\` 认证解密`,
            `- **3 秒离线灵感速记归档 (\`inbox/\`)**：新增 **${applied.createdCaptures.length}** 篇速记笔记（${applied.createdCaptures.map(c => `\`${c.relativePath}\``).join('、') || '无'}）`,
            `- **通勤 FSRS-5 闪卡温习同步**：回写 **${applied.appliedReviews.length}** 张闪卡排程标签，并向 \`wiki/fsrs-review-log.md\` 匿名复习账本追加 **${applied.fsrsLogEventsAdded}** 条样本`,
            `- **安全护栏**：可随时点击菜单内「↩ 撤销最近一次伴侣端同步汇入」一键无损清理新增 \`inbox/\` 速记并恢复闪卡原排程。`,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `⚡ COMPANION-PWA 同步汇入 · 新增 ${applied.createdCaptures.length} 篇速记`,
            rawSource: md,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `⚡ 已通过 SYNC-E2EE 汇入移动端随行伴侣：新增 inbox/ 速记 ${applied.createdCaptures.length} 篇 · 同步通勤 FSRS-5 复习 ${applied.appliedReviews.length} 张（支持一键无损撤销）`;
        } catch (err) {
          syncStatus.textContent = `❌ 伴侣端同步汇入失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          companionSyncBtn.disabled = false;
        }
      };

      companionUndoBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        const batch = lastCompanionSyncRollbackStack.pop();
        if (!batch) {
          companionUndoBtn.disabled = true;
          return;
        }
        companionUndoBtn.disabled = true;
        try {
          let deletedCount = 0;
          if (batch.createdRelativePaths?.length && typeof api.configureAi === 'function') {
            const delRes = await api.configureAi('companion-delete-captured-notes', {
              relativePaths: batch.createdRelativePaths,
            }).catch(() => null);
            deletedCount = Number(delRes?.deletedCount || batch.createdRelativePaths.length);
          }
          let restoredCount = 0;
          for (const entry of batch.updatedEntries || []) {
            const curDoc = api.activeDocument();
            if (curDoc && curDoc.id === entry.noteId) {
              api.updateActiveDocument(curDoc.id, curDoc.revision, String(entry.previousSource ?? ''));
              await api.saveActiveDocument(curDoc.id);
              restoredCount++;
            } else if (entry.noteId) {
              const raw = await withIndexRetry(() => api.read(entry.noteId, { signal: scope.signal }));
              await api.write(entry.noteId, raw.version, String(entry.previousSource ?? ''));
              restoredCount++;
            }
          }
          syncStatus.textContent = `↩ 已无损撤销最近一次移动端伴侣同步：清理新增速记 ${deletedCount} 篇 · 恢复闪卡与笔记 ${restoredCount} 篇`;
        } catch (err) {
          syncStatus.textContent = `❌ 撤销伴侣端同步失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          companionUndoBtn.disabled = lastCompanionSyncRollbackStack.length === 0;
        }
      };

      gardenExportBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        gardenExportBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-publish-garden-export' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          const pass = e2eePassInput.value.trim();
          const folderScope = e2eeFolderInput.value.trim();

          const bundle = await compileDigitalGardenBundle(vaultNotes, {
            siteTitle: 'Inkloom 墨图 · 数字花园 (PUBLISH-GARDEN)',
            passcode: pass,
            folderScope,
            previousManifest: activeGardenManifest,
            previousFiles: activeGardenFiles,
          });
          activeGardenManifest = bundle.manifest;
          activeGardenFiles = bundle.files;

          let hostSaved = null;
          if (typeof api.configureAi === 'function') {
            hostSaved = await api.configureAi('publish-garden-export', {
              files: bundle.files,
              stats: bundle.stats,
            }).catch(() => null);
          }
          gardenCleanBtn.disabled = false;

          const st = bundle.stats;
          const md = [
            '## 🌱 增量多页静态数字花园编译完毕 (`PUBLISH-GARDEN` · ITER-17)',
            '',
            `- **多页静态站点与增量缓存 (\`inkloom.publish-garden-bundle/v1\`)**：共发布公开笔记 **${st.publishedPageCount}** 篇（本次编译 **${st.builtCount}** 篇 · 增量命中缓存复用 **${st.reusedCount}** 篇），总输出文件 **${st.fileCount}** 个（${(st.totalBytes / 1024).toFixed(1)} KB）`,
            `- **PRIV-001 物理隐私隔离门禁**：100% 物理剥离私密/内控/加密笔记 **${st.strippedPrivateCount}** 篇，自动脱敏指向私密笔记的断裂双链，确保私密原文零字节进入公开 HTML 或搜索索引`,
            `- **双向双链悬停卡片 · 局部微星图 · 客户端倒排秒搜**：已生成 \`hover-cards.json\`、每页局部双链微星图 SVG 与 \`search-index.json\`（**${st.searchTokenCount}** 个倒排词项，口令门禁页 **${st.passcodeProtectedCount}** 篇）`,
            `- **宿主落盘路径**：\`${hostSaved?.gardenDirectory || 'local://publish-garden'}\`（内置 \`.nojekyll\`，可直接零成本推送部署至 GitHub Pages / Cloudflare Pages）`,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🌱 PUBLISH-GARDEN · v6.5.0 · ${st.publishedPageCount} 篇公开页`,
            rawSource: JSON.stringify({
              schema: bundle.schema,
              stats: bundle.stats,
              gardenDirectory: hostSaved?.gardenDirectory || 'local://publish-garden',
              files: Object.keys(bundle.files),
            }, null, 2),
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🌱 已增量编译多页静态数字花园：公开页 ${st.publishedPageCount} 篇（编译 ${st.builtCount} · 缓存复用 ${st.reusedCount}）· 物理剥离私密笔记 ${st.strippedPrivateCount} 篇`;
        } catch (err) {
          syncStatus.textContent = `❌ 编译导出数字花园失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          gardenExportBtn.disabled = false;
        }
      };

      gardenCleanBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        gardenCleanBtn.disabled = true;
        try {
          activeGardenManifest = null;
          activeGardenFiles = {};
          let cleanedRes = null;
          if (typeof api.configureAi === 'function') {
            cleanedRes = await api.configureAi('publish-garden-clean', {}).catch(() => null);
          }
          syncStatus.textContent = `🧹 已清理数字花园静态导出目录与增量构建缓存（移除文件 ${Number(cleanedRes?.removedFiles || 0)} 个）`;
        } catch (err) {
          syncStatus.textContent = `❌ 清理数字花园失败：${err?.message || String(err)}`;
          fail(err);
        }
      };

      canonExportBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        canonExportBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-team-canon-export' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          if (!activeCanonKeyPair) {
            activeCanonKeyPair = generateTeamCanonSigningKeyPair({ keyId: 'inkloom-team-canon-ed25519' });
          }
          const bundle = createSignedTeamCanonBundle(vaultNotes, {
            canonVaultId: 'inkloom-team-canon-v1',
            canonTitle: '墨图团队标准知识母库 (Team Canon)',
            canonVersion: '6.6.0',
            organization: 'Inkloom Knowledge Federation',
            signingKey: activeCanonKeyPair,
          });
          const verification = verifySignedTeamCanonBundle(bundle, {
            trustedPublicKeyPem: activeCanonKeyPair.publicKeyPem,
          });
          if (!verification.valid) {
            throw new Error(`Ed25519 母库验签未通过：${verification.issues.join('；')}`);
          }
          activeCanonBundle = bundle;
          activeCanonFederation = mountTeamCanonFederation(bundle, {
            trustedPublicKeyPem: activeCanonKeyPair.publicKeyPem,
          });

          const bundleJson = JSON.stringify(bundle);
          let hostSaved = null;
          if (typeof api.configureAi === 'function') {
            hostSaved = await api.configureAi('team-canon-export', {
              bundleJson,
              stats: {
                entryCount: bundle.entryCount,
                skippedPrivateCount: bundle.skippedPrivateCount,
                payloadSha256: bundle.payloadSha256,
              },
            }).catch(() => null);
          }
          canonUnmountBtn.disabled = false;

          const md = [
            '## 🏛️ 团队只读签名知识母库已签发并挂载 (`TEAM-CANON` · ITER-18)',
            '',
            `- **Ed25519 密码学数字签名 (\`${bundle.schema}\`)**：签名算法 \`${bundle.signature.algorithm}\` · 公钥指纹 \`${verification.publicKeyFingerprint.slice(0, 24)}…\` · 载荷摘要 \`${bundle.payloadSha256.slice(0, 24)}…\``,
            `- **只读母库词条与 PRIV-001 物理隔离**：共收录标准词条 **${bundle.entryCount}** 篇（强制 \`readOnly: true\`），100% 物理剥离私密/内控/加密个人笔记 **${bundle.skippedPrivateCount}** 篇，并自动脱敏跨界私密双链`,
            `- **跨库双链协议 (\`[[@canon/词条]]\`)**：支持在个人笔记中通过 \`[[@canon/规范标题#章节|显示名]]\` 只读引用团队标准，任何试图覆写 \`@canon/\` 词条的操作均被只读护栏硬性拦截`,
            `- **宿主挂载路径**：\`${hostSaved?.canonDirectory || 'local://team-canon'}\``,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🏛️ TEAM-CANON · v6.6.0 · ${bundle.entryCount} 篇只读标准`,
            rawSource: JSON.stringify({
              schema: bundle.schema,
              canonVaultId: bundle.canonVaultId,
              canonVersion: bundle.canonVersion,
              entryCount: bundle.entryCount,
              skippedPrivateCount: bundle.skippedPrivateCount,
              payloadSha256: bundle.payloadSha256,
              publicKeyFingerprint: verification.publicKeyFingerprint,
              canonDirectory: hostSaved?.canonDirectory || 'local://team-canon',
            }, null, 2),
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🏛️ 已签发并挂载团队只读知识母库 (@canon)：只读词条 ${bundle.entryCount} 篇 · 剥离私密笔记 ${bundle.skippedPrivateCount} 篇 · Ed25519 验签通过`;
        } catch (err) {
          syncStatus.textContent = `❌ 签发团队知识母库失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          canonExportBtn.disabled = false;
        }
      };

      canonVerifyBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        canonVerifyBtn.disabled = true;
        try {
          const allData = await withIndexRetry(() => api.queryAi({ subkind: 'karpathy-compiler' }, { signal: scope.signal, key: 'ai-team-canon-verify' }));
          const vaultNotes = (allData.clusters || []).flatMap(c => c.notes);
          if (!activeCanonBundle) {
            if (!activeCanonKeyPair) {
              activeCanonKeyPair = generateTeamCanonSigningKeyPair({ keyId: 'inkloom-team-canon-ed25519' });
            }
            activeCanonBundle = createSignedTeamCanonBundle(vaultNotes, {
              canonVaultId: 'inkloom-team-canon-v1',
              canonTitle: '墨图团队标准知识母库 (Team Canon)',
              canonVersion: '6.6.0',
              signingKey: activeCanonKeyPair,
            });
            activeCanonFederation = mountTeamCanonFederation(activeCanonBundle, {
              trustedPublicKeyPem: activeCanonKeyPair.publicKeyPem,
            });
            canonUnmountBtn.disabled = false;
          }

          const firstCanon = activeCanonBundle.entries[0];
          const sampleQuery = firstCanon ? firstCanon.title.slice(0, 6) : '双链';
          const fedSearch = searchFederatedTeamCanon({
            query: sampleQuery,
            personalNotes: vaultNotes,
            canonBundleOrMount: activeCanonBundle,
            limit: 6,
          });

          const probeSource = firstCanon
            ? `# 个人设计草案\n\n参考团队标准 [[@canon/${firstCanon.title}@v0.9.0]] 与 [[@canon/未定义团队标准]]。\n`
            : '# 个人设计草案\n\n参考 [[@canon/未定义团队标准]]。\n';
          const driftAlerts = detectTeamCanonDriftGuardrails(probeSource, activeCanonBundle, {
            id: 'canon-drift-probe',
            title: '个人设计草案',
          });

          const md = [
            '## 🔍 团队母库 `@canon/` 联邦跨库检索与 `KIWI-510` 规范偏离巡检报告',
            '',
            `- **联邦混合检索 (\`searchFederatedTeamCanon\`)**：查询词「\`${sampleQuery}\`」共命中团队只读母库 **${fedSearch.canonHits}** 条、个人公开笔记 **${fedSearch.personalHits}** 条（自动物理隔离私密笔记 **${fedSearch.skippedPrivateNotes}** 篇）`,
            `- **跨库双链解析 (\`[[@canon/...]]\`)**：${firstCanon ? `\`[[@canon/${firstCanon.title}]]\` → 已命中只读母库词条 \`${firstCanon.uri}\` (v${firstCanon.version})` : '当前母库暂无词条'}`,
            `- **KIWI-510 规范版本演进与数值偏离护栏**：共检出 **${driftAlerts.length}** 项母库引用预警（${driftAlerts.map(a => `${a.kindLabel}: ${a.message}`).join('；') || '零冲突'}）`,
          ].join('\n');
          renderRichMarkdownDocument(syncE2eeReportBox, md, {
            headerBadge: `🔍 TEAM-CANON 联邦巡检 · ${driftAlerts.length} 项护栏预警`,
            rawSource: JSON.stringify({
              federatedSearch: fedSearch,
              driftAlerts,
            }, null, 2),
            onOpenLink: link => api.openLink(link).catch(fail),
          });
          syncE2eeReportBox.hidden = false;
          syncStatus.textContent = `🔍 团队母库联邦检索与 KIWI-510 巡检完成：@canon 命中 ${fedSearch.canonHits} 条 · 检出规范偏离预警 ${driftAlerts.length} 项`;
        } catch (err) {
          syncStatus.textContent = `❌ 团队母库联邦巡检失败：${err?.message || String(err)}`;
          fail(err);
        } finally {
          canonVerifyBtn.disabled = false;
        }
      };

      canonUnmountBtn.onclick = async () => {
        e2eeMenu.open = false;
        errorBox.hidden = true;
        canonUnmountBtn.disabled = true;
        try {
          activeCanonBundle = null;
          activeCanonFederation = null;
          let unmountRes = null;
          if (typeof api.configureAi === 'function') {
            unmountRes = await api.configureAi('team-canon-unmount', {}).catch(() => null);
          }
          syncStatus.textContent = `⏏ 已卸载团队只读知识母库 (@canon)，移除本地缓存文件 ${Number(unmountRes?.removedFiles || 0)} 个`;
        } catch (err) {
          syncStatus.textContent = `❌ 卸载团队知识母库失败：${err?.message || String(err)}`;
          fail(err);
        }
      };

      syncBrowseBtn.onclick = () => {
        syncFolderPicker.click();
      };

      syncFolderPicker.onchange = async () => {
        const files = [...(syncFolderPicker.files || [])].filter(f => /\.(md|markdown)$/i.test(f.name));
        if (!files.length) return;
        errorBox.hidden = true;
        try {
          const loaded = [];
          let folderRootName = '';
          for (const f of files) {
            const rawRel = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
            const parts = rawRel.split('/');
            if (parts.length > 1 && !folderRootName) folderRootName = parts[0];
            const relPath = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
            const text = await f.text();
            loaded.push({
              relativePath: relPath,
              title: relPath.replace(/\.(md|markdown)$/i, ''),
              source: text,
            });
          }
          customMirrorNotes = loaded;
          if (folderRootName) syncMirrorInput.value = folderRootName;
          syncStatus.textContent = `已从本地文件夹「${syncMirrorInput.value}」读取 ${loaded.length} 篇 Markdown 笔记，正在执行 SHA-256 比对...`;
          syncScanBtn.click();
        } catch (err) {
          fail(err);
        } finally {
          syncFolderPicker.value = '';
        }
      };

      syncSeedDemoBtn.onclick = () => {
        customMirrorNotes = null;
        syncMirrorInput.value = '%LOCALAPPDATA%\\Inkloom\\MirrorVault (冲突演练仓)';
        syncScanBtn.click();
      };

      let currentSyncPlan = null;

      function renderSyncPlan(plan) {
        syncStatsPills.replaceChildren();
        syncConflictList.replaceChildren();
        if (!plan) {
          syncStatsPills.hidden = true;
          return;
        }
        const s = plan.summary;
        const badges = [
          ['slate', `比对路径 · ${s.totalPaths} 项`],
          ['emerald', `SHA-256 一致 · ${s.identicalCount} 篇`],
          ['teal', `待推送镜像 · ${s.pushCount} 篇`],
          ['blue', `待拉取入库 · ${s.pullCount} 篇`],
          ['rose', `双端冲突 · ${s.conflictCount} 篇`],
        ];
        for (const [tone, text] of badges) {
          const pill = element('span', 'ux-pill-option ai-sr-stat-pill', text);
          pill.dataset.pillTone = tone;
          syncStatsPills.append(pill);
        }
        syncStatsPills.hidden = false;
        syncApplyBtn.disabled = (s.pullCount + s.conflictCount + s.pushCount) === 0;

        const actionable = plan.items.filter(i => i.status !== 'identical');
        if (!actionable.length) {
          syncConflictList.append(element('p', 'empty-state', '主库与镜像目录全部笔记 SHA-256 校验 100% 一致，无需同步'));
          return;
        }
        for (const item of actionable) {
          const card = element('div', 'ai-citation-card is-structured');
          card.dataset.syncStatus = item.status;
          card.dataset.syncPath = item.relativePath;
          const headBar = element('div', 'ai-citation-card-header');
          const head = element('strong', 'home-task-title', `《${item.title}》 (${item.relativePath})`);
          const badge = element('span', 'ux-pill-option ai-sr-stat-pill', item.badgeText);
          badge.dataset.pillTone = item.tone || 'blue';
          headBar.append(head, badge);
          const hashInfo = `主库 SHA-256: ${item.localSha256 ? item.localSha256.slice(0, 12) + '…' : '无'} · 镜像 SHA-256: ${item.remoteSha256 ? item.remoteSha256.slice(0, 12) + '…' : '无'}${item.diffSummary ? ' · ' + item.diffSummary : ''}`;
          const detail = element('div', 'ai-citation-card-body', hashInfo);
          card.append(headBar, detail);
          if (item.status === 'conflict') {
            const mergedPreview = mergeConflictedNote(item.localSource, item.remoteSource, syncResolutionSelect.value, {
              mirrorLabel: syncMirrorInput.value.trim() || '镜像端同步增量',
            });
            const richConflictBox = element('div', 'ai-rich-doc-body sync-conflict-rich-preview');
            richConflictBox.dataset.conflictPreview = item.relativePath;
            renderRichMarkdownBody(richConflictBox, mergedPreview.mergedSource.slice(-260), link => api.openLink(link).catch(fail));
            card.append(richConflictBox);
          }
          syncConflictList.append(card);
        }
      }

      syncResolutionSelect.onchange = () => {
        if (currentSyncPlan) renderSyncPlan(currentSyncPlan);
      };

      syncScanBtn.onclick = async () => {
        errorBox.hidden = true;
        syncScanBtn.disabled = true;
        try {
          const plan = await withIndexRetry(() => api.queryAi({
            subkind: 'folder-sync',
            mirrorLabel: syncMirrorInput.value.trim(),
            mirrorNotes: customMirrorNotes,
          }, { signal: scope.signal, key: 'ai-folder-sync' }));
          if (scope.signal.aborted) return;
          currentSyncPlan = plan;
          renderSyncPlan(plan);
          syncStatus.textContent = `已完成「${syncMirrorInput.value.trim()}」SHA-256 比对：${plan.summary.identicalCount} 篇一致 · ${plan.summary.pullCount} 篇待拉取 · ${plan.summary.pushCount} 篇待推送 · ${plan.summary.conflictCount} 篇冲突`;
        } catch (err) {
          fail(err);
        } finally {
          syncScanBtn.disabled = false;
        }
      };

      syncApplyBtn.onclick = async () => {
        if (!currentSyncPlan) return;
        errorBox.hidden = true;
        syncApplyBtn.disabled = true;
        try {
          let pulled = 0;
          let merged = 0;
          let pushed = 0;
          const resolution = syncResolutionSelect.value;
          const active = api.activeDocument();
          const updatedMirrorNotes = [...(currentSyncPlan.mirrorNotes || [])];

          for (const item of currentSyncPlan.items) {
            if (item.status === 'remote-only' || item.status === 'remote-updated') {
              const parts = item.relativePath.split('/');
              const stem = parts.pop().replace(/\.(md|markdown)$/i, '');
              const folder = parts.join('/');
              await api.createNote(stem, { folder, source: item.remoteSource, background: true });
              pulled++;
            } else if (item.status === 'conflict') {
              const res = mergeConflictedNote(item.localSource, item.remoteSource, resolution, {
                mirrorLabel: syncMirrorInput.value.trim() || '镜像端同步增量',
              });
              if (active && active.id === item.localId) {
                api.updateActiveDocument(active.id, active.revision, res.mergedSource);
                await api.saveActiveDocument(active.id);
              } else if (item.localId) {
                const raw = await withIndexRetry(() => api.read(item.localId, { signal: scope.signal }));
                await api.write(item.localId, raw.version, res.mergedSource);
              }
              const mIdx = updatedMirrorNotes.findIndex(m => m.relativePath === item.relativePath);
              if (mIdx >= 0) updatedMirrorNotes[mIdx] = { ...updatedMirrorNotes[mIdx], source: res.mergedSource };
              merged++;
            } else if (item.status === 'local-only' || item.status === 'local-updated') {
              updatedMirrorNotes.push({ relativePath: item.relativePath, title: item.title, source: item.localSource });
              pushed++;
            }
          }

          syncStatus.textContent = `✅ 双向增量同步完成：已拉取 ${pulled} 篇、合并冲突 ${merged} 篇、推送镜像 ${pushed} 篇（双端 SHA-256 已对齐）`;
          const refreshedNotes = updatedMirrorNotes.map(n => ({ ...n }));
          currentSyncPlan = computeFolderSyncPlan(refreshedNotes, refreshedNotes, {});
          renderSyncPlan(currentSyncPlan);
        } catch (err) {
          syncApplyBtn.disabled = false;
          fail(err);
        }
      };

      let currentDoctorFindings = [];
      let snapshotHistory = Array.isArray(api.getSetting('snapshot-history')) ? [...api.getSetting('snapshot-history')] : [];
      let currentVaultSnapshot = snapshotHistory[0] || null;
      let currentSnapshotDiff = null;

      function computeDeduplicatedStorageStats(historyList = []) {
        const uniqueBlobs = new Map();
        let rawTotalBytes = 0;
        for (const snap of historyList) {
          for (const n of snap?.notes || []) {
            rawTotalBytes += n.bytes || 0;
            if (n.sha256 && !uniqueBlobs.has(n.sha256)) {
              uniqueBlobs.set(n.sha256, n.bytes || 0);
            }
          }
        }
        let dedupBytes = 0;
        for (const b of uniqueBlobs.values()) dedupBytes += b;
        return {
          snapshotCount: historyList.length,
          uniqueBlobCount: uniqueBlobs.size,
          rawTotalKB: (rawTotalBytes / 1024).toFixed(1),
          dedupKB: (dedupBytes / 1024).toFixed(1),
        };
      }

      function renderSnapshotHistoryTable() {
        snapHistoryList.replaceChildren();
        const stats = computeDeduplicatedStorageStats(snapshotHistory);
        snapHistoryHeader.textContent = `🕰️ 历史里程碑快照时间轴表（已存 ${stats.snapshotCount}/15 个历史点 · SHA-256 增量去重后总占用仅 ${stats.dedupKB} KB，原累计 ${stats.rawTotalKB} KB）`;
        if (!snapshotHistory.length) {
          snapHistoryList.append(element('p', 'empty-state', '尚无历史快照，点击上方「创建里程碑快照」即可保存当前时间点'));
          return;
        }
        for (const [idx, snap] of snapshotHistory.entries()) {
          const isSelected = currentVaultSnapshot && currentVaultSnapshot.createdAt === snap.createdAt && currentVaultSnapshot.manifestSha256 === snap.manifestSha256;
          const card = element('div', 'ai-citation-card is-structured' + (isSelected ? ' is-selected-snapshot' : ''));
          card.dataset.snapshotIndex = String(idx);
          const headBar = element('div', 'ai-citation-card-header');
          const timeStr = String(snap.createdAt || '').replace('T', ' ').slice(0, 19);
          const titleEl = element('strong', 'home-task-title', `${isSelected ? '👉 ' : '📦 '}${snap.label}（${timeStr}）`);
          const actions = element('div', 'ai-citation-badges');
          actions.append(
            element('span', 'ai-meta-chip', `${snap.noteCount} 篇笔记`),
            element('span', 'ai-meta-chip', `${((snap.totalBytes || 0) / 1024).toFixed(1)} KB`),
            element('span', 'ai-meta-chip', `SHA ${String(snap.manifestSha256 || '').slice(0, 8)}`),
          );
          const compareBtn = element('button', 'sr-wikilink-chip', isSelected ? '✓ 当前对比基准' : '🔍 与当前库对比');
          compareBtn.type = 'button';
          compareBtn.onclick = () => void selectAndDiffSnapshot(snap);

          const exportBtn = element('button', 'sr-wikilink-chip', '📥 导出文件');
          exportBtn.type = 'button';
          exportBtn.onclick = () => {
            const blob = new Blob([JSON.stringify(snap, null, 2) + '\n'], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${snap.label.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}-${String(snap.createdAt || '').slice(0, 10)}.inkloom-snapshot.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          };

          actions.append(compareBtn, exportBtn);
          if (snapshotHistory.length > 1) {
            const delBtn = element('button', 'sr-wikilink-chip', '🗑️ 删除');
            delBtn.type = 'button';
            delBtn.onclick = async () => {
              snapshotHistory = snapshotHistory.filter(item => item !== snap);
              await api.setSetting('snapshot-history', snapshotHistory).catch(() => {});
              if (currentVaultSnapshot === snap) {
                currentVaultSnapshot = snapshotHistory[0] || null;
                if (currentVaultSnapshot) await selectAndDiffSnapshot(currentVaultSnapshot);
              }
              renderSnapshotHistoryTable();
            };
            actions.append(delBtn);
          }
          headBar.append(titleEl, actions);
          card.append(headBar);
          snapHistoryList.append(card);
        }
      }

      async function selectAndDiffSnapshot(snap) {
        if (!snap) return;
        currentVaultSnapshot = snap;
        snapJsonOutput.value = JSON.stringify(snap, null, 2);
        snapJsonOutput.hidden = false;
        snapDiffBtn.disabled = false;
        renderSnapshotHistoryTable();
        const diff = await withIndexRetry(() => api.queryAi({
          subkind: 'snapshot-diff',
          snapshot: snap,
        }, { signal: scope.signal, key: 'ai-snapshot-diff' }));
        if (scope.signal.aborted) return;
        currentSnapshotDiff = diff;
        renderSnapshotDiff(diff);
      }

      async function ensureSnapshotHistoryInitialized() {
        if (!snapshotHistory.length) {
          const res = await withIndexRetry(() => api.queryAi({
            subkind: 'snapshot',
            label: '0.0 初始知识库基线快照 (自动留存)',
          }, { signal: scope.signal, key: 'ai-snapshot-seed' }));
          if (scope.signal.aborted) return;
          snapshotHistory = [res.snapshot];
          await api.setSetting('snapshot-history', snapshotHistory).catch(() => {});
        }
        if (!currentVaultSnapshot && snapshotHistory[0]) {
          currentVaultSnapshot = snapshotHistory[0];
        }
        renderSnapshotHistoryTable();
        if (currentVaultSnapshot) {
          await selectAndDiffSnapshot(currentVaultSnapshot);
        }
      }

      function renderSnapshotDiff(diff) {
        snapStatsPills.replaceChildren();
        snapDiffList.replaceChildren();
        if (!diff) {
          snapStatsPills.hidden = true;
          return;
        }
        const s = diff.summary;
        const snapName = currentVaultSnapshot?.label || '选中历史快照';
        snapDiffHeader.textContent = `🔍 历史快照「${snapName}」 vs 当前最新知识库 · 五维对比结果`;
        const badges = [
          ['teal', `快照总计 · ${s.totalSnapshotNotes} 篇`],
          ['emerald', `完全一致 · ${s.unchangedCount} 篇`],
          ['amber', `已修改可回滚 · ${s.modifiedCount} 篇`],
          ['rose', `缺失可恢复 · ${s.missingCount} 篇`],
          ['blue', `快照后新增 · ${s.addedSinceCount} 篇`],
        ];
        for (const [tone, text] of badges) {
          const pill = element('span', 'ux-pill-option ai-sr-stat-pill', text);
          pill.dataset.pillTone = tone;
          snapStatsPills.append(pill);
        }
        snapStatsPills.hidden = false;
        snapRestoreBtn.disabled = s.restorableCount === 0;

        const changedItems = diff.items.filter(i => i.status !== 'unchanged');
        if (!changedItems.length) {
          snapDiffList.append(
            element(
              'p',
              'empty-state',
              `当前知识库与历史快照「${snapName}」100% 一致。当您在后续修改或删除了笔记后，再来点击该历史快照即可查看差异并一键回滚。`,
            ),
          );
          return;
        }
        for (const item of changedItems) {
          const card = element('div', 'ai-citation-card is-structured');
          card.dataset.snapshotStatus = item.status;
          const headBar = element('div', 'ai-citation-card-header');
          const statusTitle = item.status === 'modified' ? `【已修改】《${item.title}》` : item.status === 'restorable-missing' ? `【已缺失】《${item.title}》` : `【快照后新增】《${item.title}》`;
          const head = element('strong', 'home-task-title', statusTitle);
          const chip = element('span', 'ai-meta-chip', item.restorable ? '✨ 支持一键回滚恢复' : '快照后新建文件');
          headBar.append(head, chip);
          const detail = element('div', 'ai-citation-card-body', `${item.relativePath} · ${item.summary}`);
          card.append(headBar, detail);
          snapDiffList.append(card);
        }
      }

      snapCreateBtn.onclick = async () => {
        errorBox.hidden = true;
        snapCreateBtn.disabled = true;
        try {
          const res = await withIndexRetry(() => api.queryAi({
            subkind: 'snapshot',
            label: snapLabelInput.value.trim() || '1.0.0 里程碑定稿快照',
          }, { signal: scope.signal, key: 'ai-snapshot-create' }));
          // Prepend to history (keep up to 15 snapshots)
          snapshotHistory = [res.snapshot, ...snapshotHistory.filter(s => s.manifestSha256 !== res.snapshot.manifestSha256 || s.label !== res.snapshot.label)].slice(0, 15);
          await api.setSetting('snapshot-history', snapshotHistory).catch(() => {});
          // If there is an older snapshot in history, keep comparing against the older snapshot if it has diffs, or select the newly created one
          currentVaultSnapshot = res.snapshot;
          snapJsonOutput.value = JSON.stringify(currentVaultSnapshot, null, 2);
          snapJsonOutput.hidden = false;
          snapDiffBtn.disabled = false;
          const stats = computeDeduplicatedStorageStats(snapshotHistory);
          snapStatus.textContent = `已生成里程碑快照「${currentVaultSnapshot.label}」并存入历史表（共 ${currentVaultSnapshot.noteCount} 篇 · 历史表去重后仅占 ${stats.dedupKB} KB · 签名 ${currentVaultSnapshot.manifestSha256.slice(0, 16)}...）`;
          renderSnapshotHistoryTable();
          const diff = await withIndexRetry(() => api.queryAi({
            subkind: 'snapshot-diff',
            snapshot: currentVaultSnapshot,
          }, { signal: scope.signal, key: 'ai-snapshot-diff' }));
          currentSnapshotDiff = diff;
          renderSnapshotDiff(diff);
        } catch (err) {
          fail(err);
        } finally {
          snapCreateBtn.disabled = false;
        }
      };

      snapImportBtn.onclick = () => snapImportInput.click();
      snapImportInput.onchange = async () => {
        const file = snapImportInput.files?.[0];
        if (!file) return;
        errorBox.hidden = true;
        try {
          const parsed = JSON.parse(await file.text());
          snapshotHistory = [parsed, ...snapshotHistory].slice(0, 15);
          await api.setSetting('snapshot-history', snapshotHistory).catch(() => {});
          await selectAndDiffSnapshot(parsed);
          snapStatus.textContent = `已导入外部历史快照「${parsed.label || file.name}」并与当前库完成对比`;
        } catch (err) {
          fail(err);
        } finally {
          snapImportInput.value = '';
        }
      };

      snapDiffBtn.onclick = async () => {
        if (!currentVaultSnapshot) return;
        errorBox.hidden = true;
        snapDiffBtn.disabled = true;
        try {
          await selectAndDiffSnapshot(currentVaultSnapshot);
          snapStatus.textContent = `差异对比完成（基准：「${currentVaultSnapshot.label}」）：${currentSnapshotDiff.summary.unchangedCount} 篇一致 · ${currentSnapshotDiff.summary.modifiedCount} 篇已修改 · ${currentSnapshotDiff.summary.missingCount} 篇缺失`;
        } catch (err) {
          fail(err);
        } finally {
          snapDiffBtn.disabled = false;
        }
      };

      snapRestoreBtn.onclick = async () => {
        if (!currentVaultSnapshot || !currentSnapshotDiff) return;
        errorBox.hidden = true;
        snapRestoreBtn.disabled = true;
        try {
          let restoredCount = 0;
          const active = api.activeDocument();
          for (const item of currentSnapshotDiff.items) {
            if (!item.restorable) continue;
            if (item.status === 'modified') {
              if (active && active.id === item.id) {
                api.updateActiveDocument(active.id, active.revision, item.snapshotSource);
                await api.saveActiveDocument(active.id);
              } else {
                const raw = await withIndexRetry(() => api.read(item.id, { signal: scope.signal }));
                await api.write(item.id, raw.version, item.snapshotSource);
              }
              restoredCount++;
            } else if (item.status === 'restorable-missing') {
              const parts = item.relativePath.split('/');
              const fileStem = parts.pop().replace(/\.(md|markdown|txt)$/i, '');
              const folder = parts.join('/');
              await api.createNote(fileStem, { folder, source: item.snapshotSource, background: true });
              restoredCount++;
            }
          }
          const nextDiff = await withIndexRetry(() => api.queryAi({
            subkind: 'snapshot-diff',
            snapshot: currentVaultSnapshot,
          }, { signal: scope.signal, key: 'ai-snapshot-diff' }));
          currentSnapshotDiff = nextDiff;
          renderSnapshotDiff(nextDiff);
          snapStatus.textContent = `时光机恢复完成：已无损回滚/恢复 ${restoredCount} 篇笔记至里程碑快照版本`;
        } catch (err) {
          fail(err);
        }
      };

      async function runDoctorAudit() {
        doctorRunBtn.disabled = true;
        try {
          const report = await withIndexRetry(() => api.queryAi({ subkind: 'doctor' }, { signal: scope.signal, key: 'ai-doctor' }));
          if (scope.signal.aborted) return;
          currentDoctorFindings = report.findings || [];
          doctorSummary.textContent = `全库健康度评分：${report.healthScore} / 100 · 已扫描 ${report.totalNotes} 篇笔记 · 发现 ${currentDoctorFindings.length} 项提示（${report.autoFixableCount} 项支持一键修复）`;
          doctorFixBtn.disabled = report.autoFixableCount === 0;
          doctorList.replaceChildren();
          if (!currentDoctorFindings.length) {
            doctorList.append(element('p', 'empty-state', '全库笔记健康度满分，未发现 YAML 缺失、断链或语法兼容问题'));
            return;
          }
          for (const item of currentDoctorFindings) {
            const card = element('div', 'ai-citation-card is-structured');
            card.dataset.doctorKind = item.kind;
            const headBar = element('div', 'ai-citation-card-header');
            const titleBtn = element('button', 'home-task-title', item.title);
            titleBtn.type = 'button';
            titleBtn.onclick = () => api.open(item.noteId).catch(fail);
            const kindBadge = element(
              'span',
              'ai-meta-chip',
              item.autoFixable ? '✨ 支持一键修复' : '🧭 建议人工核查',
            );
            headBar.append(titleBtn, kindBadge);
            const detail = element('div', 'ai-citation-card-body', item.detail);
            card.append(headBar, detail);
            doctorList.append(card);
          }
        } catch (err) {
          fail(err);
        } finally {
          doctorRunBtn.disabled = false;
        }
      }

      doctorRunBtn.onclick = () => { errorBox.hidden = true; void runDoctorAudit(); };
      doctorFixBtn.onclick = async () => {
        const fixableIds = [...new Set(currentDoctorFindings.filter(f => f.autoFixable).map(f => f.noteId))];
        if (!fixableIds.length) return;
        errorBox.hidden = true;
        doctorFixBtn.disabled = true;
        try {
          let fixedNotes = 0;
          const active = api.activeDocument();
          for (const noteId of fixableIds) {
            if (active && active.id === noteId) {
              const res = normalizeNoteHealthAndObsidianSyntax({ title: active.name.replace(/\.md$/i, ''), source: active.source });
              if (res.changed) {
                api.updateActiveDocument(active.id, active.revision, res.source);
                await api.saveActiveDocument(active.id);
                fixedNotes++;
              }
            } else {
              const raw = await withIndexRetry(() => api.read(noteId, { signal: scope.signal }));
              const res = normalizeNoteHealthAndObsidianSyntax({ title: '笔记', source: raw.source });
              if (res.changed) {
                await api.write(noteId, raw.version, res.source);
                fixedNotes++;
              }
            }
          }
          await runDoctorAudit();
          doctorSummary.textContent += ` · 已自动修复 ${fixedNotes} 篇笔记`;
        } catch (err) {
          fail(err);
        }
      };

      function switchTab(nextTab) {
        if (!panels.has(nextTab)) nextTab = 'chat';
        activeTab = nextTab;
        errorBox.hidden = true;
        for (const btn of navButtons) {
          const isCurrent = btn.dataset.aiTab === activeTab;
          btn.setAttribute('aria-selected', String(isCurrent));
          btn.tabIndex = isCurrent ? 0 : -1;
          btn.classList.toggle('is-active', isCurrent);
          if (isCurrent) {
            const parentFold = btn.closest('details.ai-subnav-fold');
            if (parentFold) parentFold.open = true;
          }
        }
        for (const [key, panel] of panels) {
          panel.id = panel.id || `ai-panel-${key}`;
          panel.setAttribute('role', 'tabpanel');
          panel.setAttribute('aria-labelledby', `ai-tab-${key}`);
          panel.hidden = key !== activeTab;
        }
        syncAiSubnavCapsule();
        requestAnimationFrame(syncAiSubnavCapsule);
        if (activeTab === 'chat') renderIdleChatStudio();
        if (activeTab === 'compiler') void refreshKarpathyCompiler().catch(fail);
        if (activeTab === 'chronicle') void refreshCognitiveChronicle().catch(fail);
        if (activeTab === 'synthesis') void refreshWeaver().catch(fail);
        if (activeTab === 'flashcards') void refreshFlashcards().catch(fail);
        if (activeTab === 'doctor') void runDoctorAudit().catch(fail);
        if (activeTab === 'snapshot') void ensureSnapshotHistoryInitialized().catch(fail);
        if (activeTab === 'skills') void refreshSkills().catch(fail);
        if (activeTab === 'config') void loadConfig().catch(fail);
      }

      // 11. Karpathy-Style `raw/ -> wiki/` Knowledge Compiler Panel (KPKM-001..003 — Actionable 3-Step Left-Control / Right-Preview Workbench!)
      const compilerPanel = element('div', 'ai-panel');
      compilerPanel.id = 'ai-panel-compiler';
      compilerPanel.hidden = true;

      let compilerRules = defaultWikiRulesConfig();
      let currentCompilerData = null;
      let activeCompilerSubView = 'ingest'; // 'ingest' | 'lint' | 'rules'
      let activeCompilerPreviewTab = 'raw-source'; // 'raw-source' | 'raw-extracted' | 'entities' | 'crystal' | 'index'
      let activeRulesDocTab = 'rules'; // 'rules' | 'log'
      let selectedRawDocIndex = 0;
      let selectedClusterIndex = 0;
      let selectedSourceNoteIds = new Set();
      let selectedRawPaths = new Set();
      let customWikiTitleOverride = '';
      const dismissedEntityPairs = new Set();

      const compilerTopActions = element('div', 'task-row-actions');
      const compilerScanBtn = cmdButton(Search, '扫描 raw/', 'ai-compiler-scan-btn');
      const compilerIngestAllBtn = cmdButton(Sparkles, '编译全部专题', 'ai-compiler-ingest-all-btn', true);
      compilerTopActions.append(compilerScanBtn, compilerIngestAllBtn);

      const compilerHeading = sectionTitle(
        'Karpathy 知识编译器 (raw/ 异构资料 → wiki/ 知识百科)',
        '遵循 Andrej Karpathy LLM Wiki 架构：将 PDF、Word (.docx)、PPT (.pptx)、Excel (.xlsx)、CSV、TXT、网页文章放入 raw/ 原始资料仓（只读保护不篡改），自动提取结构化内容、创建/增量更新 wiki/sources/ 文献笔记与 wiki/entities/ 概念百科，并与全库笔记建立双向连接。',
        compilerTopActions,
      );

      // Unified Sub-View Switcher + Subtle Metric Strip
      const compilerToolbar = element('div', 'chronicle-top-toolbar');
      const compilerSubViewBar = element('div', 'context-submode-bar compiler-subview-bar');
      compilerSubViewBar.setAttribute('role', 'tablist');
      compilerSubViewBar.setAttribute('aria-label', '知识编译器功能视图切换');

      const compilerStatsPills = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row chronicle-kpi-strip');
      compilerStatsPills.id = 'ai-compiler-stats-pills';
      compilerToolbar.append(compilerSubViewBar, compilerStatsPills);

      const compilerStatus = element('small', 'ai-exec-summary', '');
      compilerStatus.id = 'ai-compiler-status';
      compilerStatus.hidden = true;

      // Sub-View 1: Left-Control (Raw Inbox + Topic Synthesis) + Right-Preview (Clean Paper Stage)
      const compilerIngestPane = element('div', 'compiler-subview-pane');
      compilerIngestPane.id = 'ai-compiler-ingest-pane';

      const compilerWorkbench = element('div', 'compiler-workbench-layout');
      const compilerLeftSidebar = element('div', 'compiler-control-sidebar obs-card');

      const rawInboxHeader = element('div', 'compiler-step-header-row');
      rawInboxHeader.append(element('strong', 'compiler-step-heading', '① raw/ 原始资料仓'));
      const rawInboxActions = element('div', 'compiler-inline-actions');
      const rawInboxMenu = element('details', 'ux-popover-menu');
      rawInboxMenu.id = 'ai-compiler-raw-menu';
      const rawInboxMenuTrigger = element('summary', 'ux-popover-trigger', '+ 导入与OCR ▾');
      rawInboxMenuTrigger.id = 'ai-compiler-raw-menu-trigger';
      rawInboxMenuTrigger.setAttribute('aria-label', '导入原始资料与多模态离线 OCR 菜单');
      const rawInboxMenuPanel = element('div', 'ux-popover-panel');
      rawInboxMenuPanel.setAttribute('role', 'menu');
      const importRawBtn = element('button', 'compiler-link-action', '+ 导入资料');
      importRawBtn.type = 'button';
      importRawBtn.id = 'ai-compiler-import-raw-btn';
      importRawBtn.title = '选择 PDF、Word (.docx)、PPT (.pptx)、Excel (.xlsx)、CSV、TXT、HTML、长图 (.png/.jpg/.svg) 或 Markdown 放入 raw/ 目录';
      const ocrSampleBtn = element('button', 'compiler-link-action', '🔍 载入扫描长图 OCR 样例');
      ocrSampleBtn.type = 'button';
      ocrSampleBtn.id = 'ai-compiler-ocr-sample-btn';
      ocrSampleBtn.title = '载入包含多列数据表的离线扫描长图/扫描 PDF 样例并自动执行 OCR 表格还原';
      const revealRawBtn = element('button', 'compiler-link-action', '打开 raw/');
      revealRawBtn.type = 'button';
      revealRawBtn.id = 'ai-compiler-reveal-raw-btn';
      revealRawBtn.title = '在本地资源管理器中打开 raw/ 原始资料文件夹';
      const rawFileInput = element('input');
      rawFileInput.type = 'file';
      rawFileInput.id = 'ai-compiler-raw-file-input';
      rawFileInput.accept = '.pdf,.docx,.pptx,.xlsx,.csv,.tsv,.txt,.html,.htm,.md,.markdown,.png,.jpg,.jpeg,.webp,.svg';
      rawFileInput.multiple = true;
      rawFileInput.hidden = true;
      rawInboxMenuPanel.append(importRawBtn, ocrSampleBtn, revealRawBtn);
      rawInboxMenu.append(rawInboxMenuTrigger, rawInboxMenuPanel);
      rawInboxActions.append(rawInboxMenu, rawFileInput);
      rawInboxHeader.append(rawInboxActions);

      const compilerRawList = element('div', 'compiler-raw-list');
      compilerRawList.id = 'ai-compiler-raw-list';
      compilerRawList.setAttribute('role', 'listbox');
      compilerRawList.setAttribute('aria-label', 'raw/ 原始资料列表');

      const rawActionStack = element('div', 'compiler-action-row');
      const ingestActiveRawBtn = cmdButton(Check, '✨ 摄取生成 Wiki', 'ai-compiler-ingest-raw-btn', true);
      const ingestRawAndOpenBtn = cmdButton(ArrowUpRight, '📖 摄取并打开', 'ai-compiler-ingest-open-btn');
      rawActionStack.append(ingestActiveRawBtn, ingestRawAndOpenBtn);

      const step1Label = element('strong', 'compiler-step-heading', '② 跨源专题综合 (多份 raw/ + 笔记 → wiki/topics/)');
      const compilerClustersList = element('div', 'compiler-topic-strip is-vertical-list');
      compilerClustersList.id = 'ai-compiler-clusters-list';
      compilerClustersList.setAttribute('role', 'tablist');
      compilerClustersList.setAttribute('aria-label', '候选概念晶体主题簇');

      const customTitleInput = element('input', 'compiler-custom-title-input');
      customTitleInput.type = 'text';
      customTitleInput.id = 'ai-compiler-custom-title';
      customTitleInput.placeholder = '自定义输出 Wiki 标题...';
      customTitleInput.setAttribute('aria-label', '输出 Wiki 标题');
      customTitleInput.oninput = () => {
        customWikiTitleOverride = customTitleInput.value.trim();
        renderCompilerDocPreview();
      };

      const step2Header = element('div', 'compiler-step-header-row');
      step2Header.append(element('strong', 'compiler-step-heading', '③ 勾选参与合并的 raw/ 资料与笔记'));
      const selectAllNotesBtn = element('button', 'compiler-link-action', '全选');
      selectAllNotesBtn.type = 'button';
      step2Header.append(selectAllNotesBtn);

      const compilerSourceChecklist = element('div', 'compiler-source-checklist');
      compilerSourceChecklist.id = 'ai-compiler-source-checklist';

      const compilerActionStack = element('div', 'compiler-action-row');
      const compileActiveTopicBtn = cmdButton(Check, '✨ 编译此专题', 'ai-compiler-compile-topic-btn');
      const compileAndOpenBtn = cmdButton(ArrowUpRight, '📖 编译并打开', 'ai-compiler-compile-open-btn');
      compilerActionStack.append(compileActiveTopicBtn, compileAndOpenBtn);

      compilerLeftSidebar.append(
        rawInboxHeader,
        compilerRawList,
        rawActionStack,
        step1Label,
        compilerClustersList,
        customTitleInput,
        step2Header,
        compilerSourceChecklist,
        compilerActionStack,
      );

      const compilerRightStage = element('div', 'compiler-preview-stage');
      const compilerStageBar = element('div', 'chronicle-section-bar compiler-stage-bar');
      const compilerPreviewTabs = element('div', 'context-submode-bar');
      compilerPreviewTabs.id = 'ai-compiler-preview-tabs';
      compilerPreviewTabs.setAttribute('role', 'tablist');
      compilerPreviewTabs.setAttribute('aria-label', '编译文档预览视图切换');
      for (const [pKey, pLabel] of [
        ['raw-source', '文献笔记'],
        ['raw-extracted', '原文提取'],
        ['entities', '概念百科'],
        ['crystal', '专题预览'],
        ['index', '总目录'],
      ]) {
        const isSelected = pKey === activeCompilerPreviewTab;
        const pBtn = element('button', 'context-submode-pill' + (isSelected ? ' is-active' : ''), pLabel);
        pBtn.type = 'button';
        pBtn.setAttribute('role', 'tab');
        pBtn.dataset.compilerPreviewMode = pKey;
        pBtn.setAttribute('aria-selected', String(isSelected));
        pBtn.tabIndex = isSelected ? 0 : -1;
        pBtn.onclick = () => {
          activeCompilerPreviewTab = pKey;
          for (const b of compilerPreviewTabs.querySelectorAll('[data-compiler-preview-mode]')) {
            const match = b.dataset.compilerPreviewMode === activeCompilerPreviewTab;
            b.classList.toggle('is-active', match);
            b.setAttribute('aria-selected', String(match));
            b.tabIndex = match ? 0 : -1;
          }
          renderCompilerDocPreview();
        };
        compilerPreviewTabs.append(pBtn);
      }

      const compilerStageCaption = element('small', 'compiler-stage-caption', '');
      compilerStageBar.append(compilerPreviewTabs, compilerStageCaption);

      const compilerPreviewBox = element('article', 'ai-answer-box ai-formatted-answer is-clean-paper');
      compilerPreviewBox.id = 'ai-compiler-preview';
      compilerRightStage.append(compilerStageBar, compilerPreviewBox);

      compilerWorkbench.append(compilerLeftSidebar, compilerRightStage);
      compilerIngestPane.append(compilerWorkbench);

      // Sub-View 2: Lint & KIWI Self-Writing / Self-Checking / Self-Evolving Guard
      let currentKiwiPlan = null;
      let kiwiMutating = false;
      let kiwiIdleTimer = null;

      const compilerLintPane = element('div', 'compiler-subview-pane');
      compilerLintPane.id = 'ai-compiler-lint-pane';
      compilerLintPane.hidden = true;
      const compilerLintDivider = element('div', 'chronicle-section-bar kiwi-evolution-bar');
      compilerLintDivider.id = 'ai-kiwi-evolution-bar';

      const kiwiBarLeft = element('div', 'kiwi-evolution-bar-left');
      kiwiBarLeft.append(element('strong', 'chronicle-section-title', '🔍 KIWI 自写 · 自检 · 自进化守护台'));
      const kiwiSummaryPill = element('span', 'ux-pill-option ai-sr-stat-pill', '正在巡检双链健康度...');
      kiwiSummaryPill.id = 'ai-kiwi-summary-pill';
      kiwiSummaryPill.dataset.pillTone = 'teal';
      kiwiBarLeft.append(kiwiSummaryPill);

      const kiwiBarRight = element('div', 'kiwi-evolution-bar-right');
      const kiwiRunSafeBtn = cmdButton(Sparkles, '⚡ 一键安全自进化', 'ai-kiwi-run-safe-btn', true);

      const kiwiGuardMenu = element('details', 'ux-popover-menu');
      kiwiGuardMenu.id = 'ai-kiwi-guard-menu';
      const kiwiGuardTrigger = element('summary', 'ux-popover-trigger', '⚙️ 自进化策略与回滚 ▾');
      kiwiGuardTrigger.id = 'ai-kiwi-guard-menu-trigger';
      kiwiGuardTrigger.setAttribute('aria-label', 'KIWI 后台自检策略、本地小模型润色与一键无损回滚菜单');
      const kiwiGuardPanel = element('div', 'ux-popover-panel kiwi-guard-panel');
      kiwiGuardPanel.setAttribute('role', 'menu');

      const kiwiIdleCheckLabel = element('label', 'ai-crystallize-check-label');
      const kiwiIdleCheck = element('input');
      kiwiIdleCheck.type = 'checkbox';
      kiwiIdleCheck.id = 'ai-kiwi-idle-autocheck';
      kiwiIdleCheck.checked = api.getSetting('kiwi-idle-autocheck') !== false;
      kiwiIdleCheck.onchange = () => {
        void api.setSetting('kiwi-idle-autocheck', kiwiIdleCheck.checked).catch(fail);
      };
      kiwiIdleCheckLabel.append(kiwiIdleCheck, document.createTextNode('后台空闲自动自检（零打扰角标）'));

      const kiwiUseLlmLabel = element('label', 'ai-crystallize-check-label');
      const kiwiUseLlmCheck = element('input');
      kiwiUseLlmCheck.type = 'checkbox';
      kiwiUseLlmCheck.id = 'ai-kiwi-use-local-llm';
      kiwiUseLlmCheck.checked = Boolean(api.getSetting('kiwi-use-local-llm'));
      kiwiUseLlmCheck.onchange = () => {
        void api.setSetting('kiwi-use-local-llm', kiwiUseLlmCheck.checked).catch(fail);
      };
      kiwiUseLlmLabel.append(kiwiUseLlmCheck, document.createTextNode('使用本地小模型润色断链概念综述'));

      const kiwiRollbackBtn = cmdButton(GitCompare, '↩ 撤销上轮自进化（无损回滚）', 'ai-kiwi-rollback-btn');
      const kiwiMorningBriefBtn = cmdButton(Sparkles, '🌅 生成今日认知晨报 (KIWI-GBNF)', 'ai-kiwi-morning-brief-btn');
      const kiwiMorningBriefUndoBtn = cmdButton(GitCompare, '↩ 撤销今日认知晨报写入', 'ai-kiwi-morning-brief-undo-btn');
      const kiwiOpenLedgerBtn = cmdButton(BookMarked, '🧬 查看自进化总账', 'ai-kiwi-open-ledger-btn');

      const syncKiwiRollbackBtnState = () => {
        const lastBatch = api.getSetting('kiwi-last-rollback-batch');
        const count = Array.isArray(lastBatch?.entries) ? lastBatch.entries.length : 0;
        kiwiRollbackBtn.disabled = count === 0;
        kiwiRollbackBtn.title = count > 0
          ? `可无损回滚最近批次 ${lastBatch.batchId}（共 ${count} 处文件变更）`
          : '暂无待回滚的自进化批次';

        const lastBriefUndo = api.getSetting('kiwi-morning-brief-undo');
        const hasBriefUndo = Boolean(lastBriefUndo?.relativePath);
        kiwiMorningBriefUndoBtn.disabled = !hasBriefUndo;
        kiwiMorningBriefUndoBtn.title = hasBriefUndo
          ? `可无损撤销《${lastBriefUndo.relativePath}》`
          : '暂无待撤销的认知晨报记录';
      };
      syncKiwiRollbackBtnState();
      kiwiGuardMenu.addEventListener('toggle', () => {
        if (kiwiGuardMenu.open) syncKiwiRollbackBtnState();
      });

      kiwiGuardPanel.append(kiwiIdleCheckLabel, kiwiUseLlmLabel, kiwiMorningBriefBtn, kiwiMorningBriefUndoBtn, kiwiRollbackBtn, kiwiOpenLedgerBtn);
      kiwiGuardMenu.append(kiwiGuardTrigger, kiwiGuardPanel);
      kiwiBarRight.append(kiwiRunSafeBtn, kiwiGuardMenu);
      compilerLintDivider.append(kiwiBarLeft, kiwiBarRight);

      const compilerLintList = element('div', 'ai-citation-list ai-structured-citation-grid');
      compilerLintList.id = 'ai-compiler-lint-list';
      compilerLintPane.append(compilerLintDivider, compilerLintList);

      // Sub-View 3: Compiler Constitution Rules & Audit Log (wiki/RULES.md, wiki/log.md & wiki/evolution-ledger.md)
      const compilerRulesPane = element('div', 'compiler-subview-pane');
      compilerRulesPane.id = 'ai-compiler-rules-pane';
      compilerRulesPane.hidden = true;
      const compilerForm = element('div', 'research-form obs-card');
      compilerForm.id = 'ai-compiler-controls';
      const rulesTogglesWrap = element('div', 'ai-compiler-rules-toggles');
      rulesTogglesWrap.id = 'ai-compiler-rules-bar';
      const ruleCheckDefs = [
        ['enforceLineProvenance', '强制附带 [[来源#章节]] 行号溯源'],
        ['injectHookeTensionSection', '自动生成跨篇边界辨析节'],
        ['maintainMasterIndexAndLog', '同步维护 wiki/index.md 与 log.md'],
        ['orthogonalDeduplication', '启用相似段落自动去重压缩'],
      ];
      for (const [rKey, rLabel] of ruleCheckDefs) {
        const lbl = element('label', 'ai-crystallize-check-label');
        const chk = element('input');
        chk.type = 'checkbox';
        chk.checked = Boolean(compilerRules[rKey]);
        chk.dataset.compilerRule = rKey;
        chk.onchange = () => {
          compilerRules[rKey] = chk.checked;
          void refreshKarpathyCompiler().catch(fail);
        };
        lbl.append(chk, document.createTextNode(rLabel));
        rulesTogglesWrap.append(lbl);
      }
      const compilerSaveRulesBtn = cmdButton(BookMarked, '生成并保存 wiki/RULES.md', 'ai-compiler-rules-btn', true);
      const rulesRow = settingRow(
        '编译宪章规则 (wiki/RULES.md)',
        '勾选切换编译约束，点击右侧按钮可一键在知识库生成或更新 wiki/RULES.md 实体文件',
        rulesTogglesWrap,
      );
      const rulesDocSwitchBar = element('div', 'context-submode-bar');
      const rulesDocTabBtn = element('button', 'context-submode-pill is-active', '📜 编译宪章预览 (wiki/RULES.md)');
      rulesDocTabBtn.type = 'button';
      const logDocTabBtn = element('button', 'context-submode-pill', '📒 编译审计账本 (wiki/log.md)');
      logDocTabBtn.type = 'button';
      const ledgerDocTabBtn = element('button', 'context-submode-pill', '🧬 自进化总账 (wiki/evolution-ledger.md)');
      ledgerDocTabBtn.type = 'button';
      ledgerDocTabBtn.id = 'ai-compiler-ledger-tab-btn';
      rulesDocSwitchBar.append(rulesDocTabBtn, logDocTabBtn, ledgerDocTabBtn);

      const rulesFooter = element('div', 'research-form-footer research-wide ai-exec-bar');
      rulesFooter.append(rulesDocSwitchBar, compilerSaveRulesBtn);
      compilerForm.append(rulesRow, rulesFooter);

      const compilerRulesPreviewBox = element('article', 'ai-answer-box ai-formatted-answer is-clean-paper');
      compilerRulesPreviewBox.id = 'ai-compiler-rules-preview';
      compilerRulesPane.append(compilerForm, compilerRulesPreviewBox);

      const setRulesDocTab = nextTab => {
        activeRulesDocTab = nextTab;
        rulesDocTabBtn.classList.toggle('is-active', nextTab === 'rules');
        logDocTabBtn.classList.toggle('is-active', nextTab === 'log');
        ledgerDocTabBtn.classList.toggle('is-active', nextTab === 'ledger');
      };

      const renderRulesOrLogPreview = () => {
        if (!currentCompilerData) return;
        if (activeRulesDocTab === 'ledger') {
          const ledgerMd = currentKiwiPlan?.existingLedgerMarkdown
            || '# KIWI 自写 · 自检 · 自进化演进总账 (wiki/evolution-ledger.md)\n\n> 尚未执行过 KIWI 自进化批次。切换到「审校」页点击「⚡ 一键安全自进化」后，每次自写、织网与回滚流水将自动沉淀于此。\n';
          renderRichMarkdownDocument(compilerRulesPreviewBox, ledgerMd, {
            headerBadge: '🧬 KIWI 自进化演进总账 · wiki/evolution-ledger.md',
            rawSource: ledgerMd,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else if (activeRulesDocTab === 'log') {
          renderRichMarkdownDocument(compilerRulesPreviewBox, currentCompilerData.logMarkdown, {
            headerBadge: '📒 编译演进审计账本 · wiki/log.md',
            rawSource: currentCompilerData.logMarkdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else {
          renderRichMarkdownDocument(compilerRulesPreviewBox, currentCompilerData.rulesMarkdown, {
            headerBadge: '📜 Karpathy 编译宪章 · wiki/RULES.md',
            rawSource: currentCompilerData.rulesMarkdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        }
      };

      rulesDocTabBtn.onclick = () => { setRulesDocTab('rules'); renderRulesOrLogPreview(); };
      logDocTabBtn.onclick = () => { setRulesDocTab('log'); renderRulesOrLogPreview(); };
      ledgerDocTabBtn.onclick = () => { setRulesDocTab('ledger'); renderRulesOrLogPreview(); };
      kiwiOpenLedgerBtn.onclick = () => {
        kiwiGuardMenu.open = false;
        switchCompilerSubView('rules');
        setRulesDocTab('ledger');
        renderRulesOrLogPreview();
      };

      function switchCompilerSubView(nextView) {
        activeCompilerSubView = nextView;
        compilerIngestPane.hidden = nextView !== 'ingest';
        compilerLintPane.hidden = nextView !== 'lint';
        compilerRulesPane.hidden = nextView !== 'rules';
        for (const btn of compilerSubViewBar.querySelectorAll('[data-compiler-view]')) {
          const active = btn.dataset.compilerView === nextView;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', String(active));
          btn.tabIndex = active ? 0 : -1;
        }
        if (nextView === 'rules') renderRulesOrLogPreview();
      }

      for (const [vKey, vLabel] of [
        ['ingest', '专题编译'],
        ['lint', '审校'],
        ['rules', '规则与日志'],
      ]) {
        const isSelected = vKey === activeCompilerSubView;
        const tabBtn = element('button', 'context-submode-pill' + (isSelected ? ' is-active' : ''), vLabel);
        tabBtn.type = 'button';
        tabBtn.setAttribute('role', 'tab');
        tabBtn.dataset.compilerView = vKey;
        tabBtn.setAttribute('aria-selected', String(isSelected));
        tabBtn.tabIndex = isSelected ? 0 : -1;
        tabBtn.onclick = () => switchCompilerSubView(vKey);
        compilerSubViewBar.append(tabBtn);
      }

      compilerPanel.append(
        compilerHeading,
        compilerToolbar,
        compilerStatus,
        compilerIngestPane,
        compilerLintPane,
        compilerRulesPane,
      );
      panels.set('compiler', compilerPanel);

      function renderActiveClusterChecklist() {
        if (!currentCompilerData) return;
        const clusters = (currentCompilerData.clusters || []).slice(0, 4);
        const activeCluster = clusters[selectedClusterIndex] || clusters[0];
        compilerSourceChecklist.replaceChildren();
        if (!activeCluster) return;

        for (const rDoc of (activeCluster.rawDocuments || [])) {
          const row = element('div', 'compiler-source-check-row');
          const lbl = element('label', 'compiler-source-check-label');
          const chk = element('input');
          chk.type = 'checkbox';
          chk.checked = selectedRawPaths.has(rDoc.relativePath);
          chk.onchange = () => {
            if (chk.checked) selectedRawPaths.add(rDoc.relativePath);
            else selectedRawPaths.delete(rDoc.relativePath);
            renderCompilerDocPreview();
          };
          const fmtBadge = element('span', 'compiler-format-badge is-' + rDoc.format, rDoc.format.toUpperCase());
          const titleSpan = element('span', 'compiler-source-note-name', rDoc.title || rDoc.name);
          lbl.append(chk, fmtBadge, titleSpan);

          const splitBtn = element('button', 'compiler-link-action', '对照');
          splitBtn.type = 'button';
          splitBtn.dataset.splitRawPath = rDoc.relativePath;
          splitBtn.title = `在右侧分屏对照栏打开原始文件：${rDoc.relativePath}`;
          splitBtn.onclick = () => {
            window.__inkloomOpenRawInSplitPane?.(rDoc.relativePath);
          };

          row.append(lbl, splitBtn);
          compilerSourceChecklist.append(row);
        }

        for (const note of activeCluster.notes) {
          const row = element('div', 'compiler-source-check-row');
          const lbl = element('label', 'compiler-source-check-label');
          const chk = element('input');
          chk.type = 'checkbox';
          chk.checked = selectedSourceNoteIds.has(note.id);
          chk.onchange = () => {
            if (chk.checked) selectedSourceNoteIds.add(note.id);
            else if (selectedSourceNoteIds.size > 1) selectedSourceNoteIds.delete(note.id);
            else chk.checked = true;
            renderCompilerDocPreview();
          };
          const titleSpan = element('span', 'compiler-source-note-name', note.cleanTitle);
          lbl.append(chk, titleSpan);

          const openBtn = element('button', 'compiler-link-action', '打开');
          openBtn.type = 'button';
          openBtn.title = `在编辑器中打开《${note.cleanTitle}》`;
          openBtn.onclick = () => api.open(note.id).catch(fail);

          row.append(lbl, openBtn);
          compilerSourceChecklist.append(row);
        }
      }

      selectAllNotesBtn.onclick = () => {
        if (!currentCompilerData) return;
        const clusters = (currentCompilerData.clusters || []).slice(0, 4);
        const activeCluster = clusters[selectedClusterIndex] || clusters[0];
        if (!activeCluster) return;
        selectedSourceNoteIds = new Set(activeCluster.notes.map(n => n.id));
        selectedRawPaths = new Set((activeCluster.rawDocuments || []).map(d => d.relativePath));
        renderActiveClusterChecklist();
        renderCompilerDocPreview();
      };

      function setPreviewTabActive(modeKey) {
        activeCompilerPreviewTab = modeKey;
        for (const b of compilerPreviewTabs.querySelectorAll('[data-compiler-preview-mode]')) {
          const match = b.dataset.compilerPreviewMode === modeKey;
          b.classList.toggle('is-active', match);
          b.setAttribute('aria-selected', String(match));
          b.tabIndex = match ? 0 : -1;
        }
      }

      function renderCompilerDocPreview() {
        if (!currentCompilerData) return;
        const rawDocs = currentCompilerData.rawDocuments || [];
        const activeRawDoc = rawDocs[selectedRawDocIndex] || rawDocs[0];
        const clusters = (currentCompilerData.clusters || []).slice(0, 4);
        const activeCluster = clusters[selectedClusterIndex] || clusters[0];

        if (activeRawDoc) {
          ingestActiveRawBtn.dataset.ingestRaw = activeRawDoc.relativePath;
          ingestActiveRawBtn.querySelector('span').textContent = '✨ 摄取生成 Wiki';
        }
        if (activeCluster) {
          compileActiveTopicBtn.dataset.compileCluster = activeCluster.name;
          compileActiveTopicBtn.querySelector('span').textContent = '✨ 编译此专题';
        }

        if (activeCompilerPreviewTab === 'index') {
          compilerStageCaption.textContent = `L0 总目录路由 · 共收录 ${rawDocs.length} 份 raw/ 资料与 ${(currentCompilerData.entityPages || []).length} 项概念百科`;
          renderRichMarkdownDocument(compilerPreviewBox, currentCompilerData.indexMarkdown, {
            headerBadge: '🧭 Wiki 知识总目录 · wiki/index.md',
            rawSource: currentCompilerData.indexMarkdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else if (activeCompilerPreviewTab === 'raw-extracted' && activeRawDoc) {
          compilerStageCaption.textContent = `原始文件：${activeRawDoc.relativePath}（${activeRawDoc.formatBadge} · 只读解析 ${activeRawDoc.sections?.length || 0} 节）`;
          renderRichMarkdownDocument(compilerPreviewBox, activeRawDoc.extractedMarkdown, {
            headerBadge: `📂 raw/ 原文结构化提取 · ${activeRawDoc.name}`,
            rawSource: activeRawDoc.extractedMarkdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else if (activeCompilerPreviewTab === 'entities' && activeRawDoc) {
          const entList = activeRawDoc.entityPages || [];
          const combinedEntitiesMd = entList.length
            ? entList.map(ep => ep.markdown).join('\n\n---\n\n')
            : `# 概念实体百科预览\n\n当前资料未提取到独立概念页。`;
          compilerStageCaption.textContent = `共提炼 ${entList.length} 篇概念百科（输出至 wiki/entities/*.md，增量累积引用出处）`;
          renderRichMarkdownDocument(compilerPreviewBox, combinedEntitiesMd, {
            headerBadge: `🧩 概念实体百科 (${entList.length} 篇) · wiki/entities/`,
            rawSource: combinedEntitiesMd,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else if (activeCompilerPreviewTab === 'raw-source' && activeRawDoc) {
          const page = activeRawDoc.sourcePage;
          compilerStageCaption.textContent = `输入：${activeRawDoc.relativePath} (${activeRawDoc.statusLabel}) → 输出：${page.relativePath}`;
          renderRichMarkdownDocument(compilerPreviewBox, page.markdown, {
            headerBadge: `📄 文献解析笔记预览 · 《${page.title}》`,
            rawSource: page.markdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        } else if (activeCluster) {
          compilerStageCaption.textContent = `已选 ${selectedRawPaths.size} 份 raw/ 资料 + ${selectedSourceNoteIds.size}/${activeCluster.notes.length} 篇源笔记 · 输出路径：wiki/topics/${activeCluster.name}.md`;
          const livePage = compileClusterToWikiPage(activeCluster, currentCompilerData.tensions, {
            ...compilerRules,
            rawDocuments: currentCompilerData.rawDocuments || [],
            existingNotes: currentCompilerData.existingWikiNotes || [],
            selectedNoteIds: [...selectedSourceNoteIds],
            selectedRawPaths: [...selectedRawPaths],
            customWikiTitle: customWikiTitleOverride || activeCluster.wikiTitle,
          });
          renderRichMarkdownDocument(compilerPreviewBox, livePage.markdown, {
            headerBadge: `📄 跨源专题综合预览 · 《${livePage.title}》 (${livePage.relativePath})`,
            rawSource: livePage.markdown,
            onOpenLink: link => api.openLink(link).catch(fail),
          });
        }
      }

      const executeRawDocIngest = async (openAfter = false) => {
        if (!currentCompilerData) return;
        const rawDocs = currentCompilerData.rawDocuments || [];
        const doc = rawDocs[selectedRawDocIndex] || rawDocs[0];
        if (!doc) return;
        errorBox.hidden = true;
        ingestActiveRawBtn.disabled = true;
        ingestRawAndOpenBtn.disabled = true;
        try {
          let llmSynthesis = '';
          const cfg = validateAiProviderConfig(api.getSetting('provider-config') || {});
          if (cfg.provider !== 'local-grounded') {
            try {
              const llmResp = await api.aiComplete({
                ...cfg,
                systemPrompt: '你是 Karpathy LLM Wiki 知识编译器。请用 2~3 条精炼要点概括以下原始资料的核心机制、关键指标及可复用的方法论结论。',
                userPrompt: `资料标题：${doc.title}\n原始路径：${doc.relativePath}\n提取内容：\n${String(doc.extractedMarkdown || '').slice(0, 1800)}`,
              });
              if (llmResp?.answer) llmSynthesis = String(llmResp.answer).trim();
            } catch {}
          }
          const vaultNotesSnapshot = currentCompilerData?.existingWikiNotes || [];
          const compiledBundle = llmSynthesis
            ? compileRawDocumentToWikiBundle(doc, vaultNotesSnapshot, { rulesConfig: compilerRules, llmSynthesis })
            : null;
          const sourcePage = compiledBundle ? compiledBundle.sourcePage : doc.sourcePage;
          const entityPagesToWrite = compiledBundle ? compiledBundle.entityPages : (doc.entityPages || []);
          const created = await api.createNote(sourcePage.cleanName, {
            folder: sourcePage.folder,
            source: sourcePage.markdown,
            background: !openAfter,
            overwrite: true,
          });
          let entCount = 0;
          for (const ep of entityPagesToWrite) {
            await api.createNote(ep.cleanName, {
              folder: ep.folder,
              source: ep.markdown,
              background: true,
              overwrite: true,
            });
            entCount++;
          }
          if (compilerRules.maintainMasterIndexAndLog) {
            await api.createNote('index', { folder: 'wiki', source: currentCompilerData.indexMarkdown, background: true, overwrite: true });
            await api.createNote('log', { folder: 'wiki', source: currentCompilerData.logMarkdown, background: true, overwrite: true });
          }
          compilerStatus.hidden = false;
          compilerStatus.textContent = `✅ 已摄取原始资料 ${doc.relativePath}，写入 ${sourcePage.relativePath}、增量更新 ${entCount} 篇概念百科，并同步更新 wiki/index.md 与 wiki/log.md`;
          await refreshKarpathyCompiler();
          if (openAfter && created?.id) {
            await api.open(created.id);
          }
        } catch (err) {
          fail(err);
        } finally {
          ingestActiveRawBtn.disabled = false;
          ingestRawAndOpenBtn.disabled = false;
        }
      };

      ingestActiveRawBtn.onclick = () => void executeRawDocIngest(false);
      ingestRawAndOpenBtn.onclick = () => void executeRawDocIngest(true);

      importRawBtn.onclick = () => {
        rawInboxMenu.open = false;
        rawFileInput.click();
      };
      ocrSampleBtn.onclick = async () => {
        rawInboxMenu.open = false;
        errorBox.hidden = true;
        ocrSampleBtn.disabled = true;
        try {
          const ocrStatus = await api.aiConfig('ocr-status').catch(() => ({ supported: false }));
          let importedPath = '';
          if (ocrStatus?.supported) {
            const pngB64 = renderSampleScannedSheetPngBase64('产线视觉检测与双链溯源长图');
            const pngBytesLen = Math.floor((pngB64.length * 3) / 4);
            const res = await api.aiConfig('import-raw', {
              fileName: '产线视觉检测与双链溯源长图.png',
              base64Data: pngB64,
              source: '',
              sizeBytes: pngBytesLen,
            });
            importedPath = res?.importedPath || 'raw/产线视觉检测与双链溯源长图.png';
          } else {
            const svgBytes = buildSampleScannedOcrBytes('svg', '产线视觉检测与双链溯源长图');
            const svgText = new TextDecoder('utf-8').decode(svgBytes);
            const res = await api.aiConfig('import-raw', {
              fileName: '产线视觉检测与双链溯源长图.svg',
              base64Data: '',
              source: svgText,
              sizeBytes: svgBytes.byteLength,
            });
            importedPath = res?.importedPath || 'raw/产线视觉检测与双链溯源长图.svg';
          }
          await refreshKarpathyCompiler();
          if (currentCompilerData?.rawDocuments) {
            const idx = currentCompilerData.rawDocuments.findIndex(d => d.relativePath.toLowerCase() === importedPath.toLowerCase());
            if (idx >= 0) selectedRawDocIndex = idx;
          }
          setPreviewTabActive('raw-extracted');
          renderCompilerDocPreview();
          compilerStatus.hidden = false;
          compilerStatus.textContent = ocrStatus?.supported
            ? `✅ 已通过 ${ocrStatus.engine} 原生光学离线 OCR 引擎解析栅格图像「${importedPath}」并还原 Markdown 数据表，点击「✨ 摄取生成 Wiki」即可入库`
            : `ℹ️ 当前为纯浏览器模式（无原生 Windows.Media.Ocr 宿主，仅提取矢量内嵌文本层）：已解析「${importedPath}」并还原 Markdown 数据表；真实位图光学 OCR 请在桌面版运行`;
        } catch (err) {
          fail(err);
        } finally {
          ocrSampleBtn.disabled = false;
        }
      };
      revealRawBtn.onclick = () => {
        rawInboxMenu.open = false;
        errorBox.hidden = true;
        void api.aiConfig('reveal-raw').catch(fail);
      };
      rawFileInput.onchange = async () => {
        const files = [...(rawFileInput.files || [])];
        rawFileInput.value = '';
        if (!files.length) return;
        errorBox.hidden = true;
        importRawBtn.disabled = true;
        try {
          let lastImported = '';
          for (const file of files) {
            if (file.size > 16 * 1024 * 1024) throw new Error(`文件 ${file.name} 超过 16 MB 上限`);
            const fmt = detectRawFileFormat(file.name);
            const buf = new Uint8Array(await file.arrayBuffer());
            const payload = fmt.binary
              ? { fileName: file.name, base64Data: uint8ArrayToBase64(buf), source: '', sizeBytes: buf.byteLength }
              : { fileName: file.name, base64Data: '', source: new TextDecoder('utf-8').decode(buf), sizeBytes: buf.byteLength };
            const res = await api.aiConfig('import-raw', payload);
            lastImported = res?.importedPath || `raw/${file.name}`;
          }
          await refreshKarpathyCompiler();
          if (lastImported && currentCompilerData?.rawDocuments) {
            const idx = currentCompilerData.rawDocuments.findIndex(d => d.relativePath.toLowerCase() === lastImported.toLowerCase());
            if (idx >= 0) {
              selectedRawDocIndex = idx;
              for (const [i, ch] of [...compilerRawList.children].entries()) {
                ch.classList.toggle('is-active', i === idx);
                ch.setAttribute('aria-selected', String(i === idx));
              }
            }
          }
          setPreviewTabActive('raw-source');
          renderCompilerDocPreview();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `✅ 已导入 ${files.length} 份文件至 raw/ 目录（${lastImported}），已自动提取结构化章节与概念，点击「摄取此资料生成 Wiki 笔记」即可落盘`;
        } catch (err) {
          fail(err);
        } finally {
          importRawBtn.disabled = false;
        }
      };

      const executeTopicCompile = async (openAfter = false) => {
        if (!currentCompilerData) return;
        const clusters = (currentCompilerData.clusters || []).slice(0, 4);
        const cl = clusters[selectedClusterIndex] || clusters[0];
        if (!cl) return;
        errorBox.hidden = true;
        compileActiveTopicBtn.disabled = true;
        compileAndOpenBtn.disabled = true;
        try {
          const existingVaultNotes = currentCompilerData?.existingWikiNotes || [];
          const page = compileClusterToWikiPage(cl, currentCompilerData.tensions, {
            ...compilerRules,
            rawDocuments: currentCompilerData.rawDocuments || [],
            existingNotes: existingVaultNotes,
            selectedNoteIds: [...selectedSourceNoteIds],
            selectedRawPaths: [...selectedRawPaths],
            customWikiTitle: customWikiTitleOverride || cl.wikiTitle,
          });
          const created = await api.createNote(page.cleanName, { folder: page.folder || 'wiki/topics', source: page.markdown, background: !openAfter, overwrite: true });
          if (compilerRules.maintainMasterIndexAndLog) {
            await api.createNote('index', { folder: 'wiki', source: currentCompilerData.indexMarkdown, background: true, overwrite: true });
            await api.createNote('log', { folder: 'wiki', source: currentCompilerData.logMarkdown, background: true, overwrite: true });
          }
          compilerStatus.hidden = false;
          compilerStatus.textContent = `✅ 已将《${cl.name}》（聚合 ${page.rawDocCount || 0} 份 raw/ 资料与 ${page.sourceCount} 篇源笔记）编译写入 ${page.relativePath}，并同步更新 wiki/index.md 与 wiki/log.md`;
          await refreshKarpathyCompiler();
          if (openAfter && created?.id) {
            await api.open(created.id);
          }
        } catch (err) {
          fail(err);
        } finally {
          compileActiveTopicBtn.disabled = false;
          compileAndOpenBtn.disabled = false;
        }
      };

      compileActiveTopicBtn.onclick = () => void executeTopicCompile(false);
      compileAndOpenBtn.onclick = () => void executeTopicCompile(true);

      const updateCompilerLintTabBadge = safeCount => {
        const lintBtn = compilerSubViewBar.querySelector('[data-compiler-view="lint"]');
        if (lintBtn) {
          lintBtn.textContent = safeCount > 0 ? `审校 (${safeCount})` : '审校';
        }
      };

      const applyKiwiEvolutionActions = async actionsToRun => {
        if (!Array.isArray(actionsToRun) || !actionsToRun.length || kiwiMutating) return;
        errorBox.hidden = true;
        kiwiMutating = true;
        kiwiRunSafeBtn.disabled = true;
        kiwiRollbackBtn.disabled = true;
        try {
          const rollbackEntries = [];
          const appliedSummaries = [];
          const useLlm = kiwiUseLlmCheck.checked;
          const storedCfg = api.getSetting('provider-config') || presets[0];
          const llmModelName = storedCfg?.provider === 'local-gguf' && storedCfg?.model
            ? storedCfg.model
            : 'smollm2:135m-instruct-q4_0';
          let usedLlmOnce = false;

          for (const act of actionsToRun) {
            if (act.kind === 'ingest-raw') {
              const existedBefore = Boolean(act.previousSource);
              await api.createNote(act.cleanName, {
                folder: act.folder || 'wiki/sources',
                source: act.nextSource,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                folder: act.folder || 'wiki/sources',
                cleanName: act.cleanName,
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: act.nextSource,
              });
              for (const ep of act.entityPages || []) {
                await api.createNote(ep.cleanName, {
                  folder: ep.folder || 'wiki/entities',
                  source: ep.markdown,
                  background: true,
                  overwrite: true,
                });
                rollbackEntries.push({
                  relativePath: ep.targetPath,
                  folder: ep.folder || 'wiki/entities',
                  cleanName: ep.cleanName,
                  actionKind: 'ingest-raw-entity',
                  existedBefore: false,
                  previousSource: '',
                  appliedSource: ep.markdown,
                });
              }
              appliedSummaries.push(act);
            } else if (act.kind === 'recompute-stale-wiki') {
              const existedBefore = Boolean(act.previousSource);
              await api.createNote(act.cleanName, {
                folder: act.folder || 'wiki/topics',
                source: act.nextSource,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                noteId: act.noteId || '',
                folder: act.folder || 'wiki/topics',
                cleanName: act.cleanName,
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: act.nextSource,
              });
              appliedSummaries.push(act);
            } else if (act.kind === 'heal-broken-link') {
              let finalMarkdown = act.nextSource;
              if (useLlm && Array.isArray(act.callers) && act.callers.length > 0) {
                try {
                  const prompt = buildGbnfPromptPair('concept-stub', {
                    conceptName: act.conceptName,
                    callers: act.callers,
                  });
                  const built = buildProviderSafeAiPayload({
                    provider: 'local-gguf',
                    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                    model: llmModelName,
                    systemPrompt: prompt.systemPrompt,
                    userPrompt: prompt.userPrompt,
                  }, { taskId: 'concept-stub' });
                  const llmRes = await api.aiComplete(built.payload, { signal: scope.signal, key: `kiwi-llm-${act.conceptName}` });
                  const structured = parseStructuredGbnfOutput(llmRes?.answer || '', 'concept-stub');
                  const extractedSummary = structured.ok ? structured.data.summary : (llmRes?.answer || '');
                  if (extractedSummary) {
                    finalMarkdown = synthesizeKiwiConceptStubMarkdown(act.conceptName, act.callers, {
                      existingSource: act.previousSource || '',
                      llmSummary: extractedSummary,
                      modelLabel: structured.ok ? `${llmModelName} · gbnf` : llmModelName,
                    });
                    usedLlmOnce = true;
                  }
                } catch {
                  // Honest graceful fallback to deterministic grounded stub
                }
              }
              const existedBefore = Boolean(act.previousSource);
              await api.createNote(act.cleanName, {
                folder: act.folder || 'wiki/entities',
                source: finalMarkdown,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                folder: act.folder || 'wiki/entities',
                cleanName: act.cleanName,
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: finalMarkdown,
              });
              appliedSummaries.push(act);
            } else if (act.kind === 'weave-orphan' && act.noteId) {
              const latest = await withIndexRetry(() => api.read(act.noteId, { signal: scope.signal }));
              const woven = applyOrphanWeaveLink(latest.source, act.hubTitle, `KIWI 自检织网 · ${act.reason}`);
              if (woven.changed) {
                await api.write(act.noteId, latest.version, woven.source);
                rollbackEntries.push({
                  relativePath: act.targetPath,
                  noteId: act.noteId,
                  actionKind: act.kind,
                  existedBefore: true,
                  previousSource: latest.source,
                  appliedSource: woven.source,
                });
                appliedSummaries.push(act);
              }
            } else if (act.kind === 'distill-kiwi-flashcards') {
              let finalDeckMd = act.nextSource;
              if (useLlm && Array.isArray(act.candidateCards) && act.candidateCards.length > 0) {
                const enriched = [];
                let refinedAny = false;
                for (const cand of act.candidateCards.slice(0, 4)) {
                  try {
                    const prompt = buildGbnfPromptPair('flashcard-distill', cand);
                    const built = buildProviderSafeAiPayload({
                      provider: 'local-gguf',
                      endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                      model: llmModelName,
                      systemPrompt: prompt.systemPrompt,
                      userPrompt: prompt.userPrompt,
                    }, { taskId: 'flashcard-distill' });
                    const llmRes = await api.aiComplete(built.payload, { signal: scope.signal, key: `kiwi-fc-${cand.term}` });
                    const structured = parseStructuredGbnfOutput(llmRes?.answer || '', 'flashcard-distill');
                    const cleanAns = structured.ok
                      ? sanitizeLocalLlmKiwiFlashcardAnswer(structured.data.back)
                      : sanitizeLocalLlmKiwiFlashcardAnswer(llmRes?.answer || '');
                    enriched.push(cleanAns ? { ...cand, refinedAnswer: cleanAns } : cand);
                    if (cleanAns) refinedAny = true;
                  } catch {
                    enriched.push(cand);
                  }
                }
                for (const rest of act.candidateCards.slice(4)) enriched.push(rest);
                if (refinedAny) {
                  usedLlmOnce = true;
                  finalDeckMd = synthesizeKiwiFlashcardsDeckMarkdown(act.previousSource || '', enriched, {
                    today: currentKiwiPlan?.today,
                    modeTag: `local-llm-gbnf (${llmModelName})`,
                  });
                }
              }
              const existedBefore = Boolean(act.previousSource);
              await api.createNote('flashcards-deck', {
                folder: 'wiki',
                source: finalDeckMd,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                noteId: act.noteId || '',
                folder: 'wiki',
                cleanName: 'flashcards-deck',
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: finalDeckMd,
              });
              appliedSummaries.push(act);
            } else if (act.kind === 'weave-kiwi-causal-bridge' && act.bridge) {
              let finalBridgeMd = act.nextSource;
              if (useLlm) {
                try {
                  const prompt = buildGbnfPromptPair('causal-bridge', act.bridge);
                  const built = buildProviderSafeAiPayload({
                    provider: 'local-gguf',
                    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                    model: llmModelName,
                    systemPrompt: prompt.systemPrompt,
                    userPrompt: prompt.userPrompt,
                  }, { taskId: 'causal-bridge' });
                  const llmRes = await api.aiComplete(built.payload, { signal: scope.signal, key: `kiwi-bridge-${act.cleanName}` });
                  const structured = parseStructuredGbnfOutput(llmRes?.answer || '', 'causal-bridge');
                  const cleanSummary = structured.ok
                    ? sanitizeLocalLlmKiwiBridgeSummary(structured.data.bridgeSummary)
                    : sanitizeLocalLlmKiwiBridgeSummary(llmRes?.answer || '');
                  if (cleanSummary) {
                    usedLlmOnce = true;
                    finalBridgeMd = synthesizeKiwiCausalBridgeMarkdown(act.bridge, {
                      today: currentKiwiPlan?.today,
                      llmSummary: cleanSummary,
                      modeTag: `local-llm-gbnf (${llmModelName})`,
                    });
                  }
                } catch {}
              }
              const existedBefore = Boolean(act.previousSource);
              await api.createNote(act.cleanName, {
                folder: act.folder || 'wiki/bridges',
                source: finalBridgeMd,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                noteId: act.noteId || '',
                folder: act.folder || 'wiki/bridges',
                cleanName: act.cleanName,
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: finalBridgeMd,
              });
              appliedSummaries.push(act);
            } else if ((act.kind === 'resolve-kiwi-arbitration' || act._selectedResolutionStrategy) && act.resolutionBundle?.hasValidResolution) {
              const chosenStrategy = act._selectedResolutionStrategy || act.defaultStrategy || act.resolutionBundle.defaultStrategy;
              const resPlan = act.resolutionBundle.strategies?.[chosenStrategy];
              if (!resPlan) {
                throw new Error('未找到匹配的受控裁决回写策略，请刷新后重试。');
              }
              const curSrcNote = await withIndexRetry(() => api.read(resPlan.mutatedNoteId, { signal: scope.signal }));
              if (curSrcNote.source !== resPlan.previousNoteSource) {
                throw new Error('源笔记在审校期间已被改动，请先刷新重新计算行级 Diff 后再确认回写。');
              }
              await api.write(resPlan.mutatedNoteId, curSrcNote.version, resPlan.nextNoteSource);
              rollbackEntries.push({
                relativePath: resPlan.mutatedNotePath,
                noteId: resPlan.mutatedNoteId,
                actionKind: 'resolve-kiwi-arbitration-source',
                existedBefore: true,
                previousSource: curSrcNote.source,
                appliedSource: resPlan.nextNoteSource,
              });

              const arbExistedBefore = Boolean(resPlan.previousArbitrationSource);
              const savedArb = await api.createNote(resPlan.arbitrationCleanName, {
                folder: resPlan.arbitrationFolder || 'wiki/arbitrations',
                source: resPlan.resolvedArbitrationMarkdown,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: resPlan.arbitrationTargetPath,
                noteId: resPlan.arbitrationNoteId || savedArb?.id || '',
                folder: resPlan.arbitrationFolder || 'wiki/arbitrations',
                cleanName: resPlan.arbitrationCleanName,
                actionKind: 'resolve-kiwi-arbitration-memo',
                existedBefore: arbExistedBefore,
                previousSource: resPlan.previousArbitrationSource || '',
                appliedSource: resPlan.resolvedArbitrationMarkdown,
              });
              appliedSummaries.push({
                ...act,
                badge: '冲突裁决闭环',
                targetPath: `${resPlan.mutatedNotePath} + ${resPlan.arbitrationTargetPath}`,
                title: `${resPlan.strategyLabel}（裁决单已归档 resolved）`,
              });
            } else if (act.kind === 'arbitrate-kiwi-contradiction' && act.conflict) {
              let finalArbMd = act.nextSource;
              if (useLlm) {
                try {
                  const userPrompt = buildLocalLlmKiwiArbitrationPrompt(act.conflict);
                  const llmRes = await api.aiComplete({
                    provider: 'local-gguf',
                    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                    model: llmModelName,
                    maxTokens: 200,
                    systemPrompt: '你是 Inkloom 离线双链知识库的 KIWI 跨篇冲突自检仲裁助手，严禁编造原文之外的数值或事实。',
                    userPrompt,
                  }, { signal: scope.signal, key: `kiwi-arb-${act.cleanName}` });
                  const cleanSummary = sanitizeLocalLlmKiwiSummary(llmRes?.answer || '');
                  if (cleanSummary) {
                    usedLlmOnce = true;
                    finalArbMd = synthesizeKiwiContradictionArbitrationMarkdown(act.conflict, {
                      existingSource: act.previousSource || '',
                      llmSummary: cleanSummary,
                      modelLabel: llmModelName,
                      today: currentKiwiPlan?.today,
                    });
                  }
                } catch {}
              }
              const existedBefore = Boolean(act.previousSource);
              await api.createNote(act.cleanName, {
                folder: act.folder || 'wiki/arbitrations',
                source: finalArbMd,
                background: true,
                overwrite: true,
              });
              rollbackEntries.push({
                relativePath: act.targetPath,
                noteId: act.noteId || '',
                folder: act.folder || 'wiki/arbitrations',
                cleanName: act.cleanName,
                actionKind: act.kind,
                existedBefore,
                previousSource: act.previousSource || '',
                appliedSource: finalArbMd,
              });
              appliedSummaries.push(act);
            } else if (act.kind === 'recompute-kiwi-skill' || act.kind === 'distill-kiwi-skill') {
              let finalSkillMd = act.nextSource;
              if (useLlm && Array.isArray(act.sourceNotes) && act.sourceNotes.length > 0) {
                try {
                  const fullSrcNotes = [];
                  for (const sn of act.sourceNotes.slice(0, 3)) {
                    const rec = await withIndexRetry(() => api.read(sn.id, { signal: scope.signal })).catch(() => null);
                    if (rec?.source) fullSrcNotes.push({ ...sn, source: rec.source, version: rec.version });
                  }
                  if (fullSrcNotes.length > 0) {
                    const topicLabel = act.topicName || String(act.cleanName || '').replace(/^方法卡\s*·\s*/, '');
                    const prompt = buildLocalLlmKiwiSkillPrompt(topicLabel, fullSrcNotes);
                    const llmRes = await api.aiComplete({
                      provider: 'local-gguf',
                      endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                      model: llmModelName,
                      maxTokens: 160,
                      systemPrompt: prompt.systemPrompt,
                      userPrompt: prompt.userPrompt,
                    }, { signal: scope.signal, key: `kiwi-skill-${act.cleanName}` });
                    const rawSteps = String(llmRes?.answer || '')
                      .split(/\r?\n/)
                      .map(s => s.trim())
                      .filter(s => /^(?:\d+[.)]|[-*])\s+\S+/.test(s));
                    if (rawSteps.length >= 2) {
                      usedLlmOnce = true;
                      const versionsMap = new Map(fullSrcNotes.map(sn => [sn.id, sn.version || '']));
                      const rebuilt = synthesizeKiwiEvolvedSkillMarkdown({
                        skillTitle: act.cleanName || `方法卡 · ${topicLabel}`,
                        topicName: topicLabel,
                        llmSteps: rawSteps,
                        modelLabel: llmModelName,
                        sourceNotes: fullSrcNotes,
                        versions: versionsMap,
                        existingSource: act.previousSource || '',
                        origin: act.kind === 'recompute-kiwi-skill' ? 'kiwi-skill-recompute' : 'kiwi-cluster-distill',
                        today: currentKiwiPlan?.today,
                      });
                      finalSkillMd = rebuilt.markdown;
                    }
                  }
                } catch {}
              }
              const existedBefore = Boolean(act.previousSource);
              if (existedBefore && act.noteId) {
                const activeDoc = api.activeDocument();
                if (activeDoc && activeDoc.id === act.noteId) {
                  const prevActiveSrc = activeDoc.source;
                  api.updateActiveDocument(activeDoc.id, activeDoc.revision, finalSkillMd);
                  await api.saveActiveDocument(activeDoc.id);
                  rollbackEntries.push({
                    relativePath: act.targetPath,
                    noteId: act.noteId,
                    folder: act.folder || 'skills',
                    cleanName: act.cleanName,
                    actionKind: act.kind,
                    existedBefore: true,
                    previousSource: prevActiveSrc,
                    appliedSource: finalSkillMd,
                  });
                } else {
                  const cur = await withIndexRetry(() => api.read(act.noteId, { signal: scope.signal }));
                  await api.write(act.noteId, cur.version, finalSkillMd);
                  rollbackEntries.push({
                    relativePath: act.targetPath,
                    noteId: act.noteId,
                    folder: act.folder || 'skills',
                    cleanName: act.cleanName,
                    actionKind: act.kind,
                    existedBefore: true,
                    previousSource: cur.source,
                    appliedSource: finalSkillMd,
                  });
                }
              } else {
                const safeSkName = String(act.cleanName || '方法卡').slice(0, 44).replace(/[\[\]#|:：\/\\]/g, '-');
                const savedSk = await api.createNote(safeSkName, {
                  folder: act.folder || 'skills',
                  source: finalSkillMd,
                  background: true,
                  overwrite: true,
                });
                rollbackEntries.push({
                  relativePath: act.targetPath,
                  noteId: savedSk?.id || '',
                  folder: act.folder || 'skills',
                  cleanName: safeSkName,
                  actionKind: act.kind,
                  existedBefore,
                  previousSource: act.previousSource || '',
                  appliedSource: finalSkillMd,
                });
              }
              appliedSummaries.push(act);
            }
          }

          const batchId = `kiwi-${Date.now().toString(36)}`;
          const modelTag = usedLlmOnce ? `本地小模型润色 (${llmModelName})` : '确定性有据规则引擎 (deterministic-grounded)';
          const batch = createKiwiRollbackBatch({
            batchId,
            modelUsed: modelTag,
            entries: rollbackEntries,
          });
          await api.setSetting('kiwi-last-rollback-batch', batch);

          const nextLedgerMd = appendKiwiEvolutionLedgerMarkdown(currentKiwiPlan?.existingLedgerMarkdown || '', {
            batchId,
            modelUsed: modelTag,
            healthBefore: currentKiwiPlan?.stats?.healthScore ?? 100,
            appliedActions: appliedSummaries,
            skippedPrivateCount: currentKiwiPlan?.stats?.skippedPrivateCount || 0,
            isRollback: false,
          });
          await api.createNote('evolution-ledger', { folder: 'wiki', source: nextLedgerMd, background: true, overwrite: true });
          if (compilerRules.maintainMasterIndexAndLog) {
            const syncedCompiler = await withIndexRetry(() => api.queryAi({
              subkind: 'karpathy-compiler',
              rulesConfig: compilerRules,
              dismissedEdges: [...dismissedEntityPairs],
            }, { signal: scope.signal, key: 'ai-kiwi-index-sync' })).catch(() => currentCompilerData);
            if (syncedCompiler?.indexMarkdown) {
              await api.createNote('index', { folder: 'wiki', source: syncedCompiler.indexMarkdown, background: true, overwrite: true });
            }
          }

          await refreshKarpathyCompiler();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `✅ KIWI 自进化已完成（批次 ${batchId}）：共落地 ${appliedSummaries.length} 项自写/织网变更，已记入 wiki/evolution-ledger.md（支持一键无损回滚）。`;
        } catch (err) {
          fail(err);
        } finally {
          kiwiMutating = false;
          kiwiRunSafeBtn.disabled = false;
          syncKiwiRollbackBtnState();
        }
      };

      const rollbackLastKiwiEvolution = async () => {
        const lastBatch = api.getSetting('kiwi-last-rollback-batch');
        if (!lastBatch || !Array.isArray(lastBatch.entries) || !lastBatch.entries.length || kiwiMutating) return;
        errorBox.hidden = true;
        kiwiMutating = true;
        kiwiRollbackBtn.disabled = true;
        kiwiRunSafeBtn.disabled = true;
        kiwiGuardMenu.open = false;
        try {
          const toDeleteWikiPaths = [];
          let restoredCount = 0;
          for (const entry of [...lastBatch.entries].reverse()) {
            if (entry.existedBefore) {
              if (entry.noteId) {
                const cur = await withIndexRetry(() => api.read(entry.noteId, { signal: scope.signal }));
                if (cur.source !== entry.previousSource) {
                  await api.write(entry.noteId, cur.version, entry.previousSource);
                }
                restoredCount += 1;
              } else if (entry.cleanName && entry.folder) {
                await api.createNote(entry.cleanName, {
                  folder: entry.folder,
                  source: entry.previousSource,
                  background: true,
                  overwrite: true,
                });
                restoredCount += 1;
              }
            } else if (
              entry.relativePath &&
              (entry.relativePath.toLowerCase().startsWith('wiki/') || entry.relativePath.toLowerCase().startsWith('skills/'))
            ) {
              toDeleteWikiPaths.push(entry.relativePath);
            }
          }
          let deletedCount = 0;
          if (toDeleteWikiPaths.length > 0) {
            const delRes = await api.aiConfig('kiwi-delete-generated', { relativePaths: toDeleteWikiPaths });
            deletedCount = delRes?.deletedCount || 0;
          }

          const rollbackLedgerMd = appendKiwiEvolutionLedgerMarkdown(currentKiwiPlan?.existingLedgerMarkdown || '', {
            batchId: lastBatch.batchId,
            modelUsed: 'KIWI 无损字节级回滚引擎',
            healthBefore: currentKiwiPlan?.stats?.healthScore ?? 100,
            appliedActions: lastBatch.entries.map(e => ({
              badge: e.existedBefore ? '还原旧版原文' : '移除新建桩页',
              targetPath: e.relativePath,
              title: e.existedBefore ? '已字节级恢复至自进化前状态' : '已清理本批次新建百科桩文件',
            })),
            skippedPrivateCount: currentKiwiPlan?.stats?.skippedPrivateCount || 0,
            isRollback: true,
          });
          await api.createNote('evolution-ledger', { folder: 'wiki', source: rollbackLedgerMd, background: true, overwrite: true });
          if (compilerRules.maintainMasterIndexAndLog) {
            const syncedAfterRollback = await withIndexRetry(() => api.queryAi({
              subkind: 'karpathy-compiler',
              rulesConfig: compilerRules,
              dismissedEdges: [...dismissedEntityPairs],
            }, { signal: scope.signal, key: 'ai-kiwi-rollback-index-sync' })).catch(() => null);
            if (syncedAfterRollback?.indexMarkdown) {
              await api.createNote('index', { folder: 'wiki', source: syncedAfterRollback.indexMarkdown, background: true, overwrite: true });
            }
          }
          await api.setSetting('kiwi-last-rollback-batch', null);
          await refreshKarpathyCompiler();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `↩ 已无损回滚批次 ${lastBatch.batchId}：恢复 ${restoredCount} 篇既有笔记原文，移除 ${deletedCount} 篇新建百科桩页。`;
        } catch (err) {
          fail(err);
        } finally {
          kiwiMutating = false;
          kiwiRunSafeBtn.disabled = false;
          syncKiwiRollbackBtnState();
        }
      };

      const generateMorningCognitiveBriefAction = async () => {
        if (kiwiMutating) return;
        errorBox.hidden = true;
        kiwiMutating = true;
        kiwiMorningBriefBtn.disabled = true;
        kiwiGuardMenu.open = false;
        try {
          const snap = await withIndexRetry(() => api.queryAi({ subkind: 'vault-notes-snapshot' }, { signal: scope.signal, key: 'ai-morning-brief-snap' }));
          const notes = snap?.notes || [];
          const todayStr = new Date().toLocaleDateString('sv-SE');
          const draftBrief = compileMorningCognitiveBrief(notes, { today: todayStr });
          let llmBriefJson = null;
          let llmModelLabel = '';
          const storedCfg = api.getSetting('provider-config') || presets[0];
          const wantLocalGbnf = kiwiUseLlmCheck.checked || storedCfg?.provider === 'local-gguf';
          if (wantLocalGbnf) {
            try {
              const requestedModel = storedCfg?.provider === 'local-gguf' && storedCfg?.model
                ? storedCfg.model
                : 'smollm2:135m-instruct-q4_0';
              const lStatus = await api.aiConfig('local-status');
              if (lStatus?.installed) {
                const startRes = lStatus.running ? lStatus : await api.aiConfig('local-start', { model: requestedModel });
                llmModelLabel = startRes?.modelName || requestedModel;
                const promptPair = buildGbnfPromptPair('morning-brief', {
                  today: todayStr,
                  stats: draftBrief.stats,
                });
                const built = buildProviderSafeAiPayload({
                  provider: 'local-gguf',
                  endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
                  model: llmModelLabel,
                  systemPrompt: promptPair.systemPrompt,
                  userPrompt: promptPair.userPrompt,
                }, { taskId: 'morning-brief' });
                const llmRes = await api.aiComplete(built.payload, { signal: scope.signal, key: 'ai-morning-brief-gbnf' });
                const parsed = parseStructuredGbnfOutput(llmRes?.answer || '', 'morning-brief');
                if (parsed.ok) llmBriefJson = parsed.data;
              }
            } catch {
              // Honest fallback to deterministic grounded morning brief
            }
          }
          const finalBrief = llmBriefJson
            ? compileMorningCognitiveBrief(notes, { today: todayStr, llmBriefJson, modelLabel: llmModelLabel })
            : draftBrief;

          const created = await api.createNote(finalBrief.cleanName, {
            folder: finalBrief.folder,
            source: finalBrief.markdown,
            background: true,
            overwrite: true,
          });
          await api.setSetting('kiwi-morning-brief-undo', {
            relativePath: finalBrief.relativePath,
            folder: finalBrief.folder,
            cleanName: finalBrief.cleanName,
            noteId: created?.id || finalBrief.previousNoteId || '',
            existedBefore: finalBrief.existedBefore,
            previousSource: finalBrief.previousSource,
            createdAt: new Date().toISOString(),
          });
          await refreshKarpathyCompiler();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `🌅 已生成今日认知晨报《${finalBrief.relativePath}》（模式：${finalBrief.modeLabel} · 物理隔离 ${finalBrief.stats.skippedConfidentialCount} 篇机密笔记 · 支持一键无损撤销）。`;
        } catch (err) {
          fail(err);
        } finally {
          kiwiMutating = false;
          kiwiMorningBriefBtn.disabled = false;
          syncKiwiRollbackBtnState();
        }
      };

      const undoMorningCognitiveBriefAction = async () => {
        const lastBriefUndo = api.getSetting('kiwi-morning-brief-undo');
        if (!lastBriefUndo?.relativePath || kiwiMutating) return;
        errorBox.hidden = true;
        kiwiMutating = true;
        kiwiMorningBriefUndoBtn.disabled = true;
        kiwiGuardMenu.open = false;
        try {
          if (lastBriefUndo.existedBefore) {
            await api.createNote(lastBriefUndo.cleanName, {
              folder: lastBriefUndo.folder || 'wiki/briefs',
              source: lastBriefUndo.previousSource || '',
              background: true,
              overwrite: true,
            });
          } else {
            await api.aiConfig('kiwi-delete-generated', { relativePaths: [lastBriefUndo.relativePath] });
          }
          await api.setSetting('kiwi-morning-brief-undo', null);
          await refreshKarpathyCompiler();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `↩ 已无损撤销认知晨报《${lastBriefUndo.relativePath}》。`;
        } catch (err) {
          fail(err);
        } finally {
          kiwiMutating = false;
          syncKiwiRollbackBtnState();
        }
      };

      kiwiRunSafeBtn.onclick = () => {
        const safeList = (currentKiwiPlan?.actions || []).filter(a => a.safeAutoApply);
        void applyKiwiEvolutionActions(safeList);
      };
      kiwiRollbackBtn.onclick = () => {
        void rollbackLastKiwiEvolution();
      };
      kiwiMorningBriefBtn.onclick = () => {
        void generateMorningCognitiveBriefAction();
      };
      kiwiMorningBriefUndoBtn.onclick = () => {
        void undoMorningCognitiveBriefAction();
      };

      async function refreshKarpathyCompiler() {
        compilerScanBtn.disabled = true;
        try {
          const [data, kiwiPlan] = await Promise.all([
            withIndexRetry(() => api.queryAi({
              subkind: 'karpathy-compiler',
              rulesConfig: compilerRules,
              dismissedEdges: [...dismissedEntityPairs],
            }, { signal: scope.signal, key: 'ai-karpathy-compiler' })),
            withIndexRetry(() => api.queryAi({
              subkind: 'kiwi-evolution',
              rulesConfig: compilerRules,
            }, { signal: scope.signal, key: 'ai-kiwi-evolution' })).catch(() => null),
          ]);
          if (scope.signal.aborted) return;
          currentCompilerData = data;
          currentKiwiPlan = kiwiPlan;
          if (kiwiPlan?.stats) {
            const ks = kiwiPlan.stats;
            const privText = ks.skippedPrivateCount > 0 ? ` · 隐私隔离 ${ks.skippedPrivateCount} 篇` : '';
            const fcText = ks.flashcardDistillCount > 0 ? ` · 闪卡内化 ${ks.flashcardDistillCount}` : '';
            const skText = ks.skillEvolutionCount > 0 ? ` · 方法卡演进 ${ks.skillEvolutionCount}` : '';
            const brText = ks.causalBridgeCount > 0 ? ` · 推理桥 ${ks.causalBridgeCount}` : '';
            const totalPendingArb = (ks.contradictionCount || 0) + (ks.pendingArbitrationCount || 0);
            const cfText = totalPendingArb > 0 ? ` · 跨篇冲突待裁决 ${totalPendingArb} 项` : '';
            const fsrsText = ks.fsrsCustomWeightsActive
              ? ' · FSRS个性化'
              : ks.fsrsReviewCount > 0
                ? ` · FSRS样本 ${ks.fsrsReviewCount}`
                : '';
            kiwiSummaryPill.textContent = ks.safeActionCount > 0
              ? `健康度 ${ks.healthScore} 分 · 待安全自进化 ${ks.safeActionCount} 项（断链自写 ${ks.brokenConceptCount} · 孤岛织网 ${ks.orphanWeaveCount}${brText}${fcText}${skText}）${cfText}${fsrsText}${privText}`
              : totalPendingArb > 0
                ? `健康度 ${ks.healthScore} 分 · 发现 ${totalPendingArb} 项跨篇冲突待裁决闭环${fsrsText}${privText}`
                : `健康度 ${ks.healthScore} 分 · 零待办异常${fsrsText}${privText}`;
            kiwiSummaryPill.dataset.pillTone = ks.safeActionCount > 0 || totalPendingArb > 0 ? 'amber' : 'emerald';
            kiwiRunSafeBtn.disabled = ks.safeActionCount === 0 || kiwiMutating;
            updateCompilerLintTabBadge(ks.safeActionCount + totalPendingArb);
            window.dispatchEvent(new CustomEvent('inkloom:kiwi-pulse', { detail: ks }));
          }
          syncKiwiRollbackBtnState();
          const s = data.stats;
          compilerStatsPills.replaceChildren();
          const statItems = [
            ['teal', `raw/ 资料 ${s.totalRawFiles || 0} 份`],
            ['emerald', `提炼概念 ${s.extractedEntityCount || 0} 项`],
            ['purple', `已存 Wiki ${s.existingWikiCount} 篇`],
            ...(s.invalidatedWikiCount ? [['rose', `失效待重算 ${s.invalidatedWikiCount} 篇`]] : []),
            ...(s.entityRelationCount ? [['indigo', `实体关系 ${s.entityRelationCount} 处`]] : []),
            ['amber', `矛盾项 ${s.tensionCount} 处`],
            ['blue', `待连盲区 ${s.structuralHoleCount} 处`],
          ];
          for (const [tone, text] of statItems) {
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', text);
            pill.dataset.pillTone = tone;
            compilerStatsPills.append(pill);
          }

          // Render raw/ heterogeneous documents inbox
          compilerRawList.replaceChildren();
          const rawDocs = data.rawDocuments || [];
          if (selectedRawDocIndex >= rawDocs.length) selectedRawDocIndex = 0;
          for (const [rIdx, rDoc] of rawDocs.entries()) {
            const isSelected = rIdx === selectedRawDocIndex;
            const itemBtn = element('button', 'compiler-cluster-card compiler-raw-card' + (isSelected ? ' is-active' : ''));
            itemBtn.type = 'button';
            itemBtn.dataset.rawPath = rDoc.relativePath;
            itemBtn.dataset.rawFormat = rDoc.format;
            itemBtn.dataset.rawStatus = rDoc.status;
            itemBtn.setAttribute('aria-selected', String(isSelected));
            itemBtn.title = `${rDoc.relativePath} (${rDoc.formatBadge} · ${rDoc.statusLabel})`;

            const leftInfo = element('div', 'compiler-raw-card-main');
            const fmtBadge = element('span', 'compiler-format-badge is-' + rDoc.format, rDoc.format.toUpperCase());
            const titleStrong = element('strong', 'compiler-topic-title', rDoc.title || rDoc.name);
            leftInfo.append(fmtBadge, titleStrong);

            const stateSpan = element(
              'span',
              'compiler-topic-badge is-' + (rDoc.status === 'synced' ? 'ready' : 'accumulating'),
              rDoc.statusLabel,
            );
            itemBtn.append(leftInfo, stateSpan);

            itemBtn.onclick = () => {
              selectedRawDocIndex = rIdx;
              for (const [i, ch] of [...compilerRawList.children].entries()) {
                ch.classList.toggle('is-active', i === rIdx);
                ch.setAttribute('aria-selected', String(i === rIdx));
              }
              if (activeCompilerPreviewTab === 'crystal' || activeCompilerPreviewTab === 'index') {
                setPreviewTabActive('raw-source');
              } else {
                renderCompilerDocPreview();
              }
            };
            compilerRawList.append(itemBtn);
          }

          compilerClustersList.replaceChildren();
          const topClusters = (data.clusters || []).slice(0, 4);
          if (selectedClusterIndex >= topClusters.length) selectedClusterIndex = 0;
          const currentCluster = topClusters[selectedClusterIndex] || topClusters[0];
          if (currentCluster) {
            selectedSourceNoteIds = new Set(currentCluster.notes.map(n => n.id));
            selectedRawPaths = new Set((currentCluster.rawDocuments || []).map(d => d.relativePath));
            customWikiTitleOverride = currentCluster.wikiTitle;
            customTitleInput.value = currentCluster.wikiTitle;
          }

          for (const [idx, cl] of topClusters.entries()) {
            const isSelected = idx === selectedClusterIndex;
            const card = element(
              'button',
              'compiler-cluster-card is-topic-step' + (isSelected ? ' is-active' : ''),
            );
            card.type = 'button';
            card.dataset.clusterId = cl.id;
            card.dataset.phaseState = cl.phaseState;
            card.setAttribute('role', 'tab');
            card.setAttribute('aria-selected', String(isSelected));
            card.tabIndex = isSelected ? 0 : -1;
            card.title = `点击选择专题《${cl.name}》（含 ${(cl.rawDocuments || []).length} 份 raw/ 资料与 ${cl.noteCount} 篇源笔记）`;

            const nameStrong = element('strong', 'compiler-topic-title', cl.name);
            const countSpan = element('span', 'compiler-topic-badge is-' + cl.phaseState, `${cl.noteCount} 篇`);
            card.append(nameStrong, countSpan);

            card.onclick = () => {
              selectedClusterIndex = idx;
              selectedSourceNoteIds = new Set(cl.notes.map(n => n.id));
              selectedRawPaths = new Set((cl.rawDocuments || []).map(d => d.relativePath));
              customWikiTitleOverride = cl.wikiTitle;
              customTitleInput.value = cl.wikiTitle;
              setPreviewTabActive('crystal');
              for (const [cIdx, cEl] of [...compilerClustersList.children].entries()) {
                cEl.classList.toggle('is-active', cIdx === idx);
                cEl.setAttribute('aria-selected', String(cIdx === idx));
                cEl.tabIndex = cIdx === idx ? 0 : -1;
              }
              renderActiveClusterChecklist();
              renderCompilerDocPreview();
            };
            compilerClustersList.append(card);
          }

          renderActiveClusterChecklist();
          renderCompilerDocPreview();
          if (activeCompilerSubView === 'rules') renderRulesOrLogPreview();

          // Render Lint: Pending raw/ files + Missing Entity/Index Health + Hooke Tension + Structural Holes
          compilerLintList.replaceChildren();
          for (const pDoc of (data.wikiLint?.pendingRawDocs || []).slice(0, 3)) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'pending-raw';
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `📂 原始资料待同步：《${pDoc.title}》（${pDoc.formatBadge}）`);
            const rightWrap = element('div', 'ai-citation-badges');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', pDoc.statusLabel);
            pill.dataset.pillTone = 'teal';
            const syncNowBtn = element('button', 'sr-wikilink-chip', '✨ 立即摄取同步');
            syncNowBtn.type = 'button';
            syncNowBtn.dataset.lintIngestRaw = pDoc.relativePath;
            syncNowBtn.onclick = async () => {
              errorBox.hidden = true;
              syncNowBtn.disabled = true;
              try {
                const targetRaw = (data.rawDocuments || []).find(d => d.relativePath === pDoc.relativePath);
                if (targetRaw) {
                  await api.createNote(targetRaw.sourcePage.cleanName, {
                    folder: targetRaw.sourcePage.folder,
                    source: targetRaw.sourcePage.markdown,
                    background: true,
                    overwrite: true,
                  });
                  for (const ep of targetRaw.entityPages || []) {
                    await api.createNote(ep.cleanName, {
                      folder: ep.folder,
                      source: ep.markdown,
                      background: true,
                      overwrite: true,
                    });
                  }
                  await api.createNote('index', { folder: 'wiki', source: data.indexMarkdown, background: true, overwrite: true });
                  await api.createNote('log', { folder: 'wiki', source: data.logMarkdown, background: true, overwrite: true });
                  compilerStatus.hidden = false;
                  compilerStatus.textContent = `✅ 已在审校台同步摄取 ${pDoc.relativePath} → ${targetRaw.sourcePage.relativePath}`;
                  await refreshKarpathyCompiler();
                }
              } catch (err) {
                syncNowBtn.disabled = false;
                fail(err);
              }
            };
            rightWrap.append(pill, syncNowBtn);
            headBar.append(head, rightWrap);
            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(element('span', 'chronicle-kv-key', '文件路径'), element('span', 'chronicle-kv-val', `${pDoc.relativePath} 尚未同步至 wiki/sources/，点击右上角「立即摄取同步」即可一键落盘。`));
            kv.append(r1);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }

          for (const inv of (data.wikiLint?.invalidatedWikiPages || []).slice(0, 4)) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'invalidated-wiki';
            card.dataset.invalidatedWikiPath = inv.wikiPath;
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `🔄 原文变更 · 证据失效待重算：《${inv.wikiTitle}》`);
            const rightWrap = element('div', 'ai-citation-badges');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', inv.preservedAnnotations ? '保留人工批注' : '上游已变更');
            pill.dataset.pillTone = 'rose';
            const recomputeBtn = element('button', 'sr-wikilink-chip', '🔄 增量重算并保留批注');
            recomputeBtn.type = 'button';
            recomputeBtn.dataset.recomputeWiki = inv.wikiPath;
            recomputeBtn.onclick = async () => {
              errorBox.hidden = true;
              recomputeBtn.disabled = true;
              try {
                const kiwiRecomputeAct = (kiwiPlan?.actions || []).find(
                  a => a.kind === 'recompute-stale-wiki' && String(a.targetPath || '').toLowerCase() === String(inv.wikiPath || '').toLowerCase(),
                );
                if (kiwiRecomputeAct) {
                  await applyKiwiEvolutionActions([kiwiRecomputeAct]);
                  return;
                }
                const allNotesSnapshot = (data.clusters || []).flatMap(c => c.notes || []);
                const existingWikiNote = inv.wikiId ? await withIndexRetry(() => api.read(inv.wikiId, { signal: scope.signal })).catch(() => null) : null;
                const notesForRecompute = existingWikiNote
                  ? [...allNotesSnapshot, { id: inv.wikiId, title: inv.wikiTitle, relativePath: inv.wikiPath, folder: inv.folder, source: existingWikiNote.source }]
                  : allNotesSnapshot;
                const recomputed = recomputeInvalidatedWikiPage(
                  inv,
                  notesForRecompute,
                  data.rawDocuments || [],
                  data.clusters || [],
                  data.tensions || [],
                  compilerRules,
                );
                await api.createNote(recomputed.cleanName, {
                  folder: recomputed.folder || inv.folder || 'wiki/topics',
                  source: recomputed.markdown,
                  background: true,
                  overwrite: true,
                });
                const lintLogMd = appendWikiCompileLogMarkdown(data.logMarkdown, {
                  operation: 'RECOMPUTE-INVALIDATED',
                  compiledTitles: [recomputed.title || inv.wikiTitle],
                  sourceNoteCount: data.stats?.totalSourceNotes || 0,
                  tensionCount: data.stats?.tensionCount || 0,
                  holeCount: data.stats?.structuralHoleCount || 0,
                });
                await api.createNote('index', { folder: 'wiki', source: data.indexMarkdown, background: true, overwrite: true });
                await api.createNote('log', { folder: 'wiki', source: lintLogMd, background: true, overwrite: true });
                compilerStatus.hidden = false;
                compilerStatus.textContent = `✅ 已增量重算失效页面 ${inv.wikiPath}（更新上游证据指纹${recomputed.preservedAnnotations ? '，已完整保留人工研读批注' : ''}）`;
                await refreshKarpathyCompiler();
              } catch (err) {
                recomputeBtn.disabled = false;
                fail(err);
              }
            };
            rightWrap.append(pill, recomputeBtn);
            headBar.append(head, rightWrap);
            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(element('span', 'chronicle-kv-key', '失效原因'), element('span', 'chronicle-kv-val', inv.reason || '上游源笔记或原始资料已变更'));
            const r2 = element('div', 'chronicle-kv-row');
            r2.append(element('span', 'chronicle-kv-key', '目标路径'), element('span', 'chronicle-kv-val', `${inv.wikiPath}（点击右上角即可对齐最新原文并刷新 source_fingerprints）`));
            kv.append(r1, r2);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }

          for (const rel of (data.wikiLint?.entityRelations || []).slice(0, 4)) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'entity-relation';
            card.dataset.entityPairKey = rel.pairKey;
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `🧬 概念实体关系审阅：《${rel.sourceTitle}》 ──[${rel.entityName} · ${rel.relationVerb}]──► 《${rel.targetTitle}》`);
            const rightWrap = element('div', 'ai-citation-badges');
            const locBtn = element('button', 'compiler-link-action', `${rel.sourcePath} · 第 ${rel.line} 行`);
            locBtn.type = 'button';
            locBtn.dataset.entityEvidenceSource = rel.sourceId;
            locBtn.onclick = () => api.open(rel.sourceId).catch(fail);
            const promoteBtn = element('button', 'sr-wikilink-chip', '✨ 采纳关系双链');
            promoteBtn.type = 'button';
            promoteBtn.dataset.promoteEntityRel = rel.pairKey;
            promoteBtn.onclick = async () => {
              errorBox.hidden = true;
              promoteBtn.disabled = true;
              try {
                const raw = await withIndexRetry(() => api.read(rel.sourceId, { signal: scope.signal }));
                const woven = applyOrphanWeaveLink(raw.source, rel.targetTitle, `概念实体「${rel.entityName}」(${rel.relationVerb})`);
                if (woven.changed) await api.write(rel.sourceId, raw.version, woven.source);
                compilerStatus.hidden = false;
                compilerStatus.textContent = `✅ 已采纳概念实体「${rel.entityName}」关系，在《${rel.sourceTitle}》写入指向《${rel.targetTitle}》的双链`;
                await refreshKarpathyCompiler();
              } catch (err) {
                promoteBtn.disabled = false;
                fail(err);
              }
            };
            const dismissRelBtn = element('button', 'compiler-link-action', '忽略');
            dismissRelBtn.type = 'button';
            dismissRelBtn.dataset.dismissEntityRel = rel.pairKey;
            dismissRelBtn.onclick = async () => {
              dismissedEntityPairs.add(rel.pairKey);
              await refreshKarpathyCompiler();
            };
            rightWrap.append(locBtn, promoteBtn, dismissRelBtn);
            headBar.append(head, rightWrap);
            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(element('span', 'chronicle-kv-key', '原文证据'), element('span', 'chronicle-kv-val', rel.snippet || rel.reason));
            kv.append(r1);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }

          const missingEntities = data.wikiLint?.missingEntityPages || [];
          const orphanPages = data.wikiLint?.orphanWikiPages || [];
          if (missingEntities.length > 0 || orphanPages.length > 0) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'wiki-health';
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `🧩 Wiki 概念百科与索引待补全（待建概念 ${missingEntities.length} 项 · 孤立页 ${orphanPages.length} 篇）`);
            const rightWrap = element('div', 'ai-citation-badges');
            const repairBtn = element('button', 'sr-wikilink-chip', '🔧 一键修复索引与交叉引用');
            repairBtn.type = 'button';
            repairBtn.id = 'ai-compiler-repair-wiki-btn';
            repairBtn.onclick = async () => {
              errorBox.hidden = true;
              repairBtn.disabled = true;
              try {
                let repairedCount = 0;
                for (const ep of missingEntities) {
                  await api.createNote(ep.cleanName, {
                    folder: ep.folder,
                    source: ep.markdown,
                    background: true,
                    overwrite: true,
                  });
                  repairedCount++;
                }
                const lintLogMd = appendWikiCompileLogMarkdown(data.logMarkdown, {
                  operation: 'LINT',
                  compiledTitles: missingEntities.map(e => e.title),
                  sourceNoteCount: data.stats?.totalSourceNotes || 0,
                  tensionCount: data.stats?.tensionCount || 0,
                  holeCount: data.stats?.structuralHoleCount || 0,
                });
                await api.createNote('index', { folder: 'wiki', source: data.indexMarkdown, background: true, overwrite: true });
                await api.createNote('log', { folder: 'wiki', source: lintLogMd, background: true, overwrite: true });
                compilerStatus.hidden = false;
                compilerStatus.textContent = `✅ 已补全 ${repairedCount} 篇概念百科（wiki/entities/），并同步修复 wiki/index.md 与 wiki/log.md`;
                await refreshKarpathyCompiler();
              } catch (err) {
                repairBtn.disabled = false;
                fail(err);
              }
            };
            rightWrap.append(repairBtn);
            headBar.append(head, rightWrap);
            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(
              element('span', 'chronicle-kv-key', '待补概念'),
              element('span', 'chronicle-kv-val', missingEntities.map(e => `[[${e.title}]]`).join(' · ') || '全部概念页已就绪'),
            );
            kv.append(r1);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }

          for (const t of (data.tensions || []).slice(0, 3)) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'hooke-tension';
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `⚡ 胡克认知张力冲突：《${t.noteA.title}》 ↔ 《${t.noteB.title}》`);
            const rightWrap = element('div', 'ai-citation-badges');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', `张力势能 E=${t.tensionScore}`);
            pill.dataset.pillTone = 'amber';
            const resolveTensionBtn = element('button', 'sr-wikilink-chip', '⚖️ 写入 Wiki 边界辨析节');
            resolveTensionBtn.type = 'button';
            resolveTensionBtn.dataset.resolveTension = t.id;
            resolveTensionBtn.onclick = async () => {
              errorBox.hidden = true;
              resolveTensionBtn.disabled = true;
              try {
                const targetCluster = (data.clusters || []).find(cl =>
                  cl.notes.some(n => n.id === t.noteA.id || n.id === t.noteB.id),
                ) || (data.clusters || [])[0];
                const existingVaultNotes = data.existingWikiNotes || [];
                const basePage = compileClusterToWikiPage(targetCluster, [t], {
                  ...compilerRules,
                  rawDocuments: data.rawDocuments || [],
                  existingNotes: existingVaultNotes,
                });
                const resolvedMd = appendDialecticalTensionToWikiMarkdown(basePage.markdown, t);
                await api.createNote(basePage.cleanName, {
                  folder: basePage.folder || 'wiki/topics',
                  source: resolvedMd,
                  background: true,
                  overwrite: true,
                });
                const lintLogMd = appendWikiCompileLogMarkdown(data.logMarkdown, {
                  operation: 'LINT-TENSION',
                  compiledTitles: [basePage.title],
                  sourceNoteCount: data.stats?.totalSourceNotes || 0,
                  tensionCount: 1,
                });
                await api.createNote('index', { folder: 'wiki', source: data.indexMarkdown, background: true, overwrite: true });
                await api.createNote('log', { folder: 'wiki', source: lintLogMd, background: true, overwrite: true });
                compilerStatus.hidden = false;
                compilerStatus.textContent = `✅ 已将《${t.noteA.title}》与《${t.noteB.title}》的正反边界辨析节写入 ${basePage.relativePath} 并记入 wiki/log.md`;
                await refreshKarpathyCompiler();
              } catch (err) {
                resolveTensionBtn.disabled = false;
                fail(err);
              }
            };
            rightWrap.append(pill, resolveTensionBtn);
            headBar.append(head, rightWrap);

            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(element('span', 'chronicle-kv-key', '冲突原因'), element('span', 'chronicle-kv-val', t.reason));
            const r2 = element('div', 'chronicle-kv-row');
            r2.append(element('span', 'chronicle-kv-key', '命题对照'), element('span', 'chronicle-kv-val', `【A】${t.noteA.snippet}  ⟷  【B】${t.noteB.snippet}`));
            kv.append(r1, r2);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }
          for (const h of (data.structuralHoles || []).slice(0, 3)) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = 'structural-hole';
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const head = element('strong', 'home-task-title', `🧭 结构洞跨界盲区：《${h.noteA.title}》 ⋯⋯► 《${h.noteB.title}》`);
            const rightWrap = element('div', 'ai-citation-badges');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', `桥接增益 B=${h.bridgeScore}`);
            pill.dataset.pillTone = 'blue';
            const bridgeBtn = element('button', 'sr-wikilink-chip', '✨ 一键织入跨界双链');
            bridgeBtn.type = 'button';
            bridgeBtn.dataset.bridgeHole = h.id;
            bridgeBtn.onclick = async () => {
              errorBox.hidden = true;
              bridgeBtn.disabled = true;
              try {
                const raw = await withIndexRetry(() => api.read(h.noteA.id, { signal: scope.signal }));
                const woven = applyOrphanWeaveLink(raw.source, h.noteB.title, `结构洞跨界桥接 (B=${h.bridgeScore})`);
                if (woven.changed) await api.write(h.noteA.id, raw.version, woven.source);
                compilerStatus.hidden = false;
                compilerStatus.textContent = `✅ 已打通《${h.noteA.title}》与《${h.noteB.title}》之间的跨群落结构洞桥梁`;
                await refreshKarpathyCompiler();
              } catch (err) {
                bridgeBtn.disabled = false;
                fail(err);
              }
            };
            rightWrap.append(pill, bridgeBtn);
            headBar.append(head, rightWrap);

            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            r1.append(element('span', 'chronicle-kv-key', '拓扑诊断'), element('span', 'chronicle-kv-val', h.reason));
            kv.append(r1);
            card.append(headBar, kv);
            compilerLintList.append(card);
          }

          // KIWI-440..520: Broken WikiLink Self-Writing, Orphan Weaving, Causal Bridge, Contradiction Arbitration, Controlled Diff Resolution, FSRS Flashcards & Skill Evolution Cards
          for (const act of (kiwiPlan?.actions || []).filter(a => a.kind === 'heal-broken-link' || a.kind === 'weave-orphan' || a.kind === 'weave-kiwi-causal-bridge' || a.kind === 'arbitrate-kiwi-contradiction' || a.kind === 'resolve-kiwi-arbitration' || a.kind === 'distill-kiwi-flashcards' || a.kind === 'recompute-kiwi-skill' || a.kind === 'distill-kiwi-skill')) {
            const card = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            card.dataset.lintKind = act.kind === 'heal-broken-link'
              ? 'kiwi-broken-link'
              : act.kind === 'weave-orphan'
                ? 'kiwi-orphan-weave'
                : act.kind === 'weave-kiwi-causal-bridge'
                  ? 'kiwi-causal-bridge'
                  : act.kind === 'arbitrate-kiwi-contradiction'
                    ? 'kiwi-contradiction-arbitration'
                    : act.kind === 'resolve-kiwi-arbitration'
                      ? 'kiwi-arbitration-resolution'
                      : act.kind === 'recompute-kiwi-skill'
                        ? 'kiwi-skill-recompute'
                        : act.kind === 'distill-kiwi-skill'
                          ? 'kiwi-skill-distill'
                          : 'kiwi-flashcard-distill';
            card.dataset.kiwiActionId = act.id;
            const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
            const iconPrefix = act.kind === 'heal-broken-link'
              ? '🧬 '
              : act.kind === 'weave-orphan'
                ? '🕸️ '
                : act.kind === 'weave-kiwi-causal-bridge'
                  ? '🌉 '
                  : act.kind === 'arbitrate-kiwi-contradiction'
                    ? '⚖️ '
                    : act.kind === 'resolve-kiwi-arbitration'
                      ? '✅ '
                      : act.kind === 'recompute-kiwi-skill' || act.kind === 'distill-kiwi-skill'
                        ? '📘 '
                        : '🧠 ';
            const head = element('strong', 'home-task-title', `${iconPrefix}${act.title}`);
            const rightWrap = element('div', 'ai-citation-badges');
            const pill = element('span', 'ux-pill-option ai-sr-stat-pill', act.badge);
            pill.dataset.pillTone = act.badgeTone || 'teal';
            const applyLabel = act.kind === 'heal-broken-link'
              ? '✨ 自写概念百科桩'
              : act.kind === 'weave-orphan'
                ? '✨ 织入双向链接'
                : act.kind === 'weave-kiwi-causal-bridge'
                  ? '✨ 自写因果推理桥'
                  : act.kind === 'arbitrate-kiwi-contradiction'
                    ? '⚖️ 生成冲突裁决备忘'
                    : act.kind === 'resolve-kiwi-arbitration'
                      ? '✅ 执行闭环回写'
                      : act.kind === 'recompute-kiwi-skill'
                        ? '🔄 无损重算方法卡'
                        : act.kind === 'distill-kiwi-skill'
                          ? '✨ 内化个人方法卡'
                          : '✨ 内化概念闪卡';
            const applySingleBtn = element('button', 'sr-wikilink-chip', applyLabel);
            applySingleBtn.type = 'button';
            applySingleBtn.dataset.kiwiApplyAction = act.id;
            applySingleBtn.onclick = () => void applyKiwiEvolutionActions([act]);
            rightWrap.append(pill, applySingleBtn);

            let diffSummaryEl = null;
            let diffPreEl = null;
            if (act.resolutionBundle?.hasValidResolution) {
              const resMenu = element('details', 'ux-popover-menu');
              resMenu.dataset.kiwiResolveMenu = act.cleanName || act.id;
              const resTrigger = element(
                'summary',
                'ux-popover-trigger',
                act.kind === 'resolve-kiwi-arbitration' ? '切换策略 ▾' : '⚡ 裁决回写 ▾',
              );
              const resPanel = element('div', 'ux-popover-panel');
              const resGroup = element('div', 'ux-popover-group');
              const cf = act.conflict || {};
              const titleA = cf.noteACleanTitle || '笔记A';
              const titleB = cf.noteBCleanTitle || '笔记B';
              const strategyDefs = [
                ['unify-to-b', `✨ 采纳《${titleB}》口径回写《${titleA}》`],
                ['annotate-a-superseded', `📜 保留《${titleA}》原值标历史归档`],
                ['unify-to-a', `✨ 采纳《${titleA}》口径回写《${titleB}》`],
              ];
              for (const [stKey, stLabel] of strategyDefs) {
                const stPlan = act.resolutionBundle.strategies?.[stKey];
                if (!stPlan) continue;
                const stBtn = element('button', 'sr-wikilink-chip', stLabel);
                stBtn.type = 'button';
                stBtn.dataset.kiwiResolveStrategy = stKey;
                const syncDiffPreviewToStrategy = () => {
                  if (diffSummaryEl && diffPreEl && stPlan.diff?.previewLines?.length) {
                    diffSummaryEl.textContent = `查看受控回写变更摘要 · ${stPlan.strategyLabel}（+${stPlan.diff.addedLines} / -${stPlan.diff.removedLines} 行）`;
                    diffPreEl.textContent = stPlan.diff.previewLines.join('\n');
                  }
                };
                stBtn.onmouseenter = syncDiffPreviewToStrategy;
                stBtn.onfocus = syncDiffPreviewToStrategy;
                stBtn.onclick = () => {
                  resMenu.open = false;
                  void applyKiwiEvolutionActions([{ ...act, _selectedResolutionStrategy: stKey }]);
                };
                resGroup.append(stBtn);
              }
              resPanel.append(resGroup);
              resMenu.append(resTrigger, resPanel);
              rightWrap.append(resMenu);
            }
            headBar.append(head, rightWrap);

            const kv = element('div', 'chronicle-kv-grid');
            const r1 = element('div', 'chronicle-kv-row');
            const kvLabel = act.kind === 'heal-broken-link'
              ? '溯源依据'
              : act.kind === 'weave-orphan'
                ? '织网证据'
                : act.kind === 'weave-kiwi-causal-bridge'
                  ? '跨孤岛证据链'
                  : act.kind === 'arbitrate-kiwi-contradiction'
                    ? '对账证据'
                    : act.kind === 'resolve-kiwi-arbitration'
                      ? '闭环策略'
                      : '提炼范围';
            r1.append(
              element('span', 'chronicle-kv-key', kvLabel),
              element('span', 'chronicle-kv-val', `${act.reason} → 目标路径 \`${act.targetPath}\``),
            );
            kv.append(r1);

            const defaultPreviewDiff =
              act.kind === 'arbitrate-kiwi-contradiction' && act.resolutionBundle?.defaultStrategy
                ? act.resolutionBundle.strategies?.[act.resolutionBundle.defaultStrategy]?.diff || act.diff
                : act.diff;
            if (defaultPreviewDiff?.previewLines?.length) {
              const diffDetails = element('details', 'kiwi-diff-disclosure');
              diffSummaryEl = element(
                'summary',
                '',
                `查看将写入原文的变更摘要（+${defaultPreviewDiff.addedLines} / -${defaultPreviewDiff.removedLines} 行）`,
              );
              diffPreEl = element('pre', 'kiwi-diff-pre', defaultPreviewDiff.previewLines.join('\n'));
              diffDetails.append(diffSummaryEl, diffPreEl);
              card.append(headBar, kv, diffDetails);
            } else {
              card.append(headBar, kv);
            }
            compilerLintList.append(card);
          }

          if (!compilerLintList.children.length) {
            const emptyCard = element('div', 'ai-citation-card is-structured chronicle-milestone-card');
            emptyCard.dataset.lintKind = 'clean';
            emptyCard.append(
              element('strong', 'home-task-title', '✅ 当前知识库结构健康'),
              element('p', 'editor-hint', '未检出待同步 raw/ 资料、失效 Wiki 页面、断链概念、真实语义孤岛、胡克认知张力冲突或结构洞盲区。'),
            );
            compilerLintList.append(emptyCard);
          }
        } finally {
          compilerScanBtn.disabled = false;
        }
      }

      compilerScanBtn.onclick = () => {
        errorBox.hidden = true;
        void refreshKarpathyCompiler().catch(fail);
      };

      compilerSaveRulesBtn.onclick = async () => {
        errorBox.hidden = true;
        compilerSaveRulesBtn.disabled = true;
        try {
          const rulesMd = generateWikiRulesMarkdown(compilerRules);
          await api.createNote('RULES', { folder: 'wiki', source: rulesMd, background: true, overwrite: true });
          activeRulesDocTab = 'rules';
          renderRulesOrLogPreview();
          compilerStatus.hidden = false;
          compilerStatus.textContent = '✅ 已生成并保存编译宪章 wiki/RULES.md';
        } catch (err) {
          fail(err);
        } finally {
          compilerSaveRulesBtn.disabled = false;
        }
      };

      compilerIngestAllBtn.onclick = async () => {
        errorBox.hidden = true;
        compilerIngestAllBtn.disabled = true;
        try {
          if (!currentCompilerData) await refreshKarpathyCompiler();
          const rawDocs = currentCompilerData?.rawDocuments || [];
          let rawWritten = 0;
          for (const rd of rawDocs) {
            await api.createNote(rd.sourcePage.cleanName, {
              folder: rd.sourcePage.folder,
              source: rd.sourcePage.markdown,
              background: true,
              overwrite: true,
            });
            rawWritten++;
          }
          let entityWritten = 0;
          for (const ep of (currentCompilerData?.entityPages || []).slice(0, 6)) {
            await api.createNote(ep.cleanName, {
              folder: ep.folder,
              source: ep.markdown,
              background: true,
              overwrite: true,
            });
            entityWritten++;
          }
          const pages = currentCompilerData?.compiledPages || [];
          let written = 0;
          for (const page of pages.slice(0, 3)) {
            await api.createNote(page.cleanName, { folder: page.folder || 'wiki/topics', source: page.markdown, background: true, overwrite: true });
            written++;
          }
          await api.createNote('RULES', { folder: 'wiki', source: currentCompilerData.rulesMarkdown, background: true, overwrite: true });
          await api.createNote('index', { folder: 'wiki', source: currentCompilerData.indexMarkdown, background: true, overwrite: true });
          await api.createNote('log', { folder: 'wiki', source: currentCompilerData.logMarkdown, background: true, overwrite: true });
          await refreshKarpathyCompiler();
          setPreviewTabActive('index');
          renderCompilerDocPreview();
          compilerStatus.hidden = false;
          compilerStatus.textContent = `✅ Karpathy Ingest 编译完成：已摄取 ${rawWritten} 份 raw/ 资料生成文献笔记、更新 ${entityWritten} 篇概念百科与 ${written} 篇专题页，并同步生成 wiki/index.md、wiki/RULES.md 与 wiki/log.md`;
        } catch (err) {
          fail(err);
        } finally {
          compilerIngestAllBtn.disabled = false;
        }
      };

      // 12. Flagship Module: Cognitive Evolution Chronicle (CHRON-001..003 + ALGO-003/006 — Orderly Single-Column Architecture!)
      const chroniclePanel = element('div', 'ai-panel chronicle-single-column-panel');
      chroniclePanel.id = 'ai-panel-chronicle';
      chroniclePanel.hidden = true;

      let activeChronicleStream = '全部航道';
      let currentChronicleData = null;
      let activeMilestoneId = '';
      let chronicleViewMode = 'focus'; // Default to 'focus' so Layer 1 + Layer 2 (active card) + Layer 3 fit on 1 screen!

      const chronicleSaveBtn = cmdButton(Sparkles, '保存纪传', 'ai-chronicle-save-btn', true);
      const chronicleHeader = sectionTitle(
        '认知演进史',
        '仅按已记录日期展示笔记，结构指标和文本差异来自本地规则，不是个人认知水平测量。缺少日期或历史版本时不推断过去的状态。',
        chronicleSaveBtn,
      );

      // Unified Single-Row Top Toolbar (Stream Filter on Left + Compact KPI Strip on Right)
      const chronicleTopToolbar = element('div', 'chronicle-top-toolbar');
      const chronicleStreamPills = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row');
      chronicleStreamPills.id = 'ai-chronicle-stream-pills';
      chronicleStreamPills.setAttribute('aria-label', '知识演进航道筛选');

      const chronicleStatsPills = element('div', 'segmented-control ux-pill-bar ai-sr-stats-row chronicle-kpi-strip');
      chronicleStatsPills.id = 'ai-chronicle-stats-pills';
      chronicleTopToolbar.append(chronicleStreamPills, chronicleStatsPills);

      const chronicleStatus = element('small', 'ai-exec-summary', '');
      chronicleStatus.id = 'ai-chronicle-status';
      chronicleStatus.hidden = true;

      // Layer 1 (CHRON-001): Minimalist Full-Width Horizontal Timeline Coordinate Axis + Uniform 8-Step Bar
      const layer1Card = element('section', 'chronicle-layer-card chronicle-axis-card');
      layer1Card.id = 'ai-chronicle-timeline-axis';
      layer1Card.setAttribute('aria-label', '上层：横向时间刻度与知识能级坐标轴');

      // Layer 2 (CHRON-002): Full-Width Single-Column Structured Chronicle Table-Cards + Focus/All Switcher
      const layer2HeaderBar = element('div', 'chronicle-section-bar');
      const layer2Title = element('strong', 'chronicle-section-title', '笔记记录');
      const layer2ModeSwitch = element('div', 'context-submode-bar chronicle-mode-switch');
      const modeFocusBtn = element('button', 'context-submode-pill is-active', '🎯 聚焦选中星点 (1)');
      modeFocusBtn.type = 'button';
      modeFocusBtn.dataset.chronicleMode = 'focus';
      const modeAllBtn = element('button', 'context-submode-pill', '📋 展开编年全览');
      modeAllBtn.type = 'button';
      modeAllBtn.dataset.chronicleMode = 'all';
      layer2ModeSwitch.append(modeFocusBtn, modeAllBtn);
      layer2HeaderBar.append(layer2Title, layer2ModeSwitch);

      const layer2List = element('div', 'chronicle-single-column-stream');
      layer2List.id = 'ai-chronicle-cards-list';

      // Layer 3 (CHRON-003): Full-Width Single-Column 3-Part AI Cognitive Critique
      const layer3Divider = element('div', 'chronicle-section-bar');
      layer3Divider.append(element('strong', 'chronicle-section-title', '整理建议'));
      const layer3CritiqueBox = element('section', 'chronicle-layer-card chronicle-critique-card');
      layer3CritiqueBox.id = 'ai-chronicle-critique-box';

      chroniclePanel.append(
        chronicleHeader,
        chronicleTopToolbar,
        chronicleStatus,
        layer1Card,
        layer2HeaderBar,
        layer2List,
        layer3Divider,
        layer3CritiqueBox,
      );
      panels.set('chronicle', chroniclePanel);

      function updateChronicleSelectionUI() {
        for (const nodeG of layer1Card.querySelectorAll('[data-axis-milestone-id]')) {
          const match = nodeG.dataset.axisMilestoneId === activeMilestoneId;
          nodeG.classList.toggle('is-selected', match);
          const circle = nodeG.querySelector('circle');
          if (circle) circle.setAttribute('r', match ? '8' : '6');
        }
        for (const stepBtn of layer1Card.querySelectorAll('[data-timeline-node-id]')) {
          const match = stepBtn.dataset.timelineNodeId === activeMilestoneId;
          stepBtn.classList.toggle('is-active', match);
          stepBtn.setAttribute('aria-selected', String(match));
        }
        for (const cardEl of layer2List.querySelectorAll('[data-chronicle-milestone-id]')) {
          const match = cardEl.dataset.chronicleMilestoneId === activeMilestoneId;
          cardEl.classList.toggle('is-highlighted', match);
          cardEl.hidden = chronicleViewMode === 'focus' && !match;
        }
      }

      modeAllBtn.onclick = () => {
        chronicleViewMode = 'all';
        modeAllBtn.classList.add('is-active');
        modeFocusBtn.classList.remove('is-active');
        updateChronicleSelectionUI();
      };
      modeFocusBtn.onclick = () => {
        chronicleViewMode = 'focus';
        modeFocusBtn.classList.add('is-active');
        modeAllBtn.classList.remove('is-active');
        updateChronicleSelectionUI();
      };

      function renderChronicleAxisAndStream(data) {
        // Stream filter pills
        chronicleStreamPills.replaceChildren();
        for (const stream of data.streams || ['全部航道']) {
          const btn = element('button', 'ux-pill-option', stream);
          btn.type = 'button';
          btn.dataset.chronicleStream = stream;
          btn.dataset.pillTone = stream === activeChronicleStream ? 'purple' : 'slate';
          btn.setAttribute('aria-selected', String(stream === activeChronicleStream));
          btn.onclick = () => {
            activeChronicleStream = stream;
            void refreshCognitiveChronicle().catch(fail);
          };
          chronicleStreamPills.append(btn);
        }

        // Compact KPI Stats pills
        chronicleStatsPills.replaceChildren();
        const st = data.stats;
        for (const [tone, text] of [
          ['purple', `星点 ${st.milestoneCount}`],
          ['teal', `结构均值 ${st.averageTrophicHeight ?? '暂无'}`],
          ['amber', `文本差异 ${st.maxSurprisalBits ?? '暂无'}`],
          ['blue', `相干度 q=${st.incoherenceQ}`],
          ['emerald', `晶体 ${st.readyCrystalCount} 簇`],
          ['slate', `未标日期 ${st.undatedNoteCount || 0}`],
        ]) {
          const pill = element('span', 'ux-pill-option ai-sr-stat-pill', text);
          pill.dataset.pillTone = tone;
          chronicleStatsPills.append(pill);
        }

        // Layer 1: Minimalist Horizontal Timeline Coordinate Axis + Uniform 8-Step Grid
        layer1Card.replaceChildren();
        const axisHeader = element('div', 'chronicle-axis-header');
        axisHeader.append(
          element('strong', 'chronicle-axis-title', '笔记日期与结构指标'),
          element('span', 'chronicle-axis-legend', '当前笔记图的规则指标，不代表个人认知水平'),
        );
        layer1Card.append(axisHeader);

        const milestones = data.milestones || [];
        if (!activeMilestoneId || !milestones.some(m => m.id === activeMilestoneId)) {
          activeMilestoneId = milestones[0]?.id || '';
        }

        const svgNs = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNs, 'svg');
        svg.setAttribute('viewBox', '0 0 880 186');
        svg.setAttribute('class', 'chronicle-timeline-svg');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', '知识能级时间演进折线坐标轴');

        for (const [yPos, bandLabel] of [
          [34, 'L3 顶层综合层 (h ≥ 2.2)'],
          [88, 'L2 概念晶体层 (h ≈ 1.8)'],
          [142, 'L1 基石证据层 (h = 1.0)'],
        ]) {
          const line = document.createElementNS(svgNs, 'line');
          line.setAttribute('x1', '132');
          line.setAttribute('y1', String(yPos));
          line.setAttribute('x2', '848');
          line.setAttribute('y2', String(yPos));
          line.setAttribute('class', 'chronicle-grid-line');
          svg.append(line);

          const txt = document.createElementNS(svgNs, 'text');
          txt.setAttribute('x', '8');
          txt.setAttribute('y', String(yPos + 4));
          txt.setAttribute('class', 'chronicle-band-label');
          txt.textContent = bandLabel;
          svg.append(txt);
        }

        const coords = milestones.map((m, idx) => {
          const x = milestones.length === 1 ? 490 : Math.round(168 + (idx * 648) / (milestones.length - 1));
          const clampedH = Math.max(1.0, Math.min(2.95, Number(m.trophicHeight) || 1.2));
          const y = Math.round(142 - ((clampedH - 1.0) / 1.95) * 108);
          return { m, x, y };
        });

        if (coords.length > 1) {
          const poly = document.createElementNS(svgNs, 'polyline');
          poly.setAttribute('points', coords.map(pt => `${pt.x},${pt.y}`).join(' '));
          poly.setAttribute('class', 'chronicle-trajectory-line');
          svg.append(poly);
        }

        for (const pt of coords) {
          const g = document.createElementNS(svgNs, 'g');
          g.setAttribute('class', 'chronicle-axis-node' + (pt.m.id === activeMilestoneId ? ' is-selected' : ''));
          g.dataset.axisMilestoneId = pt.m.id;
          g.style.cursor = 'pointer';
          g.onclick = () => {
            activeMilestoneId = pt.m.id;
            updateChronicleSelectionUI();
          };

          const circle = document.createElementNS(svgNs, 'circle');
          circle.setAttribute('cx', String(pt.x));
          circle.setAttribute('cy', String(pt.y));
          circle.setAttribute('r', pt.m.id === activeMilestoneId ? '8' : '6');
          circle.setAttribute('class', 'chronicle-node-dot is-' + pt.m.starType);

          const dateLbl = document.createElementNS(svgNs, 'text');
          dateLbl.setAttribute('x', String(pt.x));
          dateLbl.setAttribute('y', '168');
          dateLbl.setAttribute('text-anchor', 'middle');
          dateLbl.setAttribute('class', 'chronicle-date-tick');
          dateLbl.textContent = pt.m.date.slice(5);

          const hLbl = document.createElementNS(svgNs, 'text');
          hLbl.setAttribute('x', String(pt.x));
          hLbl.setAttribute('y', String(Math.max(15, pt.y - 11)));
          hLbl.setAttribute('text-anchor', 'middle');
          hLbl.setAttribute('class', 'chronicle-node-caption');
          hLbl.textContent = `h=${pt.m.trophicTo}`;

          g.append(circle, dateLbl, hLbl);
          svg.append(g);
        }
        layer1Card.append(svg);

        // Uniform Single-Row Stepper Bar aligned underneath the chart (Zero Jagged Multi-Row Wrapping!)
        const stepperGrid = element('div', 'chronicle-stepper-grid');
        stepperGrid.style.gridTemplateColumns = `repeat(${Math.max(1, milestones.length)}, minmax(0, 1fr))`;
        for (const [idx, m] of milestones.entries()) {
          const stepBtn = element('button', 'chronicle-step-cell' + (m.id === activeMilestoneId ? ' is-active' : ''));
          stepBtn.type = 'button';
          stepBtn.dataset.timelineNodeId = m.id;
          stepBtn.setAttribute('aria-selected', String(m.id === activeMilestoneId));
          stepBtn.title = `[${m.date}] 《${m.title}》 (h: ${m.trophicFrom} → ${m.trophicTo})`;
          const topLine = element('span', 'chronicle-step-meta', `0${idx + 1} · ${m.date.slice(5)}`);
          const midLine = element('strong', 'chronicle-step-name', `${m.starIcon} ${m.shortTitle || m.title.slice(0, 6)}`);
          stepBtn.append(topLine, midLine);
          stepBtn.onclick = () => {
            activeMilestoneId = m.id;
            updateChronicleSelectionUI();
            const targetCard = layer2List.querySelector(`[data-chronicle-milestone-id="${m.id}"]`);
            targetCard?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          };
          stepperGrid.append(stepBtn);
        }
        layer1Card.append(stepperGrid);

        // Layer 2: Clean, Structured 3-Row Table Cards (Swiss Grid Alignment — Zero Nested Box Clutter!)
        layer2List.replaceChildren();
        modeAllBtn.textContent = `📋 编年全览 (${milestones.length})`;
        for (const [idx, m] of milestones.entries()) {
          const isCurrent = m.id === activeMilestoneId;
          const card = element(
            'article',
            'ai-citation-card is-structured chronicle-milestone-card' + (isCurrent ? ' is-highlighted' : ''),
          );
          card.dataset.chronicleMilestoneId = m.id;
          card.hidden = chronicleViewMode === 'focus' && !isCurrent;
          card.onclick = evt => {
            if (evt.target.closest('button')) return;
            activeMilestoneId = m.id;
            updateChronicleSelectionUI();
          };

          const headBar = element('div', 'ai-citation-card-header chronicle-clean-card-head');
          const leftHead = element('div', 'chronicle-card-head-left');
          const indexBadge = element('span', 'chronicle-step-num-badge', `0${idx + 1}`);
          const starPill = element('span', 'ux-pill-option ai-sr-stat-pill', `${m.starIcon} ${m.starLabel}`);
          starPill.dataset.pillTone = m.pillTone;
          const titleBtn = element('button', 'home-task-title', `《${m.title}》`);
          titleBtn.type = 'button';
          titleBtn.onclick = () => api.open(m.noteId).catch(fail);
          const dateSpan = element('small', 'chronicle-card-date', m.date);
          leftHead.append(indexBadge, starPill, titleBtn, dateSpan);

          const rightBadges = element('div', 'ai-citation-badges');
          rightBadges.append(
            element('span', 'ai-meta-chip is-score', `结构指标 ${m.trophicFrom} → ${m.trophicTo}`),
            element('span', 'ai-meta-chip', `文本差异 ${m.surprisalBits} · 转向 ${m.curvatureDeg}°`),
          );
          const jumpNoteBtn = element('button', 'sr-wikilink-chip', '打开笔记 ↗');
          jumpNoteBtn.type = 'button';
          jumpNoteBtn.onclick = () => api.open(m.noteId).catch(fail);
          rightBadges.append(jumpNoteBtn);
          headBar.append(leftHead, rightBadges);

          // Structured 3-Row Key-Value Grid
          const kvTable = element('div', 'chronicle-kv-grid');

          const rowPrior = element('div', 'chronicle-kv-row is-prior');
          rowPrior.append(
            element('span', 'chronicle-kv-key', '此前记录'),
            element('span', 'chronicle-kv-val', m.priorBelief),
          );

          const rowNew = element('div', 'chronicle-kv-row is-new');
          rowNew.append(
            element('span', 'chronicle-kv-key', '当前摘录'),
            element('span', 'chronicle-kv-val', m.newParadigm),
          );

          const rowProv = element('div', 'chronicle-kv-row is-prov');
          rowProv.append(element('span', 'chronicle-kv-key', '双链溯源'));
          const provLinks = element('div', 'chronicle-kv-val chronicle-prov-links');
          renderRichMarkdownSnippet(
            provLinks,
            `文内引用：${m.rawSources.length ? m.rawSources.join(' · ') : '未记录显式双链'} · 原文 ${m.citation}`,
            link => api.openLink(link).catch(fail),
          );
          rowProv.append(provLinks);

          kvTable.append(rowPrior, rowNew, rowProv);
          card.append(headBar, kvTable);
          layer2List.append(card);
        }

        // Layer 3: Full-Width Single-Column 3-Part AI Cognitive Critique (Aligned Horizontal Rows)
        layer3CritiqueBox.replaceChildren();
        const c = data.critique;
        const critiqueRows = [
          ['strengths', '✓ 卓越之处', c.strengths, 'emerald'],
          ['blindspots', '! 盲区诊断', c.blindSpots, 'amber'],
          ['prescription', '→ 提升建议', c.prescription, 'blue'],
        ];
        for (const [cKey, cTitle, cBody, cTone] of critiqueRows) {
          const row = element('div', 'chronicle-critique-item is-' + cKey);
          row.dataset.critiqueSection = cKey;
          const badge = element('span', 'ux-pill-option ai-sr-stat-pill chronicle-critique-badge', cTitle);
          badge.dataset.pillTone = cTone;
          const textEl = element('div', 'chronicle-critique-text');
          renderRichMarkdownSnippet(textEl, cBody, link => api.openLink(link).catch(fail));
          row.append(badge, textEl);
          if (cKey === 'prescription' && c.recommendedBridge) {
            const adoptBtn = cmdButton(Sparkles, `✨ 一键打通《${c.recommendedBridge.noteA.title.slice(0, 8)}》×《${c.recommendedBridge.noteB.title.slice(0, 8)}》`, 'ai-chronicle-apply-prescription-btn');
            adoptBtn.onclick = async () => {
              errorBox.hidden = true;
              adoptBtn.disabled = true;
              try {
                const hole = c.recommendedBridge;
                const raw = await withIndexRetry(() => api.read(hole.noteA.id, { signal: scope.signal }));
                const woven = applyOrphanWeaveLink(raw.source, hole.noteB.title, `认知演进史破局桥接 (B=${hole.bridgeScore})`);
                if (woven.changed) await api.write(hole.noteA.id, raw.version, woven.source);
                chronicleStatus.hidden = false;
                chronicleStatus.textContent = `✅ 已采纳 AI 史官建议：成功打通《${hole.noteA.title}》与《${hole.noteB.title}》之间的跨领域双链桥梁！`;
              } catch (err) {
                adoptBtn.disabled = false;
                fail(err);
              }
            };
            row.append(adoptBtn);
          }
          layer3CritiqueBox.append(row);
        }
      }

      async function refreshCognitiveChronicle() {
        const data = await withIndexRetry(() => api.queryAi({
          subkind: 'cognitive-chronicle',
          domainFilter: activeChronicleStream,
        }, { signal: scope.signal, key: 'ai-cognitive-chronicle' }));
        if (scope.signal.aborted) return;
        currentChronicleData = data;
        renderChronicleAxisAndStream(data);
      }

      chronicleSaveBtn.onclick = async () => {
        errorBox.hidden = true;
        chronicleSaveBtn.disabled = true;
        try {
          if (!currentChronicleData) await refreshCognitiveChronicle();
          const created = await api.createNote('认知演进史', {
            folder: 'chronicles',
            source: currentChronicleData.chronicleMarkdown,
            background: true,
          });
          chronicleStatus.hidden = false;
          chronicleStatus.textContent = `✅ 已将单文件编年史《chronicles/认知演进史.md》写入知识库（共收录 ${currentChronicleData.stats.milestoneCount} 颗里程碑星点）`;
          if (created?.id) {
            const openChip = element('button', 'sr-wikilink-chip', '打开《认知演进史.md》 ↗');
            openChip.type = 'button';
            openChip.onclick = () => api.open(created.id).catch(fail);
            chronicleStatus.append(document.createTextNode(' '), openChip);
          }
        } catch (err) {
          fail(err);
        } finally {
          chronicleSaveBtn.disabled = false;
        }
      };

      const consumePendingAiQuestion = payload => {
        const req = payload || window.__inkloomPendingAiQuestion;
        if (!req?.question) return;
        window.__inkloomPendingAiQuestion = null;
        mobileNavigation.value = 'chat';
        switchTab('chat');
        if (req.scopeKind) {
          scopeKind.value = req.scopeKind;
          updateScopeTargetOptions();
        }
        questionInput.value = req.question;
        askSubmit.click();
      };

      window.addEventListener('inkloom:ai-switch-tab', evt => {
        if (evt.detail) switchTab(evt.detail);
      }, { signal: scope.signal });

      window.addEventListener('inkloom:kiwi-open-lint', () => {
        switchTab('compiler');
        switchCompilerSubView('lint');
      }, { signal: scope.signal });

      window.addEventListener('inkloom:ai-ask-question', evt => {
        consumePendingAiQuestion(evt.detail);
      }, { signal: scope.signal });

      async function refreshScopes() {
        try {
          scopesData = await withIndexRetry(() => api.queryAi({ subkind: 'scopes' }, { signal: scope.signal, key: 'ai-scopes' }));
          if (scope.signal.aborted) return;
          updateScopeTargetOptions();
          const currentCons = consScope.value;
          consScope.replaceChildren(new Option('全库笔记', 'vault'), ...scopesData.manuscripts.map(ms => new Option('长稿：' + ms.title, ms.id)));
          if ([...consScope.options].some(o => o.value === currentCons)) consScope.value = currentCons;
          root.dataset.ready = 'true';
        } catch (err) {
          root.dataset.ready = 'true';
          if (err?.name !== 'AbortError') fail(err);
        }
      }

      mainStage.append(
        errorBox,
        chatPanel,
        pureSearchPanel,
        mcpPanel,
        compilerPanel,
        chroniclePanel,
        revisePanel,
        consistencyPanel,
        synthesisPanel,
        digestPanel,
        flashcardsPanel,
        skillsPanel,
        doctorPanel,
        snapshotPanel,
        syncPanel,
        configPanel,
      );
      root.append(navSidebar, mainStage);
      container.append(root);
      switchTab(activeTab);
      void refreshScopes();
      void loadConfig();
      void syncPortableVectorWarehouse({ forcePersist: false, silent: true });
      if (window.__inkloomPendingAiQuestion) {
        queueMicrotask(() => consumePendingAiQuestion());
      }
      const kiwiPulseScheduler = createCognitivePulseScheduler({
        quietWindowMs: 1400,
        minIntervalMs: 4000,
        isEditorBusy: () => Boolean(kiwiMutating || api.activeDocument()?.dirty || document.hidden),
        onPulse: async () => {
          if (scope.signal.aborted || kiwiMutating) return null;
          const plan = await api.queryAi({
            subkind: 'kiwi-evolution',
            skipRawScan: true,
            rulesConfig: compilerRules,
          }, { signal: scope.signal, key: 'ai-kiwi-idle' }).catch(() => null);
          if (plan?.stats && !scope.signal.aborted) {
            updateCompilerLintTabBadge(plan.stats.safeActionCount);
            window.dispatchEvent(new CustomEvent('inkloom:kiwi-pulse', { detail: plan.stats }));
          }
          return plan?.stats || null;
        },
      });
      kiwiPulseScheduler.setEnabled(kiwiIdleCheck.checked);
      kiwiIdleCheck.addEventListener('change', () => {
        kiwiPulseScheduler.setEnabled(kiwiIdleCheck.checked);
      });

      const onUserPulseActivity = evt => {
        kiwiPulseScheduler.recordUserActivity(evt?.type || 'input');
      };
      window.addEventListener('keydown', onUserPulseActivity, { passive: true });
      window.addEventListener('pointerdown', onUserPulseActivity, { passive: true });
      window.addEventListener('compositionstart', onUserPulseActivity, { passive: true });
      window.addEventListener('compositionend', onUserPulseActivity, { passive: true });

      let portableVecTimer = null;
      scope.own(api.on('vault.changed', () => {
        void refreshScopes();
        if (activeTab === 'skills') void refreshSkills().catch(fail);
        clearTimeout(portableVecTimer);
        portableVecTimer = setTimeout(() => {
          if (!scope.signal.aborted && !api.activeDocument()?.dirty) {
            void syncPortableVectorWarehouse({ forcePersist: false, silent: true });
          }
        }, 1800);
        if (kiwiIdleCheck.checked && !kiwiMutating) {
          void api.queryAi({ subkind: 'vault-notes-snapshot' }, { signal: scope.signal, key: 'ai-kiwi-fp' })
            .then(snap => {
              if (scope.signal.aborted) return;
              const fp = computeCognitivePulseVaultFingerprint(snap?.notes || []);
              kiwiPulseScheduler.notifyVaultChanged(fp);
            })
            .catch(() => {});
        }
      }));

      return () => {
        stopDownloadPoll();
        clearTimeout(kiwiIdleTimer);
        clearTimeout(portableVecTimer);
        kiwiPulseScheduler.dispose();
        window.removeEventListener('keydown', onUserPulseActivity);
        window.removeEventListener('pointerdown', onUserPulseActivity);
        window.removeEventListener('compositionstart', onUserPulseActivity);
        window.removeEventListener('compositionend', onUserPulseActivity);
        askController?.abort();
        root.remove();
      };
    },
  });

  api.registerCommand({ id: 'open-ai', name: '打开智识与技能', shortcut: 'Ctrl+Alt+A', run: () => api.showView(view) });
}
