import { Annotation, Compartment, StateEffect } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { scanSourceLivePreviewTokens, toggleMarkdownTaskAtOffset } from '../../../core/source-live-preview.mjs';

const livePreviewRefresh = Annotation.define();
const guardrailRefresh = Annotation.define();

class LiveTaskCheckboxWidget extends WidgetType {
  constructor(boxFrom, checked, onToggle) {
    super();
    this.boxFrom = boxFrom;
    this.checked = checked;
    this.onToggle = onToggle;
  }

  eq(other) {
    return other.boxFrom === this.boxFrom && other.checked === this.checked;
  }

  toDOM() {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'cm-live-task-checkbox';
    input.checked = this.checked;
    input.dataset.liveTaskPos = String(this.boxFrom);
    input.setAttribute('aria-label', this.checked ? '标记待办为未完成' : '标记待办为已完成');
    input.addEventListener('mousedown', event => {
      event.preventDefault();
      event.stopPropagation();
    });
    input.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this.onToggle(this.boxFrom);
    });
    return input;
  }

  ignoreEvent() {
    return true;
  }
}

class LiveWikiLinkJumpWidget extends WidgetType {
  constructor(token, onFollow) {
    super();
    this.target = token.target;
    this.heading = token.heading;
    this.exists = token.exists;
    this.embed = token.embed;
    this.onFollow = onFollow;
  }

  eq(other) {
    return (
      other.target === this.target &&
      other.heading === this.heading &&
      other.exists === this.exists &&
      other.embed === this.embed
    );
  }

  toDOM() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-live-wikilink-jump' + (this.exists ? '' : ' is-ghost');
    btn.dataset.liveFollowTarget = this.target;
    btn.dataset.liveFollowHeading = this.heading || '';
    btn.dataset.liveFollowGhost = String(!this.exists);
    btn.title = this.exists
      ? `跳转至《${this.target || '当前笔记'}${this.heading ? '#' + this.heading : ''}》`
      : `创建并打开待建笔记《${this.target}》`;
    btn.setAttribute('aria-label', btn.title);
    btn.textContent = this.embed ? '⊞' : '↗';
    btn.addEventListener('mousedown', event => {
      event.preventDefault();
      event.stopPropagation();
    });
    btn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this.onFollow({
        target: this.target,
        heading: this.heading,
        ghost: !this.exists,
      });
    });
    return btn;
  }

  ignoreEvent() {
    return true;
  }
}

