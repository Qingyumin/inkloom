import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAndNormalizeYamlDateValue,
  normalizeTagOrAliasArray,
  previewVaultYamlSchemaNormalization,
  resolveNoteRelativeAssetPath,
  computeNoteRelativeAssetLink,
  auditVaultAssets,
  externalizeNoteInlineBase64Images,
} from './yaml-schema-assets.mjs';

test('MAJOR-330: previewVaultYamlSchemaNormalization normalizes dates, tags, status synonyms, numeric strings, and empty keys while preserving YAML comments, BOM, CRLF, and rejecting invalid calendar dates', () => {
  assert.deepEqual(parseAndNormalizeYamlDateValue('2026/11/5'), {
    status: 'normalized',
    normalized: '2026-11-05',
  });
  assert.equal(parseAndNormalizeYamlDateValue('2026-02-30').status, 'invalid-calendar');
  assert.deepEqual(normalizeTagOrAliasArray('#research, PKM，#Research; 卡片盒'), [
    'research',
    'PKM',
    '卡片盒',
  ]);

  const messyBody = '\r\n# 架构设计手记\r\n\r\n正文段落保持 100% 字节不变，包含 `date: 2026/1/1` 代码示例。\r\n';
  const messyNote = {
    id: 'n-messy',
    title: '架构设计手记',
    relativePath: 'notes/架构设计手记.md',
    source:
      '\uFEFF---\r\n' +
      '# 重要元数据注释必须保留\r\n' +
      'title: 架构设计手记\r\n' +
      'date: 2026/11/5\r\n' +
      'published_date: 2026-02-30\r\n' +
      'tags: "#research, PKM，#research"\r\n' +
      'status: in-progress\r\n' +
      'target_words: "3200"\r\n' +
      'empty_remark: ""\r\n' +
      '---\r\n' +
      messyBody,
  };

  const encryptedNote = {
    id: 'n-enc',
    title: '机密笔记',
    relativePath: 'notes/机密笔记.md',
    metadata: { inkloom_encrypted: true },
    source: '---\ninkloom_encrypted: true\ndate: 2026/1/2\ntags: "#secret"\n---\nCIPHERTEXT\n',
  };

  const preview = previewVaultYamlSchemaNormalization([messyNote, encryptedNote], {
    normalizeDates: true,
    normalizeTagsAndAliases: true,
    normalizeStatusSynonyms: true,
    coerceNumericKeys: true,
    pruneEmptyKeys: true,
  });

  assert.equal(preview.scannedNoteCount, 1, 'Encrypted note must be skipped');
  assert.equal(preview.affectedNoteCount, 1);
  assert.equal(preview.invalidWarnings.length, 1);
  assert.equal(preview.invalidWarnings[0].key, 'published_date');

  const plan = preview.notePlans[0];
  assert.equal(plan.changeCount, 5);
  assert.ok(plan.nextSource.startsWith('\uFEFF---'));
  assert.ok(plan.nextSource.includes('\r\n'));
  assert.ok(plan.nextSource.includes('# 重要元数据注释必须保留'));
  assert.ok(plan.nextSource.includes('date: 2026-11-05'));
  // Invalid calendar date 2026-02-30 must NOT be overwritten with a guessed date
  assert.ok(plan.nextSource.includes('published_date: 2026-02-30'));
  assert.ok(plan.nextSource.includes('tags: [ research, PKM ]') || plan.nextSource.includes('tags: [research, PKM]'));
  assert.ok(plan.nextSource.includes('status: 进行中'));
  assert.ok(plan.nextSource.includes('target_words: 3200'));
  assert.ok(!plan.nextSource.includes('empty_remark'));
  assert.ok(plan.nextSource.endsWith(messyBody));

  // Rollback snapshot preserves exact original source
  assert.equal(preview.rollbackSnapshot.entries.length, 1);
  assert.equal(preview.rollbackSnapshot.entries[0].originalSource, messyNote.source);
});

