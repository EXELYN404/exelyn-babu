import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { basename, ext } from '../lib/api.js';

function languageFor(path, python, javascript) {
  const type = ext(path);
  if (type === 'py') return python();
  if (['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx'].includes(type)) return javascript({ jsx: type.endsWith('x'), typescript: type.startsWith('t') });
  return [];
}

export default function CodeCard({ file, content, onChange, onSave, diff, onToggleDiff, status, branch, compact = false, readOnly = false }) {
  const host = useRef(null);
  const view = useRef(null);
  const contentRef = useRef(content);
  const changeRef = useRef(onChange);
  const saveRef = useRef(onSave);
  const [ready, setReady] = useState(false);
  contentRef.current = content;
  changeRef.current = onChange;
  saveRef.current = onSave;

  useEffect(() => {
    let disposed = false;
    let editor;
    const setup = async () => {
      const [stateMod, viewMod, langMod, cmdMod, pyMod, jsMod, highlightMod] = await Promise.all([
        import('@codemirror/state'),
        import('@codemirror/view'),
        import('@codemirror/language'),
        import('@codemirror/commands'),
        import('@codemirror/lang-python'),
        import('@codemirror/lang-javascript'),
        import('@lezer/highlight'),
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
          const marks = [];
          for (const { from, to } of viewInstance.visibleRanges) {
            let position = from;
            while (position <= to) {
              const line = viewInstance.state.doc.lineAt(position);
              if (line.text.startsWith('+')) marks.push(Decoration.line({ class: 'cm-diff-add' }).range(line.from));
              else if (line.text.startsWith('-')) marks.push(Decoration.line({ class: 'cm-diff-del' }).range(line.from));
              if (line.to >= viewInstance.state.doc.length) break;
              position = line.to + 1;
            }
          }
          return Decoration.set(marks, true);
        }
      }, { decorations: (value) => value.decorations });

      const theme = EditorView.theme({
        '&': { backgroundColor: 'transparent', color: '#d7dae0', height: '100%', fontSize: '11.5px' },
        '.cm-scroller': { fontFamily: '"JetBrains Mono", "Geist Mono", ui-monospace, monospace', lineHeight: '1.65', overflow: 'auto' },
        '.cm-content': { padding: '12px 0 16px', caretColor: '#f3f4f6' },
        '.cm-line': { padding: '0 12px 0 8px' },
        '.cm-gutters': { backgroundColor: 'transparent', color: '#3f4552', border: 'none', paddingLeft: '4px' },
        '.cm-lineNumbers .cm-gutterElement': { minWidth: '26px', padding: '0 6px 0 2px' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.025)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#8e95a5' },
        '.cm-cursor': { borderLeftColor: '#f3f4f6' },
        '.cm-selectionBackground, ::selection': { backgroundColor: 'rgba(147,197,253,.14) !important' },
        '.cm-diff-add': { backgroundColor: 'rgba(16,185,129,.12)' },
        '.cm-diff-del': { backgroundColor: 'rgba(239,68,68,.08)' },
        '.cm-matchingBracket': { backgroundColor: 'rgba(147,197,253,.12)', outline: 'none' },
      }, { dark: true });

      const highlight = HighlightStyle.define([
        { tag: tags.keyword, color: '#93c5fd' },
        { tag: [tags.string, tags.special(tags.string)], color: '#6ee7b7' },
        { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#525866', fontStyle: 'italic' },
        { tag: [tags.number, tags.bool, tags.null], color: '#d1d5db' },
        { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: '#f3f4f6' },
        { tag: [tags.typeName, tags.className], color: '#93c5fd' },
        { tag: [tags.propertyName, tags.attributeName], color: '#aeb6c4' },
        { tag: [tags.operator, tags.punctuation], color: '#6b7280' },
        { tag: tags.variableName, color: '#d7dae0' },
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
      if (readOnly) extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false));
      if (diff) extensions.push(diffPlugin);

      editor = new EditorView({
        state: EditorState.create({ doc: contentRef.current || '', extensions: [...extensions, languageFor(file.path, pyMod.python, jsMod.javascript)] }),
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
  }, [file.path, diff, readOnly]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current === (content || '')) return;
    editor.dispatch({ changes: { from: 0, to: current.length, insert: content || '' } });
  }, [content]);

  const subtitle = diff ? 'AI Diff' : ext(file.path) === 'py' ? 'Procedural 3D Script' : 'Agent Source';

  return (
    <article class={`code-card glass ${compact ? 'is-compact' : ''}`}>
      <header class="code-head">
        <div class="code-file">
          <Icon name="file" size={14} />
          <span class="code-name">{basename(file.path)}</span>
          <span class="code-sub">• {subtitle}</span>
        </div>
        <div class="code-actions">
          <button type="button" class="icon-btn" onClick={onSave} title="Save file (Ctrl+S)" aria-label="Save file">
            <Icon name="check" size={13} />
          </button>
          <button type="button" class={`branch-pill ${diff ? 'is-active' : ''}`} onClick={onToggleDiff} title="Toggle AI diff">
            <Icon name={diff ? 'diff' : 'branch'} size={12} />
            <span>{branch || 'main // ai-generation'}</span>
          </button>
        </div>
      </header>
      <div class="code-body">
        <div ref={host} class="code-editor" />
        {!ready ? <pre class="code-fallback mono">{content || ''}</pre> : null}
      </div>
      <footer class="code-foot">
        <span class="status-check"><Icon name="check" size={12} /></span>
        <span>{status || 'Script updated • Previewing live'}</span>
      </footer>
    </article>
  );
}
