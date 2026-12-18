import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { basename, ext } from '../lib/api.js';
import FileIcon from './FileIcon.jsx';

async function languageFor(path) {
  const type = ext(path);
  if (type === 'py') return (await import('@codemirror/lang-python')).python();
  if (['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx'].includes(type)) return (await import('@codemirror/lang-javascript')).javascript({ jsx: type.endsWith('x'), typescript: type.startsWith('t') });
  if (type === 'json') return (await import('@codemirror/lang-json')).json();
  if (type === 'md' || type === 'markdown') return (await import('@codemirror/lang-markdown')).markdown();
  return [];
}

export default function CodeEditor({ tabs = [], activePath, onSelectTab, onCloseTab, content = '', onChange, onSave, review, onAcceptReview, onRejectReview, status = '' }) {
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
      const [stateMod, viewMod, langMod, cmdMod, highlightMod, language] = await Promise.all([
        import('@codemirror/state'), import('@codemirror/view'), import('@codemirror/language'),
        import('@codemirror/commands'), import('@lezer/highlight'), languageFor(activePath),
      ]);
      if (disposed || !host.current) return;
      const { EditorState } = stateMod;
      const { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } = viewMod;
      const { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching } = langMod;
      const { defaultKeymap, history, historyKeymap, indentWithTab } = cmdMod;
      const { tags } = highlightMod;
      const theme = EditorView.theme({
        '&': { backgroundColor: 'transparent', color: '#e6edf3', height: '100%', fontSize: '12.5px' },
        '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '1.75', overflow: 'auto' },
        '.cm-content': { padding: '18px 0 40px', caretColor: '#fff' },
        '.cm-line': { padding: '0 18px' },
        '.cm-gutters': { backgroundColor: 'transparent', color: '#56606d', border: 'none', paddingLeft: '8px' },
        '.cm-lineNumbers .cm-gutterElement': { minWidth: '30px', padding: '0 8px 0 2px' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.03)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#aab4c0' },
        '.cm-cursor': { borderLeftColor: '#fff' },
        '.cm-selectionBackground, ::selection': { backgroundColor: 'rgba(130,170,255,.22) !important' },
        '.cm-matchingBracket': { backgroundColor: 'rgba(255,255,255,.1)', outline: 'none' },
      }, { dark: true });
      const highlight = HighlightStyle.define([
        { tag: tags.keyword, color: '#c792ea', fontWeight: '600' },
        { tag: [tags.string, tags.special(tags.string)], color: '#a5d6a7' },
        { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#66707c', fontStyle: 'italic' },
        { tag: [tags.number, tags.bool, tags.null], color: '#f2cc60' },
        { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: '#82aaff' },
        { tag: [tags.typeName, tags.className], color: '#ffcb6b' },
        { tag: [tags.propertyName, tags.attributeName], color: '#89ddff' },
        { tag: [tags.operator, tags.punctuation], color: '#aab4c0' },
        { tag: tags.variableName, color: '#e6edf3' },
      ]);
      const extensions = [
        lineNumbers(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(),
        syntaxHighlighting(highlight), theme, EditorView.lineWrapping, EditorState.tabSize.of(2),
        keymap.of([{ key: 'Mod-s', run: () => { saveRef.current?.(); return true; } }, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => { if (update.docChanged) { const value = update.state.doc.toString(); contentRef.current = value; changeRef.current?.(value); } }),
      ];
      if (language && (Array.isArray(language) ? language.length : true)) extensions.push(language);
      editor = new EditorView({ state: EditorState.create({ doc: contentRef.current || '', extensions }), parent: host.current });
      view.current = editor;
      setReady(true);
    };
    setup().catch(() => setReady(false));
    return () => { disposed = true; editor?.destroy(); view.current = null; setReady(false); };
  }, [activePath]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current !== (content || '')) editor.dispatch({ changes: { from: 0, to: current.length, insert: content || '' } });
  }, [content]);

  return (
    <section class="st-editor">
      <div class="st-tabs" role="tablist" aria-label="Open files">
        {tabs.map((tab) => (
          <button key={tab.path || 'empty'} type="button" role="tab" aria-selected={tab.path === activePath} class={`st-tab ${tab.path === activePath ? 'is-active' : ''}`} onClick={() => onSelectTab?.(tab.path)} title={tab.path}>
            {tab.path ? <FileIcon path={tab.path} size={14} /> : null}
            <span>{tab.path ? basename(tab.path) : 'No file'}</span>
            {tab.dirty ? <i class="st-dirty" /> : null}
            <span class="st-tab-close" role="button" tabindex="0" onClick={(event) => { event.stopPropagation(); onCloseTab?.(tab.path); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); onCloseTab?.(tab.path); } }}><Icon name="close" size={9} /></span>
          </button>
        ))}
      </div>
      {review && review.path === activePath ? (
        <div class="st-review">
          <span><Icon name="diff" size={12} />AI changes</span>
          <span class="st-add">+{String(review.after || '').split('\n').filter((line) => !String(review.before || '').split('\n').includes(line)).length}</span>
          <span class="st-del">−{String(review.before || '').split('\n').filter((line) => !String(review.after || '').split('\n').includes(line)).length}</span>
          <div><button type="button" onClick={onRejectReview}>Reject</button><button type="button" class="is-primary" onClick={onAcceptReview}>Accept</button></div>
        </div>
      ) : null}
      <div class="st-code-body">
        <div ref={host} class="st-code-host" />
        {!ready ? <pre class="st-code-fallback">{content || ''}</pre> : null}
      </div>
      <footer class="st-editor-foot"><span>{activePath || 'Select a file'}</span><span>{status}</span></footer>
    </section>
  );
}
