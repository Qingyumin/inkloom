import { parseFrontMatter, extractWikiLinks, nonCodeLineRanges, stripNumericPrefix } from './vault-graph.mjs';

const VECTOR_DIM = 128;

export function tokenizeText(text = '') {
  const cleaned = String(text || '').toLocaleLowerCase();
  const tokens = [];
  const words = cleaned.match(/[a-z0-9_]{2,32}/g) || [];
  tokens.push(...words);
  const cjkBlocks = cleaned.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const block of cjkBlocks) {
    for (let i = 0; i < block.length; i++) {
      tokens.push(block[i]);
      if (i + 1 < block.length) tokens.push(block.slice(i, i + 2));
    }
  }
  return tokens;
}

function fnv1aHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function computeEmbedding(text = '') {
  const vector = new Float32Array(VECTOR_DIM);
  const tokens = tokenizeText(text);
  if (!tokens.length) return vector;
  for (const token of tokens) {
    const hash = fnv1aHash(token);
    const idx = hash % VECTOR_DIM;
    const sign = (hash & 1) === 0 ? 1 : -1;
    const weight = token.length > 1 ? 1.35 : 0.75;
    vector[idx] += sign * weight;
  }
  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vector[i] /= norm;
  }
  return vector;
}

export function cosineSimilarity(vecA, vecB) {
  let dot = 0;
  const len = Math.min(vecA.length, vecB.length);
  for (let i = 0; i < len; i++) dot += vecA[i] * vecB[i];
  return dot;
}

