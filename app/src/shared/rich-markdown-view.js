import { parseFrontMatter } from '../../../core/vault-graph.mjs';

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatLatexPreviewString(mathExpr = '') {
  let expr = String(mathExpr || '').trim();
  expr = expr
    .replace(/\\\|\\mathbf\{r\}_i\\\|_2/g, '‖r_i‖₂')
    .replace(/E_\{\\text\{tension\}\}/g, 'E_tension')
    .replace(/\\mathcal\{S\}_\{\\max\}/g, 'S_max')
    .replace(/\\mathcal\{S\}/g, 'S')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\operatorname\{([^}]*)\}/g, '$1');
  for (let pass = 0; pass < 4 && /\\frac\{/.test(expr); pass++) {
    expr = expr.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, num, den) => {
      const n = num.trim();
      const d = den.trim();
      const nWrap = /^[a-zA-Z0-9α-ωΑ-Ωπ∞]+$/.test(n) ? n : `(${n})`;
      const dWrap = /^[a-zA-Z0-9α-ωΑ-Ωπ∞]+$/.test(d) ? d : `(${d})`;
      return `${nWrap}/${dWrap}`;
    });
  }
  expr = expr
    .replace(/\\sqrt\[([^\]]+)\]\{([^{}]*)\}/g, '√[$1]($2)')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\Phi/g, 'Φ')
    .replace(/\\pi/g, 'π')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\kappa/g, 'κ')
    .replace(/\\infty/g, '∞')
    .replace(/\\sum/g, '∑')
    .replace(/\\prod/g, '∏')
    .replace(/\\int/g, '∫')
    .replace(/\\pm/g, '±')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\cdot/g, '·')
    .replace(/\\ge/g, '≥')
    .replace(/\\le/g, '≤')
    .replace(/\\ne/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\longrightarrow/g, '──►')
    .replace(/\\to/g, '→')
    .replace(/\^\\circ/g, '°')
    .replace(/\\left|\\right/g, '')
    .replace(/[\\{}]/g, '')
    .trim();
  return expr;
}

