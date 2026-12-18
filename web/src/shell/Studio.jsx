import { useEffect, useRef, useState } from 'preact/hooks';
import Glyph from '../core/glyphs.jsx';
import FileMark from '../core/file-marks.jsx';
import Markdown from '../core/markdown.jsx';
import * as api from '../core/api.js';
import { createAssistant, buildGreeting, modelGreeting } from '../core/assistant.js';
import { VoiceDock } from '../core/voice-ui.jsx';
import { createHandTracker } from '../core/hand-tracker.js';

const START_FILE = 'examples/generator_mesh.py';
const FALLBACK_PARTS = ['Base Mount', 'Main Column', 'Shoulder Joint', 'Upper Arm', 'Elbow Joint', 'Forearm', 'Wrist Assembly', 'End Effector'];
const TOOLS = [
  { id: 'select', icon: 'cursor', label: 'Select' },
  { id: 'orbit', icon: 'move', label: 'Orbit' },
  { id: 'world', icon: 'sphere', label: 'World' },
  { id: 'code', icon: 'code', label: 'Code editor' },
  { id: 'files', icon: 'folder', label: 'Workspace files' },
  { id: 'settings', icon: 'sliders', label: 'Configuration' },
];
const uid = (prefix = 'm') => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const last = (value) => String(value || '').split('/').filter(Boolean).pop() || value || '';

function Header({ mode, onMode, model, busy, onExport, onStatus, onSettings, onSessions }) {
  return (
    <header class="ex-header">
      <div class="ex-header-bar">
        <button type="button" class="ex-brand" onClick={onStatus} title="Runtime status"><i class={busy ? 'is-busy' : ''} />EXELYN<span>AI</span></button>
        <nav class="ex-modes" aria-label="Workspace mode">
          {['3d', 'code', 'split'].map((id) => <button key={id} type="button" class={mode === id ? 'is-active' : ''} onClick={() => onMode(id)}><span class="ex-mode-long">{id === '3d' ? '3D Studio' : id === 'code' ? 'Code Agent' : 'Split'}</span><span class="ex-mode-short">{id === '3d' ? '3D' : id === 'code' ? 'Code' : 'Split'}</span></button>)}
        </nav>
        <button type="button" class="ex-model" onClick={onSettings} title="Provider and model"><i /><span>{model}</span><em>free</em></button>
        <button type="button" class="ex-export" onClick={onExport}>Export &amp; Deploy <Glyph name="export" size={14} /></button>
      </div>
      <div class="ex-header-right">
        <button type="button" class="ex-round" onClick={onSettings} title="Settings"><Glyph name="sliders" size={16} /></button>
        <button type="button" class="ex-round" onClick={onSessions} title="Sessions"><Glyph name="user" size={16} /></button>
      </div>
    </header>
  );
}
function Rail({ tool, onTool }) {
  return <aside class="ex-rail" aria-label="Scene tools">{TOOLS.map((item) => <button key={item.id} type="button" class={tool === item.id ? 'is-active' : ''} onClick={() => onTool(item.id)} title={item.label} aria-label={item.label}><Glyph name={item.icon} size={17} /></button>)}</aside>;
}

function ObjectPanel({ tree, onToggle, openFolder, onOpen, activePath, parts, activePart, onPart, models, activeModel, onModel, onRefresh, onNew, onRename, onDelete }) {
  const files = Object.values(tree).flat().filter((entry) => entry.type !== 'dir');
  const dirs = tree['.'] || [];
  return (
    <aside class="ex-objects">
      <div class="ex-panel-head"><span>OBJECT / FILES</span><div><button type="button" onClick={onRefresh} title="Refresh workspace"><Glyph name="refresh" size={12} /></button><button type="button" onClick={onNew} title="New file"><Glyph name="plus" size={12} /></button><button type="button" onClick={onRename} disabled={!activePath} title="Rename active file"><Glyph name="diff" size={12} /></button><button type="button" onClick={onDelete} disabled={!activePath} title="Delete active file"><Glyph name="trash" size={12} /></button></div></div>
      <section class="ex-tree"><div class="ex-section-label"><span>SCENE</span><span>{parts.length}</span></div>{parts.map((part) => <button key={part} type="button" class={`ex-part ${part === activePart ? 'is-active' : ''}`} onClick={() => onPart(part)}><Glyph name="cube" size={12} /><span>{part}</span></button>)}</section>
      <section class="ex-tree ex-tree-files"><div class="ex-section-label"><span>FILES</span><span>{files.length}</span></div>{files.slice(0, 28).map((entry) => <button key={entry.path} type="button" class={`ex-row ${entry.path === activePath ? 'is-active' : ''}`} onClick={() => onOpen(entry.path)} title={entry.path}><FileMark path={entry.path} size={15} /><span>{entry.name || last(entry.path)}</span>{entry.size ? <em>{api.sizeOf(entry.size)}</em> : null}</button>)}{!files.length ? <p class="ex-muted">Workspace is empty.</p> : null}</section>
      <section class="ex-tree"><div class="ex-section-label"><span>FOLDERS</span><span>{dirs.filter((entry) => entry.type === 'dir').length}</span></div>{dirs.filter((entry) => entry.type === 'dir').slice(0, 8).map((entry) => <div key={entry.path}><button type="button" class={`ex-row is-dir ${openFolder === entry.path ? 'is-open' : ''}`} onClick={() => onToggle(entry.path)}><Glyph name="chevron" size={10} /><span>{entry.name}</span></button>{openFolder === entry.path ? (tree[entry.path] || []).filter((item) => item.type !== 'dir').map((item) => <button key={item.path} type="button" class={`ex-row is-nested ${item.path === activePath ? 'is-active' : ''}`} onClick={() => onOpen(item.path)}><FileMark path={item.path} size={14} /><span>{item.name}</span></button>) : null}</div>)}</section>
      <section class="ex-tree"><div class="ex-section-label"><span>GENERATED</span><span>{models.length}</span></div>{models.slice(0, 9).map((item) => <button key={item.name} type="button" class={`ex-model-row ${activeModel === item.name ? 'is-active' : ''}`} onClick={() => onModel(item.name)}><FileMark path={item.name} size={14} /><span>{item.name.replace(/\.glb$/i, '')}</span></button>)}{!models.length ? <p class="ex-muted">Generate a mesh to populate this list.</p> : null}</section>
    </aside>
  );
}

