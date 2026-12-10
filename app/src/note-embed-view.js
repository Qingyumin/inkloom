import { DOMSerializer } from 'prosemirror-model';
import { createElement, ArrowUpRight } from 'lucide';
import { parseDocument, schema } from '../../vendor/inklet/app/src/markdown.js';
import { renderMarkup } from '../../vendor/inklet/app/src/renderers.js';
import { whiteboardFromMarkdown, renderWhiteboardSvgMarkup } from '../../core/whiteboard-document.mjs';
import { executeDataviewQuery } from '../../core/vault-doctor.mjs';
import { executeInkloomQuery } from '../../core/declarative-bases.mjs';
import { parseWikiLinkBody } from '../../core/vault-graph.mjs';

function appendRichDataviewCell(parent, rawText = '', onFollowWikiLink) {
  const str = String(rawText ?? '');
  let lastIndex = 0;
  for (const match of str.matchAll(/\[\[([^\][\n]+?)\]\]/g)) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(str.slice(lastIndex, match.index)));
    }
    const parsed = parseWikiLinkBody(match[1]);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dataview-note-link';
    btn.dataset.dataviewTarget = parsed.target || '';
    btn.dataset.dataviewHeading = parsed.heading || '';
    btn.textContent = parsed.display || parsed.target || match[1];
    btn.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      onFollowWikiLink?.(parsed);
    };
    parent.append(btn);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < str.length) {
    parent.append(document.createTextNode(str.slice(lastIndex)));
  }
}

const expandedDataviewBlocks = new Set();

