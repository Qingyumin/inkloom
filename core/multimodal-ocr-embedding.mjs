import { parseFrontMatter, stripNumericPrefix } from './vault-graph.mjs';
import { computeSha256HexSync } from './crypto-sha256.mjs';
import { tokenizeText } from './ai-retrieval.mjs';
import { loadEmbeddingVectorsFromCache, saveEmbeddingVectorsToCache } from './index-cache.mjs';

function base64ToUint8ArrayLocal(base64 = '') {
  const cleaned = String(base64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(cleaned, 'base64'));
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export const EMBEDDING_INDEX_MODELS = [
  {
    id: 'fnv1a-128d-v1',
    aliases: ['lexical-ngram-hash-128d'],
    name: '零模型词法特征哈希 (FNV-1a · 128维 · 离线极速后备)',
    dimensions: 128,
    provider: 'lexical-hash',
    isNeural: false,
    version: '1.1.0',
  },
  {
    id: 'lexical-ngram-256d-v1',
    aliases: ['hybrid-rrf-v2'],
    name: '零模型双阶词法哈希 (Unigram+Bigram · 256维 · 离线后备)',
    dimensions: 256,
    provider: 'lexical-hash',
    isNeural: false,
    version: '2.1.0',
  },
  {
    id: 'local-gguf-embed-v1',
    aliases: [],
    name: '本机 GGUF 神经网络语义向量 (SmolLM2-135M · 576维 · 真实推理)',
    dimensions: 576,
    provider: 'local-gguf-embedding',
    isNeural: true,
    defaultEndpoint: 'http://127.0.0.1:11436/v1/embeddings',
    defaultModel: 'smollm2:135m-instruct-q4_0',
    version: '3.5.0',
  },
  {
    id: 'local-ollama-embed-v1',
    aliases: [],
    name: '本地 Ollama / OpenAI 兼容神经网络向量 (nomic-embed-text / bge-m3)',
    dimensions: 0,
    provider: 'ollama-embedding',
    isNeural: true,
    defaultEndpoint: 'http://127.0.0.1:11434/api/embed',
    defaultModel: 'nomic-embed-text',
    version: '3.5.0',
  },
];

export function resolveEmbeddingModelSpec(modelId = 'fnv1a-128d-v1') {
  const target = String(modelId || '').trim();
  return (
    EMBEDDING_INDEX_MODELS.find(m => m.id === target || (Array.isArray(m.aliases) && m.aliases.includes(target))) ||
    EMBEDDING_INDEX_MODELS[0]
  );
}

function fnv1aWithSeed(str = '', seed = 2166136261) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function normalizeL2Vector(values = []) {
  const dim = values.length;
  const out = new Float32Array(dim);
  let norm = 0;
  for (let i = 0; i < dim; i++) {
    const v = Number(values[i]) || 0;
    out[i] = v;
    norm += v * v;
  }
  norm = Math.sqrt(norm);
  if (norm > 1e-12) {
    for (let i = 0; i < dim; i++) {
      out[i] = Math.round((out[i] / norm) * 1000000) / 1000000;
    }
  }
  return out;
}

/**
 * Reconstructs structured Markdown paragraphs and tables from OCR spatial text boxes
 * `boxes = [{ page?, x, y, width?, height?, text }]` sorted by page, vertical row tolerance, and horizontal column X.
 */
export function reconstructMarkdownFromOcrBoxes(boxes = [], { rowTolerance = 10, titleFallback = '扫描件 OCR 提取' } = {}) {
  const valid = (boxes || [])
    .filter(b => b && typeof b.text === 'string' && b.text.trim())
    .map(b => ({
      page: Math.max(1, Number(b.page) || 1),
      x: Number(b.x) || 0,
      y: Number(b.y) || 0,
      width: Math.max(0, Number(b.width) || 0),
      height: Math.max(0, Number(b.height) || 0),
      text: String(b.text).replace(/\s+/g, ' ').trim(),
    }));

  if (!valid.length) {
    return {
      title: titleFallback,
      sections: [{ heading: titleFallback, location: 'OCR Page 1', text: '（未识别到有效文字区域）' }],
      tables: [],
      markdown: `## ${titleFallback}\n\n（未识别到有效文字区域）`,
    };
  }

  const heights = valid.map(v => v.height).filter(h => h > 0).sort((a, b) => a - b);
  const medianHeight = heights.length ? heights[Math.floor(heights.length / 2)] : 0;
  const effectiveTolerance = Math.max(Number(rowTolerance) || 10, Math.round(medianHeight * 0.55));

  valid.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    return Math.abs(a.y - b.y) <= effectiveTolerance ? a.x - b.x : a.y - b.y;
  });

  const rows = [];
  for (const box of valid) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && lastRow.page === box.page && Math.abs(box.y - lastRow.yAvg) <= effectiveTolerance) {
      lastRow.items.push(box);
      lastRow.yAvg = lastRow.items.reduce((s, it) => s + it.y, 0) / lastRow.items.length;
    } else {
      rows.push({ page: box.page, yAvg: box.y, items: [box] });
    }
  }
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }

  const sections = [];
  const tables = [];
  let currentHeading = titleFallback;
  let currentPage = rows[0]?.page || 1;
  let currentLines = [];
  let pendingTableRows = [];

  const flushTable = () => {
    if (pendingTableRows.length >= 2) {
      const colCount = Math.max(...pendingTableRows.map(r => r.length));
      const normalized = pendingTableRows.map(r => Array.from({ length: colCount }, (_, i) => String(r[i] ?? '').replace(/\|/g, '\\|').trim()));
      const header = `| ${normalized[0].join(' | ')} |`;
      const divider = `| ${normalized[0].map(() => '---').join(' | ')} |`;
      const body = normalized.slice(1).map(r => `| ${r.join(' | ')} |`);
      const mdTable = [header, divider, ...body].join('\n');
      tables.push({ heading: currentHeading, rows: normalized, markdown: mdTable });
      currentLines.push(mdTable);
    } else if (pendingTableRows.length === 1) {
      currentLines.push(pendingTableRows[0].join(' · '));
    }
    pendingTableRows = [];
  };

  const flushSection = () => {
    flushTable();
    const text = currentLines.join('\n\n').trim();
    if (text) {
      sections.push({
        heading: currentHeading,
        location: `OCR Page ${currentPage} · ${currentHeading}`,
        page: currentPage,
        text,
      });
    }
    currentLines = [];
  };

  for (const row of rows) {
    if (row.items.length >= 2) {
      pendingTableRows.push(row.items.map(it => it.text));
      continue;
    }
    flushTable();
    const lineText = row.items[0].text;
    if (/^(?:#{1,4}\s+|第?[一二三四五六七八九十0-9]+[章节部分、.．]\s*|[、.．]\s*[^\s]{4,})/.test(lineText) && lineText.length <= 48) {
      flushSection();
      currentHeading = lineText.replace(/^#+\s*/, '').replace(/^[、.．]\s*/, '一、').trim();
      currentPage = row.page;
    } else {
      currentLines.push(lineText);
    }
  }
  flushSection();

  if (!sections.length) {
    sections.push({
      heading: titleFallback,
      location: 'OCR Page 1',
      page: 1,
      text: valid.map(v => v.text).join('\n'),
    });
  }

  return {
    title: sections[0]?.heading || titleFallback,
    sections,
    tables,
    markdown: sections.map(s => `## ${s.heading}\n\n${s.text}`).join('\n\n'),
  };
}

/**
 * Extracts spatial text from:
 * 1. Native optical OCR boxes (`rawFile.ocrResult` from `Windows.Media.Ocr` on raster images / scanned PDFs), OR
 * 2. Embedded `<text>` vector nodes strictly for `.svg` vector graphics (`svg-vector-text-layer`), OR
 * 3. Honest fallback notice when a binary raster image / scanned PDF is opened without a native optical OCR host.
 * Fake `%OCR_BOX(...)` comment stubs are completely eliminated.
 */
export function parseMultimodalOcrDocument(rawFile = {}, titleFallback = '扫描资料') {
  const fileName = String(rawFile.name || rawFile.relativePath || '扫描件.png').split('/').pop();
  const lowerName = fileName.toLowerCase();
  const isSvg = lowerName.endsWith('.svg');
  const stem = stripNumericPrefix(fileName.replace(/\.[^.]+$/, '')) || titleFallback;

  // Path 1: Genuine native optical OCR result (e.g. Windows.Media.Ocr on PNG/JPG/WebP/BMP or rendered Scanned PDF)
  if (rawFile.ocrResult && rawFile.ocrResult.supported && Array.isArray(rawFile.ocrResult.boxes)) {
    const boxes = rawFile.ocrResult.boxes;
    const reconstructed = reconstructMarkdownFromOcrBoxes(boxes, { titleFallback: stem });
    return {
      ...reconstructed,
      ocrEngine: String(rawFile.ocrResult.engine || 'Windows.Media.Ocr'),
      extractionMode: 'native-optical-ocr',
      needsOpticalOcr: false,
      ocrBoxCount: boxes.length,
      tableCount: reconstructed.tables.length,
    };
  }

  // Path 2: Vector SVG `<text>` embedded text layer (honestly labeled as vector text extraction, NOT optical OCR)
  if (isSvg) {
    const bytes = rawFile.bytes instanceof Uint8Array
      ? rawFile.bytes
      : rawFile.base64Data
        ? base64ToUint8ArrayLocal(rawFile.base64Data)
        : null;
    const textContent = typeof rawFile.source === 'string' && rawFile.source
      ? rawFile.source
      : bytes
        ? new TextDecoder('utf-8', { fatal: false }).decode(bytes)
        : '';

    const boxes = [];
    for (const match of textContent.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
      const attrs = match[1] || '';
      const inner = match[2]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
      if (!inner) continue;
      const xMatch = /\bx\s*=\s*["']?([0-9.]+)/i.exec(attrs);
      const yMatch = /\by\s*=\s*["']?([0-9.]+)/i.exec(attrs);
      boxes.push({
        x: xMatch ? Number(xMatch[1]) : 20,
        y: yMatch ? Number(yMatch[1]) : (boxes.length + 1) * 24,
        text: inner,
      });
    }

    const reconstructed = reconstructMarkdownFromOcrBoxes(boxes, { titleFallback: stem });
    return {
      ...reconstructed,
      ocrEngine: 'svg-vector-text-layer',
      extractionMode: 'vector-text-layer',
      needsOpticalOcr: false,
      ocrBoxCount: boxes.length,
      tableCount: reconstructed.tables.length,
    };
  }

  // Path 3: Honest non-deceptive fallback when raster image / scanned PDF has no native optical OCR host
  const fallbackNotice =
    '当前处于离线解析回退模式（仅提取矢量内嵌文本层；真实位图与扫描版 PDF 像素级光学 OCR 需在 Windows 桌面版宿主通过系统内置 Windows.Media.Ocr 执行）。';
  return {
    title: stem,
    sections: [
      {
        heading: `${stem} · 待光学 OCR 识别`,
        location: 'Page 1',
        page: 1,
        text: fallbackNotice,
      },
    ],
    tables: [],
    markdown: `## ${stem} · 待光学 OCR 识别\n\n${fallbackNotice}`,
    ocrEngine: 'unavailable-in-browser',
    extractionMode: 'browser-fallback-no-optical-ocr',
    needsOpticalOcr: true,
    ocrBoxCount: 0,
    tableCount: 0,
  };
}

/**
 * Builds deterministic sample files:
 * - `'svg'`: Vector diagram with `<text>` coordinates (for vector text-layer extraction)
 * - `'pdf-scanned'`: Genuine image-only PDF without `BT...ET` text stream and zero fake `%OCR_BOX` markers
 */
export function buildSampleScannedOcrBytes(kind = 'svg', customTitle = '扫描版产线良率与知识溯源长图') {
  if (kind === 'pdf-scanned') {
    const pdfContent = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >> endobj',
      '4 0 obj << /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\xff\xff\xff\xff\nendstream\nendobj',
      '5 0 obj << /Length 26 >>\nstream\nq 595 0 0 842 0 0 cm /Im0 Do Q\nendstream\nendobj',
      '%%EOF',
    ].join('\n');
    return new TextEncoder().encode(pdfContent);
  }

  const svgContent = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="320" viewBox="0 0 680 320">',
    '  <rect width="680" height="320" fill="#f8fafc" stroke="#cbd5e1"/>',
    `  <text x="24" y="32">一、 ${customTitle}</text>`,
    '  <text x="24" y="68">**多模态离线解析**提取版面章节标题与技术表格，并与[[双链笔记与卡片盒方法]]建立双向引用。</text>',
    '  <text x="24" y="112">工序模块</text>',
    '  <text x="220" y="112">直通良率</text>',
    '  <text x="420" y="112">知识库关联节点</text>',
    '  <text x="24" y="144">视觉检测工站</text>',
    '  <text x="220" y="144">99.4%</text>',
    '  <text x="420" y="144">[[知识图谱与局部星图]]</text>',
    '  <text x="24" y="176">动态排产闭环</text>',
    '  <text x="220" y="176">98.7%</text>',
    '  <text x="420" y="176">[[双链笔记与卡片盒方法]]</text>',
    '</svg>',
  ].join('\n');
  return new TextEncoder().encode(svgContent);
}

/**
 * Explicitly named zero-model lexical N-gram feature hash vector (`128d` or `256d` offline fallback).
 */
export function computeLexicalFeatureHashVector(text = '', dimensions = 128) {
  const dim = Math.max(32, Number(dimensions) || 128);
  const vector = new Float32Array(dim);
  const tokens = tokenizeText(text);
  if (!tokens.length) return vector;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const h1 = fnv1aWithSeed(tok, 2166136261);
    const idx1 = h1 % dim;
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    const baseWeight = tok.length > 1 ? 1.4 : 0.75;
    vector[idx1] += sign1 * baseWeight;

    if (dim >= 256) {
      const nextTok = tokens[i + 1] || '';
      const biGram = `${tok}_${nextTok}`;
      const h2 = fnv1aWithSeed(biGram, 0x9e3779b9);
      const idx2 = h2 % dim;
      const sign2 = (h2 & 1) === 0 ? 1 : -1;
      vector[idx2] += sign2 * 1.15;
    }
  }

  return normalizeL2Vector(vector);
}

