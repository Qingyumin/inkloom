import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveFlashcardVaultAssetPath,
  computeNoteRelativeMediaLink,
  parseFlashcardRichSegments,
  collectFlashcardMediaPaths,
  formatFlashcardAnkiHtml,
  ankiHtmlToMarkdown,
  extractFlashcardsFromNotes,
  exportFlashcardsToAnkiTsv,
  exportFlashcardsToAnkiDeckPackageBytes,
  parseAnkiFlashcardsImport,
  buildImportedAnkiDeckNoteMarkdown,
} from './spaced-repetition.mjs';
import { buildStoredZipBytes, unpackZipEntries } from './raw-document-ingestor.mjs';
import { buildAnkiCollectionSqliteBytes } from './anki-sqlite.mjs';
import { auditVaultAssets } from './yaml-schema-assets.mjs';
import { computeSha256HexSync } from './crypto-sha256.mjs';

function makeTinyPngBytes(tagByte = 0x42) {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    tagByte, 0x11, 0x22, 0x33,
  ]);
}

function makeTinyWavBytes(sampleByte = 0x7f) {
  const bytes = new Uint8Array(46);
  const header = 'RIFF\x26\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x44\xac\x00\x00\x88\x58\x01\x00\x02\x00\x10\x00data\x02\x00\x00\x00';
  for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i) & 0xff;
  bytes[44] = sampleByte;
  bytes[45] = 0x00;
  return bytes;
}

test('ANKI-MEDIA: resolveFlashcardVaultAssetPath & computeNoteRelativeMediaLink resolve relative, root, and reject external/traversal paths', () => {
  assert.equal(
    resolveFlashcardVaultAssetPath('../assets/cell.png', 'notes/biology.md'),
    'assets/cell.png',
  );
  assert.equal(
    resolveFlashcardVaultAssetPath('../../assets/anki-media/voice.ogg', 'wiki/anki-imports/deck.md'),
    'assets/anki-media/voice.ogg',
  );
  assert.equal(
    resolveFlashcardVaultAssetPath('/assets/diagram.webp', 'wiki/topics/a.md'),
    'assets/diagram.webp',
  );
  assert.equal(resolveFlashcardVaultAssetPath('https://example.com/a.png', 'notes/a.md'), '');
  assert.equal(resolveFlashcardVaultAssetPath('../../../outside.png', 'notes/a.md'), '');

  assert.equal(
    computeNoteRelativeMediaLink('wiki/anki-imports/deck.md', 'assets/anki-media/pic-12345678.png'),
    '../../assets/anki-media/pic-12345678.png',
  );
  assert.equal(
    computeNoteRelativeMediaLink('notes/bio.md', 'assets/anki-media/pic-12345678.png'),
    '../assets/anki-media/pic-12345678.png',
  );
});

test('ANKI-MEDIA: parseFlashcardRichSegments parses Markdown image, Obsidian ![[media]], [sound:...], and audio links', () => {
  const segs = parseFlashcardRichSegments(
    '观察结构 ![线粒体嵴](../assets/mito.png) 并听发音 ![[assets/mito.wav]] 或 [🔊 发音示范](../assets/mito.ogg) 与 [[细胞呼吸]]',
    { noteRelativePath: 'notes/cell.md' },
  );
  const images = segs.filter(s => s.type === 'image');
  const audios = segs.filter(s => s.type === 'audio');
  const wikis = segs.filter(s => s.type === 'wikilink');
  assert.equal(images.length, 1);
  assert.equal(images[0].alt, '线粒体嵴');
  assert.equal(images[0].resolvedPath, 'assets/mito.png');
  assert.equal(audios.length, 2);
  assert.equal(audios[0].resolvedPath, 'assets/mito.wav');
  assert.equal(audios[1].resolvedPath, 'assets/mito.ogg');
  assert.equal(wikis.length, 1);
  assert.equal(wikis[0].display, '细胞呼吸');
});