export function renderInlineDataviewWidget(dqlSource = '', notes = [], {
  onOpenNote,
  onFollowWikiLink,
  allowToggleSource = true,
} = {}) {
  const normalizedKey = String(dqlSource || '').trim();
  const initialExpanded = expandedDataviewBlocks.has(normalizedKey);
  const widget = document.createElement('section');
  widget.className = 'inkloom-dataview-widget';
  widget.contentEditable = 'false';
  widget.dataset.dataviewWidget = 'true';
  widget.dataset.showSource = String(initialExpanded);
  widget.setAttribute('aria-label', 'Dataview 实时查询视图');

  const head = document.createElement('div');
  head.className = 'inkloom-dataview-head';
  const badge = document.createElement('span');
  badge.className = 'inkloom-dataview-badge';
  head.append(badge);

  if (allowToggleSource) {
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'small-command dataview-toggle-src-btn';
    srcBtn.dataset.toggleDataviewSource = 'true';
    srcBtn.textContent = '源码';
    srcBtn.title = '展开或收起上方 Dataview DQL 查询源码块';
    srcBtn.setAttribute('aria-pressed', String(initialExpanded));
    srcBtn.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      const nextShow = widget.dataset.showSource !== 'true';
      if (nextShow) expandedDataviewBlocks.add(normalizedKey);
      else expandedDataviewBlocks.delete(normalizedKey);
      widget.dataset.showSource = String(nextShow);
      srcBtn.setAttribute('aria-pressed', String(nextShow));
    };
    head.append(srcBtn);
  }
  widget.append(head);

  let res;
  try {
    res = executeDataviewQuery(notes, dqlSource);
  } catch (err) {
    head.classList.add('is-error');
    badge.textContent = '⚠️ Dataview DQL 语法诊断';
    const diag = document.createElement('div');
    diag.className = 'dataview-syntax-diagnostic';
    diag.setAttribute('role', 'alert');
    diag.textContent = `语法错误：${err?.message || String(err)}`;
    widget.append(diag);
    return widget;
  }

  badge.textContent = `📊 Dataview ${res.mode} · 共 ${res.rowCount} 项`;
  const body = document.createElement('div');
  body.className = 'inkloom-dataview-body';
  widget.append(body);

  if (!res.rowCount) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = '当前筛选条件下暂无匹配记录';
    body.append(empty);
    return widget;
  }

  const openRowNote = (noteId, title) => {
    if (noteId && onOpenNote) {
      onOpenNote(noteId);
    } else if (title && onFollowWikiLink) {
      onFollowWikiLink({ target: title, heading: '', alias: '', display: title, ghost: false });
    }
  };

  if (res.mode === 'TABLE') {
    const wrap = document.createElement('div');
    wrap.className = 'inkloom-dataview-table-wrap';
    const tbl = document.createElement('table');
    tbl.className = 'inkloom-dataview-table';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    for (const h of res.headers || []) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = h;
      htr.append(th);
    }
    thead.append(htr);
    tbl.append(thead);

    const tbody = document.createElement('tbody');
    for (const row of res.rows || []) {
      const tr = document.createElement('tr');
      if (!res.withoutId) {
        const fileTd = document.createElement('td');
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'dataview-note-link';
        linkBtn.dataset.dataviewNoteId = row.noteId || '';
        linkBtn.textContent = row.title;
        linkBtn.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          openRowNote(row.noteId, row.title);
        };
        fileTd.append(linkBtn);
        tr.append(fileTd);
      }
      for (const cellText of row.cells || []) {
        const td = document.createElement('td');
        appendRichDataviewCell(td, cellText, onFollowWikiLink);
        tr.append(td);
      }
      tbody.append(tr);
    }
    tbl.append(tbody);
    wrap.append(tbl);
    body.append(wrap);
  } else if (res.mode === 'LIST') {
    const ul = document.createElement('ul');
    ul.className = 'inkloom-dataview-list';
    for (const row of res.rows || []) {
      const li = document.createElement('li');
      if (!res.withoutId) {
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'dataview-note-link';
        linkBtn.dataset.dataviewNoteId = row.noteId || '';
        linkBtn.textContent = row.title;
        linkBtn.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          openRowNote(row.noteId, row.title);
        };
        li.append(linkBtn);
        if (row.extra) {
          const meta = document.createElement('span');
          meta.className = 'dataview-list-extra';
          meta.textContent = ` · ${row.extra}`;
          li.append(meta);
        }
      } else {
        appendRichDataviewCell(li, row.extra || row.title, onFollowWikiLink);
      }
      ul.append(li);
    }
    body.append(ul);
  } else if (res.mode === 'TASK') {
    const ul = document.createElement('ul');
    ul.className = 'inkloom-dataview-tasks';
    for (const task of res.rows || []) {
      const li = document.createElement('li');
      if (task.done) li.classList.add('is-done');
      const mark = document.createElement('span');
      mark.className = 'dataview-task-mark';
      mark.textContent = task.done ? '☑' : task.statusChar === '/' ? '◐' : '☐';
      const txt = document.createElement('span');
      txt.className = 'dataview-task-text';
      appendRichDataviewCell(txt, task.text, onFollowWikiLink);
      const srcBtn = document.createElement('button');
      srcBtn.type = 'button';
      srcBtn.className = 'dataview-note-link is-subtle';
      srcBtn.textContent = task.noteTitle;
      srcBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        openRowNote(task.noteId, task.noteTitle);
      };
      li.append(mark, txt, document.createTextNode(' · '), srcBtn);
      ul.append(li);
    }
    body.append(ul);
  }

  return widget;
}

const expandedBasesBlocks = new Set();

