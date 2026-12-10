import { computeSha1BytesSync } from './crypto-sha256.mjs';

/* ============================================================================
 * REMED-340 (3.4.0): Pure-JS SQLite 3 B-Tree Format Encoder / Decoder
 * for Genuine Anki 2.1 `collection.anki2` / `collection.anki21` Interop
 * Specification: https://www.sqlite.org/fileformat2.html (Format 4, UTF-8)
 * ========================================================================== */

const SQLITE_MAGIC = 'SQLite format 3\0';
const DEFAULT_PAGE_SIZE = 4096;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const BASE91_ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~';

/**
 * Encodes a signed 64-bit integer (number or BigInt) as a 1–9 byte SQLite Huffman varint.
 */
export function encodeSqliteVarint(value) {
  const u64 = BigInt.asUintN(64, typeof value === 'bigint' ? value : BigInt(Math.trunc(Number(value) || 0)));
  if (u64 <= 0x7fn) {
    return new Uint8Array([Number(u64)]);
  }
  // If high bit (bit 56..63) requires all 9 bytes
  if (u64 > 0x00ffffffffffffffn) {
    const out = new Uint8Array(9);
    let rem = u64;
    out[8] = Number(rem & 0xffn);
    rem >>= 8n;
    for (let i = 7; i >= 0; i--) {
      out[i] = Number((rem & 0x7fn) | 0x80n);
      rem >>= 7n;
    }
    return out;
  }
  const rev = [];
  let rem = u64;
  rev.push(Number(rem & 0x7fn));
  rem >>= 7n;
  while (rem > 0n) {
    rev.push(Number((rem & 0x7fn) | 0x80n));
    rem >>= 7n;
  }
  rev.reverse();
  return new Uint8Array(rev);
}

/**
 * Decodes a 1–9 byte SQLite Huffman varint at `offset`, returning `{ value: BigInt, nextOffset }`.
 */