export function renderRichMarkdownSnippet(container, rawText = '', onOpenLink = null) {
  container.replaceChildren();
  const cleaned = String(rawText || '')
    .replace(/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/gi, '【$1】')
    .replace(/(?:^|\s)>\s+/g, ' ')
    .replace(/\s+-\s*\*\*/g, ' · **')
    .replace(/\$\$([^$]+)\$\$/g, (_, mathExpr) => formatLatexPreviewString(mathExpr))
    .replace(/\$([^$]+)\$/g, (_, mathExpr) => formatLatexPreviewString(mathExpr))
    .trim();

  const tokenRe = /(!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`\n]{1,64})`|=+([^=\n]+)=+|(?:\s|^)(#[A-Za-z0-9_\u4e00-\u9fa5/-]{1,28}))/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      container.append(document.createTextNode(cleaned.slice(lastIndex, match.index)));
    }
    if (match[2] !== undefined) {
      const rawTarget = match[2].trim();
      const alias = (match[3] || rawTarget.replace(/^.*?\//, '').replace('#^', ' · ^').replace('#', ' · ')).trim();
      const chip = element('button', 'sr-wikilink-chip', alias);
      chip.type = 'button';
      chip.title = `跳转到笔记：[[${rawTarget}]]`;
      if (onOpenLink) chip.onclick = () => onOpenLink(`[[${rawTarget.replace(/#\^.*$/, '')}]]`);
      container.append(chip);
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const imgChip = element('span', 'ai-inline-tag-pill', `🖼️ 原图：${match[4] || '插图'} (${match[5]})`);
      container.append(imgChip);
    } else if (match[6] !== undefined && match[7] !== undefined) {
      const fileChip = element('span', 'sr-wikilink-chip', `${match[6]} (${match[7]})`);
      fileChip.title = `本地路径：${match[7]}`;
      container.append(fileChip);
    } else if (match[8] !== undefined) {
      container.append(element('strong', 'ai-prose-strong', match[8]));
    } else if (match[9] !== undefined) {
      container.append(element('code', 'sr-inline-code', match[9]));
    } else if (match[10] !== undefined) {
      container.append(element('mark', 'ai-prose-mark', match[10]));
    } else if (match[11] !== undefined) {
      const rawTag = match[11];
      if (rawTag.startsWith(' ')) container.append(document.createTextNode(' '));
      container.append(element('span', 'ai-inline-tag-pill', rawTag.trim()));
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < cleaned.length) {
    container.append(document.createTextNode(cleaned.slice(lastIndex)));
  }
}

export function renderRichMarkdownBody(bodyWrap, bodyMarkdown = '', onOpenLink = null) {
  const lines = String(bodyMarkdown || '').replace(/\r\n/g, '\n').split('\n');
  let listEl = null;
  let calloutLines = [];
  let calloutType = '';
  let calloutTitle = '';
  let tableRows = [];

  const flushList = () => {
    if (listEl) {
      bodyWrap.append(listEl);
      listEl = null;
    }
  };
  const flushTable = () => {
    if (!tableRows.length) return;
    const tbl = element('table', 'ai-doc-table');
    const thead = element('thead');
    const tbody = element('tbody');
    const parseCells = rowLine => {
      const rawCells = [];
      let cur = '';
      let inBracket = 0;
      const stripped = rowLine.replace(/^\||\|$/g, '');
      for (let i = 0; i < stripped.length; i++) {
        const ch = stripped[i];
        if (ch === '[') inBracket++;
        else if (ch === ']') inBracket = Math.max(0, inBracket - 1);
        if (ch === '|' && inBracket === 0) {
          rawCells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      rawCells.push(cur.trim());
      return rawCells;
    };
    const dataRows = tableRows.filter(r => !/^\|?[\s:|-]+\|?$/.test(r));
    dataRows.forEach((rLine, rIdx) => {
      const tr = element('tr');
      for (const cellText of parseCells(rLine)) {
        const cellEl = element(rIdx === 0 ? 'th' : 'td');
        renderRichMarkdownSnippet(cellEl, cellText, onOpenLink);
        tr.append(cellEl);
      }
      if (rIdx === 0) thead.append(tr);
      else tbody.append(tr);
    });
    if (thead.childElementCount) tbl.append(thead);
    if (tbody.childElementCount) tbl.append(tbody);
    bodyWrap.append(tbl);
    tableRows = [];
  };
  const flushCallout = () => {
    if (!calloutLines.length && !calloutTitle) return;
    const box = element('div', 'ai-doc-callout is-' + (calloutType.toLowerCase() || 'note'));
    if (calloutTitle) {
      box.append(element('strong', 'ai-doc-callout-title', calloutTitle));
    }
    const body = element('div', 'ai-doc-callout-body');
    renderRichMarkdownSnippet(body, calloutLines.join(' '), onOpenLink);
    box.append(body);
    bodyWrap.append(box);
    calloutLines = [];
    calloutType = '';
    calloutTitle = '';
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      flushCallout();
      flushTable();
      continue;
    }
    if (line.startsWith('|') && line.endsWith('|')) {
      flushList();
      flushCallout();
      tableRows.push(line);
      continue;
    }
    flushTable();
    const calloutStart = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(line);
    if (calloutStart) {
      flushList();
      flushCallout();
      calloutType = calloutStart[1].toUpperCase();
      calloutTitle = calloutStart[2].trim() || calloutType;
      continue;
    }
    if (line.startsWith('>')) {
      const quoteText = line.replace(/^>\s*/, '').trim();
      if (calloutType || calloutTitle) {
        if (quoteText) calloutLines.push(quoteText);
      } else {
        calloutType = 'NOTE';
        calloutTitle = '引用与提示';
        if (quoteText) calloutLines.push(quoteText);
      }
      continue;
    }
    flushCallout();

    const hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hMatch) {
      flushList();
      const level = hMatch[1].length;
      const hEl = element(level === 1 ? 'h3' : 'h4', `ai-doc-heading is-h${level}`);
      renderRichMarkdownSnippet(hEl, hMatch[2].trim(), onOpenLink);
      bodyWrap.append(hEl);
      continue;
    }

    const taskMatch = /^[-*+]\s+\[([ xX/])\]\s+(.+)$/.exec(line);
    if (taskMatch) {
      if (!listEl) listEl = element('ul', 'ai-doc-list');
      const li = element('li', 'ai-doc-list-item is-task');
      const done = taskMatch[1].toLowerCase() === 'x';
      li.append(element('span', 'ai-doc-task-box' + (done ? ' is-done' : ''), done ? '☑' : '☐'));
      const span = element('span', 'ai-doc-task-text');
      renderRichMarkdownSnippet(span, taskMatch[2].trim(), onOpenLink);
      li.append(span);
      listEl.append(li);
      continue;
    }

    const bulletMatch = /^(?:[-*+]|\d+\.)\s+(.+)$/.exec(line);
    if (bulletMatch) {
      if (!listEl) listEl = element('ul', 'ai-doc-list');
      const li = element('li', 'ai-doc-list-item');
      renderRichMarkdownSnippet(li, bulletMatch[1].trim(), onOpenLink);
      listEl.append(li);
      continue;
    }

    flushList();
    const p = element('p', 'ai-doc-paragraph');
    renderRichMarkdownSnippet(p, line, onOpenLink);
    bodyWrap.append(p);
  }
  flushList();
  flushCallout();
  flushTable();
}

export function renderRichMarkdownDocument(container, markdown = '', {
  headerBadge = '📄 富文本排版预览',
  rawSource = '',
  onOpenLink = null,
} = {}) {
  container.replaceChildren();
  const cleanMd = String(markdown || '').replace(/^\uFEFF/, '');
  const fm = parseFrontMatter(cleanMd);
  const meta = fm.metadata || {};
  const bodyMd = cleanMd.slice(fm.bodyFrom || 0).trim();

  const topHeader = element('div', 'ai-answer-header is-clean-doc-head');
  topHeader.append(element('span', 'ai-answer-status-badge is-grounded', headerBadge));
  const metaParts = [];
  if (meta.status) metaParts.push(meta.status);
  if (meta.window) metaParts.push(meta.window);
  if (meta.date) metaParts.push(meta.date);
  if (metaParts.length) {
    topHeader.append(element('small', 'ai-clean-doc-meta', metaParts.join(' · ')));
  }
  container.append(topHeader);

  const bodyWrap = element('div', 'ai-rich-doc-body');
  renderRichMarkdownBody(bodyWrap, bodyMd || cleanMd, onOpenLink);
  container.append(bodyWrap);

  const rawDrawer = element('details', 'ai-raw-source-drawer');
  rawDrawer.append(
    element('summary', '', '查看底层 Markdown 源码 / Diff 明细（可选）'),
    element('pre', 'ai-raw-source-pre', rawSource || cleanMd),
  );
  container.append(rawDrawer);
}