export function renderInlineBasesQueryWidget(rawQueryText = '', notesOrGraph = [], {
  activeNoteId = '',
  onOpenNote,
  onFollowWikiLink,
  onUpdateProperty,
  allowToggleSource = true,
} = {}) {
  const normalizedKey = String(rawQueryText || '').trim();
  const initialExpanded = expandedBasesBlocks.has(normalizedKey);
  const widget = document.createElement('section');
  widget.className = 'inkloom-dataview-widget inkloom-bases-widget';
  widget.contentEditable = 'false';
  widget.dataset.basesWidget = 'true';
  widget.dataset.showSource = String(initialExpanded);
  widget.setAttribute('aria-label', 'Bases 声明式关系计算视图');

  const head = document.createElement('div');
  head.className = 'inkloom-dataview-head inkloom-bases-head';
  const badge = document.createElement('span');
  badge.className = 'inkloom-dataview-badge';
  head.append(badge);

  if (allowToggleSource) {
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'small-command dataview-toggle-src-btn';
    srcBtn.dataset.toggleBasesSource = 'true';
    srcBtn.textContent = '源码';
    srcBtn.title = '展开或收起上方 inkloom-query YAML 源码块';
    srcBtn.setAttribute('aria-pressed', String(initialExpanded));
    srcBtn.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      const nextShow = widget.dataset.showSource !== 'true';
      if (nextShow) expandedBasesBlocks.add(normalizedKey);
      else expandedBasesBlocks.delete(normalizedKey);
      widget.dataset.showSource = String(nextShow);
      srcBtn.setAttribute('aria-pressed', String(nextShow));
    };
    head.append(srcBtn);
  }
  widget.append(head);

  let res;
  try {
    res = executeInkloomQuery(notesOrGraph, rawQueryText, { activeNoteId });
  } catch (err) {
    head.classList.add('is-error');
    badge.textContent = '⚠️ Bases 语法诊断';
    const diag = document.createElement('div');
    diag.className = 'dataview-syntax-diagnostic';
    diag.setAttribute('role', 'alert');
    diag.textContent = err?.message || String(err);
    widget.append(diag);
    return widget;
  }

  badge.textContent = `🧮 ${res.spec.title} · 共 ${res.rowCount} 项`;
  const body = document.createElement('div');
  body.className = 'inkloom-dataview-body inkloom-bases-body';
  widget.append(body);

  if (!res.rowCount) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = '当前声明式筛选条件下暂无匹配笔记';
    body.append(empty);
    return widget;
  }

  const openRowNote = (noteId, title) => {
    if (noteId && onOpenNote) onOpenNote(noteId);
    else if (title && onFollowWikiLink) {
      onFollowWikiLink({ target: title, heading: '', alias: '', display: title, ghost: false });
    }
  };

  const commitInlineCellEdit = async (inputEl, noteId, propKey, nextRaw) => {
    if (!onUpdateProperty || !noteId || !propKey) return;
    const trimmed = String(nextRaw ?? '').trim();
    const parsedVal = trimmed === ''
      ? null
      : (/^-?\d+(?:\.\d+)?$/.test(trimmed) ? Number(trimmed) : trimmed);
    inputEl.disabled = true;
    try {
      await onUpdateProperty(noteId, { [propKey]: parsedVal });
    } finally {
      inputEl.disabled = false;
    }
  };

  if (res.spec.view === 'cards' || res.spec.view === 'board') {
    const grid = document.createElement('div');
    grid.className = 'inkloom-bases-cards-grid';
    for (const row of res.rows) {
      const card = document.createElement('article');
      card.className = 'inkloom-bases-card';
      card.dataset.basesNoteId = row.noteId;
      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'dataview-note-link inkloom-bases-card-title';
      titleBtn.textContent = row.title;
      titleBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        openRowNote(row.noteId, row.title);
      };
      card.append(titleBtn);
      const kvList = document.createElement('div');
      kvList.className = 'inkloom-bases-card-props';
      for (const col of res.columns) {
        const line = document.createElement('div');
        line.className = 'inkloom-bases-card-prop';
        const kSpan = document.createElement('span');
        kSpan.className = 'inkloom-bases-card-key';
        kSpan.textContent = col.label;
        line.append(kSpan);
        const valText = row.cells[col.key] ?? '';
        if (col.editable && onUpdateProperty) {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.className = 'inkloom-bases-cell-input';
          inp.dataset.basesEditNoteId = row.noteId;
          inp.dataset.basesEditKey = col.key;
          inp.setAttribute('aria-label', `${row.title} 的 ${col.label}`);
          inp.value = valText;
          let committedCardSnapshot = valText;
          const stopCardPmEvent = event => event.stopPropagation();
          inp.addEventListener('mousedown', stopCardPmEvent);
          inp.addEventListener('pointerdown', stopCardPmEvent);
          inp.addEventListener('click', stopCardPmEvent);
          inp.addEventListener('keydown', event => {
            event.stopPropagation();
            if (event.key === 'Enter') {
              event.preventDefault();
              committedCardSnapshot = inp.value;
              void commitInlineCellEdit(inp, row.noteId, col.key, inp.value);
            }
          });
          inp.addEventListener('change', event => {
            event.stopPropagation();
            if (inp.value === committedCardSnapshot) return;
            committedCardSnapshot = inp.value;
            void commitInlineCellEdit(inp, row.noteId, col.key, inp.value);
          });
          line.append(inp);
        } else {
          const vSpan = document.createElement('span');
          vSpan.className = col.kind === 'formula' || col.kind === 'rollup'
            ? 'database-derived-cell'
            : 'inkloom-bases-readonly-val';
          appendRichDataviewCell(vSpan, valText, onFollowWikiLink);
          line.append(vSpan);
        }
        kvList.append(line);
      }
      card.append(kvList);
      grid.append(card);
    }
    body.append(grid);
    return widget;
  }

  const wrap = document.createElement('div');
  wrap.className = 'inkloom-dataview-table-wrap';
  const tbl = document.createElement('table');
  tbl.className = 'inkloom-dataview-table inkloom-bases-table';
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  const noteTh = document.createElement('th');
  noteTh.scope = 'col';
  noteTh.textContent = '笔记';
  htr.append(noteTh);
  for (const col of res.columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.dataset.basesColKey = col.key;
    th.textContent = col.kind === 'formula'
      ? `ƒ ${col.label}`
      : col.kind === 'rollup'
        ? `∑ ${col.label}`
        : col.label;
    htr.append(th);
  }
  thead.append(htr);
  tbl.append(thead);

  const tbody = document.createElement('tbody');
  for (const row of res.rows) {
    const tr = document.createElement('tr');
    tr.dataset.basesRowNoteId = row.noteId;
    const fileTd = document.createElement('td');
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'dataview-note-link';
    linkBtn.dataset.basesOpenNoteId = row.noteId;
    linkBtn.textContent = row.title;
    linkBtn.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      openRowNote(row.noteId, row.title);
    };
    fileTd.append(linkBtn);
    tr.append(fileTd);

    for (const col of res.columns) {
      const td = document.createElement('td');
      td.dataset.basesCellKey = col.key;
      const cellText = row.cells[col.key] ?? '';
      if (col.editable && onUpdateProperty) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'inkloom-bases-cell-input';
        inp.dataset.basesEditNoteId = row.noteId;
        inp.dataset.basesEditKey = col.key;
        inp.setAttribute('aria-label', `${row.title} 的 ${col.label}`);
        inp.value = cellText;
        let committedSnapshot = cellText;
        const stopPmEvent = event => event.stopPropagation();
        inp.addEventListener('mousedown', stopPmEvent);
        inp.addEventListener('pointerdown', stopPmEvent);
        inp.addEventListener('click', stopPmEvent);
        inp.addEventListener('keydown', event => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            committedSnapshot = inp.value;
            void commitInlineCellEdit(inp, row.noteId, col.key, inp.value);
          }
        });
        inp.addEventListener('change', event => {
          event.stopPropagation();
          if (inp.value === committedSnapshot) return;
          committedSnapshot = inp.value;
          void commitInlineCellEdit(inp, row.noteId, col.key, inp.value);
        });
        td.append(inp);
      } else if (col.kind === 'formula' || col.kind === 'rollup') {
        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'database-derived-cell';
        badgeSpan.dataset.derivedKey = col.key;
        badgeSpan.textContent = cellText || '0';
        td.append(badgeSpan);
      } else {
        appendRichDataviewCell(td, cellText, onFollowWikiLink);
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
  tbl.append(tbody);

  if (Object.keys(res.columnSummaries || {}).length > 0) {
    const tfoot = document.createElement('tfoot');
    const ftr = document.createElement('tr');
    ftr.className = 'inkloom-bases-summary-row';
    const labelTd = document.createElement('td');
    labelTd.textContent = `合计 / 均值 (${res.rowCount})`;
    ftr.append(labelTd);
    for (const col of res.columns) {
      const td = document.createElement('td');
      const sumObj = res.columnSummaries[col.key];
      if (sumObj) {
        td.textContent = `∑ ${sumObj.sum} · x̄ ${sumObj.avg}`;
      }
      ftr.append(td);
    }
    tfoot.append(ftr);
    tbl.append(tfoot);
  }

  wrap.append(tbl);
  body.append(wrap);
  return widget;
}

