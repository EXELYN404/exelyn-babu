import { useEffect, useRef, useState } from 'preact/hooks';
import Header from './components/Header.jsx';
import ToolDock from './components/ToolDock.jsx';
import Explorer from './components/Explorer.jsx';
import CodeCard from './components/CodeCard.jsx';
import CommandBar from './components/CommandBar.jsx';
import MobileSheet from './components/MobileSheet.jsx';
import Viewport3D from './components/Viewport3D.jsx';
import { AgentStream, SettingsPanel, StatusPanel, TerminalPanel } from './components/Panels.jsx';
import { sse, config as loadConfig, settings as loadSettings, models as loadModels, sessions as loadSessions, files as loadFiles, file as loadFile, saveFile, tools as loadTools, graphStatus, runModel, basename, ext } from './lib/api.js';

const FALLBACK_SCRIPT = `units("mm")

# EXELYN / Joint B-12 procedural actuator
# Clearance is kept at 0.15 mm for the bearing seat.
radius = 22.0
clearance = 0.15
teeth = 24

_hub = cyl(radius, 18, segs=64)
_ring = gear(teeth, m=1.8, h=10, bore=12)
_body = add(_hub, _ring)
_bore = cyl(10 + clearance, 40, segs=64)
_seat = radial(cyl(3, 12, at=(radius - 4, 0, 0)), 6)

joint_b12 = cut(cut(_body, _bore), _seat) | fillet(vertical, 1.2)
`;

const DEFAULT_FILE = { path: 'examples/generator_mesh.py', content: FALLBACK_SCRIPT };

