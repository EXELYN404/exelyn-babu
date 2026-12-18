import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons.jsx';
import Header from './components/Header.jsx';
import AgentChat from './components/AgentChat.jsx';
import CommandBar from './components/CommandBar.jsx';
import CodeCard from './components/CodeCard.jsx';
import { CodeSidebar, SceneSidebar, RightPanel, ProjectTree } from './components/Sidebar.jsx';
import { SettingsPanel, StatusPanel, SessionPanel } from './components/Panels.jsx';
import {
  sse, config as loadConfig, settings as loadSettings, models as loadModels,
  sessions as loadSessions, session as loadSession, createSession, deleteSession,
  files as loadFiles, file as loadFile, saveFile, deleteFile as deleteFileApi, renameFile, tools as loadTools, graphStatus,
  runModel, exportWorkspace, basename, ext, commands as loadCommands, runCommand,
  providers as loadProviders, systemStatus,
} from './lib/api.js';

const DEFAULT_PATH = 'examples/generator_mesh.py';
const MAX_TOOL_LINES = 200;

function text(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function argsText(args) {
  if (!args || typeof args !== 'object') return text(args);
  return Object.entries(args).map(([key, value]) => `${key}: ${text(value)}`).join('\n');
}

function capLines(value, limit = MAX_TOOL_LINES) {
  const lines = String(value || '').split('\n');
  if (lines.length <= limit) return lines.join('\n');
  return `${lines.slice(-limit).join('\n')}\n… ${lines.length - limit} earlier lines hidden`;
}

function mapSessionMessage(message, index) {
  const role = ['user', 'assistant', 'thinking', 'tool', 'plan', 'error', 'system'].includes(message.role) ? message.role : 'assistant';
  return {
    id: message.id || `s-${index}-${message.ts || Date.now()}`,
    role,
    name: message.name === 'Exelyn Babu' ? 'Exelyn AI' : message.name,
    content: text(message.content),
    toolArgs: message.toolArgs || {},
    result: capLines(message.result),
    toolStatus: message.toolStatus || (role === 'tool' ? 'done' : undefined),
    durationMs: message.durationMs || 0,
    ok: message.ok,
    ts: message.ts || Date.now(),
  };
}

function SheetCode({ activePath, tabs = [], content = '', script = '', review, onAcceptReview, onRejectReview, onSelectTab }) {
  const openTabs = tabs.filter((tab) => tab.path);
  const preview = String(content || '').split('\n').slice(0, 140).join('\n');
  return (
    <div class="sheet-code">
      <div class="sheet-code-head">
        <span class="panel-kicker">Active file</span>
        <strong>{activePath ? basename(activePath) : 'No file open'}</strong>
      </div>
      <div class="sheet-code-meta">{openTabs.length} open tabs · {content ? String(content).split('\n').length : 0} lines</div>
      {openTabs.length ? (
        <div class="sheet-code-tabs">
          {openTabs.map((tab) => (
            <button key={tab.path} type="button" class={tab.path === activePath ? 'is-active' : ''} onClick={() => onSelectTab?.(tab.path)}>
              {basename(tab.path)}
            </button>
          ))}
        </div>
      ) : null}
      {review ? (
        <div class="sheet-review">
          <span>AI changes ready</span>
          <div>
            <button type="button" onClick={onRejectReview}>Reject</button>
            <button type="button" class="is-primary" onClick={onAcceptReview}>Accept</button>
          </div>
        </div>
      ) : null}
      {script ? <pre class="sheet-script">{script}</pre> : preview ? <pre class="sheet-script">{preview}</pre> : null}
    </div>
  );
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripAnsi(value) {
  return String(value || '').replace(ANSI_PATTERN, '');
}

function useMobile() {
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 860px)');
    const update = () => setMobile(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return mobile;
}

export default function App() {
  const mobile = useMobile();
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
  const [tabs, setTabs] = useState([{ path: DEFAULT_PATH, content: '', dirty: false }]);
  const [activePath, setActivePath] = useState(DEFAULT_PATH);
  const [review, setReview] = useState(null);
  const [codeSidebarTab, setCodeSidebarTab] = useState('files');

  const [mode, setMode] = useState('split');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState('chat');
  const [scriptOpen, setScriptOpen] = useState(false);
  const [wireframe, setWireframe] = useState(true);
  const [sceneParts, setSceneParts] = useState([]);
  const [activePart, setActivePart] = useState('');
  const [stats, setStats] = useState({ polys: '', manifold: true });
  const [activeModel, setActiveModel] = useState('');

  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('Workspace ready');
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [sessionQuery, setSessionQuery] = useState('');
  const [sessionsOpen, setSessionsOpen] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [fileDialog, setFileDialog] = useState(null);
  const [newFilePath, setNewFilePath] = useState('');
  const [toast, setToast] = useState(null);
  const [ViewportComponent, setViewportComponent] = useState(null);

  const promptInput = useRef(null);
  const abortRef = useRef(null);
  const sessionIdRef = useRef('');
  const busyRef = useRef(false);
  const modeRef = useRef('split');
  const activePathRef = useRef(DEFAULT_PATH);
  const tabsRef = useRef(tabs);
  const toastTimer = useRef(null);
  const thinkingIdRef = useRef('');
  const thinkingStartedRef = useRef(0);
  const thinkingBufferRef = useRef('');
  const thinkingTimerRef = useRef(null);
  const thinkingRafRef = useRef(0);
  const thinkingFlushedAtRef = useRef(0);
  const assistantIdRef = useRef('');
  const assistantBufferRef = useRef('');
  const assistantTimerRef = useRef(null);
  const assistantRafRef = useRef(0);
  const assistantFlushedAtRef = useRef(0);

  const activeTab = tabs.find((tab) => tab.path === activePath) || tabs[0] || { path: '', content: '', dirty: false };
  const content = activeTab.content || '';
  const activeModelData = models.find((item) => item.name === activeModel) || null;
  const modelLabel = settingsData?.model || 'auto';

  sessionIdRef.current = sessionId;
  busyRef.current = busy;
  modeRef.current = mode;
  activePathRef.current = activePath;
  tabsRef.current = tabs;

  const notify = (message, kind = 'ok') => {
    setToast({ text: message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };

  const addMessage = (message) => {
    const item = { id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: Date.now(), ...message };
    setMessages((current) => [...current, item].slice(-200));
    return item;
  };

  const finishThinking = () => {
    clearTimeout(thinkingTimerRef.current);
    thinkingTimerRef.current = null;
    cancelAnimationFrame(thinkingRafRef.current);
    thinkingRafRef.current = 0;
    if (!thinkingIdRef.current) return;
    const id = thinkingIdRef.current;
    const value = thinkingBufferRef.current;
    const duration = Math.max(0, Date.now() - thinkingStartedRef.current);
    setMessages((current) => current.map((message) => message.id === id ? { ...message, content: value || message.content, streaming: false, durationMs: duration } : message));
    thinkingIdRef.current = '';
    thinkingStartedRef.current = 0;
    thinkingBufferRef.current = '';
  };

  const flushThinking = () => {
    thinkingFlushedAtRef.current = Date.now();
    setMessages((current) => current.map((message) => message.id === thinkingIdRef.current ? { ...message, content: thinkingBufferRef.current } : message));
  };

  const scheduleThinking = () => {
    if (thinkingRafRef.current) return;
    thinkingRafRef.current = requestAnimationFrame(() => {
      thinkingRafRef.current = 0;
      const wait = 80 - (Date.now() - thinkingFlushedAtRef.current);
      if (wait > 0) {
        thinkingTimerRef.current = setTimeout(scheduleThinking, wait);
        return;
      }
      flushThinking();
    });
  };

  const queueThinking = (value) => {
    if (!value) return;
    if (!thinkingIdRef.current) {
      const item = addMessage({ role: 'thinking', content: value, streaming: true });
      thinkingIdRef.current = item.id;
      thinkingStartedRef.current = Date.now();
      thinkingBufferRef.current = value;
      scheduleThinking();
      return;
    }
    thinkingBufferRef.current = value;
    scheduleThinking();
  };

  const ensureAssistant = () => {
    if (assistantIdRef.current) return assistantIdRef.current;
    const item = addMessage({ role: 'assistant', content: '', streaming: true });
    assistantIdRef.current = item.id;
    return item.id;
  };

  const flushAssistant = (finalText) => {
    clearTimeout(assistantTimerRef.current);
    assistantTimerRef.current = null;
    cancelAnimationFrame(assistantRafRef.current);
    assistantRafRef.current = 0;
    const id = assistantIdRef.current;
    const value = finalText != null ? String(finalText) : assistantBufferRef.current;
    if (id) {
      if (!value) setMessages((current) => current.filter((message) => message.id !== id));
      else setMessages((current) => current.map((message) => message.id === id ? { ...message, content: value, streaming: false } : message));
    } else if (value) {
      addMessage({ role: 'assistant', content: value });
    }
    assistantIdRef.current = '';
    assistantBufferRef.current = '';
  };

  const flushAssistantStream = () => {
    assistantFlushedAtRef.current = Date.now();
    setMessages((current) => current.map((message) => message.id === assistantIdRef.current ? { ...message, content: assistantBufferRef.current } : message));
  };

  const scheduleAssistant = () => {
    if (assistantRafRef.current) return;
    assistantRafRef.current = requestAnimationFrame(() => {
      assistantRafRef.current = 0;
      const wait = 80 - (Date.now() - assistantFlushedAtRef.current);
      if (wait > 0) {
        assistantTimerRef.current = setTimeout(scheduleAssistant, wait);
        return;
      }
      flushAssistantStream();
    });
  };

  const queueAssistant = (piece) => {
    if (!piece) return;
    ensureAssistant();
    assistantBufferRef.current += piece;
    scheduleAssistant();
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
    if (nextCommands.status === 'fulfilled') setCommandsList((nextCommands.value.commands || []).filter((command) => !['shell', 'run', 'terminal', 'tasks', 'task', 'task-add', 'task-clear', 'daemon', 'blackboard', 'bb', 'kanban', 'board'].includes(command.name)));
    await Promise.allSettled([refreshSessions(), refreshProviders()]);
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshStatus();
      if (!alive) return;
      const [nextModels, root, opened] = await Promise.allSettled([loadModels(), loadFiles('.'), loadFile(DEFAULT_PATH)]);
      if (!alive) return;
      if (nextModels.status === 'fulfilled') setModels(nextModels.value?.models || []);
      if (root.status === 'fulfilled') setTree((current) => ({ ...current, '.': root.value.entries || [] }));
      if (opened.status === 'fulfilled') {
        setTabs([{ path: opened.value.path, content: opened.value.content, dirty: false }]);
        setActivePath(opened.value.path);
        setStatusText('Workspace ready');
      } else {
        setStatusText('Workspace ready · open a file');
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!['3d', 'split'].includes(mode) || ViewportComponent) return undefined;
    let alive = true;
    import('./components/Viewport3D.jsx')
      .then((module) => { if (alive) setViewportComponent(() => module.default); })
      .catch(() => { if (alive) notify('3D engine failed to load.', 'error'); });
    return () => { alive = false; };
  }, [mode, ViewportComponent]);

  useEffect(() => {
    if (!['3d', 'split'].includes(mode)) setScriptOpen(false);
  }, [mode]);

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
      if (mod && ['1', '2', '3'].includes(event.key)) {
        event.preventDefault();
        changeMode(event.key === '1' ? '3d' : event.key === '2' ? 'code' : 'split');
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

  useEffect(() => () => {
    clearTimeout(toastTimer.current);
    clearTimeout(thinkingTimerRef.current);
    clearTimeout(assistantTimerRef.current);
    cancelAnimationFrame(thinkingRafRef.current);
    cancelAnimationFrame(assistantRafRef.current);
  }, []);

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
    if (!path) return;
    const existing = tabsRef.current.find((tab) => tab.path === path);
    if (existing) {
      setActivePath(path);
      setMode('code');
      setCodeSidebarTab('files');
      return;
    }
    try {
      setStatusText(`Loading ${basename(path)}...`);
      const opened = await loadFile(path);
      setTabs((current) => [...current, { path: opened.path, content: opened.content, dirty: false }]);
      setActivePath(opened.path);
      setMode('code');
      setCodeSidebarTab('files');
      setStatusText(`${basename(opened.path)} ready`);
    } catch (error) {
      notify(error.message, 'error');
      setStatusText('File could not be opened');
    }
  };

  const closeTab = (path) => {
    const current = tabsRef.current;
    const index = current.findIndex((tab) => tab.path === path);
    if (index < 0) return;
    const next = current.filter((tab) => tab.path !== path);
    if (!next.length) {
      setTabs([{ path: '', content: '', dirty: false }]);
      setActivePath('');
      return;
    }
    setTabs(next);
    if (path === activePathRef.current) setActivePath(next[Math.max(0, index - 1)].path);
  };

  const requestCreateFile = () => {
    setNewFilePath('src/new-file.js');
    setFileDialog({ mode: 'create' });
  };

  const requestDeleteFile = (path) => {
    if (path) setFileDialog({ mode: 'delete', path });
  };

  const requestRenameFile = (path) => {
    if (!path) return;
    setNewFilePath(path);
    setFileDialog({ mode: 'rename', path });
  };

  const submitFileDialog = async () => {
    if (!fileDialog) return;
    if (fileDialog.mode === 'create') {
      const target = String(newFilePath || '').trim();
      if (!target) return;
      try {
        await saveFile(target, '');
        const parent = target.split('/').slice(0, -1).join('/') || '.';
        await refreshTree(parent);
        if (parent !== '.') await refreshTree('.');
        setFileDialog(null);
        await openFile(target);
        notify('File created.');
      } catch (error) {
        notify(error.message, 'error');
      }
      return;
    }
    if (fileDialog.mode === 'rename') {
      const target = String(newFilePath || '').trim();
      if (!target || target === fileDialog.path) { setFileDialog(null); return; }
      try {
        const result = await renameFile(fileDialog.path, target);
        const nextPath = result.path || target;
        setTabs((current) => current.map((tab) => tab.path === fileDialog.path ? { ...tab, path: nextPath } : tab));
        if (activePathRef.current === fileDialog.path) setActivePath(nextPath);
        const parent = nextPath.split('/').slice(0, -1).join('/') || '.';
        const previousParent = fileDialog.path.split('/').slice(0, -1).join('/') || '.';
        await refreshTree(parent);
        if (previousParent !== parent) await refreshTree(previousParent);
        await refreshTree('.');
        setFileDialog(null);
        notify('File renamed.');
      } catch (error) {
        notify(error.message, 'error');
      }
      return;
    }
    try {
      await deleteFileApi(fileDialog.path);
      closeTab(fileDialog.path);
      const parent = fileDialog.path.split('/').slice(0, -1).join('/') || '.';
      await refreshTree(parent);
      if (parent !== '.') await refreshTree('.');
      setFileDialog(null);
      notify('File deleted.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const saveActive = async () => {
    if (!activePathRef.current) {
      notify('Open a file before saving.', 'warn');
      return;
    }
    try {
      await saveFile(activePathRef.current, tabsRef.current.find((tab) => tab.path === activePathRef.current)?.content || '');
      setTabs((current) => current.map((tab) => tab.path === activePathRef.current ? { ...tab, dirty: false } : tab));
      setStatusText('Saved · workspace synced');
      notify('File saved.');
    } catch (error) {
      notify(error.message, 'error');
      setStatusText('Save failed');
    }
  };

  const changeContent = (value) => {
    setTabs((current) => current.map((tab) => tab.path === activePathRef.current ? { ...tab, content: value, dirty: true } : tab));
    setStatusText('Unsaved changes');
  };

  const stopAgent = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    finishThinking();
    flushAssistant();
    setBusy(false);
    setStatusText('Agent stopped');
  };

  const sendAgent = async (value, options = {}) => {
    const textValue = String(value || '').trim();
    if (!textValue || busyRef.current) return;
    const attachmentText = attachments.length ? `\n\nAttached workspace files:\n${attachments.map((path) => `- ${path}`).join('\n')}` : '';
    const activeFileText = modeRef.current === 'code' && activePathRef.current ? `\n\nActive file: ${activePathRef.current}` : '';
    setAttachments([]);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    assistantIdRef.current = '';
    assistantBufferRef.current = '';
    thinkingIdRef.current = '';
    thinkingBufferRef.current = '';
    setBusy(true);
    setStatusText('Agent running');
    addMessage({ role: 'user', content: textValue });
    try {
      await sse('/api/message', {
        text: `${textValue}${activeFileText}${attachmentText}`,
        sessionId: sessionIdRef.current,
        intent: options.intent || '',
        model: options.model || '',
      }, (event, data) => {
        if (event === 'session' && data?.id) {
          sessionIdRef.current = data.id;
          setSessionId(data.id);
        }
        if (event === 'token' && data?.text) {
          queueAssistant(data.text);
          return;
        }
        if (event === 'activity') {
          const type = data.type || '';
          if (type === 'thinking') {
            queueThinking(data.text || data.detail || '');
            return;
          }
          if (type === 'tool_start') {
            finishThinking();
            let args;
            try { args = typeof data.args === 'string' ? JSON.parse(data.args) : (data.args || {}); } catch { args = {}; }
            addMessage({
              role: 'tool',
              name: data.tool || data.name || 'tool',
              content: argsText(args),
              toolArgs: args,
              toolId: data.id,
              toolStatus: 'running',
              result: '',
            });
            setStatusText(`Running ${data.tool || 'tool'}`);
            return;
          }
          if (type === 'tool_output') {
            setMessages((current) => current.map((message) => message.toolId === data.id ? { ...message, result: capLines(`${message.result || ''}${data.text || ''}`) } : message));
            return;
          }
          if (type === 'tool_result') {
            setMessages((current) => current.map((message) => message.toolId === data.id ? {
              ...message,
              toolStatus: data.ok ? 'done' : 'failed',
              result: capLines(data.result || message.result || ''),
              durationMs: data.durationMs || 0,
              ok: data.ok,
            } : message));
            return;
          }
          if (type === 'plan') {
            finishThinking();
            const phases = Array.isArray(data.plan?.phases) ? data.plan.phases : [];
            const planText = phases.length
              ? phases.map((phase, index) => `${index + 1}. ${phase.label || phase.id || 'Step'}${phase.detail ? ` — ${phase.detail}` : ''}`).join('\n')
              : (data.text || data.detail || 'Plan');
            addMessage({ role: 'plan', content: planText });
            return;
          }
          if (type === 'error') {
            finishThinking();
            addMessage({ role: 'error', content: data.text || data.detail || 'Agent error' });
          }
        }
        if (event === 'stderr' && data?.line) {
          const line = stripAnsi(data.line).trim();
          if (line && !line.startsWith('{')) addMessage({ role: 'error', content: line.slice(0, 1200) });
        }
        if (event === 'final') {
          finishThinking();
          if (data?.ok === false) {
            flushAssistant('');
            addMessage({ role: 'error', content: data.error || 'Agent could not complete the task.' });
            setStatusText('Agent failed');
          } else {
            flushAssistant(data?.text || data?.output || assistantBufferRef.current);
            setStatusText('Agent completed');
          }
        }
      }, controller.signal);
      await Promise.allSettled([refreshModels(), refreshTree('.'), refreshSessions()]);
    } catch (error) {
      if (error.name !== 'AbortError') {
        finishThinking();
        flushAssistant('');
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
      addMessage({ role: 'assistant', name: result.title || 'TUI', content: result.text ? `\`\`\`text\n${result.text}\n\`\`\`` : 'Command completed.' });
      return;
    }
    if (result.kind === 'items') {
      const lines = (result.items || []).map((item) => `- **${item.label}**${item.description ? ` — ${item.description}` : ''}`).join('\n');
      addMessage({ role: 'assistant', name: result.title || 'TUI', content: lines || 'No items.' });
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
    setStatusText(`Running /${name}`);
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

  const newSession = async () => {
    try {
      const data = await createSession();
      setSessionId(data.id);
      setMessages([]);
      setSessionsOpen(false);
      await refreshSessions();
      notify('New session created.');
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
      setMobileTab('chat');
      notify('Session loaded.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const removeSession = async (id) => {
    if (!window.confirm('Delete this session?')) return;
    try {
      await deleteSession(id);
      if (id === sessionId) {
        setSessionId('');
        setMessages([]);
      }
      await refreshSessions();
      notify('Session deleted.');
    } catch (error) {
      notify(error.message, 'error');
    }
  };

  const changeMode = (next) => {
    setMode(next);
    if (next === 'code' || next === '3d' || next === 'split') setMobileTab('chat');
  };

  const nativeCommand = async (name, args) => {
    if (name === 'clear' || name === 'cls') { setMessages([]); return true; }
    if (name === 'new') { await newSession(); return true; }
    if (name === 'sessions' || name === 'session') { setSessionsOpen(true); return true; }
    if (name === 'settings' || name === 'config' || name === 'model' || name === 'models' || name === 'provider' || name === 'auth') { setSettingsOpen(true); return true; }
    if (name === 'status' || name === 'doctor' || name === 'stats' || name === 'quota') { setStatusOpen(true); refreshStatus(); return true; }
    if (name === 'export') { exportContextual(); return true; }
    if (name === 'read' || name === 'open' || name === 'baca') { if (args) await openFile(args); return true; }
    if (name === 'ls' || name === 'list') { setMode('code'); setCodeSidebarTab('files'); await refreshTree(args || '.'); return true; }
    if (name === 'diff' || name === 'changes') { if (review) { setMode('code'); setMobileTab('chat'); } else notify('No pending AI diff.', 'warn'); return true; }
    if (name === 'mode') {
      const next = args === 'code' || args === 'coding' ? 'code' : args === 'split' || args === 'agent' ? 'split' : args === '3d' ? '3d' : '';
      if (next) { changeMode(next); return true; }
      return false;
    }
    if (name === 'thinking') { notify('Thinking steps are available inside each response.', 'warn'); return true; }
    if (name === 'stop') { stopAgent(); return true; }
    if (name === 'help' || name === 'h' || name === '?') {
      setPrompt('/');
      requestAnimationFrame(() => promptInput.current?.focus());
      return true;
    }
    return false;
  };

  const runSlashCommand = async (name, args = '') => {
    try {
      if (await nativeCommand(name, args)) return;
      await executeBridge(name, args);
    } catch (error) {
      addMessage({ role: 'error', content: error.message });
    }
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
      await runSlashCommand(name, args);
      return;
    }
    await sendAgent(value);
  };

  const generateMesh = async (code) => {
    if (busy) return;
    const script = String(code || (ext(activePathRef.current) === 'py' ? content : '')).trim();
    if (!script) {
      notify('Open a Python generator script first.', 'warn');
      return;
    }
    const name = basename(activePathRef.current).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'mesh';
    setBusy(true);
    setStatusText('Building mesh');
    try {
      const result = await runModel(script, name);
      if (!result.ok) throw new Error(result.error || 'Mesh generation failed.');
      const list = await refreshModels();
      const created = list.find((item) => item.name === result.name) || list[0];
      if (created) setActiveModel(created.name);
      setMode('3d');
      setMobileTab('chat');
      setStatusText('Mesh ready');
      addMessage({ role: 'assistant', content: `Mesh **${result.name || name}** was generated and loaded into the 3D viewport.` });
      notify('Mesh generated.');
    } catch (error) {
      addMessage({ role: 'error', content: error.message });
      setStatusText('Mesh generation failed');
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const download = (url, name) => {
    const link = document.createElement('a');
    link.href = url;
    if (name) link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const exportContextual = async () => {
    if (mode === 'code' || (mode === 'split' && !activeModel)) {
      setStatusText('Packaging project');
      try {
        const result = await exportWorkspace('project', 'exelyn-project');
        if (!result.ok) throw new Error(result.error || 'Export failed.');
        download(result.url, result.name);
        notify(`Project archive ready · ${Math.round((result.bytes || 0) / 1024)} KB`);
        setStatusText('Project exported');
      } catch (error) {
        notify(error.message, 'error');
        setStatusText('Export failed');
      }
      return;
    }
    const selected = activeModel;
    if (selected) {
      download(`/models/${encodeURIComponent(selected)}`, selected);
      notify('Model export started.');
      setStatusText('Model exported');
      return;
    }
    notify('No model in this scene. Generate a mesh first.', 'warn');
    setStatusText('Nothing to export');
  };

  const applyCode = (code) => {
    if (!activePathRef.current) {
      notify('Open a file before applying changes.', 'warn');
      return;
    }
    const before = content;
    const after = String(code || '');
    setTabs((current) => current.map((tab) => tab.path === activePathRef.current ? { ...tab, content: after, dirty: true } : tab));
    setReview({ path: activePathRef.current, before, after });
    setMode('code');
    setStatusText('AI changes ready for review');
    notify('AI changes ready for review.');
  };

  const acceptReview = () => {
    setReview(null);
    setStatusText('AI changes accepted');
    notify('AI changes accepted.');
  };

  const rejectReview = () => {
    if (review) {
      setTabs((current) => current.map((tab) => tab.path === review.path ? { ...tab, content: review.before, dirty: false } : tab));
      setActivePath(review.path);
      setReview(null);
      setStatusText('AI changes rejected');
      notify('AI changes rejected.');
    }
  };

  const handleAction = (action) => {
    const key = typeof action === 'string' ? action : action?.key;
    if (action && typeof action === 'object' && action.command) {
      if (action.insert) {
        setPrompt(`/${action.command} `);
        requestAnimationFrame(() => promptInput.current?.focus());
        return undefined;
      }
      return runSlashCommand(action.command, action.args || '');
    }
    if (key === 'mesh') return generateMesh();
    if (key === 'export') return exportContextual();
    if (key === 'attach') { setPrompt('@'); requestAnimationFrame(() => promptInput.current?.focus()); return undefined; }
    if (key === 'adjust') return sendAgent('Adjust the dimensions in the active generator script while preserving manifold geometry.');
    return undefined;
  };

  const commandByName = (name) => commandsList.find((command) => command.name === name);
  const commandIcon = (name) => {
    if (['status', 'doctor', 'stats', 'quota'].includes(name)) return 'bolt';
    if (['sessions', 'new', 'fork'].includes(name)) return 'layers';
    if (['research', 'search', 'recall'].includes(name)) return 'search';
    if (['plan', 'todos', 'review', 'changes'].includes(name)) return 'diff';
    if (['tests', 'run'].includes(name)) return 'play';
    if (['fix', 'lsp'].includes(name)) return 'alert';
    if (['read', 'ls', 'open'].includes(name)) return 'file';
    return 'slash';
  };
  const commandAction = (name, icon = commandIcon(name), extra = {}) => {
    const command = commandByName(name);
    if (!command) return null;
    return { key: `cmd-${name}`, command: name, label: command.name, short: command.name, icon, title: command.description, ...extra };
  };

  const contextLabel = mode === '3d' ? 'Export model' : mode === 'code' ? 'Export ZIP' : 'Export';
  const contextIcon = 'export';
  const contextAction = exportContextual;


  const exportAction = { key: 'export', label: contextLabel, short: 'Export', icon: 'export' };
  const codeActions = [
    exportAction,
    activePath ? commandAction('read', 'file', { args: activePath, label: `Read ${basename(activePath)}`, short: 'Read' }) : null,
    commandAction('changes'),
    commandAction('tests'),
    activePath ? commandAction('lsp', 'alert', { args: activePath, label: 'Diagnose', short: 'Lint' }) : null,
  ].filter(Boolean);
  const generatorReady = tabs.some((tab) => ext(tab.path) === 'py') || ext(activePath) === 'py';
  const studioActions = [
    generatorReady ? { key: 'mesh', label: 'Generate Mesh', short: 'Mesh', icon: 'cube' } : null,
    sceneParts.length ? { key: 'adjust', label: 'Adjust Dimensions', short: 'Adjust', icon: 'sliders' } : null,
    exportAction,
  ].filter(Boolean);

  const chatProps = {
    messages,
    busy,
    onApply: applyCode,
    onRender: generateMesh,
    onClear: () => setMessages([]),
    onOpenFile: openFile,
  };

  const dock = (
    <div class="dock">
      <CommandBar
        prompt={prompt}
        setPrompt={setPrompt}
        onSubmit={sendPrompt}
        onAction={handleAction}
        actions={mode === 'code' ? codeActions : studioActions}
        busy={busy}
        onStop={stopAgent}
        inputRef={promptInput}
        commands={commandsList}
        tree={tree}
        attachments={attachments}
        onRemoveAttachment={(path) => setAttachments((current) => current.filter((item) => item !== path))}
        onAttach={(path) => setAttachments((current) => current.includes(path) ? current : [...current, path])}
        compact={mobile}
      />
    </div>
  );

  const scriptTab = tabs.find((tab) => tab.path === DEFAULT_PATH);
  const scriptContent = scriptTab?.content || (ext(activePath) === 'py' ? content : '');

  const renderViewport = () => {
    if (!ViewportComponent) return <div class="stage-loading">Loading 3D engine…</div>;
    return (
      <ViewportComponent
        stats={stats}
        onStats={setStats}
        model={activeModelData}
        wireframe={wireframe}
        highlight={activePart}
        onParts={setSceneParts}
        onWireframe={setWireframe}
        onScript={() => setScriptOpen((value) => !value)}
        scriptOpen={scriptOpen}
      />
    );
  };

  const renderDesktop = () => {
    if (mode === 'split') {
      return (
        <main class={`mode-layout split-layout ${sidebarOpen ? '' : 'sidebar-closed'} ${rightOpen ? '' : 'right-closed'}`}>
          {sidebarOpen ? (
            <SceneSidebar
              parts={sceneParts}
              activePart={activePart}
              onHighlight={setActivePart}
              models={models}
              activeModel={activeModel}
              onSelectModel={(model) => setActiveModel(model?.name || '')}
              onRefresh={refreshModels}
            />
          ) : null}
          <div class="workspace-body">
            <section class="split-stage">
              <div class="split-viewport">{renderViewport()}</div>
              <div class="split-editor">
                <CodeCard
                  tabs={tabs}
                  activePath={activePath}
                  onSelectTab={setActivePath}
                  onCloseTab={closeTab}
                  content={content}
                  onChange={changeContent}
                  onSave={saveActive}
                  review={review}
                  onAcceptReview={acceptReview}
                  onRejectReview={rejectReview}
                  status={statusText}
                />
              </div>
            </section>
            <div class="workspace-dock">{dock}</div>
            {rightOpen ? (
              <RightPanel title="Agent Chat" onCollapse={() => setRightOpen(false)}>
                <AgentChat {...chatProps} compact emptyTitle="Split workspace ready" emptyText="Describe a 3D change or a code change. The active file is attached automatically." />
              </RightPanel>
            ) : <button type="button" class="panel-rail" onClick={() => setRightOpen(true)} title="Open agent chat"><Icon name="panelRight" size={14} /></button>}
          </div>
        </main>
      );
    }

    if (mode === 'code') {
      return (
        <main class={`mode-layout code-layout ${sidebarOpen ? '' : 'sidebar-closed'} ${rightOpen ? '' : 'right-closed'}`}>
          {sidebarOpen ? (
            <CodeSidebar
              tab={codeSidebarTab}
              setTab={setCodeSidebarTab}
              tree={tree}
              expanded={expanded}
              onToggle={toggleTree}
              onOpen={openFile}
              onCreateFile={requestCreateFile}
              onDeleteFile={requestDeleteFile}
              onRenameFile={requestRenameFile}
              activePath={activePath}
              sessions={sessionsList}
              sessionId={sessionId}
              onNewSession={newSession}
              onOpenSession={openSession}
              onDeleteSession={removeSession}
            />
          ) : null}
          <div class="workspace-body">
            <section class="code-stage">
              <div class="editor-wrap">
                <CodeCard
                  tabs={tabs}
                  activePath={activePath}
                  onSelectTab={setActivePath}
                  onCloseTab={closeTab}
                  content={content}
                  onChange={changeContent}
                  onSave={saveActive}
                  review={review}
                  onAcceptReview={acceptReview}
                  onRejectReview={rejectReview}
                  status={statusText}
                />
              </div>
            </section>
            <div class="workspace-dock">{dock}</div>
            {rightOpen ? (
              <RightPanel title="Code Agent" onCollapse={() => setRightOpen(false)}>
                <AgentChat {...chatProps} compact emptyTitle="Code agent ready" emptyText="Open a file and ask for an explanation, refactor, or fix. The active file is attached automatically." />
              </RightPanel>
            ) : <button type="button" class="panel-rail" onClick={() => setRightOpen(true)} title="Open agent chat"><Icon name="panelRight" size={14} /></button>}
          </div>
        </main>
      );
    }

    return (
      <main class={`mode-layout studio-layout ${sidebarOpen ? '' : 'sidebar-closed'} ${rightOpen ? '' : 'right-closed'}`}>
        {sidebarOpen ? (
          <SceneSidebar
            parts={sceneParts}
            activePart={activePart}
            onHighlight={setActivePart}
            models={models}
            activeModel={activeModel}
            onSelectModel={(model) => setActiveModel(model?.name || '')}
            onRefresh={refreshModels}
          />
        ) : null}
        <div class="workspace-body">
          <section class="studio-stage">
            <div class="studio-viewport">
              {renderViewport()}
              {scriptOpen ? (
                <aside class="script-drawer" aria-label="Generator script">
                  <header><span>{DEFAULT_PATH}</span><button type="button" class="header-icon" onClick={() => setScriptOpen(false)}><Icon name="close" size={13} /></button></header>
                  {scriptContent ? <pre>{scriptContent}</pre> : <div class="sidebar-empty">Open {DEFAULT_PATH} in Code mode to inspect the script.</div>}
                </aside>
              ) : null}
            </div>
          </section>
          <div class="workspace-dock">{dock}</div>
          {rightOpen ? (
            <RightPanel title="3D Agent" onCollapse={() => setRightOpen(false)}>
              <AgentChat {...chatProps} compact emptyTitle="3D agent ready" emptyText="Describe a shape, dimension change, or generator script update." />
            </RightPanel>
          ) : <button type="button" class="panel-rail" onClick={() => setRightOpen(true)} title="Open agent chat"><Icon name="panelRight" size={14} /></button>}
        </div>
      </main>
    );
  };

  const renderMobile = () => {
    const isCode = mode === 'code';
    const isSplit = mode === 'split';
    const sheetTabs = [
      { id: 'chat', label: 'Agent' },
      { id: 'code', label: 'Code' },
      { id: 'files', label: 'Files' },
      { id: 'scene', label: 'Scene' },
    ];
    return (
      <main class="mobile-split">
        <section class="mobile-stage">
          {isCode ? (
            <CodeCard
              tabs={tabs}
              activePath={activePath}
              onSelectTab={setActivePath}
              onCloseTab={closeTab}
              content={content}
              onChange={changeContent}
              onSave={saveActive}
              review={review}
              onAcceptReview={acceptReview}
              onRejectReview={rejectReview}
              status={statusText}
            />
          ) : renderViewport()}
        </section>
        <section class="mobile-sheet">
          <div class="sheet-tabs" role="tablist" aria-label="Workspace sheet">
            {sheetTabs.map((tab) => (
              <button key={tab.id} type="button" role="tab" aria-selected={mobileTab === tab.id} class={mobileTab === tab.id ? 'is-active' : ''} onClick={() => setMobileTab(tab.id)}>
                {tab.label}
              </button>
            ))}
          </div>
          <div class="sheet-body">
            {mobileTab === 'chat' ? <AgentChat {...chatProps} compact emptyTitle={isCode ? 'Code agent ready' : isSplit ? 'Split workspace ready' : '3D agent ready'} emptyText={isCode ? 'Ask for an explanation, refactor, or fix. The active file is attached automatically.' : isSplit ? 'Describe a 3D change or a code change. The active file is attached automatically.' : 'Describe a shape, dimension change, or generator script update.'} /> : null}
            {mobileTab === 'code' ? <SheetCode activePath={activePath} tabs={tabs} content={content} script={!isCode ? scriptContent : ''} review={review} onAcceptReview={acceptReview} onRejectReview={rejectReview} onSelectTab={setActivePath} /> : null}
            {mobileTab === 'files' ? <ProjectTree path="." tree={tree} expanded={expanded} onToggle={toggleTree} onOpen={openFile} onDelete={requestDeleteFile} onRename={requestRenameFile} activePath={activePath} /> : null}
            {mobileTab === 'scene' ? <SceneSidebar parts={sceneParts} activePart={activePart} onHighlight={setActivePart} models={models} activeModel={activeModel} onSelectModel={(model) => setActiveModel(model?.name || '')} onRefresh={refreshModels} /> : null}
          </div>
          {dock}
        </section>
      </main>
    );
  };

  return (
    <div class={`app mode-${mode} ${mobile ? 'is-mobile' : 'is-desktop'}`}>
      <Header
        mode={mode}
        setMode={changeMode}
        model={modelLabel}
        onModel={() => setSettingsOpen(true)}
        onSettings={() => setSettingsOpen(true)}
        onStatus={() => { setStatusOpen(true); refreshStatus(); }}
        onToggleSidebar={() => setSidebarOpen((value) => !value)}
        onContext={contextAction}
        contextLabel={contextLabel}
        contextIcon={contextIcon}
        busy={busy}
        statusOk={Boolean(config)}
      />
      {mobile ? renderMobile() : renderDesktop()}

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initial={settingsData}
        providers={providersList}
        onSaved={() => { refreshStatus(); notify('Settings saved.'); }}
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
          <div class="confirm-card" role="dialog" aria-label="Confirm command">
            <div class="panel-kicker">Confirm command</div>
            <h3>/{confirmAction.name} {confirmAction.args}</h3>
            <p>This command can change the workspace, sessions, or configuration. Continue?</p>
            <div class="panel-actions">
              <button type="button" class="ghost-btn" onClick={() => setConfirmAction(null)}>Cancel</button>
              <button type="button" class="primary-btn" onClick={() => { const action = confirmAction; setConfirmAction(null); executeBridge(action.name, action.args, true); }}>Run</button>
            </div>
          </div>
        </div>
      ) : null}

      {fileDialog ? (
        <div class="modal-backdrop">
          <div class="confirm-card" role="dialog" aria-label={fileDialog.mode === 'create' ? 'New file' : fileDialog.mode === 'rename' ? 'Rename file' : 'Delete file'}>
            <div class="panel-kicker">{fileDialog.mode === 'create' ? 'New file' : fileDialog.mode === 'rename' ? 'Rename file' : 'Delete file'}</div>
            {fileDialog.mode === 'delete' ? <h3>{fileDialog.path}</h3> : (
              <>
                <h3>{fileDialog.mode === 'rename' ? 'Rename workspace file' : 'Create a workspace file'}</h3>
                <input class="file-dialog-input" value={newFilePath} onInput={(event) => setNewFilePath(event.currentTarget.value)} placeholder="src/new-file.js" autofocus />
              </>
            )}
            <p>{fileDialog.mode === 'create' ? 'The file is created empty and opened in the editor.' : fileDialog.mode === 'rename' ? 'The file is moved to the new path. Open tabs follow it.' : 'This removes the file from the workspace. This cannot be undone.'}</p>
            <div class="panel-actions">
              <button type="button" class="ghost-btn" onClick={() => setFileDialog(null)}>Cancel</button>
              <button type="button" class="primary-btn" onClick={submitFileDialog} disabled={fileDialog.mode !== 'delete' && !newFilePath.trim()}>{fileDialog.mode === 'create' ? 'Create file' : fileDialog.mode === 'rename' ? 'Rename file' : 'Delete file'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div class={`toast is-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}