function Viewport({ holo, onHolo, activePart, model }) {
  const host = useRef(null);
  const scene = useRef(null);
  const handVideo = useRef(null);
  const handCanvas = useRef(null);
  const handTracker = useRef(null);
  const [error, setError] = useState('');
  const [handOn, setHandOn] = useState(false);
  const [handStatus, setHandStatus] = useState('Kamera nonaktif');
  const [handError, setHandError] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraId, setCameraId] = useState('');
  const modelPath = model?.glb || model?.path || '';
  useEffect(() => {
    if (!host.current) return undefined;
    let alive = true;
    import('../core/scene.js').then(({ createScene }) => {
      if (!alive || !host.current) return;
      try { scene.current = createScene(host.current); }
      catch (cause) { setError(cause.message || 'WebGL is unavailable.'); }
    }).catch((cause) => setError(cause.message || '3D engine could not load.'));
    return () => { alive = false; scene.current?.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { scene.current?.setHologram(holo); }, [holo]);
  useEffect(() => { scene.current?.setHighlight(activePart); }, [activePart]);
  useEffect(() => { if (modelPath) scene.current?.load(modelPath).catch((cause) => setError(cause.message || 'Model could not be loaded.')); }, [modelPath]);
  useEffect(() => {
    if (!handOn) { setHandStatus('Kamera nonaktif'); return undefined; }
    let alive = true;
    setHandError('');
    setHandStatus('Memuat hand tracking…');
    createHandTracker({
      video: handVideo.current,
      canvas: handCanvas.current,
      deviceId: cameraId,
      onStatus: setHandStatus,
      onGesture: (gesture) => {
        const current = scene.current;
        if (!current) return;
        if (gesture.type === 'zoom') current.zoomBy(gesture.factor);
        else if (gesture.type === 'orbit') current.orbitBy(gesture.dx, gesture.dy);
        else if (gesture.type === 'reset') current.resetView();
        else if (gesture.type === 'mode') onHolo(gesture.value === 'holo');
      },
    }).then((tracker) => {
      if (!alive) { tracker.dispose(); return; }
      handTracker.current = tracker;
      navigator.mediaDevices?.enumerateDevices().then((list) => setCameras(list.filter((item) => item.kind === 'videoinput'))).catch(() => {});
    }).catch((cause) => {
      if (!alive) return;
      setHandError(cause?.message || 'Hand tracking tidak tersedia.');
      setHandOn(false);
    });
    return () => { alive = false; handTracker.current?.dispose(); handTracker.current = null; };
  }, [handOn, onHolo, cameraId]);
  return (
    <section class={`ex-viewport ${holo ? 'is-holo' : 'is-real'}`}>
      <div class="ex-viewport-host" ref={host} />
      <div class="ex-corner tl" /><div class="ex-corner tr" /><div class="ex-corner bl" /><div class="ex-corner br" />
      <div class="ex-vp-top"><span class="ex-live"><i />Live preview</span><div class="ex-vp-actions"><button type="button" class={`ex-hand-toggle ${handOn ? 'is-active' : ''}`} onClick={() => setHandOn((value) => !value)} title="Hand tracking"><Glyph name="hand" size={13} /> Hand</button><div class="ex-vp-modes"><button type="button" class={holo ? 'is-active' : ''} onClick={() => onHolo(true)}>Hologram</button><button type="button" class={!holo ? 'is-active' : ''} onClick={() => onHolo(false)}>Realistic</button></div></div></div>
      {!modelPath ? <div class="ex-callout a"><span>{activePart || 'Assembly'}</span><small>Pitch Pivot · 42.5°</small></div> : null}
      {!modelPath ? <div class="ex-callout b"><span>Actuator clearance</span><small>0.15 mm · within tolerance</small></div> : null}
      {!modelPath ? <div class="ex-callout c"><span>8.3K polys</span><small>Manifold</small></div> : null}
      <div class="ex-axis"><b>Y</b><i>X</i><em>Z</em></div>
      <div class="ex-vp-foot"><span>Perspective</span><span>{holo ? 'Hologram' : 'Realistic'}</span><span>Focus: {modelPath ? last(modelPath) : (activePart || 'assembly')}</span></div>
      {handOn || handError ? (
        <div class={`ex-hand-hud ${handError ? 'has-error' : ''}`}>
          <div class="ex-hand-preview">
            <video ref={handVideo} muted playsInline />
            <canvas ref={handCanvas} />
            <span class="ex-hand-state"><i />{handError || handStatus}</span>
          </div>
          <div class="ex-hand-guide">
            <b>HAND TRACKING</b>
            <span>Cubit · zoom</span>
            <span>Telapak · putar</span>
            <span>Usap · Hologram / Realistic</span>
            <span>Kepal · reset</span>
            <small title="Gunakan kamera IR/ToF untuk kondisi gelap">IR/ToF untuk gelap</small>
            <select value={cameraId} onChange={(event) => setCameraId(event.currentTarget.value)} aria-label="Kamera hand tracking"><option value="">Kamera default</option>{cameras.map((camera, index) => <option key={camera.deviceId || index} value={camera.deviceId}>{camera.label || `Kamera ${index + 1}`}</option>)}</select>
          </div>
          <button type="button" class="ex-hand-close" onClick={() => { setHandOn(false); setHandError(''); }} title="Matikan hand tracking"><Glyph name="close" size={12} /></button>
        </div>
      ) : null}
      {error ? <div class="ex-viewport-error">{error}</div> : null}
    </section>
  );
}

function LazyCode(props) {
  const [Editor, setEditor] = useState(null);
  useEffect(() => { let alive = true; import('../core/editor.jsx').then((module) => { if (alive) setEditor(() => module.default); }).catch(() => {}); return () => { alive = false; }; }, []);
  return Editor ? <Editor {...props} /> : <div class="ex-code-placeholder">Loading editor…</div>;
}

function ToolMessage({ message }) {
  const args = message.toolArgs && Object.keys(message.toolArgs).length ? JSON.stringify(message.toolArgs, null, 2) : message.content;
  return (
    <details class={`ex-tool ${message.toolStatus || ''}`}>
      <summary><Glyph name={message.toolStatus === 'running' ? 'refresh' : message.toolStatus === 'failed' ? 'alert' : 'check'} size={12} /><b>{message.name || 'tool'}</b><span>{message.toolStatus || 'done'}</span></summary>
      {args ? <pre>{String(args).slice(0, 1600)}</pre> : null}
      {message.result ? <pre class="ex-tool-result">{String(message.result).slice(-2200)}</pre> : null}
    </details>
  );
}

function Transcript({ messages, busy, onQuick, onClear, tab, onTab, code }) {
  const body = useRef(null);
  useEffect(() => { if (body.current) body.current.scrollTop = body.current.scrollHeight; }, [messages, busy]);
  return (
    <aside class="ex-transcript">
      <div class="ex-transcript-head"><div><span>AGENT CHANNEL</span><h2>{tab === 'code' ? 'Code & Diff' : 'Conversation'}</h2></div><button type="button" onClick={onClear} title="Clear transcript"><Glyph name="trash" size={13} /></button></div>
      <div class="ex-transcript-tabs"><button type="button" class={tab === 'chat' ? 'is-active' : ''} onClick={() => onTab('chat')}>Agent Chat</button><button type="button" class={tab === 'code' ? 'is-active' : ''} onClick={() => onTab('code')}>Code &amp; Diff</button></div>
      {tab === 'code' ? <div class="ex-transcript-code">{code}</div> : <div class="ex-transcript-body" ref={body}>
        {!messages.length ? (
          <div class="ex-welcome">
            <span class="ex-kicker">EXELYN AGENT</span>
            <h3>Workspace ready</h3>
            <p>I can inspect the assembly, edit generator files, and regenerate the mesh. Describe a change or start with a prompt.</p>
            <div class="ex-quick">{['Generate a bevel gear', 'Inspect joint clearance', 'Refactor the generator'].map((text) => <button key={text} type="button" onClick={() => onQuick(text)}>{text}</button>)}</div>
          </div>
        ) : messages.map((message) => {
          if (message.role === 'user') return <div key={message.id} class="ex-msg is-user"><span>YOU</span><p>{message.content}</p></div>;
          if (message.role === 'thinking') return <div key={message.id} class="ex-msg is-thinking"><span>THINKING</span><p>{message.content}</p></div>;
          if (message.role === 'tool') return <ToolMessage key={message.id} message={message} />;
          if (message.role === 'plan') return <div key={message.id} class="ex-msg is-plan"><span>PLAN</span><p>{message.content}</p></div>;
          if (message.role === 'error') return <div key={message.id} class="ex-msg is-error"><span>ERROR</span><p>{message.content}</p></div>;
          return <div key={message.id} class="ex-msg is-agent"><span>EXELYN</span><Markdown text={message.content} />{message.streaming ? <i class="ex-caret" /> : null}</div>;
        })}
        {busy ? <div class="ex-thinking"><i /><span>Agent is working</span></div> : null}
      </div>}
      <div class="ex-transcript-foot"><i class={busy ? 'is-busy' : ''} />{busy ? 'Live · working' : 'Live · listening'}<span>Ready</span></div>
    </aside>
  );
}

function Composer({ value, setValue, onSubmit, busy, locked, onStop, onStopVoice, inputRef, attachment, onClearAttachment }) {
  return (
    <div class="ex-composer">
      <button type="button" class="ex-plus" onClick={() => setValue((current) => current || '@')} title="Attach workspace file" disabled={locked}><Glyph name="plus" size={16} /></button>
      <div class="ex-composer-main">
        {attachment ? <button type="button" class="ex-attach" onClick={onClearAttachment}><FileMark path={attachment} size={12} />{last(attachment)}<Glyph name="close" size={9} /></button> : null}
        <input ref={inputRef} value={value} disabled={locked} onInput={(event) => setValue(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSubmit(); } }} placeholder={locked ? 'Exelyn sedang berbicara…' : 'Describe geometry, a shader, or code changes…'} aria-label="Message the agent" />
      </div>
      <button type="button" class={`ex-send ${busy || locked ? 'is-stop' : ''}`} onClick={locked ? onStopVoice : busy ? onStop : onSubmit} title={locked ? 'Stop voice' : busy ? 'Stop agent' : 'Send'}><Glyph name={busy || locked ? 'stop' : 'send'} size={17} /></button>
    </div>
  );
}