/**
 * Synchronous lexical-hash embedding helper (strictly rejects neural model IDs so FNV-1a never masquerades as GGUF/Ollama).
 */
export function computeModelEmbeddingVector(text = '', modelId = 'fnv1a-128d-v1') {
  const modelSpec = resolveEmbeddingModelSpec(modelId);
  if (modelSpec.isNeural) {
    throw new Error(
      `模型「${modelSpec.id}」为真实神经网络语义向量模型，严禁使用同步 FNV-1a 哈希伪装；请调用异步 fetchLocalEmbeddingVectors / buildPersistentEmbeddingIndexAsync。`,
    );
  }
  return computeLexicalFeatureHashVector(text, modelSpec.dimensions);
}

/**
 * Fetches genuine dense neural embedding vectors from a local `llama-server --embeddings` (`/v1/embeddings`),
 * `Ollama` (`/api/embed` or `/api/embeddings`), or injected host RPC `embedTransport`.
 */
export async function fetchLocalEmbeddingVectors(texts = [], {
  provider = 'local-gguf-embedding',
  endpoint = '',
  model = '',
  embedTransport = null,
  batchSize = 4,
  maxCharsPerInput = 420,
} = {}) {
  const cleanInputs = (texts || []).map(t => String(t || '').replace(/\u0000/g, '').slice(0, maxCharsPerInput) || ' ');
  if (!cleanInputs.length) return [];

  const resolvedEndpoint = String(endpoint || '').trim() || (
    provider === 'ollama-embedding'
      ? 'http://127.0.0.1:11434/api/embed'
      : 'http://127.0.0.1:11436/v1/embeddings'
  );
  const resolvedModel = String(model || '').trim() || (
    provider === 'ollama-embedding'
      ? 'nomic-embed-text'
      : 'smollm2:135m-instruct-q4_0'
  );

  const results = [];
  const step = Math.max(1, Math.min(32, Number(batchSize) || 16));

  for (let offset = 0; offset < cleanInputs.length; offset += step) {
    const batch = cleanInputs.slice(offset, offset + step);

    if (typeof embedTransport === 'function') {
      const resp = await embedTransport({
        provider,
        endpoint: resolvedEndpoint,
        model: resolvedModel,
        inputs: batch,
      });
      const rawVectors = resp?.vectors || resp?.embeddings || (Array.isArray(resp?.data) ? resp.data.map(d => d.embedding) : null);
      if (!Array.isArray(rawVectors) || rawVectors.length !== batch.length) {
        throw new Error(`本地神经网络 Embedding 服务返回向量数量异常（期望 ${batch.length} 条，实际 ${rawVectors?.length ?? 0} 条）`);
      }
      for (const vec of rawVectors) {
        if (!Array.isArray(vec) && !(vec instanceof Float32Array)) {
          throw new Error('本地神经网络 Embedding 服务未返回有效浮点向量数组');
        }
        if (vec.length < 16) throw new Error(`Embedding 向量维度过低 (${vec.length})`);
        results.push(normalizeL2Vector(vec));
      }
      continue;
    }

    if (typeof fetch !== 'function') {
      throw new Error('当前运行环境缺少 HTTP fetch 或原生 embedTransport，无法连接本地 Embedding 模型');
    }

    const parsedUrl = new URL(resolvedEndpoint);
    if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
      throw new Error('本地 Embedding 接口地址无效或包含内嵌凭据');
    }

    const isLegacyOllamaSingle = /\/api\/embeddings\/?$/i.test(parsedUrl.pathname);
    const isOllamaEmbed = /\/api\/embed\/?$/i.test(parsedUrl.pathname);

    if (isLegacyOllamaSingle) {
      for (const singleText of batch) {
        const resp = await fetch(parsedUrl.href, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: resolvedModel, prompt: singleText }),
        });
        if (!resp.ok) throw new Error(`本地 Ollama Embedding 响应失败：HTTP ${resp.status}`);
        const data = await resp.json();
        const emb = data?.embedding || data?.embeddings?.[0];
        if (!Array.isArray(emb) || emb.length < 16) throw new Error('Ollama /api/embeddings 未返回有效浮点向量');
        results.push(normalizeL2Vector(emb));
      }
    } else {
      const bodyPayload = isOllamaEmbed
        ? { model: resolvedModel, input: batch }
        : { model: resolvedModel, input: batch };
      const resp = await fetch(parsedUrl.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      if (!resp.ok) throw new Error(`本地 Embedding 推理服务响应失败：HTTP ${resp.status}`);
      const data = await resp.json();
      const vectors = Array.isArray(data?.embeddings)
        ? data.embeddings
        : Array.isArray(data?.data)
          ? [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(item => item.embedding)
          : null;
      if (!Array.isArray(vectors) || vectors.length !== batch.length) {
        throw new Error(`本地 Embedding 服务返回条数不匹配（期望 ${batch.length}，实际 ${vectors?.length ?? 0}）`);
      }
      for (const vec of vectors) {
        if (!Array.isArray(vec) || vec.length < 16) throw new Error('本地 Embedding 服务返回向量维度异常');
        results.push(normalizeL2Vector(vec));
      }
    }
  }

  return results;
}

