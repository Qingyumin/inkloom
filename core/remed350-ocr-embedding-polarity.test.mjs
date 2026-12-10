import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  parseMultimodalOcrDocument,
  buildSampleScannedOcrBytes,
  fetchLocalEmbeddingVectors,
  buildPersistentEmbeddingIndex,
  buildPersistentEmbeddingIndexAsync,
} from './multimodal-ocr-embedding.mjs';
import { parseRawDocumentFile } from './raw-document-ingestor.mjs';
import {
  computeSentencePolarity,
  analyzePolarityStance,
  computePairwisePolarityContrast,
  analyzePercolationAndTension,
  encryptNoteSourceAesGcm,
} from './karpathy-wiki-chronicle.mjs';
import { cosineSimilarity } from './ai-retrieval.mjs';

test('REMED-350: %OCR_BOX regex stub is completely eliminated and scanned PDFs/PNGs require genuine optical OCR boxes', async () => {
  const fakeInjectedPdf = new TextEncoder().encode([
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '%OCR_BOX(24,20): 伪造的正则OCR文本行',
    '%OCR_BOX(24,60): 伪造列A',
    '%OCR_BOX(200,60): 伪造列B',
    '%%EOF',
  ].join('\n'));

  const parsedPdfWithoutOcr = await parseRawDocumentFile({
    name: '无文本流扫描件.pdf',
    relativePath: 'raw/无文本流扫描件.pdf',
    bytes: fakeInjectedPdf,
  });
  assert.equal(parsedPdfWithoutOcr.needsOpticalOcr, true);
  assert.equal(parsedPdfWithoutOcr.extractionMode, 'pdf-scanned-needs-ocr');
  assert.ok(!parsedPdfWithoutOcr.extractedMarkdown.includes('伪造的正则OCR文本行'));
  assert.equal(parsedPdfWithoutOcr.tables.length, 0);

  const scannedSample = buildSampleScannedOcrBytes('pdf-scanned', '真实扫描页');
  const scannedText = new TextDecoder('utf-8').decode(scannedSample);
  assert.ok(!scannedText.includes('%OCR_BOX'));

  const parsedPdfWithNativeOcr = await parseRawDocumentFile({
    name: '无文本流扫描件.pdf',
    relativePath: 'raw/无文本流扫描件.pdf',
    bytes: scannedSample,
    ocrResult: {
      supported: true,
      engine: 'Windows.Media.Ocr (zh-Hans-CN)',
      pageCount: 2,
      boxes: [
        { page: 1, x: 52, y: 42, width: 320, height: 32, text: '一、产线良率光学识别报告' },
        { page: 1, x: 52, y: 150, width: 120, height: 28, text: '工序模块' },
        { page: 1, x: 490, y: 153, width: 120, height: 28, text: '直通良率' },
        { page: 1, x: 52, y: 240, width: 168, height: 28, text: '视觉检测工站' },
        { page: 1, x: 490, y: 243, width: 92, height: 28, text: '99.4%' },
      ],
    },
  });
  assert.equal(parsedPdfWithNativeOcr.needsOpticalOcr, false);
  assert.equal(parsedPdfWithNativeOcr.extractionMode, 'native-optical-ocr');
  assert.equal(parsedPdfWithNativeOcr.ocrEngine, 'Windows.Media.Ocr (zh-Hans-CN)');
  assert.equal(parsedPdfWithNativeOcr.tables.length, 1);
  assert.ok(parsedPdfWithNativeOcr.extractedMarkdown.includes('| 工序模块 | 直通良率 |'));
  assert.ok(parsedPdfWithNativeOcr.extractedMarkdown.includes('99.4%'));

  // Fake %OCR_BOX inside a PNG comment chunk is also ignored
  const fakePng = new TextEncoder().encode('\x89PNG\r\n\x1a\n%OCR_BOX(10,10): 假冒PNG识别');
  const parsedFakePng = parseMultimodalOcrDocument({
    name: 'fake.png',
    relativePath: 'raw/fake.png',
    bytes: fakePng,
  });
  assert.equal(parsedFakePng.needsOpticalOcr, true);
  assert.ok(!parsedFakePng.markdown.includes('假冒PNG识别'));
});