function Actions({ mode, meshReady, onMesh, onRefactor, onExport }) {
  return (
    <div class="ex-actions">
      <button type="button" onClick={onMesh} disabled={!meshReady}><Glyph name="play" size={12} />Generate Mesh</button>
      <button type="button" onClick={onRefactor}><Glyph name="diff" size={12} />Refactor Code</button>
      <button type="button" onClick={onExport}><Glyph name="export" size={12} />Export {mode === 'code' ? 'Project' : 'GLB'}</button>
    </div>
  );
}

function Sheet({ title, kicker, onClose, children, wide }) {
  return (
    <div class="ex-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div class={`ex-sheet ${wide ? 'is-wide' : ''}`} role="dialog" aria-label={title}>
        <header class="ex-sheet-head"><div><span>{kicker}</span><h2>{title}</h2></div><button type="button" onClick={onClose} aria-label="Close"><Glyph name="close" size={14} /></button></header>
        <div class="ex-sheet-body">{children}</div>
      </div>
    </div>
  );
}

function SettingsSheet({ open, onClose, initial, providers, onSaved }) {
  const [provider, setProvider] = useState('nvidia');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [models, setModels] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const selected = providers.find((item) => item.id === provider);
  useEffect(() => {
    if (!open) return;
    setProvider(initial?.provider || initial?.active?.provider || 'nvidia');
    setModel(initial?.model === 'auto' ? '' : (initial?.model || initial?.active?.model || ''));
    setKey(''); setNote('');
  }, [open, initial]);
  useEffect(() => {
    if (!open || !provider) return undefined;
    let alive = true;
    api.getProviderModels(provider).then((data) => { if (alive) setModels(data.models || []); }).catch(() => {});
    return () => { alive = false; };
  }, [open, provider]);
  if (!open) return null;
  const run = async (fn, message) => {
    setBusy(true); setNote('');
    try { const result = await fn(); setNote(message || 'Saved.'); onSaved?.(result); return result; }
    catch (cause) { setNote(cause.message || 'Could not save.'); return null; }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Provider & Model" kicker="CONFIGURATION" onClose={onClose} wide>
      <div class="ex-provider-grid">{providers.filter((item) => !item.retired).map((item) => <button key={item.id} type="button" class={`ex-provider ${provider === item.id ? 'is-active' : ''}`} onClick={() => setProvider(item.id)}><span>{item.name}</span>{item.freeTier ? <em>free</em> : null}</button>)}</div>
      <div class="ex-field"><label>ACTIVE · {initial?.provider || initial?.active?.provider || 'nvidia'} / {initial?.model || initial?.active?.model || 'auto'}</label></div>
      <div class="ex-field"><label>API KEY {selected?.hasKey ? '· STORED' : '· NOT SET'}</label><input type="password" value={key} onInput={(event) => setKey(event.currentTarget.value)} placeholder={selected?.hasKey ? 'Leave blank to keep stored key' : `API key ${selected?.name || provider}`} autocomplete="off" /></div>
      <div class="ex-row"><button type="button" class="ex-btn" onClick={() => run(() => api.disconnectProvider(provider), 'Provider disconnected.')} disabled={busy || !selected?.hasKey}>Disconnect</button><button type="button" class="ex-btn is-primary" onClick={() => run(() => api.connectProvider(provider, key), 'Provider connected.')} disabled={busy || !key.trim()}>Connect</button></div>
      <div class="ex-row"><span class="ex-kicker">MODEL</span><button type="button" class="ex-btn" onClick={() => run(() => api.putSettings({ provider, model: '' }), 'Auto route active.')} disabled={busy}>Auto route</button></div>
      <div class="ex-model-list">{models.map((item) => { const id = item.id || item.name; return <button key={id} type="button" class={`ex-model-option ${model === id ? 'is-active' : ''}`} onClick={() => { setModel(id); run(() => api.activateProvider(provider, id), `Active model: ${id}`); }}><span>{item.name || item.id}</span><em>{item.freeTier ? 'free' : ''}</em></button>; })}{!models.length ? <p class="ex-muted">Select a provider to load models.</p> : null}</div>
      {note ? <p class="ex-note">{note}</p> : null}
    </Sheet>
  );
}