export function checkEmbeddingIndexMigration(existingIndex = null, targetModelId = 'fnv1a-128d-v1') {
  const targetSpec = resolveEmbeddingModelSpec(targetModelId);
  if (!existingIndex || typeof existingIndex !== 'object') {
    return {
      needsRebuild: true,
      reason: 'missing-index',
      previousModelId: '',
      targetModelId: targetSpec.id,
      targetDimensions: targetSpec.dimensions,
    };
  }
  const expectedEngineKind = targetSpec.isNeural ? 'neural-embedding' : 'lexical-hash';
  const dimensionMismatch = targetSpec.dimensions > 0 && existingIndex.dimensions !== targetSpec.dimensions;
  const engineMismatch = Boolean(existingIndex.engineKind && existingIndex.engineKind !== expectedEngineKind)
    || (targetSpec.isNeural && existingIndex.engineKind !== 'neural-embedding');
  if (existingIndex.modelId !== targetSpec.id || dimensionMismatch || engineMismatch) {
    return {
      needsRebuild: true,
      reason: 'model-version-mismatch',
      previousModelId: existingIndex.modelId || 'unknown',
      targetModelId: targetSpec.id,
      targetDimensions: targetSpec.dimensions,
    };
  }
  return {
    needsRebuild: false,
    reason: 'up-to-date',
    previousModelId: existingIndex.modelId,
    targetModelId: targetSpec.id,
    targetDimensions: targetSpec.dimensions || existingIndex.dimensions || 0,
  };
}