export function chunkNoteParagraphs(note, version = '') {
  const source = String(note.source || '');
  const bom = source.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(source.slice(bom));
  const bodyFrom = bom + fm.bodyFrom;
  const lines = source.split('\n');
  let offset = 0;
  const lineOffsets = lines.map(line => { const cur = offset; offset += line.length + 1; return cur; });

  let currentHeading = '';
  const chunks = [];
  let buffer = [];
  let startLine = 1;
  let fromOffset = bodyFrom;

  const flush = endLine => {
    if (!buffer.length) return;
    const rawText = buffer.join('\n').trim();
    buffer = [];
    if (!rawText) return;
    const blockMatch = /(?:^|[ \t])\^([A-Za-z0-9][A-Za-z0-9_-]{0,47})[ \t]*$/m.exec(rawText);
    const blockId = blockMatch ? blockMatch[1] : '';
    const cleanText = rawText.replace(/(?:^|[ \t])\^[A-Za-z0-9][A-Za-z0-9_-]{0,47}[ \t]*$/gm, '').trim();
    if (!cleanText) return;
    const stem = String(note.relativePath || note.name || note.title || '').replace(/\.(md|markdown)$/i, '');
    const anchor = blockId ? `#^${blockId}` : (currentHeading ? `#${currentHeading}` : '');
    const relPath = note.relativePath || note.name || '';
    const lowerRel = relPath.toLowerCase();
    const wikiLayer = lowerRel === 'wiki/index.md'
      ? 'L0-Index'
      : lowerRel.startsWith('wiki/')
        ? 'L1-Wiki'
        : 'L2-Raw';
    chunks.push({
      id: `${note.id}:${startLine}-${endLine}`,
      noteId: note.id,
      title: note.title || note.name || stem,
      relativePath: relPath,
      folder: note.folder || '根目录',
      sourceFile: String(note.metadata?.source_file || ''),
      wikiLayer,
      version: version || note.version || '',
      heading: currentHeading,
      blockId,
      lineFrom: startLine,
      lineTo: endLine,
      from: fromOffset,
      text: cleanText.slice(0, 1600),
      citation: `[[${stem}${anchor}]]`,
    });
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const lineStart = lineOffsets[idx];
    if (lineStart + lines[idx].length < bodyFrom) continue;
    const rawLine = lines[idx].replace(/\r$/, '');
    const trimmedLine = rawLine.trim();
    // Skip pure tutorial navigation bars or default empty note placeholder lines
    if (
      /^[-*_]{3,}$/.test(trimmedLine) ||
      /^>\s*(?:🧭|↩|💡)\s*\*\*(?:章节导航|快速返回|如何使用)/.test(trimmedLine) ||
      /^>\s*↩\s*\[\[00-Inkloom使用方法总目录/.test(trimmedLine) ||
      /^在此输入正文，使用\s*`?\[\[`?\s*可随时关联/.test(trimmedLine) ||
      /^<!--\s*note:.*-->$/.test(trimmedLine)
    ) {
      continue;
    }
    const headingMatch = /^\s*#{1,6}\s+(.+?)\s*$/.exec(rawLine);
    if (headingMatch) {
      flush(idx);
      currentHeading = headingMatch[1].trim();
      startLine = idx + 1;
      fromOffset = lineStart;
      continue;
    }
    if (!trimmedLine) {
      // Only flush on blank line if buffer already has enough substance (>= 140 chars),
      // so short intro sentences stay grouped with their following formula or bullet list
      if (buffer.join('\n').length >= 140) {
        flush(idx);
        startLine = idx + 2;
        fromOffset = lineOffsets[idx + 1] ?? source.length;
      }
      continue;
    }
    if (!buffer.length) {
      startLine = idx + 1;
      fromOffset = lineStart;
    }
    buffer.push(rawLine);
    if (buffer.join('\n').length >= 600) {
      flush(idx + 1);
      startLine = idx + 2;
      fromOffset = lineOffsets[idx + 1] ?? source.length;
    }
  }
  flush(lines.length);
  return chunks;
}

function extractRawPrivacyFrontmatter(note) {
  const source = String(note?.source || '');
  if (!source.startsWith('---') && !source.startsWith('\uFEFF---')) return { privacy: '', aiAccess: '', encrypted: false };
  const bom = source.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(source.slice(bom));
  const entryMap = {};
  if (Array.isArray(fm?.entries)) {
    for (const entry of fm.entries) {
      if (entry?.key) entryMap[String(entry.key).trim().toLowerCase()] = entry.value;
    }
  }
  return {
    privacy: String(fm?.metadata?.privacy || entryMap.privacy || '').trim().toLowerCase(),
    aiAccess: String(fm?.metadata?.aiAccess || entryMap.aiaccess || entryMap.ai_access || '').trim().toLowerCase(),
    privateFlag: entryMap.private === true || String(entryMap.private || '').trim().toLowerCase() === 'true',
    confidentialFlag: entryMap.confidential === true || String(entryMap.confidential || '').trim().toLowerCase() === 'true',
    encrypted: entryMap.encrypted === true || String(entryMap.encrypted || '').trim().toLowerCase() === 'true' || entryMap.inkloomencrypted === true || String(entryMap.inkloomencrypted || '').trim().toLowerCase() === 'true',
  };
}

export function filterNotesByScope(notes, scope = {}) {
  const kind = scope?.kind || 'vault';
  const allowedIds = scope?.allowedNoteIds instanceof Set ? scope.allowedNoteIds : (Array.isArray(scope?.allowedNoteIds) ? new Set(scope.allowedNoteIds) : null);
  return notes.filter(note => {
    if (!note || note.ghost || note.exists === false) return false;
    // PRIV-001: Hard physical exclusion of confidential, aiAccess: private, or AES-256-GCM encrypted notes from AI retrieval
    const fmPriv = extractRawPrivacyFrontmatter(note);
    const rawPrivacy = String(note.metadata?.privacy || fmPriv.privacy || '').trim().toLowerCase();
    const rawAiAccess = String(note.metadata?.aiAccess || fmPriv.aiAccess || '').trim().toLowerCase();
    const isEncrypted = Boolean(
      note.metadata?.encrypted === true ||
      note.metadata?.encrypted === 'true' ||
      note.metadata?.inkloomEncrypted === true ||
      fmPriv.encrypted ||
      String(note.source || '').includes('```inkloom-aes256gcm'),
    );
    if (
      isEncrypted ||
      fmPriv.privateFlag ||
      fmPriv.confidentialFlag ||
      rawPrivacy === 'confidential' ||
      rawPrivacy === 'secret' ||
      rawPrivacy === 'locked' ||
      rawPrivacy === 'private' ||
      rawAiAccess === 'private' ||
      rawAiAccess === 'deny' ||
      rawAiAccess === 'none'
    ) {
      return false;
    }
    if (rawPrivacy === 'local-only' && scope?.provider && !['local-grounded', 'local-gguf', 'ollama'].includes(String(scope.provider).toLowerCase())) {
      return false;
    }
    if (allowedIds && !allowedIds.has(note.id)) return false;
    if (kind === 'active' || kind === 'selection') return note.id === scope.activeNoteId;
    if (kind === 'folder') return Boolean(scope.folder) && note.folder === scope.folder;
    if (kind === 'project') {
      const proj = note.metadata?.project || note.properties?.find?.(p => p.key === 'project')?.value || (note.metadata?.category === 'project' ? note.id : '');
      return Boolean(scope.projectId) && proj === scope.projectId;
    }
    if (kind === 'manuscript') {
      const ms = note.metadata?.manuscript || note.properties?.find?.(p => p.key === 'manuscript')?.value || (note.metadata?.category === 'manuscript' ? note.id : '');
      return Boolean(scope.manuscriptId) && ms === scope.manuscriptId;
    }
    return true;
  });
}

export function computeCrossRerankScore(queryTokens = [], chunkTokens = [], chunkText = '', lowerQuery = '') {
  const uniqueQuery = [];
  const seenQ = new Set();
  for (const tok of queryTokens) {
    if (tok && !seenQ.has(tok)) {
      seenQ.add(tok);
      uniqueQuery.push(tok);
    }
  }
  if (!uniqueQuery.length || !chunkTokens.length) return 0;

  const qIndexMap = new Map(uniqueQuery.map((t, idx) => [t, idx]));
  const hitPositions = [];
  const matchedSet = new Set();
  for (let pos = 0; pos < chunkTokens.length; pos++) {
    const tok = chunkTokens[pos];
    if (qIndexMap.has(tok)) {
      hitPositions.push({ pos, qIdx: qIndexMap.get(tok), tok });
      matchedSet.add(tok);
    }
  }
  if (!matchedSet.size) return 0;

  const coverage = matchedSet.size / uniqueQuery.length;
  let proximity = 0.55;
  if (matchedSet.size >= 2) {
    const targetDistinct = Math.min(matchedSet.size, 16);
    const windowCounts = new Map();
    let left = 0;
    let minSpan = Infinity;
    for (let right = 0; right < hitPositions.length; right++) {
      const rTok = hitPositions[right].tok;
      windowCounts.set(rTok, (windowCounts.get(rTok) || 0) + 1);
      while (windowCounts.size >= targetDistinct && left <= right) {
        const span = hitPositions[right].pos - hitPositions[left].pos + 1;
        if (span < minSpan) minSpan = span;
        const lTok = hitPositions[left].tok;
        const nextCount = (windowCounts.get(lTok) || 1) - 1;
        if (nextCount <= 0) windowCounts.delete(lTok);
        else windowCounts.set(lTok, nextCount);
        left += 1;
      }
    }
    if (Number.isFinite(minSpan)) {
      proximity = Math.min(1, targetDistinct / Math.max(targetDistinct, minSpan * 0.65));
    }
  } else if (lowerQuery && String(chunkText || '').toLocaleLowerCase().includes(lowerQuery)) {
    proximity = 1;
  }

  let orderedPairs = 0;
  let totalPairs = 0;
  for (let i = 1; i < Math.min(hitPositions.length, 24); i++) {
    if (hitPositions[i].qIdx === hitPositions[i - 1].qIdx) continue;
    totalPairs += 1;
    if (hitPositions[i].qIdx > hitPositions[i - 1].qIdx && hitPositions[i].pos - hitPositions[i - 1].pos <= 18) {
      orderedPairs += 1;
    }
  }
  const orderRatio = totalPairs > 0 ? orderedPairs / totalPairs : (coverage >= 0.8 ? 0.5 : 0);
  const hasStructuredAnchor = /\[\[[^\]]+\]\]/.test(chunkText) ? 0.14 : 0;

  const raw = 1.15 * coverage * (0.45 + 0.55 * proximity) + 0.32 * orderRatio + hasStructuredAnchor;
  return Math.round(Math.min(2.2, raw) * 1000) / 1000;
}

export function buildVaultGraphAdjacency(allowedNotes = []) {
  const byKey = new Map();
  const byId = new Map();
  const registerKey = (raw, id) => {
    const key = String(raw || '').trim().toLocaleLowerCase();
    if (key && !byKey.has(key)) byKey.set(key, id);
  };
  for (const note of allowedNotes) {
    if (!note?.id) continue;
    byId.set(note.id, note);
    const relStem = String(note.relativePath || note.name || '').replace(/\.(md|markdown)$/i, '');
    const baseStem = relStem.split('/').pop() || '';
    registerKey(note.title, note.id);
    registerKey(stripNumericPrefix(note.title || ''), note.id);
    registerKey(note.stem, note.id);
    registerKey(stripNumericPrefix(note.stem || ''), note.id);
    registerKey(relStem, note.id);
    registerKey(baseStem, note.id);
    registerKey(stripNumericPrefix(baseStem), note.id);
  }

  const neighbors = new Map();
  for (const id of byId.keys()) neighbors.set(id, new Set());

  for (const note of allowedNotes) {
    const source = String(note.source || '');
    const bom = source.startsWith('\uFEFF') ? 1 : 0;
    const bodyFrom = Number.isInteger(note.bodyFrom) ? note.bodyFrom : (bom + parseFrontMatter(source.slice(bom)).bodyFrom);
    for (const link of extractWikiLinks(source, bodyFrom)) {
      const targetRaw = String(link.target || '').split('#')[0].trim();
      if (!targetRaw) continue;
      const targetId = byKey.get(targetRaw.toLocaleLowerCase()) || byKey.get(stripNumericPrefix(targetRaw).toLocaleLowerCase());
      if (targetId && targetId !== note.id) {
        neighbors.get(note.id)?.add(targetId);
        neighbors.get(targetId)?.add(note.id);
      }
    }
  }
  return { byId, neighbors };
}

export function searchVaultContext(notes, {
  query = '',
  scope = { kind: 'vault' },
  mode = 'hybrid',
  expandLinks = true,
  maxGraphHops = 2,
  limit = 8,
  versions = new Map(),
  externalVectorMap = null,
  queryVector = null,
} = {}) {
  const trimmedQuery = String(query || '').trim();
  const scopedNotes = filterNotesByScope(notes, scope);
  if (!scopedNotes.length || !trimmedQuery) {
    return {
      chunks: [],
      scopedNotes: scopedNotes.map(n => ({ id: n.id, title: n.title, relativePath: n.relativePath, version: versions.get(n.id) || n.version || '' })),
      totalChunks: 0,
      retrievalStats: { seedNoteCount: 0, graphExpandedNoteCount: 0, graphExpandedChunkCount: 0, rerankedCount: 0 },
    };
  }

  // Allowed universe enforces PRIV-001 + allowedNoteIds even across 1-hop / 2-hop graph traversal
  const allowedUniverse = scope?.kind === 'vault'
    ? scopedNotes
    : filterNotesByScope(notes, { kind: 'vault', provider: scope?.provider, allowedNoteIds: scope?.allowedNoteIds });
  const { byId, neighbors } = buildVaultGraphAdjacency(allowedUniverse);

  const candidateNotes = [...scopedNotes];
  const candidateIds = new Set(scopedNotes.map(n => n.id));
  const primaryIds = new Set(scopedNotes.map(n => n.id));
  const hopLimit = expandLinks && mode !== 'lexical' ? Math.max(0, Math.min(2, Number(maxGraphHops) || 2)) : 0;

  if (hopLimit >= 1 && scope?.kind !== 'vault') {
    let frontier = [...scopedNotes.map(n => n.id)];
    for (let hop = 1; hop <= hopLimit; hop++) {
      const nextFrontier = [];
      for (const nid of frontier) {
        for (const nbId of (neighbors.get(nid) || [])) {
          if (!candidateIds.has(nbId) && byId.has(nbId)) {
            candidateIds.add(nbId);
            candidateNotes.push(byId.get(nbId));
            nextFrontier.push(nbId);
          }
        }
      }
      frontier = nextFrontier;
      if (!frontier.length) break;
    }
  }

  const allChunks = [];
  for (const note of candidateNotes) {
    if (scope.kind === 'selection' && note.id === scope.activeNoteId && typeof scope.selectionText === 'string' && scope.selectionText.trim()) {
      const stem = String(note.relativePath || note.name || note.title || '').replace(/\.(md|markdown)$/i, '');
      allChunks.push({
        id: `${note.id}:selection`,
        noteId: note.id,
        title: note.title || note.name || stem,
        relativePath: note.relativePath || note.name || '',
        folder: note.folder || '根目录',
        version: versions.get(note.id) || note.version || '',
        heading: '当前选区',
        blockId: '',
        lineFrom: 1,
        lineTo: 1,
        from: 0,
        text: scope.selectionText.trim().slice(0, 2000),
        citation: `[[${stem}]]`,
        isPrimaryScope: true,
      });
      continue;
    }
    for (const chunk of chunkNoteParagraphs(note, versions.get(note.id) || note.version || '')) {
      allChunks.push({ ...chunk, isPrimaryScope: primaryIds.has(note.id) });
    }
  }

  const queryTokens = tokenizeText(trimmedQuery);
  const queryHashVec = mode === 'lexical' ? null : computeEmbedding(trimmedQuery);
  const queryExternalVec = mode === 'lexical' || !queryVector
    ? null
    : (queryVector instanceof Float32Array ? queryVector : Float32Array.from(queryVector));
  const extVecLookup = externalVectorMap instanceof Map ? externalVectorMap : null;
  const docFreq = new Map();
  const chunkTokensList = allChunks.map(chunk => {
    const toks = tokenizeText(chunk.title + ' ' + chunk.heading + ' ' + chunk.text);
    for (const unique of new Set(toks)) docFreq.set(unique, (docFreq.get(unique) || 0) + 1);
    return toks;
  });
  const avgLen = chunkTokensList.reduce((sum, list) => sum + list.length, 0) / Math.max(1, chunkTokensList.length);
  const lowerQuery = trimmedQuery.toLocaleLowerCase();

  // Pass 1: Base BM25 + Local / Portable SQLite Vector Cosine + Cross-Proximity Rerank Score
  const baseScored = allChunks.map((chunk, index) => {
    const tokens = chunkTokensList[index];
    const counts = new Map();
    for (const tok of tokens) counts.set(tok, (counts.get(tok) || 0) + 1);
    let bm25 = 0;
    for (const qTok of queryTokens) {
      const tf = counts.get(qTok) || 0;
      if (!tf) continue;
      const df = docFreq.get(qTok) || 1;
      const idf = Math.log(1 + (allChunks.length - df + 0.5) / (df + 0.5));
      const normTf = (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (tokens.length / Math.max(1, avgLen))));
      bm25 += idf * normTf;
    }
    const exactBoost = (chunk.text.toLocaleLowerCase().includes(lowerQuery) ? 3.5 : 0)
      + (chunk.title.toLocaleLowerCase().includes(lowerQuery) ? 2.5 : 0)
      + (chunk.heading.toLocaleLowerCase().includes(lowerQuery) ? 1.8 : 0);
    const lexicalScore = bm25 + exactBoost;
    const hashVectorScore = queryHashVec
      ? Math.max(0, cosineSimilarity(queryHashVec, computeEmbedding(chunk.title + ' ' + chunk.heading + ' ' + chunk.text)))
      : 0;
    let externalVectorScore = 0;
    if (extVecLookup) {
      const relKey = String(chunk.relativePath || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').toLocaleLowerCase();
      const noteVec = extVecLookup.get(chunk.noteId) || extVecLookup.get(relKey);
      if (noteVec && noteVec.length >= 8) {
        const compatibleQueryVec = queryExternalVec && queryExternalVec.length === noteVec.length
          ? queryExternalVec
          : (queryHashVec && queryHashVec.length === noteVec.length ? queryHashVec : null);
        if (compatibleQueryVec) {
          externalVectorScore = Math.max(0, cosineSimilarity(compatibleQueryVec, noteVec));
        }
      }
    }
    const vectorScore = Math.max(hashVectorScore, externalVectorScore);
    const rerankScore = mode === 'lexical'
      ? 0
      : computeCrossRerankScore(queryTokens, tokens, chunk.title + ' ' + chunk.heading + ' ' + chunk.text, lowerQuery);
    const scopeFactor = chunk.isPrimaryScope ? 1 : 0.84;
    const wikiFactor = mode === 'wiki-first'
      ? (chunk.wikiLayer === 'L0-Index' ? 1.28 : chunk.wikiLayer === 'L1-Wiki' ? 1.22 : 1.0)
      : (chunk.wikiLayer === 'L1-Wiki' ? 1.06 : 1.0);
    const baseTotal = mode === 'lexical'
      ? lexicalScore * scopeFactor
      : (lexicalScore * 0.72 + (lexicalScore > 0 || vectorScore >= 0.28 ? vectorScore * 3.2 : 0) + (lexicalScore > 0 ? rerankScore * 0.85 : 0)) * scopeFactor * wikiFactor;
    return {
      ...chunk,
      lexicalScore: Math.round(lexicalScore * 1000) / 1000,
      vectorScore: Math.round(vectorScore * 1000) / 1000,
      rerankScore,
      baseTotal,
    };
  });

  // Pass 2 (ALGO-010): 2-Hop Damped Bidirectional Graph Spreading Activation from Top Seed Notes
  const seedEnergies = new Map();
  for (const item of baseScored) {
    const isSeedHit = item.lexicalScore > 0 || (queryTokens.length >= 3 && item.vectorScore >= 0.38);
    if (!isSeedHit) continue;
    const prev = seedEnergies.get(item.noteId) || 0;
    if (item.baseTotal > prev) seedEnergies.set(item.noteId, item.baseTotal);
  }

  const graphActivation = new Map(); // noteId -> { energy, hop, viaTitle, seedTitle }
  if (hopLimit >= 1 && seedEnergies.size > 0) {
    const topSeeds = [...seedEnergies.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const hop1Queue = [];
    for (const [seedId, seedEnergy] of topSeeds) {
      const seedNote = byId.get(seedId);
      const seedTitle = stripNumericPrefix(seedNote?.title || seedNote?.name || '');
      const deg1 = Math.max(1, neighbors.get(seedId)?.size || 1);
      const damping1 = (mode === 'graph' ? 0.44 : 0.32) / Math.sqrt(deg1);
      for (const nb1 of (neighbors.get(seedId) || [])) {
        if (!candidateIds.has(nb1)) continue;
        const propagated1 = seedEnergy * damping1;
        if (propagated1 < 0.35) continue;
        const existing1 = graphActivation.get(nb1);
        if (!existing1 || propagated1 > existing1.energy) {
          graphActivation.set(nb1, {
            energy: propagated1,
            hop: 1,
            viaTitle: seedTitle,
            seedTitle,
          });
        }
        hop1Queue.push({ nodeId: nb1, seedId, seedEnergy, seedTitle, intermediateTitle: stripNumericPrefix(byId.get(nb1)?.title || byId.get(nb1)?.name || ''), deg1 });
      }
    }

    if (hopLimit >= 2) {
      for (const h1 of hop1Queue) {
        const deg2 = Math.max(1, neighbors.get(h1.nodeId)?.size || 1);
        const damping2 = (mode === 'graph' ? 0.20 : 0.13) / Math.sqrt(h1.deg1 * deg2);
        const propagated2 = h1.seedEnergy * damping2;
        if (propagated2 < 0.28) continue;
        for (const nb2 of (neighbors.get(h1.nodeId) || [])) {
          if (nb2 === h1.seedId || !candidateIds.has(nb2)) continue;
          const existing2 = graphActivation.get(nb2);
          if (!existing2 || (existing2.hop > 1 && propagated2 > existing2.energy)) {
            graphActivation.set(nb2, {
              energy: propagated2,
              hop: 2,
              viaTitle: `${h1.seedTitle} → ${h1.intermediateTitle}`,
              seedTitle: h1.seedTitle,
            });
          }
        }
      }
    }
  }

  // Cap pure graph-bridged chunks (no direct lexical hit) to max 1 best chunk per neighbor note to keep high SNR for small GGUF context windows
  const bestPureBridgeChunkByNote = new Map();
  if (graphActivation.size > 0) {
    for (const item of baseScored) {
      const act = graphActivation.get(item.noteId);
      if (!act) continue;
      const hasDirectHit = item.lexicalScore > 0 || (queryTokens.length >= 3 && item.vectorScore >= 0.38);
      if (hasDirectHit) continue;
      if (/^在此输入正文，使用/.test(item.text.trim())) continue;
      const mentionsSeed = act.seedTitle && item.text.includes(act.seedTitle);
      const isLeadSection = item.lineFrom <= 18;
      const affinity = item.vectorScore * 2.4 + (mentionsSeed ? 0.65 : 0) + (isLeadSection ? 0.28 : 0);
      if (affinity < 0.26) continue;
      const prevBest = bestPureBridgeChunkByNote.get(item.noteId);
      if (!prevBest || affinity > prevBest.affinity) {
        bestPureBridgeChunkByNote.set(item.noteId, { id: item.id, affinity });
      }
    }
  }

  const expandedNoteIds = new Set();
  let graphExpandedChunkCount = 0;

  const scored = baseScored.map(item => {
    const act = graphActivation.get(item.noteId);
    const hasDirectHit = mode === 'lexical'
      ? item.lexicalScore > 0
      : (item.lexicalScore > 0 || (queryTokens.length >= 3 && item.vectorScore >= 0.38));
    let graphScore = 0;
    let graphHop = 0;
    let graphVia = '';

    if (act && mode !== 'lexical') {
      if (hasDirectHit) {
        // Direct hit reinforced by wikilink proximity to another strong seed note
        if (!seedEnergies.has(item.noteId) || act.energy * 0.45 > 0.2) {
          graphScore = Math.min(2.4, act.energy * 0.35);
          graphHop = act.hop;
          graphVia = act.viaTitle;
        }
      } else {
        const bestBridge = bestPureBridgeChunkByNote.get(item.noteId);
        if (bestBridge && bestBridge.id === item.id) {
          graphScore = Math.min(2.2, act.energy * (0.55 + Math.min(0.45, bestBridge.affinity * 0.35)));
          graphHop = act.hop;
          graphVia = act.viaTitle;
          expandedNoteIds.add(item.noteId);
          graphExpandedChunkCount += 1;
        }
      }
    }

    const finalScore = item.baseTotal + graphScore;
    return {
      ...item,
      graphScore: Math.round(graphScore * 1000) / 1000,
      graphHop,
      graphVia,
      score: Math.round(finalScore * 1000) / 1000,
    };
  }).filter(item => {
    if (mode === 'lexical') return item.lexicalScore > 0;
    return item.lexicalScore > 0 || (queryTokens.length >= 3 && item.vectorScore >= 0.38) || item.graphScore > 0;
  });

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh-CN') || a.lineFrom - b.lineFrom);
  const maxResults = Math.min(20, Math.max(1, Number(limit) || 8));
  const finalChunks = scored.slice(0, maxResults);

  return {
    chunks: finalChunks,
    scopedNotes: scopedNotes.map(n => ({ id: n.id, title: n.title, relativePath: n.relativePath, version: versions.get(n.id) || n.version || '' })),
    totalChunks: allChunks.length,
    retrievalStats: {
      seedNoteCount: seedEnergies.size,
      graphExpandedNoteCount: expandedNoteIds.size,
      graphExpandedChunkCount: finalChunks.filter(c => c.graphScore > 0 && c.lexicalScore === 0).length,
      rerankedCount: finalChunks.filter(c => c.rerankScore > 0).length,
    },
  };
}