function StatusSheet({ open, onClose, config, status, tools, graph, sessions, models }) {
  if (!open) return null;
  const rows = [['Version', config?.version || '—'], ['Provider', status?.provider || '—'], ['Model', status?.model || '—'], ['Online', status?.online ? 'yes' : 'no'], ['Platform', status?.platform || '—'], ['Node', status?.node || '—'], ['Sessions', sessions], ['Models', models], ['Tools', tools.length], ['Graph', graph?.nodes ? `${graph.nodes} nodes` : '—']];
  return <Sheet title="Runtime & Agent" kicker="SYSTEM VITALS" onClose={onClose}><div class="ex-stat-grid">{rows.map(([label, value]) => <div key={label} class="ex-stat"><span>{label}</span><strong>{String(value)}</strong></div>)}</div><div class="ex-field"><label>PROVIDER KEYS</label><div class="ex-chips">{(status?.providers || []).map((item) => <span key={item.id || item}>{item.name || item}</span>)}</div></div></Sheet>;
}

function SessionSheet({ open, onClose, sessions, sessionId, onNew, onOpen, onDelete }) {
  if (!open) return null;
  return (
    <Sheet title="Sessions" kicker="WORKSPACE HISTORY" onClose={onClose}>
      <div class="ex-row"><button type="button" class="ex-btn is-primary" onClick={onNew}>New session</button></div>
      <div class="ex-session-list">{sessions.map((item) => <button key={item.id} type="button" class={`ex-session ${sessionId === item.id ? 'is-active' : ''}`} onClick={() => onOpen(item.id)}><span>{item.title && item.title !== 'Sesi baru' ? item.title : 'New session'}</span><small>{item.count || 0} msg</small><b role="button" tabIndex={0} onClick={(event) => { event.stopPropagation(); onDelete(item.id); }}><Glyph name="trash" size={11} /></b></button>)}{!sessions.length ? <p class="ex-muted">No saved sessions.</p> : null}</div>
    </Sheet>
  );
}