export function createSourceLivePreviewController(sourceEditor, ctx) {
  const view = sourceEditor?.view;
  if (!view) {
    return { refresh() {} };
  }

  const compartment = new Compartment();
  let lastEnabled = null;

  const handleToggleTask = boxFrom => {
    const toggled = toggleMarkdownTaskAtOffset(ctx.getDocumentSource(), boxFrom);
    if (!toggled.changed) return;
    ctx.changeDocument({ from: toggled.from, to: toggled.to, insert: toggled.insert }, 'command');
  };

  const handleFollowLink = spec => {
    ctx.followWikiLink(spec).catch(ctx.showError);
  };

  const buildPluginExtension = () => [
    ViewPlugin.fromClass(class {
      constructor(editorView) {
        this.decorations = this.compute(editorView);
      }

      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet ||
          update.focusChanged ||
          update.transactions.some(tr => tr.annotation(livePreviewRefresh))
        ) {
          this.decorations = this.compute(update.view);
        }
      }

      compute(editorView) {
        const docText = editorView.state.doc.toString();
        const isImeActive = Boolean(editorView.composing || ctx.isComposing?.());
        const selectionRanges = editorView.hasFocus
          ? editorView.state.selection.ranges.map(r => {
              if (!isImeActive) return { from: r.from, to: r.to };
              const lineStart = editorView.state.doc.lineAt(r.from);
              const lineEnd = r.to === r.from ? lineStart : editorView.state.doc.lineAt(r.to);
              return { from: lineStart.from, to: lineEnd.to };
            })
          : [];
        const tokens = scanSourceLivePreviewTokens(docText, {
          selectionRanges,
          visibleRanges: editorView.visibleRanges,
          resolveTarget: (target, heading) => ctx.resolveWikiTarget(target, heading),
        });

        const ranges = [];
        for (const tok of tokens) {
          if (tok.kind === 'task') {
            ranges.push(
              Decoration.mark({ class: 'cm-live-syntax-collapsed' }).range(tok.boxFrom, tok.boxTo),
              Decoration.widget({
                widget: new LiveTaskCheckboxWidget(tok.boxFrom, tok.checked, handleToggleTask),
                side: 1,
              }).range(tok.boxTo),
            );
            if (tok.checked && tok.textFrom < tok.textTo) {
              ranges.push(Decoration.mark({ class: 'cm-live-task-done-text' }).range(tok.textFrom, tok.textTo));
            }
          } else if (tok.kind === 'wikilink') {
            if (tok.openSyntaxFrom < tok.openSyntaxTo) {
              ranges.push(
                Decoration.mark({ class: 'cm-live-syntax-collapsed' }).range(tok.openSyntaxFrom, tok.openSyntaxTo),
              );
            }
            if (tok.labelFrom < tok.labelTo) {
              ranges.push(
                Decoration.mark({
                  class: 'cm-live-wikilink-pill' + (tok.exists ? '' : ' is-ghost') + (tok.embed ? ' is-embed' : ''),
                  attributes: {
                    'data-live-wikilink-target': tok.target,
                    'data-live-wikilink-heading': tok.heading || '',
                    'data-live-ghost': String(!tok.exists),
                    title: '按住 Ctrl/Alt 点击可直接跳转；点击文字展开源码编辑',
                  },
                }).range(tok.labelFrom, tok.labelTo),
              );
            }
            if (tok.closeSyntaxFrom < tok.closeSyntaxTo) {
              ranges.push(
                Decoration.mark({ class: 'cm-live-syntax-collapsed' }).range(tok.closeSyntaxFrom, tok.closeSyntaxTo),
              );
            }
            ranges.push(
              Decoration.widget({
                widget: new LiveWikiLinkJumpWidget(tok, handleFollowLink),
                side: 1,
              }).range(tok.rawTo),
            );
          } else if (tok.kind === 'highlight') {
            ranges.push(
              Decoration.mark({ class: 'cm-live-syntax-collapsed' }).range(tok.openFrom, tok.openTo),
              Decoration.mark({ class: 'cm-live-highlight-mark' }).range(tok.contentFrom, tok.contentTo),
              Decoration.mark({ class: 'cm-live-syntax-collapsed' }).range(tok.closeFrom, tok.closeTo),
            );
          } else if (tok.kind === 'block-id') {
            ranges.push(
              Decoration.mark({
                class: 'cm-live-block-id-badge',
                attributes: { title: `块引用标识 ^${tok.id}（可通过 ![[笔记#^${tok.id}]] 嵌入）` },
              }).range(tok.markerFrom, tok.markerTo),
            );
          }
        }
        return Decoration.set(ranges, true);
      }
    }, { decorations: inst => inst.decorations }),
    EditorView.domEventHandlers({
      mousedown(event) {
        if (!(event.ctrlKey || event.metaKey || event.altKey)) return false;
        const pill = event.target?.closest?.('.cm-live-wikilink-pill');
        if (!pill) return false;
        event.preventDefault();
        event.stopPropagation();
        handleFollowLink({
          target: pill.dataset.liveWikilinkTarget || '',
          heading: pill.dataset.liveWikilinkHeading || '',
          ghost: pill.dataset.liveGhost === 'true',
        });
        return true;
      },
    }),
  ];

  const isEnabled = () => ctx.getSettings().sourceLivePreview !== false;

  const guardrailExtension = [
    ViewPlugin.fromClass(class {
      constructor(editorView) {
        this.decorations = this.compute(editorView);
      }

      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.transactions.some(tr => tr.annotation(guardrailRefresh))
        ) {
          this.decorations = this.compute(update.view);
        }
      }

      compute(editorView) {
        const issues = ctx.getGuardrailIssues?.() || [];
        if (!issues.length) return Decoration.none;
        const docLen = editorView.state.doc.length;
        const ranges = [];
        for (const issue of issues) {
          const from = Math.max(0, Math.min(docLen, Number(issue.from) || 0));
          const to = Math.max(0, Math.min(docLen, Number(issue.to) || 0));
          if (from >= to) continue;
          ranges.push(
            Decoration.mark({
              class: `cm-kiwi-guardrail-mark is-${issue.kind}`,
              attributes: {
                'data-guardrail-id': issue.id,
                'data-guardrail-kind': issue.kind,
                title: `${issue.kindLabel}：点击查看证据或一键校准为「${issue.canonicalValue}」`,
              },
            }).range(from, to),
          );
        }
        return Decoration.set(ranges, true);
      }
    }, { decorations: inst => inst.decorations }),
    EditorView.domEventHandlers({
      click(event) {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return false;
        const markEl = event.target?.closest?.('.cm-kiwi-guardrail-mark');
        if (!markEl || !markEl.dataset.guardrailId) return false;
        const rect = markEl.getBoundingClientRect();
        ctx.onClickGuardrail?.(markEl.dataset.guardrailId, rect);
        return false;
      },
    }),
  ];

  lastEnabled = isEnabled();
  view.dispatch({
    effects: StateEffect.appendConfig.of([
      compartment.of(lastEnabled ? buildPluginExtension() : []),
      guardrailExtension,
    ]),
  });

  function refresh() {
    const enabled = isEnabled();
    if (enabled !== lastEnabled) {
      lastEnabled = enabled;
      view.dispatch({
        effects: compartment.reconfigure(enabled ? buildPluginExtension() : []),
      });
    } else if (enabled) {
      view.dispatch({ annotations: livePreviewRefresh.of(true) });
    }
    view.dispatch({ annotations: guardrailRefresh.of(true) });
  }

  function refreshGuardrail() {
    view.dispatch({ annotations: guardrailRefresh.of(true) });
  }

  return { refresh, refreshGuardrail };
}
