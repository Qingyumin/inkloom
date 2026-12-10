import {
  maskInlineCode,
  nonCodeLineRanges,
  normalizeNoteKey,
  parseFrontMatter,
  parseWikiLinkBody,
  stripNumericPrefix,
} from './vault-graph.mjs';
import { getNotePrivacyState } from './karpathy-wiki-chronicle.mjs';
import {
  extractStructuredClaimsFromNote,
  normalizeContradictionUnit,
} from './kiwi-evolution-engine.mjs';

const SYSTEM_WIKI_PATHS = new Set([
  'wiki/index.md',
  'wiki/log.md',
  'wiki/rules.md',
  'wiki/evolution-ledger.md',
  'wiki/flashcards-deck.md',
  'wiki/fsrs-review-log.md',
]);

const GENERIC_SUBJECT_STOPWORDS = new Set([
  '当前', '我们', '系统', '本文', '本篇', '本章', '此处', '其中', '如果', '当在', '因此', '所以', '默认', '所有', '每个', '该项', '这个', '目前',
]);

function normalizePath(p = '') {
  return String(p || '').replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function cleanDisplayTitle(note) {
  const raw = String(note?.cleanTitle || note?.title || note?.stem || note?.name || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return stripNumericPrefix(raw) || raw || '未命名笔记';
}

function isNoteRestrictedForGuardrail(noteOrSource) {
  const src = typeof noteOrSource === 'string'
    ? noteOrSource
    : String(noteOrSource?.source || '');
  const privacy = getNotePrivacyState(noteOrSource);
  const rawPrivate = /^---[\s\S]*?(?:aiAccess\s*:\s*["']?(?:private|none|deny|confidential)["']?|privacy\s*:\s*["']?(?:confidential|private|locked|secret|机密)["']?|private\s*:\s*true|confidential\s*:\s*true|inkloomEncrypted\s*:\s*true)[\s\S]*?---/i.test(src);
  return Boolean(
    privacy.level === 'confidential' ||
    privacy.level === 'private' ||
    privacy.isEncrypted ||
    privacy.encrypted ||
    rawPrivate,
  );
}

function normalizeClaimSubject(raw = '') {
  return stripNumericPrefix(String(raw || '').replace(/^\[\[|\]\]$/g, '').split('|')[0].split('#')[0].trim())
    .replace(/^[·•\-*\s]+|[·•\-*\s]+$/g, '')
    .replace(/^(?:关于|针对|在|对于)/, '')
    .trim();
}

function normalizeClaimAttribute(raw = '') {
  return String(raw || '')
    .replace(/^[\s·:：的之]+|[\s·:：]+$/g, '')
    .replace(/(?:设定|设置|配置|规定|定义|调整|固定|保持|限制|控制)$/, '')
    .trim();
}

function parseIsoDayMs(rawDate = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(rawDate || '').trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

function readFrontMatterScalar(fm, key) {
  const fromMeta = fm?.metadata?.[key];
  if (fromMeta !== undefined && fromMeta !== null && !Array.isArray(fromMeta)) {
    return String(fromMeta).replace(/^["'\s]+|["'\s]+$/g, '').trim();
  }
  const entryVal = fm?.entries?.find(e => e.key === key)?.value;
  return entryVal !== undefined ? String(entryVal).replace(/^["'\s]+|["'\s]+$/g, '').trim() : '';
}

function normalizeFuzzyLinkKey(raw = '') {
  return stripNumericPrefix(String(raw || '').trim())
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/[\s\-_·•()（）[\]【】《》:：/\\]+/g, '')
    .toLocaleLowerCase();
}

function computeEditDistance(a = '', b = '') {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 4) return 99;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const chA = a[i - 1];
    for (let j = 1; j <= b.length; j++) {
      const cost = chA === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function escapeRegexLiteral(text = '') {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseArbitrationRecord(note, noteLookupByTitle) {
  const src = String(note?.source || '');
  const bom = src.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(src.slice(bom));
  const verification = readFrontMatterScalar(fm, 'verification').toLocaleLowerCase();
  if (verification !== 'resolved') return null;

  const subjectComposite = readFrontMatterScalar(fm, 'contradiction_subject');
  if (!subjectComposite || !subjectComposite.includes('::')) return null;
  const [rawSubject, rawAttr] = subjectComposite.split('::');
  const subject = normalizeClaimSubject(rawSubject);
  const attribute = normalizeClaimAttribute(rawAttr);
  if (!subject || !attribute) return null;

  const strategy = readFrontMatterScalar(fm, 'resolution_strategy') || 'unify-to-b';
  const resolvedAt = readFrontMatterScalar(fm, 'resolved_at') || readFrontMatterScalar(fm, 'updated') || '';
  const contradictionKind = readFrontMatterScalar(fm, 'contradiction_kind') || 'quantitative-conflict';

  const sideAMatch = /裁决前口径\s*A\*\*[\s\S]*?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\][^\n]*?第\s*(\d+)\s*行[^\n]*?断言值：\*\*([^*\n]+)\*\*/.exec(src);
  const sideBMatch = /裁决前口径\s*B\*\*[\s\S]*?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\][^\n]*?第\s*(\d+)\s*行[^\n]*?断言值：\*\*([^*\n]+)\*\*/.exec(src);
  const excerptAMatch = /裁决前口径\s*A\*\*[^\n]*\n\s*>\s*([^\r\n]+)/.exec(src);
  const excerptBMatch = /裁决前口径\s*B\*\*[^\n]*\n\s*>\s*([^\r\n]+)/.exec(src);

  const pickB = strategy !== 'unify-to-a';
  const chosenMatch = pickB ? (sideBMatch || sideAMatch) : (sideAMatch || sideBMatch);
  const chosenExcerpt = pickB ? (excerptBMatch?.[1] || excerptAMatch?.[1] || '') : (excerptAMatch?.[1] || excerptBMatch?.[1] || '');
  if (!chosenMatch) return null;

  const canonicalNoteTitle = String(chosenMatch[1] || '').trim();
  const canonicalLine = Number(chosenMatch[2] || 1) || 1;
  const valueDisplay = String(chosenMatch[3] || '').trim();
  if (!valueDisplay || valueDisplay === '见摘录') return null;

  const linkedEvidenceNote = noteLookupByTitle.get(normalizeNoteKey(canonicalNoteTitle)) || note;
  const arbCleanTitle = cleanDisplayTitle(note);
  const arbRelPath = normalizePath(note.relativePath || note.name || '');

  const polExec = /^(必须|强制要求|强制|默认开启|默认启用|原生支持|严禁|禁止|绝不允许|默认关闭|默认禁用|不支持)(.+)$/.exec(valueDisplay);
  if (contradictionKind === 'polarity-conflict' || polExec) {
    const modal = polExec ? polExec[1] : '';
    const isPositive = modal === '必须' || modal === '强制要求' || modal === '强制' || modal === '默认开启' || modal === '默认启用' || modal === '原生支持';
    return {
      claimType: 'polarity',
      subject,
      subjectKey: subject.toLocaleLowerCase(),
      attribute,
      attrKey: attribute.toLocaleLowerCase(),
      numericValue: null,
      canonicalValue: null,
      unitFamily: 'polarity',
      unitDisplay: '',
      valueDisplay,
      polarity: polExec ? (isPositive ? 1 : -1) : 0,
      evidenceNoteId: linkedEvidenceNote?.id || note.id,
      evidenceTitle: cleanDisplayTitle(linkedEvidenceNote || note),
      evidencePath: normalizePath(linkedEvidenceNote?.relativePath || arbRelPath),
      evidenceLine: canonicalLine,
      evidenceSnippet: chosenExcerpt.trim() || `${subject}${attribute}：${valueDisplay}`,
      arbitrationNoteId: note.id,
      arbitrationTitle: arbCleanTitle,
      arbitrationPath: arbRelPath,
      resolvedAt,
      strategy,
    };
  }

  const quantExec = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(valueDisplay);
  if (!quantExec) return null;
  const numVal = Number(quantExec[1]);
  if (!Number.isFinite(numVal)) return null;
  const unitInfo = normalizeContradictionUnit(quantExec[2] || '');

  return {
    claimType: 'quantitative',
    subject,
    subjectKey: subject.toLocaleLowerCase(),
    attribute,
    attrKey: attribute.toLocaleLowerCase(),
    numericValue: numVal,
    canonicalValue: numVal * unitInfo.scale,
    unitFamily: unitInfo.family,
    unitDisplay: unitInfo.display || String(quantExec[2] || '').trim(),
    valueDisplay,
    polarity: 0,
    evidenceNoteId: linkedEvidenceNote?.id || note.id,
    evidenceTitle: cleanDisplayTitle(linkedEvidenceNote || note),
    evidencePath: normalizePath(linkedEvidenceNote?.relativePath || arbRelPath),
    evidenceLine: canonicalLine,
    evidenceSnippet: chosenExcerpt.trim() || `${subject}的${attribute}为 ${valueDisplay}`,
    arbitrationNoteId: note.id,
    arbitrationTitle: arbCleanTitle,
    arbitrationPath: arbRelPath,
    resolvedAt,
    strategy,
  };
}

/**
 * Build a fast, privacy-isolated Truth & Wikilink Index across vault notes
 * for real-time in-place fact & bi-link conflict guardrails (KIWI-510 / ALGO-012).
 */
export function buildVaultGuardrailTruthIndex(notes = [], {
  excludeNoteId = '',
} = {}) {
  const realNotes = (notes || []).filter(n => n && !n.ghost && n.exists !== false);
  const exactLinkKeys = new Set();
  const noteLookupByTitle = new Map();
  const linkCandidates = [];

  for (const note of realNotes) {
    const cleanTitle = cleanDisplayTitle(note);
    const rawTitle = String(note.title || '').trim();
    const stem = String(note.stem || note.name || '').replace(/\.(md|markdown|txt)$/i, '').trim();
    const relNoExt = normalizePath(note.relativePath || '').replace(/\.(md|markdown|txt)$/i, '');
    const aliases = Array.isArray(note.aliases) ? note.aliases : (note.metadata?.aliases || []);

    for (const keySrc of [cleanTitle, rawTitle, stem, relNoExt, ...aliases]) {
      const nk = normalizeNoteKey(keySrc);
      if (nk) {
        exactLinkKeys.add(nk);
        if (!noteLookupByTitle.has(nk)) noteLookupByTitle.set(nk, note);
      }
      const strippedNk = normalizeNoteKey(stripNumericPrefix(keySrc));
      if (strippedNk) {
        exactLinkKeys.add(strippedNk);
        if (!noteLookupByTitle.has(strippedNk)) noteLookupByTitle.set(strippedNk, note);
      }
    }

    if (note.id !== excludeNoteId && !isNoteRestrictedForGuardrail(note)) {
      const fuzzyKeys = new Set();
      for (const label of [cleanTitle, rawTitle, stem, ...aliases]) {
        const fk = normalizeFuzzyLinkKey(label);
        if (fk.length >= 2) fuzzyKeys.add(fk);
      }
      if (fuzzyKeys.size > 0) {
        linkCandidates.push({
          noteId: note.id,
          cleanTitle,
          relativePath: normalizePath(note.relativePath || note.name || ''),
          degree: Number(note.degree || 0),
          fuzzyKeys: [...fuzzyKeys],
        });
      }
    }
  }

  const resolvedArbitrations = new Map();
  const claimsByGroup = new Map();

  for (const note of realNotes) {
    if (isNoteRestrictedForGuardrail(note)) continue;
    const rel = normalizePath(note.relativePath || note.name || '');
    const relLower = rel.toLocaleLowerCase();

    if (relLower.startsWith('wiki/arbitrations/') || String(note.metadata?.category || '').toLocaleLowerCase() === 'wiki-arbitration') {
      const arb = parseArbitrationRecord(note, noteLookupByTitle);
      if (arb) {
        const key = `${arb.claimType}::${arb.subjectKey}::${arb.attrKey}`;
        resolvedArbitrations.set(key, arb);
      }
      continue;
    }

    if (note.id === excludeNoteId) continue;
    if (SYSTEM_WIKI_PATHS.has(relLower) || relLower.startsWith('wiki/bridges/')) continue;

    for (const claim of extractStructuredClaimsFromNote(note)) {
      if (claim.isDeprecated) continue;
      const gKey = `${claim.claimType}::${claim.subjectKey}::${claim.attrKey}`;
      if (!claimsByGroup.has(gKey)) claimsByGroup.set(gKey, []);
      claimsByGroup.get(gKey).push(claim);
    }
  }

  return {
    exactLinkKeys,
    linkCandidates,
    resolvedArbitrations,
    claimsByGroup,
    stats: {
      indexedPublicClaimGroups: claimsByGroup.size,
      resolvedArbitrationCount: resolvedArbitrations.size,
      linkCandidateCount: linkCandidates.length,
    },
  };
}

function findSpanOffsetInRawLine(rawLine = '', valueDisplay = '', claimType = 'quantitative') {
  const lineStr = String(rawLine || '');
  const valStr = String(valueDisplay || '').trim();
  if (!lineStr || !valStr) return { fromOffset: 0, toOffset: lineStr.length };

  if (claimType === 'quantitative') {
    const qParts = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(valStr);
    if (qParts) {
      const numEsc = escapeRegexLiteral(qParts[1]);
      const unitEsc = qParts[2] ? `\\s*${escapeRegexLiteral(qParts[2].trim())}` : '';
      const cueRe = new RegExp(
        `(?:设定?为|设置为|定为|固定为|调整为|更新为|不超过|上限为|下限为|等于|为|是|[:：=])\\s*(?:\\*\\*)?(${numEsc}${unitEsc})(?:\\*\\*)?(?![0-9A-Za-z])`,
      );
      const m = cueRe.exec(lineStr);
      if (m && m[1]) {
        const subIdx = lineStr.indexOf(m[1], m.index);
        if (subIdx >= 0) {
          return { fromOffset: subIdx, toOffset: subIdx + m[1].length };
        }
      }
      const bareRe = new RegExp(`(${numEsc}${unitEsc})(?![0-9A-Za-z])`);
      const bm = bareRe.exec(lineStr);
      if (bm && bm[1]) {
        return { fromOffset: bm.index, toOffset: bm.index + bm[1].length };
      }
    }
  }

  if (claimType === 'polarity') {
    const modalMatch = /^(必须|强制要求|强制|默认开启|默认启用|原生支持|严禁|禁止|绝不允许|默认关闭|默认禁用|不支持)(.+)$/.exec(valStr);
    if (modalMatch) {
      const modalEsc = escapeRegexLiteral(modalMatch[1]);
      const predEsc = escapeRegexLiteral(modalMatch[2].trim());
      const polRe = new RegExp(`(?:\\*\\*)?${modalEsc}(?:\\*\\*)?\\s*${predEsc}`);
      const pm = polRe.exec(lineStr);
      if (pm) {
        return { fromOffset: pm.index, toOffset: pm.index + pm[0].length };
      }
    }
  }

  const idx = lineStr.lastIndexOf(valStr);
  if (idx >= 0) {
    return { fromOffset: idx, toOffset: idx + valStr.length };
  }
  return { fromOffset: 0, toOffset: lineStr.length };
}

function extractLocalClaimsWithOffsets(sourceText = '', activeNoteMeta = {}) {
  const src = String(sourceText || '');
  if (!src || isNoteRestrictedForGuardrail(src)) return [];

  const bom = src.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(src.slice(bom));
  const bodyFrom = bom + fm.bodyFrom;
  const entryMap = {};
  for (const entry of fm.entries || []) {
    if (entry?.key) entryMap[String(entry.key).trim().toLowerCase()] = entry.value;
  }

  const statusStr = String(
    activeNoteMeta?.status || fm.metadata?.status || entryMap.status || '',
  ).trim().toLocaleLowerCase();
  if (/^(?:deprecated|outdated|obsolete|archived|superseded|已废弃|已过期|旧版|归档)$/.test(statusStr)) {
    return [];
  }

  const noteDate = String(
    activeNoteMeta?.date || fm.metadata?.date || entryMap.date || fm.metadata?.updated || entryMap.updated || '',
  ).trim().slice(0, 10);
  const noteTitle = cleanDisplayTitle({
    cleanTitle: activeNoteMeta?.cleanTitle,
    title: fm.metadata?.title || activeNoteMeta?.title,
    name: activeNoteMeta?.name || activeNoteMeta?.relativePath,
  });

  const ranges = nonCodeLineRanges(src, bodyFrom);
  const localClaims = [];
  let sectionWikiSubject = '';

  for (const r of ranges) {
    const rawLine = String(r.text || '');
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.length < 5 || trimmed.length > 320) continue;
    if (/^[-*_]{3,}$/.test(trimmed) || trimmed.startsWith('|---') || trimmed.startsWith('<!--')) continue;
    if (/^>\s*\[!(?:WARNING|CAUTION|TIP)\]\s*KIWI/.test(trimmed)) continue;
    if (/(?:历史归档口径|历史口径归档|已演进替代|@deprecated-claim)/i.test(trimmed)) continue;

    const headingMatch = /^#{1,6}\s+(.+?)$/.exec(trimmed);
    if (headingMatch) {
      const hLink = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/.exec(headingMatch[1]);
      sectionWikiSubject = hLink ? normalizeClaimSubject(hLink[1]) : normalizeClaimSubject(headingMatch[1]);
      continue;
    }

    const maskedRaw = maskInlineCode(rawLine);
    const cleanLine = maskedRaw
      .trim()
      .replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.、]\s+)/, '')
      .replace(/^>\s*/, '')
      .replace(/\*\*/g, '')
      .trim();

    const wikiSpans = [];
    let lastWikiIdx = 0;
    let linePlain = '';
    const wikiStripRe = /\[\[([^\]|#]+)(?:\|([^\]]+))?(?:#[^\]]*)?\]\]/g;
    let wm;
    while ((wm = wikiStripRe.exec(cleanLine)) !== null) {
      linePlain += cleanLine.slice(lastWikiIdx, wm.index);
      const display = wm[2] || wm[1];
      const subj = normalizeClaimSubject(wm[1]);
      if (subj) {
        wikiSpans.push({ subj, start: linePlain.length, end: linePlain.length + display.length });
      }
      linePlain += display;
      lastWikiIdx = wm.index + wm[0].length;
    }
    linePlain += cleanLine.slice(lastWikiIdx);
    const resolvePrecedingWikiSubject = matchEnd => {
      for (let i = wikiSpans.length - 1; i >= 0; i--) {
        if (wikiSpans[i].start < matchEnd) return wikiSpans[i].subj;
      }
      return '';
    };

    const quantProseRe = /(?:^|[，。；、：:\s])([\u4e00-\u9fa5A-Za-z0-9_-]{2,20}?)(?:的|之)?([\u4e00-\u9fa5A-Za-z0-9_-]{2,16}?(?:上限|下限|阈值|窗口|周期|延迟|容量|权重|比例|预算|并发|间隔|超时|大小|保留期|留存率|维度|步长|温度|时长|频率|次数|限额))(?:统一|默认|应当|均)?(?:设定?为|设置为|定为|固定为|调整为|更新为|不超过|上限为|下限为|等于|为|是|[:：=])\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z%]+|毫秒|秒|分钟|小时|天|日|周|词元|百分比|元|次|个|条|路|篇|项|维)?/g;
    let qMatch;
    let matchedQuantOnLine = false;
    while ((qMatch = quantProseRe.exec(linePlain)) !== null) {
      const explicitWikiSubject = resolvePrecedingWikiSubject(qMatch.index + qMatch[0].length);
      const candSubj = explicitWikiSubject || normalizeClaimSubject(qMatch[1]) || sectionWikiSubject || noteTitle;
      let rawAttr = qMatch[2];
      if (explicitWikiSubject) {
        const combined = `${qMatch[1]}${qMatch[2]}`;
        if (combined.startsWith(explicitWikiSubject)) {
          const tail = combined.slice(explicitWikiSubject.length).replace(/^[的之\s·]+/, '');
          if (tail.length >= 2) rawAttr = tail;
        }
      }
      const candAttr = normalizeClaimAttribute(rawAttr);
      const numVal = Number(qMatch[3]);
      if (!candSubj || GENERIC_SUBJECT_STOPWORDS.has(candSubj) || !candAttr || !Number.isFinite(numVal)) continue;
      const unitInfo = normalizeContradictionUnit(qMatch[4] || '');
      const valueDisplay = `${qMatch[3]}${qMatch[4] ? ' ' + qMatch[4].trim() : ''}`;
      const span = findSpanOffsetInRawLine(rawLine, valueDisplay, 'quantitative');
      localClaims.push({
        claimType: 'quantitative',
        subject: candSubj,
        subjectKey: candSubj.toLocaleLowerCase(),
        attribute: candAttr,
        attrKey: candAttr.toLocaleLowerCase(),
        numericValue: numVal,
        canonicalValue: numVal * unitInfo.scale,
        unitFamily: unitInfo.family,
        unitDisplay: unitInfo.display || (qMatch[4] || ''),
        valueDisplay,
        polarity: 0,
        noteDate,
        lineNumber: r.lineNum,
        lineFrom: r.from,
        lineTo: r.to,
        from: r.from + span.fromOffset,
        to: r.from + span.toOffset,
        rawLine,
      });
      matchedQuantOnLine = true;
    }

    if (!matchedQuantOnLine) {
      const kvRe = /^([\u4e00-\u9fa5A-Za-z0-9_·\s-]{2,28})\s*[：:=]\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z%]+|毫秒|秒|分钟|小时|天|日|周|词元|百分比|元|次|个|条|路|篇|项|维)?(?:\s*[（(].*[)）])?$/;
      const kvMatch = kvRe.exec(linePlain);
      if (kvMatch) {
        const explicitWikiSubject = resolvePrecedingWikiSubject(kvMatch.index + kvMatch[1].length + 1);
        const keyPart = kvMatch[1].trim();
        let candSubj = explicitWikiSubject || sectionWikiSubject || noteTitle;
        let candAttr = keyPart;
        if (keyPart.includes('·')) {
          const [sPart, aPart] = keyPart.split('·');
          if (normalizeClaimSubject(sPart)) candSubj = normalizeClaimSubject(sPart);
          if (normalizeClaimAttribute(aPart)) candAttr = normalizeClaimAttribute(aPart);
        }
        candAttr = normalizeClaimAttribute(candAttr);
        const numVal = Number(kvMatch[2]);
        if (candSubj && !GENERIC_SUBJECT_STOPWORDS.has(candSubj) && candAttr.length >= 2 && Number.isFinite(numVal)) {
          const unitInfo = normalizeContradictionUnit(kvMatch[3] || '');
          const valueDisplay = `${kvMatch[2]}${kvMatch[3] ? ' ' + kvMatch[3].trim() : ''}`;
          const span = findSpanOffsetInRawLine(rawLine, valueDisplay, 'quantitative');
          localClaims.push({
            claimType: 'quantitative',
            subject: candSubj,
            subjectKey: candSubj.toLocaleLowerCase(),
            attribute: candAttr,
            attrKey: candAttr.toLocaleLowerCase(),
            numericValue: numVal,
            canonicalValue: numVal * unitInfo.scale,
            unitFamily: unitInfo.family,
            unitDisplay: unitInfo.display || (kvMatch[3] || ''),
            valueDisplay,
            polarity: 0,
            noteDate,
            lineNumber: r.lineNum,
            lineFrom: r.from,
            lineTo: r.to,
            from: r.from + span.fromOffset,
            to: r.from + span.toOffset,
            rawLine,
          });
        }
      }
    }

    const polarityRe = /(?:^|[，。；\s])([\u4e00-\u9fa5A-Za-z0-9_-]{2,20}?)(?:在[\u4e00-\u9fa5A-Za-z0-9_-]{1,12}?(?:阶段|模式下|期间|时))?(必须|强制要求|强制|默认开启|默认启用|原生支持|严禁|禁止|绝不允许|默认关闭|默认禁用|不支持)([\u4e00-\u9fa5A-Za-z0-9_-]{2,18})/;
    const polMatch = polarityRe.exec(linePlain);
    if (polMatch) {
      const explicitWikiSubject = resolvePrecedingWikiSubject(polMatch.index + polMatch[0].length);
      const candSubj = explicitWikiSubject || normalizeClaimSubject(polMatch[1]) || sectionWikiSubject;
      const modal = polMatch[2];
      let predicate = polMatch[3]
        .replace(/[，。；！？].*$/, '')
        .trim();
      if ((modal === '默认开启' || modal === '默认关闭') && predicate) {
        predicate = `默认开关·${predicate}`;
      } else if ((modal === '默认启用' || modal === '默认禁用') && predicate) {
        predicate = `默认启用·${predicate}`;
      } else if ((modal === '原生支持' || modal === '不支持') && predicate) {
        predicate = `支持性·${predicate}`;
      }
      const isPositive = modal === '必须' || modal === '强制要求' || modal === '强制' || modal === '默认开启' || modal === '默认启用' || modal === '原生支持';
      if (candSubj && !GENERIC_SUBJECT_STOPWORDS.has(candSubj) && predicate.length >= 2) {
        const valueDisplay = `${modal}${polMatch[3].replace(/[，。；！？].*$/, '').trim()}`;
        const span = findSpanOffsetInRawLine(rawLine, valueDisplay, 'polarity');
        localClaims.push({
          claimType: 'polarity',
          subject: candSubj,
          subjectKey: candSubj.toLocaleLowerCase(),
          attribute: predicate,
          attrKey: predicate.toLocaleLowerCase(),
          numericValue: null,
          canonicalValue: null,
          unitFamily: 'polarity',
          unitDisplay: '',
          valueDisplay,
          polarity: isPositive ? 1 : -1,
          noteDate,
          lineNumber: r.lineNum,
          lineFrom: r.from,
          lineTo: r.to,
          from: r.from + span.fromOffset,
          to: r.from + span.toOffset,
          rawLine,
        });
      }
    }
  }

  return localClaims;
}

function claimsConflict(localClaim, refClaim) {
  if (localClaim.claimType !== refClaim.claimType) return false;
  if (localClaim.claimType === 'quantitative') {
    if (localClaim.unitFamily !== refClaim.unitFamily) return false;
    const maxAbs = Math.max(Math.abs(localClaim.canonicalValue), Math.abs(refClaim.canonicalValue), 1e-6);
    const diffAbs = Math.abs(localClaim.canonicalValue - refClaim.canonicalValue);
    return diffAbs > 1e-6 && (diffAbs / maxAbs) >= 0.05;
  }
  if (localClaim.claimType === 'polarity') {
    return localClaim.polarity * refClaim.polarity < 0;
  }
  return false;
}

function findNearMatchLinkCandidate(rawTarget = '', truthIndex, resolveTarget) {
  const target = String(rawTarget || '').trim();
  if (!target || target.length < 2) return null;
  if (/^(?:https?:|mailto:|data:)/i.test(target)) return null;
  if (/\.(?:png|jpe?g|gif|webp|svg|pdf|mp3|wav|ogg|mp4)$/i.test(target)) return null;

  if (typeof resolveTarget === 'function') {
    const res = resolveTarget(target, '');
    if (res?.exists) return null;
  } else if (truthIndex?.exactLinkKeys) {
    const nk = normalizeNoteKey(target);
    const strippedNk = normalizeNoteKey(stripNumericPrefix(target));
    if (truthIndex.exactLinkKeys.has(nk) || (strippedNk && truthIndex.exactLinkKeys.has(strippedNk))) {
      return null;
    }
  }

  const fk = normalizeFuzzyLinkKey(target);
  if (fk.length < 2) return null;

  let best = null;
  for (const cand of truthIndex?.linkCandidates || []) {
    for (const cfk of cand.fuzzyKeys) {
      let score = 0;
      if (fk === cfk) {
        score = 0.98;
      } else {
        const maxLen = Math.max(fk.length, cfk.length);
        const minLen = Math.min(fk.length, cfk.length);
        const dist = computeEditDistance(fk, cfk);
        const maxAllowedDist = maxLen <= 4 ? 1 : maxLen <= 9 ? 2 : 3;
        if (dist <= maxAllowedDist && (1 - dist / maxLen) >= 0.72) {
          score = 0.82 + (1 - dist / maxLen) * 0.14;
        } else if (minLen >= 3 && (cfk.includes(fk) || fk.includes(cfk)) && (minLen / maxLen) >= 0.66) {
          score = 0.78 + (minLen / maxLen) * 0.12;
        }
      }
      if (score > 0 && (!best || score > best.score || (score === best.score && cand.degree > best.degree))) {
        best = {
          noteId: cand.noteId,
          cleanTitle: cand.cleanTitle,
          relativePath: cand.relativePath,
          degree: cand.degree,
          score,
        };
      }
    }
  }

  return best;
}

/**
 * Scan active Markdown source in real-time for:
 * 1) `resolved-arbitration-drift`: contradicts a `verification: resolved` KIWI arbitration
 * 2) `peer-claim-conflict`: contradicts another public vault note's quantitative/polarity claim
 * 3) `repairable-wikilink`: ghost `[[Target]]` with a high-confidence existing vault target
 */
export function scanInlineGuardrailIssues(sourceText = '', activeNoteMeta = {}, truthIndex = null, {
  ignoredKeys = null,
  resolveTarget = null,
  maxIssues = 24,
} = {}) {
  const src = String(sourceText || '');
  if (!src || !truthIndex || isNoteRestrictedForGuardrail(src)) return [];

  const rel = normalizePath(activeNoteMeta?.relativePath || activeNoteMeta?.name || '').toLocaleLowerCase();
  if (SYSTEM_WIKI_PATHS.has(rel) || rel.startsWith('wiki/arbitrations/') || rel.startsWith('wiki/bridges/')) {
    return [];
  }

  const ignored = ignoredKeys instanceof Set ? ignoredKeys : new Set(ignoredKeys || []);
  const issues = [];
  const occupiedSpans = [];

  const overlapsExisting = (from, to) => occupiedSpans.some(([s, e]) => from < e && to > s);

  const localClaims = extractLocalClaimsWithOffsets(src, activeNoteMeta);
  for (const lc of localClaims) {
    if (lc.from >= lc.to || overlapsExisting(lc.from, lc.to)) continue;
    const gKey = `${lc.claimType}::${lc.subjectKey}::${lc.attrKey}`;

    let arb = truthIndex.resolvedArbitrations?.get(gKey);
    if (!arb && truthIndex.resolvedArbitrations) {
      for (const candidateArb of truthIndex.resolvedArbitrations.values()) {
        if (
          candidateArb.claimType === lc.claimType &&
          candidateArb.subjectKey === lc.subjectKey &&
          (lc.attrKey === candidateArb.attrKey || lc.attrKey.endsWith(candidateArb.attrKey) || candidateArb.attrKey.endsWith(lc.attrKey))
        ) {
          arb = candidateArb;
          break;
        }
      }
    }
    if (arb && claimsConflict(lc, arb)) {
      const ignoreKey = `arb::${gKey}::${lc.valueDisplay}`;
      if (!ignored.has(ignoreKey)) {
        occupiedSpans.push([lc.from, lc.to]);
        issues.push({
          id: `guardrail-${lc.from}-${lc.to}`,
          ignoreKey,
          kind: 'resolved-arbitration-drift',
          kindLabel: '已裁决权威口径偏离',
          severity: 'high',
          claimType: lc.claimType,
          from: lc.from,
          to: lc.to,
          lineFrom: lc.lineFrom,
          lineTo: lc.lineTo,
          lineNumber: lc.lineNumber,
          matchedText: src.slice(lc.from, lc.to),
          subject: lc.subject,
          attribute: lc.attribute,
          currentValue: lc.valueDisplay,
          canonicalValue: arb.valueDisplay,
          evidenceNoteId: arb.evidenceNoteId,
          evidenceTitle: arb.evidenceTitle,
          evidencePath: arb.evidencePath,
          evidenceLine: arb.evidenceLine,
          evidenceSnippet: arb.evidenceSnippet,
          arbitrationNoteId: arb.arbitrationNoteId,
          arbitrationTitle: arb.arbitrationTitle,
          arbitrationPath: arb.arbitrationPath,
          primaryActionType: 'accept-canonical',
          primaryActionLabel: `采纳裁决值「${arb.valueDisplay}」`,
          secondaryActionType: 'annotate-historical',
          secondaryActionLabel: '加注历史归档口径',
        });
        if (issues.length >= maxIssues) return issues;
        continue;
      }
    }

    const peerGroup = truthIndex.claimsByGroup?.get(gKey) || [];
    const conflictingPeers = peerGroup.filter(peer => peer.noteId !== activeNoteMeta?.id && claimsConflict(lc, peer));
    if (conflictingPeers.length > 0) {
      conflictingPeers.sort((a, b) => {
        const msA = parseIsoDayMs(a.noteDate) || 0;
        const msB = parseIsoDayMs(b.noteDate) || 0;
        if (msA !== msB) return msB - msA;
        return Number(b.hasExplicitLink) - Number(a.hasExplicitLink);
      });
      const bestPeer = conflictingPeers[0];
      const ignoreKey = `peer::${gKey}::${lc.valueDisplay}::${bestPeer.valueDisplay}`;
      if (!ignored.has(ignoreKey)) {
        const localMs = parseIsoDayMs(lc.noteDate);
        const peerMs = parseIsoDayMs(bestPeer.noteDate);
        const isStaleLocal = localMs !== null && peerMs !== null && (peerMs - localMs) >= 7 * 86400000;
        occupiedSpans.push([lc.from, lc.to]);
        issues.push({
          id: `guardrail-${lc.from}-${lc.to}`,
          ignoreKey,
          kind: 'peer-claim-conflict',
          kindLabel: isStaleLocal ? '新旧版本口径演进分歧' : (lc.claimType === 'polarity' ? '跨篇规范极性冲突' : '跨篇数值事实冲突'),
          severity: 'medium',
          claimType: lc.claimType,
          from: lc.from,
          to: lc.to,
          lineFrom: lc.lineFrom,
          lineTo: lc.lineTo,
          lineNumber: lc.lineNumber,
          matchedText: src.slice(lc.from, lc.to),
          subject: lc.subject,
          attribute: lc.attribute,
          currentValue: lc.valueDisplay,
          canonicalValue: bestPeer.valueDisplay,
          evidenceNoteId: bestPeer.noteId,
          evidenceTitle: bestPeer.noteTitle,
          evidencePath: bestPeer.relativePath,
          evidenceLine: bestPeer.line || 1,
          evidenceSnippet: bestPeer.snippet || `${bestPeer.subject} · ${bestPeer.attribute}：${bestPeer.valueDisplay}`,
          arbitrationNoteId: '',
          arbitrationTitle: '',
          arbitrationPath: '',
          primaryActionType: 'accept-canonical',
          primaryActionLabel: `对齐为《${bestPeer.noteTitle}》口径「${bestPeer.valueDisplay}」`,
          secondaryActionType: 'annotate-historical',
          secondaryActionLabel: '保留原值并加注历史口径',
        });
        if (issues.length >= maxIssues) return issues;
      }
    }
  }

  const bom = src.startsWith('\uFEFF') ? 1 : 0;
  const fm = parseFrontMatter(src.slice(bom));
  const bodyFrom = bom + fm.bodyFrom;
  for (const r of nonCodeLineRanges(src, bodyFrom)) {
    const masked = maskInlineCode(r.text);
    for (const match of masked.matchAll(/(!?)\[\[([^\][\n]+?)\]\]/g)) {
      const fullFrom = r.from + match.index;
      const fullTo = fullFrom + match[0].length;
      if (overlapsExisting(fullFrom, fullTo)) continue;
      const parsed = parseWikiLinkBody(match[2]);
      if (!parsed.target) continue;

      const candidate = findNearMatchLinkCandidate(parsed.target, truthIndex, resolveTarget);
      if (!candidate) continue;

      const ignoreKey = `link::${parsed.target.toLocaleLowerCase()}::${candidate.cleanTitle.toLocaleLowerCase()}`;
      if (ignored.has(ignoreKey)) continue;

      occupiedSpans.push([fullFrom, fullTo]);
      const rebuiltInner = `${candidate.cleanTitle}${parsed.heading ? '#' + parsed.heading : ''}${parsed.alias ? '|' + parsed.alias : ''}`;
      const rebuiltToken = `${match[1]}[[${rebuiltInner}]]`;
      issues.push({
        id: `guardrail-${fullFrom}-${fullTo}`,
        ignoreKey,
        kind: 'repairable-wikilink',
        kindLabel: '疑似断链目标可对齐',
        severity: 'info',
        claimType: 'wikilink',
        from: fullFrom,
        to: fullTo,
        lineFrom: r.from,
        lineTo: r.to,
        lineNumber: r.lineNum,
        matchedText: src.slice(fullFrom, fullTo),
        subject: parsed.target,
        attribute: '双链目标',
        currentValue: `[[${parsed.target}]]`,
        canonicalValue: rebuiltToken,
        suggestedTargetTitle: candidate.cleanTitle,
        evidenceNoteId: candidate.noteId,
        evidenceTitle: candidate.cleanTitle,
        evidencePath: candidate.relativePath,
        evidenceLine: 1,
        evidenceSnippet: `库内已存在高度近似笔记《${candidate.cleanTitle}》（${candidate.relativePath}）`,
        arbitrationNoteId: '',
        arbitrationTitle: '',
        arbitrationPath: '',
        primaryActionType: 'retarget-wikilink',
        primaryActionLabel: `修正双链为 [[${candidate.cleanTitle}]]`,
        secondaryActionType: '',
        secondaryActionLabel: '',
      });
      if (issues.length >= maxIssues) return issues;
    }
  }

  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  return issues;
}

/**
 * Apply a surgical, reversible in-place fix for a guardrail issue.
 * Preserves UTF-8 BOM, CRLF/LF line endings, and exact surrounding text.
 */
export function applyInlineGuardrailFix(sourceText = '', issue = null, actionType = '') {
  const src = String(sourceText || '');
  if (!src || !issue) {
    return { ok: false, reason: 'missing-input' };
  }

  const effectiveAction = actionType || issue.primaryActionType;

  if (effectiveAction === 'accept-canonical') {
    if (issue.from < 0 || issue.to > src.length || issue.from >= issue.to) {
      return { ok: false, reason: 'invalid-span' };
    }
    const currentSlice = src.slice(issue.from, issue.to);
    if (issue.matchedText && currentSlice !== issue.matchedText) {
      return { ok: false, reason: 'source-drifted' };
    }
    const insert = String(issue.canonicalValue || '').trim();
    if (!insert || insert === currentSlice) {
      return { ok: false, reason: 'noop-replacement' };
    }
    const nextSource = `${src.slice(0, issue.from)}${insert}${src.slice(issue.to)}`;
    return {
      ok: true,
      actionType: effectiveAction,
      previousSource: src,
      nextSource,
      change: { from: issue.from, to: issue.to, insert },
      summary: `已将「${currentSlice}」校准为「${insert}」`,
    };
  }

  if (effectiveAction === 'retarget-wikilink') {
    if (issue.from < 0 || issue.to > src.length || issue.from >= issue.to) {
      return { ok: false, reason: 'invalid-span' };
    }
    const currentSlice = src.slice(issue.from, issue.to);
    if (issue.matchedText && currentSlice !== issue.matchedText) {
      return { ok: false, reason: 'source-drifted' };
    }
    const insert = String(issue.canonicalValue || '').trim();
    if (!insert || insert === currentSlice) {
      return { ok: false, reason: 'noop-replacement' };
    }
    const nextSource = `${src.slice(0, issue.from)}${insert}${src.slice(issue.to)}`;
    return {
      ok: true,
      actionType: effectiveAction,
      previousSource: src,
      nextSource,
      change: { from: issue.from, to: issue.to, insert },
      summary: `已将断链修正为 ${insert}`,
    };
  }

  if (effectiveAction === 'annotate-historical') {
    const lineFrom = Number(issue.lineFrom ?? 0);
    const lineTo = Number(issue.lineTo ?? 0);
    if (lineFrom < 0 || lineTo > src.length || lineFrom > lineTo) {
      return { ok: false, reason: 'invalid-line-span' };
    }
    const currentLine = src.slice(lineFrom, lineTo);
    if (/(?:历史归档口径|历史口径归档|已演进替代|@deprecated-claim)/i.test(currentLine)) {
      return { ok: false, reason: 'already-annotated' };
    }
    const refPart = issue.arbitrationTitle
      ? `详见 [[${issue.evidenceTitle}]] 与 [[${issue.arbitrationTitle}]]`
      : `详见 [[${issue.evidenceTitle}]]`;
    const suffix = `（历史归档口径：现行基准已演进为 ${issue.canonicalValue}，${refPart}） <!-- @deprecated-claim -->`;
    const trimmedRight = currentLine.replace(/[ \t]+$/, '');
    const trailingSpaces = currentLine.slice(trimmedRight.length);
    const nextLine = `${trimmedRight}${suffix}${trailingSpaces}`;
    const nextSource = `${src.slice(0, lineFrom)}${nextLine}${src.slice(lineTo)}`;
    return {
      ok: true,
      actionType: effectiveAction,
      previousSource: src,
      nextSource,
      change: { from: lineFrom, to: lineTo, insert: nextLine },
      summary: `已为第 ${issue.lineNumber || 1} 行加注历史归档口径说明`,
    };
  }

  return { ok: false, reason: 'unsupported-action' };
}