function FileSheet({ state, value, setValue, onClose, onSubmit }) {
  if (!state) return null;
  const title = state.mode === 'create' ? 'New file' : state.mode === 'rename' ? 'Rename file' : 'Delete file';
  return (
    <Sheet title={title} kicker="WORKSPACE" onClose={onClose}>
      {state.mode !== 'delete' ? <div class="ex-field"><label>PATH</label><input value={value} onInput={(event) => setValue(event.currentTarget.value)} placeholder="src/new-file.js" autofocus /></div> : <p class="ex-note">Delete <b>{state.path}</b>? This cannot be undone.</p>}
      <div class="ex-row"><button type="button" class="ex-btn" onClick={onClose}>Cancel</button><button type="button" class="ex-btn is-primary" onClick={onSubmit} disabled={state.mode !== 'delete' && !value.trim()}>{state.mode === 'delete' ? 'Delete' : 'Apply'}</button></div>
    </Sheet>
  );
}

export default function Studio() {
  const [mode, setMode] = useState('split');
  const [mobile, setMobile] = useState(() => window.innerWidth < 900);
  const [mobileTab, setMobileTab] = useState('chat');
  const [tree, setTree] = useState({});
  const [tabs, setTabs] = useState([]);
  const [openFolder, setOpenFolder] = useState('');
  const [panelTab, setPanelTab] = useState('chat');
  const [activePath, setActivePath] = useState('');
  const [models, setModels] = useState([]);
  const [activeModel, setActiveModel] = useState('');
  const [parts, setParts] = useState(FALLBACK_PARTS);
  const [activePart, setActivePart] = useState(FALLBACK_PARTS[2]);
  const [holo, setHolo] = useState(true);
  const [tool, setTool] = useState('select');
  const [prompt, setPrompt] = useState('');
  const [attachment, setAttachment] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [sessions, setSessions] = useState([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [fileSheet, setFileSheet] = useState(null);
  const [filePath, setFilePath] = useState('');
  const [config, setConfig] = useState({});
  const [settings, setSettings] = useState({});
  const [status, setStatus] = useState({});
  const [tools, setTools] = useState([]);
  const [graph, setGraph] = useState({});
  const [providers, setProviders] = useState([]);
  const [toast, setToast] = useState(null);
  const [voiceState, setVoiceState] = useState({ enabled: false, speaking: false, listening: false, message: '', analyser: null });
  const promptInput = useRef(null);
  const abort = useRef(null);
  const assistant = useRef('');
  const assistantText = useRef('');
  const thinking = useRef('');
  const toastTimer = useRef(null);
  const voiceService = useRef(null);
  const voiceSpeakNext = useRef(false);
  const voiceClap = useRef(() => {});
  const voiceTranscript = useRef(() => {});
  const sendRef = useRef(null);
  const busyRef = useRef(false);

  const active = tabs.find((tab) => tab.path === activePath);
  const content = active?.content || '';
  const activeModelData = models.find((item) => item.name === activeModel) || null;
  const modelLabel = settings?.model || settings?.active?.model || 'auto';
  const visibleParts = parts.length ? parts : FALLBACK_PARTS;
  const meshReady = Boolean(tabs.some((tab) => api.extOf(tab.path) === 'py'));
  busyRef.current = busy;

  const notify = (text, kind = 'ok') => {
    setToast({ text, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  };

  const refreshTree = async (path = '.') => {
    const data = await api.getFiles(path);
    setTree((current) => ({ ...current, [path]: data.entries || [] }));
    return data.entries || [];
  };
  const refreshModels = async () => {
    const data = await api.getModels();
    setModels(data.models || []);
    return data.models || [];
  };
  const refreshSessions = async () => {
    const data = await api.getSessions();
    setSessions(data.sessions || []);
    return data.sessions || [];
  };
  const refreshWorkspace = async () => { await Promise.allSettled([refreshTree('.'), refreshModels()]); };
  const refreshStatus = async () => {
    const result = await Promise.allSettled([api.getConfig(), api.getSettings(), api.getTools(), api.getStatus(), api.getGraph(), api.getProviders()]);
    if (result[0].status === 'fulfilled') setConfig(result[0].value || {});
    if (result[1].status === 'fulfilled') setSettings(result[1].value || {});
    if (result[2].status === 'fulfilled') setTools(result[2].value?.tools || result[2].value || []);
    if (result[3].status === 'fulfilled') setStatus(result[3].value || {});
    if (result[4].status === 'fulfilled') setGraph(result[4].value || {});
    if (result[5].status === 'fulfilled') setProviders(result[5].value?.providers || result[5].value || []);
  };

  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshStatus();
      const result = await Promise.allSettled([api.getModels(), api.getFiles('.'), api.getFile(START_FILE), api.getSessions()]);
      if (!alive) return;
      if (result[0].status === 'fulfilled') setModels(result[0].value?.models || []);
      if (result[1].status === 'fulfilled') {
        const entries = result[1].value.entries || [];
        setTree({ '.': entries });
        const examples = entries.find((entry) => entry.type === 'dir' && entry.name === 'examples');
        if (examples) {
          const sub = await api.getFiles(examples.path);
          setTree({ '.': entries, [examples.path]: sub.entries || [] });
        }
      }
      if (result[2].status === 'fulfilled') {
        const path = result[2].value.path || START_FILE;
        setTabs([{ path, content: result[2].value.content || '', dirty: false }]);
        setActivePath(path);
      }
      if (result[3].status === 'fulfilled') setSessions(result[3].value.sessions || []);
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const service = createAssistant({
      onState: (next) => setVoiceState(next),
      onDoubleClap: () => voiceClap.current(),
      onTranscript: (text) => voiceTranscript.current(text),
    });
    voiceService.current = service;
    return () => { service.dispose(); voiceService.current = null; };
  }, []);

  useEffect(() => () => { clearTimeout(toastTimer.current); abort.current?.abort(); }, []);

  useEffect(() => {
    const onKey = (event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveActive(); }
      if (mod && event.key.toLowerCase() === 'k') { event.preventDefault(); promptInput.current?.focus(); }
      if (event.key === 'Escape') { setSettingsOpen(false); setStatusOpen(false); setSessionsOpen(false); setFileSheet(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggleDir = async (path) => {
    setOpenFolder((current) => current === path ? '' : path);
    if (!tree[path]) {
      try { await refreshTree(path); } catch (cause) { notify(cause.message, 'error'); }
    }
  };

  const openFile = async (path) => {
    if (!path) return;
    try {
      const data = await api.getFile(path);
      const actual = data.path || path;
      setTabs((current) => current.some((tab) => tab.path === actual) ? current : [...current, { path: actual, content: data.content || '', dirty: false }]);
      setActivePath(actual);
      setAttachment(actual);
      setMode((current) => current === '3d' ? 'split' : current);
    } catch (cause) { notify(cause.message, 'error'); }
  };

  const changeContent = (value) => setTabs((current) => current.map((tab) => tab.path === activePath ? { ...tab, content: value, dirty: true } : tab));

  const saveActive = async () => {
    if (!activePath) return notify('Open a file first.', 'warn');
    try {
      await api.putFile(activePath, content);
      setTabs((current) => current.map((tab) => tab.path === activePath ? { ...tab, dirty: false } : tab));
      notify('File saved.');
    } catch (cause) { notify(cause.message, 'error'); }
  };

  const closeTab = (path) => {
    const index = tabs.findIndex((tab) => tab.path === path);
    const next = tabs.filter((tab) => tab.path !== path);
    setTabs(next);
    if (path === activePath) setActivePath(next[Math.max(0, index - 1)]?.path || '');
    if (attachment === path) setAttachment('');
  };

  const addMessage = (message) => {
    const item = { id: uid(), ts: Date.now(), ...message };
    setMessages((current) => [...current, item].slice(-160));
    return item;
  };
  const ensureAssistant = () => {
    if (assistant.current) return assistant.current;
    const item = addMessage({ role: 'assistant', content: '', streaming: true });
    assistant.current = item.id;
    return item.id;
  };
  const updateAssistant = (text) => {
    const id = ensureAssistant();
    setMessages((current) => current.map((message) => message.id === id ? { ...message, content: text, streaming: true } : message));
  };
  const finishAssistant = (text) => {
    const id = assistant.current;
    if (id) setMessages((current) => current.map((message) => message.id === id ? { ...message, content: text ?? message.content, streaming: false } : message));
    else if (text) addMessage({ role: 'assistant', content: text });
    assistant.current = '';
    assistantText.current = '';
  };

  const startListening = () => {
    try { voiceService.current?.listen({ onError: (error) => notify(error.message, 'error') }); }
    catch (cause) { notify(cause.message, 'error'); }
  };

  const speakGreeting = async (listenAfter = true, useModel = true) => {
    const context = { model: activeModel, activeFile: activePath, busy, online: Boolean(status?.online) };
    const local = buildGreeting(context);
    setVoiceState((current) => ({ ...current, message: local }));
    const generated = useModel ? await modelGreeting(context).catch(() => '') : '';
    const greeting = generated || local;
    if (generated) setVoiceState((current) => ({ ...current, message: greeting }));
    try {
      await voiceService.current?.speak(greeting);
      if (listenAfter && voiceService.current?.enabled) startListening();
    } catch (cause) { notify(cause.message, 'error'); }
  };

  const enableVoice = async () => {
    try { await voiceService.current?.enable(); }
    catch (cause) { notify(cause.message, 'error'); }
  };
  const testVoice = () => speakGreeting(false, false);
  const stopVoice = () => voiceService.current?.stop();
  const disableVoice = () => voiceService.current?.disable();

  voiceClap.current = () => { speakGreeting(true); };
  voiceTranscript.current = (text) => {
    if (busyRef.current) { notify('Agent masih bekerja. Tunggu sebentar.', 'warn'); return; }
    voiceSpeakNext.current = true;
    sendRef.current?.(text, { voice: true });
  };

  const send = async (value, options = {}) => {
    if (!options.voice) voiceSpeakNext.current = false;
    const text = String(value ?? prompt).trim();
    if (!text || busy) return;
    setPrompt('');
    setBusy(true);
    addMessage({ role: 'user', content: text });
    assistant.current = '';
    assistantText.current = '';
    thinking.current = '';
    const controller = new AbortController();
    abort.current = controller;
    const context = activePath ? `\n\nActive file: ${activePath}` : '';
    try {
      await api.sendMessage({ text: `${text}${context}`, sessionId }, (event, data) => {
        if (event === 'session' && data?.id) setSessionId(data.id);
        if (event === 'token' && data?.text) { assistantText.current += data.text; updateAssistant(assistantText.current); }
        if (event === 'activity') {
          if (data.type === 'thinking') {
            if (!thinking.current) thinking.current = addMessage({ role: 'thinking', content: data.text || '' }).id;
            else setMessages((current) => current.map((message) => message.id === thinking.current ? { ...message, content: data.text || '' } : message));
          }
          if (data.type === 'tool_start') {
            thinking.current = '';
            let args = data.args;
            try { args = typeof args === 'string' ? JSON.parse(args) : args; } catch { args = {}; }
            addMessage({ role: 'tool', name: data.tool || data.name || 'tool', content: JSON.stringify(args || {}, null, 2), toolArgs: args || {}, toolId: data.id, toolStatus: 'running' });
          }
          if (data.type === 'tool_output' || data.type === 'tool_result') {
            setMessages((current) => current.map((message) => message.toolId === data.id ? { ...message, toolStatus: data.type === 'tool_result' ? (data.ok ? 'done' : 'failed') : 'running', result: `${message.result || ''}${data.text || data.result || ''}`.slice(-6000) } : message));
          }
          if (data.type === 'plan') addMessage({ role: 'plan', content: data.text || (data.plan?.phases || []).map((phase) => phase.label).join('\n') });
          if (data.type === 'error') addMessage({ role: 'error', content: data.text || data.detail || 'Agent error' });
        }
        if (event === 'final') {
          const finalText = data?.text || data?.output || assistantText.current || '';
          finishAssistant(finalText);
          if (data?.ok === false) addMessage({ role: 'error', content: data.error || 'Agent could not complete the task.' });
          if (voiceSpeakNext.current) {
            voiceSpeakNext.current = false;
            if (finalText) voiceService.current?.speak(finalText, { onEnd: () => startListening() }).catch(() => {});
          }
        }
      }, controller.signal);
      await Promise.allSettled([refreshTree('.'), refreshModels(), refreshSessions()]);
    } catch (cause) {
      if (cause.name !== 'AbortError') addMessage({ role: 'error', content: cause.message || 'Agent request failed.' });
    } finally {
      setBusy(false);
      abort.current = null;
    }
  };

  sendRef.current = send;

  const stop = () => { abort.current?.abort(); setBusy(false); finishAssistant(); voiceSpeakNext.current = false; notify('Agent stopped.', 'warn'); };

  const generate = async (code) => {
    const script = String(code || (api.extOf(activePath) === 'py' ? content : '')).trim();
    if (!script) return notify('Open a Python generator first.', 'warn');
    setBusy(true);
    try {
      const name = last(activePath).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'mesh';
      const result = await api.buildModel(script, name);
      if (!result.ok) throw new Error(result.error || 'Mesh generation failed.');
      const list = await refreshModels();
      const created = list.find((item) => item.name === result.name) || list[0];
      if (created) setActiveModel(created.name);
      setMode('3d');
      addMessage({ role: 'assistant', content: `Mesh **${result.name || name}** is ready in the viewport.` });
      notify('Mesh generated.');
    } catch (cause) { addMessage({ role: 'error', content: cause.message }); notify(cause.message, 'error'); }
    finally { setBusy(false); }
  };

  const exportNow = async () => {
    try {
      const scope = mode === 'code' || !activeModel ? 'project' : 'model';
      const result = await api.exportWorkspace(scope, scope === 'project' ? 'exelyn-project' : activeModel);
      if (!result.ok) throw new Error(result.error || 'Export failed.');
      if (result.url) { const link = document.createElement('a'); link.href = result.url; link.download = ''; document.body.appendChild(link); link.click(); link.remove(); }
      notify('Export ready.');
    } catch (cause) { notify(cause.message, 'error'); }
  };

  const createSession = async () => {
    try { const data = await api.newSession(); setSessionId(data.id); setMessages([]); setSessionsOpen(false); await refreshSessions(); notify('New session created.'); }
    catch (cause) { notify(cause.message, 'error'); }
  };
  const openSession = async (id) => {
    try {
      const data = await api.getSession(id);
      setSessionId(data.id || id);
      setMessages((data.messages || []).map((message, index) => ({ id: message.id || `s-${index}`, role: message.role || 'assistant', content: message.content || '', name: message.name, toolArgs: message.toolArgs, result: message.result, toolStatus: message.toolStatus || (message.role === 'tool' ? 'done' : undefined) })));
      setSessionsOpen(false); setMobileTab('chat'); notify('Session loaded.');
    } catch (cause) { notify(cause.message, 'error'); }
  };
  const deleteSession = async (id) => {
    if (!window.confirm('Delete this session?')) return;
    try { await api.removeSession(id); if (id === sessionId) { setSessionId(''); setMessages([]); } await refreshSessions(); notify('Session deleted.'); }
    catch (cause) { notify(cause.message, 'error'); }
  };

  const openFileSheet = (state) => { setFilePath(state.path || 'src/new-file.js'); setFileSheet(state); };
  const submitFileSheet = async () => {
    if (!fileSheet) return;
    try {
      if (fileSheet.mode === 'create') { await api.putFile(filePath, ''); await refreshTree('.'); setFileSheet(null); await openFile(filePath); notify('File created.'); return; }
      if (fileSheet.mode === 'rename') { const result = await api.moveFile(fileSheet.path, filePath); const next = result.path || filePath; setTabs((current) => current.map((tab) => tab.path === fileSheet.path ? { ...tab, path: next } : tab)); if (activePath === fileSheet.path) setActivePath(next); await refreshTree('.'); setFileSheet(null); notify('File renamed.'); return; }
      await api.removeFile(fileSheet.path); closeTab(fileSheet.path); await refreshTree('.'); setFileSheet(null); notify('File deleted.');
    } catch (cause) { notify(cause.message, 'error'); }
  };

  const toolAction = (id) => {
    setTool(id);
    if (id === 'code') setMode('code');
    else if (id === 'files') notify('Workspace files are pinned in the left panel.');
    else if (id === 'settings') setSettingsOpen(true);
    else if (id === 'world') { setHolo((value) => !value); notify(holo ? 'Realistic preview.' : 'Hologram preview.'); }
    else if (id === 'orbit') notify('Drag the viewport to orbit.');
  };

  const quick = (text) => { setPrompt(text); requestAnimationFrame(() => promptInput.current?.focus()); };

  const codeDesk = <LazyCode tabs={tabs.map((tab) => tab.path)} active={activePath} content={content} dirty={Boolean(active?.dirty)} onChange={changeContent} onSelect={setActivePath} onClose={closeTab} onSave={saveActive} />;
  const viewport = <Viewport holo={holo} onHolo={setHolo} activePart={activePart} model={activeModelData} />;
  const objectPanel = <ObjectPanel tree={tree} onToggle={toggleDir} openFolder={openFolder} onOpen={openFile} activePath={activePath} parts={visibleParts} activePart={activePart} onPart={setActivePart} models={models} activeModel={activeModel} onModel={setActiveModel} onRefresh={refreshWorkspace} onNew={() => openFileSheet({ mode: 'create' })} onRename={() => activePath && openFileSheet({ mode: 'rename', path: activePath })} onDelete={() => activePath && openFileSheet({ mode: 'delete', path: activePath })} />;
  const panelCode = <LazyCode tabs={tabs.map((tab) => tab.path)} active={activePath} content={content} dirty={Boolean(active?.dirty)} onChange={changeContent} onSelect={setActivePath} onClose={closeTab} onSave={saveActive} />;
  const transcript = <Transcript messages={messages} busy={busy} onQuick={quick} onClear={() => setMessages([])} tab={panelTab} onTab={setPanelTab} code={panelCode} />;
  const voiceLocked = voiceState.speaking || voiceState.message === 'Menyiapkan suara…';
  const composer = <Composer value={prompt} setValue={setPrompt} onSubmit={() => send()} busy={busy} locked={voiceLocked} onStop={stop} onStopVoice={stopVoice} inputRef={promptInput} attachment={attachment} onClearAttachment={() => setAttachment('')} />;
  const voiceDock = <VoiceDock state={voiceState} onEnable={enableVoice} onTalk={startListening} onStop={stopVoice} onTest={testVoice} onDisable={disableVoice} />;
  const actions = <Actions mode={mode} meshReady={meshReady} onMesh={() => generate()} onRefactor={() => send('Refactor the active file for clarity while preserving behavior.')} onExport={exportNow} />;

  return (
    <div class={`ex-app mode-${mode} ${mobile ? 'is-mobile' : 'is-desktop'}`}>
      <Header mode={mode} onMode={setMode} model={modelLabel} busy={busy} onExport={exportNow} onStatus={() => { setStatusOpen(true); refreshStatus(); }} onSettings={() => setSettingsOpen(true)} onSessions={() => setSessionsOpen(true)} />
      {!mobile ? (
        <main class="ex-workspace">
          <div class="ex-stage">{mode === 'code' ? <div class="ex-code-stage">{codeDesk}</div> : viewport}</div>
          <Rail tool={mode === 'code' ? 'code' : tool} onTool={toolAction} />
          {objectPanel}
          <div class="ex-dock">{voiceDock}{composer}{actions}</div>
          {transcript}
        </main>
      ) : (
        <main class="ex-mobile">
          <section class="ex-mobile-viewport">{mode === 'code' ? <div class="ex-center-code">{codeDesk}</div> : <>{viewport}<Rail tool={tool} onTool={toolAction} /></>}</section>
          <section class="ex-mobile-sheet">
            <div class="ex-grab" />
            <div class="ex-mobile-tabs" role="tablist">{[['chat', 'Agent Chat'], ['code', 'Code'], ['scene', 'Scene'], ['files', 'Files'], ['terminal', 'Terminal']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={mobileTab === id} class={mobileTab === id ? 'is-active' : ''} onClick={() => setMobileTab(id)}>{label}</button>)}</div>
            <div class="ex-mobile-body">
              {mobileTab === 'chat' ? transcript : null}
              {mobileTab === 'code' ? <div class="ex-mobile-code">{codeDesk}</div> : null}
              {mobileTab === 'scene' ? objectPanel : null}
              {mobileTab === 'files' ? objectPanel : null}
              {mobileTab === 'terminal' ? <div class="ex-terminal"><span>workspace://exelyn</span>{messages.map((message) => <p key={message.id}><b>{message.role}</b> {String(message.content || '').slice(0, 200)}</p>)}</div> : null}
            </div>
            <div class="ex-mobile-compose">{voiceDock}{composer}{actions}</div>
          </section>
        </main>
      )}
      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} initial={settings} providers={providers} onSaved={refreshStatus} />
      <StatusSheet open={statusOpen} onClose={() => setStatusOpen(false)} config={config} status={status} tools={tools} graph={graph} sessions={sessions.length} models={models.length} />
      <SessionSheet open={sessionsOpen} onClose={() => setSessionsOpen(false)} sessions={sessions} sessionId={sessionId} onNew={createSession} onOpen={openSession} onDelete={deleteSession} />
      <FileSheet state={fileSheet} value={filePath} setValue={setFilePath} onClose={() => setFileSheet(null)} onSubmit={submitFileSheet} />
      {toast ? <div class={`ex-toast is-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}