export function decodeSqliteVarint(bytes, offset = 0) {
  let acc = 0n;
  for (let i = 0; i < 8; i++) {
    if (offset + i >= bytes.byteLength) {
      throw new Error('Unexpected EOF while decoding SQLite varint');
    }
    const b = bytes[offset + i];
    acc = (acc << 7n) | BigInt(b & 0x7f);
    if ((b & 0x80) === 0) {
      return { value: BigInt.asIntN(64, acc), uvalue: acc, nextOffset: offset + i + 1 };
    }
  }
  if (offset + 8 >= bytes.byteLength) {
    throw new Error('Unexpected EOF at 9th byte of SQLite varint');
  }
  acc = (acc << 8n) | BigInt(bytes[offset + 8]);
  return { value: BigInt.asIntN(64, acc), uvalue: acc, nextOffset: offset + 9 };
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function encodeSignedBigEndianInt(bigVal, byteCount) {
  const out = new Uint8Array(byteCount);
  let u = BigInt.asUintN(byteCount * 8, bigVal);
  for (let i = byteCount - 1; i >= 0; i--) {
    out[i] = Number(u & 0xffn);
    u >>= 8n;
  }
  return out;
}

function decodeSignedBigEndianInt(bytes, offset, byteCount) {
  let u = 0n;
  for (let i = 0; i < byteCount; i++) {
    u = (u << 8n) | BigInt(bytes[offset + i]);
  }
  const signed = BigInt.asIntN(byteCount * 8, u);
  if (signed >= BigInt(Number.MIN_SAFE_INTEGER) && signed <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(signed);
  }
  return signed;
}

/**
 * Encodes an array of JS column values into a standard SQLite Format-4 Record payload.
 */
export function encodeSqliteRecord(columns = []) {
  const serialTypes = [];
  const bodyParts = [];

  for (const col of columns) {
    if (col === null || col === undefined) {
      serialTypes.push(encodeSqliteVarint(0n));
      continue;
    }
    if (typeof col === 'string') {
      const strBytes = utf8Encoder.encode(col);
      serialTypes.push(encodeSqliteVarint(BigInt(strBytes.byteLength * 2 + 13)));
      bodyParts.push(strBytes);
      continue;
    }
    if (col instanceof Uint8Array) {
      serialTypes.push(encodeSqliteVarint(BigInt(col.byteLength * 2 + 12)));
      bodyParts.push(col);
      continue;
    }
    if (typeof col === 'bigint' || (typeof col === 'number' && Number.isInteger(col))) {
      const bi = typeof col === 'bigint' ? col : BigInt(col);
      if (bi === 0n) {
        serialTypes.push(encodeSqliteVarint(8n));
      } else if (bi === 1n) {
        serialTypes.push(encodeSqliteVarint(9n));
      } else if (bi >= -128n && bi <= 127n) {
        serialTypes.push(encodeSqliteVarint(1n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 1));
      } else if (bi >= -32768n && bi <= 32767n) {
        serialTypes.push(encodeSqliteVarint(2n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 2));
      } else if (bi >= -8388608n && bi <= 8388607n) {
        serialTypes.push(encodeSqliteVarint(3n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 3));
      } else if (bi >= -2147483648n && bi <= 2147483647n) {
        serialTypes.push(encodeSqliteVarint(4n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 4));
      } else if (bi >= -140737488355328n && bi <= 140737488355327n) {
        serialTypes.push(encodeSqliteVarint(5n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 6));
      } else {
        serialTypes.push(encodeSqliteVarint(6n));
        bodyParts.push(encodeSignedBigEndianInt(bi, 8));
      }
      continue;
    }
    if (typeof col === 'number') {
      serialTypes.push(encodeSqliteVarint(7n));
      const fBuf = new Uint8Array(8);
      new DataView(fBuf.buffer).setFloat64(0, col, false);
      bodyParts.push(fBuf);
      continue;
    }
    const fallbackBytes = utf8Encoder.encode(String(col));
    serialTypes.push(encodeSqliteVarint(BigInt(fallbackBytes.byteLength * 2 + 13)));
    bodyParts.push(fallbackBytes);
  }

  const serialBytes = concatUint8Arrays(serialTypes);
  let headerLenVarint = encodeSqliteVarint(BigInt(1 + serialBytes.byteLength));
  if (headerLenVarint.byteLength > 1) {
    headerLenVarint = encodeSqliteVarint(BigInt(headerLenVarint.byteLength + serialBytes.byteLength));
  }
  return concatUint8Arrays([headerLenVarint, serialBytes, ...bodyParts]);
}

/**
 * Decodes a SQLite Record payload Uint8Array into an array of JS values.
 */
export function decodeSqliteRecord(payload) {
  if (!payload || payload.byteLength === 0) return [];
  const { uvalue: headerSizeBig, nextOffset: serialStart } = decodeSqliteVarint(payload, 0);
  const headerEnd = Number(headerSizeBig);
  if (headerEnd > payload.byteLength) {
    throw new Error('Corrupt SQLite record header length');
  }

  const serials = [];
  let cursor = serialStart;
  while (cursor < headerEnd) {
    const { uvalue, nextOffset } = decodeSqliteVarint(payload, cursor);
    serials.push(Number(uvalue));
    cursor = nextOffset;
  }

  const values = [];
  let bodyPos = headerEnd;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

  for (const st of serials) {
    if (st === 0) {
      values.push(null);
    } else if (st === 8) {
      values.push(0);
    } else if (st === 9) {
      values.push(1);
    } else if (st >= 1 && st <= 6) {
      const byteLen = st === 5 ? 6 : st === 6 ? 8 : st;
      values.push(decodeSignedBigEndianInt(payload, bodyPos, byteLen));
      bodyPos += byteLen;
    } else if (st === 7) {
      values.push(view.getFloat64(bodyPos, false));
      bodyPos += 8;
    } else if (st >= 12 && st % 2 === 0) {
      const len = (st - 12) / 2;
      values.push(payload.slice(bodyPos, bodyPos + len));
      bodyPos += len;
    } else if (st >= 13 && st % 2 === 1) {
      const len = (st - 13) / 2;
      values.push(utf8Decoder.decode(payload.subarray(bodyPos, bodyPos + len)));
      bodyPos += len;
    } else {
      throw new Error(`Unsupported SQLite serial type ${st}`);
    }
  }

  return values;
}

/**
 * Builds a complete, valid SQLite 3 database file (`PRAGMA integrity_check` === `'ok'`)
 * from table schemas and sorted `{ rowid, columns }` rows.
 */
export function buildSqliteDatabaseBytes(tables = []) {
  const U = DEFAULT_PAGE_SIZE;
  const X_LEAF = U - 35; // 4061 max in-page leaf payload
  const M_MIN = Math.floor(((U - 12) * 32) / 255) - 23; // 489

  // Page 1 is reserved for database header + sqlite_schema leaf page
  const pages = [new Uint8Array(U)];

  const allocPage = () => {
    const pageBuf = new Uint8Array(U);
    pages.push(pageBuf);
    return { pageNo: pages.length, buf: pageBuf };
  };

  const buildLeafCellBytes = (rowid, payload) => {
    const P = payload.byteLength;
    const pVar = encodeSqliteVarint(BigInt(P));
    const rVar = encodeSqliteVarint(BigInt(rowid));

    if (P <= X_LEAF) {
      return concatUint8Arrays([pVar, rVar, payload]);
    }

    // Spill excess payload onto overflow page chain per SQLite fileformat2 Section 2.3.1
    const K = M_MIN + ((P - M_MIN) % (U - 4));
    const localLen = K <= X_LEAF ? K : M_MIN;
    const localSlice = payload.subarray(0, localLen);
    const overflowData = payload.subarray(localLen);

    const overflowPages = [];
    const chunkMax = U - 4;
    for (let off = 0; off < overflowData.byteLength; off += chunkMax) {
      const { pageNo, buf } = allocPage();
      const slice = overflowData.subarray(off, Math.min(overflowData.byteLength, off + chunkMax));
      buf.set(slice, 4);
      overflowPages.push({ pageNo, buf });
    }
    for (let i = 0; i < overflowPages.length - 1; i++) {
      new DataView(overflowPages[i].buf.buffer).setUint32(0, overflowPages[i + 1].pageNo, false);
    }

    const ptrBuf = new Uint8Array(4);
    new DataView(ptrBuf.buffer).setUint32(0, overflowPages[0].pageNo, false);
    return concatUint8Arrays([pVar, rVar, localSlice, ptrBuf]);
  };

  const writeLeafPage = (pageBuf, headerOffset, cells) => {
    const view = new DataView(pageBuf.buffer);
    let contentCursor = U;
    const ptrArrayStart = headerOffset + 8;

    for (let i = 0; i < cells.length; i++) {
      const cellBytes = cells[i].bytes;
      contentCursor -= cellBytes.byteLength;
      pageBuf.set(cellBytes, contentCursor);
      view.setUint16(ptrArrayStart + i * 2, contentCursor, false);
    }

    pageBuf[headerOffset] = 0x0d; // Table B-Tree Leaf Page
    view.setUint16(headerOffset + 1, 0, false);
    view.setUint16(headerOffset + 3, cells.length, false);
    view.setUint16(headerOffset + 5, contentCursor === 65536 ? 0 : contentCursor, false);
    pageBuf[headerOffset + 7] = 0;
  };

  const buildInteriorTree = childEntries => {
    if (childEntries.length === 1) return childEntries[0].pageNo;

    // Group childEntries into interior pages (`0x05`, 12-byte header)
    const interiorGroups = [];
    let currentCells = [];
    let usedBytes = 12;

    for (let i = 0; i < childEntries.length - 1; i++) {
      const child = childEntries[i];
      const ptr = new Uint8Array(4);
      new DataView(ptr.buffer).setUint32(0, child.pageNo, false);
      const keyVar = encodeSqliteVarint(BigInt(child.maxRowId));
      const cellBytes = concatUint8Arrays([ptr, keyVar]);
      const needed = 2 + cellBytes.byteLength;

      // Ensure at least one right-most child exists for this interior page if we split
      if (currentCells.length > 0 && usedBytes + needed > U) {
        // Turn the last added cell's child into the right-most pointer of this interior page
        const lastPopped = currentCells.pop();
        const { pageNo, buf } = allocPage();
        writeInteriorPage(buf, currentCells, lastPopped.childPageNo);
        interiorGroups.push({ pageNo, maxRowId: lastPopped.maxRowId });
        currentCells = [];
        usedBytes = 12;
      }

      currentCells.push({
        bytes: cellBytes,
        childPageNo: child.pageNo,
        maxRowId: child.maxRowId,
      });
      usedBytes += needed;
    }

    const finalRightChild = childEntries[childEntries.length - 1];
    const { pageNo, buf } = allocPage();
    writeInteriorPage(buf, currentCells, finalRightChild.pageNo);
    interiorGroups.push({ pageNo, maxRowId: finalRightChild.maxRowId });

    return interiorGroups.length === 1 ? interiorGroups[0].pageNo : buildInteriorTree(interiorGroups);
  };

  function writeInteriorPage(pageBuf, cells, rightMostPageNo) {
    const view = new DataView(pageBuf.buffer);
    let contentCursor = U;
    const ptrArrayStart = 12;

    for (let i = 0; i < cells.length; i++) {
      const cb = cells[i].bytes;
      contentCursor -= cb.byteLength;
      pageBuf.set(cb, contentCursor);
      view.setUint16(ptrArrayStart + i * 2, contentCursor, false);
    }

    pageBuf[0] = 0x05; // Table B-Tree Interior Page
    view.setUint16(1, 0, false);
    view.setUint16(3, cells.length, false);
    view.setUint16(5, contentCursor === 65536 ? 0 : contentCursor, false);
    pageBuf[7] = 0;
    view.setUint32(8, rightMostPageNo, false);
  }

  const schemaRows = [];
  for (let idx = 0; idx < tables.length; idx++) {
    const tbl = tables[idx];
    const sortedRows = [...(tbl.rows || [])].sort((a, b) =>
      BigInt(a.rowid) < BigInt(b.rowid) ? -1 : BigInt(a.rowid) > BigInt(b.rowid) ? 1 : 0
    );

    const leafPages = [];
    if (sortedRows.length === 0) {
      const { pageNo, buf } = allocPage();
      writeLeafPage(buf, 0, []);
      leafPages.push({ pageNo, maxRowId: 0n });
    } else {
      let pageCells = [];
      let used = 8;
      for (const row of sortedRows) {
        const recordPayload = encodeSqliteRecord(row.columns);
        const cellBytes = buildLeafCellBytes(row.rowid, recordPayload);
        const needed = 2 + cellBytes.byteLength;
        if (pageCells.length > 0 && used + needed > U) {
          const { pageNo, buf } = allocPage();
          writeLeafPage(buf, 0, pageCells);
          leafPages.push({ pageNo, maxRowId: pageCells[pageCells.length - 1].rowid });
          pageCells = [];
          used = 8;
        }
        pageCells.push({ rowid: BigInt(row.rowid), bytes: cellBytes });
        used += needed;
      }
      if (pageCells.length > 0) {
        const { pageNo, buf } = allocPage();
        writeLeafPage(buf, 0, pageCells);
        leafPages.push({ pageNo, maxRowId: pageCells[pageCells.length - 1].rowid });
      }
    }

    const rootPageNo = buildInteriorTree(leafPages);
    schemaRows.push({
      rowid: idx + 1,
      columns: ['table', tbl.name, tbl.name, rootPageNo, tbl.sql],
    });
  }

  // Write sqlite_schema onto Page 1 starting at offset 100
  const schemaCells = schemaRows.map(r => {
    const payload = encodeSqliteRecord(r.columns);
    return { rowid: BigInt(r.rowid), bytes: buildLeafCellBytes(r.rowid, payload) };
  });
  writeLeafPage(pages[0], 100, schemaCells);

  // Populate 100-byte SQLite 3 file header on Page 1
  const p1 = pages[0];
  for (let i = 0; i < 16; i++) p1[i] = SQLITE_MAGIC.charCodeAt(i);
  const hv = new DataView(p1.buffer);
  hv.setUint16(16, U, false); // Page size = 4096
  p1[18] = 1; // Write version
  p1[19] = 1; // Read version
  p1[20] = 0; // Reserved space
  p1[21] = 64; // Max embedded payload fraction
  p1[22] = 32; // Min embedded payload fraction
  p1[23] = 32; // Leaf payload fraction
  hv.setUint32(24, 1, false); // File change counter
  hv.setUint32(28, pages.length, false); // Database size in pages
  hv.setUint32(32, 0, false); // First freelist trunk page
  hv.setUint32(36, 0, false); // Total freelist pages
  hv.setUint32(40, 1, false); // Schema cookie
  hv.setUint32(44, 4, false); // Schema format = 4
  hv.setUint32(48, 0, false); // Default page cache size
  hv.setUint32(52, 0, false); // Largest root b-tree page
  hv.setUint32(56, 1, false); // Text encoding = 1 (UTF-8)
  hv.setUint32(60, 0, false); // User version
  hv.setUint32(64, 0, false); // Incremental vacuum
  hv.setUint32(68, 0, false); // Application ID
  hv.setUint32(92, 1, false); // version-valid-for
  hv.setUint32(96, 3045000, false); // SQLITE_VERSION_NUMBER

  return concatUint8Arrays(pages);
}

/**
 * Parses a real SQLite 3 binary database (`Uint8Array`) by traversing its B-Tree pages
 * (supporting Leaf `0x0d`, Interior `0x05`, and Overflow page chains).
 */
export function readSqliteTablesFromBytes(dbBytes, wantedTables = ['col', 'notes', 'cards']) {
  const bytes = dbBytes instanceof Uint8Array ? dbBytes : new Uint8Array(dbBytes || []);
  if (bytes.byteLength < 100) {
    throw new Error('SQLite 文件长度不足 100 字节');
  }
  const magic = String.fromCharCode(...bytes.subarray(0, 16));
  if (magic !== SQLITE_MAGIC) {
    throw new Error('不是合法的 SQLite 3 数据库文件头');
  }

  const headerView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawPageSize = headerView.getUint16(16, false);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  const reservedSpace = bytes[20];
  const U = pageSize - reservedSpace;
  if (pageSize < 512 || U < 480) {
    throw new Error(`无效的 SQLite 页大小: ${pageSize}`);
  }
  const totalPages = Math.floor(bytes.byteLength / pageSize);
  const X_LEAF = U - 35;
  const M_MIN = Math.floor(((U - 12) * 32) / 255) - 23;

  const getPageSlice = pageNo => {
    if (pageNo < 1 || pageNo > totalPages) {
      throw new Error(`SQLite 页码越界: ${pageNo}/${totalPages}`);
    }
    const start = (pageNo - 1) * pageSize;
    return bytes.subarray(start, start + pageSize);
  };

  const readLeafCellPayload = (pageSlice, cellOffset) => {
    const { uvalue: pBig, nextOffset: afterP } = decodeSqliteVarint(pageSlice, cellOffset);
    const { value: rowidBig, nextOffset: payloadStart } = decodeSqliteVarint(pageSlice, afterP);
    const P = Number(pBig);
    const rowid =
      rowidBig >= BigInt(Number.MIN_SAFE_INTEGER) && rowidBig <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(rowidBig)
        : rowidBig;

    if (P <= X_LEAF) {
      return {
        rowid,
        payload: pageSlice.subarray(payloadStart, payloadStart + P),
      };
    }

    const K = M_MIN + ((P - M_MIN) % (U - 4));
    const localLen = K <= X_LEAF ? K : M_MIN;
    const fullPayload = new Uint8Array(P);
    fullPayload.set(pageSlice.subarray(payloadStart, payloadStart + localLen), 0);

    const pView = new DataView(pageSlice.buffer, pageSlice.byteOffset, pageSlice.byteLength);
    let nextOverflow = pView.getUint32(payloadStart + localLen, false);
    let written = localLen;
    let guard = 0;

    while (written < P && nextOverflow > 0 && guard++ < totalPages + 2) {
      const ovPage = getPageSlice(nextOverflow);
      const ovView = new DataView(ovPage.buffer, ovPage.byteOffset, ovPage.byteLength);
      nextOverflow = ovView.getUint32(0, false);
      const take = Math.min(P - written, U - 4);
      fullPayload.set(ovPage.subarray(4, 4 + take), written);
      written += take;
    }

    return { rowid, payload: fullPayload };
  };

  const collectTableRows = (pageNo, visited = new Set()) => {
    if (visited.has(pageNo)) return [];
    visited.add(pageNo);

    const pageSlice = getPageSlice(pageNo);
    const hdrOff = pageNo === 1 ? 100 : 0;
    const pageType = pageSlice[hdrOff];
    const pView = new DataView(pageSlice.buffer, pageSlice.byteOffset, pageSlice.byteLength);
    const cellCount = pView.getUint16(hdrOff + 3, false);

    if (pageType === 0x0d) {
      const rows = [];
      const ptrBase = hdrOff + 8;
      for (let i = 0; i < cellCount; i++) {
        const cellOff = pView.getUint16(ptrBase + i * 2, false);
        const { rowid, payload } = readLeafCellPayload(pageSlice, cellOff);
        rows.push({ rowid, values: decodeSqliteRecord(payload) });
      }
      return rows;
    }

    if (pageType === 0x05) {
      const rows = [];
      const ptrBase = hdrOff + 12;
      for (let i = 0; i < cellCount; i++) {
        const cellOff = pView.getUint16(ptrBase + i * 2, false);
        const leftChildPage = pView.getUint32(cellOff, false);
        rows.push(...collectTableRows(leftChildPage, visited));
      }
      const rightMostPage = pView.getUint32(hdrOff + 8, false);
      rows.push(...collectTableRows(rightMostPage, visited));
      return rows;
    }

    throw new Error(`不支持的 SQLite B-Tree 页类型: 0x${pageType.toString(16)}`);
  };

  const schemaEntries = collectTableRows(1);
  const wantedSet = new Set(wantedTables.map(t => t.toLowerCase()));
  const result = {};

  for (const entry of schemaEntries) {
    const [objType, objName, tblName, rootPage] = entry.values;
    if (String(objType || '').toLowerCase() !== 'table') continue;
    const key = String(tblName || objName || '').toLowerCase();
    if (!wantedSet.has(key)) continue;
    const rootPageNum = Number(rootPage);
    if (rootPageNum >= 1) {
      result[key] = collectTableRows(rootPageNum);
    }
  }

  return result;
}

/* ============================================================================
 * Anki 2.1 `collection.anki2` Schema Builder & Importer
 * ========================================================================== */

function stripHtmlForAnkiSortField(html = '') {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeAnkiFieldChecksum(strippedFront = '') {
  const sha1 = computeSha1BytesSync(strippedFront);
  return new DataView(sha1.buffer, sha1.byteOffset, 4).getUint32(0, false);
}

function computeAnkiGuid10(seedText = '') {
  const sha1 = computeSha1BytesSync(seedText);
  let num = 0n;
  for (let i = 0; i < 8; i++) {
    num = (num << 8n) | BigInt(sha1[i]);
  }
  const base = BigInt(BASE91_ALPHABET.length);
  let guid = '';
  for (let i = 0; i < 10; i++) {
    guid += BASE91_ALPHABET[Number(num % base)];
    num /= base;
  }
  return guid;
}

function parseIsoDayUtcSeconds(ymd = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return Math.floor(Date.UTC(2026, 0, 1) / 1000);
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 4, 0, 0) / 1000);
}