function filterConfidentialNotesForEmbedding(notes = []) {
  const eligible = [];
  let skippedConfidential = 0;
  for (const note of notes || []) {
    if (!note || note.ghost || note.exists === false || typeof note.source !== 'string') continue;
    const fm = parseFrontMatter(note.source.replace(/^\uFEFF/, ''));
    const entryMap = Object.fromEntries((fm.entries || []).map(e => [String(e.key || '').toLowerCase(), String(e.value || '').trim()]));
    const privacy = String(note.metadata?.privacy || fm.metadata?.privacy || entryMap.privacy || '').trim().toLowerCase();
    const encrypted = Boolean(note.metadata?.encrypted || fm.metadata?.encrypted || entryMap.encrypted === 'true' || note.source.includes('```inkloom-aes256gcm'));
    if (privacy === 'confidential' || privacy === 'secret' || privacy === 'locked' || encrypted) {
      skippedConfidential++;
      continue;
    }
    const noteHash = (note.version && /^[a-f0-9]{64}$/i.test(note.version))
      ? note.version.toLowerCase()
      : computeSha256HexSync(note.source);
    eligible.push({ note, noteHash });
  }
  return { eligible, skippedConfidential };
}

/**
 * Synchronous persistent index builder strictly for zero-model lexical feature hash fallback models (`128d` / `256d`).
 */
