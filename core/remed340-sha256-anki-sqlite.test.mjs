import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { computeSha256HexSync, computeSha1BytesSync } from './crypto-sha256.mjs';
import { computeSimpleSha256Hex, buildStoredZipBytes, unpackZipEntries } from './raw-document-ingestor.mjs';
import { computeNoteSha256Sync } from './local-agent-sync.mjs';
import { computeSnapshotHash, createVaultSnapshot, verifyVaultSnapshot, diffVaultSnapshot } from './vault-snapshot.mjs';
import {
  extractFlashcardsFromNotes,
  exportFlashcardsToAnkiDeckPackageBytes,
  parseAnkiFlashcardsImport,
} from './spaced-repetition.mjs';

const nodeSha256 = input => createHash('sha256').update(input).digest('hex');

test('REMED-340: computeSha256HexSync, computeSimpleSha256Hex, computeNoteSha256Sync & computeSnapshotHash match FIPS 180-4 node:crypto SHA-256 on UTF-8 and raw binary streams', () => {
  // 1. Standard NIST & UTF-8 CJK vectors
  for (const sample of [
    '',
    'abc',
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    '一念落笔，万象成图 · Inkloom v3.4.0 🚀\r\n第二行测试文本',
  ]) {
    const expected = nodeSha256(Buffer.from(sample, 'utf8'));
    assert.equal(computeSha256HexSync(sample), expected);
    assert.equal(computeSimpleSha256Hex(sample), expected);
    assert.equal(computeNoteSha256Sync(sample), expected);
    assert.equal(computeSnapshotHash(sample), expected);
  }

  // 2. Arbitrary invalid-UTF8 binary byte sequences that previously collapsed to U+FFFD under TextDecoder
  const binaryA = new Uint8Array([0xff, 0xfe, 0x80, 0x00, 0xc3, 0x28, 0xa0, 0xa1, 0xde, 0xad, 0xbe, 0xef]);
  const binaryB = new Uint8Array([0xff, 0xfd, 0x80, 0x00, 0xc3, 0x28, 0xa0, 0xa1, 0xde, 0xad, 0xbe, 0xef]);
  assert.equal(computeSimpleSha256Hex(binaryA), nodeSha256(binaryA));
  assert.equal(computeSimpleSha256Hex(binaryB), nodeSha256(binaryB));
  assert.notEqual(
    computeSimpleSha256Hex(binaryA),
    computeSimpleSha256Hex(binaryB),
    'Distinct non-UTF8 binary byte arrays must never collide via U+FFFD replacement'
  );

  // 3. SHA-1 matches node:crypto (used for Anki notes.csum)
  const sha1Sample = '什么是间隔重复的核心算法？';
  const expectedSha1Hex = createHash('sha1').update(sha1Sample, 'utf8').digest('hex');
  const actualSha1Hex = Array.from(computeSha1BytesSync(sha1Sample), b => b.toString(16).padStart(2, '0')).join('');
  assert.equal(actualSha1Hex, expectedSha1Hex);

  // 4. Vault Snapshot emits real SHA-256 while still verifying legacy v1.0-v3.3 snapshots
  const notes = [{ id: 'n1', relativePath: 'notes/demo.md', title: 'Demo', source: '# Demo\n' }];
  const freshSnap = createVaultSnapshot(notes, { label: 'v3.4 Snapshot' });
  assert.equal(freshSnap.notes[0].sha256, nodeSha256('# Demo\n'));

  // Simulate legacy FNV snapshot record
  const legacyFnv = str => {
    const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      for (let s = 0; s < 8; s++) {
        let h = seeds[s] ^ ((code + s * 31) & 0xffff);
        h = Math.imul(h, 0x01000193 + (s << 1));
        h ^= h >>> 13;
        seeds[s] = h >>> 0;
      }
    }
    return seeds.map(n => n.toString(16).padStart(8, '0')).join('');
  };
  const legacyNoteHash = legacyFnv('# Demo\n');
  const legacySnap = {
    format: 'inkloom.vault-snapshot',
    version: 1,
    label: 'Legacy Snapshot',
    vaultName: '本地知识库',
    createdAt: '2026-10-25T00:00:00.000Z',
    noteCount: 1,
    totalBytes: 7,
    manifestSha256: legacyFnv(`notes/demo.md:${legacyNoteHash}:7`),
    notes: [{ id: 'n1', relativePath: 'notes/demo.md', title: 'Demo', sha256: legacyNoteHash, bytes: 7, source: '# Demo\n' }],
  };
  const verifiedLegacy = verifyVaultSnapshot(legacySnap);
  assert.equal(verifiedLegacy.notes.length, 1);
  const legacyDiff = diffVaultSnapshot(notes, legacySnap);
  assert.equal(legacyDiff.summary.unchangedCount, 1);
});