test('ANKI-MEDIA: exportFlashcardsToAnkiDeckPackageBytes embeds binary image & audio, deduplicates identical SHA-256, disambiguates name collisions, and enforces PRIV-001', async () => {
  const pngA = makeTinyPngBytes(0x10);
  const pngDuplicate = makeTinyPngBytes(0x10); // identical bytes in another folder
  const pngCollision = makeTinyPngBytes(0x99); // same filename "diagram.png", different bytes!
  const wavAudio = makeTinyWavBytes(0x55);

  const notes = [
    {
      id: 'n-pub-1',
      title: '生物解剖学',
      relativePath: 'notes/anatomy.md',
      source: [
        '---',
        'title: 生物解剖学',
        'tags: [生物, 解剖]',
        '---',
        'Q: 请辨识下图所示细胞器 ![解剖图](../assets/diagram.png)',
        'A: 这是 **线粒体**，请听标准读音 [🔊 mitochondria.wav](../assets/mitochondria.wav) @sr(due=2026-12-10,interval=5,ease=2.60,reps=2,s=6.40,d=4.80,lapses=0,algo=fsrs)',
        '',
        'Q: 复用同哈希图片 ![同图](../assets/copy/diagram.png) 与同名异图 ![异图](../assets/other/diagram.png)',
        'A: 验证 SHA-256 去重与重名防覆盖。',
      ].join('\n'),
    },
    {
      id: 'n-priv-1',
      title: '私密临床记录',
      relativePath: 'private/secret.md',
      source: [
        '---',
        'title: 私密临床记录',
        'private: true',
        '---',
        'Q: 私密患者影像 ![私密图](../assets/private-scan.png)',
        'A: 绝不外发。',
      ].join('\n'),
    },
  ];

  const extractedRes = extractFlashcardsFromNotes(notes, { today: '2026-12-08' });
  const extracted = extractedRes.cards;
  assert.equal(extracted.length, 3);
  assert.equal(extracted.filter(c => c.isPrivate).length, 1);

  const mediaPaths = collectFlashcardMediaPaths(extracted, { includePrivate: false });
  assert.equal(mediaPaths.includes('assets/private-scan.png'), false, 'Private card media must not be collected');
  assert.equal(mediaPaths.length, 4);

  const pkg = exportFlashcardsToAnkiDeckPackageBytes(extracted, {
    deckName: 'Inkloom::生物图谱',
    today: '2026-12-08',
    includePrivate: false,
    mediaAssets: [
      { relativePath: 'assets/diagram.png', bytes: pngA },
      { relativePath: 'assets/copy/diagram.png', bytes: pngDuplicate },
      { relativePath: 'assets/other/diagram.png', bytes: pngCollision },
      { relativePath: 'assets/mitochondria.wav', bytes: wavAudio },
      { relativePath: 'assets/private-scan.png', bytes: makeTinyPngBytes(0xff) },
    ],
  });

  assert.equal(pkg.cardCount, 2, 'Only 2 public cards exported');
  assert.equal(pkg.skippedPrivateCount, 1, '1 private card skipped by PRIV-001');
  assert.equal(pkg.mediaCount, 3, '4 references deduplicated to 3 unique binary media blobs');
  assert.equal(Object.keys(pkg.mediaManifest).length, 3);

  const unzipped = await unpackZipEntries(pkg.bytes);
  assert.ok(unzipped.has('collection.anki2'));
  assert.ok(unzipped.has('media'));
  assert.ok(unzipped.has('0') && unzipped.has('1') && unzipped.has('2'));
  assert.equal(unzipped.has('3'), false);

  // Round-trip import into a fresh vault note path and verify byte-exact media + zero broken/orphan links
  const imported = await parseAnkiFlashcardsImport(pkg.bytes, {
    today: '2026-12-08',
    targetNoteRelativePath: 'wiki/anki-imports/生物图谱.md',
  });

  assert.equal(imported.format, 'apkg');
  assert.equal(imported.cardCount, 2);
  assert.equal(imported.mediaCount, 3);
  assert.equal(imported.mediaFiles.length, 3);

  const importedPng0 = imported.mediaFiles.find(m => m.sha256 === computeSha256HexSync(pngA));
  const importedWav = imported.mediaFiles.find(m => m.sha256 === computeSha256HexSync(wavAudio));
  assert.ok(importedPng0, 'Original PNG SHA-256 preserved byte-for-byte');
  assert.ok(importedWav, 'Original WAV SHA-256 preserved byte-for-byte');
  assert.deepEqual(Array.from(importedPng0.bytes), Array.from(pngA));
  assert.deepEqual(Array.from(importedWav.bytes), Array.from(wavAudio));

  // Verify FSRS-5 scheduling metadata survived round-trip (note: extractFlashcardsFromNotes sorts due cards first)
  const mitoCard = imported.cards.find(c => c.answer.includes('线粒体'));
  assert.ok(mitoCard, 'Mitochondria card imported');
  assert.equal(mitoCard.schedule.due, '2026-12-10');
  assert.equal(mitoCard.schedule.interval, 5);
  assert.equal(mitoCard.schedule.stability, 6.4);

  // Build deck note and verify Vault Doctor asset audit reports 0 broken and 0 orphan assets!
  const deckNote = buildImportedAnkiDeckNoteMarkdown(imported.cards, {
    deckName: imported.deckName,
    mediaCount: imported.mediaCount,
    today: '2026-12-08',
  });
  const simulatedVaultNotes = [
    {
      id: 'imported-deck-1',
      title: deckNote.title,
      relativePath: 'wiki/anki-imports/生物图谱.md',
      source: deckNote.markdown,
    },
  ];
  const simulatedVaultAssets = imported.mediaFiles.map(mf => ({
    name: mf.targetFileName,
    relativePath: mf.targetRelativePath,
    sizeBytes: mf.sizeBytes,
    ext: mf.ext,
  }));
  const audit = auditVaultAssets(simulatedVaultNotes, simulatedVaultAssets);
  assert.equal(audit.brokenCount, 0, 'Zero broken asset links in imported Anki note');
  assert.equal(audit.orphanCount, 0, 'Zero orphan media files after Anki import');
  assert.equal(audit.referencedCount, 3);
});