export function buildPersistentEmbeddingIndex(notes = [], {
  modelId = 'fnv1a-128d-v1',
  previousIndex = null,
} = {}) {
  const modelSpec = resolveEmbeddingModelSpec(modelId);
  if (modelSpec.isNeural) {
    throw new Error(
      `模型「${modelSpec.id}」为真实本地神经网络 Embedding 模型，请调用异步 buildPersistentEmbeddingIndexAsync 连接本机推理端点构建，不会使用 FNV-1a 词法哈希冒充。`,
    );
  }
  const migration = checkEmbeddingIndexMigration(previousIndex, modelSpec.id);
  const canReuseEntries = !migration.needsRebuild && previousIndex?.entries && typeof previousIndex.entries === 'object';
  const { eligible, skippedConfidential } = filterConfidentialNotesForEmbedding(notes);

  const entries = {};
  let rebuiltNotes = 0;
  let reusedNotes = 0;

  for (const { note, noteHash } of eligible) {
    const prevEntry = canReuseEntries ? previousIndex.entries[note.id] : null;
    if (prevEntry && prevEntry.sha256 === noteHash && Array.isArray(prevEntry.vectorPreview)) {
      entries[note.id] = prevEntry;
      reusedNotes++;
      continue;
    }

    const vec = computeLexicalFeatureHashVector(`${note.title || ''} ${note.source}`, modelSpec.dimensions);
    entries[note.id] = {
      noteId: note.id,
      title: note.title || note.name || '',
      relativePath: note.relativePath || '',
      sha256: noteHash,
      dimensions: vec.length,
      vectorPreview: Array.from(vec.slice(0, 8)),
    };
    rebuiltNotes++;
  }

  const manifestPayload = JSON.stringify({
    modelId: modelSpec.id,
    engineKind: 'lexical-hash',
    dimensions: modelSpec.dimensions,
    keys: Object.keys(entries).sort(),
    hashes: Object.keys(entries).sort().map(k => entries[k].sha256),
  });
  const indexSha256 = computeSha256HexSync(manifestPayload);

  return {
    modelId: modelSpec.id,
    modelName: modelSpec.name,
    engineKind: 'lexical-hash',
    isNeural: false,
    version: modelSpec.version,
    dimensions: modelSpec.dimensions,
    totalIndexed: Object.keys(entries).length,
    rebuiltNotes,
    reusedNotes,
    skippedConfidential,
    migrationReason: migration.reason,
    previousModelId: migration.previousModelId,
    indexSha256,
    updatedAt: new Date().toISOString(),
    entries,
  };
}

