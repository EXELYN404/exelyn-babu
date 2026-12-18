import { useEffect, useRef, useState } from 'preact/hooks';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { extOf, nameOf } from './api.js';
import FileMark from './file-marks.jsx';
import Glyph from './glyphs.jsx';

const theme = EditorView.theme({
  '&': { color: '#e8ebef', backgroundColor: 'transparent', height: '100%', fontSize: '12px' },
  '.cm-content': { fontFamily: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace", padding: '14px 0', caretColor: '#fff' },
  '.cm-line': { padding: '0 16px', lineHeight: '1.7' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#4f5864', border: '0', paddingLeft: '6px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#aeb7c2' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.035)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(255,255,255,.14)' },
  '.cm-cursor': { borderLeftColor: '#fff' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto' },
}, { dark: true });

const colors = HighlightStyle.define([
  { tag: tags.keyword, color: '#ff8fbf' },
  { tag: [tags.string, tags.special(tags.string)], color: '#9ee493' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#69717c', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null], color: '#f2cf72' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: '#8fc7ff' },
  { tag: [tags.className, tags.typeName], color: '#d3b0ff' },
  { tag: [tags.propertyName, tags.attributeName], color: '#a9d7ff' },
  { tag: [tags.operator, tags.punctuation], color: '#c5ccd5' },
  { tag: [tags.tagName], color: '#ff9f7f' },
  { tag: [tags.heading], color: '#ffffff', fontWeight: '600' },
]);

function languageFor(path) {
  switch (extOf(path)) {
    case 'py': return python();
    case 'js': case 'jsx': case 'mjs': return javascript({ jsx: true });
    case 'ts': case 'tsx': return javascript({ jsx: true, typescript: true });
    case 'json': return json();
    case 'md': return markdown();
    case 'html': return html();
    case 'css': return css();
    default: return [];
  }
}

function Editor({ path, value, onChange, onSave }) {
  const host = useRef(null);
  const view = useRef(null);
  const language = useRef(new Compartment());
  const change = useRef(onChange);
  const save = useRef(onSave);
  change.current = onChange;
  save.current = onSave;

  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({
      doc: value || '',
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab, { key: 'Mod-s', run: () => { save.current?.(); return true; } }]),
        language.current.of(languageFor(path)),
        syntaxHighlighting(colors), theme,
        EditorView.updateListener.of((update) => { if (update.docChanged) change.current?.(update.state.doc.toString()); }),
      ],
    });
    const instance = new EditorView({ state, parent: host.current });
    view.current = instance;
    return () => { instance.destroy(); view.current = null; };
  }, [path]);

  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    const current = instance.state.doc.toString();
    if (current !== (value || '')) instance.dispatch({ changes: { from: 0, to: current.length, insert: value || '' } });
  }, [value, path]);

  return <div class="ex-editor-host" ref={host} />;
}

export default function CodeDesk({ tabs, active, content, dirty, onChange, onSelect, onClose, onSave }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div class="ex-code">
      <div class="ex-code-tabs">
        {tabs.length ? tabs.map((path) => (
          <button key={path} type="button" class={`ex-code-tab ${path === active ? 'is-active' : ''}`} onClick={() => onSelect(path)}>
            <FileMark path={path} size={14} /><span>{nameOf(path)}</span>{dirty && path === active ? <i /> : null}
            <b role="button" tabIndex={0} onClick={(event) => { event.stopPropagation(); onClose(path); }}><Glyph name="close" size={10} /></b>
          </button>
        )) : <span class="ex-code-empty">No file open</span>}
      </div>
      <div class="ex-code-body">
        {ready && active ? <Editor path={active} value={content} onChange={onChange} onSave={onSave} /> : (
          <div class="ex-code-placeholder"><Glyph name="code" size={28} /><p>Select a file from the workspace to inspect and edit it.</p></div>
        )}
      </div>
      <div class="ex-code-status"><span>{active || 'workspace'}</span><span>{dirty ? 'Unsaved changes' : 'Ready'}</span></div>
    </div>
  );
}