test('ANKI-MEDIA: parseAnkiFlashcardsImport blocks path-traversal & executable entries in malicious media JSON', async () => {
  const sqliteBytes = buildAnkiCollectionSqliteBytes([
    {
      frontHtml: '恶意包测试 <img src="../../evil.png">',
      backHtml: '安全回答 <img src="good.png"> [sound:malware.exe]',
      tags: ['security'],
      schedule: { due: '2026-12-08', interval: 1, ease: 2.5, reps: 0 },
    },
  ], { deckName: 'SecurityTest', today: '2026-12-08' });

  const goodPng = makeTinyPngBytes(0x33);
  const maliciousZip = buildStoredZipBytes({
    'collection.anki2': sqliteBytes,
    media: JSON.stringify({
      '0': '../../evil.png',
      '1': 'malware.exe',
      '2': 'good.png',
      '3': 'empty.mp3',
    }),
    '0': goodPng,
    '1': new Uint8Array([0x4d, 0x5a, 0x90, 0x00]),
    '2': goodPng,
    '3': new Uint8Array(0),
  });

  const parsed = await parseAnkiFlashcardsImport(maliciousZip, {
    today: '2026-12-08',
    targetNoteRelativePath: 'wiki/anki-imports/sec.md',
  });

  assert.equal(parsed.mediaFiles.length, 1, 'Only safe non-empty supported media accepted');
  assert.ok(parsed.mediaFiles[0].targetRelativePath.startsWith('assets/anki-media/good-'));
  assert.equal(parsed.rejectedMedia.length, 3, 'Traversal, .exe, and 0-byte media rejected');
  assert.equal(parsed.cards.length, 1);
  assert.equal(parsed.cards[0].question.includes('evil.png'), false);
  assert.equal(parsed.cards[0].answer.includes('malware.exe'), false);
  assert.equal(parsed.cards[0].answer.includes('assets/anki-media/good-'), true);
});

test('ANKI-MEDIA: formatFlashcardAnkiHtml & ankiHtmlToMarkdown round-trip HTML <audio> and [sound:...]', () => {
  const html = formatFlashcardAnkiHtml(
    '看图 ![示意图](assets/pic.png) 听音 [🔊 朗读](assets/read.mp3)',
    { noteRelativePath: '' },
  );
  assert.equal(html, '看图 <img src="pic.png" alt="示意图"> 听音 [sound:read.mp3]');

  const mediaMap = new Map([
    ['pic.png', { originalName: 'pic.png', originalStem: 'pic', targetRelativePath: 'assets/anki-media/pic-11223344.png' }],
    ['read.mp3', { originalName: 'read.mp3', originalStem: 'read', targetRelativePath: 'assets/anki-media/read-55667788.mp3' }],
  ]);
  const parsed = ankiHtmlToMarkdown(
    '看图 <img src="pic.png" alt="示意图"> 听音 <audio controls src="read.mp3"></audio>',
    { mediaMap, targetNoteRelativePath: 'notes/demo.md' },
  );
  assert.ok(parsed.text.includes('![示意图](../assets/anki-media/pic-11223344.png)'));
  assert.ok(parsed.text.includes('[🔊 read.mp3](../assets/anki-media/read-55667788.mp3)'));
});