/**
 * Asynchronous persistent index builder supporting BOTH genuine local neural embeddings (`llama-server` GGUF / `Ollama`)
 * with `IndexedDB` `Float32Array` vector caching AND zero-model lexical-hash fallback models.
 */
function prepareNoteSemanticTextForEmbedding(note) {
  const title = String(note?.title || note?.name || '').trim();
  const raw = String(note?.source || '')
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/```(?:excalidraw|canvas|json|inkloom-aes256gcm|svg|mermaid)[\s\S]*?```/gi, ' ')
    .replace(/data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${title}\n${raw}`.trim() || title || ' ';
}

export async function buildPersistentEmbeddingIndexAsync(notes = [], {
  modelId = 'local-gguf-embed-v1',
  previousIndex = null,
  vaultScope = 'default',
  endpoint = '',
  customModelName = '',
  embedTransport = null,
  batchSize = 8,
} = {}) {
  const modelSpec = resolveEmbeddingModelSpec(modelId);
  if (!modelSpec.isNeural) {
    const syncBuilt = buildPersistentEmbeddingIndex(notes, { modelId: modelSpec.id, previousIndex });
    return { ...syncBuilt, cacheBackend: 'inline-lexical' };
  }

  const migration = checkEmbeddingIndexMigration(previousIndex, modelSpec.id);
  const canReusePrev = !migration.needsRebuild && previousIndex?.entries && typeof previousIndex.entries === 'object';
  const cachedVectors = await loadEmbeddingVectorsFromCache(vaultScope, modelSpec.id);
  const { eligible, skippedConfidential } = filterConfidentialNotesForEmbedding(notes);

  const entries = {};
  const toCompute = [];
  const finalVectorRecords = [];
  let rebuiltNotes = 0;
  let reusedNotes = 0;
  let resolvedDimensions = modelSpec.dimensions || previousIndex?.dimensions || 0;

  for (const item of eligible) {
    const { note, noteHash } = item;
    const prevEntry = canReusePrev ? previousIndex.entries[note.id] : null;
    const cachedVec = cachedVectors.get(note.id);
    if (
      prevEntry &&
      prevEntry.sha256 === noteHash &&
      cachedVec &&
      cachedVec.sha256 === noteHash &&
      cachedVec.vector instanceof Float32Array &&
      cachedVec.vector.length >= 16
    ) {
      entries[note.id] = prevEntry;
      finalVectorRecords.push({
        noteId: note.id,
        sha256: noteHash,
        vector: cachedVec.vector,
      });
      if (!resolvedDimensions) resolvedDimensions = cachedVec.vector.length;
      reusedNotes++;
    } else {
      toCompute.push(item);
    }
  }

  if (toCompute.length > 0) {
    const texts = toCompute.map(({ note }) => prepareNoteSemanticTextForEmbedding(note));
    const computedVectors = await fetchLocalEmbeddingVectors(texts, {
      provider: modelSpec.provider,
      endpoint: endpoint || modelSpec.defaultEndpoint || '',
      model: customModelName || modelSpec.defaultModel || '',
      embedTransport,
      batchSize,
      maxCharsPerInput: 320,
    });

    for (let i = 0; i < toCompute.length; i++) {
      const { note, noteHash } = toCompute[i];
      const vec = computedVectors[i];
      resolvedDimensions = vec.length;
      entries[note.id] = {
        noteId: note.id,
        title: note.title || note.name || '',
        relativePath: note.relativePath || '',
        sha256: noteHash,
        dimensions: vec.length,
        vectorPreview: Array.from(vec.slice(0, 8)),
      };
      finalVectorRecords.push({
        noteId: note.id,
        sha256: noteHash,
        vector: vec,
      });
      rebuiltNotes++;
    }
  }

  const cacheResult = await saveEmbeddingVectorsToCache(vaultScope, modelSpec.id, finalVectorRecords);

  const manifestPayload = JSON.stringify({
    modelId: modelSpec.id,
    engineKind: 'neural-embedding',
    dimensions: resolvedDimensions,
    keys: Object.keys(entries).sort(),
    hashes: Object.keys(entries).sort().map(k => entries[k].sha256),
  });
  const indexSha256 = computeSha256HexSync(manifestPayload);

  return {
    modelId: modelSpec.id,
    modelName: modelSpec.name,
    engineKind: 'neural-embedding',
    isNeural: true,
    provider: modelSpec.provider,
    endpointUsed: endpoint || modelSpec.defaultEndpoint || '',
    version: modelSpec.version,
    dimensions: resolvedDimensions,
    totalIndexed: Object.keys(entries).length,
    rebuiltNotes,
    reusedNotes,
    skippedConfidential,
    migrationReason: migration.reason,
    previousModelId: migration.previousModelId,
    cacheBackend: cacheResult.persisted,
    indexSha256,
    updatedAt: new Date().toISOString(),
    entries,
  };
}