function formatUtcSecondsToIsoDay(epochSec) {
  const dt = new Date(Number(epochSec) * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function deterministicPositiveId(baseMs, label = '') {
  const sha1 = computeSha1BytesSync(label);
  const offset = (new DataView(sha1.buffer).getUint32(0, false) % 900000) + 100;
  return baseMs + offset;
}

/**
 * Compiles an array of `{ frontHtml, backHtml, tags, schedule }` records into a genuine
 * SQLite 3 `collection.anki2` binary database ready for `.apkg` packaging.
 */
export function buildAnkiCollectionSqliteBytes(preparedCards = [], {
  deckName = 'Inkloom::知识闪卡',
  today = '2026-11-23',
} = {}) {
  const safeDeckName = String(deckName || 'Inkloom::知识闪卡').replace(/[\t\r\n]+/g, ' ').trim() || 'Inkloom::知识闪卡';
  const crtSec = parseIsoDayUtcSeconds(today);
  const baseMs = crtSec * 1000;
  const modelId = deterministicPositiveId(baseMs, `inkloom-basic-model:${safeDeckName}`);
  const isDefaultDeck = safeDeckName.toLowerCase() === 'default';
  const deckId = isDefaultDeck ? 1 : deterministicPositiveId(baseMs + 1000000, `inkloom-deck:${safeDeckName}`);

  const basicModel = {
    [String(modelId)]: {
      id: modelId,
      name: 'Inkloom Basic',
      type: 0,
      mod: crtSec,
      usn: -1,
      sortf: 0,
      did: deckId,
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}',
          afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}',
          bqfmt: '',
          bafmt: '',
          did: null,
          bfont: '',
          bsize: 0,
        },
      ],
      flds: [
        { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
        { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
      ],
      css: '.card {\n font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\n font-size: 18px;\n line-height: 1.65;\n text-align: left;\n color: #1e293b;\n background-color: #ffffff;\n}\ncode { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; }',
      latexPre: '',
      latexPost: '',
      latexsvg: false,
      req: [[0, 'any', [0]]],
      tags: [],
      vers: [],
    },
  };

  const defaultDeckEntry = {
    id: 1,
    mod: crtSec,
    name: 'Default',
    usn: -1,
    lrnToday: [0, 0],
    revToday: [0, 0],
    newToday: [0, 0],
    timeToday: [0, 0],
    collapsed: false,
    browserCollapsed: false,
    desc: '',
    dyn: 0,
    conf: 1,
    extendNew: 0,
    extendRev: 0,
  };

  const decksMap = { '1': defaultDeckEntry };
  if (!isDefaultDeck) {
    decksMap[String(deckId)] = {
      ...defaultDeckEntry,
      id: deckId,
      name: safeDeckName,
      desc: 'Exported from Inkloom (墨图)',
    };
  }

  const confJson = {
    activeDecks: [deckId],
    curDeck: deckId,
    newSpread: 0,
    collapseTime: 1200,
    timeLim: 0,
    estTimes: true,
    dueCounts: true,
    curModel: modelId,
    nextPos: preparedCards.length + 1,
    sortType: 'noteFld',
    sortBackwards: false,
    addToCur: true,
  };

  const dconfJson = {
    '1': {
      id: 1,
      mod: crtSec,
      name: 'Default',
      usn: -1,
      maxTaken: 60,
      autoplay: true,
      timer: 0,
      replayq: true,
      new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
      rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
      lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
      dyn: false,
    },
  };

  const noteRows = [];
  const cardRows = [];
  const allTagRegistry = {};

  for (let idx = 0; idx < preparedCards.length; idx++) {
    const item = preparedCards[idx];
    const noteId = baseMs + (idx + 1) * 10;
    const cardId = noteId + 1;
    const frontHtml = String(item.frontHtml || '').trim();
    const backHtml = String(item.backHtml || '').trim();
    const sfld = stripHtmlForAnkiSortField(frontHtml);
    const csum = computeAnkiFieldChecksum(sfld);
    const guid = computeAnkiGuid10(`${safeDeckName}:${idx}:${sfld}`);

    const cleanTags = Array.isArray(item.tags) ? item.tags.filter(Boolean) : [];
    for (const t of cleanTags) allTagRegistry[t] = 0;
    const ankiTagsField = cleanTags.length ? ` ${cleanTags.join(' ')} ` : '';

    // INTEGER PRIMARY KEY column 0 is stored as NULL in SQLite record (value lives in rowid)
    noteRows.push({
      rowid: noteId,
      columns: [
        null, // id (rowid alias)
        guid,
        modelId,
        crtSec,
        -1,
        ankiTagsField,
        `${frontHtml}\x1f${backHtml}`,
        sfld,
        csum,
        0,
        '',
      ],
    });

    const reps = Math.max(0, Number(item.schedule?.reps) || 0);
    const interval = Math.max(1, Math.round(Number(item.schedule?.interval) || 1));
    const ease = Math.min(3.5, Math.max(1.3, Number(item.schedule?.ease) || 2.5));
    const factorPermille = Math.round(ease * 1000);
    const dueIso = item.schedule?.due || today;
    const dueSec = parseIsoDayUtcSeconds(dueIso);
    const dueOffsetDays = Math.max(0, Math.round((dueSec - crtSec) / 86400));

    const cardType = reps > 0 ? 2 : 0;
    const cardQueue = reps > 0 ? 2 : 0;
    const cardDue = reps > 0 ? dueOffsetDays : idx + 1;
    const cardIvl = reps > 0 ? interval : 0;

    cardRows.push({
      rowid: cardId,
      columns: [
        null, // id (rowid alias)
        noteId,
        deckId,
        0, // ord
        crtSec,
        -1, // usn
        cardType,
        cardQueue,
        cardDue,
        cardIvl,
        factorPermille,
        reps,
        0, // lapses
        0, // left
        0, // odue
        0, // odid
        0, // flags
        '', // data
      ],
    });
  }

  const colRow = {
    rowid: 1,
    columns: [
      null, // id = 1 (rowid alias)
      crtSec,
      baseMs,
      baseMs,
      11, // Anki schema version 11
      0,
      0,
      0,
      JSON.stringify(confJson),
      JSON.stringify(basicModel),
      JSON.stringify(decksMap),
      JSON.stringify(dconfJson),
      JSON.stringify(allTagRegistry),
    ],
  };

  return buildSqliteDatabaseBytes([
    {
      name: 'col',
      sql: 'CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null)',
      rows: [colRow],
    },
    {
      name: 'notes',
      sql: 'CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null)',
      rows: noteRows,
    },
    {
      name: 'cards',
      sql: 'CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null)',
      rows: cardRows,
    },
    {
      name: 'revlog',
      sql: 'CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)',
      rows: [],
    },
    {
      name: 'graves',
      sql: 'CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)',
      rows: [],
    },
  ]);
}

