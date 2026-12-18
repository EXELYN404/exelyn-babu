import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons.jsx';
import Header from './components/Header.jsx';
import ToolDock from './components/ToolDock.jsx';
import Explorer from './components/Explorer.jsx';
import CodeCard from './components/CodeCard.jsx';
import CommandBar from './components/CommandBar.jsx';
import MobileSheet from './components/MobileSheet.jsx';
import Viewport3D from './components/Viewport3D.jsx';
import WorkspaceCard from './components/WorkspaceCard.jsx';
import { SessionPanel, SettingsPanel, StatusPanel, TerminalPanel } from './components/Panels.jsx';
import {
  sse, config as loadConfig, settings as loadSettings, models as loadModels,
  sessions as loadSessions, session as loadSession, createSession, deleteSession,
  files as loadFiles, file as loadFile, saveFile, tools as loadTools, graphStatus,
  runModel, basename, ext, commands as loadCommands, runCommand,
  providers as loadProviders, systemStatus,
} from './lib/api.js';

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
const DEFAULT_PARTS = [
  { name: 'Base_Mount_Titanium', type: 'mesh' },
  { name: 'Main_Arm_Segment_01', type: 'mesh' },
  { name: 'Joint_B12_Actuator', type: 'mesh' },
  { name: 'End_Effector_Gripper', type: 'mesh' },
];