export default function App() {
  const [config, setConfig] = useState(null);
  const [settingsData, setSettingsData] = useState(null);
  const [models, setModels] = useState([]);
  const [sessionsList, setSessionsList] = useState([]);
  const [toolsData, setToolsData] = useState([]);
  const [graph, setGraph] = useState(null);

  const [tree, setTree] = useState({});
  const [expanded, setExpanded] = useState(() => new Set(['.']));
  const [activeFile, setActiveFile] = useState(DEFAULT_FILE);
  const [content, setContent] = useState(FALLBACK_SCRIPT);
  const [dirty, setDirty] = useState(false);

  const [mode, setMode] = useState('3d');
  const [tab, setTab] = useState('code');
  const [diff, setDiff] = useState(false);
  const [stats, setStats] = useState({ polys: '18.6K', manifold: true });
  const [activeModel, setActiveModel] = useState('');

  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('Workspace indexed • Ready');
  const [agentLines, setAgentLines] = useState([]);
  const [agentOpen, setAgentOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalOutput, setTerminalOutput] = useState([]);
  const [terminalCommand, setTerminalCommand] = useState('npm test');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const promptInput = useRef(null);
  const abortRef = useRef(null);
  const sessionIdRef = useRef('');
  const dirtyRef = useRef(false);
  const activePathRef = useRef(DEFAULT_FILE.path);
  const toastTimer = useRef(null);

  dirtyRef.current = dirty;
  activePathRef.current = activeFile.path;

  const notify = (text, kind = 'ok') => {
    setToast({ text, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };

  const addLine = (kind, text) => {
    if (!text) return;
    setAgentLines((current) => [...current, { kind, text: String(text).slice(0, 1200) }].slice(-120));
  };

  const refreshTree = async (path = '.') => {
    const data = await loadFiles(path);
    setTree((current) => ({ ...current, [path]: data.entries || [] }));
    return data;
  };

  const refreshModels = async () => {
    const data = await loadModels();
    const list = data.models || [];
    setModels(list);
    return list;
  };

  const refreshStatus = async () => {
    const [nextConfig, nextSettings, nextTools, nextGraph, nextSessions] = await Promise.allSettled([
      loadConfig(), loadSettings(), loadTools(), graphStatus(), loadSessions(),
    ]);
    if (nextConfig.status === 'fulfilled') setConfig(nextConfig.value);
    if (nextSettings.status === 'fulfilled') setSettingsData(nextSettings.value);
    if (nextTools.status === 'fulfilled') setToolsData(nextTools.value?.tools || nextTools.value || []);
    if (nextGraph.status === 'fulfilled') setGraph(nextGraph.value);
    if (nextSessions.status === 'fulfilled') setSessionsList(nextSessions.value?.sessions || []);
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshStatus();
      if (!alive) return;
      const [nextModels, root] = await Promise.allSettled([loadModels(), loadFiles('.')]);
      if (!alive) return;
      if (nextModels.status === 'fulfilled') {
        const list = nextModels.value?.models || [];
        setModels(list);
      }
      if (root.status === 'fulfilled') {
        setTree((current) => ({ ...current, '.': root.value.entries || [] }));
      }
      try {
        const opened = await loadFile(DEFAULT_FILE.path);
        if (!alive) return;
        setActiveFile({ path: opened.path, content: opened.content });
        setContent(opened.content);
        setDirty(false);
        setStatusText('Workspace indexed • Ready');
      } catch {
        if (!alive) return;
        setStatusText('Backend offline • preview mode');
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        promptInput.current?.focus();
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveActive();
      }
      if (event.key === 'Escape') {
        setSettingsOpen(false);
        setStatusOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggleTree = async (path) => {
    if (expanded.has(path)) {
      const next = new Set(expanded);
      next.delete(path);
      setExpanded(next);
      return;
    }
    const next = new Set(expanded);
    next.add(path);
    setExpanded(next);
    if (!tree[path]) {
      try { await refreshTree(path); } catch (error) { notify(error.message, 'error'); }
    }
  };

  const openFile = async (path) => {
    try {
      setStatusText(`Loading ${path}...`);
      const opened = await loadFile(path);
      setActiveFile({ path: opened.path, content: opened.content });
      setContent(opened.content);
      setDirty(false);
      setDiff(false);
      setTab('code');
      setStatusText(`${basename(opened.path)} loaded • Ready`);
    } catch (error) {
      notify(error.message, 'error');
      setStatusText('File tidak dapat dibuka');
    }
  };

  const saveActive = async () => {
    try {
      await saveFile(activeFile.path, content);
      setDirty(false);
      setStatusText('Saved • Workspace synced');
      notify('File saved.');
    } catch (error) {
      notify(error.message, 'error');
      setStatusText('Save failed');
    }
  };

  const changeContent = (value) => {
    setContent(value);
    setDirty(true);
    setStatusText('Unsaved changes • Ctrl+S to save');
  };

  const runTerminal = async (command) => {
    const value = String(command || '').trim();
    if (!value) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setTerminalOpen(true);
    setTerminalOutput([]);
    setBusy(true);
    setStatusText(`Running: ${value}`);
    try {
      await sse('/api/exec', { command: value, cwd: '.' }, (event, data) => {
        if (event === 'chunk') {
          setTerminalOutput((current) => [...current, { stream: data.stream, text: data.text }].slice(-220));
        }
        if (event === 'exit') {
          setTerminalOutput((current) => [...current, { stream: data.code === 0 ? 'stdout' : 'stderr', text: `\n[exit ${data.code}]\n` }]);
          setStatusText(data.code === 0 ? 'Command finished' : `Command exited ${data.code}`);
        }
      }, controller.signal);
      refreshTree('.').catch(() => {});
    } catch (error) {
      if (error.name !== 'AbortError') {
        setTerminalOutput((current) => [...current, { stream: 'stderr', text: error.message }]);
        setStatusText('Command failed');
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const sendAgent = async (text) => {
    const value = String(text || '').trim();
    if (!value || busy) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setAgentOpen(true);
    setStatusText('Agent running...');
    addLine('user', value);
    try {
      await sse('/api/message', { text: value, sessionId: sessionIdRef.current }, (event, data) => {
        if (event === 'session' && data?.id) sessionIdRef.current = data.id;
        if (event === 'activity') {
          const label = [data.tool || data.type, data.detail].filter(Boolean).join(' · ');
          if (label) addLine('activity', label);
        }
        if (event === 'log' && data?.line) addLine('activity', data.line);
        if (event === 'stderr' && data?.line) addLine('error', data.line);
        if (event === 'final') {
          if (data?.ok === false) {
            addLine('error', data.error || 'Agent gagal menyelesaikan tugas.');
            setStatusText('Agent failed');
          } else {
            if (data?.text) addLine('assistant', data.text);
            setStatusText('Agent completed • Workspace synced');
          }
        }
      }, controller.signal);
      await Promise.allSettled([refreshModels(), refreshTree('.')]);
      if (!dirtyRef.current) {
        try {
          const opened = await loadFile(activePathRef.current);
          setActiveFile({ path: opened.path, content: opened.content });
          setContent(opened.content);
          setDirty(false);
        } catch { /* file may have been moved by the agent */ }
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        addLine('error', error.message);
        setStatusText('Agent error');
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const generateMesh = async () => {
    if (busy) return;
    const script = ext(activeFile.path) === 'py' ? content : FALLBACK_SCRIPT;
    const name = basename(activeFile.path).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'joint';
    setBusy(true);
    setStatusText('Building mesh • sculta');
    addLine('activity', `sculta · ${name}`);
    try {
      const result = await runModel(script, name);
      if (!result.ok) throw new Error(result.error || 'Mesh generation failed.');
      const list = await refreshModels();
      const created = list.find((item) => item.name === result.name) || list[0];
      if (created) setActiveModel(created.name);
      setTab('scene');
      setStatusText('Mesh ready • Manifold');
      addLine('assistant', `Mesh ${result.name || name} berhasil dibangun.`);
      notify('Mesh generated.');
    } catch (error) {
      addLine('error', error.message);
      setStatusText('Mesh generation failed');
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const exportModel = () => {
    const selected = activeModel || models[0]?.name;
    if (!selected) {
      notify('Belum ada model. Jalankan Generate Mesh dulu.', 'error');
      return;
    }
    const link = document.createElement('a');
    link.href = `/models/${encodeURIComponent(selected)}`;
    link.download = selected;
    document.body.appendChild(link);
    link.click();
    link.remove();
    notify('Export GLTF dimulai.');
    setStatusText('Export GLTF • download started');
  };

  const handleAction = (key) => {
    if (key === 'mesh') return generateMesh();
    if (key === 'refactor') return sendAgent(`Refactor ${activeFile.path}. Pertahankan perilaku, kecilkan kompleksitas, dan jelaskan perubahan yang dibuat.`);
    if (key === 'export') return exportModel();
    if (key === 'run') {
      setTerminalOpen(true);
      return undefined;
    }
    return undefined;
  };

  const sendPrompt = () => {
    const value = prompt.trim();
    if (!value || busy) return;
    setPrompt('');
    if (value.startsWith('/')) {
      const [command] = value.slice(1).split(/\s+/);
      const argument = value.slice(command.length + 2).trim();
      if (command === 'run') return runTerminal(argument || terminalCommand);
      if (command === 'open') return openFile(argument);
      if (command === 'diff') { setDiff(true); setTab('diff'); return notify('AI diff view aktif.'); }
      if (command === 'clear') { setAgentLines([]); return notify('Agent stream dibersihkan.'); }
      if (command === 'model') { setSettingsOpen(true); return undefined; }
      if (command === 'help') {
        setAgentOpen(true);
        addLine('assistant', 'Perintah: /run <cmd>, /open <path>, /diff, /clear, /model, /help');
        return undefined;
      }
      return sendAgent(value);
    }
    return sendAgent(value);
  };

  const changeMode = (next) => {
    setMode(next);
    if (next === 'code') setTab('code');
    if (next === '3d') setTab('scene');
  };

  const focusFiles = () => {
    setTab('files');
    document.querySelector('.explorer')?.scrollIntoView({ block: 'nearest' });
  };

  const modelLabel = settingsData?.model || (config?.model && config.model !== 'auto' ? config.model : 'auto');
  const activeModelData = models.find((item) => item.name === activeModel) || null;

  return (
    <div class={`app mode-${mode}`}>
      <div class="grid-floor" aria-hidden="true" />
      <div class="hidden" aria-hidden="true" />
      <Viewport3D stats={stats} onStats={setStats} model={activeModelData} />

      <Header
        mode={mode}
        setMode={changeMode}
        model={modelLabel}
        onSettings={() => { setSettingsOpen(true); setStatusOpen(false); }}
        onStatus={() => { setStatusOpen(true); setSettingsOpen(false); refreshStatus(); }}
        onExport={exportModel}
        busy={busy}
        statusOk={Boolean(config)}
      />

      <ToolDock
        mode={mode}
        setMode={changeMode}
        onSettings={() => setSettingsOpen(true)}
        onToggleDiff={() => { setDiff((value) => !value); setTab('diff'); }}
        onFocusFiles={focusFiles}
      />

      <Explorer
        tree={tree}
        expanded={expanded}
        onToggle={toggleTree}
        onOpen={openFile}
        activePath={activeFile.path}
        models={models}
        activeModel={activeModel}
        onSelectModel={(model) => { setActiveModel(model?.name || ''); setTab('scene'); notify(model ? `Model aktif: ${basename(model.name)}` : 'Procedural assembly aktif.'); }}
      />

      <CodeCard
        file={activeFile}
        content={content}
        onChange={changeContent}
        onSave={saveActive}
        diff={diff}
        onToggleDiff={() => setDiff((value) => !value)}
        status={statusText}
        branch={dirty ? 'main // unsaved' : 'main // ai-generation'}
      />

      <CommandBar
        prompt={prompt}
        setPrompt={setPrompt}
        onSubmit={sendPrompt}
        onAction={handleAction}
        busy={busy}
        inputRef={promptInput}
      />

      <AgentStream open={agentOpen} onClose={() => setAgentOpen(false)} lines={agentLines} busy={busy} />
      <TerminalPanel
        open={terminalOpen}
        onClose={() => setTerminalOpen(false)}
        output={terminalOutput}
        command={terminalCommand}
        setCommand={setTerminalCommand}
        onRun={runTerminal}
        busy={busy}
      />

      <MobileSheet
        tab={tab}
        setTab={setTab}
        file={activeFile}
        content={content}
        onChange={changeContent}
        onSave={saveActive}
        status={statusText}
        branch={dirty ? 'main // unsaved' : 'main // ai-generation'}
        tree={tree}
        expanded={expanded}
        onToggle={toggleTree}
        onOpen={openFile}
        activePath={activeFile.path}
        onAction={handleAction}
        prompt={prompt}
        setPrompt={setPrompt}
        onSubmit={sendPrompt}
        busy={busy}
        inputRef={promptInput}
        models={models}
        activeModel={activeModel}
        onSelectModel={(model) => { setActiveModel(model?.name || ''); setTab('scene'); }}
      />

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initial={settingsData}
        onSaved={() => { refreshStatus(); notify('Pengaturan disimpan.'); }}
      />
      <StatusPanel
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        config={config}
        toolsData={toolsData}
        graph={graph}
        sessionsCount={sessionsList.length}
        modelsCount={models.length}
        onRefresh={refreshStatus}
      />

      {toast ? <div class={`toast glass is-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}
