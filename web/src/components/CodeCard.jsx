import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { basename, ext } from '../lib/api.js';

async function languageFor(path) {
  const type = ext(path);
  if (type === 'py') return (await import('@codemirror/lang-python')).python();
  if (['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx'].includes(type)) {
    return (await import('@codemirror/lang-javascript')).javascript({ jsx: type.endsWith('x'), typescript: type.startsWith('t') });
  }
  if (type === 'json') return (await import('@codemirror/lang-json')).json();
  if (type === 'md' || type === 'markdown') return (await import('@codemirror/lang-markdown')).markdown();
  return [];
}

function reviewStats(review) {
  if (!review) return { added: 0, removed: 0 };
  const before = String(review.before || '').split('\n');
  const after = String(review.after || '').split('\n');
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  return {
    added: after.filter((line) => !beforeSet.has(line)).length,
    removed: before.filter((line) => !afterSet.has(line)).length,
  };
}

export default function CodeCard({
  tabs = [],
  activePath,
  onSelectTab,
  onCloseTab,
  content = '',
  onChange,
  onSave,
  review = null,
  onAcceptReview,
  onRejectReview,
  status = '',
}) {
  const host = useRef(null);
  const view = useRef(null);
  const contentRef = useRef(content);
  const changeRef = useRef(onChange);
  const saveRef = useRef(onSave);
  const reviewRef = useRef(review);
  const [ready, setReady] = useState(false);
  contentRef.current = content;
  changeRef.current = onChange;
  saveRef.current = onSave;
  reviewRef.current = review;

  useEffect(() => {
    let disposed = false;
    let editor;
    const setup = async () => {
      const [stateMod, viewMod, langMod, cmdMod, highlightMod, language] = await Promise.all([
        import('@codemirror/state'),
        import('@codemirror/view'),
        import('@codemirror/language'),
        import('@codemirror/commands'),
        import('@lezer/highlight'),
        languageFor(activePath),
      ]);
      if (disposed || !host.current) return;
      const { EditorState } = stateMod;
      const { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration, ViewPlugin } = viewMod;
      const { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching } = langMod;
      const { defaultKeymap, history, historyKeymap, indentWithTab } = cmdMod;
      const { tags } = highlightMod;

      const diffPlugin = ViewPlugin.fromClass(class {
        constructor(viewInstance) { this.decorations = this.build(viewInstance); }
        update(update) { if (update.docChanged || update.viewportChanged) this.decorations = this.build(update.view); }
        build(viewInstance) {
          const activeReview = reviewRef.current;
          if (!activeReview) return Decoration.none;
          const before = new Set(String(activeReview.before || '').split('\n'));
          const marks = [];
          for (const { from, to } of viewInstance.visibleRanges) {
            let position = from;
            while (position <= to) {
              const line = viewInstance.state.doc.lineAt(position);
              if (!before.has(line.text)) marks.push(Decoration.line({ class: 'cm-diff-add' }).range(line.from));
              if (line.to >= viewInstance.state.doc.length) break;
              position = line.to + 1;
            }
          }
          return Decoration.set(marks, true);
        }
      }, { decorations: (value) => value.decorations });

      const theme = EditorView.theme({
        '&': { backgroundColor: 'transparent', color: '#d6d9e0', height: '100%', fontSize: '12.5px' },
        '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '1.7', overflow: 'auto' },
        '.cm-content': { padding: '16px 0 28px', caretColor: '#f2f4f8' },
        '.cm-line': { padding: '0 20px 0 10px' },
        '.cm-gutters': { backgroundColor: 'transparent', color: '#4b5262', border: 'none', paddingLeft: '8px' },
        '.cm-lineNumbers .cm-gutterElement': { minWidth: '30px', padding: '0 8px 0 2px' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.025)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#9aa2b1' },
        '.cm-cursor': { borderLeftColor: '#f2f4f8' },
        '.cm-selectionBackground, ::selection': { backgroundColor: 'rgba(147,197,253,.14) !important' },
        '.cm-diff-add': { backgroundColor: 'rgba(64, 184, 126, .12)' },
        '.cm-matchingBracket': { backgroundColor: 'rgba(147,197,253,.12)', outline: 'none' },
      }, { dark: true });

      const highlight = HighlightStyle.define([
        { tag: tags.keyword, color: '#8fb8f8' },
        { tag: [tags.string, tags.special(tags.string)], color: '#7ed7b4' },
        { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#596172', fontStyle: 'italic' },
        { tag: [tags.number, tags.bool, tags.null], color: '#d5d9e1' },
        { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: '#eef1f5' },
        { tag: [tags.typeName, tags.className], color: '#8fb8f8' },
        { tag: [tags.propertyName, tags.attributeName], color: '#b6bdca' },
        { tag: [tags.operator, tags.punctuation], color: '#747c8c' },
        { tag: tags.variableName, color: '#d6d9e0' },
      ]);

      const extensions = [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(highlight),
        theme,
        EditorView.lineWrapping,
        EditorState.tabSize.of(2),
        keymap.of([
          { key: 'Mod-s', run: () => { saveRef.current?.(); return true; } },
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const value = update.state.doc.toString();
          contentRef.current = value;
          changeRef.current?.(value);
        }),
      ];
      if (language && (Array.isArray(language) ? language.length : true)) extensions.push(language);
      extensions.push(diffPlugin);

      editor = new EditorView({
        state: EditorState.create({ doc: contentRef.current || '', extensions }),
        parent: host.current,
      });
      view.current = editor;
      setReady(true);
    };
    setup().catch(() => setReady(false));
    return () => {
      disposed = true;
      editor?.destroy();
      view.current = null;
      setReady(false);
    };
  }, [activePath]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current === (content || '')) return;
    editor.dispatch({ changes: { from: 0, to: current.length, insert: content || '' } });
  }, [content]);

  const stats = reviewStats(review);
  const showReview = review && review.path === activePath;

  return (
    <section class="code-card" aria-label="Code editor">
      <div class="file-tabs" role="tablist" aria-label="Open files">
        {tabs.map((tab) => (
          <button
            key={tab.path || 'empty'}
            type="button"
            role="tab"
            aria-selected={tab.path === activePath}
            class={`file-tab ${tab.path === activePath ? 'is-active' : ''}`}
            onClick={() => onSelectTab?.(tab.path)}
            title={tab.path}
          >
            <span>{tab.path ? basename(tab.path) : 'No file'}</span>
            {tab.dirty ? <span class="tab-dirty" /> : null}
            <span
              class="tab-close"
              role="button"
              tabindex="0"
              title="Close file"
              onClick={(event) => { event.stopPropagation(); onCloseTab?.(tab.path); }}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); onCloseTab?.(tab.path); } }}
            >
              <Icon name="close" size={9} />
            </span>
          </button>
        ))}
      </div>

      {showReview ? (
        <div class="review-bar">
          <span class="review-label"><Icon name="diff" size={12} />AI changes</span>
          <span class="review-stat is-add">+{stats.added}</span>
          <span class="review-stat is-del">−{stats.removed}</span>
          <span class="review-path">{basename(activePath)}</span>
          <div class="review-actions">
            <button type="button" onClick={onRejectReview}>Reject</button>
            <button type="button" class="is-primary" onClick={onAcceptReview}>Accept changes</button>
          </div>
        </div>
      ) : null}

      <div class="code-body">
        <div ref={host} class="code-editor" />
        {!ready ? <pre class="code-fallback">{content || ''}</pre> : null}
      </div>

      <footer class="code-foot">
        <span>{activePath || 'Select a file from the project tree'}</span>
        <span>{status}</span>
      </footer>
    </section>
  );
}