test('REMED-350: fetchLocalEmbeddingVectors & buildPersistentEmbeddingIndexAsync interoperate with Ollama /api/embed, OpenAI /v1/embeddings, vector cache reuse, and strict privacy isolation', async () => {
  // Synchronous builder refuses neural models
  assert.throws(() => buildPersistentEmbeddingIndex([], { modelId: 'local-gguf-embed-v1' }), /真实本地神经网络/);
  assert.throws(() => buildPersistentEmbeddingIndex([], { modelId: 'local-ollama-embed-v1' }), /真实本地神经网络/);

  let httpCalls = 0;
  const server = createServer(async (req, res) => {
    httpCalls++;
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

    if (req.url === '/api/embed') {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      const embeddings = inputs.map((txt, idx) =>
        Array.from({ length: 64 }, (_, d) => (d === idx % 64 ? 0.85 : (txt.includes('图谱') ? 0.12 : -0.05))),
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, embeddings }));
      return;
    }
    if (req.url === '/v1/embeddings') {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      const data = inputs.map((txt, index) => ({
        object: 'embedding',
        index,
        embedding: Array.from({ length: 576 }, (_, d) => (d % 7 === 0 && txt.includes('双链') ? 0.5 : 0.02)),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data, model: body.model }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const encrypted = await encryptNoteSourceAesGcm('# 加密商业计划\n\n绝密数字 889900', 'TestPass#350');
    const notes = [
      { id: 'pub-1', title: '双链与卡片盒', relativePath: 'notes/pub-1.md', source: '# 双链与卡片盒\n\n通过原子概念构建知识网络。' },
      { id: 'pub-2', title: '知识图谱中心度', relativePath: 'notes/pub-2.md', source: '# 知识图谱中心度\n\nPageRank 与局部星图聚类。' },
      { id: 'sec-1', title: '机密档案', relativePath: 'notes/sec-1.md', source: '---\nprivacy: confidential\n---\n# 机密\n\n不可索引' },
      { id: 'enc-1', title: 'AES加密笔记', relativePath: 'notes/enc-1.md', source: encrypted.encryptedSource },
    ];

    const ollamaIdx = await buildPersistentEmbeddingIndexAsync(notes, {
      modelId: 'local-ollama-embed-v1',
      vaultScope: 'remed350-ollama-test',
      endpoint: `http://127.0.0.1:${port}/api/embed`,
      customModelName: 'nomic-embed-text',
    });
    assert.equal(ollamaIdx.isNeural, true);
    assert.equal(ollamaIdx.engineKind, 'neural-embedding');
    assert.equal(ollamaIdx.dimensions, 64);
    assert.equal(ollamaIdx.totalIndexed, 2);
    assert.equal(ollamaIdx.rebuiltNotes, 2);
    assert.equal(ollamaIdx.skippedConfidential, 2);
    assert.equal(httpCalls, 1);

    // Second run with unchanged notes reuses cached Float32Array vectors without making any HTTP request
    const ollamaReused = await buildPersistentEmbeddingIndexAsync(notes, {
      modelId: 'local-ollama-embed-v1',
      previousIndex: ollamaIdx,
      vaultScope: 'remed350-ollama-test',
      endpoint: `http://127.0.0.1:${port}/api/embed`,
      customModelName: 'nomic-embed-text',
    });
    assert.equal(ollamaReused.reusedNotes, 2);
    assert.equal(ollamaReused.rebuiltNotes, 0);
    assert.equal(httpCalls, 1);

    // OpenAI / llama-server /v1/embeddings format check
    const vecs576 = await fetchLocalEmbeddingVectors(['双链笔记结构', '空白对照'], {
      provider: 'local-gguf-embedding',
      endpoint: `http://127.0.0.1:${port}/v1/embeddings`,
      model: 'smollm2:135m-instruct-q4_0',
    });
    assert.equal(vecs576.length, 2);
    assert.equal(vecs576[0].length, 576);
    const l2Norm = Math.sqrt(vecs576[0].reduce((s, v) => s + v * v, 0));
    assert.ok(Math.abs(l2Norm - 1.0) < 1e-3);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('REMED-350: live local llama-server --embeddings produces genuine 576d Transformer semantic vectors when installed', async t => {
  const llmRoot = path.join(process.env.LOCALAPPDATA || '', 'Inkloom', 'local-llm');
  const exe = path.join(llmRoot, 'bin', 'llama-server.exe');
  const model = path.join(llmRoot, 'models', 'smollm2-135m-instruct-q4_0.gguf');
  if (!existsSync(exe) || !existsSync(model)) {
    t.skip('local-llm binary not present on machine');
    return;
  }

  const portProbe = createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));

  const proc = spawn(exe, ['-m', model, '--host', '127.0.0.1', '--port', String(port), '--embeddings', '--pooling', 'mean', '-c', '2048', '-ngl', '0'], {
    cwd: path.dirname(exe),
    stdio: 'ignore',
  });

  try {
    let healthy = false;
    for (let i = 0; i < 35; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`);
        if (r.ok) {
          healthy = true;
          break;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    assert.equal(healthy, true, 'llama-server --embeddings became healthy');

    const vecs = await fetchLocalEmbeddingVectors(
      [
        '双链笔记通过双向链接与卡片盒方法构建个人知识图谱网络',
        '卡片盒笔记法依靠双链引用连接原子化知识卡片形成星图',
        '番茄炒蛋需要准备两个新鲜西红柿、三个鸡蛋和适量葱花食盐',
      ],
      {
        provider: 'local-gguf-embedding',
        endpoint: `http://127.0.0.1:${port}/v1/embeddings`,
        model: 'smollm2:135m-instruct-q4_0',
      },
    );
    assert.equal(vecs.length, 3);
    assert.equal(vecs[0].length, 576);
    const simRelated = cosineSimilarity(vecs[0], vecs[1]);
    const simUnrelated = cosineSimilarity(vecs[0], vecs[2]);
    assert.ok(simRelated > simUnrelated, `Expected related semantic similarity (${simRelated}) > unrelated (${simUnrelated})`);
  } finally {
    proc.kill();
  }
});

test('REMED-350: ALGO-002 polarity analyzer resolves double negation, negation scope, adversative pivots, and antonymic stance axes', () => {
  // 1. Double negation resolves to positive (> 0), whereas negated double negation resolves to negative (< 0)
  const pDoublePos = computeSentencePolarity('在高可靠数据底座中，原子恢复日志不可或缺，团队不得不保留该机制。');
  const pNegatedDouble = computeSentencePolarity('在临时草稿缓存中，重量级事务日志并非不可或缺，无需强制开启。');
  assert.ok(pDoublePos > 0.5, `Expected positive polarity for double negation, got ${pDoublePos}`);
  assert.ok(pNegatedDouble < -0.4, `Expected negative polarity for negated double negation, got ${pNegatedDouble}`);

  // 2. Same-stance affirmative + double-negation pair has minimal contrast
  const sameStanceContrast = computePairwisePolarityContrast(
    '原子恢复日志不可或缺，不得不保留。',
    '核心存储层必须保留原子恢复日志以确保崩溃安全。',
  );
  assert.ok(sameStanceContrast.deltaX < 0.25, `Expected low contrast for same positive stance, got ${sameStanceContrast.deltaX}`);

  // 3. Adversative discourse pivot ('虽然...但是...') weights main clause over concession clause
  const stancePivotDynamic = analyzePolarityStance('虽然静态常数配置简单，但是生产排产必须采用动态计算策略，严禁使用静态经验常数。');
  const stancePivotStatic = analyzePolarityStance('尽管动态计算灵活，然而车间初期应当采用静态固定值，无需引入动态公式。');
  assert.ok(stancePivotDynamic.axes.dynamics > 1.5);
  assert.ok(stancePivotStatic.axes.dynamics < -1.5);

  const pivotContrast = computePairwisePolarityContrast(stancePivotDynamic, stancePivotStatic);
  assert.ok(pivotContrast.deltaX >= 0.85, `Expected high stance opposition across adversative pivots, got ${pivotContrast.deltaX}`);
  assert.ok(pivotContrast.conflictedAxisLabel.includes('动态'));

  // 4. End-to-end Hooke tension surfaces genuine architectural opposition
  const result = analyzePercolationAndTension([
    {
      id: 'n-dyn',
      title: '排产动态服务水平规范',
      cleanTitle: '排产动态服务水平规范',
      folder: 'notes',
      metadata: { privacy: 'public' },
      source: '# 排产规范\n\n虽然静态常数配置简单，但是安全库存与排产缓冲必须采用动态计算策略，严禁锁定静态固定值。',
    },
    {
      id: 'n-stat',
      title: '排产静态缓冲基线建议',
      cleanTitle: '排产静态缓冲基线建议',
      folder: 'notes',
      metadata: { privacy: 'public' },
      source: '# 排产基线\n\n尽管动态计算理论上精确，然而现场安全库存排产缓冲应当采用静态固定值，无需启用动态计算。',
    },
  ]);
  assert.ok(result.tensions.length >= 1);
  assert.ok(result.tensions[0].polarityShift >= 0.8);
});