test('REMED-340: exportFlashcardsToAnkiDeckPackageBytes builds genuine SQLite 3 collection.anki2 passing C SQLite PRAGMA integrity_check, multi-page B-Trees, and overflow pages', async () => {
  const longExplanation = '深度原理解析：' + '卢曼卡片盒与艾宾浩斯遗忘曲线协同演化机制。'.repeat(240); // > 5,000 UTF-8 bytes -> triggers SQLite overflow page chain!
  const cardLines = [
    'Q: 什么是 **间隔重复** 的核心算法？',
    'A: 通过 `SM-2` 动态调整 [[复习周期|最佳间隔]] 以对抗遗忘曲线。 @sr(due=2026-11-29,interval=6,ease=2.60,reps=2)',
    '',
    `Q: 超长跨页溢出卡片（验证 SQLite Overflow Page 链表）是什么？`,
    `A: ${longExplanation} @sr(due=2026-12-03,interval=10,ease=2.75,reps=4)`,
  ];
  // Add 140 additional cards to force multi-page Table B-Tree (Interior 0x05 + multiple Leaf 0x0d pages)
  for (let i = 1; i <= 140; i++) {
    cardLines.push('');
    cardLines.push(`Q: 第 ${i} 号卡片盒命题的核心定义是什么？`);
    cardLines.push(`A: 第 ${i} 号卡片盒命题的详细解答与双链锚点 [[概念卡-${i}]]。 @sr(due=2026-11-25,interval=2,ease=2.50,reps=1)`);
  }

  const notes = [
    {
      id: 'sr-remed-340',
      name: '大规模牌组测试.md',
      folder: 'notes',
      source: ['---', 'title: 大规模牌组测试', 'tags: [认知科学, Anki互通]', '---', '', ...cardLines].join('\n'),
    },
  ];

  const extracted = extractFlashcardsFromNotes(notes, { today: '2026-11-23' });
  assert.equal(extracted.totalCards, 142);

  const apkg = exportFlashcardsToAnkiDeckPackageBytes(extracted.cards, {
    deckName: 'Inkloom::硬核认知牌组',
    today: '2026-11-23',
  });
  assert.equal(apkg.cardCount, 142);

  // Unpack ZIP and verify genuine Anki .apkg structure (`collection.anki2` + `media`, no fake manifest)
  const zipEntries = await unpackZipEntries(apkg.bytes);
  assert.ok(zipEntries.has('collection.anki2'), '.apkg must contain real collection.anki2');
  assert.ok(zipEntries.has('media'), '.apkg must contain media JSON');
  assert.equal(zipEntries.has('deck-manifest.json'), false, 'Must not use fake JSON manifest masquerading as .apkg');

  const sqliteBytes = zipEntries.get('collection.anki2');
  assert.equal(String.fromCharCode(...sqliteBytes.subarray(0, 15)), 'SQLite format 3');

  // Open `collection.anki2` with Node's built-in C SQLite engine (`node:sqlite` DatabaseSync)
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'inkloom-anki-sqlite-'));
  try {
    const dbPath = path.join(tmpDir, 'collection.anki2');
    await writeFile(dbPath, sqliteBytes);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const integrity = db.prepare('PRAGMA integrity_check').get();
      assert.equal(integrity.integrity_check, 'ok', 'C SQLite engine must validate B-Tree & overflow pages with ok');

      const colRow = db.prepare('SELECT id, crt, ver, decks, models FROM col').get();
      assert.equal(colRow.id, 1);
      assert.equal(colRow.ver, 11);
      const decksObj = JSON.parse(colRow.decks);
      assert.ok(Object.values(decksObj).some(d => d.name === 'Inkloom::硬核认知牌组'));

      const noteCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM notes').get();
      const cardCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM cards').get();
      assert.equal(noteCountRow.cnt, 142);
      assert.equal(cardCountRow.cnt, 142);

      // Verify SM-2 review parameters stored natively in SQLite `cards` table
      const firstNote = db.prepare("SELECT id, flds, sfld, csum, tags FROM notes WHERE sfld LIKE '%间隔重复%' LIMIT 1").get();
      assert.ok(firstNote);
      assert.ok(firstNote.flds.includes('\x1f'));
      assert.ok(firstNote.tags.includes('Anki互通'));
      const firstCard = db.prepare('SELECT type, queue, due, ivl, factor, reps FROM cards WHERE nid = ?').get(firstNote.id);
      assert.equal(firstCard.type, 2);
      assert.equal(firstCard.queue, 2);
      assert.equal(firstCard.due, 6); // 2026-11-29 minus 2026-11-23 = 6 days
      assert.equal(firstCard.ivl, 6);
      assert.equal(firstCard.factor, 2600);
      assert.equal(firstCard.reps, 2);
    } finally {
      db.close();
    }

    // Re-import the multi-page + overflow `.apkg` through pure-JS `parseAnkiFlashcardsImport`
    const reimported = await parseAnkiFlashcardsImport(apkg.bytes, { today: '2026-11-23' });
    assert.equal(reimported.format, 'apkg');
    assert.equal(reimported.deckName, 'Inkloom::硬核认知牌组');
    assert.equal(reimported.cardCount, 142);

    const overflowCard = reimported.cards.find(c => c.question.includes('超长跨页溢出卡片'));
    assert.ok(overflowCard, 'Overflow B-Tree card must round-trip without truncation');
    assert.ok(overflowCard.answer.length > 3500);
    assert.equal(overflowCard.schedule.due, '2026-12-03');
    assert.equal(overflowCard.schedule.interval, 10);
    assert.equal(overflowCard.schedule.ease, 2.75);
    assert.equal(overflowCard.schedule.reps, 4);

    // Build a brand-new external Anki SQLite `.apkg` using C `DatabaseSync` directly (with NO Inkloom HTML comments)
    const extDbPath = path.join(tmpDir, 'external-anki.anki21');
    const extDb = new DatabaseSync(extDbPath);
    try {
      extDb.exec(`
        CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
        CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
        CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
      `);
      const crt = Math.floor(Date.UTC(2026, 10, 20, 4, 0, 0) / 1000); // 2026-11-20
      const decksJson = JSON.stringify({
        '1': { id: 1, name: 'Default' },
        '987654': { id: 987654, name: 'External::Zettelkasten Master' },
      });
      extDb.prepare('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)').run(
        crt, crt * 1000, crt * 1000, '{}', '{}', decksJson, '{}', '{}'
      );
      extDb.prepare('INSERT INTO notes VALUES (5001, ?, 1001, ?, -1, ?, ?, ?, 12345, 0, ?)').run(
        'abc123guid',
        crt,
        ' 外部牌组 图算法 ',
        '什么是 <strong>Dijkstra</strong> 最短路径前提？\x1f图中所有边权必须为 <code>非负实数</code>。',
        '什么是 Dijkstra 最短路径前提？',
        ''
      );
      // Review card due in +8 days from 2026-11-20 -> 2026-11-28, interval=14, factor=2450 (ease 2.45), reps=5
      extDb.prepare('INSERT INTO cards VALUES (6001, 5001, 987654, 0, ?, -1, 2, 2, 8, 14, 2450, 5, 0, 0, 0, 0, 0, ?)').run(
        crt,
        ''
      );
    } finally {
      extDb.close();
    }

    const extSqliteBytes = new Uint8Array(await readFile(extDbPath));
    const extApkgBytes = buildStoredZipBytes({
      'collection.anki21': extSqliteBytes,
      media: '{}',
    });

    const extImported = await parseAnkiFlashcardsImport(extApkgBytes, { today: '2026-11-23' });
    assert.equal(extImported.format, 'apkg');
    assert.equal(extImported.deckName, 'External::Zettelkasten Master');
    assert.equal(extImported.cardCount, 1);
    assert.equal(extImported.cards[0].question, '什么是 **Dijkstra** 最短路径前提？');
    assert.equal(extImported.cards[0].answer, '图中所有边权必须为 `非负实数`。');
    assert.deepEqual(extImported.cards[0].tags, ['外部牌组', '图算法']);
    assert.equal(extImported.cards[0].schedule.due, '2026-11-28');
    assert.equal(extImported.cards[0].schedule.interval, 14);
    assert.equal(extImported.cards[0].schedule.ease, 2.45);
    assert.equal(extImported.cards[0].schedule.reps, 5);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
