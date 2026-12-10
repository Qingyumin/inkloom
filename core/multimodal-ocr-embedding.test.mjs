import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMBEDDING_INDEX_MODELS,
  reconstructMarkdownFromOcrBoxes,
  parseMultimodalOcrDocument,
  buildSampleScannedOcrBytes,
  computeModelEmbeddingVector,
  checkEmbeddingIndexMigration,
  buildPersistentEmbeddingIndex,
  buildPersistentEmbeddingIndexAsync,
} from './multimodal-ocr-embedding.mjs';

test('MAJOR-200 & REMED-350 parseMultimodalOcrDocument reconstructs Markdown tables from native optical OCR boxes and vector SVG while honestly reporting fallback without native OCR', () => {
  const svgBytes = buildSampleScannedOcrBytes('svg', '产线视觉检测与双链溯源长图');
  const parsedSvg = parseMultimodalOcrDocument({
    name: '产线视觉检测与双链溯源长图.svg',
    relativePath: 'raw/产线视觉检测与双链溯源长图.svg',
    bytes: svgBytes,
  });
  assert.equal(parsedSvg.ocrEngine, 'svg-vector-text-layer');
  assert.equal(parsedSvg.extractionMode, 'vector-text-layer');
  assert.ok(parsedSvg.ocrBoxCount >= 8);
  assert.equal(parsedSvg.tables.length, 1);
  assert.ok(parsedSvg.markdown.includes('| 工序模块 | 直通良率 | 知识库关联节点 |'));
  assert.ok(parsedSvg.markdown.includes('99.4%'));

  // Without native OCR boxes, a binary PNG honestly reports fallback instead of faking OCR
  const fallbackPng = parseMultimodalOcrDocument({
    name: '扫描版排产规范.png',
    relativePath: 'raw/扫描版排产规范.png',
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  });
  assert.equal(fallbackPng.needsOpticalOcr, true);
  assert.equal(fallbackPng.extractionMode, 'browser-fallback-no-optical-ocr');
  assert.equal(fallbackPng.ocrBoxCount, 0);
  assert.ok(fallbackPng.markdown.includes('Windows.Media.Ocr'));

  // With genuine native Windows.Media.Ocr boxes, reconstructs headings and Markdown tables accurately
  const parsedNativeOcr = parseMultimodalOcrDocument({
    name: '扫描版排产规范.png',
    relativePath: 'raw/扫描版排产规范.png',
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    ocrResult: {
      supported: true,
      engine: 'Windows.Media.Ocr (zh-Hans-CN)',
      boxes: [
        { page: 1, x: 52, y: 42, width: 360, height: 32, text: '一、扫描版排产规范' },
        { page: 1, x: 52, y: 150, width: 112, height: 28, text: '指标名称' },
        { page: 1, x: 490, y: 152, width: 112, height: 28, text: '识别精度' },
        { page: 1, x: 880, y: 149, width: 112, height: 28, text: '关联机制' },
        { page: 1, x: 52, y: 240, width: 168, height: 28, text: '扫描表格还原' },
        { page: 1, x: 490, y: 242, width: 84, height: 28, text: '99.1%' },
        { page: 1, x: 880, y: 239, width: 220, height: 28, text: '自动生成 Markdown 表' },
      ],
    },
  });
  assert.equal(parsedNativeOcr.extractionMode, 'native-optical-ocr');
  assert.equal(parsedNativeOcr.ocrEngine, 'Windows.Media.Ocr (zh-Hans-CN)');
  assert.equal(parsedNativeOcr.tables.length, 1);
  assert.ok(parsedNativeOcr.markdown.includes('| 指标名称 | 识别精度 | 关联机制 |'));
  assert.ok(parsedNativeOcr.markdown.includes('99.1%'));
});

test('MAJOR-200 & REMED-350 persistent embedding index distinguishes honest lexical-hash fallback from async neural embeddings while excluding confidential notes', async () => {
  assert.equal(EMBEDDING_INDEX_MODELS.length, 4);
  const v128 = computeModelEmbeddingVector('双链笔记与知识图谱余弦相似度', 'fnv1a-128d-v1');
  const v256 = computeModelEmbeddingVector('双链笔记与知识图谱余弦相似度', 'lexical-ngram-256d-v1');
  assert.equal(v128.length, 128);
  assert.equal(v256.length, 256);

  // Calling synchronous lexical hash on a neural model ID must throw explicitly (zero fake hashing)
  assert.throws(() => computeModelEmbeddingVector('测试', 'local-gguf-embed-v1'), /真实神经网络/);

  const sampleNotes = [
    { id: 'n1', title: '01-双链笔记', relativePath: 'notes/01.md', source: '# 双链笔记\n\n原子化概念与卡片盒连接。' },
    { id: 'n2', title: '02-知识星图', relativePath: 'notes/02.md', source: '# 知识星图\n\n力导向布局与 PageRank 中心度。' },
    { id: 'n3', title: '03-机密笔记', relativePath: 'notes/03.md', source: '---\nprivacy: confidential\n---\n# 机密\n\n不进入索引。' },
  ];

  const idx128 = buildPersistentEmbeddingIndex(sampleNotes, { modelId: 'fnv1a-128d-v1' });
  assert.equal(idx128.modelId, 'fnv1a-128d-v1');
  assert.equal(idx128.engineKind, 'lexical-hash');
  assert.equal(idx128.dimensions, 128);
  assert.equal(idx128.totalIndexed, 2);
  assert.equal(idx128.rebuiltNotes, 2);
  assert.equal(idx128.reusedNotes, 0);
  assert.equal(idx128.skippedConfidential, 1);

  const idxIncremental = buildPersistentEmbeddingIndex(sampleNotes, {
    modelId: 'fnv1a-128d-v1',
    previousIndex: idx128,
  });
  assert.equal(idxIncremental.migrationReason, 'up-to-date');
  assert.equal(idxIncremental.reusedNotes, 2);
  assert.equal(idxIncremental.rebuiltNotes, 0);

  const migrationCheck = checkEmbeddingIndexMigration(idx128, 'local-gguf-embed-v1');
  assert.equal(migrationCheck.needsRebuild, true);
  assert.equal(migrationCheck.reason, 'model-version-mismatch');

  const idxNeural576 = await buildPersistentEmbeddingIndexAsync(sampleNotes, {
    modelId: 'local-gguf-embed-v1',
    previousIndex: idx128,
    vaultScope: 'unit-test-scope',
    embedTransport: async ({ inputs }) => ({
      vectors: inputs.map((_, i) => Array.from({ length: 576 }, (__, d) => (d === i ? 0.9 : 0.01))),
    }),
  });
  assert.equal(idxNeural576.modelId, 'local-gguf-embed-v1');
  assert.equal(idxNeural576.engineKind, 'neural-embedding');
  assert.equal(idxNeural576.isNeural, true);
  assert.equal(idxNeural576.dimensions, 576);
  assert.equal(idxNeural576.migrationReason, 'model-version-mismatch');
  assert.equal(idxNeural576.rebuiltNotes, 2);
  assert.equal(idxNeural576.reusedNotes, 0);
  assert.equal(idxNeural576.skippedConfidential, 1);
});