const labels = { 'missing-note': '来源笔记不存在或名称不唯一', 'missing-heading': '来源章节不存在', 'missing-block': '来源块不存在', ambiguous: '来源标识不唯一', cycle: '已停止循环引用', limit: '已达到引用预览上限' };
export function embeddedAssetPath(value, notePath) {
  if (/^(?:https?:|data:|[A-Za-z]:|[\\/]{2})/.test(value)) return value;
  if (/^[A-Za-z]:[\\/]/.test(notePath)) return decodeURIComponent(new URL(value.replaceAll('\\', '/'), 'file:///' + notePath.replaceAll('\\', '/')).pathname).slice(1);
  return value;
}

export function renderNoteEmbed(
  model,
  {
    open,
    asset,
    external,
    theme = 'neutral',
    inline = false,
    liveSync = null,
  },
  depth = 0,
) {
  const root = document.createElement('section');
  root.className = 'note-embed' + (inline ? ' is-inline-embed' : '');
  root.contentEditable = 'false';
  root.dataset.noteEmbed = model.noteId;
  root.dataset.embedStatus = model.status;
  if (model.reference?.heading) root.dataset.embedFragment = model.reference.heading;
  root.setAttribute('aria-label', '引用 ' + model.name);

  const headerBar = document.createElement('div');
  headerBar.className = 'note-embed-header-bar';

  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'note-embed-source';
  header.title = '打开引用来源';
  header.append(createElement(ArrowUpRight, { width: 14, height: 14 }));
  const title = document.createElement('span');
  title.textContent = model.reference.alias || model.name;
  header.append(title);
  header.onclick = event => {
    event.preventDefault();
    event.stopPropagation();
    if (model.noteId) open(model.noteId, model.reference.heading);
  };
  headerBar.append(header);
  root.append(headerBar);

  if (model.status !== 'ready') {
    const message = document.createElement('p');
    message.className = 'note-embed-error';
    message.textContent = labels[model.status] || '引用暂不可用';
    root.append(message);
    return root;
  }

  const body = document.createElement('div');
  body.className = 'note-embed-body';
  root.append(body);

  const marker = 'inkloom-embed-' + crypto.randomUUID();
  let source = model.source;
  for (const [index, child] of [...model.children.entries()].reverse()) {
    source = source.slice(0, child.linkFrom) + '\n\n' + marker + '-' + index + '\n\n' + source.slice(child.linkTo);
  }
  let boardPreview = null;
  const boardMarker = 'inkloom-board-' + crypto.randomUUID();
  try {
    const parsedBoard = whiteboardFromMarkdown(source);
    boardPreview = renderWhiteboardSvgMarkup(parsedBoard.scene);
    source = source.slice(0, parsedBoard.from) + '\n\n' + boardMarker + '\n\n' + source.slice(parsedBoard.to);
  } catch { }

  if (depth === 0 && !boardPreview && liveSync && typeof liveSync.inspect === 'function') {
    const syncMeta = liveSync.inspect(model);
    if (syncMeta) {
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'note-embed-sync-actions';

      if (syncMeta.canUndo && typeof liveSync.undo === 'function') {
        const undoBtn = document.createElement('button');
        undoBtn.type = 'button';
        undoBtn.className = 'small-command note-embed-sync-undo-btn';
        undoBtn.dataset.embedSyncAction = 'undo';
        undoBtn.textContent = '↩ 撤销同步';
        undoBtn.title = '一键回退上一次原位同步回写';
        undoBtn.onclick = async event => {
          event.preventDefault();
          event.stopPropagation();
          undoBtn.disabled = true;
          try {
            await liveSync.undo(model);
          } finally {
            if (undoBtn.isConnected) undoBtn.disabled = false;
          }
        };
        actionsWrap.append(undoBtn);
      }

      if (syncMeta.editable) {
        let editorBox = null;
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'small-command note-embed-sync-edit-btn';
        editBtn.dataset.embedSyncAction = 'edit';
        editBtn.textContent = '✎ 原位同步';
        editBtn.title = `原位编辑并乐观锁回写至源笔记（第 ${syncMeta.startLine} 行）`;

        const closeEditor = () => {
          if (editorBox) {
            editorBox.remove();
            editorBox = null;
          }
          body.hidden = false;
          editBtn.setAttribute('aria-expanded', 'false');
          editBtn.hidden = false;
        };

        editBtn.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          if (editorBox) {
            closeEditor();
            return;
          }
          const latestMeta = liveSync.inspect(model) || syncMeta;
          if (!latestMeta.editable) return;

          editBtn.setAttribute('aria-expanded', 'true');
          editBtn.hidden = true;
          body.hidden = true;

          editorBox = document.createElement('div');
          editorBox.className = 'note-embed-live-editor';
          editorBox.dataset.liveSyncedEditor = 'true';

          const statusHint = document.createElement('div');
          statusHint.className = 'note-embed-live-meta';
          statusHint.textContent = `双向同步块 · 源笔记 L${latestMeta.startLine}${latestMeta.endLine > latestMeta.startLine ? `–L${latestMeta.endLine}` : ''} · 乐观锁保护`;

          const textarea = document.createElement('textarea');
          textarea.className = 'note-embed-live-textarea';
          textarea.rows = Math.min(12, Math.max(3, (latestMeta.editableText.match(/\n/g)?.length || 0) + 2));
          textarea.value = latestMeta.editableText;
          textarea.setAttribute('aria-label', '原位同步块编辑器');

          const errorBanner = document.createElement('p');
          errorBanner.className = 'note-embed-live-error';
          errorBanner.hidden = true;

          const footer = document.createElement('div');
          footer.className = 'note-embed-live-footer';

          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'small-command primary-command note-embed-sync-save-btn';
          saveBtn.dataset.embedSyncAction = 'save';
          saveBtn.textContent = '保存回写';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'small-command note-embed-sync-cancel-btn';
          cancelBtn.dataset.embedSyncAction = 'cancel';
          cancelBtn.textContent = '取消';

          const commitSave = async () => {
            saveBtn.disabled = true;
            cancelBtn.disabled = true;
            errorBanner.hidden = true;
            try {
              const res = await liveSync.save(model, textarea.value, latestMeta);
              if (res && res.ok === false) {
                errorBanner.textContent = res.message || '同步回写未完成，草稿已保留。';
                errorBanner.hidden = false;
                saveBtn.disabled = false;
                cancelBtn.disabled = false;
                return;
              }
              closeEditor();
            } catch (err) {
              errorBanner.textContent = err?.message || String(err);
              errorBanner.hidden = false;
              saveBtn.disabled = false;
              cancelBtn.disabled = false;
            }
          };

          saveBtn.onclick = e => {
            e.preventDefault();
            e.stopPropagation();
            void commitSave();
          };
          cancelBtn.onclick = e => {
            e.preventDefault();
            e.stopPropagation();
            closeEditor();
          };
          textarea.addEventListener('keydown', e => {
            e.stopPropagation();
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void commitSave();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closeEditor();
            }
          });

          footer.append(cancelBtn, saveBtn);
          editorBox.append(statusHint, textarea, errorBanner, footer);
          root.append(editorBox);
          requestAnimationFrame(() => {
            if (textarea.isConnected) {
              textarea.focus();
              textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            }
          });
        };
        actionsWrap.append(editBtn);
      } else if (syncMeta.reason === 'confidential-isolated' || syncMeta.reason === 'encrypted-note') {
        const lockBadge = document.createElement('span');
        lockBadge.className = 'note-embed-sync-locked';
        lockBadge.dataset.embedSyncLocked = syncMeta.reason;
        lockBadge.textContent = '🔒 隐私只读';
        lockBadge.title = syncMeta.message || '受 PRIV-001 隐私隔离保护，禁止跨笔记原位覆写';
        actionsWrap.append(lockBadge);
      }

      if (actionsWrap.childElementCount > 0) {
        headerBar.append(actionsWrap);
      }
    }
  }

  const json = parseDocument(source).doc.toJSON();
  const normalize = node => {
    if (node.type === 'image') {
      const original = node.attrs.src || ''; const path = embeddedAssetPath(original, model.path);
      if (/^https?:|^\/\//i.test(path) || (/^data:/i.test(path) && !/^data:image\/(?:png|jpeg|webp);base64,/i.test(path))) { node.attrs.src = ''; node.attrs.alt = (node.attrs.alt || '') + '（远程或不支持的图片）'; }
      else node.attrs.src = /^data:/i.test(path) ? path : asset(path);
    }
    node.content?.forEach(normalize);
  };
  normalize(json); const parsed = schema.nodeFromJSON(json);
  body.append(DOMSerializer.fromSchema(schema).serializeFragment(parsed.content));
  if (boardPreview) {
    const placeholder = [...body.querySelectorAll('p')].find(node => node.textContent.trim() === boardMarker);
    const previewBox = document.createElement('div');
    previewBox.className = 'whiteboard-embed-preview';
    previewBox.dataset.whiteboardPreview = model.noteId;
    previewBox.innerHTML = boardPreview;
    if (placeholder) placeholder.replaceWith(previewBox);
    else body.prepend(previewBox);
  }
  for (const [index, child] of model.children.entries()) {
    const placeholder = [...body.querySelectorAll('p')].find(node => node.textContent.trim() === marker + '-' + index);
    if (placeholder) placeholder.replaceWith(renderNoteEmbed(child, { open, asset, external, theme }, depth + 1));
  }
  for (const link of body.querySelectorAll('a')) {
    const href = link.getAttribute('href') || ''; link.removeAttribute('target'); link.onclick = event => { event.preventDefault(); event.stopPropagation(); if (/^https?:\/\//.test(href)) external(href); else if (href.startsWith('#')) open(model.noteId, decodeURIComponent(href.slice(1))); };
  }
  for (const element of [...body.querySelectorAll('[data-math], [data-mermaid]')].filter(element => element.closest('.note-embed') === root).slice(0, 32)) {
    const kind = element.hasAttribute('data-mermaid') ? 'mermaid' : element.classList.contains('math-inline') ? 'math_inline' : 'math_block';
    void renderMarkup(kind, element.dataset.mermaid || element.dataset.math, theme).then(markup => { if (root.isConnected) element.innerHTML = markup; }).catch(() => { element.classList.add('note-embed-error'); });
  }
  for (const control of body.querySelectorAll('input, textarea, select')) control.disabled = true;
  return root;
}