test('MAJOR-330: auditVaultAssets & externalizeNoteInlineBase64Images resolve nested relative links, ignore code spans & raw/ corpus, detect orphans/broken links, and externalize Base64 images preserving BOM/CRLF', () => {
  assert.equal(
    resolveNoteRelativeAssetPath('notes/architecture/01-overview.md', '../../assets/diagram.png'),
    'assets/diagram.png'
  );
  assert.equal(
    computeNoteRelativeAssetLink('notes/architecture/01-overview.md', 'assets/diagram.png'),
    '../../assets/diagram.png'
  );
  assert.equal(
    computeNoteRelativeAssetLink('00-root.md', 'assets/diagram.png'),
    'assets/diagram.png'
  );

  // Valid 1x1 PNG Base64
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const nestedNote = {
    id: 'n-sub',
    title: '系统分层图解',
    relativePath: 'notes/architecture/系统分层图解.md',
    source: [
      '\uFEFF---',
      'title: 系统分层图解',
      '---',
      '',
      '# 系统分层图解',
      '',
      '正常相对路径引用：![架构总图](../../assets/arch-overview.png)',
      'Obsidian 简写引用：![[flow-chart.svg|480]]',
      '失效缺失图片：![丢失配图](../missing-pic.png)',
      `内嵌 Base64 截图：![内嵌像素图](data:image/png;base64,${tinyPngB64})`,
      '代码块内的示例不误报：`![假缺失](not-real.png)`',
      '```markdown',
      '![代码块内图片](also-ignored.png)',
      `![代码块内Base64](data:image/png;base64,${tinyPngB64})`,
      '```',
      '',
    ].join('\r\n'),
  };

  const vaultAssets = [
    { relativePath: 'assets/arch-overview.png', name: 'arch-overview.png', sizeBytes: 4096, ext: '.png' },
    { relativePath: 'assets/diagrams/flow-chart.svg', name: 'flow-chart.svg', sizeBytes: 2048, ext: '.svg' },
    { relativePath: 'assets/orphan-stale.webp', name: 'orphan-stale.webp', sizeBytes: 8192, ext: '.webp' },
    { relativePath: 'raw/protected-paper.pdf', name: 'protected-paper.pdf', sizeBytes: 65536, ext: '.pdf' },
  ];

  const auditBefore = auditVaultAssets([nestedNote], vaultAssets);
  assert.equal(auditBefore.totalAssetFiles, 3, 'raw/ corpus must never be counted as deletable vault asset');
  assert.equal(auditBefore.referencedCount, 2);
  assert.equal(auditBefore.orphanCount, 1);
  assert.equal(auditBefore.orphanAssets[0].relativePath, 'assets/orphan-stale.webp');
  assert.equal(auditBefore.brokenCount, 1);
  assert.equal(auditBefore.brokenReferences[0].rawTarget, '../missing-pic.png');
  assert.equal(auditBefore.inlineBase64Count, 1);

  // Externalize inline Base64 image from nested note
  const extResult = externalizeNoteInlineBase64Images(nestedNote);
  assert.equal(extResult.changed, true);
  assert.equal(extResult.extractedAssets.length, 1);
  const savedAsset = extResult.extractedAssets[0];
  assert.ok(savedAsset.relativePath.startsWith('assets/系统分层图解-'));
  assert.ok(savedAsset.relativePath.endsWith('.png'));
  assert.equal(savedAsset.base64Data, tinyPngB64);

  // Verify BOM, CRLF, relative `../../assets/...` link, and untouched code fence
  assert.ok(extResult.nextSource.startsWith('\uFEFF---'));
  assert.ok(extResult.nextSource.includes('\r\n'));
  assert.ok(extResult.nextSource.includes(`![内嵌像素图](../../${savedAsset.relativePath})`));
  assert.ok(extResult.nextSource.includes(`![代码块内Base64](data:image/png;base64,${tinyPngB64})`));

  // Re-audit after saving extracted asset -> 0 inline Base64 images, 3 referenced assets!
  const auditAfter = auditVaultAssets(
    [{ ...nestedNote, source: extResult.nextSource }],
    [
      ...vaultAssets,
      {
        relativePath: savedAsset.relativePath,
        name: savedAsset.relativePath.split('/').pop(),
        sizeBytes: savedAsset.byteLength,
        ext: '.png',
      },
    ]
  );
  assert.equal(auditAfter.inlineBase64Count, 0);
  assert.equal(auditAfter.referencedCount, 3);
});
