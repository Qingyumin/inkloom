import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLIPPER_GATEWAY_PORT,
  constantTimeTokenEqual,
  generateClipperGatewayToken,
  isLoopbackHostHeader,
  validateLoopbackClipRequest,
  extractArxivMetadata,
  compileCleanroomIngestBundle,
  buildBookmarkletSnippet,
  buildSampleArxivClipHtml,
  parsePdfWikiLinkLocator,
  formatPdfBboxWikiLink,
  computeLineOffsetInSource,
  scanPdfCitationsInVault,
} from './ingest-clipper-gateway.mjs';

test('ITER-14.1: Loopback Clipper Gateway strictly enforces 127.0.0.1 socket, Host header, and Bearer CSRF token', () => {
  const token = generateClipperGatewayToken('unit-test-seed-2026');
  assert.match(token, /^ikl_clip_[a-f0-9]{36}$/);
  assert.equal(constantTimeTokenEqual(token, token), true);
  assert.equal(constantTimeTokenEqual(token, token.slice(0, -1) + 'x'), false);
  assert.equal(constantTimeTokenEqual('short', 'short'), false);

  assert.equal(isLoopbackHostHeader(`127.0.0.1:${DEFAULT_CLIPPER_GATEWAY_PORT}`), true);
  assert.equal(isLoopbackHostHeader('localhost:17845'), true);
  assert.equal(isLoopbackHostHeader('evil-dns-rebind.example.com:17845'), false);
  assert.equal(isLoopbackHostHeader('0.0.0.0:17845'), false);

  // Reject non-loopback remote socket
  const remoteBlocked = validateLoopbackClipRequest({
    method: 'POST',
    path: '/api/v1/clip',
    remoteAddress: '192.168.1.50',
    headers: { host: '127.0.0.1:17845', authorization: `Bearer ${token}` },
    expectedToken: token,
    rawBody: JSON.stringify({ html: '<p>Hello</p>' }),
  });
  assert.equal(remoteBlocked.ok, false);
  assert.equal(remoteBlocked.status, 403);
  assert.equal(remoteBlocked.code, 'NON_LOOPBACK_REMOTE');

  // Reject DNS rebinding Host header
  const hostBlocked = validateLoopbackClipRequest({
    method: 'POST',
    path: '/api/v1/clip',
    remoteAddress: '127.0.0.1',
    headers: { host: 'attacker.rebind.invalid:17845', authorization: `Bearer ${token}` },
    expectedToken: token,
    rawBody: JSON.stringify({ html: '<p>Hello</p>' }),
  });
  assert.equal(hostBlocked.ok, false);
  assert.equal(hostBlocked.status, 403);
  assert.equal(hostBlocked.code, 'INVALID_HOST_HEADER');

  // Reject missing or wrong Bearer token
  const authBlocked = validateLoopbackClipRequest({
    method: 'POST',
    path: '/api/v1/clip',
    remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1:17845', authorization: 'Bearer ikl_clip_wrong_000000000000000000000000' },
    expectedToken: token,
    rawBody: JSON.stringify({ html: '<p>Hello</p>' }),
  });
  assert.equal(authBlocked.ok, false);
  assert.equal(authBlocked.status, 401);

  // Reject vault read probing endpoints
  const readProbe = validateLoopbackClipRequest({
    method: 'GET',
    path: '/api/v1/notes',
    remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1:17845', authorization: `Bearer ${token}` },
    expectedToken: token,
  });
  assert.equal(readProbe.ok, false);
  assert.equal(readProbe.status, 404);

  // Accept valid loopback POST /api/v1/clip
  const valid = validateLoopbackClipRequest({
    method: 'POST',
    path: '/api/v1/clip',
    remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1:17845', authorization: `Bearer ${token}` },
    expectedToken: token,
    rawBody: JSON.stringify({
      title: 'Cleanroom Test',
      url: 'https://arxiv.org/abs/2604.01928',
      html: '<article><h1>Cleanroom Test</h1><script>evil()</script><p>Safe body text.</p></article>',
    }),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.status, 200);
  assert.equal(valid.payload.url, 'https://arxiv.org/abs/2604.01928');
});

test('ITER-14.2: Cleanroom arXiv & web clipper strips scripts/iframes, writes raw/ Markdown, and compiles KIWI summary card with PRIV-001 isolation', () => {
  const sampleHtml = buildSampleArxivClipHtml();
  const arxivMeta = extractArxivMetadata(sampleHtml, 'https://arxiv.org/abs/2604.01928v1');
  assert.ok(arxivMeta?.isArxiv);
  assert.equal(arxivMeta.arxivId, '2604.01928v1');
  assert.deepEqual(arxivMeta.authors, ['Lin, Mei', 'Karpathy, A.']);
  assert.equal(arxivMeta.publishedDate, '2026-04-12');
  assert.equal(arxivMeta.pdfUrl, 'https://arxiv.org/pdf/2604.01928v1.pdf');
  assert.match(arxivMeta.abstractText, /GBNF grammars/);

  const existingNotes = [
    {
      id: 'pub-note-1',
      title: 'GBNF 语法约束解码',
      relativePath: 'notes/GBNF 语法约束解码.md',
      folder: 'notes',
      exists: true,
      source: '---\ntitle: GBNF 语法约束解码\nprivacy: public\n---\n\n探讨 GBNF grammars 与本地小模型解码确定性。\n',
    },
    {
      id: 'secret-note-1',
      title: '机密私有密钥台账',
      relativePath: 'private/机密私有密钥台账.md',
      folder: 'private',
      exists: true,
      source: '---\ntitle: 机密私有密钥台账\nprivacy: confidential\n---\n\nGBNF grammars secret internal key 99999.\n',
    },
  ];

  const bundle = compileCleanroomIngestBundle(
    {
      url: 'https://arxiv.org/abs/2604.01928v1',
      html: sampleHtml,
    },
    {
      today: '2026-10-25',
      existingNotes,
      autoKiwiSummary: true,
    },
  );

  assert.equal(bundle.isArxiv, true);
  assert.match(bundle.rawFile.relativePath, /^raw\/arxiv-2604\.01928v1-/);
  assert.equal(bundle.rawFile.sha256.length, 64);
  assert.doesNotMatch(bundle.rawFile.markdown, /<script|<iframe|__ANALYTICS_PIXEL__|ads\.invalid/i);
  assert.match(bundle.rawFile.markdown, /arxiv_id: 2604\.01928v1/);
  assert.match(bundle.rawFile.markdown, /100% Schema Conformance/);

  assert.ok(bundle.kiwiBundle?.summaryPage);
  assert.match(bundle.kiwiBundle.summaryPage.title, /^论文精要 · /);
  assert.match(bundle.kiwiBundle.summaryPage.relativePath, /^wiki\/sources\/.+\.md$/);
  assert.match(bundle.kiwiBundle.summaryPage.markdown, new RegExp(bundle.rawFile.relativePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // PRIV-001: confidential note must NEVER be linked in generated KIWI summary or entity pages
  assert.doesNotMatch(bundle.kiwiBundle.summaryPage.markdown, /机密私有密钥台账/);
  for (const ep of bundle.kiwiBundle.entityPages) {
    assert.doesNotMatch(ep.markdown, /机密私有密钥台账/);
  }
  assert.match(bundle.kiwiBundle.logUpdate.nextSource, /CLIPPER_INGEST/);

  const bookmarklet = buildBookmarkletSnippet({ port: 17845, token: 'ikl_clip_abcdef1234567890abcdef1234567890abcd' });
  assert.match(bookmarklet, /^javascript:/);
  assert.ok(decodeURIComponent(bookmarklet).includes('http://127.0.0.1:17845/api/v1/clip'));
});

test('ITER-14.3: Bidirectional PDF Page + BBox WikiLink parser, formatter, and vault reverse citation scanner', () => {
  const formatted = formatPdfBboxWikiLink({
    relativePath: 'raw/Transformer-Survey.pdf',
    page: 3,
    bbox: { x: 0.12, y: 0.24, w: 0.76, h: 0.18 },
    title: 'Transformer 综述',
  });
  assert.equal(
    formatted,
    '[[raw/Transformer-Survey.pdf#page=3&bbox=0.120,0.240,0.760,0.180|Transformer 综述 · P.3 (12%, 24%, 76%×18%)]]',
  );

  const parsed = parsePdfWikiLinkLocator('raw/Transformer-Survey.pdf', 'page=3&bbox=0.120,0.240,0.760,0.180');
  assert.deepEqual(parsed, {
    relativePath: 'raw/Transformer-Survey.pdf',
    page: 3,
    bbox: { x: 0.12, y: 0.24, w: 0.76, h: 0.18 },
    bboxString: '0.120,0.240,0.760,0.180',
  });

  // Also accepts shorthand target without leading raw/ and rejects path traversal
  const shorthand = parsePdfWikiLinkLocator('Transformer-Survey.pdf', 'p=2');
  assert.equal(shorthand?.relativePath, 'raw/Transformer-Survey.pdf');
  assert.equal(shorthand?.page, 2);
  assert.equal(parsePdfWikiLinkLocator('../secret.pdf', 'page=1'), null);

  const pdfHash = 'a'.repeat(64);
  const noteASource = [
    '---',
    'title: 注意力机制精读笔记',
    '---',
    '',
    '# 注意力机制精读笔记',
    '',
    '第一段铺垫说明。',
    `- 核心公式见 ${formatted} 的推导过程。`,
    `- 另一处结论见 [《Transformer 综述 · 第 2 页》](<#inkloom-reader?file=raw%2FTransformer-Survey.pdf&hash=${pdfHash}&page=2&bbox=0.080%2C0.180%2C0.840%2C0.220>)。`,
  ].join('\n');

  const citationsAll = scanPdfCitationsInVault(
    [{ id: 'note-a', title: '注意力机制精读笔记', relativePath: 'reading/注意力机制精读笔记.md', source: noteASource, exists: true }],
    'raw/Transformer-Survey.pdf',
  );
  assert.equal(citationsAll.length, 2);
  assert.equal(citationsAll[0].page, 2);
  assert.equal(citationsAll[0].lineNum, 9);
  assert.equal(citationsAll[0].linkSyntax, 'reader-uri');
  assert.equal(citationsAll[1].page, 3);
  assert.equal(citationsAll[1].lineNum, 8);
  assert.equal(citationsAll[1].bboxString, '0.120,0.240,0.760,0.180');
  assert.equal(citationsAll[1].linkSyntax, 'wikilink');

  const citationsPage3Bbox = scanPdfCitationsInVault(
    [{ id: 'note-a', title: '注意力机制精读笔记', relativePath: 'reading/注意力机制精读笔记.md', source: noteASource, exists: true }],
    'raw/Transformer-Survey.pdf',
    { page: 3, bbox: '0.120,0.240,0.760,0.180' },
  );
  assert.equal(citationsPage3Bbox.length, 1);
  assert.equal(citationsPage3Bbox[0].lineNum, 8);

  const line8Offset = computeLineOffsetInSource(noteASource, 8);
  assert.ok(noteASource.slice(line8Offset).startsWith('- 核心公式见'));
});