function text(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function argsText(args) {
  if (!args || typeof args !== 'object') return text(args);
  return Object.entries(args).map(([key, value]) => `${key}: ${text(value)}`).join('\n');
}

function mapSessionMessage(message, index) {
  const role = ['user', 'assistant', 'thinking', 'tool', 'plan', 'error', 'system'].includes(message.role) ? message.role : 'assistant';
  return {
    id: message.id || `s-${index}-${message.ts || Date.now()}`,
    role,
    name: message.name,
    content: text(message.content),
    toolArgs: message.toolArgs || {},
    result: text(message.result),
    toolStatus: message.toolStatus || (role === 'tool' ? 'done' : undefined),
    durationMs: message.durationMs || 0,
    ok: message.ok,
    ts: message.ts || Date.now(),
  };
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripAnsi(value) {
  return String(value || '').replace(ANSI_PATTERN, '');
}

export default function App() {
  const [config, setConfig] = useState(null);
  const [settingsData, setSettingsData] = useState(null);
  const [providersList, setProvidersList] = useState([]);
  const [models, setModels] = useState([]);
  const [sessionsList, setSessionsList] = useState([]);
  const [toolsData, setToolsData] = useState([]);
  const [graph, setGraph] = useState(null);
  const [statusData, setStatusData] = useState(null);
  const [commandsList, setCommandsList] = useState([]);

  const [tree, setTree] = useState({});
  const [expanded, setExpanded] = useState(() => new Set(['.']));
  const [activeFile, setActiveFile] = useState(DEFAULT_FILE);
  const [content, setContent] = useState(FALLBACK_SCRIPT);
  const [dirty, setDirty] = useState(false);

  const [mode, setMode] = useState('3d');
  const [rightTab, setRightTab] = useState('chat');
  const [mobileTab, setMobileTab] = useState('chat');
  const [explorerTab, setExplorerTab] = useState('scene');
  const [diff, setDiff] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [sceneParts, setSceneParts] = useState(DEFAULT_PARTS);
  const [activePart, setActivePart] = useState('');
  const [stats, setStats] = useState({ polys: '18.6K', manifold: true });
  const [activeModel, setActiveModel] = useState('');
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('Workspace indexed • Ready');
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [sessionsOpen, setSessionsOpen] = useState(false);

  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalOutput, setTerminalOutput] = useState([]);
  const [terminalCommand, setTerminalCommand] = useState('npm test');
  const [terminalBusy, setTerminalBusy] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [toast, setToast] = useState(null);

  const promptInput = useRef(null);
  const abortRef = useRef(null);
  const sessionIdRef = useRef('');
  const dirtyRef = useRef(false);
  const activePathRef = useRef(DEFAULT_FILE.path);
  const toastTimer = useRef(null);
  const thinkingIdRef = useRef('');
  const thinkingStartedRef = useRef(0);
  const busyRef = useRef(false);
  const modeRef = useRef('3d');

  dirtyRef.current = dirty;
  activePathRef.current = activeFile.path;
  sessionIdRef.current = sessionId;
  busyRef.current = busy;
  modeRef.current = mode;

  const notify = (message, kind = 'ok') => {
    setToast({ text: message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };

  const addMessage = (message) => {
    const item = { id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: Date.now(), ...message };
    setMessages((current) => [...current, item].slice(-300));
    return item;
  };

  const finishThinking = () => {
    if (!thinkingIdRef.current) return;
    const id = thinkingIdRef.current;
    const duration = Math.max(0, Date.now() - thinkingStartedRef.current);
    setMessages((current) => current.map((message) => message.id === id ? { ...message, streaming: false, durationMs: duration } : message));
    thinkingIdRef.current = '';
    thinkingStartedRef.current = 0;
  };

  const updateThinking = (value) => {
    if (!value) return;
    if (!thinkingIdRef.current) {
      const item = addMessage({ role: 'thinking', content: value, streaming: true });
      thinkingIdRef.current = item.id;
      thinkingStartedRef.current = Date.now();
      return;
    }
    setMessages((current) => current.map((message) => message.id === thinkingIdRef.current ? { ...message, content: value } : message));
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

  const refreshSessions = async () => {
    const data = await loadSessions();
    setSessionsList(data.sessions || []);
    return data.sessions || [];
  };

  const refreshProviders = async () => {
    const data = await loadProviders();
    setProvidersList(data.providers || []);
    setSettingsData((current) => ({
      ...(current || {}),
      provider: data.active?.provider || current?.provider || 'nvidia',
      model: data.active?.model === 'auto' ? '' : (data.active?.model || current?.model || ''),
    }));
    return data;
  };

  const refreshStatus = async () => {
    const [nextConfig, nextSettings, nextTools, nextGraph, nextStatus, nextCommands] = await Promise.allSettled([
      loadConfig(), loadSettings(), loadTools(), graphStatus(), systemStatus(), loadCommands(),
    ]);
    if (nextConfig.status === 'fulfilled') setConfig(nextConfig.value);
    if (nextSettings.status === 'fulfilled') setSettingsData((current) => ({ ...(current || {}), ...nextSettings.value }));
    if (nextTools.status === 'fulfilled') setToolsData(nextTools.value?.tools || nextTools.value || []);
    if (nextGraph.status === 'fulfilled') setGraph(nextGraph.value);
    if (nextStatus.status === 'fulfilled') setStatusData(nextStatus.value);
    if (nextCommands.status === 'fulfilled') setCommandsList(nextCommands.value.commands || []);
    await Promise.allSettled([refreshSessions(), refreshProviders()]);
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshStatus();
      if (!alive) return;
      const [nextModels, root, latest] = await Promise.allSettled([loadModels(), loadFiles('.'), loadSession('')]);
      if (!alive) return;
      if (nextModels.status === 'fulfilled') setModels(nextModels.value?.models || []);
      if (root.status === 'fulfilled') setTree((current) => ({ ...current, '.': root.value.entries || [] }));
      if (latest.status === 'fulfilled') {
        setSessionId(latest.value.id || '');
        setMessages((latest.value.messages || []).map(mapSessionMessage));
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
        setPrompt((value) => value || '/');
        requestAnimationFrame(() => promptInput.current?.focus());
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveActive();
      }
      if (mod && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        setMessages([]);
      }
      if (mod && event.key.toLowerCase() === 't') {
        event.preventDefault();
        const next = modeRef.current === '3d' ? 'code' : modeRef.current === 'code' ? 'split' : '3d';
        changeMode(next);
      }
      if (mod && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        setRightTab((value) => value === 'chat' ? 'code' : 'chat');
      }
      if (event.key === 'Escape') {
        if (busyRef.current) stopAgent();
        setSettingsOpen(false);
        setStatusOpen(false);
        setSessionsOpen(false);
        setConfirmAction(null);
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
      setRightTab('code');
      setMobileTab('code');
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
    if (!value || terminalBusy) return;
    setTerminalOpen(true);
    setTerminalOutput([]);
    setTerminalBusy(true);
    setStatusText(`Running: ${value}`);
    const controller = new AbortController();
    try {
      await sse('/api/exec', { command: value, cwd: '.' }, (event, data) => {
        if (event === 'chunk') setTerminalOutput((current) => [...current, { stream: data.stream, text: stripAnsi(data.text) }].slice(-240));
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
      setTerminalBusy(false);
    }
  };

  const stopAgent = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    finishThinking();
    setBusy(false);
    setStatusText('Agent stopped');
  };

  const sendAgent = async (value, options = {}) => {
    const textValue = String(value || '').trim();
    if (!textValue || busyRef.current) return;
    const attachmentText = attachments.length ? `\n\nAttached workspace files:\n${attachments.map((path) => `- ${path}`).join('\n')}` : '';
    setAttachments([]);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setRightTab('chat');
    setMobileTab('chat');
    setStatusText('Agent running...');
    addMessage({ role: 'user', content: textValue });
    try {
      await sse('/api/message', {
        text: `${textValue}${attachmentText}`,
        sessionId: sessionIdRef.current,
        intent: options.intent || '',
        model: options.model || '',
      }, (event, data) => {
        if (event === 'session' && data?.id) {
          sessionIdRef.current = data.id;
          setSessionId(data.id);
        }
        if (event === 'activity') {
          const type = data.type || '';
          if (type === 'thinking') {
            updateThinking(data.text || data.detail || 'Thinking...');
            return;
          }
          if (type === 'tool_start') {
            finishThinking();
            const args = (() => { try { return data.args ? JSON.parse(data.args) : {}; } catch { return {}; } })();
            addMessage({
              role: 'tool',
              name: data.tool || data.name || 'tool',
              content: argsText(args),
              toolArgs: args,
              toolId: data.id,
              toolStatus: 'running',
              result: '',
            });
            setStatusText(`Running ${data.tool || 'tool'}...`);
            return;
          }
          if (type === 'tool_output') {
            setMessages((current) => current.map((message) => message.toolId === data.id ? { ...message, result: `${message.result || ''}${data.text || ''}`.slice(-24000) } : message));
            return;
          }
          if (type === 'tool_result') {
            setMessages((current) => current.map((message) => message.toolId === data.id ? {
              ...message,
              toolStatus: data.ok ? 'done' : 'failed',
              result: data.result || message.result || '',
              durationMs: data.durationMs || 0,
              ok: data.ok,
            } : message));
            return;
          }
          if (type === 'plan') {
            finishThinking();
            const phases = Array.isArray(data.plan?.phases) ? data.plan.phases : [];
            const content = phases.length
              ? phases.map((phase, index) => `${index + 1}. ${phase.label || phase.id || 'Step'}${phase.detail ? ` — ${phase.detail}` : ''}`).join('\n')
              : (data.text || data.detail || 'Plan');
            addMessage({ role: 'plan', content });
            return;
          }
          if (type === 'error') {
            addMessage({ role: 'error', content: data.text || data.detail || 'Agent error' });
            return;
          }
          if (data.tool && data.ok === false) {
            addMessage({ role: 'error', content: `${data.tool}: ${data.result || data.detail || 'failed'}` });
          }
        }
        if (event === 'stderr' && data?.line) {
          const line = stripAnsi(data.line).trim();
          if (line && !line.startsWith('{')) addMessage({ role: 'error', content: line.slice(0, 1200) });
        }
        if (event === 'final') {
          finishThinking();
          if (data?.ok === false) {
            addMessage({ role: 'error', content: data.error || 'Agent gagal menyelesaikan tugas.' });
            setStatusText('Agent failed');
          } else {
            const answer = data?.text || data?.output || '';
            if (answer) addMessage({ role: 'assistant', content: answer });
            setStatusText('Agent completed • Workspace synced');
          }
        }
      }, controller.signal);
      await Promise.allSettled([refreshModels(), refreshTree('.'), refreshSessions()]);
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
        addMessage({ role: 'error', content: error.message });
        setStatusText('Agent error');
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const handleBridgeResult = (result) => {
    if (!result) return;
    if (result.kind === 'agent') {
      sendAgent(result.text, { intent: result.intent });
      return;
    }
    if (result.kind === 'ui') {
      if (result.action === 'settings') setSettingsOpen(true);
      if (result.action === 'sessions') setSessionsOpen(true);
      return;
    }
    if (result.kind === 'body') {
      addMessage({ role: 'assistant', name: result.title || 'TUI', content: result.text ? `\`\`\`text\n${result.text}\n\`\`\`` : 'Perintah selesai.' });
      return;
    }
    if (result.kind === 'items') {
      const lines = (result.items || []).map((item) => `- **${item.label}**${item.description ? ` — ${item.description}` : ''}`).join('\n');
      addMessage({ role: 'assistant', name: result.title || 'TUI', content: lines || 'Tidak ada item.' });
      return;
    }
    if (result.kind === 'messages') {
      for (const message of result.messages || []) addMessage({ role: message.role || 'assistant', content: message.content });
      return;
    }
    if (result.kind === 'toast') {
      notify(result.text, result.level === 'warn' ? 'warn' : 'ok');
      return;
    }
    if (result.text) addMessage({ role: 'assistant', name: 'TUI', content: result.text });
  };

  const executeBridge = async (name, args, confirmed = false) => {
    setStatusText(`Running /${name}...`);
    try {
      const result = await runCommand(name, args, confirmed);
      handleBridgeResult(result);
      setStatusText(`/${name} completed`);
    } catch (error) {
      if (/Konfirmasi diperlukan/.test(error.message)) {
        setConfirmAction({ name, args });
        setStatusText(`/${name} needs confirmation`);
      } else {
        addMessage({ role: 'error', content: error.message });
        setStatusText(`/${name} failed`);
      }
    }
  };

  const nativeCommand = async (name, args) => {
    if (name === 'clear' || name === 'cls') { setMessages([]); return true; }
    if (name === 'new') { await newSession(); return true; }
    if (name === 'sessions' || name === 'session') { setSessionsOpen(true); setExplorerTab('sessions'); return true; }
    if (name === 'settings' || name === 'config' || name === 'model' || name === 'models' || name === 'provider' || name === 'auth') { setSettingsOpen(true); return true; }
    if (name === 'status' || name === 'doctor' || name === 'stats' || name === 'quota') { setStatusOpen(true); refreshStatus(); return true; }
    if (name === 'export') { exportModel(); return true; }
    if (name === 'shell' || name === 'run') { await runTerminal(args); return true; }
    if (name === 'read' || name === 'open' || name === 'baca') { if (args) await openFile(args); return true; }
    if (name === 'ls' || name === 'list') { setExplorerTab('scene'); await refreshTree(args || '.'); return true; }
    if (name === 'diff' || name === 'changes') { setRightTab('code'); setDiff(true); return true; }
    if (name === 'mode') {
      const next = args === 'code' || args === 'coding' ? 'code' : args === 'split' ? 'split' : args === '3d' ? '3d' : '';
      if (next) { changeMode(next); return true; }
      return false;
    }
    if (name === 'thinking') { notify('Thinking stream is always visible in Agent Chat.', 'warn'); return true; }
    if (name === 'stop') { stopAgent(); return true; }
    if (name === 'help' || name === 'h' || name === '?') {
      setPrompt('/');
      requestAnimationFrame(() => promptInput.current?.focus());
      addMessage({ role: 'assistant', name: 'TUI', content: 'Command palette opened. Type a command, or use `↑` `↓` and `Enter`.' });
      return true;
    }
    return false;
  };

  const sendPrompt = async () => {
    const value = prompt.trim();
    if (!value || busy) return;
    setPrompt('');
    if (value.startsWith('/')) {
      const match = value.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
      const name = (match?.[1] || '').toLowerCase();
      const args = (match?.[2] || '').trim();
      if (!name) return;
      try {
        if (await nativeCommand(name, args)) return;
        await executeBridge(name, args);
      } catch (error) {
        addMessage({ role: 'error', content: error.message });
      }
      return;
    }
    await sendAgent(value);
  };

  const generateMesh = async (code) => {
    if (busy) return;
    const script = code || (ext(activeFile.path) === 'py' ? content : FALLBACK_SCRIPT);
    const name = basename(activeFile.path).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'joint';
    setBusy(true);
    setStatusText('Building mesh • sculta');
    try {
      const result = await runModel(script, name);
      if (!result.ok) throw new Error(result.error || 'Mesh generation failed.');
      const list = await refreshModels();
      const created = list.find((item) => item.name === result.name) || list[0];
      if (created) setActiveModel(created.name);
      setMode('3d');
      setMobileTab('scene');
      setStatusText('Mesh ready • Manifold');
      addMessage({ role: 'assistant', content: `Mesh **${result.name || name}** berhasil dibangun dan dimuat ke viewport 3D.` });
      notify('Mesh generated.');
    } catch (error) {
      addMessage({ role: 'error', content: error.message });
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

  const applyCode = (code) => {
    setContent(code);
    setDirty(true);
    setRightTab('code');
    setMobileTab('code');
    notify('Kode diterapkan ke editor.');
  };

  const handleAction = (key) => {
    if (key === 'mesh') return generateMesh();
    if (key === 'refactor') return sendAgent(`Refactor ${activeFile.path}. Pertahankan perilaku, kecilkan kompleksitas, dan jelaskan perubahan yang dibuat.`);
    if (key === 'export') return exportModel();
    return undefined;
  };

  const newSession = async () => {
    try {
      const data = await createSession();
      setSessionId(data.id);
      setMessages([]);
      setSessionsOpen(false);
      await refreshSessions();
      notify('Sesi baru dibuat.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const openSession = async (id) => {
    try {
      const data = await loadSession(id);
      setSessionId(data.id);
      setMessages((data.messages || []).map(mapSessionMessage));
      setSessionsOpen(false);
      setRightTab('chat');
      setMobileTab('chat');
      notify('Sesi dimuat.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const removeSession = async (id) => {
    if (!window.confirm('Hapus sesi ini?')) return;
    try {
      await deleteSession(id);
      if (id === sessionId) {
        setSessionId('');
        setMessages([]);
      }
      await refreshSessions();
      notify('Sesi dihapus.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const changeMode = (next) => {
    setMode(next);
    if (next === 'code') { setRightTab('chat'); setMobileTab('code'); }
    if (next === '3d') { setRightTab('chat'); setMobileTab('scene'); }
    if (next === 'split') { setRightTab('chat'); setMobileTab('chat'); }
  };

  const activeModelData = models.find((item) => item.name === activeModel) || null;
  const modelLabel = settingsData?.model || 'auto';
  const branch = dirty ? 'main // unsaved' : 'main // ai-generation';

  return (
    <div class={`app mode-${mode}`}>
      <div class="grid-floor" aria-hidden="true" />
      <Viewport3D
        stats={stats}
        onStats={setStats}
        model={activeModelData}
        wireframe={wireframe}
        highlight={activePart}
        onParts={setSceneParts}
      />

      <Header
        mode={mode}
        setMode={changeMode}
        model={modelLabel}
        onSettings={() => { setSettingsOpen(true); setStatusOpen(false); }}
        onModel={() => { setSettingsOpen(true); setStatusOpen(false); }}
        onStatus={() => { setStatusOpen(true); setSettingsOpen(false); refreshStatus(); }}
        onSessions={() => { setSessionsOpen(true); setStatusOpen(false); refreshSessions(); }}
        onExport={exportModel}
        busy={busy}
        statusOk={Boolean(config)}
      />

      <ToolDock
        mode={mode}
        setMode={changeMode}
        onGenerate={() => generateMesh()}
        onSelect={() => { setActivePart(''); setMode('3d'); setMobileTab('scene'); }}
        onTransform={() => { setMode('3d'); notify('Drag to orbit · scroll to zoom · select a part in Scene.'); }}
        onToggleWireframe={() => setWireframe((value) => !value)}
        wireframe={wireframe}
        onOpenExplorer={() => { setExplorerTab('scene'); setSessionsOpen(false); }}
        onSettings={() => setSettingsOpen(true)}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((value) => !value)}
      />

      <Explorer
        tree={tree}
        expanded={expanded}
        onToggle={toggleTree}
        onOpen={openFile}
        activePath={activeFile.path}
        models={models}
        activeModel={activeModel}
        onSelectModel={(model) => { setActiveModel(model?.name || ''); setMode('3d'); notify(model ? `Model aktif: ${basename(model.name)}` : 'Procedural assembly aktif.'); }}
        parts={sceneParts}
        activePart={activePart}
        onHighlight={setActivePart}
        sessions={sessionsList}
        sessionId={sessionId}
        onNewSession={newSession}
        onOpenSession={openSession}
        onDeleteSession={removeSession}
        tab={explorerTab}
        setTab={setExplorerTab}
      />

      {mode === 'code' || mode === 'split' ? (
        <section class="code-stage glass" aria-label="Code agent stage">
          <header class="code-stage-head">
            <span class="mono">CODE AGENT / {activeFile.path}</span>
            <div class="code-stage-actions">
              <button type="button" class="ghost-btn is-small" onClick={() => setTerminalOpen((value) => !value)}><Icon name="terminal" size={11} />Terminal</button>
              <button type="button" class="ghost-btn is-small" onClick={saveActive}><Icon name="check" size={11} />Save</button>
            </div>
          </header>
          <CodeCard
            file={activeFile}
            content={content}
            onChange={changeContent}
            onSave={saveActive}
            diff={diff}
            onToggleDiff={() => setDiff((value) => !value)}
            status={statusText}
            branch={branch}
          />
        </section>
      ) : null}

      <WorkspaceCard
        tab={rightTab}
        setTab={setRightTab}
        branch={branch}
        messages={messages}
        busy={busy}
        onApply={applyCode}
        onRender={generateMesh}
        onClear={() => setMessages([])}
        file={activeFile}
        content={content}
        onChange={changeContent}
        onSave={saveActive}
        status={statusText}
        diff={diff}
        onToggleDiff={() => setDiff((value) => !value)}
      />

      <CommandBar
        prompt={prompt}
        setPrompt={setPrompt}
        onSubmit={sendPrompt}
        onAction={handleAction}
        busy={busy}
        onStop={stopAgent}
        inputRef={promptInput}
        commands={commandsList}
        tree={tree}
        attachments={attachments}
        onRemoveAttachment={(path) => setAttachments((current) => current.filter((item) => item !== path))}
        onAttach={(path) => setAttachments((current) => current.includes(path) ? current : [...current, path])}
      />

      <MobileSheet
        tab={mobileTab}
        setTab={setMobileTab}
        file={activeFile}
        content={content}
        onChange={changeContent}
        onSave={saveActive}
        status={statusText}
        branch={branch}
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
        onStop={stopAgent}
        inputRef={promptInput}
        models={models}
        activeModel={activeModel}
        onSelectModel={(model) => { setActiveModel(model?.name || ''); setMobileTab('scene'); }}
        messages={messages}
        onApply={applyCode}
        onRender={generateMesh}
        onClear={() => setMessages([])}
        parts={sceneParts}
        activePart={activePart}
        onHighlight={setActivePart}
        terminalOutput={terminalOutput}
        terminalCommand={terminalCommand}
        setTerminalCommand={setTerminalCommand}
        onRunTerminal={runTerminal}
        terminalBusy={terminalBusy}
        commands={commandsList}
        attachments={attachments}
        onRemoveAttachment={(path) => setAttachments((current) => current.filter((item) => item !== path))}
      />

      <TerminalPanel
        open={terminalOpen}
        onClose={() => setTerminalOpen(false)}
        output={terminalOutput}
        command={terminalCommand}
        setCommand={setTerminalCommand}
        onRun={runTerminal}
        busy={terminalBusy}
      />

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initial={settingsData}
        providers={providersList}
        onSaved={() => { refreshStatus(); notify('Pengaturan disimpan.'); }}
      />
      <StatusPanel
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        config={config}
        statusData={statusData}
        toolsData={toolsData}
        graph={graph}
        sessionsCount={sessionsList.length}
        modelsCount={models.length}
        onRefresh={refreshStatus}
      />
      <SessionPanel
        open={sessionsOpen}
        onClose={() => setSessionsOpen(false)}
        sessions={sessionsList}
        sessionId={sessionId}
        onNew={newSession}
        onOpen={openSession}
        onDelete={removeSession}
      />

      {confirmAction ? (
        <div class="modal-backdrop">
          <div class="confirm-card glass" role="dialog" aria-label="Confirm command">
            <div class="panel-kicker">CONFIRM TUI COMMAND</div>
            <h3 class="mono">/{confirmAction.name} {confirmAction.args}</h3>
            <p>Perintah ini dapat mengubah workspace, sesi, atau konfigurasi. Lanjutkan?</p>
            <div class="panel-actions">
              <button type="button" class="ghost-btn" onClick={() => setConfirmAction(null)}>Batal</button>
              <button type="button" class="primary-btn" onClick={() => { const action = confirmAction; setConfirmAction(null); executeBridge(action.name, action.args, true); }}>Run</button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div class={`toast glass is-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}