/**
 * Parses a genuine SQLite 3 `collection.anki2` / `collection.anki21` byte buffer
 * into structured Anki note/card entries with deck name, tags, and SM-2 scheduling.
 */
export function parseAnkiCollectionSqliteBytes(sqliteBytes, {
  today = '2026-11-23',
  defaultDeckName = 'Anki 导入牌组',
} = {}) {
  const tables = readSqliteTablesFromBytes(sqliteBytes, ['col', 'notes', 'cards']);
  const colRows = tables.col || [];
  const noteRows = tables.notes || [];
  const cardRows = tables.cards || [];

  let crtSec = parseIsoDayUtcSeconds(today);
  const deckNameById = new Map();
  let resolvedDeckName = defaultDeckName;

  if (colRows.length > 0) {
    const colVals = colRows[0].values;
    if (Number.isFinite(Number(colVals[1])) && Number(colVals[1]) > 0) {
      crtSec = Number(colVals[1]);
    }
    if (typeof colVals[10] === 'string' && colVals[10].trim()) {
      try {
        const decksObj = JSON.parse(colVals[10]);
        for (const [didKey, deckInfo] of Object.entries(decksObj || {})) {
          if (deckInfo && typeof deckInfo.name === 'string' && deckInfo.name.trim()) {
            deckNameById.set(String(deckInfo.id ?? didKey), deckInfo.name.trim());
          }
        }
      } catch {}
    }
  }

  // Map nid -> primary card scheduling (ord 0 preferred)
  const cardByNoteId = new Map();
  const deckFrequency = new Map();

  for (const row of cardRows) {
    const vals = row.values;
    const nid = String(vals[1] ?? '');
    const did = String(vals[2] ?? '');
    const ord = Number(vals[3] ?? 0);
    const type = Number(vals[6] ?? 0);
    const dueRaw = Number(vals[8] ?? 0);
    const ivl = Number(vals[9] ?? 0);
    const factor = Number(vals[10] ?? 2500);
    const reps = Number(vals[11] ?? 0);

    if (did) {
      deckFrequency.set(did, (deckFrequency.get(did) || 0) + 1);
    }
    if (!nid) continue;
    if (!cardByNoteId.has(nid) || ord === 0) {
      let dueDateStr = today;
      if (type === 2 && dueRaw >= 0 && dueRaw < 365000) {
        dueDateStr = formatUtcSecondsToIsoDay(crtSec + dueRaw * 86400);
      } else if (dueRaw >= 100000000 && dueRaw < 5000000000) {
        dueDateStr = formatUtcSecondsToIsoDay(dueRaw);
      }
      cardByNoteId.set(nid, {
        did,
        type,
        due: dueDateStr,
        interval: ivl > 0 ? ivl : 1,
        ease: factor >= 1300 ? Math.min(3.5, Math.max(1.3, factor / 1000)) : 2.5,
        reps: Math.max(0, reps),
      });
    }
  }

  // Choose dominant non-Default deck name if present
  const sortedDeckIds = [...deckFrequency.entries()].sort((a, b) => b[1] - a[1]);
  for (const [did] of sortedDeckIds) {
    const dName = deckNameById.get(did);
    if (dName && dName.toLowerCase() !== 'default') {
      resolvedDeckName = dName;
      break;
    }
  }
  if (resolvedDeckName === defaultDeckName) {
    for (const [, dName] of deckNameById) {
      if (dName && dName.toLowerCase() !== 'default') {
        resolvedDeckName = dName;
        break;
      }
    }
  }

  const extractedEntries = [];
  for (const nRow of noteRows) {
    const vals = nRow.values;
    const nid = String(vals[0] ?? nRow.rowid ?? '');
    const rawTagsStr = typeof vals[5] === 'string' ? vals[5].trim() : '';
    const fldsStr = typeof vals[6] === 'string' ? vals[6] : '';
    if (!fldsStr) continue;

    const fields = fldsStr.split('\x1f');
    if (fields.length < 2) continue;
    const frontHtml = fields[0].trim();
    const backHtml = fields[1].trim();
    if (!frontHtml || !backHtml) continue;

    const tags = rawTagsStr ? rawTagsStr.split(/\s+/).filter(Boolean) : [];
    const cardSched = cardByNoteId.get(nid) || null;

    extractedEntries.push({
      noteId: nid,
      frontHtml,
      backHtml,
      tags,
      cardSchedule: cardSched,
    });
  }

  return {
    deckName: resolvedDeckName,
    entries: extractedEntries,
  };
}
