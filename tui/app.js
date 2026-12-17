'use strict';

/* global setImmediate, fetch */

const fs = require('fs');
const path = require('path');

const { Terminal } = require('./terminal');
const { Editor } = require('./input');
const { renderFrame, approvalActions: getApprovalActions } = require('./render');
const { Capture } = require('./capture');
const commands = require('./commands');
const features = require('./features');
const sessions = require('./sessions');
const projects = require('../utils/projects');
const skills = require('../agent/skills');
const autonomy = require('../agent/autonomy');
const autonomyEngine = require('../agent/autonomy/engine');
const autonomyKernel = require('../agent/autonomy/kernel');
const kanban = require('../agent/kanban');
const batch = require('../agent/batch');
const delegation = require('../agent/delegation');
const trajectory = require('../agent/trajectory');
const toolsets = require('../agent/toolsets');
const cache = require('../agent/cache');
const { renderBanner } = require('./banner');
const { c, glyphs } = require('./theme');
const { truncateAnsi, formatRelative, wrapText } = require('./text');
const { redactSecrets } = require('../utils/redact');
const { createStreamingLeakDetector, stripSystemPromptLeak } = require('../utils/prompt_leak');
const { contextInfo, compactMessages } = require('../utils/context');
const workingMemory = require('../utils/working_memory');

const ROOT = path.resolve(__dirname, '..');
const INTERNAL_EVENT_TYPES = new Set(['guardrail', 'recovery', 'judge', 'todo_gate', 'verification', 'diagnostics', 'self_model', 'model_wait', 'skill_created', 'skill_updated', 'skill_installed', 'ci_wait', 'ci_failure']);
const HISTORY_FILE = path.join(ROOT, 'memory', 'tui_history.json');
const MAX_OVERLAY_BODY_LINES = Math.max(200, Number(process.env.EXELYN_TUI_OVERLAY_LINES) || 2000);
const MAX_OVERLAY_BODY_CHARS = Math.max(20000, Number(process.env.EXELYN_TUI_OVERLAY_CHARS) || 200000);
const MAX_TOOL_RESULT_CHARS = Math.max(20000, Number(process.env.EXELYN_TOOL_RESULT_CHARS) || 200000);

const SHORTCUTS = [
  ['Ctrl+K', 'Open command palette'],
  ['Ctrl+L', 'Clear the conversation view'],
  ['Ctrl+T', 'Switch chat / crew mode'],
  ['Ctrl+O', 'Open/close the latest tool output'],
  ['Ctrl+C', 'Press twice to exit'],
  ['PgUp / PgDn', 'Scroll transcript or panel'],
  ['↑ / ↓', 'Scroll transcript when input is empty (history: Ctrl+P/Ctrl+N)'],
  ['Mouse wheel', 'Scroll transcript or panel'],
  ['Tab', 'Autocomplete command slash'],
  ['Enter', 'Send message'],
  ['Ctrl+Enter', 'Send and interrupt the active turn'],
  ['Alt+Enter', 'New line'],
  ['Esc', 'Close panel / clear input'],
  ['Up / Down', 'Input history'],
  ['Ctrl+A / Ctrl+E', 'Start / end of line'],
  ['Ctrl+W', 'Delete the word before the cursor'],
];

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    const raw = fs.readFileSync(HISTORY_FILE, 'utf8').trim();
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data.slice(-200) : [];
  } catch {
    return [];
  }
}

function saveHistory(history) {
  try {
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(-200), null, 2));
  } catch {}
}

const OVERLAY_SEQUENCES = [
  '\u001b[200~', '\u001b[201~', '\u001b[13;2u', '\u001b\r',
  '\u001b[1;5D', '\u001b[1;5C', '\u001b[3~', '\u001b[5~', '\u001b[6~',
  '\u001b[1~', '\u001b[4~', '\u001b[7~', '\u001b[8~', '\u001b[H', '\u001b[F',
  '\u001b[A', '\u001b[B', '\u001b[C', '\u001b[D', '\u001b[Z',
  '\u001bOA', '\u001bOB', '\u001bOC', '\u001bOD', '\u001bOH', '\u001bOF',
  '\u001b',
];

function mouseScrollDelta(data) {
  const input = String(data || '');
  let delta = 0;
  let matched = false;
  for (const match of input.matchAll(/\u001b\[<(\d+);\d+;\d+[Mm]/g)) {
    const button = Number(match[1]);
    matched = true;
    if (button === 64) delta += 3;
    else if (button === 65) delta -= 3;
  }
  for (const match of input.matchAll(/\u001b\[M([\s\S]{3})/g)) {
    const button = match[1].charCodeAt(0) - 32;
    matched = true;
    if (button === 64) delta += 3;
    else if (button === 65) delta -= 3;
  }
  return matched ? delta : null;
}

function overlayKey(data) {
  if (data === '\u001b[A' || data === '\u001bOA') return 'up';
  if (data === '\u001b[B' || data === '\u001bOB') return 'down';
  if (data === '\u001b[C' || data === '\u001bOC') return 'right';
  if (data === '\u001b[D' || data === '\u001bOD') return 'left';
  if (data === '\u001b[5~') return 'page-up';
  if (data === '\u001b[6~') return 'page-down';
  if (data === '\r' || data === '\n') return 'enter';
  if (data === '\u001b' || data === '\u001b\u001b') return 'escape';
  if (data === '\u007f' || data === '\b') return 'backspace';
  if (data === '\u0003') return 'ctrl-c';
  if (data === '\u000b') return 'ctrl-k';
  if (data === '\u0004') return 'ctrl-d';
  if (data === '\t') return 'tab';
  if (data === '\u001b[Z') return 'shift-tab';
  if (data && data.length === 1 && data.charCodeAt(0) >= 32) return `char:${data}`;
  if (data && !data.startsWith('\u001b') && data.charCodeAt(0) >= 32) return `char:${data}`;
  return 'other';
}

function overlayKeys(data) {
  const input = String(data || '');
  const keys = [];
  let text = '';
  let index = 0;
  while (index < input.length) {
    if (input[index] !== '\u001b') {
      const code = input.charCodeAt(index);
      if (code < 32 || code === 127) {
        if (text) {
          keys.push(`char:${text}`);
          text = '';
        }
        keys.push(overlayKey(input[index]));
        index += 1;
        continue;
      }
      text += input[index];
      index += 1;
      continue;
    }
    if (text) {
      keys.push(`char:${text}`);
      text = '';
    }
    const sequence = OVERLAY_SEQUENCES.find((item) => input.startsWith(item, index));
    if (sequence) {
      keys.push(overlayKey(sequence));
      index += sequence.length;
    } else {
      keys.push('escape');
      index += 1;
    }
  }
  if (text) keys.push(`char:${text}`);
  return keys;
}

class App {
  constructor(options = {}) {
    this.term = options.terminal || new Terminal();
    this.editor = new Editor({ history: loadHistory() });
    this.capture = new Capture();
    this.commandList = commands.list();
    this.activity = [];
    this.autonomyManual = false;
    this.busy = false;
    this.dirty = true;
    this.spinner = 0;
    this.lastCtrlC = 0;
    this.lastRenderAt = 0;
    this.lastRenderCostMs = 0;
    this.renderIntervalMs = 80;
    this.timer = null;
    this.mode = 'chat';
    this.session = null;
    this.resume = options.resume === true || process.env.EXELYN_RESUME === '1';
    this.overlay = null;
    this.setup = null;
    this.skipAutoSetup = Boolean(options.skipAutoSetup);
    this.toast = null;
    this.steps = [];
    this.assistantMessage = null;
    const configuredApproval = String(process.env.EXELYN_APPROVAL_MODE || '').toLowerCase();
    this.approvalMode = ['auto', 'full', 'manual'].includes(configuredApproval)
      ? configuredApproval
      : process.env.EXELYN_AUTO_APPROVE === '1' ? 'auto' : 'manual';
    this.autoApprove = this.approvalMode !== 'manual';
    this.fullAccess = this.approvalMode === 'full';
    this.cancelRequested = false;
    this.queue = [];
    this.baseWorkspace = this.resolveWorkspace(options);
    this.workspace = this.baseWorkspace;
    this.projectId = process.env.EXELYN_PROJECT && projects.get(process.env.EXELYN_PROJECT) ? process.env.EXELYN_PROJECT : null;
    this.lastUndo = null;
    this.turnStartedAt = null;
    this.turnEndedAt = null;
    this.todos = [];
    this.plan = [];
    this.showThinking = true;
    this.thinkingMessage = null;
    this.thinkingStartedAt = 0;
    this.activityMessage = null;
    this.toolMessages = new Map();
    this.pendingApproval = null;
    this.waitingForUser = false;
    this.turnId = null;
    this.lastTurnId = null;
    this.budget = require('../agent/budget').fromEnv();
    const configuredTimeout = options.turnTimeoutMs ?? process.env.EXELYN_TURN_TIMEOUT_MS;
    const timeoutValue = Number(configuredTimeout);
    this.turnTimeoutMs = configuredTimeout == null || configuredTimeout === '' || !Number.isFinite(timeoutValue) || timeoutValue < 0
      ? 900000
      : timeoutValue;
    this.planMode = false;
    this.tradingMode = false;
    this.traceId = null;
    this.pendingPlan = null;
    this.lastUsage = null;
    this.remoteServer = null;
    this.remoteInfo = null;
    this.attachTimer = null;
    this.attachedSession = null;
    this.state = {
      screen: 'chat',
      mode: 'chat',
      busy: false,
      busyLabel: '',
      spinner: 0,
      messages: [],
      session: {},
      sessions: [],
      input: { text: '', cursor: 0 },
      scroll: 0,
      toast: null,
      status: {},
      commandList: this.commandList,
      overlay: null,
      approvalDock: null,
      activity: this.activity,
      steps: [],
      todos: [],
      plan: [],
      showThinking: this.showThinking,
      elapsed: 0,
      autoApprove: this.autoApprove,
      approvalMode: this.approvalMode,
      fullAccess: this.fullAccess,
      planMode: this.planMode,
      queueCount: 0,
    };
  }

  async launch() {
    if (!this.term.isTTY) return false;
    this.loadSession();
    this.ensureWorkspaceProject();
    try {
      await require('../agent/hooks').sessionStart(
        { workspace: this.currentWorkspace() },
        { workspace: this.currentWorkspace(), sessionId: this.session?.id || '' }
      );
    } catch {}
    features.hydrateProviderKeys();
    this.refreshStatus();
    this.term.onData((data) => this.handleData(data));
    this.term.enter();
    this.term.setTitle('EXELYN BABU');
    this.term.onResize(() => {
      this.dirty = true;
      this.render();
    });
    this.installSignals();
    const started = features.autoStartGateways();
    if (started.length) this.showToast(`gateway active: ${started.join(', ')}`, 'success', 5000);
    features.autoConfigureProviders().then((auto) => {
      if (!auto?.ok) {
        if (!this.skipAutoSetup && !features.hasConfiguredProvider() && !this.overlay) {
          this.openSetup(null, { onboarding: true });
        }
        return;
      }
      this.reloadEnv();
      this.refreshStatus();
      this.render();
      if (auto.auto) this.showToast(`provider automatically: ${auto.provider} · ${auto.model}`, 'success', 5000);
    }).catch(() => {
      if (!this.skipAutoSetup && !features.hasConfiguredProvider() && !this.overlay) {
        this.openSetup(null, { onboarding: true });
      }
    });
    this.autonomyOff = autonomy.onReport((report) => this.handleAutonomyReport(report));
    this.schedulerTimer = require('../agent/scheduler').start({
      onResult: ({ job, output }) => {
        this.addMessage({ role: 'system', content: `schedule ${job.id} completed\n${String(output || '').slice(0, 2000)}` });
        this.dirty = true;
      },
    });
    try {
      autonomyKernel.start({ workspace: this.currentWorkspace() });
    } catch (err) {
      this.showToast(`Autonomy failed to start: ${redactSecrets(err.message)}`, 'warn', 5000);
    }
    this.render();
    this.timer = setInterval(() => this.tick(), 80);
    this.warmLocalIndexes();
    return true;
  }

  warmLocalIndexes() {
    const schedule = (delay, task) => {
      const timer = setTimeout(() => { try { task(); } catch {} }, delay);
      timer.unref?.();
    };
    schedule(2000, () => this.warmSkillIndex());
    schedule(4000, () => {
      require('../agent/repo_map').ensureAsync({ workspace: this.currentWorkspace() }).catch(() => {});
    });
  }

  warmSkillIndex() {
    if (this.busy || this.editor.text) {
      const timer = setTimeout(() => this.warmSkillIndex(), 1500);
      timer.unref?.();
      return;
    }
    const skillIndex = require('../agent/skills');
    skillIndex.list();
    skillIndex.warm();
  }

  installSignals() {
    if (this._signalsInstalled) return;
    this._signalsInstalled = true;
    process.on('SIGTERM', () => this.quit());
    process.on('SIGINT', () => {
      if (!this.term.active) return;
      this.handleCtrlC();
    });
    process.on('uncaughtException', (err) => {
      this.logError(err);
      try {
        this.capture.stop();
      } catch {}
      this.busy = false;
      this.state.busy = false;
      this.handleError(err);
    });
    process.on('unhandledRejection', (err) => {
      this.logError(err);
      try {
        this.capture.stop();
      } catch {}
      this.busy = false;
      this.state.busy = false;
      this.handleError(err);
    });
  }

  logError(err) {
    try {
      const dir = path.join(ROOT, 'logs');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'tui-error.log'), `${new Date().toISOString()} ${err?.stack || err}\n`);
    } catch {}
  }

  resolveWorkspace(options = {}) {
    const explicit = options.workspace || process.env.EXELYN_WORKSPACE;
    if (explicit) return path.resolve(String(explicit));
    if (process.env.EXELYN_PROJECT) {
      const project = projects.get(process.env.EXELYN_PROJECT);
      if (project) return projects.primary(project);
    }
    return path.resolve(process.cwd());
  }

  currentWorkspace() {
    return path.resolve(this.workspace || this.baseWorkspace || process.cwd());
  }

  ensureWorkspaceProject() {
    const workspace = this.currentWorkspace();
    const existing = projects.list().find((project) => projects.primary(project) === workspace);
    if (existing) {
      this.projectId = existing.id;
      this.baseWorkspace = workspace;
      if (projects.active()?.id !== existing.id) projects.use(existing.id);
      return existing;
    }
    const result = projects.create({ name: path.basename(workspace) || 'workspace', path: workspace, activate: true });
    if (!result.ok) return null;
    this.projectId = result.project.id;
    this.baseWorkspace = workspace;
    return result.project;
  }

  currentProject() {
    const workspace = this.currentWorkspace();
    const candidates = [];
    if (this.projectId) {
      const selected = projects.get(this.projectId);
      if (selected) candidates.push(selected);
    }
    candidates.push(projects.active());
    for (const project of projects.list()) {
      if (!candidates.includes(project)) candidates.push(project);
    }
    for (const project of candidates) {
      if (project && projects.primary(project) === workspace) return project;
    }
    const name = path.basename(workspace) || 'workspace';
    return {
      id: projects.slugify(name),
      name,
      description: 'Workspace active',
      folders: [{ name: 'root', path: workspace }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  loadSession() {
    this.session = sessions.startupSession(this.resume);
    const workspace = this.currentWorkspace();
    this.session.workingMemory = workingMemory.hydrate(this.session, workspace);
    this.state.session = this.session;
    this.state.messages = this.session.messages.slice();
    this.state.sessions = sessions.listSessions();
  }

  refreshStatus() {
    if (!this.session) return;
    const context = contextInfo(this.session.messages);
    const workspace = this.currentWorkspace();
    const project = this.currentProject();
    const status = features.getStatus({
      sessionTitle: this.session.title,
      sessionMessages: this.session.messages.length,
      context,
      workspace,
      project: projects.summary(project),
      todos: this.todos,
      autoApprove: this.autoApprove,
    });
    status.approvalMode = this.approvalMode;
    status.fullAccess = this.fullAccess;
    status.planMode = this.planMode;
    status.queueCount = this.queue.length;
    status.offline = require('../agent/offline').isEnabled();
    status.policy = require('../agent/access_policy').status(workspace);
    status.usage = this.lastUsage;
    status.model = this.session.model || status.model;
    status.freeProfile = Boolean(this.session.model && require('../provider/router').isFreeModel(this.session.model));
    status.attached = this.attachedSession ? this.attachedSession.id : null;
    try {
      const engine = require('../agent/ex_graph').get(workspace);
      engine.load();
      status.exGraph = engine.status();
    } catch {}
    this.state.status = status;
    this.state.sessions = sessions.listSessions();
    this.state.session = this.session;
  }

  syncState() {
    this.state.busy = this.busy;
    this.state.spinner = this.spinner;
    this.state.input = { text: this.editor.text, cursor: this.editor.cursor };
    this.state.mode = this.mode;
    this.state.overlay = this.overlay;
    this.state.approvalDock = this.pendingApproval;
    this.state.toast = this.toast;
    this.state.activity = this.activity;
    this.state.steps = this.steps;
    this.state.todos = this.todos;
    this.state.plan = this.plan;
    this.state.showThinking = this.showThinking;
    this.state.autoApprove = this.autoApprove;
    this.state.approvalMode = this.approvalMode;
    this.state.fullAccess = this.fullAccess;
    this.state.planMode = this.planMode;
    this.state.queueCount = this.queue.length;
    this.state.workspace = this.currentWorkspace();
    this.state.elapsed = this.turnStartedAt
      ? Math.max(0, Math.floor(((this.turnEndedAt || Date.now()) - this.turnStartedAt) / 1000))
      : 0;
    this.state.screen = this.overlay ? this.overlay.type : 'chat';
  }

  tick() {
    if (this.term.suspended) return;
    if (this.toast && this.toast.until <= Date.now()) {
      this.toast = null;
      this.dirty = true;
    }
    if (this.busy) {
      this.spinner += 1;
      this.dirty = true;
    }
    const wait = this.busy ? this.renderIntervalMs : 0;
    if (this.dirty && Date.now() - this.lastRenderAt >= wait) this.render();
  }

  render() {
    if (this.term.suspended) return;
    const started = Date.now();
    this.syncState();
    const { lines, cursor } = renderFrame(this.state, this.term.size());
    this.term.render(lines, cursor);
    this.term.log('render', `rows=${lines.length} dirty=0 text=${this.editor.text.length}`);
    this.dirty = false;
    this.lastRenderAt = Date.now();
    this.lastRenderCostMs = this.lastRenderAt - started;
    this.renderIntervalMs = this.lastRenderCostMs > 30
      ? Math.min(250, Math.max(100, Math.ceil((this.lastRenderCostMs * 3) / 20) * 20))
      : 80;
  }

  scheduleRender() {
    this.dirty = true;
  }

  handleData(data) {
    this.term.log('key', `len=${String(data).length} overlay=${this.overlay?.type || '-'} busy=${this.busy ? 1 : 0}`);
    const wheel = mouseScrollDelta(data);
    if (wheel !== null) {
      if (wheel) this.scrollBy(wheel);
      this.render();
      return;
    }
    if (this.overlay) {
      if (this.overlay.type === 'setup') this.handleSetupData(data);
      else if (this.overlay.type === 'plan-review') this.handlePlanReviewData(data);
      else this.handleOverlayData(data);
      return;
    }
    if (this.pendingApproval) {
      this.handlePendingApprovalData(data);
      return;
    }

    if (!this.editor.text && this.state.messages.length) {
      const upTokens = new Set(['\u001b[A', '\u001bOA', '\u001b[1;2A', '\u001b[1;3A', '\u001b[1;5A']);
      const downTokens = new Set(['\u001b[B', '\u001bOB', '\u001b[1;2B', '\u001b[1;3B', '\u001b[1;5B']);
      const tokens = this.editor.tokenize(data);
      const up = tokens.filter((token) => upTokens.has(token)).length;
      const down = tokens.filter((token) => downTokens.has(token)).length;
      if (up || down) {
        this.scrollBy((up - down) * 3);
        this.render();
        return;
      }
    }

    const action = this.editor.handle(data, { commands: this.commandList });
    this.term.log('action', `${action.type} handled=${action.handled ? 1 : 0} text=${this.editor.text.length}`);
    switch (action.type) {
      case 'submit':
        this.submit(action.value);
        break;
      case 'ctrl-submit':
        this.submit(action.value, { interrupt: true });
        break;
      case 'page-up':
        this.scrollBy(10);
        break;
      case 'page-down':
        this.scrollBy(-10);
        break;
      case 'scroll-up':
        this.scrollBy(3);
        break;
      case 'scroll-down':
        this.scrollBy(-3);
        break;
      case 'ctrl-k':
        this.openPalette();
        break;
      case 'ctrl-l':
        this.clearView();
        break;
      case 'ctrl-t':
      case 'shift-tab':
        this.toggleMode();
        break;
      case 'ctrl-o':
        this.toggleLastTool();
        break;
      case 'ctrl-c':
        this.handleCtrlC();
        break;
      case 'ctrl-d':
        if (this.editor.text.trim() === '') this.quit();
        break;
      case 'escape':
        if (this.editor.text) {
          this.editor.clear();
          this.dirty = true;
        } else if (this.toast) {
          this.toast = null;
          this.dirty = true;
        }
        break;
      case 'edit':
      case 'insert':
      case 'tab':
        this.dirty = true;
        break;
      default:
        break;
    }
    if (action.handled) this.dirty = true;
    if (this.dirty) this.render();
  }

  submit(value, options = {}) {
    const text = String(value || '').trim();
    if (!text) return;
    const isCommand = text.startsWith('/');
    if (this.busy && !isCommand) {
      this.editor.pushHistory(text);
      saveHistory(this.editor.history);
      this.editor.clear();
      this.state.input = { text: '', cursor: 0 };
      this.addMessage({ role: 'user', content: text });
      this.queue.push({ text, options: { ...options, recordUser: false } });
      this.state.queueCount = this.queue.length;
      if (options.interrupt) {
        this.cancelRequested = true;
        if (this.pendingApproval) {
          const pending = this.pendingApproval;
          this.pendingApproval = null;
          this.waitingForUser = false;
          this.state.approvalDock = null;
          if (pending.message?.approval) pending.message.approval.status = 'denied';
          if (pending.remoteId) {
            try {
              require('../agent/remote_approval').resolve(pending.remoteId, 'reject', { by: 'local', reason: 'Interrupted' });
            } catch {}
          }
          if (pending.resolve) pending.resolve({ approved: false, reason: 'Interrupted' });
        }
        if (this.pendingPlan) {
          this.pendingPlan = null;
          this.state.approvalDock = null;
        }
      }
      this.showToast(
        options.interrupt
          ? `turn stopped · new messages queued (${this.queue.length})`
          : `agent busy · messages queued (${this.queue.length})`,
        options.interrupt ? 'warn' : 'info',
        3000
      );
      this.dirty = true;
      this.render();
      return;
    }
    this.editor.pushHistory(text);
    saveHistory(this.editor.history);
    this.editor.clear();
    this.state.input = { text: '', cursor: 0 };
    this.dirty = true;

    if (text.startsWith('/')) {
      const parsed = commands.parse(text);
      if (!parsed || !parsed.command) {
        this.addMessage({ role: 'error', content: `unknown command: ${text.split(' ')[0]}. Try /help.` });
        this.render();
        return;
      }
      Promise.resolve(this.executeCommand(parsed)).catch((err) => this.handleError(err));
      return;
    }

    const mention = text.match(/^@([A-Za-z0-9_.-]+)\s+([\s\S]+)$/);
    if (mention) {
      const custom = require('../agent/agents').get(mention[1]);
      if (!custom) {
        this.addMessage({ role: 'error', content: `agent not found: @${mention[1]}. Try /agents.` });
        this.render();
        return;
      }
      this.addMessage({ role: 'user', content: text });
      this.state.scroll = 0;
      this.render();
      this.runAgent(mention[2], { agentName: custom.name, recordUser: false }).catch((err) => this.handleError(err));
      return;
    }
    this.addMessage({ role: 'user', content: text });
    this.state.scroll = 0;
    this.render();

    if (this.mode === 'crew') this.runCrew(text).catch((err) => this.handleError(err));
    else this.runAgent(text).catch((err) => this.handleError(err));
  }

  addMessage(message) {
    if (!this.session) this.loadSession();
    const entry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      ...message,
    };
    this.session.messages.push(entry);
    if (this.state.messages !== this.session.messages) this.state.messages.push(entry);
    if (this.session.title === 'New session' && entry.role === 'user') {
      this.session.title = sessions.deriveTitle(entry.content);
      this.state.status.sessionTitle = this.session.title;
    }
    this.scheduleSessionSave();
    this.state.status.sessionMessages = this.session.messages.length;
    this.state.session = this.session;
    if (this.busy && entry.role !== 'assistant' && this.assistantMessage && this.assistantMessage !== entry) {
      this.moveAssistantToEnd();
    }
    this.dirty = true;
    return entry;
  }

  moveAssistantToEnd() {
    if (!this.assistantMessage) return;
    for (const list of [this.session.messages, this.state.messages]) {
      const index = list.indexOf(this.assistantMessage);
      if (index !== -1) {
        list.splice(index, 1);
        list.push(this.assistantMessage);
      }
    }
    this.scheduleSessionSave();
    this.state.session = this.session;
  }

  scheduleSessionSave() {
    if (!this.session) return;
    try { sessions.saveSessionSoon(this.session); } catch {}
  }

  saveSession() {
    if (!this.session) return;
    sessions.saveSession(this.session);
    this.state.sessions = sessions.listSessions();
    this.state.session = this.session;
  }

  mergeActivity(lines) {
    if (!lines || lines.length === 0) return;
    for (const line of lines) this.activity.push(line);
    if (this.activity.length > 600) this.activity = this.activity.slice(-600);
    this.state.activity = this.activity;
    if (this.overlay && this.overlay.type === 'logs') {
      this.overlay.body = this.logsBody();
    }
  }

  updateStep(event) {
    const role = event.role || 'step';
    const existing = this.steps.find((step) => step.role === role);
    const status = event.phase === 'done' ? (event.ok === false ? 'failed' : 'done') : 'running';
    if (existing) existing.status = status;
    else this.steps.push({ role, status });
    this.state.steps = this.steps;
    this.dirty = true;
  }

  providerAvailable() {
    try {
      return require('../provider/router').hasAnyProvider();
    } catch {
      return false;
    }
  }

  turnTimeoutLabel() {
    return this.turnTimeoutMs >= 1000
      ? `${Math.round(this.turnTimeoutMs / 1000)}s`
      : `${Math.round(this.turnTimeoutMs)}ms`;
  }

  async runAgent(input, options = {}) {
    if (this.busy) {
      this.showToast('A task is still running. Wait for it to finish.', 'warn');
      return;
    }
    if (options.recordUser) this.addMessage({ role: 'user', content: input });
    const providerTask = options.forceIntent && options.forceIntent !== 'chat';
    if (providerTask && !this.providerAvailable()) {
      this.addMessage({
        role: 'error',
        content: 'API key is not set. Open /settings to choose a provider, or fill .env.',
      });
      try { this.render(); } catch (err) { this.logError(err); }
      return;
    }

    const turnId = `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.turnId = turnId;
    this.lastTurnId = turnId;
    let assistant = null;
    let timer = null;
    let timedOut = false;

    this.busy = true;
    this.state.busy = true;
    this.cancelRequested = false;
    this.planSteps = [];
    this.pendingPlan = null;
    this.turnStartedAt = Date.now();
    this.turnLastActivity = this.turnStartedAt;
    this.turnEndedAt = null;
    this.steps = [];
    this.todos = [];
    this.plan = [];
    this.thinkingMessage = null;
    this.thinkingStartedAt = 0;
    this.activityMessage = null;
    this.toolMessages.clear();
    this.state.busyLabel = `menghubungi ${features.currentProvider()}`;

    try {
      this.autoCompactIfNeeded();
      assistant = this.addMessage({
        role: 'assistant',
        name: this.state.status.agentName || 'Exelyn Babu',
        content: '',
        streaming: true,
      });
      this.assistantMessage = assistant;
      this.promptLeakBlocked = false;
      this.promptLeakDetector = createStreamingLeakDetector();
      this.capture.start();
      this.render();
      this.traceId = require('../agent/trace').newSessionId('tui');

      let customAgent = null;
      if (options.agentName) {
        customAgent = require('../agent/agents').get(options.agentName);
        if (!customAgent) {
          assistant.role = 'error';
          assistant.content = `agent not found: @${options.agentName}`;
          return;
        }
      }

      const orchestrator = require('../orchestrator');
      const project = this.currentProject();
      const workspace = this.currentWorkspace();
      const turnBudget = require('../agent/budget').create({
        maxTokens: this.budget?.maxTokens,
        maxCost: this.budget?.maxCost,
        maxMs: this.budget?.maxMs,
        maxCommands: this.budget?.maxCommands,
        maxToolCalls: this.budget?.maxToolCalls,
      });
      this.turnBudget = turnBudget;
      let budgetNotified = false;
      const budgetCheck = () => {
        const check = turnBudget.check();
        if (!check.ok && !budgetNotified) {
          budgetNotified = true;
          this.handleAgentEvent({ type: 'budget_stop', reason: check.reason, budget: check.snapshot });
        }
        return check.ok;
      };
      if (!this.session.model) {
        this.session.model = features.resolveModel('default');
        this.scheduleSessionSave();
      }
      const run = orchestrator.run(input, {
        stream: true,
        dynamicPlan: true,
        mode: this.mode,
        judgeChat: this.mode === 'chat',
        forceIntent: options.forceIntent,
        planOnly: Boolean(options.planOnly) || (this.planMode && !options.planApproved),
        plan: options.plan || null,
        history: this.session.messages.slice(0, -2).slice(-16),
        sessionMessages: this.session.messages.slice(0, -2),
        workingMemory: workingMemory.derive(this.session.messages.slice(0, -2), input, this.session.workingMemory || null),
        autoApprove: this.autoApprove,
        fullAccess: this.fullAccess,
        approvalMode: this.approvalMode,
        turnId,
        sessionId: this.session.id,
        goalActive: Boolean(options.goalActive),
        reviewDiff: (request) => this.reviewDiff(request),
        agentPrompt: customAgent?.body,
        model: customAgent?.model || this.session.model || undefined,
        tools: customAgent?.tools || undefined,
        project,
        workspace,
        tradingMode: false,
        autoSkills: false,
        isCancelled: () => this.cancelRequested || this.turnId !== turnId || !budgetCheck(),
        budget: turnBudget,
        approve: (request) => this.requestApproval(request),
        onEvent: (event) => {
          if (this.turnId === turnId) {
            this.turnLastActivity = Date.now();
            this.handleAgentEvent(event);
          }
        },
        onToken: (token) => {
          this.turnLastActivity = Date.now();
          turnBudget.add(token);
          if (this.turnId !== turnId || this.promptLeakBlocked || !assistant.streaming) return;
          const next = assistant.content + token;
          if (this.promptLeakDetector.push(token)) {
            this.promptLeakBlocked = true;
            this.promptLeakDetector.reset();
            assistant.content = '[system prompt hidden]';
          } else {
            assistant.content = next;
          }
          this.dirty = true;
        },
      });

      const result = this.turnTimeoutMs > 0
        ? await Promise.race([
          run,
          new Promise((_, reject) => {
            const arm = () => {
              timer = setTimeout(() => {
                if (this.waitingForUser || Date.now() - this.turnLastActivity < this.turnTimeoutMs) {
                  arm();
                  return;
                }
                timedOut = true;
                this.cancelRequested = true;
                reject(new Error(`turn timed out after ${this.turnTimeoutLabel()} without activity. The provider did not respond; try again.`));
              }, this.turnTimeoutMs);
            };
            arm();
          }),
        ])
        : await run;

      if (this.turnId !== turnId) return;
      this.lastUsage = result?.usage || this.lastUsage;
      if (result?.workingMemory) this.session.workingMemory = result.workingMemory;
      if (result?.skill?.created) this.showToast(`new skill: ${result.skill.name}`, 'success', 4000);
      if (!result || result.success === false) {
        assistant.role = 'error';
        assistant.content = redactSecrets(
          result?.cancelled ? 'turn cancelled.' : result?.error || 'Task failed to run.'
        );
      } else if (result.blocked) {
        assistant.role = 'blocked';
        const blockedOutput = String(result.output || `Task not finished: ${result.error || 'unknown blocker'}`);
        assistant.content = redactSecrets(blockedOutput.length > MAX_TOOL_RESULT_CHARS
          ? `${blockedOutput.slice(0, MAX_TOOL_RESULT_CHARS)}\n… output dipotong`
          : blockedOutput);
        if (Array.isArray(result.steps)) this.steps = result.steps;
        if (Array.isArray(result.todos)) this.todos = result.todos;
      } else {
        const rawOutput = String(result.output || assistant.content || '').trim();
        const boundedOutput = rawOutput.length > MAX_TOOL_RESULT_CHARS
          ? `${rawOutput.slice(0, MAX_TOOL_RESULT_CHARS)}\n… output dipotong`
          : rawOutput;
        const output = stripSystemPromptLeak(boundedOutput);
        assistant.content = output || 'Selesai.';
        if (Array.isArray(result.steps)) this.steps = result.steps;
        if (Array.isArray(result.todos)) this.todos = result.todos;
        if ((this.planMode || options.planOnly) && !options.planApproved) {
          const steps = this.planSteps.length
            ? this.planSteps
            : boundedOutput.split('\n').map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 20);
          if (steps.length) this.pendingPlan = { task: input, steps };
        }
      }
    } catch (err) {
      if (this.turnId === turnId) {
        const message = timedOut
          ? `turn timed out after ${this.turnTimeoutLabel()}. The provider did not respond; try again.`
          : `Terjadi error: ${redactSecrets(err.message)}`;
        if (assistant) {
          assistant.role = 'error';
          assistant.content = message;
        } else {
          this.addMessage({ role: 'error', content: message });
        }
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (this.turnId === turnId) {
        this.turnId = null;
        this.turnBudget = null;
        this.busy = false;
        this.state.busy = false;
        try { this.finishThinking(); } catch {}
        try { this.finishActivity(); } catch {}
        let logs = [];
        try { logs = this.capture.stop(); } catch {}
        try { this.mergeActivity(logs); } catch {}
        if (assistant) assistant.streaming = false;
        if (this.pendingApproval) {
          const pending = this.pendingApproval;
          this.pendingApproval = null;
          this.waitingForUser = false;
          if (pending.message?.approval) pending.message.approval.status = 'denied';
          if (pending.resolve) pending.resolve({ approved: false, reason: 'turn completed.' });
        }
        this.turnEndedAt = Date.now();
        try { this.refreshStatus(); } catch {}
        try {
          if (!this.session.workingMemory?.goal) {
            this.session.workingMemory = workingMemory.derive(this.session.messages, '', this.session.workingMemory || null);
          }
          workingMemory.save(this.session.workingMemory, this.currentWorkspace());
        } catch {}
        this.scheduleSessionSave();
        try { this.render(); } catch (err) { this.logError(err); }
        if (process.env.EXELYN_TERMUX_NOTIFY === '1') {
          const text = assistant?.content || (this.pendingPlan ? 'Rencana ready direview.' : 'turn completed.');
          require('../agent/termux_actions').notifyDone(text, { title: 'EXELYN BABU · completed' }).catch(() => {});
        }
        if (this.pendingPlan && !options.planApproved) {
          try { this.openPlanReview(this.pendingPlan); } catch (err) { this.logError(err); }
        }
        if (!this.pendingPlan) this.flushQueue();
      }
    }
  }

  flushQueue() {
    if (this.busy || this.pendingApproval || this.pendingPlan || !this.queue.length) return;
    const next = this.queue.shift();
    this.state.queueCount = this.queue.length;
    this.refreshStatus();
    setImmediate(() => {
      if (this.busy || this.pendingPlan) return;
      if (this.mode === 'crew' && !next.options.agentName) {
        this.runCrew(next.text, next.options).catch((err) => this.handleError(err));
      } else {
        this.runAgent(next.text, next.options).catch((err) => this.handleError(err));
      }
    });
  }

  autoCompactIfNeeded() {
    const info = contextInfo(this.session.messages);
    if (info.percent < 80) return false;
    const compacted = compactMessages(this.session.messages, 16);
    this.session.messages = compacted;
    this.state.messages = compacted.slice();
    this.state.status.sessionMessages = compacted.length;
    this.scheduleSessionSave();
    this.showToast(`context ${info.percent}% · history summarized automatically`, 'info', 3500);
    return true;
  }

  updateThinking(text) {
    if (!this.showThinking || !text) return;
    if (!this.thinkingMessage || !this.thinkingMessage.streaming) {
      this.thinkingMessage = this.addMessage({
        role: 'thinking',
        content: '',
        streaming: true,
        startedAt: Date.now(),
      });
      this.thinkingStartedAt = Date.now();
    }
    this.thinkingMessage.content = String(text || '').trim();
    this.thinkingMessage.streaming = true;
    this.dirty = true;
  }

  finishThinking() {
    if (!this.thinkingMessage) return;
    this.thinkingMessage.streaming = false;
    this.thinkingMessage.durationMs = Math.max(0, Date.now() - (this.thinkingStartedAt || Date.now()));
    this.thinkingMessage = null;
    this.thinkingStartedAt = 0;
    this.dirty = true;
  }

  pushActivity(text, kind = 'info') {
    const value = stripSystemPromptLeak(String(text == null ? '' : text).replace(/\s+/g, ' ').trim());
    if (!value) return;
    if (!this.activityMessage) {
      this.activityMessage = this.addMessage({ role: 'activity', content: '', lines: [], streaming: true });
    }
    const mark = kind === 'error' ? '✗' : kind === 'warn' ? '!' : kind === 'ok' ? '✓' : '·';
    this.activityMessage.lines.push(`${mark} ${value}`);
    if (this.activityMessage.lines.length > 10) this.activityMessage.lines.shift();
    this.activityMessage.content = this.activityMessage.lines.join('\n');
    this.dirty = true;
  }

  finishActivity() {
    if (!this.activityMessage) return;
    this.activityMessage.streaming = false;
    this.activityMessage = null;
    this.dirty = true;
  }

  internalEventLine(event) {
    const one = (value, max = 180) => truncateAnsi(String(value == null ? '' : value).replace(/\s+/g, ' ').trim(), max);
    switch (event.type) {
      case 'guardrail':
        return null;
      case 'recovery':
        return { text: one(event.message || 'menyesuaikan pendekatan...'), kind: 'info' };
      case 'judge':
        return { text: event.ok ? `judge passed${event.reason ? `: ${one(event.reason)}` : ''}` : `judge rejected: ${one(event.reason || 'insufficient evidence')}`, kind: event.ok ? 'ok' : 'warn' };
      case 'todo_gate':
        return { text: one(event.message || 'todo is not complete'), kind: 'warn' };
      case 'verification': {
        const first = String(event.output || '').split('\n').find((line) => line.trim());
        return { text: `${event.ok ? 'verification passed' : 'verification failed'}: ${one(event.command || '')}${first ? ` · ${one(first, 100)}` : ''}`, kind: event.ok ? 'ok' : 'error' };
      }
      case 'self_model':
        return { text: `self-model: live runtime introspection (${Number(event.chars) || 0} chars)`, kind: 'info' };
      case 'model_wait':
        return { text: `waiting for model · ${Math.max(1, Math.round(Number(event.elapsedMs) / 1000))}s`, kind: 'info' };
      case 'diagnostics': {
        const count = Array.isArray(event.diagnostics) ? event.diagnostics.length : 0;
        const first = count ? event.diagnostics[0] : null;
        return { text: `diagnostik ${event.file || ''}${count ? `: ${count}${first?.message ? ` · ${one(first.message, 100)}` : ''}` : `: ${one(event.message || 'ok')}`}`, kind: event.ok === false ? 'warn' : 'info' };
      }
      case 'skill_created':
      case 'skill_updated':
      case 'skill_installed':
        return { text: `skill ${event.type.split('_').pop()}: ${one(event.name || event.skill || '')}`, kind: 'ok' };
      case 'ci_wait':
        return { text: `CI waiting: ${one(event.message || event.status || '')}`, kind: 'info' };
      case 'ci_failure':
        return { text: `CI failed: ${one(event.message || event.status || '')}`, kind: 'error' };
      default:
        return null;
    }
  }

  runThinking(args) {
    const value = String(args || '').trim().toLowerCase();
    if (!value || value === 'menu') {
      return this.openActions('Thinking', [
        { label: 'Show', description: 'show the thinking block', action: 'open-command', value: 'thinking', args: 'on' },
        { label: 'Sembunyikan', description: 'sembunyikan blok thinking', action: 'open-command', value: 'thinking', args: 'off' },
        { label: 'Toggle', description: 'toggle the current state', action: 'open-command', value: 'thinking', args: 'toggle' },
      ]);
    }
    if (value === 'on' || value === 'show') this.showThinking = true;
    else if (value === 'off' || value === 'hide') this.showThinking = false;
    else this.showThinking = !this.showThinking;
    this.state.showThinking = this.showThinking;
    this.showToast(this.showThinking ? 'Thinking shown' : 'Thinking hidden', 'info', 2500);
    this.render();
  }

  formatToolArgs(args) {
    if (!args || typeof args !== 'object') return String(args || '').slice(0, 360);
    let text;
    try {
      text = JSON.stringify(args, (key, value) => (
        typeof value === 'string' && value.length > 20000 ? `${value.slice(0, 20000)}…` : value
      ));
    } catch {
      text = String(args);
    }
    return text.length > 360 ? `${text.slice(0, 359)}…` : text;
  }

  handleAgentEvent(event) {
    if (!event || !event.type) return;
    if (event.type === 'assistant_reset') {
      if (this.assistantMessage && this.assistantMessage.streaming) {
        const draft = String(this.assistantMessage.content || '').trim();
        if (draft) {
          this.addMessage({
            role: 'thinking',
            content: draft,
            streaming: false,
            draft: true,
            durationMs: Math.max(0, Date.now() - (this.turnStartedAt || Date.now())),
          });
        }
        this.assistantMessage.content = '';
        this.promptLeakBlocked = false;
        this.promptLeakDetector = createStreamingLeakDetector();
        this.dirty = true;
      }
      return;
    }
    if (event.type === 'model_wait') {
      this.state.busyLabel = `menunggu model · ${Math.max(1, Math.round(Number(event.elapsedMs) / 1000))}s`;
      this.dirty = true;
      return;
    }
    if (INTERNAL_EVENT_TYPES.has(event.type)) {
      const line = this.internalEventLine(event);
      if (line) this.pushActivity(line.text, line.kind);
      if (this.traceId) {
        try { require('../agent/trace').append(this.traceId, event); } catch {}
      }
      this.dirty = true;
      return;
    }
    if (event.type === 'start') {
      this.thinkingMessage = null;
      this.thinkingStartedAt = 0;
      this.activityMessage = null;
      this.state.busyLabel = event.direct ? 'menjawab langsung' : 'menyiapkan langkah';
    } else if (event.type === 'thinking' || event.type === 'thought') {
      const thought = stripSystemPromptLeak(String(event.text || '').trim());
      if (thought) {
        this.updateThinking(thought);
        this.state.busyLabel = truncateAnsi(thought.replace(/\s+/g, ' '), 72);
        if (event.done) this.finishThinking();
      }
    } else if (event.type === 'plan') {
      const phases = Array.isArray(event.plan?.phases) ? event.plan.phases : [];
      this.planSteps = phases.length
        ? phases.map((phase) => String(phase.label || phase.id || '').trim()).filter(Boolean)
        : (Array.isArray(event.steps) ? event.steps : []);
      this.plan = this.planSteps;
      const lines = phases.length
        ? phases.map((phase, index) => {
          const label = String(phase.label || phase.id || '').trim();
          const detail = String(phase.detail || '').trim();
          return `${index + 1}. ${label}${detail ? ` — ${detail}` : ''}`;
        })
        : this.plan.map((step, index) => `${index + 1}. ${step}`);
      this.addMessage({
        role: 'plan',
        content: stripSystemPromptLeak(lines.join('\n')),
      });
    } else if (event.type === 'tool_start') {
      this.finishThinking();
      const message = this.addMessage({
        role: 'tool',
        name: event.tool,
        content: this.formatToolArgs(event.args),
        toolArgs: event.args && typeof event.args === 'object' ? event.args : {},
        toolId: event.id,
        toolStatus: 'running',
        startedAt: Date.now(),
        result: '',
      });
      this.toolMessages.set(event.id, message);
      this.state.busyLabel = `menjalankan ${event.tool}`;
    } else if (event.type === 'tool_output') {
      const message = this.toolMessages.get(event.id);
      if (message) {
        const chunk = String(event.chunk || '');
        if (chunk) {
          message.result = `${message.result || ''}${chunk}`;
          if (message.result.length > 20000) message.result = message.result.slice(-20000);
          message.toolStatus = 'running';
          message.toolStream = event.stream || 'stdout';
          this.state.busyLabel = `output ${event.tool || 'tool'} · ${message.result.length} char`;
        }
      }
      this.dirty = true;
    } else if (event.type === 'tool_result') {
      const message = this.toolMessages.get(event.id);
      if (message) {
        message.toolStatus = event.ok ? 'done' : 'failed';
        message.durationMs = event.durationMs || 0;
        const result = String(event.result || '');
        if (result) {
          message.result = result.length > MAX_TOOL_RESULT_CHARS
            ? `${result.slice(0, MAX_TOOL_RESULT_CHARS)}\n… output dipotong`
            : result;
        }
        message.toolArgs = event.args && typeof event.args === 'object' ? event.args : message.toolArgs;
        message.content = this.formatToolArgs(event.args);
      }
      this.state.busyLabel = event.ok ? `completed ${event.tool}` : `failed ${event.tool}`;
    } else if (event.type === 'parallel_start') {
      const tasks = Array.isArray(event.tasks) ? event.tasks : [];
      this.pushActivity(`parallel ${tasks.length} subagent`, 'info');
      this.showToast(`Parallel: ${tasks.length} subagent`, 'info', 3000);
      this.state.busyLabel = `parallel ${tasks.length} subagent`;
    } else if (event.type === 'parallel_done') {
      const results = Array.isArray(event.results) ? event.results : [];
      this.pushActivity(`parallel completed: ${results.filter((item) => item.ok).length}/${results.length}`, 'ok');
      this.showToast(`Parallel completed: ${results.filter((item) => item.ok).length}/${results.length}`, 'success', 3500);
    } else if (event.type === 'todo') {
      this.todos = Array.isArray(event.todos) ? event.todos : [];
      this.refreshStatus();
    } else if (event.type === 'background_review') {
      const memory = Number(event.memory) || 0;
      const skills = Number(event.skills) || 0;
      const summary = event.staged
        ? `review waiting for approval (${event.id})`
        : `review: ${memory} memory · ${skills} skill`;
      this.addMessage({ role: 'system', content: `🧠 ${summary}` });
      this.showToast(summary, 'info', 4000);
    } else if (event.type === 'goal_continue') {
      this.addMessage({ role: 'system', content: `goal turn ${event.round}: ${event.reason || 'melanjutkan'}` });
      this.state.busyLabel = `goal turn ${event.round}`;
    } else if (event.type === 'loop_tick') {
      this.pushActivity(`loop tick ${event.tick}`, 'info');
      this.showToast(`loop tick ${event.tick}`, 'info', 3000);
    } else if (event.type === 'loop_result') {
      this.pushActivity(`loop tick ${event.tick}: ${event.ok ? 'ok' : 'failed'}`, event.ok ? 'ok' : 'warn');
      this.showToast(`Loop tick ${event.tick}: ${event.ok ? 'ok' : 'failed'}`, event.ok ? 'success' : 'warn', 3500);
    } else if (event.type === 'budget_stop') {
      const summary = event.budget
        ? `token=${event.budget.tokens}/${event.budget.maxTokens || '-'} command=${event.budget.commands}/${event.budget.maxCommands || '-'} time=${Math.round((event.budget.elapsedMs || 0) / 1000)}s`
        : '';
      this.addMessage({ role: 'system', content: `Budget berhenti: ${event.reason || 'batas tercapai'}${summary ? `\n${summary}` : ''}` });
      this.showToast(`Budget: ${event.reason || 'batas tercapai'}`, 'warn', 5000);
    }
    if (this.traceId) {
      try { require('../agent/trace').append(this.traceId, event); } catch {}
    }
    this.dirty = true;
  }

  reviewDiff(request) {
    const diff = request.diff;
    const selected = diff.hunks.map((hunk) => hunk.index);
    const message = this.addMessage({
      role: 'diff',
      name: request.display,
      content: diff.text,
      summary: `${diff.added} added · ${diff.removed} deleted`,
      diff,
      approval: { status: this.autoApprove ? 'approved' : 'pending', selected, index: 0 },
    });
    if (this.autoApprove) return Promise.resolve({ approved: true, hunks: selected });
    this.waitingForUser = true;
    this.state.busyLabel = `waiting for approval ${request.display}`;
    return new Promise((resolve) => {
      this.pendingApproval = { kind: 'diff', request, message, resolve, actionIndex: 0 };
      this.state.approvalDock = this.pendingApproval;
      this.diffRequest = request;
      this.diffSelected = new Set(selected);
      this.diffIndex = 0;
      this.dirty = true;
      this.render();
    });
  }

  moveApprovalAction(pending, delta) {
    const actions = getApprovalActions(pending);
    if (!actions.length) return;
    const current = Number.isInteger(pending.actionIndex) ? pending.actionIndex : 0;
    pending.actionIndex = (current + delta + actions.length) % actions.length;
    this.dirty = true;
    this.render();
  }

  runApprovalAction(pending) {
    const actions = getApprovalActions(pending);
    const action = actions[pending.actionIndex || 0] || actions[0];
    if (!action) return;
    if (action.id === 'approve') {
      this.finishPendingApproval(true);
      return;
    }
    if (action.id === 'always') {
      this.finishPendingApproval(true, { always: true });
      return;
    }
    if (action.id === 'reject') {
      this.finishPendingApproval(false);
      return;
    }
    if (action.id === 'all') {
      const approval = pending.message?.approval;
      const hunks = pending.request?.diff?.hunks || [];
      if (approval) {
        approval.selected = hunks.map((hunk) => hunk.index);
        this.diffSelected = new Set(approval.selected);
        this.dirty = true;
        this.render();
      }
      return;
    }
    if (action.id === 'apply') {
      const selected = pending.message?.approval?.selected || [];
      if (!selected.length) {
        this.showToast('Select at least one hunk or choose Reject', 'warn');
        return;
      }
      this.finishPendingApproval(true);
    }
  }

  handlePendingApprovalData(data) {
    const pending = this.pendingApproval;
    if (!pending) return;
    const key = String(overlayKeys(data)[0] || '').toLowerCase();
    if (!Number.isInteger(pending.actionIndex)) pending.actionIndex = 0;
    if (key === 'page-up' || key === 'page-down') {
      this.scrollBy(key === 'page-up' ? 10 : -10);
      this.render();
      return;
    }

    const diff = pending.kind === 'diff';
    const actionKeys = diff
      ? new Set(['left', 'right', 'tab', 'shift-tab'])
      : new Set(['up', 'down', 'left', 'right', 'tab', 'shift-tab']);
    if (actionKeys.has(key)) {
      this.moveApprovalAction(pending, key === 'up' || key === 'left' || key === 'shift-tab' ? -1 : 1);
      return;
    }

    if (pending.kind === 'plan') {
      if (key === 'char:a' || key === 'enter') this.runApprovalAction(pending);
      else if (key === 'char:r' || key === 'escape' || key === 'ctrl-c') this.finishPendingApproval(false);
      return;
    }

    if (pending.kind === 'approval') {
      if (key === 'char:y') this.finishPendingApproval(true);
      else if (key === 'char:a' && pending.request?.risk !== 'outside') this.finishPendingApproval(true, { always: true });
      else if (key === 'char:n' || key === 'escape' || key === 'ctrl-c') this.finishPendingApproval(false);
      else if (key === 'enter') this.runApprovalAction(pending);
      return;
    }

    const approval = pending.message?.approval;
    if (!approval) return;
    const hunks = pending.request?.diff?.hunks || [];
    if (key === 'up') approval.index = Math.max(0, approval.index - 1);
    else if (key === 'down') approval.index = Math.min(Math.max(0, hunks.length - 1), approval.index + 1);
    else if (key === 'char: ') {
      if (approval.selected.includes(approval.index)) {
        approval.selected = approval.selected.filter((index) => index !== approval.index);
      } else {
        approval.selected = [...approval.selected, approval.index].sort((a, b) => a - b);
      }
    } else if (key === 'char:a') {
      approval.selected = hunks.map((hunk) => hunk.index);
    } else if (key === 'char:r' || key === 'escape' || key === 'ctrl-c') {
      this.finishPendingApproval(false);
      return;
    } else if (key === 'enter') {
      this.runApprovalAction(pending);
      return;
    } else {
      return;
    }
    this.diffSelected = new Set(approval.selected);
    this.diffIndex = approval.index;
    this.dirty = true;
    this.render();
  }

  finishPendingApproval(approved, options = {}) {
    const pending = this.pendingApproval;
    if (!pending) return;
    this.pendingApproval = null;
    this.waitingForUser = false;
    this.state.approvalDock = null;
    if (pending.message?.approval) {
      pending.message.approval.status = approved ? 'approved' : 'denied';
    }
    if (pending.kind === 'plan') {
      this.pendingPlan = null;
      this.dirty = true;
      this.render();
      if (approved) {
        this.runAgent(pending.pending.task, { planApproved: true, plan: pending.pending.steps, recordUser: false })
          .catch((err) => this.handleError(err));
      } else {
        this.showToast('Rencana rejected', 'info');
      }
      return;
    }
    if (approved && options.always) {
      this.approvalMode = 'auto';
      this.autoApprove = true;
      this.fullAccess = false;
      this.state.approvalMode = 'auto';
      this.state.fullAccess = false;
      this.refreshStatus();
    }
    const selected = pending.message?.approval?.selected || [];
    const value = approved
      ? pending.kind === 'diff'
        ? { approved: true, hunks: selected }
        : { approved: true, always: Boolean(options.always) }
      : { approved: false, reason: 'rejected user.' };
    this.dirty = true;
    this.render();
    if (pending.remoteId) {
      require('../agent/remote_approval').resolve(pending.remoteId, approved, {
        always: Boolean(options.always),
        by: 'tui',
        reason: approved ? '' : 'rejected user',
      });
    }
    if (pending.resolve) pending.resolve(value);
  }

  handleDiffData(data) {
    return this.handlePendingApprovalData(data);
  }

  openPlanReview(pending) {
    this.pendingPlan = pending;
    const message = this.addMessage({
      role: 'plan-review',
      name: 'Rencana execute',
      content: pending.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
      steps: pending.steps,
      approval: { status: 'pending' },
    });
    this.pendingApproval = { kind: 'plan', pending, message, resolve: null, actionIndex: 0 };
    this.state.approvalDock = this.pendingApproval;
    this.dirty = true;
    this.render();
  }

  handlePlanReviewData(data) {
    return this.handlePendingApprovalData(data);
  }

  async runImage(args) {
    if (this.busy) return this.showToast('Wait for the running task to finish', 'warn');
    const value = String(args || '').trim();
    if (!value) return this.showToast('Pakai /image <path> [prompt]', 'warn');
    const split = value.indexOf(' ');
    const file = (split < 0 ? value : value.slice(0, split)).replace(/^['"]|['"]$/g, '');
    const prompt = split < 0 ? '' : value.slice(split + 1).trim();
    if (!file) return this.showToast('invalid image path', 'warn');
    let target;
    try {
      target = features.resolvePath(file, this.pathOptions());
    } catch (err) {
      return this.showToast(err.message, 'error');
    }
    this.addMessage({ role: 'user', content: `/image ${file}${prompt ? ` ${prompt}` : ''}` });
    await this.withBusy('menganalisis image', async () => {
      try {
        const result = await require('../agent/vision').analyze(target, prompt || undefined);
        this.addMessage({ role: 'assistant', content: require('../agent/vision').format(result) });
      } catch (err) {
        this.addMessage({ role: 'error', content: `vision failed: ${err.message}` });
      }
    });
  }

  shareTrace() {
    if (!this.traceId) return this.showToast('No trace to share yet', 'warn');
    const base = process.env.EXELYN_PUBLIC_URL || `http://127.0.0.1:${process.env.EXELYN_SERVER_PORT || 4096}`;
    const url = `${base.replace(/\/$/, '')}/share/${this.traceId}`;
    this.addMessage({ role: 'system', content: `Trace: ${this.traceId}\nShare: ${url}\nRun \`exelyn serve\` to activate the URL.` });
    this.render();
  }

  openTracePicker(command, action = '') {
    const items = require('../agent/trace').list(30);
    if (!items.length) return this.openBody('Trace', 'Belum ada trace.');
    this.openItems(`Select a trace · ${command}`, items.map((item) => ({
      label: item.id,
      description: `${item.size} byte · ${new Date(item.updatedAt).toLocaleString('id-ID')}`,
      action: 'open-command',
      value: command,
      args: `${action ? `${action} ` : ''}${item.id}`,
    })), '↑↓ select · ⏎ open · esc close');
  }

  showTrace(args) {
    const id = String(args || '').trim() || this.traceId;
    if (!id) return this.openTracePicker('trace');
    const events = require('../agent/trace').read(id, 200);
    this.addMessage({ role: 'system', content: `trace ${id}\n${events.map((event) => `${event.type} ${event.tool || ''}`).join('\n')}` });
    this.render();
  }

  runReplay(args = '') {
    const replay = require('../agent/replay');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    let id = parts.shift() || this.traceId;
    if (!id) return this.openTracePicker('replay');
    let step = null;
    const action = parts[0] || '';
    if (action === 'step' || action === 'fork') {
      parts.shift();
      step = Number(parts.shift());
    } else {
      const value = parts.find((item) => item.startsWith('--step='));
      if (value) step = Number(value.slice(7));
    }
    if (action === 'fork') {
      const result = replay.fork(id, { step });
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.addMessage({ role: 'system', content: `fork job created: ${result.job.id}\nFrom ${id} step ${result.step ?? '-'} · run /delegate run ${result.job.id}` });
      return this.render();
    }
    if (action === 'digest') {
      const digest = replay.digest(id);
      if (!digest.ok) return this.showToast(digest.error, 'warn');
      const lines = [
        `id       ${digest.id}`,
        `events   ${digest.total} · steps ${digest.steps}`,
        `chain    ${digest.verify?.ok ? 'valid' : `BROKEN: ${digest.verify?.error || 'unknown'}`}`,
        `start    ${digest.start || '-'}`,
        `final    ${digest.final || '-'}`,
        `tools    ${(digest.tools || []).join(', ') || '-'}`,
        `files    ${(digest.files || []).join(', ') || '-'}`,
        `errors   ${digest.errors || 0}`,
      ];
      return this.openBody(`Event digest · ${id}`, lines.map((line) => c.text(line)), 'esc close');
    }
    const data = step == null ? replay.inspect(id) : replay.at(id, step);
    if (!data.ok) return this.showToast(data.error, 'warn');
    return this.openBody(`Replay · ${id}${step == null ? '' : ` · step ${step}`}`, replay.format(data).split('\n').map((line) => c.text(line)), 'esc close · /replay <id> fork <step>');
  }

  runEvalTrace(args = '') {
    const id = String(args || '').trim() || this.traceId;
    if (!id) return this.openTracePicker('eval');
    const result = require('../agent/eval').summarize(id);
    return this.openBody(`Eval · ${id}`, require('../agent/eval').format(result).split('\n').map((line) => c.text(line)), 'esc close');
  }

  async runServe(args = '') {
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'menu';
    if (action === 'menu') {
      return this.openActions('remote server', [
        { label: 'Status', description: 'view server status', action: 'open-command', value: 'serve', args: 'status' },
        { label: 'Start', description: 'start the remote server', action: 'open-command', value: 'serve', args: 'start' },
        { label: 'Stop', description: 'hentikan server remote', action: 'open-command', value: 'serve', args: 'stop' },
      ]);
    }
    if (action === 'stop') {
      if (!this.remoteServer) return this.showToast('remote server is not running', 'warn');
      await new Promise((resolve) => this.remoteServer.close(resolve));
      this.remoteServer = null;
      this.remoteInfo = null;
      this.refreshStatus();
      return this.showToast('Server remote dihentikan', 'success');
    }
    if (action === 'status') {
      if (!this.remoteInfo) return this.openBody('remote server', 'Not running.\n\n/serve start [--port 4096]', 'esc close');
      return this.openBody('remote server', [
        `URL    http://${this.remoteInfo.host}:${this.remoteInfo.port}`,
        `token  ${process.env.EXELYN_SERVER_TOKEN ? 'enabled' : 'disabled'}`,
        '',
        'Endpoint: POST /api/daemon/sessions · GET /api/daemon/sessions/:id',
        'Mobile/desktop: /attach <session-id> <URL>',
      ].join('\n'), 'esc close');
    }
    if (action !== 'start') return this.showToast('Pakai: /serve start|stop|status [--port N]', 'warn');
    if (this.remoteServer) return this.showToast('remote server is already running', 'warn');
    const portFlag = parts.indexOf('--port');
    const port = Number(portFlag >= 0 ? parts[portFlag + 1] : process.env.EXELYN_SERVER_PORT || 4096) || 4096;
    const host = process.env.EXELYN_SERVER_HOST || '127.0.0.1';
    const info = await require('../server/remote').createServer({ port, host });
    this.remoteServer = info.server;
    this.remoteInfo = info;
    this.refreshStatus();
    this.showToast(`remote server active in http://${info.host}:${info.port}`, 'success', 5000);
    this.render();
  }

  openChannels() {
    const channels = require('../agent/channels');
    const body = ['discord', 'slack', 'telegram'].map((name) => `${name}: ${channels.webhook(name) ? 'configured' : 'not configured'}`).join('\n');
    this.addMessage({ role: 'system', content: `channel\n${body}` });
    this.render();
  }

  openScheduleJobMenu(job) {
    if (!job) return this.showToast('Schedule not found', 'warn');
    this.openItems(`schedule · ${job.scheduleText}`, [
      { label: 'View history', description: job.id, action: 'open-command', value: 'schedule', args: `history ${job.id}` },
      { label: 'Pause', description: 'hentikan temporary', action: 'open-command', value: 'schedule', args: `pause ${job.id}` },
      { label: 'Resume', description: 'lanjutkan schedule', action: 'open-command', value: 'schedule', args: `resume ${job.id}` },
      { label: 'Delete', description: 'delete schedule', action: 'open-command', value: 'schedule', args: `remove ${job.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openSchedulePicker(action) {
    const jobs = require('../agent/scheduler').list();
    if (!jobs.length) return this.openBody('Jadwal', 'Belum ada jadwal. Pakai /schedule add <waktu> | <task>.');
    this.openItems(`Select a schedule · ${action}`, jobs.map((job) => ({
      label: job.scheduleText,
      description: `${job.id} · ${job.task}`,
      action: 'open-command',
      value: 'schedule',
      args: `${action} ${job.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openScheduleMenu() {
    const jobs = require('../agent/scheduler').list();
    this.openItems('Jadwal', [
      { label: 'add schedule', description: 'natural language, e.g. every Monday 09:00', action: 'prefill', value: '/schedule add ' },
      ...jobs.map((job) => ({
        label: job.scheduleText,
        description: `${job.id} · ${job.task}`,
        action: 'open-command',
        value: 'schedule',
        args: `job ${job.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runSchedule(args) {
    const value = String(args || '').trim();
    const scheduler = require('../agent/scheduler');
    if (!value || value === 'menu') return this.openScheduleMenu();
    if (value === 'list') {
      const jobs = scheduler.list();
      const body = jobs.length
        ? jobs.map((job) => `${job.id} · ${job.scheduleText} · next ${new Date(job.nextRun).toISOString()} · ${job.task}`).join('\n')
        : 'No schedules yet.';
      this.addMessage({ role: 'system', content: `Schedules\n${body}\n\nAdd: /schedule add every Monday 09:00 | check repo · pause/resume/history <id>` });
      this.render();
      return;
    }
    const jobAction = value.match(/^job\s+(\S+)/);
    if (jobAction) {
      return this.openScheduleJobMenu(scheduler.list().find((job) => job.id === jobAction[1]));
    }
    if (value.startsWith('remove ')) {
      const removed = scheduler.remove(value.slice(7).trim());
      this.showToast(removed ? 'Schedule deleted' : 'Schedule not found', removed ? 'success' : 'warn');
      return;
    }
    if (/^(pause|resume|history|remove)$/.test(value)) return this.openSchedulePicker(value);
    const action = value.match(/^(pause|resume|history)\s+(\S+)/);
    if (action) {
      const id = action[2];
      if (action[1] === 'history') {
        const items = scheduler.history(id);
        return this.openBody('Riwayest schedule', items.length
          ? items.map((item) => `${new Date(item.at).toLocaleString('id-ID')} · ${item.ok ? 'ok' : 'failed'} · ${item.output}`)
          : [c.faint('No history yet.')]);
      }
      const result = scheduler[action[1]](id);
      this.showToast(result.ok ? `schedule ${action[1]}: ${id}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (value.startsWith('add ')) {
      const rest = value.slice(4).trim();
      const split = rest.indexOf('|');
      if (split < 0) return this.showToast('format: /schedule add <time> | <task>', 'warn');
      const when = rest.slice(0, split).trim();
      let task = rest.slice(split + 1).trim();
      let channel = '';
      const channelMatch = task.match(/\s+#(discord|slack|telegram)\s*$/i);
      if (channelMatch) { channel = channelMatch[1].toLowerCase(); task = task.slice(0, channelMatch.index).trim(); }
      let job;
      try {
        job = scheduler.add(when, task, { channel });
      } catch (err) {
        return this.showToast(`Schedule failed: ${err.message}`, 'warn');
      }
      this.addMessage({ role: 'system', content: `schedule created: ${job.id} · ${job.scheduleText} · next ${new Date(job.nextRun).toISOString()}` });
      this.render();
      return;
    }
    this.showToast('Pakai /schedule [add <time> | <task> | remove|pause|resume|history <id>]', 'warn');
  }

  openAgents() {
    const list = require('../agent/agents').list();
    if (!list.length) return this.openBody('custom agents', 'No custom agents yet. Create a file in .exelyn/agents/<name>.md');
    this.openItems('custom agents', list.map((agent) => ({
      label: `@${agent.name}`,
      description: `${agent.description || ''}${agent.tools?.length ? ` · tools: ${agent.tools.join(', ')}` : ''}`,
      action: 'prefill',
      value: `@${agent.name} `,
    })), '↑↓ select · ⏎ write task · esc close');
  }

  runPlanMode(args) {
    const value = String(args || '').trim().toLowerCase();
    if (!value || value === 'menu') {
      return this.openActions('plan mode', [
        { label: 'Enable', description: 'the agent only reads and drafts a plan', action: 'open-command', value: 'plan-mode', args: 'on' },
        { label: 'Disable', description: 'the agent may execute', action: 'open-command', value: 'plan-mode', args: 'off' },
        { label: 'Toggle', description: 'toggle the current state', action: 'open-command', value: 'plan-mode', args: 'toggle' },
      ]);
    }
    if (value === 'on' || value === 'off') this.planMode = value === 'on';
    else this.planMode = !this.planMode;
    this.state.planMode = this.planMode;
    this.refreshStatus();
    this.showToast(this.planMode ? 'plan mode active · the agent only reads and plans' : 'plan mode inactive', 'info', 3000);
  }

  runBudget(args = '') {
    const budget = require('../agent/budget');
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'status';
    if (action === 'reset') {
      this.budget = budget.fromEnv();
      if (this.turnBudget) this.turnBudget.reset();
      this.showToast('budget reset from the environment', 'success');
    } else if (action === 'set') {
      const next = { ...this.budget };
      for (const item of parts) {
        const [key, value] = item.split('=');
        const number = Number(value);
        if (!Number.isFinite(number) || number < 0) continue;
        if (key === 'tokens') next.maxTokens = number;
        if (key === 'cost') next.maxCost = number;
        if (key === 'ms') next.maxMs = number;
        if (key === 'commands') next.maxCommands = number;
        if (key === 'toolcalls' || key === 'tool_calls') next.maxToolCalls = number;
      }
      this.budget = next;
      this.showToast('budget turn berikutnyes diperbarui', 'success');
    }
    const current = this.turnBudget ? this.turnBudget.snapshot() : null;
    return this.openBody('budget governor', [
      `max tokens    ${this.budget.maxTokens || '∞'}`,
      `max cost      ${this.budget.maxCost || '∞'}`,
      `max time     ${this.budget.maxMs ? `${this.budget.maxMs}ms` : '∞'}`,
      `max command   ${this.budget.maxCommands || '∞'}`,
      `max tool-call ${this.budget.maxToolCalls || '∞'}`,
      '',
      current ? `turn active: token=${current.tokens} cost=${current.cost} command=${current.commands} tool=${current.toolCalls} elapsed=${current.elapsedMs}ms${current.stopped ? ` · STOP ${current.reason}` : ''}` : 'active turn: (none)',
      '',
      'Set: /budget set tokens=20000 cost=0.05 ms=300000 commands=10',
      'Env: EXELYN_BUDGET_TOKENS, EXELYN_BUDGET_COST, EXELYN_BUDGET_MS, EXELYN_BUDGET_COMMANDS, EXELYN_BUDGET_TOOL_CALLS',
    ].join('\n'), 'esc close');
  }

  async runTests(args = '') {
    const impact = require('../agent/impact_tests');
    const action = String(args).trim().split(/\s+/).filter(Boolean)[0] || 'menu';
    if (action === 'menu') {
      return this.openActions('Impact tests', [
        { label: 'Rencana test', description: 'view affected tests', action: 'open-command', value: 'tests', args: 'plan' },
        { label: 'Run tests', description: 'run impact tests', action: 'open-command', value: 'tests', args: 'run' },
        { label: 'result terakhir', description: 'view the latest result', action: 'open-command', value: 'tests', args: 'last' },
      ]);
    }
    if (action === 'run') {
      const result = await this.withBusy('menrun impact tests', () => impact.runAsync({ workspace: this.currentWorkspace() }));
      if (!result) return;
      this.addMessage({ role: 'system', content: impact.format(result) });
      this.showToast(result.pass ? `Impact test lulus · ${result.tests?.length || 0} file` : 'Impact test failed', result.pass ? 'success' : 'warn', 5000);
      return this.render();
    }
    if (action === 'last') {
      const result = impact.last();
      return this.openBody('Impact test terakhir', impact.format(result).split('\n'), 'esc close');
    }
    const plan = impact.plan({ workspace: this.currentWorkspace() });
    return this.openBody('Impact test plan', [
      `changed: ${(plan.changed || []).join(', ') || '-'}`,
      `tests: ${(plan.tests || []).join(', ') || '-'}`,
      `command: ${plan.command || '-'}`,
      `reason: ${plan.reason}`,
      '',
      'Run: /tests run',
    ].join('\n'), 'esc close');
  }

  openBlackboardTaskMenu(task) {
    if (!task) return this.showToast('Task not found', 'warn');
    this.openItems(`Blackboard · ${task.title}`, [
      { label: 'View details', description: task.id, action: 'open-command', value: 'blackboard', args: `show ${task.id}` },
      { label: 'Run', description: 'run worker', action: 'open-command', value: 'blackboard', args: `run ${task.id}` },
      { label: 'Approve', description: 'approve result', action: 'open-command', value: 'blackboard', args: `review ${task.id} approve` },
      { label: 'Reject', description: 'reject result', action: 'open-command', value: 'blackboard', args: `review ${task.id} reject` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openBlackboardPicker(action) {
    const tasks = require('../agent/blackboard').list({ limit: 50 });
    if (!tasks.length) return this.openBody('Blackboard', 'No tasks yet. Use /blackboard add <title> | <prompt>.');
    this.openItems(`Select a task · ${action}`, tasks.map((task) => ({
      label: task.title,
      description: `${task.id} · ${task.status}`,
      action: 'open-command',
      value: 'blackboard',
      args: `${action} ${task.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openBlackboardMenu() {
    const tasks = require('../agent/blackboard').list({ limit: 50 });
    this.openItems('Blackboard', [
      { label: 'add task', description: 'create a task with a contract', action: 'prefill', value: '/blackboard add ' },
      { label: 'Summary', description: 'view the status of every task', action: 'open-command', value: 'blackboard', args: 'summary' },
      ...tasks.map((task) => ({
        label: task.title,
        description: `${task.id} · ${task.status}`,
        action: 'open-command',
        value: 'blackboard',
        args: `card ${task.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  async runBlackboard(args = '') {
    const board = require('../agent/blackboard');
    const raw = String(args || '').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'menu';
    if (action === 'menu') return this.openBlackboardMenu();
    if (action === 'list') {
      return this.openBody('Blackboard', board.formatList(board.list({ limit: 50 })), 'esc close');
    }
    if (action === 'card') {
      return this.openBlackboardTaskMenu(board.get(parts[0]));
    }
    if (action === 'summary') {
      const summary = board.summary();
      return this.openBody('Blackboard summary', `total: ${summary.total}\n${Object.entries(summary.counts).map(([key, value]) => `${key}: ${value}`).join('\n') || '(empty)'}`, 'esc close');
    }
    if (action === 'add') {
      const value = parts.join(' ');
      const [title, prompt, accept] = value.split('|').map((item) => item.trim());
      if (!title) return this.showToast('Pakai: /blackboard add <judul> | <prompt> | <kriteria1;kriteria2>', 'warn');
      const result = board.create({
        title,
        prompt: prompt || title,
        contract: {
          goal: prompt || title,
          acceptance: accept ? accept.split(';').map((item) => item.trim()).filter(Boolean) : [],
        },
      });
      this.addMessage({ role: 'system', content: `Blackboard task created: ${result.task.id}\n${board.format(result.task)}` });
      return this.render();
    }
    const id = parts.shift();
    if (!id) return this.openBlackboardPicker(action);
    if (action === 'show') {
      const task = board.get(id);
      return this.openBody('Blackboard task', board.format(task).split('\n'), 'esc close');
    }
    if (action === 'run') {
      const result = await this.withBusy('menjalankan blackboard worker', () => board.run(id, {
        workspace: this.currentWorkspace(),
        model: this.session?.model,
        approvalMode: this.approvalMode,
        autoApprove: this.autoApprove,
        fullAccess: this.fullAccess,
        approve: (request) => this.requestApproval(request),
        onEvent: (event) => {
          if (this.turnId) this.handleAgentEvent(event);
        },
      }));
      if (!result) return;
      this.addMessage({ role: 'system', content: board.format(result.task || board.get(id)) });
      this.showToast(result.ok ? 'Task moved to review' : `Task failed: ${result.error || 'unknown'}`, result.ok ? 'success' : 'warn', 5000);
      return this.render();
    }
    if (action === 'review') {
      const decision = parts.shift() || 'approve';
      const note = parts.join(' ');
      const result = board.review(id, decision, note);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.addMessage({ role: 'system', content: `Blackboard ${id}: ${result.task.status}` });
      return this.render();
    }
    if (!action || action === 'menu') return this.openBlackboardMenu();
    return this.showToast(`unknown blackboard action: ${action}`, 'warn');
  }

  openBenchmarkRunMenu(run) {
    if (!run) return this.showToast('Benchmark not found', 'warn');
    this.openItems(`Benchmark · ${run.id}`, [
      { label: 'View results', description: `pass=${run.summary?.passRate ?? '-'}`, action: 'open-command', value: 'benchmark', args: `show ${run.id}` },
      { label: 'Bandingkan', description: 'choose a comparison baseline', action: 'open-command', value: 'benchmark', args: `compare ${run.id}` },
      { label: 'Set baseline', description: 'save as baseline', action: 'open-command', value: 'benchmark', args: `baseline ${run.id}` },
      { label: 'Gate', description: 'test against the baseline', action: 'open-command', value: 'benchmark', args: `gate ${run.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openBenchmarkPicker(action) {
    const benchmark = require('../agent/benchmark');
    const runs = benchmark.list(20);
    if (!runs.length) return this.openBody('Benchmark', 'No benchmarks yet.');
    this.openItems(`Select a benchmark · ${action}`, runs.map((run) => ({
      label: run.id,
      description: `pass=${run.summary?.passRate ?? '-'} avg=${run.summary?.avgMs ?? '-'}ms`,
      action: 'open-command',
      value: 'benchmark',
      args: `${action} ${run.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openBenchmarkMenu() {
    const benchmark = require('../agent/benchmark');
    const runs = benchmark.list(20);
    this.openItems('Benchmark', [
      { label: 'Run benchmark', description: 'measure latency and pass rate', action: 'open-command', value: 'benchmark', args: 'run' },
      { label: 'List run', description: 'view all results', action: 'open-command', value: 'benchmark', args: 'list' },
      ...runs.map((run) => ({
        label: run.id,
        description: `pass=${run.summary?.passRate ?? '-'} avg=${run.summary?.avgMs ?? '-'}ms`,
        action: 'open-command',
        value: 'benchmark',
        args: `item ${run.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  async runBenchmark(args = '') {
    const benchmark = require('../agent/benchmark');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'menu';
    if (action === 'menu') return this.openBenchmarkMenu();
    if (action === 'item') return this.openBenchmarkRunMenu(benchmark.load(parts[0]));
    if (action === 'run') {
      const result = await this.withBusy('menjalankan benchmark', () => benchmark.run({ workspace: this.currentWorkspace(), model: this.session?.model }));
      if (!result) return;
      this.addMessage({ role: 'system', content: benchmark.format(result) });
      this.showToast(result.ok ? 'Benchmark completed' : 'Benchmark failed', result.ok ? 'success' : 'warn', 5000);
      return this.render();
    }
    if (action === 'list') {
      const runs = benchmark.list(20);
      return this.openBody('Benchmark runs', runs.length ? runs.map((run) => `${run.id} · pass=${run.summary?.passRate ?? '-'} avg=${run.summary?.avgMs ?? '-'}ms`).join('\n') : 'No benchmarks yet.', 'esc close');
    }
    if (action === 'show') {
      if (!parts[0]) return this.openBenchmarkPicker('show');
      const run = benchmark.load(parts[0]);
      return this.openBody('Benchmark', benchmark.format(run).split('\n'), 'esc close');
    }
    if (action === 'compare') {
      if (!parts[0]) return this.openBenchmarkPicker('compare');
      const first = parts[0];
      if (!parts[1]) {
        const runs = benchmark.list(20).filter((run) => run.id !== first);
        return this.openItems('Select a comparison', runs.map((run) => ({
          label: run.id,
          description: `pass=${run.summary?.passRate ?? '-'}`,
          action: 'open-command',
          value: 'benchmark',
          args: `compare ${first} ${run.id}`,
        })), '↑↓ select · ⏎ compare · esc close');
      }
      const result = benchmark.compare(benchmark.load(first), benchmark.load(parts[1]));
      return this.openBody('Benchmark compare', JSON.stringify(result, null, 2), 'esc close');
    }
    if (action === 'baseline') {
      if (!parts[0]) return this.openBenchmarkPicker('baseline');
      const result = benchmark.saveBaseline(parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.showToast(`Baseline: ${result.id}`, 'success');
      return this.render();
    }
    if (action === 'gate') {
      if (!parts[0]) return this.openBenchmarkPicker('gate');
      const result = benchmark.gate({ current: parts[0] });
      return this.openBody('Benchmark gate', [
        `status: ${result.ok ? 'PASS' : 'FAIL'}`,
        `current: ${result.current || '-'} · baseline: ${result.baseline || '-'}`,
        ...(result.reasons || []).map((reason) => `- ${reason}`),
      ].join('\n'), 'esc close');
    }
    this.openBenchmarkMenu();
  }

  runMemory(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || '').toLowerCase();
    if (!action || action === 'menu') {
      return this.openActions('Memory', [
        { label: 'Summary', description: 'view memory status', action: 'open-command', value: 'memory', args: 'status' },
        { label: 'Doctor', description: 'diagnosa memory', action: 'open-command', value: 'memory', args: 'doctor' },
        { label: 'Backfill', description: 'fill provenance', action: 'open-command', value: 'memory', args: 'backfill' },
        { label: 'Prune', description: 'delete expired entries', action: 'open-command', value: 'memory', args: 'prune' },
        { label: 'Bundle export', description: 'ekspor memory', action: 'prefill', value: '/memory bundle export ' },
      ]);
    }
    if (action === 'status') return this.openBody('Memory', this.memoryBody());
    const provenance = require('../utils/memory_provenance');
    if (action === 'doctor' || action === 'provenance') {
      return this.openBody('memory doctor', provenance.format(provenance.doctor()).split('\n'), 'esc close');
    }
    if (action === 'backfill') {
      const result = provenance.backfill();
      this.addMessage({ role: 'system', content: `Provenance backfill: ${result.added} entri new, total ${result.total}.` });
      return this.render();
    }
    if (action === 'prune') {
      const result = provenance.prune({ expired: true, lowConfidence: args.includes('low') });
      this.addMessage({ role: 'system', content: `memory prune: ${result.removed} entri deleted.` });
      return this.render();
    }
    if (action === 'bundle') {
      const bundle = require('../agent/memory_bundle');
      const op = (parts.shift() || 'export').toLowerCase();
      const file = parts.shift() || '';
      if (!file) return this.showToast('Pakai: /memory bundle export|import|inspect <file>', 'warn');
      try {
        if (op === 'export') {
          const result = bundle.writeBundle(file, { includeSkills: !parts.includes('--no-skills') });
          this.addMessage({ role: 'system', content: `Bundle created: ${result.file} (${result.skills} skill, ${result.bytes} byte)` });
          return this.render();
        }
        if (op === 'inspect') {
          const result = bundle.inspect(file);
          return this.openBody('memory bundle', bundle.format({ ok: true, preview: result, file: result.file }).split('\n'), 'esc close');
        }
        if (op === 'import') {
          const result = bundle.importBundle(file, { apply: parts.includes('--apply'), merge: !parts.includes('--replace'), skills: !parts.includes('--no-skills') });
          return this.openBody('memory bundle', bundle.format(result).split('\n'), 'esc close');
        }
      } catch (err) {
        return this.showToast(`Bundle failed: ${err.message}`, 'error');
      }
      return this.showToast('Pakai: /memory bundle export|import|inspect <file>', 'warn');
    }
    return this.showToast('Pakai: /memory doctor|provenance|backfill|prune [low]|bundle export|import|inspect <file>', 'warn');
  }

  async runRemoteRun(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'submit').toLowerCase();
    const remote = require('../agent/remote_runner');
    const url = this.optionValue(parts, '--url');
    if (action === 'submit' || action === 'run') {
      const task = parts.filter((part) => part !== '--url' && part !== url).join(' ').trim();
      if (!task) return this.showToast('Pakai: /remote-run submit <task> [--url http://host:4096]', 'warn');
      return this.withBusy('mengirim task to remote', async () => {
        const started = await remote.submit(task, { url, workspace: this.currentWorkspace(), approvalMode: 'auto' });
        if (!started.ok) return this.addMessage({ role: 'error', content: `remote failed: ${started.error || 'unknown'}` });
        this.addMessage({ role: 'system', content: `Remote session: ${started.session.id} · ${started.url}` });
        const waited = await remote.wait(started.session.id, {
          url,
          onEvent: (event) => {
            if (event.type === 'tool_start') this.showToast(`remote: ${event.tool || 'tool'}`, 'info', 2000);
          },
        });
        this.addMessage({ role: waited.ok ? 'system' : 'error', content: remote.format(waited) });
      });
    }
    if (action === 'status' || action === 'wait') {
      const id = parts.shift();
      if (!id) return this.showToast(`Pakai: /remote-run ${action} <session-id>`, 'warn');
      if (action === 'status') {
        return this.withBusy('mengambil status remote', async () => {
          const result = await remote.status(id, { url });
          this.addMessage({ role: 'system', content: remote.format(result) });
        });
      }
      return this.withBusy('waiting for remote', async () => {
        const result = await remote.wait(id, { url });
        this.addMessage({ role: result.ok ? 'system' : 'error', content: remote.format(result) });
      });
    }
    if (action === 'cancel' || action === 'steer' || action === 'approve') {
      const id = parts.shift();
      if (!id) return this.showToast(`Use: /remote-run ${action} <session-id> [message]`, 'warn');
      const result = action === 'cancel'
        ? await remote.cancel(id, { url })
        : action === 'steer'
          ? await remote.steer(id, parts.join(' '), { url })
          : await remote.approve(id, parts.shift(), parts.shift() || 'approve', { url });
      return this.showToast(result?.ok === false ? `remote failed: ${result.error || 'unknown'}` : `remote ${action}: ${id}`, result?.ok === false ? 'warn' : 'success');
    }
    return this.showToast('Use: /remote-run [submit <task>|status <id>|wait <id>|cancel <id>|steer <id> <message>]', 'warn');
  }

  openRecallSessionPicker(action) {
    const list = sessions.listSessions();
    if (!list.length) return this.openBody('Recall', 'No sesi saved.');
    this.openItems(`Select sesi · ${action}`, list.map((entry) => ({
      label: entry.title || 'New session',
      description: `${entry.id} · ${entry.count || 0} messages`,
      action: 'open-command',
      value: 'recall',
      args: `${action} ${entry.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  runRecall(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts[0] || '').toLowerCase();
    const index = require('../agent/session_index');
    if (!action || action === 'menu') {
      return this.openActions('Recall', [
        { label: 'Search sessions', description: 'search titles and content', action: 'prefill', value: '/recall ' },
        { label: 'session digest', description: 'choose a session for a digest', action: 'open-command', value: 'recall', args: 'digest' },
        { label: 'Resume sesi', description: 'lanjutkan sesi old', action: 'open-command', value: 'recall', args: 'resume' },
      ]);
    }
    if ((action === 'digest' || action === 'resume') && !parts[1]) {
      return this.openRecallSessionPicker(action);
    }
    if (action === 'digest' || action === 'resume') {
      const id = parts[1];
      if (!id) return this.showToast(`Pakai: /recall ${action} <session-id>`, 'warn');
      if (action === 'resume') {
        const resumed = index.resumePrompt(id);
        if (!resumed.ok) return this.showToast(resumed.error, 'warn');
        this.addMessage({ role: 'system', content: index.formatDigest(resumed) });
        this.editor.setText(resumed.prompt);
        this.state.input = { text: resumed.prompt, cursor: resumed.prompt.length };
        this.dirty = true;
        this.showToast('Digest loaded into the input; press Enter to continue', 'success', 5000);
        return this.render();
      }
      return this.openBody('session digest', index.formatDigest(index.digest(id)).split('\n'), 'esc close');
    }
    const query = parts.join(' ');
    if (!query) return this.showToast('Pakai: /recall <query>|digest <id>|resume <id>', 'warn');
    const result = index.search(query, { limit: 12 });
    return this.openBody(`Recall · ${query}`, result.results.length
      ? result.results.flatMap((item) => [
        `${c.brand(item.title)} ${c.faint(`${item.sessionId} · ${item.role}`)}`,
        c.muted(item.snippet),
        '',
      ])
      : [c.faint('No matching sessions.')]);
  }

  runUndo(args = '') {
    if (this.busy) return this.showToast('Wait for the running task to finish', 'warn');
    const replay = require('../agent/replay');
    if (!String(args || '').trim() && !this.lastTurnId) {
      const turns = [...new Set(require('../agent/checkpoints').list(30).map((item) => item.turnId).filter(Boolean))];
      return this.openItems('Select turn · undo', [
        { label: 'turn terakhir', description: 'restore checkpoint terakhir', action: 'open-command', value: 'undo', args: 'last' },
        ...turns.map((turnId) => ({
          label: turnId,
          description: 'restore files from this turn',
          action: 'open-command',
          value: 'undo',
          args: turnId,
        })),
      ], '↑↓ select · ⏎ undo · esc close');
    }
    const key = String(args || '').trim() || this.lastTurnId || 'last';
    const result = replay.undo(key);
    if (!result.ok) return this.showToast(result.error, 'warn');
    this.lastUndo = result.redoId;
    this.addMessage({ role: 'system', content: `Undo ${result.turnId || key}: ${result.restored.length} file dipulihkan. /redo available.` });
    this.showToast(`Undo completed · ${result.restored.length} file`, 'success', 4000);
    this.refreshStatus();
  }

  runRedo() {
    if (this.busy) return this.showToast('Wait for the running task to finish', 'warn');
    const result = require('../agent/checkpoints').redoBatch(this.lastUndo || undefined);
    if (!result.ok) return this.showToast(result.error, 'warn');
    this.lastUndo = null;
    this.addMessage({ role: 'system', content: `Redo ${result.turnId || ''}: ${result.restored.length} file diterapkan repeat.` });
    this.showToast(`Redo completed · ${result.restored.length} file`, 'success', 4000);
    this.refreshStatus();
  }

  forkSession(index) {
    if (this.busy) return this.showToast('Wait for the running task to finish', 'warn');
    if (index == null || index === '') {
      const messages = this.session?.messages || [];
      if (!messages.length) return this.showToast('No messages to fork yet', 'warn');
      return this.openItems('fork from message', messages.map((message, position) => ({
        label: `${position + 1}. ${String(message.content || '').replace(/\s+/g, ' ').slice(0, 70)}`,
        description: message.role || 'user',
        action: 'open-command',
        value: 'fork',
        args: String(position + 1),
      })), '↑↓ select · ⏎ fork · esc close');
    }
    this.saveSession();
    const next = sessions.forkSession(this.session.id, index);
    if (!next) return this.showToast('session not found', 'error');
    this.session = next;
    this.state.session = next;
    this.state.messages = next.messages.slice();
    this.state.scroll = 0;
    this.refreshStatus();
    this.showToast(`fork created · ${next.messages.length} messages`, 'success');
  }

  runChanges() {
    const git = require('../agent/git_workflow');
    const info = git.changes({ workspace: this.workspace || process.cwd() });
    if (!info.ok) return this.showToast(info.error, 'warn');
    if (!info.total) return this.openBody('Changes', 'Working tree is clean. No changes.');
    const lines = [
      `branch  ${info.branch}`,
      `files   ${info.total}  ${' '}+${info.added} -${info.removed}`,
      '',
      ...info.files.map((file) => {
        const state = file.untracked ? 'untracked' : file.staged && file.unstaged ? 'staged+unstaged' : file.staged ? 'staged' : 'unstaged';
        return `${file.status.padEnd(3)} ${file.path}  ${file.untracked ? '' : `+${file.added} -${file.removed}`}  ${state}`;
      }),
      '',
      info.stat,
    ];
    return this.openBody('Changes', lines.join('\n'), 'esc close · /commit to commit');
  }

  runCommit(args = '') {
    const git = require('../agent/git_workflow');
    const all = !/--no-all\b/.test(args);
    const message = String(args).replace(/--no-all\b|--all\b/g, '').trim();
    if (!message) {
      this.showToast('Pakai: /commit [--all] <message>', 'warn', 5000);
      return;
    }
    const result = git.commit({ message, all, workspace: this.workspace || process.cwd() });
    if (!result.ok) {
      this.addMessage({ role: 'error', content: result.error });
      return this.render();
    }
    this.addMessage({ role: 'system', content: `commit ${result.hash}: ${result.message}` });
    this.showToast(`commit ${result.hash}`, 'success', 4000);
    this.refreshStatus();
    this.render();
  }

  async runPr(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts[0] || '').toLowerCase();
    const cwd = this.workspace || process.cwd();
    if (!action || action === 'menu') {
      return this.openActions('pull request', [
        { label: 'Create PR', description: 'draft PR from the current changes', action: 'open-command', value: 'pr', args: 'create' },
        { label: 'review PR', description: 'review number PR', action: 'prefill', value: '/pr review ' },
        { label: 'Fix PR', description: 'perbaiki PR sampai ready', action: 'prefill', value: '/pr fix ' },
      ]);
    }
    if (action === 'create') parts.shift();
    if (action === 'review' || action === 'fix') {
      const number = Number(parts[1]) || 0;
      const post = parts.includes('--post');
      const review = require('../agent/pr_review');
      if (action === 'review') {
        await this.withBusy('review pull request', async () => {
          const result = await review.review({ cwd, number, post });
          this.addMessage({ role: result.ok ? 'system' : 'error', content: review.format(result) });
          if (result.ok && !post) this.showToast('Add --post to publish the review', 'info', 5000);
        });
        return;
      }
      await this.withBusy('memperbaiki pull request', async () => {
        const result = await review.fix({
          cwd,
          number,
          fix: async ({ pr, review: inspected }) => {
            const prompt = [
              `Perbaiki pull request #${pr.number}: ${pr.title || ''}`,
              inspected ? review.format(inspected) : '',
              'Address the review findings, run the relevant tests, and do not commit or push. An external process will commit and push once the changes are ready.',
            ].filter(Boolean).join('\n\n');
            const fixed = await require('../orchestrator').run(prompt, {
              stream: false,
              approvalMode: 'auto',
              autoApprove: true,
              fullAccess: false,
              maxSteps: 24,
              workspace: cwd,
            });
            return { ok: fixed?.success !== false, output: fixed?.output || '', error: fixed?.error || null };
          },
        });
        this.addMessage({ role: result.ok ? 'system' : 'error', content: result.ok ? `PR #${result.pr?.number || ''} diperbarui.\n${result.push || ''}` : result.error || 'PR repair failed.' });
      });
      return;
    }
    const git = require('../agent/git_workflow');
    const draft = /(^|\s)--draft\b/.test(args);
    const title = String(args).replace(/(^|\s)--draft\b/g, '').replace(/^create\s+/, '').trim();
    const info = git.changes({ workspace: cwd });
    const body = info.ok && info.stat ? info.stat : 'Created by Exelyn Babu.';
    const result = git.createPr({ title, body, draft, workspace: cwd });
    if (!result.ok) {
      this.addMessage({ role: 'error', content: result.error });
      return this.render();
    }
    this.addMessage({ role: 'system', content: `PR dibuat: ${result.url}` });
    this.showToast('pull request created', 'success', 5000);
    this.render();
  }

  runInit(args = '') {
    const result = require('../agent/project_init').write(this.workspace || process.cwd(), {
      force: /(^|\s)--force\b/.test(args),
    });
    if (!result.ok) return this.showToast(result.error, 'warn', 5000);
    this.addMessage({ role: 'system', content: `AGENTS.md created: ${result.file}` });
    this.showToast('AGENTS.md ready', 'success', 4000);
    this.render();
  }

  runWorktree(args = '') {
    const worktree = require('../agent/worktree');
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'list';
    const cwd = this.workspace || process.cwd();
    if (action === 'new' || action === 'add') {
      const result = worktree.create(parts.join(' ') || undefined, { cwd });
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.addMessage({ role: 'system', content: `Worktree created: ${result.path}\nBranch: ${result.branch}\nPakai /worktree use ${result.name}` });
      this.showToast('Worktree created', 'success');
      return this.render();
    }
    if (action === 'use') {
      if (!parts.length) {
        const list = worktree.list({ cwd });
        return this.openItems('Select worktree', list.worktrees.map((item) => ({
          label: item.worktree,
          description: item.branch || '-',
          action: 'open-command',
          value: 'worktree',
          args: `use ${item.worktree.split(/[\\/]/).filter(Boolean).pop()}`,
        })), '↑↓ select · ⏎ use · esc close');
      }
      const name = parts.join(' ');
      const list = worktree.list({ cwd });
      const found = list.worktrees.find((item) => item.worktree && (item.worktree.endsWith(`/${name}`) || item.branch === name || item.branch === `refs/heads/${name}`));
      if (!found) return this.showToast('Worktree not found', 'warn');
      this.workspace = found.worktree;
      this.refreshStatus();
      this.showToast(`Workspace: ${this.workspace}`, 'success');
      return this.render();
    }
    if (action === 'remove' || action === 'rm') {
      if (!parts.length) {
        const list = worktree.list({ cwd });
        return this.openItems('Delete worktree', list.worktrees.map((item) => ({
          label: item.worktree,
          description: item.branch || '-',
          action: 'open-command',
          value: 'worktree',
          args: `remove ${item.worktree.split(/[\\/]/).filter(Boolean).pop()}`,
        })), '↑↓ select · ⏎ delete · esc close');
      }
      const result = worktree.remove(parts.join(' '), { cwd });
      if (!result.ok) return this.showToast(result.error, 'warn');
      if (this.workspace === result.path) this.workspace = null;
      this.showToast('Worktree deleted', 'success');
      return this.render();
    }
    if (action === 'off' || action === 'reset') {
      this.workspace = null;
      this.refreshStatus();
      this.showToast('back to workspace utama', 'success');
      return this.render();
    }
    const list = worktree.list({ cwd });
    if (!list.ok) return this.showToast(list.error, 'warn');
    if (!list.worktrees.length) return this.openBody('Worktrees', 'No worktree.');
    this.openItems('Worktrees', [
      { label: 'new worktree', description: 'create a worktree from the current branch', action: 'prefill', value: '/worktree new ' },
      { label: 'back to workspace utama', description: 'detach worktree active', action: 'open-command', value: 'worktree', args: 'off' },
      ...list.worktrees.map((item) => ({
        label: item.worktree,
        description: `${item.branch || '-'}${this.workspace === item.worktree ? ' · active' : ''}`,
        action: 'open-command',
        value: 'worktree',
        args: `use ${item.worktree.split(/[\\/]/).filter(Boolean).pop()}`,
      })),
    ], '↑↓ select · ⏎ use · esc close');
  }

  runOffline(args = '') {
    const offline = require('../agent/offline');
    const value = String(args).trim().toLowerCase();
    if (!value || value === 'menu') {
      return this.openActions('offline mode', [
        { label: 'Aktifkan', description: 'blokir tool network, pakai model lokal', action: 'open-command', value: 'offline', args: 'on' },
        { label: 'Disable', description: 'allow network and cloud providers', action: 'open-command', value: 'offline', args: 'off' },
        { label: 'Status', description: 'view offline status', action: 'open-command', value: 'offline', args: 'status' },
      ]);
    }
    if (value === 'on' || value === 'off') offline.setEnabled(value === 'on');
    this.refreshStatus();
    const status = offline.status();
    this.addMessage({
      role: 'system',
      content: `offline: ${status.enabled ? 'ON' : 'OFF'}\nProvider: ${status.provider}\nModel: ${status.model}${status.enabled ? '\nTool network diblokir.' : ''}`,
    });
    this.showToast(status.enabled ? 'Mode offline active' : 'Mode offline nonaktif', 'success');
    this.render();
  }

  runPolicy(args = '') {
    const policy = require('../agent/access_policy');
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'menu';
    const cwd = this.workspace || process.cwd();
    if (action === 'menu') {
      return this.openActions('policy engine', [
        { label: 'Status', description: 'view the active policy', action: 'open-command', value: 'policy', args: 'status' },
        { label: 'Audit', description: 'lihat audit terakhir', action: 'open-command', value: 'policy', args: 'audit' },
        { label: 'Init', description: 'create a new policy', action: 'open-command', value: 'policy', args: 'init' },
        { label: 'Check tool', description: 'test a tool and path', action: 'prefill', value: '/policy check ' },
      ]);
    }
    if (action === 'init') {
      const result = policy.init(cwd, { force: parts.includes('--force') });
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.showToast(`policy created: ${result.file}`, 'success');
      return this.render();
    }
    if (action === 'audit') {
      const entries = policy.recentAudit(cwd, 50);
      return this.openBody('policy audit', entries.length ? entries.map((item) => `${new Date(item.ts).toISOString()} ${item.decision} ${item.tool}${item.reason ? ` · ${item.reason}` : ''}`).join('\n') : 'No audit.', 'esc close');
    }
    if (action === 'check' && parts[0]) {
      const tool = parts.shift();
      const commandIndex = parts.indexOf('--cmd');
      const command = commandIndex === -1 ? '' : parts.slice(commandIndex + 1).join(' ');
      const path = commandIndex === -1 ? parts.join(' ') : parts.slice(0, commandIndex).join(' ');
      const result = policy.evaluate(tool, { path, command }, { workspace: cwd, risk: 'exec' });
      this.addMessage({ role: 'system', content: `policy ${tool}: ${result.decision}${result.reason ? ` · ${result.reason}` : ''}` });
      return this.render();
    }
    const status = policy.status(cwd);
    return this.openBody('policy engine', [
      `file      ${status.file}`,
      `default   ${status.default}`,
      `network   ${status.network ? 'allow' : 'deny'}`,
      `tools     deny=${(status.tools?.deny || []).join(', ') || '-'} ask=${(status.tools?.requireApproval || []).join(', ') || '-'}`,
      `commands  deny=${(status.commands?.deny || []).join(', ') || '-'} ask=${(status.commands?.requireApproval || []).join(', ') || '-'}`,
      `paths     allow=${(status.paths?.allow || []).join(', ') || '-'} deny=${(status.paths?.deny || []).join(', ') || '-'}`,
      `risk      deny=${(status.risk?.deny || []).join(', ') || '-'} ask=${(status.risk?.requireApproval || []).join(', ') || '-'}`,
      `audit     ${status.audit}`,
      '',
      '/policy init · /policy audit · /policy check run_command --cmd "npm test"',
    ].join('\n'), 'esc close');
  }

  openEvalsMenu() {
    const cases = require('../agent/eval_suite').list();
    this.openItems('trace evals', [
      { label: 'Eval list', description: 'view all regression cases', action: 'open-command', value: 'evals', args: 'list' },
      ...cases.map((item) => ({
        label: item.id,
        description: `${item.success ? 'ok' : 'fail'} · tools=${(item.tools || []).length}`,
        action: 'open-command',
        value: 'evals',
        args: `run ${item.id}`,
      })),
    ], '↑↓ select · ⏎ run · esc close');
  }

  async runEvals(args = '') {
    const suite = require('../agent/eval_suite');
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const action = parts.shift() || 'menu';
    if (action === 'menu') return this.openEvalsMenu();
    if (action === 'from') {
      const traceId = parts.shift();
      if (!traceId) return this.openTracePicker('evals', 'from');
      const result = suite.fromTrace(traceId);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.addMessage({ role: 'system', content: `Eval created: ${result.case.id}\nTool: ${result.case.tools.join(', ') || '-'}` });
      return this.render();
    }
    if (action === 'run') {
      const id = parts.shift();
      if (!id) {
        const cases = suite.list();
        if (!cases.length) return this.openBody('trace evals', 'No eval. Pakai /evals from <trace-id>.');
        return this.openItems('Select eval', cases.map((item) => ({
          label: item.id,
          description: `${item.success ? 'ok' : 'fail'} · tools=${(item.tools || []).length}`,
          action: 'open-command',
          value: 'evals',
          args: `run ${item.id}`,
        })), '↑↓ select · ⏎ run · esc close');
      }
      this.showToast('Menjalankan eval…', 'info', 3000);
      const result = await suite.run(id);
      this.addMessage({ role: 'system', content: suite.format(result) });
      return this.render();
    }
    if (action === 'list') {
      const cases = suite.list();
      return this.openBody('trace evals', cases.length
        ? cases.map((item) => `${item.id}  ${item.success ? 'ok' : 'fail'}  tools=${(item.tools || []).length}`).join('\n')
        : 'No eval. Pakai /evals from <trace-id>.', 'esc close');
    }
    this.openEvalsMenu();
  }

  async runAttach(args = '') {
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const id = parts.shift();
    const base = (parts.shift() || process.env.EXELYN_DAEMON_URL || 'http://127.0.0.1:4096').replace(/\/$/, '');
    if (!id) return this.showToast('Pakai: /attach <session-id> [URL]', 'warn');
    if (this.attachedSession) this.detachSession(false);
    const headers = process.env.EXELYN_SERVER_TOKEN ? { Authorization: `Bearer ${process.env.EXELYN_SERVER_TOKEN}` } : {};
    const fetchState = async () => {
      const response = await fetch(`${base}/api/daemon/sessions/${encodeURIComponent(id)}`, { headers });
      const state = await response.json();
      if (!response.ok) throw new Error(state.error || 'Session not found');
      return state;
    };
    try {
      const state = await fetchState();
      this.attachedSession = { id, base, headers, seen: 0 };
      this.addMessage({
        role: 'system',
        content: `Attach ${id} · ${state.status}\n${String(state.input || '').slice(0, 300)}${state.output ? `\n\n${String(state.output).slice(0, 1200)}` : ''}`,
      });
      this.state.status = { ...this.state.status, attached: id };
      const poll = async () => {
        if (!this.attachedSession || this.attachedSession.id !== id) return;
        try {
          const next = await fetchState();
          if (!this.attachedSession || this.attachedSession.id !== id) return;
          const events = next.events || [];
          const fresh = events.slice(this.attachedSession.seen);
          this.attachedSession.seen = events.length;
          for (const event of fresh) {
            const body = String(event.text || event.output || event.message || '').replace(/\s+/g, ' ').slice(0, 500);
            if (body) this.addMessage({ role: 'system', content: `[${event.type}${event.tool ? ` · ${event.tool}` : ''}] ${body}` });
          }
          this.state.status = { ...this.state.status, attached: `${id} · ${next.status}` };
          if (['done', 'error', 'cancelled'].includes(next.status)) this.detachSession(false);
          this.render();
        } catch (err) {
          this.showToast(`Attach terputus: ${err.message}`, 'warn', 5000);
          this.detachSession(false);
        }
      };
      this.attachTimer = setInterval(poll, 2000);
      if (typeof this.attachTimer.unref === 'function') this.attachTimer.unref();
      this.showToast(`Attached to ${id} · /detach to release`, 'success', 4000);
      this.render();
    } catch (err) {
      this.showToast(`Attach failed: ${err.message}`, 'error', 5000);
    }
  }

  detachSession(notify = true) {
    if (this.attachTimer) clearInterval(this.attachTimer);
    const id = this.attachedSession?.id;
    this.attachTimer = null;
    this.attachedSession = null;
    this.state.status = { ...this.state.status, attached: null };
    if (notify) {
      this.addMessage({ role: 'system', content: id ? `Detached from ${id}.` : 'No session is attached.' });
      this.render();
    }
  }

  runQueue(args = '') {
    const value = String(args || '').trim().toLowerCase();
    if (!value || value === 'menu') {
      return this.openActions('Queue', [
        { label: 'View queue', description: `${this.queue.length} messages waiting`, action: 'open-command', value: 'queue', args: 'list' },
        { label: 'Clear', description: 'clear all queued messages', action: 'open-command', value: 'queue', args: 'clear' },
      ]);
    }
    if (/^clear$/i.test(String(args).trim())) {
      const count = this.queue.length;
      this.queue = [];
      this.state.queueCount = 0;
      this.showToast(`${count} messages removed from the queue`, 'success');
      return this.render();
    }
    if (!this.queue.length) return this.openBody('Queue', 'queue is empty.');
    return this.openBody('Queue', this.queue.map((item, index) => `${index + 1}. ${item.text}`).join('\n'), 'esc close · /queue clear');
  }

  async runPrFactory(args = '') {
    const parts = String(args).trim().split(/\s+/).filter(Boolean);
    const yes = parts.includes('--yes');
    const title = parts.filter((part) => part !== '--yes').join(' ').trim();
    const factory = require('../agent/autonomy/pr_factory');
    if (!yes) {
      const preview = factory.preview({ workspace: this.workspace || process.cwd() });
      if (!preview.ok) return this.showToast(preview.error, 'warn');
      return this.openBody('PR factory', [
        `branch   ${preview.branch}`,
        `changes  ${preview.total} (+${preview.added} -${preview.removed})`,
        `title    ${preview.suggestedTitle}`,
        '',
        'Run /pr-factory --yes for branch, commit, push, and draft PR.',
      ].join('\n'), 'esc close');
    }
    this.showToast('PR factory running…', 'info', 3000);
    const result = await factory.run({ workspace: this.workspace || process.cwd(), title, yes: true });
    if (!result.ok) {
      this.addMessage({ role: 'error', content: result.error });
      return this.render();
    }
    this.addMessage({ role: 'system', content: `PR factory finished: ${result.url || result.branch}` });
    this.showToast('PR factory completed', 'success', 5000);
    this.render();
  }

  requestApproval(request) {
    if (this.autoApprove && request.risk !== 'outside') return Promise.resolve({ approved: true, always: true });
    const message = this.addMessage({
      role: 'approval',
      name: request.tool,
      content: this.formatToolArgs(request.args),
      risk: request.risk || 'write',
      description: request.description || 'This tool can modify files or run commands.',
      approval: { status: 'pending' },
    });
    this.waitingForUser = true;
    this.state.busyLabel = `waiting for permission ${request.tool}`;
    const remote = require('../agent/remote_approval');
    const remotePromise = remote.enabled()
      ? remote.register(request, { channel: 'telegram' })
      : null;
    if (remotePromise) {
      require('../agent/termux_actions').notifyApproval(remotePromise.id, request).catch(() => {});
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        this.pendingApproval = null;
        this.waitingForUser = false;
        this.state.approvalDock = null;
        resolve(result);
      };
      this.pendingApproval = {
        kind: 'approval',
        request,
        message,
        remoteId: remotePromise?.id || null,
        resolve: finish,
        actionIndex: 0,
      };
      this.state.approvalDock = this.pendingApproval;
      if (remotePromise) {
        remotePromise.then((result) => {
          if (settled) return;
          message.approval.status = result.approved ? 'approved' : 'denied';
          this.addMessage({
            role: 'system',
            content: `Approval ${result.approved ? 'approved' : 'rejected'} via ${result.by || 'remote'}: ${request.tool}`,
          });
          finish(result);
          this.dirty = true;
          this.render();
        }).catch(() => {});
      }
      this.dirty = true;
      this.render();
    });
  }

  handleApprovalData(data) {
    return this.handlePendingApprovalData(data);
  }

  async runCrew(task, options = {}) {
    if (this.busy) {
      this.showToast('A task is still running. Wait for it to finish.', 'warn');
      return;
    }
    if (options.recordUser) this.addMessage({ role: 'user', content: task });
    if (!this.providerAvailable()) {
      this.addMessage({
        role: 'error',
        content: 'API key is not set. The crew needs an active provider. Open /settings or fill .env first.',
      });
      this.render();
      return;
    }
    this.busy = true;
    this.state.busy = true;
    this.steps = [];
    this.traceId = require('../agent/trace').newSessionId('crew');
    this.state.busyLabel = 'crew bekerja';
    this.addMessage({ role: 'system', content: `Crew session dimulai · ${task}` });
    try { require('../agent/trace').append(this.traceId, { type: 'crew_start', task }); } catch {}
    this.capture.start();
    this.render();

    try {
      const { createCrew } = require('../agent/crew');
      const crew = createCrew((message) => {
        const content = String(message.message || '').slice(0, 5000);
        if (!content.trim()) return;
        this.addMessage({ role: 'crew', name: message.role || 'Crew', content, ts: message.ts });
        if (this.traceId) { try { require('../agent/trace').append(this.traceId, { type: 'crew', role: message.role || 'Crew', text: content }); } catch {} }
        this.dirty = true;
      });
      const result = await crew.pm.run(task);
      if (result && result.ok) {
        const summary = [
          result.approved ? 'Project completed and approved.' : 'Project completed with notes.',
          result.savedFiles && result.savedFiles.length ? `File: ${result.savedFiles.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        this.addMessage({ role: 'assistant', name: 'Crew', content: summary });
      } else {
        this.addMessage({ role: 'error', content: 'Crew failed to complete the task.' });
      }
    } catch (err) {
      this.addMessage({ role: 'error', content: `Crew error: ${redactSecrets(err.message)}` });
    } finally {
      const logs = this.capture.stop();
      this.mergeActivity(logs);
      this.busy = false;
      this.state.busy = false;
      this.refreshStatus();
      this.saveSession();
      this.render();
    }
  }

  async withBusy(label, fn) {
    if (this.busy) {
      this.showToast('A task is still running. Wait for it to finish.', 'warn');
      return null;
    }
    this.busy = true;
    this.state.busy = true;
    this.state.busyLabel = label;
    this.capture.start();
    this.render();
    try {
      return await fn();
    } catch (err) {
      this.handleError(err);
      return null;
    } finally {
      const logs = this.capture.stop();
      this.mergeActivity(logs);
      this.busy = false;
      this.state.busy = false;
      this.refreshStatus();
      this.saveSession();
      this.render();
    }
  }

  toggleLastTool() {
    const tools = (this.session?.messages || []).filter((message) => message.role === 'tool');
    const last = tools.at(-1);
    if (!last) return this.showToast('No tool output to open yet.', 'info');
    last.expanded = !last.expanded;
    this.dirty = true;
    this.saveSession();
  }

  toggleMode() {
    this.mode = this.mode === 'chat' ? 'crew' : 'chat';
    this.state.mode = this.mode;
    this.showToast(this.mode === 'crew' ? 'Crew mode active — send a task to the team' : 'Chat mode active', 'info');
  }

  setMode(value) {
    const mode = String(value || '').toLowerCase();
    if (!['chat', 'crew'].includes(mode)) {
      this.showToast('Mode must be chat or crew', 'warn');
      return;
    }
    this.mode = mode;
    this.state.mode = mode;
    this.showToast(`Mode ${mode} active`, 'success');
  }

  approvalModeBody() {
    const mark = (mode) => (this.approvalMode === mode ? c.success(glyphs.ok) : c.faint('·'));
    return [
      c.brandBold('APPROVAL MODE'),
      '',
      `${mark('auto')} ${c.brand('Automatic')} ${c.muted('Write/exec tools are approved automatically; the sandbox stays active.')}`,
      `${mark('full')} ${c.error('Full Access')} ${c.muted('The agent gets full host access: no sandbox, full environment, paths outside the project.')}`,
      `${mark('manual')} ${c.text('Manual Approval')} ${c.muted('Every write/exec tool asks for approval.')}`,
      '',
      `${c.faint('Active:')} ${c.strong(this.approvalLabel(this.approvalMode))}`,
      `${c.faint('Choose:')} ${c.key('/mode auto')} ${c.faint('·')} ${c.key('/mode full')} ${c.faint('·')} ${c.key('/mode manual')}`,
      c.faint('Or type /mode, then select with ↑↓ and Enter.'),
    ];
  }

  approvalLabel(mode) {
    return mode === 'full' ? 'Full Access' : mode === 'auto' ? 'Automatic' : 'Manual Approval';
  }

  openApprovalMode(options = {}) {
    this.openItems('Approval Mode', [
      { label: 'Automatic', description: 'Write/exec tools are approved automatically; the sandbox stays active.', action: 'set-approval-mode', value: 'auto', active: this.approvalMode === 'auto' },
      { label: 'Full Access', description: 'Full host access: no sandbox, full environment, paths outside the project.', action: 'set-approval-mode', value: 'full', active: this.approvalMode === 'full' },
      { label: 'Manual Approval', description: 'Every write or exec tool asks for approval.', action: 'set-approval-mode', value: 'manual', active: this.approvalMode === 'manual' },
    ], options.afterSetup ? 'last step · ↑↓ select · ⏎ apply · esc close' : '↑↓ select · ⏎ apply · esc close');
  }

  setApprovalMode(value) {
    let mode = String(value || '').toLowerCase();
    if (mode === 'bebas' || mode === 'full-access' || mode === 'full access') mode = 'full';
    if (!['auto', 'full', 'manual'].includes(mode)) {
      this.showToast('Choose: automatic, full access, or manual', 'warn');
      return;
    }
    this.approvalMode = mode;
    this.autoApprove = mode !== 'manual';
    this.fullAccess = mode === 'full';
    this.state.approvalMode = mode;
    this.state.autoApprove = this.autoApprove;
    this.state.fullAccess = this.fullAccess;
    if (this.term?.isTTY) features.writeEnv({ EXELYN_APPROVAL_MODE: mode });
    this.refreshStatus();
    this.showToast(
      mode === 'full'
        ? 'Mode AKSES full active · agent memiliki akses host full'
        : mode === 'auto'
          ? 'Automatic mode active · tools are approved automatically'
          : 'Mode PERSETUJUAN manual active',
      mode === 'full' ? 'warn' : mode === 'auto' ? 'success' : 'info',
      5000
    );
  }

  runApprovalMode(args) {
    const value = String(args || '').trim().toLowerCase();
    if (!value) return this.openApprovalMode();
    if (value === 'status') return this.openBody('Mode Persetujuan', this.approvalModeBody());
    if (value === 'chat' || value === 'crew') return this.setMode(value);
    return this.setApprovalMode(value);
  }

  runAgentMode(args) {
    const value = String(args || '').trim().toLowerCase();
    if (value === 'coding') {
      process.env.ENABLE_TRADING_AGENT = 'false';
      this.tradingMode = false;
      try { require('../extensions/trading_agent').unload(); } catch {}
      this.showToast('Mode CODING active', 'success', 5000);
      return;
    }
    if (value === 'trading') {
      this.showToast('The trading feature has been removed from Exelyn.', 'warn', 5000);
      return;
    }
    if (!value || value === 'status') {
      return this.openBody('agent Mode', [
        `agent: CODING`,
        `Approval: ${this.approvalLabel(this.approvalMode)}`,
        '',
        'Use /mode coding for coding mode.',
        'Use /mode auto|full|manual for the approval mode.',
      ], 'esc close');
    }
    return this.runApprovalMode(value);
  }

  scrollBy(delta) {
    if (this.overlay) {
      this.overlay.scroll = Math.max(0, (this.overlay.scroll || 0) + delta);
      this.dirty = true;
      return;
    }
    this.state.scroll = Math.max(0, (this.state.scroll || 0) + delta);
    this.dirty = true;
  }

  clearView() {
    this.state.messages = [];
    this.state.scroll = 0;
    this.showToast('view dibersihkan · riwayest sesi tetap saved', 'info');
  }

  newSession() {
    this.saveSession();
    this.session = sessions.createSession('New session');
    this.session.workingMemory = workingMemory.hydrate(this.session, this.currentWorkspace());
    this.state.session = this.session;
    this.state.messages = [];
    this.state.scroll = 0;
    this.refreshStatus();
    this.showToast('New session created', 'success');
  }

  switchSession(id) {
    this.saveSession();
    const next = sessions.loadSession(id);
    if (!next) {
      this.showToast('session not found', 'error');
      return;
    }
    next.workingMemory = workingMemory.hydrate(next, this.currentWorkspace());
    this.session = next;
    this.state.session = next;
    this.state.messages = next.messages.slice();
    this.state.scroll = 0;
    this.refreshStatus();
    this.closeOverlay();
    this.showToast(`Sesi: ${next.title}`, 'success');
  }

  showToast(text, kind = 'info', ms = 4000) {
    this.toast = { text, kind, until: Date.now() + ms };
    this.state.toast = this.toast;
    this.dirty = true;
  }

  handleError(err) {
    const message = redactSecrets(err && err.message ? err.message : err);
    this.showToast(message, 'error', 6000);
    this.dirty = true;
  }

  handleCtrlC() {
    if (this.busy) {
      this.cancelRequested = true;
      this.showToast('Membatalkan turn…', 'warn', 2500);
      return;
    }
    const now = Date.now();
    if (this.editor.text) {
      this.editor.clear();
      this.lastCtrlC = now;
      this.showToast('input cleared · press Ctrl+C again to exit', 'warn');
      this.dirty = true;
      return;
    }
    if (now - this.lastCtrlC < 2200) {
      this.quit();
      return;
    }
    this.lastCtrlC = now;
    this.showToast('Press Ctrl+C again to exit', 'warn');
    this.dirty = true;
  }

  async quit() {
    if (this._quitting) return;
    this._quitting = true;
    try {
      this.capture.stop();
    } catch {}
    if (this.timer) clearInterval(this.timer);
    if (this.schedulerTimer) clearInterval(this.schedulerTimer);
    if (this.attachTimer) clearInterval(this.attachTimer);
    try { autonomyKernel.stop(); } catch {}
    try { autonomy.stop(); } catch {}
    try { autonomyEngine.stop(); } catch {}
    try { this.autonomyOff?.(); } catch {}
    try { require('../agent/auto_context').stopWorker(); } catch {}
    try {
      sessions.flushSessions();
      if (this.session) sessions.saveSession(this.session, { index: false });
      saveHistory(this.editor.history);
    } catch {}
    try { require('../agent/shell_session').closeAll(); } catch {}
    try {
      await Promise.race([
        require('../agent/hooks').sessionEnd(
          { workspace: this.currentWorkspace() },
          { workspace: this.currentWorkspace(), sessionId: this.session?.id || '' }
        ),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {}
    this.term.leave();
    process.exit(0);
  }

  openOverlay(overlay) {
    this.overlay = { index: 0, scroll: 0, ...overlay };
    this.state.overlay = this.overlay;
    this.dirty = true;
  }

  async runMcp(args = '') {
    const action = String(args || '').trim().toLowerCase();
    const mcp = require('../agent/mcp');
    if (!action || action === 'menu') {
      return this.openActions('MCP', [
        { label: 'tool list', description: 'view tools from MCP servers', action: 'open-command', value: 'mcp', args: 'list' },
        { label: 'Health', description: 'check connection server MCP', action: 'open-command', value: 'mcp', args: 'health' },
        { label: 'Catalog', description: 'view recommended servers', action: 'open-command', value: 'mcp', args: 'catalog' },
      ]);
    }
    if (action === 'catalog') {
      const entries = mcp.catalog();
      return this.openBody('MCP Catalog', entries.length ? entries.map((item) => `${c.brand(item.id)} ${c.muted(item.name || '')} ${c.faint(`· ${item.transport || 'stdio'} · ${item.function || ''}`)}`) : [c.faint('mcp.catalog.json is empty.')]);
    }
    this.showToast(action === 'health' ? 'Memeriksa MCP…' : 'Memuat MCP…', 'info', 2000);
    if (action === 'health') {
      const result = await mcp.health();
      const lines = [`config: ${result.file}`];
      if (result.missing) lines.push('', 'MCP is not configured yet.');
      else {
        lines.push('', ...result.servers.map((item) => `${item.ok ? c.success('OK') : c.error('ERR')} ${c.brand(item.server)} ${c.faint(`[${item.transport}]`)} ${c.text(String(item.tools))} tool ${c.faint(`${item.latencyMs}ms`)}${item.error ? ` ${c.error(item.error)}` : ''}`));
      }
      return this.openBody('MCP Health', lines);
    }
    const result = await mcp.listTools();
    const lines = [`config: ${result.file}`];
    if (result.missing) {
      lines.push('', 'MCP is not configured yet.', 'Copy mcp.json.example to mcp.json and configure the servers.', '', 'Use /mcp catalog to list recommended servers.');
    } else if (!result.tools.length) {
      lines.push('', 'No tools from MCP servers.');
    } else {
      lines.push('', `server: ${result.servers.join(', ')}`, '');
      for (const tool of result.tools) {
        if (tool.error) lines.push(c.error(`${tool.server}: ${tool.error}`));
        else lines.push(`${c.brand(tool.server)}${c.faint('/')}${c.text(tool.name)} ${c.muted(tool.description || '')}`);
      }
    }
    this.openBody('MCP', lines);
  }

  capabilitiesBody() {
    const caps = require('../agent/capabilities');
    const stats = caps.stats();
    const lines = [
      c.brandBold('CAPABILITIES'),
      `${c.text(String(stats.total))} / ${c.text(String(stats.target))} ${c.faint('capability')} · ${c.faint(Object.entries(stats.byKind).map(([key, value]) => `${key} ${value}`).join(' · '))}`,
      `${c.faint('profile')} ${c.brand(caps.activeProfile())}`,
      '',
      c.brandBold('PROFILES'),
      ...caps.profiles().map((item) => `${c.brand(item.id.padEnd(12))} ${c.muted(item.description)}`),
      '',
      c.faint('/capabilities search <query> · /capabilities profile <name> · /toolsearch <query>'),
    ];
    return lines;
  }

  runCapabilities(args = '') {
    const caps = require('../agent/capabilities');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || '').toLowerCase();
    if (!action || action === 'menu') {
      return this.openActions('Capabilities', [
        { label: 'Catalog', description: 'view all capabilities', action: 'open-command', value: 'capabilities', args: 'list' },
        { label: 'Search', description: 'search tools or skills', action: 'prefill', value: '/capabilities search ' },
        { label: 'Profile', description: 'choose a capability profile', action: 'open-command', value: 'capabilities', args: 'profile' },
      ]);
    }
    if (action === 'profile') {
      const name = parts[0];
      if (!name) {
        return this.openItems('Select profil', caps.profiles().map((profile) => ({
          label: profile.id,
          description: profile.description,
          action: 'open-command',
          value: 'capabilities',
          args: `profile ${profile.id}`,
        })), '↑↓ select · ⏎ use · esc close');
      }
      const result = caps.setProfile(name);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.refreshStatus();
      return this.openBody('Capabilities', this.capabilitiesBody());
    }
    if (action === 'search') {
      const query = parts.join(' ');
      if (!query) return this.showToast('Pakai: /capabilities search <query>', 'warn');
      const entries = caps.search(query, { limit: 40 });
      return this.openBody('Capability Search', entries.length ? entries.map((entry) => `${c.brand(entry.kind.padEnd(5))} ${c.text(entry.name)} ${c.faint(`[${entry.toolset}]`)} ${c.muted(entry.description || '')}`) : [c.faint('No result.')]);
    }
    return this.openBody('Capabilities', this.capabilitiesBody());
  }

  runToolSearch(args = '') {
    const query = String(args || '').trim();
    if (!query) return this.showToast('Pakai: /toolsearch <query>', 'warn');
    const entries = require('../agent/capabilities').search(query, { limit: 30, kinds: ['tool', 'mcp'], includeSkills: false });
    return this.openBody('tool Search', entries.length ? [
      c.brandBold(`tool SEARCH: ${query}`),
      '',
      ...entries.map((entry) => `${c.brand(entry.name)} ${c.faint(`[${entry.toolset}/${entry.risk}]`)} ${c.muted(entry.description || '')}`),
    ] : [c.faint('No matching tools.')]);
  }

  exGraphEngine() {
    return require('../agent/ex_graph').get(this.currentWorkspace());
  }

  exGraphNodeLine(node) {
    return `${c.brand(node.name)} ${c.faint(node.type)} ${c.faint(`· ${node.file_path}:${node.start_line}`)}`;
  }

  exGraphHubs() {
    const engine = this.exGraphEngine();
    engine.load();
    const overview = engine.overview({ top_k: 25 });
    return { engine, overview };
  }

  runExGraph(args = '') {
    const engine = this.exGraphEngine();
    engine.load();
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'explorer').toLowerCase();
    const status = engine.status();

    if (action === 'sync') {
      this.showToast('EX-Graph: indexing workspace…', 'info', 2000);
      return Promise.resolve(engine.syncGraph({ force: true })).then((result) => {
        this.refreshStatus();
        this.openBody('EX-Graph · sync', [
          c.brandBold('EX-GRAPH SYNC'),
          '',
          `${c.faint('files')} ${c.text(String(result.files ?? 0))} ${c.faint('· nodes')} ${c.text(String(result.nodes ?? 0))} ${c.faint('· edges')} ${c.text(String(result.edges ?? 0))}`,
          `${c.faint('parsed')} ${c.text(String(result.parsed ?? 0))} ${c.faint('· unchanged')} ${c.text(String(result.unchanged ?? 0))} ${c.faint('· removed')} ${c.text(String(result.removed ?? 0))}`,
          `${c.faint('duration')} ${c.text(`${result.last_sync_ms ?? 0}ms`)}`,
        ]);
      }).catch((error) => this.showToast(`EX-Graph: ${error.message}`, 'warn', 4000));
    }

    if (action === 'find' || action === 'search') {
      const query = parts.join(' ');
      if (!query) return this.openBody('EX-Graph · find', [c.faint('Pakai: /ex-graph find <query>')]);
      const results = engine.search(query, { limit: 40 });
      if (!results.length) return this.openBody('EX-Graph · find', [c.faint(`Tidak ada node untuk "${query}".`)]);
      return this.openItems(
        `EX-Graph · ${query} (${results.length})`,
        results.map((node) => ({
          label: this.exGraphNodeLine(node),
          description: node.signature || node.file_path,
          action: 'open-command',
          value: 'ex-graph',
          args: `node ${node.id}`,
        })),
        '↑↓ pilih · ⏎ inspeksi · esc tutup'
      );
    }

    if (action === 'trace') {
      const [source, target] = parts;
      if (!source || !target) return this.openBody('EX-Graph · trace', [c.faint('Pakai: /ex-graph trace <node|query> <node|query>')]);
      const result = engine.tracePath(source, target);
      if (!result.ok) return this.openBody('EX-Graph · trace', [c.error(result.error)]);
      if (!result.found) return this.openBody('EX-Graph · trace', [c.faint('Tidak ada jalur antara dua node itu.')]);
      const lines = [c.brandBold(`EX-GRAPH TRACE · ${result.hops} hop`), ''];
      result.path.forEach((node, index) => {
        const edge = result.edges[index - 1];
        if (edge) lines.push(`${c.faint('  ↓')} ${c.muted(edge.type)} ${c.faint(`line ${edge.line}`)}`);
        lines.push(`${c.text(String(index + 1))}. ${this.exGraphNodeLine(node)}`);
        if (node.signature) lines.push(`   ${c.faint(node.signature.slice(0, 120))}`);
      });
      return this.openBody('EX-Graph · trace', lines);
    }

    if (action === 'modules') {
      const { overview } = this.exGraphHubs();
      return this.openItems(
        'EX-Graph · modules',
        overview.modules.map((item) => ({
          label: `${c.brand(item.file)} ${c.faint(`· ${item.nodes} symbol`)}`,
          description: 'buka file',
          action: 'read-file',
          value: item.file,
        })),
        '↑↓ pilih · ⏎ buka file · esc tutup'
      );
    }

    if (action === 'node') {
      const id = parts.join(' ');
      const node = engine.neighbors(id, { direction: 'both', depth: 1 });
      if (!node.ok) return this.openBody('EX-Graph · node', [c.error(node.error || `node tidak ditemukan: ${id}`)]);
      const target = node.node;
      const items = [
        { label: c.brandBold(target.name), description: `${target.type} · ${target.file_path}:${target.start_line}-${target.end_line}`, action: 'noop' },
        { label: c.muted(target.signature || ''), description: '', action: 'noop' },
        { label: c.faint('Open in file'), description: `${target.file_path}:${target.start_line}`, action: 'read-file', value: target.file_path },
        { label: c.faint('Ask agent about this node'), description: 'insert context into the prompt', action: 'prefill', value: `Pakai EX-Graph: baca ${target.file_path}:${target.start_line}-${target.end_line} (${target.name}) lalu jelaskan perannya dan dampak perubahannya. ` },
        { label: c.faint('Trace path to…'), description: `/ex-graph trace ${target.id} <target>`, action: 'prefill', value: `/ex-graph trace ${target.id} ` },
        { label: c.faint(`Callers (${node.callers.length})`), description: 'siapa yang memanggil/mengimpor node ini', action: 'noop' },
        ...node.callers.map((item) => ({
          label: `  ${c.text(item.name)} ${c.faint(`${item.relation} · ${item.file_path}:${item.line}`)}`,
          description: '',
          action: 'open-command',
          value: 'ex-graph',
          args: `node ${item.id}`,
        })),
        { label: c.faint(`Dependencies (${node.dependencies.length})`), description: 'apa yang dipanggil/diimpor node ini', action: 'noop' },
        ...node.dependencies.map((item) => ({
          label: `  ${c.text(item.name)} ${c.faint(`${item.relation} · ${item.file_path}:${item.line}`)}`,
          description: '',
          action: 'open-command',
          value: 'ex-graph',
          args: `node ${item.id}`,
        })),
      ];
      return this.openItems(`EX-Graph · ${target.name}`, items, '↑↓ telusuri dependensi · ⏎ buka · esc tutup');
    }

    const { overview } = this.exGraphHubs();
    const stats = overview.stats;
    const header = [
      { label: c.brandBold(`⬡ EX-GRAPH · ${stats.nodes} nodes | ${stats.edges} edges`), description: `${stats.files} file · ${status.last_sync_ms}ms sync`, action: 'noop' },
      { label: c.faint('Search node…'), description: '/ex-graph find <query>', action: 'prefill', value: '/ex-graph find ' },
      { label: c.faint('Modules'), description: 'file dengan simbol terbanyak', action: 'open-command', value: 'ex-graph', args: 'modules' },
      { label: c.faint('Sync now'), description: 're-index file yang berubah', action: 'open-command', value: 'ex-graph', args: 'sync' },
      { label: c.faint('God nodes / core hubs'), description: 'node dengan degree tertinggi', action: 'noop' },
    ];
    const hubs = overview.god_nodes.map((node) => ({
      label: `${c.brand(node.name)} ${c.faint(node.type)} ${c.faint(`· degree ${node.degree}`)}`,
      description: `${node.file_path}:${node.start_line}`,
      action: 'open-command',
      value: 'ex-graph',
      args: `node ${node.id}`,
    }));
    return this.openItems('EX-Graph Explorer', [...header, ...hubs], '↑↓ pilih · ⏎ buka · esc tutup');
  }

  openBody(title, body, footer = '↑↓ scroll · esc close') {
    let lines;
    if (Array.isArray(body)) {
      lines = body;
    } else {
      const text = String(body == null ? '' : body);
      const clipped = text.length > MAX_OVERLAY_BODY_CHARS
        ? `${text.slice(0, MAX_OVERLAY_BODY_CHARS)}\n… output dipotong`
        : text;
      lines = clipped.split('\n');
    }
    if (lines.length > MAX_OVERLAY_BODY_LINES) {
      lines = [...lines.slice(0, MAX_OVERLAY_BODY_LINES), c.faint(`… ${lines.length - MAX_OVERLAY_BODY_LINES} more lines`)];
    }
    this.openOverlay({ type: 'body', title, body: lines, footer });
  }

  openItems(title, items, footer = '↑↓ select · ⏎ open · esc close') {
    this.openOverlay({ type: 'items', title, items, footer });
  }

  openActions(title, items) {
    this.openItems(title, items, '↑↓ select · ⏎ run · esc close');
  }

  closeOverlay() {
    this.overlay = null;
    this.state.overlay = null;
    this.dirty = true;
  }

  openPalette() {
    const groups = [...new Set(this.commandList.map((command) => command.group || 'Lainnyes'))];
    this.openItems('Command palette', [
      ...groups.map((group) => ({
        label: group,
        description: `${this.commandList.filter((command) => (command.group || 'Lainnya') === group).length} perintah`,
        action: 'palette-group',
        value: group,
      })),
      { label: 'all command', description: `${this.commandList.length} command`, action: 'palette-group', value: '*' },
    ], '↑↓ select · ⏎ open · esc close');
  }

  openPaletteGroup(group) {
    const list = group === '*'
      ? this.commandList
      : this.commandList.filter((command) => (command.group || 'Lainnyes') === group);
    this.openItems(`Command palette · ${group === '*' ? 'All' : group}`, list.map((command) => ({
      label: `/${command.name}`,
      description: command.description,
      action: 'palette-command',
      value: command.name,
    })), '↑↓ select · ⏎ run · esc close');
  }

  handleOverlayData(data) {
    for (const key of overlayKeys(data)) {
      if (!this.overlay) return;
      if (key === 'escape' || key === 'ctrl-c' || key === 'ctrl-k') {
        if (this.overlay.type === 'model-picker' && this.overlay.searchMode) {
          this.overlay.searchMode = false;
          this.overlay.query = '';
          this.overlay.index = 0;
          this.dirty = true;
          return;
        }
        if (this.overlay.title === 'Setup · select a provider') this.setupOnboarding = false;
        this.closeOverlay();
        return;
      }
      if (this.overlay.type === 'model-picker') {
        this.handleModelPickerKey(key);
        this.dirty = true;
        continue;
      }

      const items = this.overlay.items || [];
      if (key === 'up') {
        if (items.length) this.overlay.index = Math.max(0, this.overlay.index - 1);
        else this.overlay.scroll = Math.max(0, (this.overlay.scroll || 0) - 1);
      } else if (key === 'down') {
        if (items.length) this.overlay.index = Math.min(items.length - 1, this.overlay.index + 1);
        else this.overlay.scroll = (this.overlay.scroll || 0) + 1;
      } else if (key === 'page-up') {
        if (items.length) this.overlay.index = Math.max(0, this.overlay.index - 8);
        else this.overlay.scroll = Math.max(0, (this.overlay.scroll || 0) - 10);
      } else if (key === 'page-down') {
        if (items.length) this.overlay.index = Math.min(items.length - 1, this.overlay.index + 8);
        else this.overlay.scroll = (this.overlay.scroll || 0) + 10;
      } else if (key === 'enter') {
        const item = items[this.overlay.index];
        if (item) this.activateOverlayItem(item);
      } else if (key === 'char:n' && this.overlay.type === 'sessions') {
        this.newSession();
        this.closeOverlay();
        return;
      } else if (key === 'char:q') {
        this.closeOverlay();
        return;
      }
      this.dirty = true;
    }
  }

  filteredModelItems() {
    const overlay = this.overlay;
    if (!overlay) return [];
    const query = String(overlay.query || '').trim().toLowerCase();
    if (!query) return overlay.items || [];
    return (overlay.items || []).filter((item) => `${item.label || ''} ${item.provider || ''} ${item.description || ''}`
      .toLowerCase()
      .includes(query));
  }

  handleModelPickerKey(key) {
    const overlay = this.overlay;
    if (!overlay) return;
    if (!overlay.searchMode && key.startsWith('char:/')) {
      overlay.searchMode = true;
      overlay.query = key.slice(6);
      overlay.index = 0;
      return;
    }
    if (overlay.searchMode && key === 'backspace') {
      overlay.query = String(overlay.query || '').slice(0, -1);
      overlay.index = 0;
      return;
    }
    if (overlay.searchMode && key.startsWith('char:')) {
      overlay.query = `${overlay.query || ''}${key.slice(5)}`;
      overlay.index = 0;
      return;
    }
    const items = this.filteredModelItems();
    if (key === 'up') overlay.index = Math.max(0, overlay.index - 1);
    else if (key === 'down') overlay.index = Math.min(Math.max(0, items.length - 1), overlay.index + 1);
    else if (key === 'page-up') overlay.index = Math.max(0, overlay.index - 8);
    else if (key === 'page-down') overlay.index = Math.min(Math.max(0, items.length - 1), overlay.index + 8);
    else if (key === 'enter') {
      const item = items[overlay.index];
      if (item) {
        this.closeOverlay();
        this.applyModel(item.value || item.label, item.role || 'default', { provider: item.provider });
      }
    }
  }

  runPaletteItem(item) {
    const command = item.command;
    const needsArgs = /[<[]/.test(command.usage);
    if (needsArgs) {
      this.editor.setText(`/${command.name} `);
      this.state.input = { text: this.editor.text, cursor: this.editor.cursor };
      this.dirty = true;
      return;
    }
    Promise.resolve(
      this.executeCommand({ name: command.name, command, args: '', raw: `/${command.name}` })
    ).catch((err) => this.handleError(err));
  }

  activateOverlayItem(item) {
    if (item.action === 'palette-group') {
      this.openPaletteGroup(item.value);
      return;
    }
    if (item.action === 'palette-command') {
      this.closeOverlay();
      const command = commands.resolve(item.value);
      if (command) this.runPaletteItem({ command });
      return;
    }
    if (item.action === 'switch-session') {
      this.switchSession(item.value);
      return;
    }
    if (item.action === 'setup-provider') {
      this.closeOverlay();
      this.openSetup(item.value);
      return;
    }
    if (item.action === 'set-provider' || item.action === 'setup-provider') {
      this.closeOverlay();
      this.openSetup(item.value);
      return;
    }
    if (item.action === 'set-model' || item.action === 'set-model-all') {
      this.closeOverlay();
      this.applyModel(item.value, item.role || 'default', { provider: item.provider });
      return;
    }
    if (item.action === 'set-mode') {
      this.closeOverlay();
      this.setMode(item.value);
      return;
    }
    if (item.action === 'set-approval-mode') {
      this.closeOverlay();
      this.setApprovalMode(item.value);
      return;
    }
    if (item.action === 'prefill') {
      this.closeOverlay();
      this.editor.setText(item.value);
      this.state.input = { text: this.editor.text, cursor: this.editor.cursor };
      this.dirty = true;
      return;
    }
    if (item.action === 'open-command') {
      this.closeOverlay();
      const command = commands.resolve(item.value);
      Promise.resolve(
        this.executeCommand({ name: item.value, command, args: item.args || '', raw: `/${item.value}` })
      ).catch((err) => this.handleError(err));
      return;
    }
    if (item.action === 'read-file') {
      this.openRead(item.value);
      return;
    }
    if (item.action === 'list-dir') {
      this.openList(item.value);
      return;
    }
  }

  executeCommand(parsed) {
    const name = parsed.command ? parsed.command.name : parsed.name;
    const args = parsed.args || '';
    switch (name) {
      case 'help':
        return this.openBody('command & shortcut', this.helpBody(), '↑↓ scroll · esc close');
      case 'keys':
        return this.openBody('Keyboard shortcut', this.keysBody());
      case 'status':
        return this.openBody('Status', this.statusBody());
      case 'clear':
        return this.clearView();
      case 'new':
        return this.newSession();
      case 'sessions':
        return this.openSessions();
      case 'settings':
        return this.openSettings();
      case 'about':
        return this.openBody('About Exelyn Babu', this.aboutBody());
      case 'doctor':
        return this.openBody('Doctor', this.doctorBody());
      case 'logs':
        return this.openBody('Activity log', this.logsBody());
      case 'banner':
        return this.openBody('EXELYN BABU', this.bannerBody(), 'esc close');
      case 'exit':
        return this.quit();
      case 'mode':
        return this.runAgentMode(args);
      case 'trading':
        return this.showToast('The trading feature has been removed from Exelyn.', 'warn', 5000);
      case 'chat':
        if (!args) return this.showToast('Use: /chat <message>', 'warn');
        return this.runAgent(args, { forceIntent: 'chat', recordUser: true });
      case 'crew':
        if (args) return this.runCrew(args, { recordUser: true });
        this.setMode('crew');
        return;
      case 'research':
        if (!args) return this.showToast('Pakai: /research <topik>', 'warn');
        return this.runAgent(args, { forceIntent: 'research', recordUser: true });
      case 'build':
        if (!args) return this.showToast('Pakai: /build <task>', 'warn');
        return this.runAgent(args, { forceIntent: 'build', recordUser: true });
      case 'fix':
        if (!args) return this.showToast('Use: /fix <error or code>', 'warn');
        return this.runAgent(args, { forceIntent: 'fix', recordUser: true });
      case 'automate':
        if (!args) return this.showToast('Pakai: /automate <task>', 'warn');
        return this.runAgent(args, { forceIntent: 'automation', recordUser: true });
      case 'plan':
        if (!args) return this.showToast('Pakai: /plan <task>', 'warn');
        return this.runPlan(args);
      case 'todos':
        return this.openTodos();
      case 'undo':
        return this.runUndo(args);
      case 'redo':
        return this.runRedo();
      case 'fork':
        return this.forkSession(args);
      case 'changes':
        return this.runChanges();
      case 'commit':
        return this.runCommit(args);
      case 'pr':
        return this.runPr(args);
      case 'init':
        return this.runInit(args);
      case 'worktree':
        return this.runWorktree(args);
      case 'pr-factory':
        return this.runPrFactory(args);
      case 'offline':
        return this.runOffline(args);
      case 'policy':
        return this.runPolicy(args);
      case 'budget':
        return this.runBudget(args);
      case 'tests':
        return this.runTests(args);
      case 'blackboard':
        return this.runBlackboard(args);
      case 'benchmark':
        return this.runBenchmark(args);
      case 'evals':
        return this.runEvals(args);
      case 'attach':
        return this.runAttach(args);
      case 'remote-run':
        return this.runRemoteRun(args);
      case 'detach':
        return this.detachSession(true);
      case 'queue':
        return this.runQueue(args);
      case 'plan-mode':
        return this.runPlanMode(args);
      case 'agents':
        return this.openAgents();
      case 'image':
        return this.runImage(args);
      case 'schedule':
        return this.runSchedule(args);
      case 'channels':
        return this.openChannels();
      case 'share':
        return this.shareTrace();
      case 'trace':
        return this.showTrace(args);
      case 'replay':
        return this.runReplay(args);
      case 'eval':
        return this.runEvalTrace(args);
      case 'serve':
        return this.runServe(args);
      case 'context':
        return this.openContext();
      case 'compact':
        return this.compactContext();
      case 'thinking':
        return this.runThinking(args);
      case 'ex-graph':
        return this.runExGraph(args);
      case 'mcp':
        return this.runMcp(args);
      case 'capabilities':
        return this.runCapabilities(args);
      case 'toolsearch':
        return this.runToolSearch(args);
      case 'rollback':
        return this.runRollback(args);
      case 'goal':
        return this.runGoal(args);
      case 'loop':
        return this.runLoop(args);
      case 'scratch':
        return this.runScratch(args);
      case 'review':
        return this.runReview(args);
      case 'evolution':
        return this.runEvolution(args);
      case 'hyper':
        return this.runHyper(args);
      case 'curator':
        return this.runCurator(args);
      case 'approvals':
        return this.runApprovals(args);
      case 'learn':
        return this.runLearn(args);
      case 'docs':
        return this.openBody('Knowledge base', this.docsBody());
      case 'memory':
        return this.runMemory(args);
      case 'recall':
        return this.runRecall(args);
      case 'profile':
        return this.openBody('Profile user', this.profileBody());
      case 'read':
        return this.openRead(args);
      case 'ls':
        return this.openList(args);
      case 'tools':
        return this.openBody('Tools', this.toolsBody());
      case 'tool':
        return this.runToolCommand(args);
      case 'toolsets':
        return this.openBody('Toolsets', this.toolsetsBody());
      case 'toolset':
        return this.runToolset(args);
      case 'projects':
        return this.openBody('Projects', this.projectsBody());
      case 'project':
        return this.runProject(args);
      case 'skills':
        return this.openBody('Skills', this.skillsBody());
      case 'skill':
        return this.runSkill(args);
      case 'hub':
        return this.runHub(args);
      case 'cache':
        return this.runCache(args);
      case 'guardrails':
        return this.openBody('Guardrails', this.guardrailsBody());
      case 'stats':
        return this.openBody('Statistics', this.statsBody());
      case 'quota':
        return this.openBody('Kuota provider', this.quotaBody());
      case 'tasks':
        return this.openBody('Task queue', this.tasksBody());
      case 'task-add':
        if (!args) return this.showToast('Pakai: /task-add <deskripsi>', 'warn');
        features.addTask(args);
        this.showToast('Task ditambahkan to queue', 'success');
        return;
      case 'task-clear':
        {
          const result = features.clearDoneTasks();
          this.showToast(`${result.removed} task completed deleted · ${result.remaining} tersisa`, 'success');
        }
        return;
      case 'daemon':
        return this.runDaemon(args);
      case 'crew-daemon':
        return this.runCrewDaemon(args);
      case 'update':
        return this.runUpdate();
      case 'check-update':
        return this.runCheckUpdate();
      case 'changelog':
        return this.runChangelog();
      case 'build-binary':
        return this.runBuildBinary();
      case 'clean':
        return this.runClean(args);
      case 'provider':
        return this.runProvider(args);
      case 'models':
        return this.runModels(args);
      case 'auth':
        return this.runAuth(args);
      case 'model':
        return this.runModel(args);
      case 'compare':
        return this.runCompare(args);
      case 'prompt':
        return this.runPrompt(args);
      case 'lsp':
        return this.runLsp(args);
      case 'browser':
        return this.runBrowser(args);
      case 'index':
        return this.runIndex(args);
      case 'ci':
        return this.runCi(args);
      case 'security':
        return this.runSecurity(args);
      case 'gateway':
        return this.runGateway(args);
      case 'autonomy':
        return this.runAutonomy(args);
      case 'engine':
        return this.runEngine(args);
      case 'kanban':
        return this.runKanban(args);
      case 'batch':
        return this.runBatch(args);
      case 'delegate':
        return this.runDelegate(args);
      case 'cron':
        return this.runCron(args);
      case 'trajectory':
        return this.runTrajectory(args);
      case 'jobs':
        return this.runAutonomy('jobs');
      case 'watchdog':
        return this.runAutonomy('run watchdog');
      case 'supervisor':
        return this.runAutonomy('run supervisor');
      case 'janitor':
        return this.runAutonomy('run janitor');
      case 'incidents':
        return this.runAutonomy(args === 'mine' ? 'incidents mine' : 'incidents');
      case 'routine':
        return this.runAutonomy(args ? `routine ${args}` : 'routine');
      case 'localmodel':
        return this.runAutonomy(args ? `model ${args}` : 'model');
      case 'termux':
        return this.runAutonomy('termux');
      case 'setup':
        return this.runSetup();
      case 'version':
        this.showToast(`${this.state.status.agentName || 'Exelyn Babu'} ${this.state.status.version || ''}`, 'info');
        return;
      default:
        this.addMessage({ role: 'error', content: `command /${name} is not implemented yet.` });
        return;
    }
  }

  helpBody() {
    const width = this.term?.size().cols || 80;
    const compact = width < 100;
    const lines = [];
    for (const [group, list] of commands.groups()) {
      lines.push(c.brandBold(group.toUpperCase()));
      for (const command of list) {
        if (compact) {
          for (const line of wrapText(command.usage, Math.max(10, width - 6))) {
            lines.push(`  ${c.brand(line)}`);
          }
          for (const line of wrapText(command.description, Math.max(10, width - 10))) {
            lines.push(`    ${c.muted(line)}`);
          }
        } else {
          lines.push(`  ${c.brand(command.usage.padEnd(30))} ${c.muted(command.description)}`);
        }
      }
      lines.push('');
    }
    lines.push(c.brandBold('SHORTCUT'));
    for (const [key, description] of SHORTCUTS) {
      if (compact) {
        lines.push(`  ${c.key(key)}`);
        lines.push(`    ${c.muted(description)}`);
      } else {
        lines.push(`  ${c.key(key.padEnd(16))} ${c.muted(description)}`);
      }
    }
    return lines;
  }

  keysBody() {
    const width = this.term?.size().cols || 80;
    const compact = width < 60;
    const lines = [c.brandBold('KEYBOARD'), ''];
    for (const [key, description] of SHORTCUTS) {
      if (compact) {
        lines.push(`  ${c.key(key)}`);
        lines.push(`    ${c.muted(description)}`);
      } else {
        lines.push(`  ${c.key(key.padEnd(16))} ${c.muted(description)}`);
      }
    }
    lines.push('', c.faint('Tip: the command palette (Ctrl+K) can search by name or description.'));
    return lines;
  }

  modeBody() {
    return this.approvalModeBody();
  }


  projectsBody() {
    const active = projects.active();
    const lines = [c.brandBold('PROJECTS'), ''];
    for (const project of projects.list()) {
      const mark = project.id === active?.id ? c.success(glyphs.ok) : c.faint('·');
      lines.push(`${mark} ${c.brand(project.id)} ${c.muted(project.name)} ${c.faint(`· ${project.folders.length} folder`)}`);
      for (const folder of project.folders) {
        lines.push(`   ${c.faint('@' + folder.name)} ${c.muted(folder.path)}`);
      }
    }
    lines.push('', c.faint('path multi-folder: @name/path. example: read @api/src/index.js'));
    lines.push(c.faint('/project new <name> [path] · /project use <id> · /project add <name> <path>'));
    return lines;
  }

  openProjectPicker(action = 'use') {
    const list = projects.list();
    if (!list.length) return this.openBody('Projects', 'No project.');
    this.openItems(`Select project · ${action}`, list.map((project) => ({
      label: project.name || project.id,
      description: `${project.id} · ${project.folders.length} folder${this.projectId === project.id ? ' · active' : ''}`,
      active: this.projectId === project.id,
      action: 'open-command',
      value: 'project',
      args: `${action} ${project.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openProjectFolderPicker(action = 'remove') {
    const project = this.currentProject();
    if (!project) return this.showToast('No project active', 'warn');
    this.openItems(`Select folder · ${action}`, project.folders.map((folder) => ({
      label: `@${folder.name}`,
      description: folder.path,
      action: 'open-command',
      value: 'project',
      args: `${action} ${folder.name}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openProjectMenu() {
    this.openItems('Projects', [
      { label: 'Project list', description: 'view all projects and folders', action: 'open-command', value: 'project', args: 'list' },
      { label: 'Select active project', description: 'replace workspace utama', action: 'open-command', value: 'project', args: 'use' },
      { label: 'Project info', description: 'view project details', action: 'open-command', value: 'project', args: 'info' },
      { label: 'New project', description: 'create a project from the current folder', action: 'prefill', value: '/project new ' },
      { label: 'Add folder', description: 'add a folder to the active project', action: 'prefill', value: '/project add ' },
      { label: 'Delete folder', description: 'remove the folder from the active project', action: 'open-command', value: 'project', args: 'remove' },
      { label: 'Delete project', description: 'remove the project from the list', action: 'open-command', value: 'project', args: 'delete' },
    ], '↑↓ select · ⏎ open · esc close');
  }

  async runProject(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || '').toLowerCase();
    if (!action) return this.openProjectMenu();
    if (action === 'list') return this.openBody('Projects', this.projectsBody());
    if (action === 'info') {
      if (!parts[0]) return this.openProjectPicker('info');
      const project = projects.get(parts[0]);
      if (!project) return this.showToast('Project not found', 'warn');
      return this.openBody(`Project ${project.id}`, [
        `${c.faint('id')} ${c.text(project.id)}`,
        `${c.faint('name')} ${c.text(project.name)}`,
        `${c.faint('description')} ${c.text(project.description || '-')}`,
        '',
        ...project.folders.map((folder) => `${c.brand('@' + folder.name)} ${c.muted(folder.path)}`),
      ]);
    }
    if (action === 'new') {
      const name = parts.shift();
      if (!name) return this.showToast('Pakai: /project new <name> [path]', 'warn');
      const result = projects.create({ name, path: parts.join(' ') || process.cwd(), activate: true });
      if (!result.ok) return this.showToast(result.error, 'error');
      this.projectId = result.project.id;
      this.baseWorkspace = projects.primary(result.project);
      this.workspace = this.baseWorkspace;
      this.refreshStatus();
      this.showToast(`Project active: ${result.project.id}`, 'success');
      return this.openBody('Projects', this.projectsBody());
    }
    if (action === 'use') {
      if (!parts[0]) return this.openProjectPicker('use');
      const result = projects.use(parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.projectId = result.project.id;
      this.baseWorkspace = projects.primary(result.project);
      this.workspace = this.baseWorkspace;
      this.refreshStatus();
      this.showToast(`Project active: ${result.project.id}`, 'success');
      return this.openBody('Projects', this.projectsBody());
    }
    if (action === 'add') {
      const [name, ...rest] = parts;
      if (!name || !rest.length) return this.showToast('Pakai: /project add <name> <path>', 'warn');
      const result = projects.addFolder(null, name, rest.join(' '));
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.refreshStatus();
      return this.openBody('Projects', this.projectsBody());
    }
    if (action === 'remove') {
      if (!parts[0]) return this.openProjectFolderPicker('remove');
      const result = projects.removeFolder(null, parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.refreshStatus();
      return this.openBody('Projects', this.projectsBody());
    }
    if (action === 'delete') {
      if (!parts[0]) return this.openProjectPicker('delete');
      const result = projects.remove(parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.refreshStatus();
      return this.openBody('Projects', this.projectsBody());
    }
    return this.showToast('Aksi project: new, use, add, remove, delete, info, list', 'info');
  }

  skillsBody() {
    const stats = skills.stats();
    const lines = [
      c.brandBold('SKILLS'),
      `${c.faint('installed')} ${c.text(String(stats.installed))} ${c.faint('· legacy')} ${c.text(String(stats.legacy))} ${c.faint('· bundles')} ${c.text(String(stats.bundles))} ${c.faint('· hub')} ${c.text(String(stats.hub))}`,
      '',
    ];
    const items = skills.list();
    if (!items.length) lines.push(c.faint('No skills yet. try /hub install systematic-debugging.'));
    for (const skill of items) {
      lines.push(`${c.brand(skill.slug)} ${c.muted(skill.description || '')}`);
    }
    const bundles = skills.bundles();
    if (bundles.length) {
      lines.push('', c.brandBold('BUNDLES'));
      for (const bundle of bundles) lines.push(`${c.brand(bundle.name)} ${c.faint(bundle.skills.join(', '))}`);
    }
    lines.push('', c.faint('/skill <name> · /hub · /hub install <id|URL> · /skill delete <name>'));
    return lines;
  }

  openSkillPicker(mode = 'view') {
    const list = skills.list();
    const items = [
      { label: 'install skill', description: 'from an id, URL, or path', action: 'prefill', value: '/skill install ' },
      { label: 'new skill', description: 'create a new procedure', action: 'prefill', value: '/skill new ' },
      { label: 'Delete skill', description: 'choose a skill to delete', action: 'open-command', value: 'skill', args: 'delete' },
    ];
    for (const skill of list) {
      items.push({
        label: skill.slug,
        description: skill.description || '',
        action: 'open-command',
        value: 'skill',
        args: mode === 'delete' ? `delete ${skill.slug}` : skill.slug,
      });
    }
    if (!list.length) items.push({ label: 'No skills yet', description: 'install from the marketplace', action: 'open-command', value: 'hub', args: 'list' });
    this.openItems(`Skills${mode === 'delete' ? ' · delete' : ''}`, items, '↑↓ select · ⏎ open · esc close');
  }

  openSkillDeletePicker() {
    return this.openSkillPicker('delete');
  }

  openToolsetPicker() {
    this.openItems('Toolsets', toolsets.summary().map((item) => ({
      label: `${item.enabled ? '[x]' : '[ ]'} ${item.id}`,
      description: `${item.label} · ${item.description}`,
      action: 'open-command',
      value: 'toolset',
      args: `toggle ${item.id}`,
    })), '↑↓ select · ⏎ toggle · esc close');
  }

  openPromptPicker(mode = 'use') {
    const prompts = require('../agent/prompt_library').list();
    const items = prompts.map((prompt) => ({
      label: prompt.name,
      description: prompt.description || String(prompt.content || '').slice(0, 100),
      action: 'open-command',
      value: 'prompt',
      args: `${mode} ${prompt.name}`,
    }));
    if (!prompts.length) items.push({ label: 'No prompts yet', description: 'save with /prompt save', action: 'prefill', value: '/prompt save ' });
    this.openItems(`prompt · ${mode}`, items, '↑↓ select · ⏎ use · esc close');
  }

  async runSkill(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || '').toLowerCase();
    if (!action) return this.openSkillPicker();
    if (action === 'list') return this.openSkillPicker();
    if (action === 'install') {
      const source = parts.join(' ');
      if (!source) return this.showToast('Pakai: /skill install <id|URL|path>', 'warn');
      const result = await skills.install(source, { onEvent: (event) => this.handleAgentEvent(event) });
      if (!result.ok) return this.showToast(result.error, 'error');
      this.refreshStatus();
      this.showToast(`skill installed: ${result.skill.name}`, 'success');
      return this.openBody('Skills', this.skillsBody());
    }
    if (action === 'delete') {
      if (!parts[0]) return this.openSkillDeletePicker();
      const result = skills.remove(parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      this.refreshStatus();
      return this.openBody('Skills', this.skillsBody());
    }
    if (action === 'new') {
      const name = parts.shift();
      if (!name) return this.showToast('Pakai: /skill new <name> [deskripsi]', 'warn');
      const description = parts.join(' ') || `Prosedur ${name}`;
      const result = skills.save({ name, description, content: `# ${name}\n\n${description}\n\n## Procedure\n1. Write steps that can be verified.\n\n## Verification\n- Check the result before answering.` });
      if (!result.ok) return this.showToast(result.error, 'error');
      this.refreshStatus();
      return this.openBody('Skills', this.skillsBody());
    }
    const skill = skills.find(action);
    if (!skill) return this.showToast(`skill not found: ${action}`, 'warn');
    return this.openBody(skill.name, [
      `${c.faint('slug')} ${c.text(skill.slug)}`,
      `${c.faint('description')} ${c.text(skill.description)}`,
      `${c.faint('tags')} ${c.text((skill.tags || []).join(', ') || '-')}`,
      '',
      ...skill.body.split('\n').map((line) => c.text(line)),
    ]);
  }

  hubBody() {
    const entries = skills.hubList();
    const lines = [c.brandBold('SKILLS HUB'), ''];
    if (!entries.length) lines.push(c.faint('Catalog is empty. Fill skills/hub.json or install directly from a URL.'));
    for (const entry of entries) {
      lines.push(`${c.brand(entry.id)} ${c.muted(entry.name)} ${c.faint(`· ${(entry.tags || []).join(', ')}`)}`);
      lines.push(`  ${c.faint(entry.description || '')}`);
    }
    lines.push('', c.faint('/hub install <id|URL> · /hub search <query>'));
    return lines;
  }

  async runHub(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || '').toLowerCase();
    const marketplace = require('../agent/marketplace');
    if (!action || action === 'menu') {
      return this.openActions('Skills Marketplace', [
        { label: 'Catalog', description: 'view available skills', action: 'open-command', value: 'hub', args: 'list' },
        { label: 'Search', description: 'search skill', action: 'prefill', value: '/hub search ' },
        { label: 'Install', description: 'install from an id or URL', action: 'prefill', value: '/hub install ' },
        { label: 'Update', description: 'update an installed skill', action: 'prefill', value: '/hub update ' },
        { label: 'Rollback', description: 'restore snapshot', action: 'prefill', value: '/hub rollback ' },
        { label: 'Doctor', description: 'audit marketplace', action: 'open-command', value: 'hub', args: 'doctor' },
      ]);
    }
    if (action === 'install' || action === 'update') {
      const source = parts.join(' ');
      if (!source) return this.showToast(`Pakai: /hub ${action} <id|URL>`, 'warn');
      return this.withBusy(`${action} skill`, async () => {
        const result = action === 'install'
          ? await marketplace.install(source, { onEvent: (event) => this.handleAgentEvent(event) })
          : await marketplace.update(source, { onEvent: (event) => this.handleAgentEvent(event) });
        if (!result.ok) return this.showToast(result.error, 'error');
        this.refreshStatus();
        this.showToast(`skill ${action === 'install' ? 'installed' : 'updated'}: ${result.skill?.name || source}`, 'success');
        this.openBody('Skills Marketplace', this.hubBody());
      });
    }
    if (action === 'rollback') {
      const result = marketplace.rollback(parts[0]);
      if (!result.ok) return this.showToast(result.error, 'warn');
      return this.showToast(`Rollback snapshot: ${result.id}`, 'success');
    }
    if (action === 'doctor') {
      const result = marketplace.doctor();
      return this.openBody('Skills Marketplace', marketplace.format(result).split('\n'), 'esc close');
    }
    if (action === 'search') {
      const items = marketplace.search(parts.join(' '));
      return this.openBody('Skills Marketplace', items.length ? items.map((entry) => `${entry.installed ? c.success('[x]') : c.faint('[ ]')} ${c.brand(entry.id)} ${c.muted(entry.description || '')}`) : [c.faint('No result.')]);
    }
    return this.openBody('Skills Marketplace', this.hubBody());
  }

  toolsetsBody() {
    const lines = [c.brandBold('TOOLSETS'), ''];
    for (const item of toolsets.summary()) {
      lines.push(`${item.enabled ? c.success('[x]') : c.faint('[ ]')} ${c.brand(item.id.padEnd(10))} ${c.muted(item.label)} ${c.faint(item.description)}`);
    }
    lines.push('', c.faint(`Total ${require('../agent/modern_tools').TOOLS.length} tool · ${require('../agent/capabilities').stats().total} capability · /toolset enable|disable <name>`));
    return lines;
  }

  runToolset(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    let action = (parts.shift() || '').toLowerCase();
    if (!action) return this.openToolsetPicker();
    if (action === 'list') return this.openBody('Toolsets', this.toolsetsBody());
    if (action === 'toggle') {
      const target = toolsets.summary().find((item) => item.id === parts[0]);
      if (!target) return this.showToast(`Toolset not found: ${parts[0]}`, 'warn');
      action = target.enabled ? 'disable' : 'enable';
    }
    if (!['enable', 'disable'].includes(action)) return this.showToast('Pakai: /toolset enable|disable <name>', 'warn');
    const result = action === 'enable' ? toolsets.enable(parts[0]) : toolsets.disable(parts[0]);
    if (!result.ok) return this.showToast(result.error, 'warn');
    this.refreshStatus();
    this.showToast(`Toolset ${action}: ${parts[0]}`, 'success');
    return this.openBody('Toolsets', this.toolsetsBody());
  }

  runCache(args) {
    const action = String(args || '').trim().toLowerCase();
    const promptCache = require('../provider/prompt_cache');
    if (!action || action === 'menu') {
      return this.openActions('Cache', [
        { label: 'Statistics', description: 'view tool and prompt cache stats', action: 'open-command', value: 'cache', args: 'stats' },
        { label: 'Clear', description: 'clear all caches', action: 'open-command', value: 'cache', args: 'clear' },
      ]);
    }
    if (action === 'clear') {
      cache.clear();
      promptCache.clear();
      this.showToast('tool and prompt caches cleared', 'success');
    }
    if (action !== 'stats') return this.openActions('Cache', [
      { label: 'Statistics', description: 'view tool and prompt cache stats', action: 'open-command', value: 'cache', args: 'stats' },
      { label: 'Clear', description: 'clear all caches', action: 'open-command', value: 'cache', args: 'clear' },
    ]);
    const prompt = promptCache.info();
    return this.openBody('Cache', [
      c.brandBold('tool cache'),
      JSON.stringify(cache.stats(), null, 2).split('\n').map((line) => c.text(line)),
      '',
      c.brandBold('prompt cache'),
      `${c.faint('enabled')} ${prompt.enabled ? c.success('yes') : c.faint('no')}`,
      `${c.faint('entries')} ${prompt.entries}/${prompt.maxEntries} ${c.faint('· hits')} ${prompt.hits} ${c.faint('· misses')} ${prompt.misses} ${c.faint('· hit rate')} ${Math.round(prompt.hitRate * 100)}%`,
      `${c.faint('saved chars')} ${prompt.savedChars} ${c.faint('· cached tokens')} ${prompt.cachedTokens}`,
      `${c.faint('ttl')} ${Math.round(prompt.ttlMs / 1000)}s`,
      '',
      c.faint('/cache clear to clear both'),
    ].flat());
  }

  guardrailsBody() {
    const usage = this.lastUsage || {};
    const guard = usage.guardrails || null;
    const lines = [c.brandBold('GUARDRAILS'), ''];
    if (guard) {
      lines.push(`${c.faint('repeat steer after')} ${c.text(String(guard.repeatSteerAfter))}`);
      lines.push(`${c.faint('repeat hard stop')} ${c.text(String(guard.repeatHardStop ?? false))} ${c.faint('after')} ${c.text(String(guard.repeatHardStopAfter ?? '-'))}`);
      lines.push(`${c.faint('failure hard stop')} ${c.text(String(guard.failureHardStop))} ${c.faint('after')} ${c.text(String(guard.failureHardStopAfter))}`);
      lines.push(`${c.faint('calls')} ${c.text(String(guard.calls))} ${c.faint('· steers')} ${c.text(String(guard.steers))} ${c.faint('· stops')} ${c.text(String(guard.stops))}`);
    } else {
      lines.push(c.faint('No turns yet. Run a task to see statistics.'));
    }
    lines.push('', c.brandBold('CACHE'));
    lines.push(JSON.stringify(cache.stats(), null, 2).split('\n').map((line) => c.text(line)).join('\n'));
    return lines;
  }

  statusBody() {
    const s = this.state.status || {};
    const gatewayLine = (gateway) => {
      if (gateway.running) return c.success(`active (PID ${gateway.pid})`);
      if (gateway.enabled) return c.warn('enabled but not running');
      return c.faint('off');
    };
    return [
      `${c.faint('agent')} ${c.text(s.agentName || 'Exelyn Babu')} ${c.faint('·')} ${c.text(s.version || '')}`,
      `${c.faint('provider')} ${c.text(s.provider || 'n/a')} ${c.faint('·')} ${s.providerConnected ? c.success('connected') : s.providerHasKey ? c.warn('key saved · not tested') : c.error('API key not set')}`,
      `${c.faint('model')} ${c.text(s.model || 'default')}`,
      `${c.faint('mode')} ${s.offline ? c.warn('offline · ollama') : c.text('online')} ${s.queueCount ? `${c.faint('· queue')} ${c.text(String(s.queueCount))}` : ''}`,
      `${c.faint('policy')} ${c.text(s.policy?.default || 'allow')} ${c.faint('· network')} ${s.policy?.network === false ? c.error('deny') : c.text('allow')}`,
      `${c.faint('usage')} ${c.text(`${s.usage?.estimatedTokens || 0} tok`)}${s.usage?.estimatedCost ? c.faint(` · $${Number(s.usage.estimatedCost).toFixed(4)}`) : ''}`,
      `${c.faint('project')} ${c.text(s.project ? `${s.project.id} · ${s.project.name}` : '-')}`,
      `${c.faint('folders')} ${c.text(String(s.project?.folders?.length || 0))}`,
      `${c.faint('approval')} ${s.approvalMode === 'full' ? c.error('full access') : s.autoApprove ? c.warn('auto') : c.text('manual')}`,
      `${c.faint('memory')} ${c.text(`${s.memory?.short || 0} short · ${s.memory?.long || 0} long · ${s.memory?.skills || 0} skills`)}`,
      `${c.faint('tools')} ${c.text(String(s.toolCount || 0))} ${c.faint('· toolsets')} ${c.text(String(s.toolsetCount || 0))} ${c.faint('· capabilities')} ${c.text(String(s.capabilityCount || 0))}`,
      `${c.faint('daemon')} ${s.daemon ? c.success('on') : c.faint('off')}`,
      `${c.faint('crew daemon')} ${s.crewDaemon?.running ? c.success(`on (PID ${s.crewDaemon.pid})`) : c.faint('off')}`,
      `${c.faint('autonomy')} ${autonomyKernel.status().started ? c.success('on') : c.faint('off')} ${c.faint('·')} ${c.text(String(autonomyKernel.status().missions.active))} active · ${c.text(String(autonomy.store.listJobs(1).length))} latest job`,
      `${c.faint('telegram')} ${gatewayLine(s.gateways?.telegram || {})}`,
      `${c.faint('whatsapp')} ${gatewayLine(s.gateways?.whatsapp || {})}`,
      '',
      `${c.faint('session')} ${c.text(this.session?.title || '')} ${c.faint('·')} ${c.text(`${this.session?.messages.length || 0} messages`)}`,
      `${c.faint('updated')} ${c.text(formatRelative(this.session?.updatedAt))}`,
    ];
  }

  aboutBody() {
    return [
      c.brandBold('EXELYN BABU'),
      c.muted('Terminal intelligence for Termux, Linux, and desktop terminals.'),
      '',
      `${c.faint('versi')} ${c.text(this.state.status.version || 'dev')}`,
      `${c.faint('agent')} ${c.text(this.state.status.agentName || 'Exelyn Babu')}`,
      `${c.faint('runtime')} ${c.text(`Node ${process.version}`)}`,
      `${c.faint('arsitektur')} ${c.text('modular multi-agent · orchestrator · RAG · memory · crew')}`,
      '',
      c.brandBold('FITUR'),
      ...Array.from(commands.groups().entries()).map(([group, list]) => `  ${c.brand(group)} ${c.faint(`${list.length} perintah`)}`),
      '',
      c.faint('All legacy CLI features remain available from this TUI, including build, fix, research, automation, crew, RAG, memory, daemon, gateway, update, plugins, and Termux:API.'),
    ];
  }

  doctorBody() {
    const checks = features.doctor();
    return checks.map((check) => {
      const mark = check.ok ? c.success(glyphs.ok) : c.warn(glyphs.fail);
      return `${mark} ${c.text(check.label.padEnd(20))} ${c.faint(check.detail)}`;
    });
  }

  logsBody() {
    if (this.activity.length === 0) return [c.faint('No activity log yet. Run a task first.')];
    return this.activity.slice(-250).map((line) => c.muted(line));
  }

  bannerBody() {
    const width = Math.max(20, Math.min(96, (this.term.size().cols || 80) - 8));
    return renderBanner(width, {
      version: this.state.status.version || '',
      provider: this.state.status.provider || '',
    });
  }

  memoryBody() {
    let memory;
    try {
      memory = require('../utils/memory_engine').loadMemory();
    } catch {
      return [c.error('failed membaca memory.')];
    }
    const lines = [];
    const section = (title, items, formatter) => {
      lines.push(c.brandBold(title));
      if (!items || items.length === 0) lines.push(`  ${c.faint('(empty)')}`);
      else for (const item of items) lines.push(`  ${formatter(item)}`);
      lines.push('');
    };
    let durable = '';
    try { durable = require('../utils/durable_memory').promptBlock(); } catch {}
    if (durable) {
      lines.push(c.brandBold('memory.md / USER.md'));
      for (const line of durable.split('\n').slice(0, 18)) lines.push(`  ${c.muted(line)}`);
      lines.push('');
    }
    const active = this.session?.workingMemory;
    if (active?.goal) {
      lines.push(c.brandBold('WORKING memory'));
      lines.push(`  ${c.faint('tujuan')} ${c.text(truncateAnsi(active.goal, 80))}`);
      if (active.artifacts?.length) {
        lines.push(`  ${c.faint('file')} ${c.text(active.artifacts.slice(-6).map((item) => item.path).join(', '))}`);
      }
      lines.push('');
    }
    section('SHORT-TERM', memory.short.slice(-10), (item) => `${c.muted('›')} ${c.text(truncateAnsi(item.input, 60))} ${c.faint(formatRelative(item.ts))}`);
    section('LONG-TERM', memory.long.slice(-10), (item) => `${c.muted('·')} ${c.text(truncateAnsi(item.content, 70))}`);
    section('SKILLS', memory.skills.slice(-10), (item) => `${c.muted('◆')} ${c.text(truncateAnsi(item.pattern, 60))} ${c.faint((item.roles || []).join(' → '))}`);
    lines.push(c.brandBold('PROFIL'));
    lines.push(`  ${c.faint('tone')} ${c.text(memory.profile?.tone || 'santai')}`);
    lines.push(`  ${c.faint('preferensi')} ${c.text((memory.profile?.preferences || []).join(', ') || '-')}`);
    return lines;
  }

  profileBody() {
    const profile = this.state.status.memory?.profile || {};
    return [
      `${c.faint('nama')} ${c.text(profile.name || process.env.USER_NAME || 'user')}`,
      `${c.faint('tone')} ${c.text(profile.tone || 'santai')}`,
      `${c.faint('preferensi')} ${c.text((profile.preferences || []).join(', ') || '-')}`,
      `${c.faint('updated')} ${c.text(profile.updatedAt || '-')}`,
      '',
      c.faint('The profile is updated automatically from detected speech style and preferences.'),
    ];
  }

  docsBody() {
    const docs = features.listDocuments();
    const lines = [c.brandBold('KNOWLEDGE BASE'), ''];
    if (docs.length === 0) {
      lines.push(c.faint('No documents yet. Use /learn <file.pdf|txt> to add one.'));
    } else {
      for (const doc of docs) {
        lines.push(`${c.muted('·')} ${c.text(doc.source)} ${c.faint(`${doc.chunks} chunks · ${formatRelative(doc.ts)}`)}`);
      }
    }
    return lines;
  }

  toolsBody() {
    const info = features.toolInfo();
    const lines = [
      c.brandBold('BUILT-IN TOOLS'),
      `${c.faint('total')} ${c.text(String(info.modern.length))} ${c.faint('· toolsets')} ${c.text(String(info.toolsetCount || 0))} ${c.faint('· skills')} ${c.text(String(info.skillCount || 0))} ${c.faint('· capabilities')} ${c.text(String(info.capabilityCount || 0))}`,
      ...info.modern.slice(0, 60).map((tool) => `  ${c.brand(String(tool.name).padEnd(18))} ${c.faint(`[${tool.toolset}]`)} ${c.muted(tool.description || '')}`),
      info.modern.length > 60 ? c.faint(`  … ${info.modern.length - 60} more tools`) : '',
      '',
      c.brandBold('PLUGIN'),
    ];
    if (info.plugins.length === 0) lines.push(`  ${c.faint('(none)')}`);
    for (const plugin of info.plugins) lines.push(`  ${c.brand(plugin.name.padEnd(14))} ${c.muted(plugin.description || '')}`);
    lines.push('', c.brandBold('TERMUX:API'));
    if (info.termux.length === 0) lines.push(`  ${c.faint('(unavailable)')}`);
    for (const tool of info.termux) lines.push(`  ${c.brand(tool.name.padEnd(14))} ${c.muted(tool.description || '')}`);
    lines.push('', c.faint('Run: /tool <name> <input>'));
    return lines;
  }

  quotaBody() {
    const rows = features.quotaInfo();
    const lines = [
      c.brandBold('KUOTA HARIAN'),
      c.faint('reset automatically tiap day. limit 0 berarti no dibatasi.'),
      '',
    ];
    for (const row of rows) {
      const used = `${row.used}${row.limit > 0 ? `/${row.limit}` : ''}`;
      const status = row.limit <= 0
        ? c.faint('unlimited')
        : row.exhausted
          ? c.error('HABIS')
          : c.success(`${row.remaining} sisa`);
      lines.push(`${c.brand(row.provider.padEnd(12))} ${c.text(used.padStart(8))} ${status}`);
    }
    lines.push('', c.faint('Atur limit: EXELYN_QUOTA_OPENROUTER=50, EXELYN_QUOTA_GROQ=1000, ...'));
    return lines;
  }

  statsBody() {
    const s = features.stats();
    const uptime = Math.floor(s.uptime);
    const hours = Math.floor(uptime / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);
    const seconds = uptime % 60;
    const memoryMb = (s.memory.heapUsed / 1024 / 1024).toFixed(1);
    return [
      `${c.faint('uptime')} ${c.text(`${hours}j ${minutes}m ${seconds}s`)}`,
      `${c.faint('requests')} ${c.text(String(s.requests || 0))}`,
      `${c.faint('chat')} ${c.text(String(s.chatCount || 0))}`,
      `${c.faint('build')} ${c.text(String(s.buildCount || 0))}`,
      `${c.faint('research')} ${c.text(String(s.reactCount || 0))}`,
      `${c.faint('errors')} ${c.text(String(s.errors || 0))}`,
      `${c.faint('heap')} ${c.text(`${memoryMb} MB`)}`,
      '',
      `${c.faint('log file')} ${c.text(require('../utils/logger').LOG_FILE)}`,
    ];
  }

  tasksBody() {
    const tasks = features.tasks();
    if (tasks.length === 0) return [c.faint('Task queue is empty. Use /task-add <description>.')];
    return [
      c.brandBold('TASK QUEUE'),
      '',
      ...tasks.slice(-20).reverse().map((task) => {
        const icon = { pending: c.warn('○'), running: c.brand('◐'), done: c.success(glyphs.ok), failed: c.error(glyphs.fail) }[task.status] || c.faint('?');
        return `${icon} ${c.text(truncateAnsi(task.input, 54))} ${c.faint(`${task.progress || 0}%`)}`;
      }),
    ];
  }

  openSessions() {
    const list = sessions.listSessions();
    const items = list.map((entry) => ({
      label: entry.title || 'New session',
      description: `${entry.count || 0} messages · ${formatRelative(entry.updatedAt)}`,
      active: this.session && entry.id === this.session.id,
      action: 'switch-session',
      value: entry.id,
    }));
    this.openOverlay({
      type: 'sessions',
      title: 'Sesi',
      items,
      footer: '↑↓ select · ⏎ open · n sesi new · esc close',
    });
  }

  openSettings() {
    this.setupOnboarding = false;
    const items = this.providerSetupItems();
    items.push({
      label: 'model',
      description: `now: ${this.state.status.model || 'default'} · select interactively`,
      action: 'open-command',
      value: 'model',
    });
    items.push({
      label: 'approval',
      description: `now: ${this.approvalLabel(this.approvalMode)} · select mode`,
      action: 'open-command',
      value: 'mode',
    });
    items.push({
      label: 'setup wizard',
      description: 'API key, model, and approval mode',
      action: 'open-command',
      value: 'setup',
    });
    this.openItems('Settings', items, '↑↓ select · ⏎ open · esc close');
    const active = items.findIndex((item) => item.active);
    if (active >= 0 && this.overlay) this.overlay.index = active;
  }

  pathOptions() {
    return { workspace: this.currentWorkspace(), project: this.currentProject() };
  }

  openRead(target) {
    if (!target) return this.showToast('Pakai: /read <file>', 'warn');
    let result;
    try {
      result = features.readFile(target, this.pathOptions());
    } catch (err) {
      return this.showToast(err.message, 'error');
    }
    if (!result.ok) return this.showToast(result.error, 'error');
    const lines = result.content.split('\n');
    const capped = lines.length > 800 ? [...lines.slice(0, 800), c.faint(`… ${lines.length - 800} more lines`)] : lines;
    this.openBody(`File · ${path.basename(result.path)}`, [c.faint(result.path), '', ...capped.map((line) => c.text(line))]);
  }

  openList(target) {
    let result;
    try {
      result = features.listDir(target || '.', this.pathOptions());
    } catch (err) {
      return this.showToast(err.message, 'error');
    }
    if (!result.ok) return this.showToast(result.error, 'error');
    const items = result.items.map((item) => ({
      label: item.type === 'dir' ? `${item.name}/` : item.name,
      description: item.type === 'dir' ? 'direktori' : `${item.size} B`,
      action: item.type === 'dir' ? 'list-dir' : 'read-file',
      value: path.join(result.path, item.name),
    }));
    this.openItems(`directory · ${result.path}`, items, '↑↓ select · ⏎ open · esc close');
  }

  runPlan(task) {
    return this.runAgent(task, { planOnly: true, recordUser: true });
  }

  openTodos() {
    const lines = this.todos.length
      ? this.todos.map((todo) => {
          const mark = todo.status === 'done' ? c.success('[x]') : todo.status === 'in_progress' ? c.brand('[>]') : c.faint('[ ]');
          return `${mark} ${c.muted(String(todo.id))}. ${c.text(todo.content)}`;
        })
      : [c.faint('No todo. Minta agent mengerjakan task multi-langkah.')];
    this.openBody('todo agent', lines);
  }

  openContext() {
    const info = contextInfo(this.session?.messages || []);
    const barWidth = Math.max(10, Math.min(40, (this.term?.size().cols || 80) - 24));
    const filled = Math.round((info.percent / 100) * barWidth);
    const bar = `${c.brand('█'.repeat(filled))}${c.faint('░'.repeat(Math.max(0, barWidth - filled)))}`;
    this.openBody('context window', [
      `${c.faint('terpakai')} ${c.text(`${info.used.toLocaleString('id-ID')} token`)} ${c.faint('/')} ${c.text(`${info.limit.toLocaleString('id-ID')}`)} ${c.faint(`(${info.percent}%)`)}`,
      bar,
      '',
      `${c.faint('messages')} ${c.text(String(this.session?.messages?.length || 0))}`,
      `${c.faint('estimate')} ${c.text('4 characters ≈ 1 token; rough UI estimate')}`,
      '',
      `${c.key('/compact')} ${c.muted('compact session history')}`,
    ]);
  }

  compactContext() {
    if (!this.session) return;
    const before = this.session.messages.length;
    this.session.messages = compactMessages(this.session.messages, 12);
    this.state.messages = this.session.messages;
    this.refreshStatus();
    this.saveSession();
    this.addMessage({
      role: 'system',
      content: `context summarized: ${before} messages → ${this.session.messages.length} messages.`,
    });
    this.showToast('context diringkas', 'success');
  }

  runRollback(args) {
    if (this.busy) return this.showToast('Wait for the running task to finish', 'warn');
    const checkpoints = require('../agent/checkpoints');
    const id = String(args || '').trim();
    if (id) {
      const result = checkpoints.restore(id);
      if (result.ok) {
        this.showToast(`checkpoint dipulihkan: ${result.path}`, 'success', 6000);
        this.addMessage({ role: 'system', content: `checkpoint ${id} dipulihkan: ${result.path}` });
      } else {
        this.showToast(result.error, 'error');
      }
      return;
    }
    const items = checkpoints.list(30);
    if (!items.length) return this.openBody('Checkpoints', [c.faint('No checkpoints yet. Checkpoints are created automatically before write/edit.')]);
    this.openItems('Checkpoints', items.map((item) => ({
      label: item.id,
      description: `${new Date(item.ts).toLocaleString('id-ID')} · ${item.label}`,
      action: 'open-command',
      value: 'rollback',
      args: item.id,
    })), '↑↓ select · ⏎ restore · esc close');
  }

  openCuratorSkillMenu(skill) {
    if (!skill) return this.showToast('skill no found', 'warn');
    const slug = skill.slug || skill;
    this.openItems(`Curator · ${slug}`, [
      { label: 'Pin', description: 'do not auto-archive', action: 'open-command', value: 'curator', args: `pin ${slug}` },
      { label: 'Unpin', description: 'allow auto-archive', action: 'open-command', value: 'curator', args: `unpin ${slug}` },
      { label: 'Lock', description: 'lock against changes', action: 'open-command', value: 'curator', args: `lock ${slug}` },
      { label: 'Unlock', description: 'open lock', action: 'open-command', value: 'curator', args: `unlock ${slug}` },
      { label: 'Archive', description: 'archive skill', action: 'open-command', value: 'curator', args: `archive ${slug}` },
      { label: 'Restore', description: 'restore from archive', action: 'open-command', value: 'curator', args: `restore ${slug}` },
      { label: 'Rollback', description: 'kembalikan snapshot', action: 'open-command', value: 'curator', args: `rollback ${slug}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openCuratorPicker(action) {
    const items = require('../agent/curator').status().items;
    if (!items.length) return this.openBody('skill curator', 'No skills yet.');
    this.openItems(`Select skill · ${action}`, items.map((item) => ({
      label: item.slug,
      description: `${item.state} · ${item.age_days}d · used ${item.uses}`,
      action: 'open-command',
      value: 'curator',
      args: `${action} ${item.slug}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openCuratorMenu() {
    const report = require('../agent/curator').status();
    this.openItems('skill curator', [
      { label: 'Status', description: 'lihat kesehatan semua skill', action: 'open-command', value: 'curator', args: 'status' },
      { label: 'Run curator', description: 'scan stale skills and archive', action: 'open-command', value: 'curator', args: 'run' },
      { label: 'Ledger', description: 'view action history', action: 'open-command', value: 'curator', args: 'ledger' },
      { label: 'Backups', description: 'view snapshots', action: 'open-command', value: 'curator', args: 'backups' },
      ...report.items.map((item) => ({
        label: item.slug,
        description: `${item.state} · ${item.age_days}d · used ${item.uses}`,
        action: 'open-command',
        value: 'curator',
        args: `skill ${item.slug}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runCurator(args) {
    const curator = require('../agent/curator');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts.shift() || 'menu').toLowerCase();
    const value = parts.join(' ');
    if (sub === 'menu') return this.openCuratorMenu();
    if (sub === 'skill') {
      return this.openCuratorSkillMenu(curator.status().items.find((item) => item.slug === parts[0]));
    }
    if (sub === 'status') {
      const report = curator.status();
      const lines = report.items.map((item) => `${item.state === 'archive-due' || item.state === 'stale-due' ? c.warn(item.state) : item.state} ${c.key(item.slug)} · ${item.age_days}d · used ${item.uses}${item.pinned ? ' · pinned' : ''}${item.locked ? ' · locked' : ''}`);
      return this.openBody('skill curator', [
        `interval ${report.settings.intervalDays}d · stale ${report.settings.staleDays}d · archive ${report.settings.archiveDays}d · consolidate ${report.settings.consolidate ? 'on' : 'off'}`,
        '',
        ...(lines.length ? lines : [c.faint('No skills yet.')]),
        '',
        c.faint('Pakai /curator run|pin|unpin|lock|unlock|archive|restore|ledger|backups|rollback.'),
      ]);
    }
    if (sub === 'run') {
      curator.run({ force: true }).then((report) => this.openBody('Curator run', [curator.format(report)])).catch((err) => this.showToast(err.message, 'error'));
      return;
    }
    if (sub === 'ledger') {
      const items = curator.ledger(30);
      return this.openBody('Curator ledger', items.length ? items.map((item) => `${c.key(item.id || '-')} ${new Date(item.ts).toLocaleString('id-ID')} ${item.actor} ${item.action} ${item.skill}${item.evidence?.backup ? ` · backup ${item.evidence.backup}` : ''}`) : [c.faint('Ledger is empty.')]);
    }
    if (sub === 'backups') {
      const items = curator.snapshots();
      return this.openBody('Curator backups', items.length ? items.map((item) => `${item.id} · ${item.reason || ''}`) : [c.faint('No snapshot.')]);
    }
    if (!value) return this.openCuratorPicker(sub);
    const actions = {
      pin: () => curator.pin(value),
      unpin: () => curator.unpin(value),
      lock: () => curator.lock(value),
      unlock: () => curator.unlock(value),
      archive: () => curator.archive(value),
      restore: () => curator.restore(value),
      rollback: () => curator.rollback(value),
    };
    if (!actions[sub]) return this.showToast(`Subcommand curator no dikenal: ${sub}`, 'warn');
    const result = actions[sub]();
    if (result.ok) this.showToast(`Curator ${sub}: ${value}`, 'success');
    else this.showToast(result.error || 'Curator failed', 'error');
  }

  openReviewTaskMenu(item) {
    this.openItems(`review · ${item.id}`, [
      { label: 'Approve', description: 'receive perubahan', action: 'open-command', value: 'review', args: `approve ${item.id}` },
      { label: 'Reject', description: 'reject perubahan', action: 'open-command', value: 'review', args: `reject ${item.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openReviewPicker(action) {
    const items = require('../agent/background_review').pending();
    if (!items.length) return this.openBody('background review', 'No review waiting for approval.');
    this.openItems(`Select review · ${action}`, items.map((item) => ({
      label: item.id,
      description: item.op === 'memory' ? 'memory' : 'skill',
      action: 'open-command',
      value: 'review',
      args: `${action} ${item.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openReviewMenu() {
    const review = require('../agent/background_review');
    const items = review.pending();
    const cfg = review.settings();
    this.openItems('background review', [
      { label: 'Status', description: `enabled ${cfg.enabled ? 'on' : 'off'} · pending ${items.length}`, action: 'open-command', value: 'review', args: 'status' },
      ...items.map((item) => ({
        label: item.id,
        description: item.op === 'memory' ? 'memory' : 'skill',
        action: 'open-command',
        value: 'review',
        args: `item ${item.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runReview(args) {
    const review = require('../agent/background_review');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts.shift() || 'menu').toLowerCase();
    const id = parts.shift() || '';
    if (sub === 'menu') return this.openReviewMenu();
    if (sub === 'item') {
      const item = require('../agent/background_review').pending().find((entry) => entry.id === id);
      if (!item) return this.showToast('review no found', 'warn');
      return this.openReviewTaskMenu(item);
    }
    if (sub === 'status' || sub === 'pending') {
      const items = review.pending();
      const cfg = review.settings();
      const lines = items.length
        ? items.map((item) => item.op === 'memory'
          ? `${c.key(item.id)} · memory ${item.payload?.action || 'add'} ${item.payload?.target || 'memory'}`
          : `${c.key(item.id)} · ${item.payload?.memory?.length || 0} memory · ${item.payload?.skills?.length || 0} skill`)
        : [c.faint('No review waiting for approval.')];
      return this.openBody('background review', [
        `enabled ${cfg.enabled ? 'on' : 'off'} · memory every ${cfg.memoryEvery} turns · skill every ${cfg.skillEvery} tool calls · write approval ${cfg.writeApproval ? 'on' : 'off'}`,
        '',
        ...lines,
        '',
        c.faint('Use /review approve <id> or /review reject <id>.'),
      ]);
    }
    if (!id) return this.openReviewPicker(sub);
    const result = sub === 'approve' ? review.approve(id) : sub === 'reject' ? review.reject(id) : { ok: false, error: `Subcommand no dikenal: ${sub}` };
    if (result.ok) this.showToast(`review ${sub}: ${id}`, 'success');
    else this.showToast(result.error || 'review failed', 'error');
  }

  runHyper(args) {
    const core = require('../agent/hyper_autonomy/core');
    const metrics = require('../agent/hyper_autonomy/metrics');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts.shift() || 'status').toLowerCase();
    const rest = parts.join(' ').trim();
    if (sub === 'status') {
      const value = core.status();
      return this.openBody('Hyper Autonomy', [
        `enabled ${value.enabled ? 'on' : 'off'} · started ${value.started ? 'yes' : 'no'} · state ${value.stateDir}`,
        `routes ${value.route.routes || 0} · fast ${value.route.fastRoutes || 0} · shadows ${value.route.shadowRuns || 0}/${value.route.shadowWins || 0} · swarms ${value.route.swarmRuns || 0}/${value.route.swarmConsensus || 0}`,
        `staged ${value.staging.entries || 0} · cache hits ${value.route.cacheHits || 0} · a2a ${value.route.a2aDiscovered || 0} (${value.route.a2aBlocked || 0} blocked)`,
        `guardian ${value.guardian.available?.ok ? 'ready' : value.guardian.available?.reason || 'unknown'} · ${value.guardian.available?.used || 0}/${value.guardian.available?.max || 0} this hour`,
        '',
        c.faint('The router is always-on. Heavy shadow/swarm execution is budget-gated and fail-closed.'),
      ]);
    }
    if (sub === 'route') {
      if (!rest) return this.showToast('Usage: /hyper route <task>', 'warn');
      const value = core.route(rest);
      return this.openBody('Hyper Route', [
        `mode ${value.mode} · risk ${value.risk} · complexity ${value.complexity}`,
        `domains ${value.domains.join(', ') || '(none)'} · engines ${value.engines.join(', ')}`,
        `latency ${value.latencyMs}ms · ${value.reason}`,
      ]);
    }
    if (sub === 'staged') {
      if (!rest) return this.openBody('Staging Cache', [JSON.stringify(require('../agent/hyper_autonomy/intent_predictor').status(), null, 2)]);
      const value = core.staged(rest);
      return this.openBody('Staging Match', [
        `hit ${value.hit ? 'yes' : 'no'} · score ${value.score} · ${value.latencyMs}ms`,
        value.entry ? `${value.entry.kind} · ${value.entry.task}` : c.faint('No matching staged draft.'),
        value.entry ? String(value.entry.draft || '').slice(0, 2000) : '',
      ].filter(Boolean));
    }
    if (sub === 'metrics') {
      return this.openBody('Hyper Metrics', [JSON.stringify(metrics.status(), null, 2)]);
    }
    if (sub === 'learning') {
      return this.openBody('Router Learning', [JSON.stringify(require('../agent/hyper_autonomy/router_learning').status(), null, 2)]);
    }
    if (sub === 'delivery') {
      const plan = require('../agent/hyper_autonomy/delivery_autopilot').plan({ command: rest });
      return this.openBody('Delivery Autopilot', [
        `mode ${plan.mode} · command ${plan.command || '(none)'}`,
        `steps ${plan.steps.join(' → ')}`,
        `approvals push=${plan.approvals.push} pr=${plan.approvals.pr}`,
        '',
        c.faint(plan.note),
      ]);
    }
    if (sub === 'memory') {
      const result = require('../agent/hyper_autonomy/memory_consolidator').run({ workspace: this.currentWorkspace(), max: 50 });
      return this.openBody('Memory Consolidation', [
        `kept ${result.kept} · removed ${result.removed} · dry-run ${result.dryRun ? 'yes' : 'no'}`,
        JSON.stringify(result.entries.slice(-5), null, 2),
      ]);
    }
    if (sub === 'docs') {
      const result = require('../agent/hyper_autonomy/docs_sync').audit({ root: this.currentWorkspace() });
      return this.openBody('Docs Audit', result.ok
        ? [`checked ${result.checked} paths across ${result.docs} docs · ok`]
        : result.missing.map((item) => `${item.doc}: ${item.target}`));
    }
    if (sub === 'ops') {
      const ops = require('../agent/hyper_autonomy/ops');
      const action = (parts.shift() || '').toLowerCase();
      if (!action) {
        return this.openBody('Advanced Ops', [
          ops.list().join(', '),
          '',
          c.faint('Usage: /hyper ops <action> [json]. Example: /hyper ops flake {"samples":[{"ok":true},{"ok":false}]}'),
        ]);
      }
      let payload = {};
      const raw = parts.join(' ').trim();
      if (raw) {
        try {
          payload = JSON.parse(raw);
        } catch {
          return this.showToast('Advanced ops payload must be valid JSON.', 'warn', 5000);
        }
      }
      const show = (value) => this.openBody(
        `Advanced Ops · ${action}`,
        JSON.stringify(value, null, 2).split('\n').slice(0, 240)
      );
      let value;
      try {
        value = ops.dispatch(action, payload);
      } catch (error) {
        return this.showToast(error.message || String(error), 'error', 5000);
      }
      if (value && typeof value.then === 'function') {
        return value.then(show).catch((error) => this.showToast(error.message || String(error), 'error', 5000));
      }
      return show(value);
    }
    if (sub === 'discover') {
      const value = core.discover({ need: rest });
      return this.openBody('A2A / MCP Discovery', value.candidates.length
        ? value.candidates.map((item) => `${item.gate.ok ? 'OK' : 'BLOCK'} · ${item.name} · ${item.gate.reasons.join('; ') || 'safe'}`)
        : [c.faint('No catalog candidate found.')]);
    }
    return this.showToast(`Unknown hyper command: ${sub}`, 'warn');
  }

  runEvolution(args) {
    const core = require('../agent/autonomic/core');
    const queue = require('../agent/autonomic/evolution_queue');
    const trust = require('../agent/autonomic/trust_kernel');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts.shift() || 'status').toLowerCase();
    const id = parts.shift() || '';
    if (sub === 'status') {
      const status = core.status();
      const health = status.telemetry?.health || {};
      const q = status.queue || {};
      const model = status.selfModel || {};
      return this.openBody('Autonomic Evolution', [
        `enabled ${status.enabled ? 'on' : 'off'} · started ${status.started ? 'yes' : 'no'} · frozen ${status.frozen ? 'yes' : 'no'} · worker ${status.worker ? 'on' : 'off'}`,
        `health ${health.successRate == null ? 'n/a' : `${Math.round(health.successRate * 100)}%`} · tools ${health.tools || 0} · failures ${health.failures || 0} · gaps ${health.capabilityGaps || 0}`,
        `queue ${q.total || 0} · queued ${q.queued || 0} · waiting human ${q.waitingHuman || 0} · done ${q.done || 0} · failed ${q.failed || 0}`,
        `guardian ${status.guardian?.available?.ok ? 'ready' : status.guardian?.available?.reason || 'unknown'} · used ${status.guardian?.available?.used || 0}/${status.guardian?.available?.max || 0} this hour`,
        `self-model ${model.modules || 0} modules · ${model.tools || 0} tools · ${model.skills || 0} skills · evolutions ${model.evolutionCount || 0}`,
        `trust ${status.trust?.ok ? 'valid' : 'changed or missing'} · telemetry ${status.telemetry?.health?.sqlite ? 'sqlite' : 'jsonl'}`,
        '',
        c.faint('Red-zone changes wait for /evolution approve <id>. Everything else applies automatically after the verification gate.'),
      ]);
    }
    if (sub === 'queue') {
      const items = queue.list(20);
      return this.openBody('Evolution Queue', items.length
        ? items.map((item) => `${c.key(item.id)} · ${item.status} · ${item.zone} · ${item.kind} · ${item.problem.slice(0, 100)}`)
        : [c.faint('Queue is empty.')]);
    }
    if (sub === 'changelog') {
      const entries = core.changelog(20);
      return this.openBody('Evolution Changelog', entries.length ? entries : [c.faint('No evolution has been applied yet.')]);
    }
    if (sub === 'freeze' || sub === 'unfreeze') {
      core.freeze(sub === 'freeze', 'tui', sub === 'freeze' ? 'manual freeze' : '');
      return this.showToast(`autonomic ${sub}`, 'success');
    }
    if (sub === 'trust') {
      if (id === 'refresh') {
        const lock = trust.refresh();
        return this.openBody('Trust Kernel', [
          `refreshed ${lock.createdAt} · protected ${Object.keys(lock.files || {}).length}`,
          '',
          c.faint('The current protected files are now the trusted baseline.'),
        ]);
      }
      const value = trust.status();
      return this.openBody('Trust Kernel', [
        `protected ${value.protectedCount} · valid ${value.ok ? 'yes' : 'no'}`,
        value.changed?.length ? `changed: ${value.changed.join(', ')}` : c.faint('no protected file changed'),
        value.missing?.length ? `missing: ${value.missing.join(', ')}` : '',
        '',
        c.faint('A changed trust kernel blocks automatic red-zone evolution. Review it manually.'),
        c.faint('Use /evolution trust refresh after reviewing the changed files.'),
      ].filter(Boolean));
    }
    if (sub === 'approve' || sub === 'reject') {
      if (!id) return this.showToast(`Usage: /evolution ${sub} <id>`, 'warn');
      const updated = core.approve(id, sub === 'approve' ? 'approve' : 'reject', 'tui');
      return this.showToast(updated ? `evolution ${sub}: ${id}` : 'proposal not found', updated ? 'success' : 'error');
    }
    return this.showToast(`Unknown evolution command: ${sub}`, 'warn');
  }

  runGoal(args) {
    const goals = require('../agent/goals');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || '').toLowerCase();
    const rest = parts.slice(1).join(' ');
    if (!parts.length || sub === 'menu') {
      return this.openActions('Goal', [
        { label: 'Status', description: 'view the active goal', action: 'open-command', value: 'goal', args: 'status' },
        { label: 'Pause', description: 'hentikan temporary', action: 'open-command', value: 'goal', args: 'pause' },
        { label: 'Resume', description: 'lanjutkan goal', action: 'open-command', value: 'goal', args: 'resume' },
        { label: 'Clear', description: 'delete goal', action: 'open-command', value: 'goal', args: 'clear' },
        { label: 'Set max turn', description: 'change the turn limit', action: 'prefill', value: '/goal max ' },
        { label: 'new goal', description: 'create a new objective', action: 'prefill', value: '/goal ' },
      ]);
    }
    if (sub === 'status') {
      return this.openBody('Goal', [goals.format(goals.status(this.session.id))]);
    }
    if (sub === 'pause' || sub === 'resume' || sub === 'clear') {
      const result = goals[sub](this.session.id);
      this.showToast(result ? `goal ${sub}` : 'goal no found', result ? 'success' : 'warn');
      return;
    }
    if (sub === 'gate') {
      if (!rest) return this.showToast('Pakai: /goal gate <shell command>', 'warn');
      const result = goals.addGate(this.session.id, rest);
      this.showToast(result.ok ? 'Gate ditambahkan' : result.error, result.ok ? 'success' : 'error');
      return;
    }
    if (sub === 'max') {
      const max = Number(rest);
      if (!max) return this.showToast('Pakai: /goal max <n>', 'warn');
      const goal = goals.load(this.session.id);
      if (!goal) return this.showToast('No goal yet', 'warn');
      goal.maxTurns = max;
      goals.save(goal);
      this.showToast(`Max turn goal: ${max}`, 'success');
      return;
    }
    const text = String(args || '').trim();
    if (!text) return this.showToast('Pakai: /goal <objective> [--outcome ...] [--verification ...] [--gate ...] [--max N]', 'warn');
    const parsed = goals.parseArgs(text);
    if (!parsed.text) return this.showToast('Objective goal wajib diisi.', 'warn');
    goals.create(this.session.id, parsed.text, parsed);
    return this.runAgent(parsed.text, { goalActive: true, recordUser: true });
  }

  runLoop(args) {
    const loops = require('../agent/loops');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || '').toLowerCase();
    if (!parts.length || sub === 'menu') {
      return this.openActions('Loop', [
        { label: 'Status', description: 'view the active loop', action: 'open-command', value: 'loop', args: 'status' },
        { label: 'Stop', description: 'hentikan loop', action: 'open-command', value: 'loop', args: 'stop' },
        { label: 'Pause', description: 'jeda loop', action: 'open-command', value: 'loop', args: 'pause' },
        { label: 'Resume', description: 'lanjutkan loop', action: 'open-command', value: 'loop', args: 'resume' },
        { label: 'new loop', description: 'interval and prompt', action: 'prefill', value: '/loop ' },
      ]);
    }
    if (sub === 'status') {
      return this.openBody('Loop', [loops.format(loops.status(this.session.id))]);
    }
    if (sub === 'stop' || sub === 'pause' || sub === 'resume') {
      const result = loops[sub](this.session.id, this.loopContext());
      this.showToast(result.ok ? `loop ${sub}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    const options = loops.parseArgs(parts.join(' '));
    if (!options.prompt) return this.showToast('Pakai: /loop [interval] <prompt> [--times N] [--until ...] [--self-paced]', 'warn');
    const result = loops.start({ sessionId: this.session.id, ...options }, this.loopContext());
    if (result.ok) this.showToast(`loop active tiap ${options.interval}${options.times ? ` · ${options.times}x` : ''}. Use /loop stop to stop.`, 'success', 6000);
    else this.showToast(result.error, 'error');
  }

  loopContext() {
    return {
      stream: true,
      mode: this.mode,
      autoApprove: this.autoApprove,
      fullAccess: this.fullAccess,
      approvalMode: this.approvalMode,
      sessionId: this.session.id,
      project: this.currentProject(),
      workspace: this.currentWorkspace(),
      approve: (request) => this.requestApproval(request),
      onEvent: (event) => this.handleAgentEvent(event),
    };
  }

  runScratch(args) {
    const scratch = require('../agent/workspace_scratch');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts.shift() || 'menu').toLowerCase();
    const turnId = this.lastTurnId || this.turnId;
    const workspace = this.currentWorkspace();
    if (sub === 'menu') {
      return this.openActions('Scratch workspace', [
        { label: 'Status', description: 'lihat file scratch', action: 'open-command', value: 'scratch', args: 'status' },
        { label: 'Keep', description: 'keep artifact', action: 'open-command', value: 'scratch', args: 'keep' },
        { label: 'Cleanup', description: 'delete scratch', action: 'open-command', value: 'scratch', args: 'cleanup' },
      ]);
    }
    if (sub === 'status') {
      const state = scratch.status(turnId, workspace);
      return this.openBody('Scratch workspace', [
        `turn: ${turnId || '(none)'}`,
        `dir: ${state.dir}`,
        `keep: ${state.keep}`,
        '',
        ...(state.files.length ? state.files : [c.faint('Kosong.')]),
      ]);
    }
    if (sub === 'keep') {
      const result = scratch.keep(turnId, workspace, { artifacts: parts });
      const extra = result.artifacts?.files?.length ? ` · artifact ${result.artifacts.files.length}` : '';
      return this.showToast(`Scratch dipertahankan: ${result.dir}${extra}`, 'success');
    }
    if (sub === 'cleanup') {
      const result = scratch.cleanup(turnId, workspace, { force: true });
      return this.showToast(`Scratch dibersihkan (${result.removed} file)`, 'success');
    }
    this.showToast('Pakai: /scratch [status|keep|cleanup]', 'warn');
  }

  runApprovals(args) {
    const raw = String(args || '').trim().toLowerCase();
    if (!raw) return this.openApprovalMode();
    const action = raw;
    if (action === 'on') return this.setApprovalMode('auto');
    if (action === 'off') return this.setApprovalMode('manual');
    if (action === 'bebas' || action === 'full') return this.setApprovalMode('full');
    if (action !== 'status') {
      this.showToast('Pakai: /approvals [on|off|full|status]', 'warn');
      return;
    }
    return this.openBody('Mode persetujuan', this.approvalModeBody());
  }

  async runLearn(target) {
    if (!target) return this.showToast('Pakai: /learn <file>', 'warn');
    let resolved;
    try {
      resolved = features.resolvePath(target, this.pathOptions());
    } catch (err) {
      return this.showToast(err.message, 'error');
    }
    await this.withBusy(`membaca ${path.basename(target)}`, async () => {
      const result = await features.ingestDocument(resolved);
      if (result.ok) {
        this.addMessage({
          role: 'system',
          content: `Document "${result.source}" saved · ${result.chunks} chunks. You can now ask about it in chat.`,
        });
      } else {
        this.addMessage({ role: 'error', content: `Gagal membaca dokumen: ${result.error}` });
      }
    });
  }

  async runToolCommand(args) {
    const [name, ...rest] = String(args || '').split(/\s+/);
    if (!name) return this.showToast('Pakai: /tool <name> <input>', 'warn');
    await this.withBusy(`menjalankan ${name}`, async () => {
      const result = await features.runTool(name, rest.join(' '));
      if (result.ok) this.addMessage({ role: 'tool', name, content: result.output });
      else this.addMessage({ role: 'error', content: result.error });
    });
  }

  runDaemon(args) {
    const action = String(args || 'menu').split(/\s+/)[0].toLowerCase();
    if (action === 'menu') {
      return this.openActions('Daemon', [
        { label: 'Status', description: 'lihat daemon dan queue', action: 'open-command', value: 'daemon', args: 'status' },
        { label: 'Start', description: 'start the daemon', action: 'open-command', value: 'daemon', args: 'start' },
        { label: 'Stop', description: 'hentikan daemon', action: 'open-command', value: 'daemon', args: 'stop' },
      ]);
    }
    if (action === 'start') {
      const result = features.daemonStart();
      this.refreshStatus();
      this.showToast(result.ok ? `Daemon on${result.pid ? ` (PID ${result.pid})` : ''}` : result.error, result.ok ? 'success' : 'error');
      return;
    }
    if (action === 'stop') {
      const result = features.daemonStop();
      this.refreshStatus();
      this.showToast(result.ok ? `Daemon dihentikan (PID ${result.pid})` : result.error, result.ok ? 'success' : 'error');
      return;
    }
    const status = features.daemonStatus();
    const tasks = features.tasks();
    this.openBody('Daemon', [
      `${c.faint('status')} ${status.running ? c.success(`on (PID ${status.pid})`) : c.faint('off')}`,
      `${c.faint('queue')} ${c.text(`${tasks.length} task`)}`,
      '',
      `${c.faint('start')} ${c.key('/daemon start')}`,
      `${c.faint('stop')} ${c.key('/daemon stop')}`,
    ]);
  }

  runCrewDaemon(args) {
    const parts = String(args || 'menu').split(/\s+/);
    const action = (parts[0] || 'menu').toLowerCase();
    const rest = parts.slice(1).join(' ');
    if (action === 'menu') {
      return this.openActions('Crew daemon', [
        { label: 'Status', description: 'lihat crew daemon', action: 'open-command', value: 'crew-daemon', args: 'status' },
        { label: 'Start', description: 'start the crew daemon', action: 'open-command', value: 'crew-daemon', args: 'start' },
        { label: 'Stop', description: 'hentikan crew daemon', action: 'open-command', value: 'crew-daemon', args: 'stop' },
        { label: 'Log', description: 'lihat log terakhir', action: 'open-command', value: 'crew-daemon', args: 'log' },
        { label: 'add task', description: 'tambahkan task to crew', action: 'prefill', value: '/crew-daemon add ' },
      ]);
    }
    if (action === 'start') {
      const result = features.crewDaemonStart();
      this.refreshStatus();
      this.showToast(result.ok ? `Crew daemon on${result.pid ? ` (PID ${result.pid})` : ''}` : result.error, result.ok ? 'success' : 'error');
      return;
    }
    if (action === 'stop') {
      const result = features.crewDaemonStop();
      this.refreshStatus();
      this.showToast(result.ok ? `Crew daemon dihentikan (PID ${result.pid})` : result.error, result.ok ? 'success' : 'error');
      return;
    }
    if (action === 'add') {
      if (!rest) return this.showToast('Pakai: /crew-daemon add <task>', 'warn');
      const task = features.crewDaemonAdd(rest);
      this.showToast(`Task crew ditambahkan (ID ${task.id})`, 'success');
      return;
    }
    if (action === 'log') {
      const lines = features.crewDaemonLog(120);
      this.openBody('Crew daemon log', lines.length ? lines.map((line) => c.muted(line)) : [c.faint('log is empty.')]);
      return;
    }
    const status = features.crewDaemonStatus();
    const lines = [
      `${c.faint('status')} ${status.running ? c.success(`on (PID ${status.pid})`) : c.faint('off')}`,
      `${c.faint('queue')} ${c.text(`${status.counts.pending} pending · ${status.counts.running} running · ${status.counts.done} done · ${status.counts.failed} failed`)}`,
      '',
      ...status.tasks.slice(-10).reverse().map((task) => {
        const icon = { pending: '○', running: '◐', done: glyphs.ok, failed: glyphs.fail }[task.status] || '?';
        return `${c.muted(icon)} ${c.text(truncateAnsi(task.desc, 60))}`;
      }),
    ];
    this.openBody('Crew daemon', lines);
  }

  async runUpdate() {
    await this.withBusy('memeriksa update', async () => {
      const check = features.checkUpdate();
      if (check.error) {
        this.addMessage({ role: 'error', content: `Update check failed: ${check.error}` });
        return;
      }
      if (!check.updateAvailable) {
        this.addMessage({ role: 'system', content: `Sudah versi terbaru (${this.state.status.version || 'dev'}).` });
        return;
      }
      this.state.busyLabel = 'memasang update';
      this.dirty = true;
      const result = features.applyUpdate();
      if (result.success) {
        this.addMessage({ role: 'system', content: `Update succeeded to ${result.version}. Restart the TUI to use the new version.` });
      } else {
        this.addMessage({ role: 'error', content: `Update failed: ${result.error}` });
      }
    });
  }

  async runCheckUpdate() {
    await this.withBusy('memeriksa update', async () => {
      const check = features.checkUpdate();
      if (check.error) this.addMessage({ role: 'error', content: `Update check failed: ${check.error}` });
      else if (check.updateAvailable) this.addMessage({ role: 'system', content: `Update tersedia: ${check.local} → ${check.remote}. Jalankan /update.` });
      else this.addMessage({ role: 'system', content: 'already version terbaru.' });
    });
  }

  async runChangelog() {
    await this.withBusy('mengambil changelog', async () => {
      const log = features.changelog();
      this.openBody('Changelog', String(log || '').split('\n').map((line) => c.muted(line)));
    });
  }

  async runBuildBinary() {
    await this.withBusy('compile single binary', async () => {
      const result = await require('../agent/sandbox').run('bash build.sh', { cwd: ROOT, fullAccess: true, timeout: 300000 });
      const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
      if (result.code === 0) {
        this.addMessage({ role: 'system', content: `Build binary finished.\n${output.slice(-1200)}` });
      } else {
        this.addMessage({ role: 'error', content: `Binary build failed.\n${output.slice(-1200)}` });
      }
    });
  }

  async runClean(args) {
    if (String(args || '').trim() !== 'confirm') {
      this.showToast('This deletes memory, logs, and .env. Run /clean confirm.', 'warn', 6000);
      return;
    }
    await this.withBusy('membersihkan data lokal', async () => {
      const result = await require('../agent/sandbox').run('bash clean.sh', { cwd: ROOT, fullAccess: true, timeout: 300000 });
      const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
      this.addMessage({
        role: result.code === 0 ? 'system' : 'error',
        content: `${result.code === 0 ? 'Cleanup finished.' : 'Cleanup failed.'}\n${output.slice(-1200)}`,
      });
    });
  }

  async runProvider(args = '') {
    const registry = require('../provider/registry');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();

    if (action === 'menu') {
      const items = [
        { label: 'List providers', description: 'status of every provider', action: 'open-command', value: 'provider', args: 'list' },
        { label: 'Test provider', description: 'check the connection and models', action: 'open-command', value: 'provider', args: 'test' },
        { label: 'Connect 1-click', description: 'OpenRouter / Hugging Face OAuth', action: 'open-command', value: 'auth', args: '' },
        { label: 'All models', description: 'combined models from all connected providers', action: 'open-command', value: 'models', args: 'all' },
        { label: 'Refresh models', description: 'fetch the catalog again for the active provider', action: 'open-command', value: 'models', args: '' },
        { label: 'Disconnect provider', description: 'remove the key/OAuth from the vault', action: 'open-command', value: 'provider', args: 'remove' },
        { label: 'Open Settings', description: 'provider, model, approval', action: 'open-command', value: 'settings', args: '' },
        ...this.providerSetupItems(),
      ];
      return this.openActions('Provider Hub', items);
    }
    if (action === 'list') {
      const status = features.providerStatus();
      const lines = [
        `${c.faint('active')} ${c.brand(features.currentProvider())} ${c.faint('·')} ${c.text(features.resolveModel('default'))}`,
        `${c.faint('policy')} ${c.muted(features.providerPolicy())}`,
        '',
        ...status.map((item) => {
          const mark = item.retired ? c.error('×') : item.hasKey || item.local ? c.success('✓') : c.faint('—');
          const auth = item.retired ? c.error('retired') : item.auth === 'oauth' ? c.info('oauth') : item.auth;
          const tier = item.retired ? c.error('unavailable') : item.freeTier ? c.success('free-tier') : c.warn('paid');
          return `${mark} ${c.text(item.id.padEnd(12))} ${c.faint(auth.padEnd(10))} ${tier}`;
        }),
      ];
      return this.openBody('Provider Hub', lines, 'esc close');
    }
    if (action === 'add') {
      const id = (parts.shift() || '').toLowerCase();
      if (!id) return this.showToast('Pakai: /provider add <id> [api-key]', 'warn');
      const key = parts.join(' ').trim();
      if (!key) return this.openSetup(id);
      const result = await this.withBusy(`menghubungkan ${id}`, () => features.connectProvider(id, key));
      if (!result) return;
      this.reloadEnv();
      this.refreshStatus();
      this.showToast(`Provider ${id} ready · ${result.models.length} model`, 'success', 5000);
      await this.openModelPicker('default', id, { models: result.models });
      return;
    }

    if (action === 'remove' || action === 'delete') {
      const id = (parts.shift() || '').toLowerCase();
      if (!id) {
        const connected = features.providerStatus().filter((item) => item.hasKey || item.oauth);
        if (!connected.length) return this.showToast('No provider connected.', 'warn');
        return this.openItems('Disconnect provider', connected.map((item) => ({
          label: item.id,
          description: `${item.oauth ? 'OAuth' : 'API key'} · ${item.name}`,
          action: 'open-command',
          value: 'provider',
          args: `remove ${item.id}`,
        })), '↑↓ select · ⏎ disconnect · esc close');
      }
      features.removeProviderKey(id);
      this.reloadEnv();
      this.refreshStatus();
      this.showToast(`Key/OAuth ${id} removed from the vault`, 'success');
      return;
    }

    if (action === 'test') {
      const id = (parts.shift() || '').toLowerCase();
      if (!id) {
        return this.openItems('Select provider · test', features.PROVIDER_IDS.map((provider) => ({
          label: provider,
          description: features.hasProviderKey(provider) ? 'ready to test' : 'no key yet',
          action: 'open-command',
          value: 'provider',
          args: `test ${provider}`,
        })), '↑↓ select · ⏎ test · esc close');
      }
      const result = await this.withBusy(`menguji ${id}`, () => features.checkProvider(id));
      if (!result) return;
      const lines = [
        `${c.faint('provider')} ${c.brand(id)}`,
        `${c.faint('status')} ${result.connected ? c.success('connected') : c.error('failed')}`,
        `${c.faint('model')} ${(result.models || []).length}`,
        result.error ? `${c.faint('error')} ${c.error(result.error)}` : '',
      ].filter(Boolean);
      this.openBody(`Provider test · ${id}`, lines, 'esc close');
      return;
    }

    if (action === 'auto') {
      const result = await this.withBusy('mendeteksi provider', () => features.autoConfigureProviders());
      if (!result) return;
      this.reloadEnv();
      this.refreshStatus();
      this.showToast(result.ok ? `Provider selected automatically: ${result.provider} · ${result.model}` : 'No provider is available', result.ok ? 'success' : 'warn', 6000);
      return;
    }

    if (action === 'auth' || action === 'oauth') {
      return this.runAuth(parts.join(' '));
    }

    if (action === 'models') {
      return this.runModels(parts.join(' '));
    }

    if (action === 'use' || action === 'set') {
      const id = (parts.shift() || '').toLowerCase();
      if (!id) return this.showToast('Pakai: /provider use <id>', 'warn');
      this.openSetup(id);
      return;
    }

    if (registry.isKnown(action)) {
      this.openSetup(action);
      return;
    }

    this.runProvider('menu');
  }

  async runModels(args = '') {
    const registry = require('../provider/registry');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    let provider = features.currentProvider();
    if (parts.length && (parts[0].toLowerCase() === 'all' || registry.isKnown(parts[0]))) {
      provider = parts.shift().toLowerCase();
    }
    const list = await this.withBusy(`mengambil model ${provider}`, () => (
      provider === 'all'
        ? features.allProviderModels({ refresh: true })
        : features.providerModels(provider, { refresh: true, freeOnly: false, allowPaid: true })
    ));
    if (!list) return;
    return this.openModelPicker('default', provider, { models: list });
  }

  applyModel(model, role = 'default', options = {}) {
    const target = String(role || 'default').toLowerCase();
    const value = String(model || '').trim();
    if (!value) {
      this.showToast('model cannot be empty.', 'warn');
      return false;
    }
    if (options.provider && target === 'default') features.activateProvider(options.provider, value);
    const result = target === 'default'
      ? features.setGlobalModel(value)
      : features.setModel(target, value);
    if (!result.ok) {
      this.showToast(result.error, 'error');
      return false;
    }
    this.reloadEnv();
    if (target === 'default' && this.session) {
      this.session.model = value;
      this.scheduleSessionSave();
    }
    this.refreshStatus();
    if (!options.silent) this.showToast(target === 'default' ? `Model: ${value}` : `Model ${target}: ${value}`, 'success', 5000);
    return true;
  }

  async openModelPicker(role = 'default', provider = features.currentProvider(), options = {}) {
    const targetRole = String(role || 'default').toLowerCase();
    const id = String(provider || features.currentProvider()).toLowerCase();
    if (id !== 'all' && !features.hasProviderKey(id) && !['ollama', 'local', 'custom'].includes(id)) {
      this.openSetup(id);
      return;
    }
    let models = options.models;
    if (!models) {
      models = await this.withBusy(`mengambil model ${id}`, () => (
        id === 'all'
          ? features.allProviderModels({ refresh: true })
          : features.providerModels(id, { refresh: true, freeOnly: false, allowPaid: true })
      ));
    }
    if (!models) return;
    if (!models.length) {
      this.showToast(`No models from ${id}.`, 'warn');
      return;
    }
    const catalog = require('../provider/catalog');
    const current = targetRole === 'default'
      ? (this.session?.model || features.resolveModel('default'))
      : (process.env[`MODEL_${targetRole.toUpperCase()}`] || '');
    const usable = catalog.sortModels(models);
    const items = [];
    for (const model of usable) {
      const badges = [
        model.chat === false ? 'no chat' : '',
        model.tools === false ? 'no tools' : 'tools',
        model.vision ? 'vision' : '',
        model.context ? `${Math.round(model.context / 1000)}k ctx` : '',
        model.free ? '' : catalog.priceLabel(model).replace(/^PAID · /, ''),
        id === 'all' ? model.provider : '',
      ].filter(Boolean).join(' · ');
      items.push({
        label: model.id,
        description: badges,
        free: Boolean(model.free),
        provider: model.provider || (id === 'all' ? '' : id),
        action: 'set-model',
        role: targetRole,
        value: model.id,
        active: model.id === current,
      });
    }
    const title = targetRole === 'default' ? `Select model · ${id}` : `Select ${targetRole} model · ${id}`;
    this.openOverlay({
      type: 'model-picker',
      title,
      items,
      query: '',
      searchMode: false,
      footer: '↑↓ select · / search · ⏎ use · esc close',
    });
    const active = items.findIndex((item) => item.active);
    this.overlay.index = active >= 0 ? active : 0;
  }

  async runModel(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length || ['pick', 'choose', 'select'].includes(parts[0].toLowerCase())) {
      return this.openModelPicker();
    }
    const action = parts[0].toLowerCase();
    if (action === 'status' || action === 'list') {
      const roles = features.listModels();
      const current = this.session?.model || features.resolveModel('default');
      const lines = [
        `${c.faint('provider')} ${c.brand(features.currentProvider())}`,
        `${c.faint('model')} ${c.text(current)}`,
        '',
        `${c.faint('role models')}`,
        ...Object.entries(roles).map(([role, model]) => `${c.brand(role.padEnd(12))} ${c.text(model)}`),
        '',
        `${c.key('/model')} ${c.faint('select interactively')}`,
      ];
      return this.openBody('Model', lines, '↑↓ scroll · esc close');
    }
    const roleNames = Object.keys(features.listModels());
    if (parts.length === 1 && roleNames.includes(action)) return this.openModelPicker(action);
    let role = 'default';
    let model = parts[0];
    if (parts.length > 1) {
      role = parts.shift().toLowerCase();
      model = parts.join(' ').trim();
    }
    if (model === 'auto') {
      this.showToast('Auto model removed. Choose a model from /model.', 'warn', 5000);
      return;
    }
    this.applyModel(model, role);
  }

  async runAuth(args = '') {
    const registry = require('../provider/registry');
    const id = String(args || '').trim().split(/\s+/)[0].toLowerCase();
    if (!id) {
      const providers = features.oauthProviders();
      return this.openItems('Connect provider · OAuth', providers.map((provider) => ({
        label: `Connect with ${provider.name}`,
        description: `${provider.id} · ${provider.auth.filter((auth) => auth.startsWith('oauth')).join(', ')}`,
        action: 'open-command',
        value: 'auth',
        args: provider.id,
      })), '↑↓ select · ⏎ connect · esc close');
    }
    if (!registry.isKnown(id)) return this.showToast(`Provider no dikenal: ${id}`, 'warn');
    const meta = registry.get(id);
    if (meta?.retired) return this.showToast(meta.retiredMessage || `${id} is retired.`, 'warn', 7000);
    const result = await this.withBusy(`OAuth ${id}`, () => features.authorizeProvider(id, {
      onCode: (info) => {
        const code = info.user_code || info.code || '';
        const url = info.verification_uri || info.verification_url || '';
        if (code || url) this.showToast(`OAuth ${id}: ${code} ${url}`.trim(), 'info', 15000);
      },
    }));
    if (!result) return;
    this.reloadEnv();
    this.refreshStatus();
    if (result.ok) {
      if (result.model) this.applyModel(result.model, 'default', { silent: true, provider: id });
      this.showToast(`OAuth ${id} succeeded · ${result.model || 'model ready'}`, 'success', 6000);
    } else {
      this.addMessage({ role: 'error', content: result.error || `OAuth ${id} failed.` });
      this.render();
    }
  }

  async runCompare(args = '') {
    const prompt = String(args || '').trim();
    if (!prompt) return this.showToast('Pakai: /compare <prompt>', 'warn');
    const result = await this.withBusy('membandingkan model free', () => require('../agent/compare').run(prompt, {
      provider: features.currentProvider(),
      limit: 3,
    }));
    if (!result) return;
    this.addMessage({ role: 'system', content: require('../agent/compare').format(result) });
    this.render();
  }

  async runPrompt(args = '') {
    const library = require('../agent/prompt_library');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'list').toLowerCase();
    if (action === 'list') return this.openPromptPicker('use');
    if (action === 'save') {
      const name = parts.shift();
      const content = parts.join(' ').trim();
      if (!name || !content) return this.showToast('Pakai: /prompt save <name> <fill>', 'warn');
      library.save(name, content);
      this.showToast(`Prompt ${name} disimpan`, 'success');
      return;
    }
    if (action === 'use') {
      const name = parts.shift();
      if (!name) return this.showToast('Pakai: /prompt use <name>', 'warn');
      try {
        const text = library.render(name, Object.fromEntries(parts.map((item) => item.split('=')).filter((item) => item.length === 2)));
        this.editor.setText(text);
        this.state.input = { text, cursor: text.length };
        this.dirty = true;
        this.showToast(`Prompt ${name} dimuat ke input`, 'success');
      } catch (err) {
        this.showToast(err.message, 'error');
      }
      return;
    }
    if (action === 'delete' || action === 'remove') {
      const name = parts.shift();
      if (!name) return this.openPromptPicker('delete');
      this.showToast(library.remove(name) ? `Prompt ${name} dihapus` : `Prompt ${name} no ada`, 'success');
      return;
    }
    return this.showToast('Pakai: /prompt [list|save|use|delete]', 'warn');
  }

  async runLsp(args = '') {
    const lsp = require('../agent/lsp');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') {
      return this.openActions('LSP', [
        { label: 'Status', description: 'available servers and languages', action: 'open-command', value: 'lsp', args: 'status' },
        { label: 'Diagnose file', description: 'run diagnostics', action: 'prefill', value: '/lsp diagnose ' },
      ]);
    }
    if (action === 'diagnose' || action === 'check') {
      const file = parts.join(' ');
      if (!file) return this.showToast('Pakai: /lsp diagnose <file>', 'warn');
      const result = await this.withBusy(`LSP ${file}`, () => lsp.diagnoseFile(path.resolve(this.currentWorkspace(), file), { workspace: this.currentWorkspace(), lsp: true }));
      if (!result) return;
      if (result.skipped) return this.openBody('LSP', [c.warn(result.reason || 'LSP dilewati'), c.faint(result.file || '')]);
      const lines = [
        `${c.faint('file')} ${c.text(result.file)}`,
        `${c.faint('server')} ${c.text(result.server || '-')}`,
        '',
        ...result.diagnostics.map((item) => `${item.severity === 'error' ? c.error('ERROR') : c.warn('WARN')} ${item.line}:${item.column} ${item.message}`),
      ];
      return this.openBody('LSP diagnostics', lines.length ? lines : [c.success('No diagnostic error/warning.')]);
    }
    if (action !== 'status') return this.openActions('LSP', [
      { label: 'Status', description: 'available servers and languages', action: 'open-command', value: 'lsp', args: 'status' },
      { label: 'Diagnose file', description: 'run diagnostics', action: 'prefill', value: '/lsp diagnose ' },
    ]);
    const languages = Object.keys(lsp.SERVERS);
    const lines = [
      `${c.faint('status')} ${lsp.enabled({ lsp: true }) ? c.success('on') : c.warn('off')}`,
      '',
      ...languages.map((language) => {
        const server = lsp.serverFor(language);
        return `${server ? c.success('✓') : c.faint('—')} ${c.text(language.padEnd(16))} ${server ? c.muted(server.command) : c.faint('not installed')}`;
      }),
      '',
      `${c.key('/lsp diagnose <file>')} ${c.faint('run diagnostics')}`,
    ];
    this.openBody('LSP', lines, 'esc close');
  }

  async runBrowser(args = '') {
    const browser = require('../agent/browser');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') {
      return this.openActions('Browser', [
        { label: 'Open URL', description: 'snapshot page', action: 'prefill', value: '/browser ' },
        { label: 'Screenshot', description: 'take a page screenshot', action: 'prefill', value: '/browser screenshot ' },
        { label: 'Console', description: 'lihat console log', action: 'open-command', value: 'browser', args: 'console' },
        { label: 'Network', description: 'view network requests', action: 'open-command', value: 'browser', args: 'network' },
        { label: 'Close', description: 'close browser', action: 'open-command', value: 'browser', args: 'close' },
      ]);
    }
    if (action === 'close') {
      this.showToast(await browser.close(), 'success');
      return;
    }
    if (action === 'console' || action === 'network') {
      const result = await this.withBusy(`browser ${action}`, () => action === 'console' ? browser.consoleLogs({}) : browser.networkLog({}));
      if (!result) return;
      return this.openBody(`Browser ${action}`, JSON.stringify(result, null, 2).split('\n'));
    }
    const url = parts.find((item) => /^https?:\/\//i.test(item)) || '';
    if (action === 'screenshot') {
      const result = await this.withBusy('browser screenshot', async () => {
        if (url) await browser.open({ url });
        return browser.screenshot({ full_page: true });
      });
      if (result) this.showToast(result, 'success', 6000);
      return;
    }
    if (!url) return this.showToast('Pakai: /browser <url> | screenshot <url> | console | network | close', 'warn');
    const result = await this.withBusy(`membuka ${url}`, () => browser.open({ url }));
    if (!result) return;
    this.openBody('Browser', [
      `${c.faint('url')} ${c.text(result.url)}`,
      `${c.faint('title')} ${c.text(result.title)}`,
      '',
      ...String(result.text || '').split('\n').slice(0, 120),
      '',
      `${c.faint('interactive')} ${result.interactive.length}`,
      ...result.interactive.slice(0, 30).map((item) => c.muted(`- ${item}`)),
    ], 'esc close');
  }

  async runIndex(args = '') {
    const repoMap = require('../agent/repo_map');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    const ctx = { workspace: this.currentWorkspace() };
    if (action === 'menu') {
      return this.openActions('repo index', [
        { label: 'Summary', description: 'view the repo index', action: 'open-command', value: 'index', args: 'summary' },
        { label: 'Search simbol', description: 'search simbol in repo', action: 'prefill', value: '/index search ' },
        { label: 'Semantic search', description: 'search by makna', action: 'prefill', value: '/index semantic ' },
        { label: 'Build semantic index', description: 'bangun index', action: 'open-command', value: 'index', args: 'build' },
        { label: 'File impact', description: 'view the impact of a file change', action: 'prefill', value: '/index impact ' },
      ]);
    }
    if (action === 'search') {
      const query = parts.join(' ');
      if (!query) return this.showToast('Pakai: /index search <symbol>', 'warn');
      const results = repoMap.searchSymbols(query, ctx, 40);
      return this.openBody(`Index search · ${query}`, results.length
        ? results.map((item) => `${c.brand(item.name)} ${c.faint(`${item.file}:${item.line || ''}`)}`)
        : [c.faint('No symbol that cocok.')]);
    }
    if (action === 'impact') {
      const file = parts.join(' ');
      if (!file) return this.showToast('Pakai: /index impact <file>', 'warn');
      const result = repoMap.impact(file, ctx, 40);
      return this.openBody(`Impact · ${result.file}`, [
        `${c.faint('symbols')} ${result.symbols.length}`,
        `${c.faint('dependents')} ${result.dependents.length}`,
        '',
        ...result.dependents.map((item) => c.muted(`- ${item}`)),
      ]);
    }
    if (action === 'semantic' || action === 'build') {
      const semantic = require('../agent/semantic_index');
      if (action === 'build') {
        return this.withBusy('membangun semantic index', async () => {
          const index = semantic.build(ctx);
          const stats = semantic.stats(ctx);
          this.openBody('Semantic index', [
            `${c.faint('root')} ${index.root}`,
            `${c.faint('files')} ${stats.files} ${c.faint('· chunks')} ${stats.chunks} ${c.faint('· terms')} ${stats.terms}`,
            `${c.faint('built')} ${stats.builtAt}`,
            '',
            c.faint('The index is created automatically on the first /index semantic call.'),
          ], 'esc close');
        });
      }
      const query = parts.join(' ');
      if (!query) return this.showToast('Pakai: /index semantic <query>', 'warn');
      const result = semantic.search(query, { workspace: ctx.workspace, limit: 10 });
      return this.openBody(`Semantic · ${query}`, result.results.length
        ? result.results.flatMap((item) => [
          `${c.brand(`${item.file}:${item.start}-${item.end}`)} ${c.faint(String(item.score))}`,
          c.muted(item.snippet),
          '',
        ])
        : [c.faint('No result semantic.')]);
    }
    const summary = repoMap.summary(ctx, 80);
    return this.openBody('repo index', [
      `${c.faint('root')} ${c.text(summary.root)}`,
      `${c.faint('files')} ${summary.files} ${c.faint('· symbols')} ${summary.symbols}`,
      `${c.faint('generated')} ${new Date(summary.generatedAt || Date.now()).toISOString()}`,
      '',
      ...summary.byFile.map((item) => c.muted(`- ${item}`)),
      '',
      `${c.key('/index search <symbol>')} ${c.faint('·')} ${c.key('/index semantic <query>')} ${c.faint('·')} ${c.key('/index impact <file>')}`,
    ], 'esc close');
  }

  async runCi(args = '') {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    const cwd = this.currentWorkspace();
    const autofix = require('../agent/ci_autofix');
    if (action === 'menu') {
      return this.openActions('CI', [
        { label: 'Init workflow', description: 'create a GitHub Actions workflow', action: 'open-command', value: 'ci', args: 'init' },
        { label: 'Status', description: 'cek status CI', action: 'open-command', value: 'ci', args: 'status' },
        { label: 'Watch & autofix', description: 'monitor CI and repair it', action: 'open-command', value: 'ci', args: 'watch' },
      ]);
    }
    if (action === 'status') {
      return this.withBusy('mengecek CI', async () => {
        const result = await autofix.status(cwd, { branch: this.optionValue(parts, '--branch') });
        this.addMessage({ role: result.ok ? 'system' : 'error', content: autofix.format(result) });
      });
    }
    if (action === 'watch') {
      const branch = this.optionValue(parts, '--branch');
      const maxAttempts = Number(this.optionValue(parts, '--max')) || 3;
      return this.withBusy('CI autofix', async () => {
        const result = await autofix.watch(cwd, {
          branch,
          maxAttempts,
          fix: async ({ run, logs }) => {
            const prompt = autofix.fixPrompt(run, logs);
            const fixed = await require('../orchestrator').run(prompt, {
              stream: false,
              approvalMode: 'auto',
              autoApprove: true,
              fullAccess: false,
              maxSteps: 24,
              workspace: cwd,
            });
            return { ok: fixed?.success !== false, output: fixed?.output || '', error: fixed?.error || null };
          },
        });
        this.addMessage({ role: result.ok ? 'system' : 'error', content: autofix.format(result) });
        this.showToast(result.ok ? `CI ${result.status}` : `CI failed: ${result.error || result.status}`, result.ok ? 'success' : 'warn', 6000);
      });
    }
    const ci = require('../agent/ci');
    const force = /--force/i.test(String(args || ''));
    const result = ci.init(cwd, { force });
    if (!result.ok) return this.showToast(result.message || 'failed membuat workflow', 'error');
    this.showToast(result.created ? `Workflow dibuat: ${result.file}` : result.message, result.created ? 'success' : 'info', 6000);
    this.openBody('CI workflow', [
      `${c.faint('file')} ${c.text(result.file)}`,
      `${c.faint('created')} ${result.created ? c.success('yes') : c.faint('already exists')}`,
      '',
      c.muted('The workflow runs npm ci + npm test on Node 20 and 22.'),
      c.faint('Use /ci status or /ci watch to monitor and repair CI.'),
    ]);
  }

  optionValue(parts, name, fallback = '') {
    const index = parts.indexOf(name);
    return index === -1 ? fallback : String(parts[index + 1] || fallback);
  }

  async runSecurity(args = '') {
    const security = require('../agent/security_pack');
    if (!String(args || '').trim() || String(args || '').trim() === 'menu') {
      return this.openActions('security pack', [
        { label: 'scan lengkap', description: 'secret, dependency, license, SBOM', action: 'open-command', value: 'security', args: 'pack' },
        { label: 'Quick scan', description: 'skip the audit and SBOM', action: 'open-command', value: 'security', args: 'pack --quick' },
        { label: 'SBOM', description: 'create a software bill of materials', action: 'open-command', value: 'security', args: 'sbom' },
      ]);
    }
    const quick = /--quick\b/.test(args);
    const report = await this.withBusy('security pack', () => security.scan(this.currentWorkspace(), {
      audit: !quick,
      license: true,
      sbom: !quick,
      writeSbom: !quick,
    }));
    if (!report) return;
    this.openBody('security pack', [
      `${c.faint('status')} ${report.ok ? c.success('bersih') : c.warn('perlu tindakan')}`,
      `${c.faint('summary')} ${report.summary}`,
      '',
      ...security.format(report).split('\n'),
    ], 'esc close');
  }

  async runEngine(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') {
      return this.openActions('Autonomy engine', [
        { label: 'Status', description: 'lihat job dan card', action: 'open-command', value: 'engine', args: 'status' },
        { label: 'Start', description: 'start the engine', action: 'open-command', value: 'engine', args: 'start' },
        { label: 'Stop', description: 'hentikan engine', action: 'open-command', value: 'engine', args: 'stop' },
        { label: 'Recover', description: 'recover jobs and cards', action: 'open-command', value: 'engine', args: 'recover' },
      ]);
    }
    if (action === 'start') autonomyEngine.start({ workspace: this.currentWorkspace() });
    else if (action === 'stop') autonomyEngine.stop();
    else if (action === 'recover') {
      const result = autonomyEngine.recover();
      this.showToast(`Recovery: ${result.jobs.length} job, ${result.cards.length} card`, 'success');
    }
    const status = autonomyEngine.status(this.session?.id);
    this.openBody('Autonomy engine', autonomyEngine.format(status).split('\n'));
  }

  openKanbanCardMenu(card) {
    if (!card) return this.showToast('card no found', 'warn');
    this.openItems(`Card · ${card.title}`, [
      { label: 'View details', description: `${card.id} · ${card.column}`, action: 'open-command', value: 'kanban', args: `show ${card.id}` },
      { label: 'Run', description: 'run the worker for this card', action: 'open-command', value: 'kanban', args: `run ${card.id}` },
      { label: 'Approve', description: 'approve result review', action: 'open-command', value: 'kanban', args: `review ${card.id} approve` },
      { label: 'Reject', description: 'reject result review', action: 'open-command', value: 'kanban', args: `review ${card.id} reject` },
      { label: 'Merge', description: 'merge branch card', action: 'open-command', value: 'kanban', args: `merge ${card.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openKanbanPicker(action) {
    const cards = kanban.board().cards;
    if (!cards.length) return this.openBody('Kanban', 'No card. Pakai /kanban add <judul>.');
    this.openItems(`Pilih card · ${action}`, cards.map((card) => ({
      label: card.title,
      description: `${card.id} · ${card.column}`,
      action: 'open-command',
      value: 'kanban',
      args: `${action} ${card.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openKanbanMenu() {
    const board = kanban.board();
    this.openItems('Kanban', [
      { label: 'Add card', description: 'create a new card', action: 'prefill', value: '/kanban add ' },
      { label: 'Board', description: `${board.total} card · lihat semua kolom`, action: 'open-command', value: 'kanban', args: 'board' },
      ...board.cards.map((card) => ({
        label: card.title,
        description: `${card.id} · ${card.column}`,
        action: 'open-command',
        value: 'kanban',
        args: `card ${card.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runKanban(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') return this.openKanbanMenu();
    if (action === 'add') {
      const rest = parts.join(' ');
      const split = rest.indexOf('|');
      const title = split === -1 ? rest : rest.slice(0, split).trim();
      const prompt = split === -1 ? rest : rest.slice(split + 1).trim();
      const result = kanban.create({ title, prompt: prompt || title, baseWorkspace: this.currentWorkspace() });
      this.showToast(result.ok ? `Card dibuat: ${result.card.id}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'card') {
      return this.openKanbanCardMenu(kanban.get(parts[0]));
    }
    if (action === 'run') {
      const id = parts[0];
      if (!id) return this.openKanbanPicker('run');
      this.showToast(`Menjalankan ${id}...`, 'info');
      kanban.runCard(id, { onEvent: (event) => this.mergeActivity([`[kanban] ${event.type || ''} ${event.tool || ''}`]) })
        .then((result) => {
          this.showToast(result.ok ? `Card ${id} completed` : `Card ${id} failed`, result.ok ? 'success' : 'error', 5000);
          this.refreshStatus();
        })
        .catch((err) => this.showToast(err.message, 'error', 5000));
      return;
    }
    if (action === 'review') {
      const id = parts[0];
      if (!id) return this.openKanbanPicker('review');
      const decision = parts[1] || 'approve';
      const note = parts.slice(2).join(' ');
      const result = kanban.review(id, decision, note);
      this.showToast(result.ok ? `Card ${id}: ${result.card.column}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'merge') {
      if (!parts[0]) return this.openKanbanPicker('merge');
      const result = kanban.merge(parts[0], { cwd: this.currentWorkspace() });
      this.showToast(result.ok ? `Merged ${result.branch}` : result.error, result.ok ? 'success' : 'error', 5000);
      return;
    }
    if (action === 'worker') {
      const result = parts[0] === 'stop' ? kanban.stopWorker() : kanban.startWorker();
      this.showToast(result.already ? 'Worker is already active' : `Worker Kanban ${parts[0] || 'start'}`, 'success');
      return;
    }
    if (action === 'show') {
      if (!parts[0]) return this.openKanbanPicker('show');
      const card = kanban.get(parts[0]);
      if (!card) return this.showToast('card no found.', 'warn');
      return this.openBody(`Card ${card.id}`, [
        `${card.title}`,
        `column ${card.column} · priority ${card.priority} · attempts ${card.attempts}`,
        card.deps.length ? `deps ${card.deps.join(', ')}` : 'no dependencies',
        card.jobId ? `job ${card.jobId}` : 'no job yet',
        card.baseWorkspace ? `base ${card.baseWorkspace}` : '',
        card.reviewNotes ? `review: ${card.reviewNotes}` : '',
        card.artifacts?.length ? `artifacts: ${card.artifacts.join(', ')}` : '',
        '',
        card.prompt,
      ].filter(Boolean));
    }
    if (action === 'list' || action === 'board') {
      const board = kanban.board();
      const lines = kanban.COLUMNS.map((column) => {
        const cards = board.cards.filter((card) => card.column === column);
        return `${c.key(column)} (${cards.length})${cards.length ? `\n${cards.map((card) => `  ${card.id} ${card.title}`).join('\n')}` : ''}`;
      });
      return this.openBody('Kanban', [`${board.total} card`, '', ...lines]);
    }
    this.openKanbanMenu();
  }

  openBatchPicker(action = 'eval') {
    const items = batch.listResults(20);
    if (!items.length) return this.openBody('Batch results', 'No result batch.');
    this.openItems(`Pilih batch · ${action}`, items.map((item) => ({
      label: item.runId,
      description: item.updatedAt,
      action: 'open-command',
      value: 'batch',
      args: `${action} ${item.runId}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openBatchMenu() {
    this.openItems('Batch', [
      { label: 'Run file batch', description: 'satu prompt per row', action: 'prefill', value: '/batch run ' },
      { label: 'Text batch', description: 'run a single prompt', action: 'prefill', value: '/batch text ' },
      { label: 'Evaluate results', description: 'choose a previous run', action: 'open-command', value: 'batch', args: 'eval' },
    ], '↑↓ select · ⏎ open · esc close');
  }

  async runBatch(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') return this.openBatchMenu();
    let result;
    if (action === 'run') {
      const file = parts.join(' ');
      if (!file) return this.showToast('File batch wajib diisi.', 'warn');
      result = await batch.runFile(file, { concurrency: 2, workspace: this.currentWorkspace() });
    } else if (action === 'text') {
      const text = parts.join(' ');
      result = await batch.run([text], { concurrency: 1, workspace: this.currentWorkspace() });
    } else if (action === 'eval') {
      const runId = parts.shift();
      if (!runId) return this.openBatchPicker('eval');
      const criteria = {};
      for (const item of parts) {
        const [key, ...value] = item.split('=');
        if (key === 'contains') criteria.contains = value.join('=');
        else if (key === 'not') criteria.notContains = value.join('=');
        else if (key === 'min') criteria.minLength = Number(value.join('=')) || 0;
      }
      const evaluated = batch.evaluateRun(runId, criteria);
      if (evaluated.error) return this.showToast(evaluated.error, 'warn');
      return this.openBody('Batch eval', [`${evaluated.passed}/${evaluated.total} passed · ${evaluated.failed} failed`, ...evaluated.checks.map((check) => `${check.ok ? 'OK' : 'FAIL'} ${check.jobId || ''}`)]);
    } else {
      return this.showToast('Aksi batch no dikenal.', 'warn');
    }
    const lines = [
      `run ${result.runId || '-'} · ${result.passed || 0}/${result.total || 0} lulus`,
      ...(result.results || []).map((item) => `${item.ok ? 'OK' : 'FAIL'} ${item.jobId || ''} ${String(item.output || item.error || '').slice(0, 500)}`),
    ];
    this.openBody('Batch', lines);
  }

  openDelegateTaskMenu(job) {
    if (!job) return this.showToast('job no found', 'warn');
    this.openItems(`Delegasi · ${job.title || job.id}`, [
      { label: 'Run', description: job.id, action: 'open-command', value: 'delegate', args: `run ${job.id}` },
      { label: 'Transcript', description: 'view job events', action: 'open-command', value: 'delegate', args: `transcript ${job.id}` },
      { label: 'Resume', description: 'kembalikan to queue', action: 'open-command', value: 'delegate', args: `resume ${job.id}` },
      { label: 'Cancel', description: 'cancel job', action: 'open-command', value: 'delegate', args: `cancel ${job.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openDelegatePicker(action) {
    const jobs = delegation.status(50).jobs;
    if (!jobs.length) return this.openBody('Delegation', 'No job. Pakai /delegate add <prompt>.');
    this.openItems(`Pilih job · ${action}`, jobs.map((job) => ({
      label: job.title || job.id,
      description: `${job.id} · ${job.state}`,
      action: 'open-command',
      value: 'delegate',
      args: `${action} ${job.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openDelegateMenu() {
    const status = delegation.status(50);
    this.openItems('Delegation', [
      { label: 'add job', description: 'delegasikan prompt to subagent', action: 'prefill', value: '/delegate add ' },
      { label: 'Status', description: `${status.summary.total} job · ${status.running} berjalan`, action: 'open-command', value: 'delegate', args: 'status' },
      ...status.jobs.map((job) => ({
        label: job.title || job.id,
        description: `${job.id} · ${job.state}`,
        action: 'open-command',
        value: 'delegate',
        args: `task ${job.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runDelegate(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') return this.openDelegateMenu();
    if (action === 'task') {
      return this.openDelegateTaskMenu(delegation.status(50).jobs.find((job) => job.id === parts[0]));
    }
    if (action === 'add') {
      const prompt = parts.join(' ');
      const result = delegation.enqueue(prompt, { workspace: this.currentWorkspace() });
      this.showToast(result.ok ? `Job dibuat: ${result.job.id}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'run') {
      const id = parts[0];
      if (!id) return this.openDelegatePicker('run');
      this.showToast(`Menjalankan ${id}...`, 'info');
      delegation.runJob(id, { workspace: this.currentWorkspace(), onEvent: (event) => this.mergeActivity([`[delegate] ${event.type || ''} ${event.tool || ''}`]) })
        .then((result) => {
          this.showToast(result.ok ? `Delegation ${id} completed` : `Delegation ${id} failed`, result.ok ? 'success' : 'error', 5000);
          this.refreshStatus();
        })
        .catch((err) => this.showToast(err.message, 'error', 5000));
      return;
    }
    if (action === 'steer') {
      const id = parts.shift();
      if (!id) return this.openDelegatePicker('steer');
      const result = delegation.steer(id, parts.join(' '));
      this.showToast(result.ok ? `Steering dikirim ke ${id}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'cancel') {
      if (!parts[0]) return this.openDelegatePicker('cancel');
      const result = delegation.cancel(parts[0]);
      this.showToast(result.ok ? `Dibatalkan: ${parts[0]}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'resume') {
      if (!parts[0]) return this.openDelegatePicker('resume');
      const result = delegation.resume(parts[0]);
      this.showToast(result.ok ? `Dikembalikan ke antrean: ${parts[0]}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'transcript') {
      if (!parts[0]) return this.openDelegatePicker('transcript');
      const items = delegation.transcript(parts[0], 100);
      return this.openBody(`Transcript ${parts[0]}`, items.map((item) => `${new Date(item.ts).toLocaleTimeString('id-ID')} ${item.type || ''} ${item.tool || ''} ${String(item.result || item.output || item.error || '').slice(0, 240)}`));
    }
    if (action === 'status') {
      const status = delegation.status(20);
      return this.openBody('Delegation', [
        `running ${status.running} · worker ${status.worker ? 'on' : 'off'}`,
        `jobs ${status.summary.total}`,
        ...status.jobs.map((job) => `${job.id} ${job.state} ${job.title}`.slice(0, 180)),
      ]);
    }
    this.openDelegateMenu();
  }

  openCronJobMenu(job) {
    if (!job) return this.showToast('Schedule not found', 'warn');
    this.openItems(`Cron · ${job.scheduleText}`, [
      { label: 'Riwayest', description: job.id, action: 'open-command', value: 'cron', args: `history ${job.id}` },
      { label: 'Pause', description: 'hentikan temporary', action: 'open-command', value: 'cron', args: `pause ${job.id}` },
      { label: 'Resume', description: 'lanjutkan schedule', action: 'open-command', value: 'cron', args: `resume ${job.id}` },
      { label: 'Delete', description: 'delete schedule', action: 'open-command', value: 'cron', args: `remove ${job.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openCronPicker(action) {
    const jobs = require('../agent/scheduler').list();
    if (!jobs.length) return this.openBody('Cron', 'No schedule cron. Pakai /cron add <expr> | <task>.');
    this.openItems(`Pilih cron · ${action}`, jobs.map((job) => ({
      label: job.scheduleText,
      description: `${job.id} · ${job.task}`,
      action: 'open-command',
      value: 'cron',
      args: `${action} ${job.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openCronMenu() {
    const jobs = require('../agent/scheduler').list();
    this.openItems('Cron', [
      { label: 'add cron', description: 'ekspresi cron + task', action: 'prefill', value: '/cron add ' },
      ...jobs.map((job) => ({
        label: job.scheduleText,
        description: `${job.id} · ${job.task}`,
        action: 'open-command',
        value: 'cron',
        args: `job ${job.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runCron(args) {
    const scheduler = require('../agent/scheduler');
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') return this.openCronMenu();
    if (action === 'job') {
      return this.openCronJobMenu(scheduler.list().find((job) => job.id === parts[0]));
    }
    if (action === 'add') {
      const rest = parts.join(' ');
      const split = rest.indexOf('|');
      if (split === -1) return this.showToast('Pakai: /cron add <expr> | <task>', 'warn');
      const expression = rest.slice(0, split).trim();
      let task = rest.slice(split + 1).trim();
      const tz = task.match(/--tz\s+(\S+)/);
      if (tz) task = task.replace(tz[0], '').trim();
      try {
        const job = scheduler.add(expression, task, { timezone: tz ? tz[1] : scheduler.DEFAULT_TIMEZONE });
        this.showToast(`Jadwal cron dibuat: ${job.id}`, 'success');
      } catch (err) {
        this.showToast(err.message, 'error');
      }
      return;
    }
    if (action === 'remove') {
      if (!parts[0]) return this.openCronPicker('remove');
      const removed = scheduler.remove(parts[0]);
      this.showToast(removed ? `Schedule deleted: ${parts[0]}` : 'Schedule not found.', removed ? 'success' : 'warn');
      return;
    }
    if (action === 'pause' || action === 'resume') {
      if (!parts[0]) return this.openCronPicker(action);
      const result = scheduler[action](parts[0]);
      this.showToast(result.ok ? `Jadwal ${action}: ${parts[0]}` : result.error, result.ok ? 'success' : 'warn');
      return;
    }
    if (action === 'history') {
      if (!parts[0]) return this.openCronPicker('history');
      const items = scheduler.history(parts[0]);
      return this.openBody('Cron history', items.length ? items.map((item) => `${new Date(item.at).toLocaleString('id-ID')} ${item.ok ? 'ok' : 'failed'} ${item.output}`) : [c.faint('No history yet.')]);
    }
    if (action === 'list') {
      const jobs = scheduler.list();
      return this.openBody('Cron', jobs.length ? jobs.map((job) => `${job.id} ${job.scheduleText}${job.timezone ? ` (${job.timezone})` : ''} · next ${job.nextRun ? new Date(job.nextRun).toLocaleString('id-ID') : '-'} · ${job.task}`) : [c.faint('No schedule cron.')]);
    }
    this.openCronMenu();
  }

  openTrajectoryItemMenu(item) {
    if (!item) return this.showToast('Trajectory no found', 'warn');
    this.openItems(`Trajectory · ${item.id}`, [
      { label: 'View event', description: `${item.size} byte`, action: 'open-command', value: 'trajectory', args: `show ${item.id}` },
      { label: 'Export', description: 'save to file', action: 'open-command', value: 'trajectory', args: `export ${item.id}` },
      { label: 'Compress', description: 'ringkas trajectory', action: 'open-command', value: 'trajectory', args: `compress ${item.id}` },
    ], '↑↓ select · ⏎ run · esc close');
  }

  openTrajectoryPicker(action) {
    const items = trajectory.list(50);
    if (!items.length) return this.openBody('Trajectory', 'No trajectory.');
    this.openItems(`Pilih trajectory · ${action}`, items.map((item) => ({
      label: item.id,
      description: `${item.size} byte · ${item.updatedAt}`,
      action: 'open-command',
      value: 'trajectory',
      args: `${action} ${item.id}`,
    })), '↑↓ select · ⏎ next · esc close');
  }

  openTrajectoryMenu() {
    const items = trajectory.list(50);
    this.openItems('Trajectory', [
      { label: 'Trajectory list', description: 'view all files', action: 'open-command', value: 'trajectory', args: 'list' },
      ...items.map((item) => ({
        label: item.id,
        description: `${item.size} byte · ${item.updatedAt}`,
        action: 'open-command',
        value: 'trajectory',
        args: `item ${item.id}`,
      })),
    ], '↑↓ select · ⏎ open · esc close');
  }

  runTrajectory(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() || 'menu').toLowerCase();
    if (action === 'menu') return this.openTrajectoryMenu();
    if (action === 'item') return this.openTrajectoryItemMenu(trajectory.list(50).find((item) => item.id === parts[0]));
    if (action === 'show') {
      if (!parts[0]) return this.openTrajectoryPicker('show');
      const items = trajectory.read(parts[0], 200);
      return this.openBody(`Trajectory ${parts[0]}`, items.map((item) => `${new Date(item.ts).toLocaleTimeString('id-ID')} ${item.type || ''} ${item.tool || ''} ${String(item.result || item.output || item.error || '').slice(0, 240)}`));
    }
    if (action === 'export') {
      if (!parts[0]) return this.openTrajectoryPicker('export');
      const result = trajectory.exportTrajectory(parts[0]);
      return this.openBody('Trajectory export', [`file ${result.file}`, `${result.entries} entri`]);
    }
    if (action === 'compress') {
      if (!parts[0]) return this.openTrajectoryPicker('compress');
      const result = trajectory.compress(parts[0]);
      return this.openBody('Trajectory compress', [`file ${result.file}`, `${result.before} -> ${result.after} entri`]);
    }
    if (action === 'list') {
      const items = trajectory.list(50);
      return this.openBody('Trajectory', items.length ? items.map((item) => `${item.id} · ${item.size} byte · ${item.updatedAt}`) : [c.faint('No trajectory.')]);
    }
    this.openTrajectoryMenu();
  }

  async runAutonomy(args) {
    this.autonomyManual = true;
    let result;
    try {
      if (/^kernel(?:\s|$)/i.test(String(args || '').trim())) {
        result = {
          ok: true,
          title: 'Autonomy kernel',
          body: autonomyKernel.formatStatus(autonomyKernel.status()),
          value: autonomyKernel.status(),
        };
      } else {
        result = await autonomy.command(args, { workspace: this.currentWorkspace() });
      }
      if (result && result.body) {
        this.addMessage({ role: 'assistant', name: 'Exelyn Autonomy', content: result.body, autonomyReport: true });
        this.state.scroll = 0;
      }
    } finally {
      this.autonomyManual = false;
    }
    if (result && result.ok === false) this.showToast(result.body || 'Autonomy failed', 'warn', 5000);
    else this.showToast('Autonomy completed', 'success', 3000);
    this.refreshStatus();
    return result;
  }

  handleAutonomyReport(report) {
    if (!report || this.autonomyManual || !autonomy.reports.shouldNotify(report)) return;
    const text = autonomy.reports.render(report, { max: 1600 });
    this.mergeActivity(text.split('\n'));
    this.addMessage({ role: 'assistant', name: 'Exelyn Autonomy', content: text, autonomyReport: true });
    if (report.feature !== 'autonomy') {
      this.showToast(`Autonomy ${report.feature}: ${report.status}`, report.status === 'failed' ? 'error' : 'success', 4000);
    }
    this.refreshStatus();
  }

  openGatewayMenu() {
    const status = features.gatewayStatus();
    const items = [];
    for (const name of ['telegram', 'whatsapp']) {
      const state = status[name];
      items.push(
        { label: `${name} · status`, description: state.running ? `on (PID ${state.pid})` : state.configured ? 'ready' : 'not configured', action: 'open-command', value: 'gateway', args: `${name} status` },
        { label: `${name} · start`, description: 'start the gateway', action: 'open-command', value: 'gateway', args: `${name} start` },
        { label: `${name} · stop`, description: 'hentikan gateway', action: 'open-command', value: 'gateway', args: `${name} stop` },
      );
    }
    this.openItems('Gateway', items, '↑↓ select · ⏎ run · esc close');
  }

  runGateway(args) {
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const name = (parts[0] || '').toLowerCase();
    const action = (parts[1] || 'status').toLowerCase();
    if (!name || name === 'menu') return this.openGatewayMenu();
    if (!['telegram', 'whatsapp'].includes(name)) return this.showToast('Gateway must be telegram or whatsapp', 'warn');
    if (action === 'start') {
      const result = features.gatewayStart(name);
      this.refreshStatus();
      this.showToast(result.ok ? `${name} on${result.pid ? ` (PID ${result.pid})` : ''}` : result.error, result.ok ? 'success' : 'error', 5000);
      return;
    }
    if (action === 'stop') {
      const result = features.gatewayStop(name);
      this.refreshStatus();
      this.showToast(result.ok ? `${name} dihentikan` : result.error, result.ok ? 'success' : 'error');
      return;
    }
    const status = features.gatewayStatus()[name];
    this.openBody(`Gateway · ${name}`, [
      `${c.faint('status')} ${status.running ? c.success(`on (PID ${status.pid})`) : c.faint('off')}`,
      `${c.faint('configured')} ${status.configured ? c.success('yes') : c.warn('no')}`,
      `${c.faint('enabled')} ${status.enabled ? c.success('yes') : c.faint('no')}`,
    ]);
  }

  runSetup() {
    if (this.busy) return this.showToast('Finish the task before setup', 'warn');
    this.openSetup(null, { onboarding: true });
  }

  providerSetupItems() {
    const current = features.currentProvider();
    const registry = require('../provider/registry');
    const status = new Map(features.providerStatus().map((item) => [item.id, item]));
    return features.PROVIDER_IDS.map((id) => {
      const meta = registry.get(id);
      const key = features.PROVIDER_KEYS[id];
      const connection = features.providerConnection(id);
      const saved = status.get(id);
      const state = meta?.retired
        ? '× retired'
        : id === 'ollama'
          ? (connection.connected ? '✓ connected' : 'lokal')
          : !connection.hasKey
            ? '— not yet'
            : connection.connected
              ? '✓ connected'
              : saved?.oauth
                ? '✓ OAuth'
                : connection.error
                  ? '✗ failed'
                  : '✓ saved';
      const auth = meta?.oauth ? 'oauth' : (key || 'lokal');
      return {
        label: id,
        description: `${auth} ${state}${connection.hasKey && connection.error ? ` · ${connection.error}` : ''}`,
        active: id === current,
        action: 'setup-provider',
        value: id,
      };
    });
  }

  async refreshProviderConnections() {
    const ids = features.PROVIDER_IDS
      .filter((id) => id !== 'ollama' && features.hasProviderKey(id))
      .filter((id) => {
        const checkedAt = features.providerConnection(id).checkedAt;
        return !checkedAt || Date.now() - new Date(checkedAt).getTime() > 5 * 60 * 1000;
      });
    if (!ids.length) return;
    await Promise.all(ids.map((id) => features.checkProvider(id)));
    if (this.overlay && this.overlay.title === 'Setup · select a provider') {
      this.overlay.items = this.providerSetupItems();
      this.overlay.index = Math.max(0, Math.min(this.overlay.index, this.overlay.items.length - 1));
      this.dirty = true;
    }
  }

  openSetup(providerId = null, options = {}) {
    if (!providerId) {
      this.setupOnboarding = Boolean(options.onboarding);
      const items = this.providerSetupItems();
      this.openItems('Setup · select a provider', items, '↑↓ select · page up/down · ⏎ next · esc close');
      const active = items.findIndex((item) => item.active);
      if (active >= 0) this.overlay.index = active;
      this.refreshProviderConnections().catch(() => {});
      return;
    }
    const onboarding = Boolean(options.onboarding ?? this.setupOnboarding);
    this.setupOnboarding = false;
    const provider = String(providerId).toLowerCase();
    const meta = require('../provider/registry').get(provider);
    if (meta?.retired) {
      return this.openBody(`Provider · ${provider}`, [
        `${c.faint('status')} ${c.error('retired')}`,
        '',
        c.warn(meta.retiredMessage || `${meta.name} is no longer available.`),
        '',
        c.faint('Use another provider such as OpenRouter or Hugging Face.'),
      ], 'esc close');
    }
    const keyName = meta?.auth.includes('none') ? null : (features.PROVIDER_KEYS[provider] || null);
    const existing = features.hasProviderKey(provider);
    const connection = features.providerConnection(provider);
    const oauth = Boolean(meta?.oauth && meta.auth.some((auth) => auth.startsWith('oauth')));
    this.setup = {
      step: keyName && !existing ? (oauth ? 'connect' : 'key') : 'loading',
      provider,
      keyName,
      oauth,
      value: '',
      existing,
      connected: connection.connected,
      models: [],
      index: 0,
      onboarding,
      error: '',
    };
    this.openOverlay({
      type: 'setup',
      title: `Setup · ${provider}`,
      body: this.setupBody(),
      footer: keyName && !existing
        ? (oauth ? 'Enter connect 1-click · K paste key · Esc cancel' : 'paste API key · Enter continue · Esc cancel')
        : 'memeriksa connection · Esc cancel',
    });
    if (!keyName || existing) this.loadSetupModels();
  }

  setupBody() {
    const s = this.setup;
    if (!s) return [];
    const connection = s.connected
      ? c.success('connected')
      : s.step === 'loading'
        ? c.warn('memeriksa...')
        : c.warn('not connected');
    const lines = [
      `${c.faint('provider')} ${c.brand(s.provider)} ${c.faint('·')} ${c.faint('key')} ${c.text(s.keyName || 'lokal')}`,
      `${c.faint('status')} ${connection}${s.existing ? c.faint(' · key saved') : ''}`,
      '',
    ];
    if (s.step === 'connect') {
      lines.push(
        `${c.faint('1')} ${c.success(`Connect with ${s.provider}`)} ${c.faint('(1-click OAuth, no API-key copy-paste)')}`,
        `${c.brand('›')} ${c.text('Enter')} ${c.faint('to open the browser and approve access')}`,
        '',
        `${c.faint('2')} ${c.text('Paste API key manual')} ${c.faint('tekan K')}`,
        '',
        c.faint('The browser will open automatically. After approval, return to the terminal.'),
        c.faint('token saved terenkripsi in vault lokal ~/.exelyn/providers.json.'),
      );
      if (s.error) lines.push('', c.error(s.error));
      return lines;
    }
    if (s.step === 'key') {
      const masked = s.value ? '•'.repeat(Math.min(24, Math.max(8, s.value.length))) : '';
      lines.push(
        `${c.faint('1')} ${c.text('API key')} ${s.existing ? c.success('(already saved)') : c.warn('(not set)')}`,
        `${c.brand(glyphs.user)} ${masked || c.faint('paste API key di sini, lalu Enter')}`,
        '',
        c.faint('Key saved terenkripsi in vault lokal ~/.exelyn/providers.json (mode 0600).'),
        c.faint('after the key is valid, the model list appears automatically. Free models come first.')
      );
      return lines;
    }
    if (s.step === 'loading') {
      lines.push(c.warn('Fetching the model list from the provider...'), c.faint('Please wait.'));
      if (s.error) lines.push('', c.error(s.error));
      return lines;
    }
    const visible = this.visibleSetupModels(s);
    lines.push(
      `${c.faint('2')} ${c.text('Select model')} ${c.faint(`(${visible.length} models, free first)`)}`,
      ''
    );
    if (!visible.length) lines.push(c.faint('No models are available to select.'));
    visible.forEach((model, index) => {
      const active = index === s.index;
      const free = model.free ? c.success('FREE') : c.warn('PAID');
      const chat = model.chat === false ? c.error('NO-CHAT') : '';
      const tools = model.tools === false ? c.error('NO-TOOLS') : c.info('TOOLS');
      const context = model.context ? c.faint(`${Math.round(model.context / 1000)}k`) : '';
      const cursor = active ? c.brand('›') : ' ';
      lines.push(`${cursor} ${String(index + 1).padStart(2)}. ${active ? c.brand(model.id) : c.text(model.id)} ${free}${chat ? ` ${chat}` : ''} ${tools}${context ? ` ${context}` : ''}`);
    });
    lines.push('', c.faint('↑↓ select · page up/down · Enter use · Esc cancel'));
    if (s.error) lines.push('', c.error(s.error));
    return lines;
  }

  async loadSetupModels() {
    const s = this.setup;
    if (!s) return;
    s.step = 'loading';
    s.error = '';
    if (this.overlay) this.overlay.body = this.setupBody();
    this.dirty = true;
    const key = s.keyName ? (s.value || process.env[s.keyName] || '') : (process.env.OLLAMA_HOST || 'localhost');
    const result = await features.checkProvider(s.provider, key);
    if (!this.setup || this.setup !== s) return;
    s.connected = Boolean(result.connected);
    if (!result.ok) {
      s.models = [];
      s.error = result.error || 'provider connection failed.';
      s.step = s.keyName ? 'key' : 'loading';
      if (this.overlay) {
        this.overlay.body = this.setupBody();
        this.overlay.footer = s.keyName ? 'paste API key · Enter retry · Esc cancel' : 'fetch the model list · Esc cancel';
      }
      this.dirty = true;
      return;
    }
    const catalog = require('../provider/catalog');
    s.models = catalog.sortModels(result.models || []);
    s.index = 0;
    s.step = s.models.length ? 'model' : 'key';
    if (!s.models.length) s.error = s.error || 'No models are available to select.';
    if (this.overlay) {
      this.overlay.body = this.setupBody();
      this.overlay.footer = s.step === 'model' ? '↑↓ select · page up/down · Enter use · Esc cancel' : 'paste API key · Enter retry · Esc cancel';
    }
    this.dirty = true;
  }

  async connectSetupOAuth() {
    const s = this.setup;
    if (!s) return;
    s.step = 'loading';
    s.error = '';
    if (this.overlay) this.overlay.body = this.setupBody();
    this.dirty = true;
    const result = await this.withBusy(`OAuth ${s.provider}`, () => features.authorizeProvider(s.provider, {
      onCode: (info) => {
        const code = info.user_code || info.code || '';
        const url = info.verification_uri || info.verification_url || info.authorization_url || '';
        if (code || url) this.showToast(`OAuth ${s.provider}: ${code} ${url}`.trim(), 'info', 20000);
      },
    }));
    if (!this.setup || this.setup !== s) return;
    if (!result || !result.ok) {
      s.step = 'connect';
      s.error = result?.error || 'OAuth failed. Check the browser or the error toast.';
      if (this.overlay) this.overlay.body = this.setupBody();
      this.dirty = true;
      return;
    }
    this.reloadEnv();
    s.existing = true;
    s.connected = true;
    await this.loadSetupModels();
    if (!this.setup || this.setup !== s) return;
    if (result.model) {
      const index = s.models.findIndex((model) => model.id === result.model);
      if (index >= 0) s.index = index;
    }
    if (s.models.length) {
      this.showToast(`OAuth ${s.provider} succeeded · default model ${result.model || s.models[s.index].id}`, 'success', 6000);
      this.chooseSetupModel();
    } else {
      s.step = 'connect';
      s.error = s.error || 'OAuth succeeded, but the model catalog could not be loaded. Try Refresh model.';
      if (this.overlay) this.overlay.body = this.setupBody();
      this.dirty = true;
    }
  }

  visibleSetupModels(s = this.setup) {
    return s && Array.isArray(s.models) ? s.models : [];
  }

  chooseSetupModel() {
    const s = this.setup;
    const models = this.visibleSetupModels(s);
    const model = models[s.index];
    if (!model) return;
    const updates = { AI_PROVIDER: s.provider };
    if (s.provider === 'ollama') updates.OLLAMA_MODEL = model.id;
    features.writeEnv(updates);
    this.applyModel(model.id, 'default', { silent: true });
    this.setup = null;
    this.closeOverlay();
    const warning = model.tools === false ? ' · model no melaporkan tools' : '';
    if (s.onboarding) {
      this.showToast(`Model ready${warning} · select the approval mode`, model.tools === false ? 'warn' : 'info', 5000);
      this.openApprovalMode({ afterSetup: true });
      return;
    }
    this.showToast(`Model ${s.provider}: ${model.id}${warning}`, model.tools === false ? 'warn' : 'success', 6000);
  }

  handleSetupData(data) {
    for (const key of overlayKeys(data)) {
      if (!this.overlay) return;
      if (key === 'escape' || key === 'ctrl-c') {
        this.setup = null;
        this.closeOverlay();
        return;
      }
      const s = this.setup;
      if (!s) return;
      if (s.step === 'connect') {
        if (key === 'enter' || key === 'char:o') {
          this.connectSetupOAuth();
          return;
        }
        if (key === 'char:k') {
          s.step = 'key';
          if (this.overlay) this.overlay.footer = 'paste API key · Enter continue · Esc cancel';
          if (this.overlay) this.overlay.body = this.setupBody();
          this.dirty = true;
        }
        continue;
      }
      if (s.step === 'key') {
        if (key === 'enter') {
          const value = s.value.trim();
          if (!value && !s.existing) {
            this.showToast(`API key ${s.keyName} is still empty.`, 'warn', 5000);
            continue;
          }
          if (value) features.saveProviderKey(s.provider, value);
          features.writeEnv({ AI_PROVIDER: s.provider });
          this.reloadEnv();
          s.value = '';
          s.existing = true;
          s.connected = false;
          s.error = '';
          this.loadSetupModels();
          continue;
        }
        if (key === 'backspace') s.value = s.value.slice(0, -1);
        else if (key.startsWith('char:')) s.value += key.slice(5).replace(/[\r\n]/g, '');
      } else if (s.step === 'model') {
        const visible = this.visibleSetupModels(s);
        if (key === 'up') s.index = Math.max(0, s.index - 1);
        else if (key === 'down') s.index = Math.min(Math.max(0, visible.length - 1), s.index + 1);
        else if (key === 'page-up') s.index = Math.max(0, s.index - 10);
        else if (key === 'page-down') s.index = Math.min(Math.max(0, visible.length - 1), s.index + 10);
        else if (key === 'enter') {
          this.chooseSetupModel();
          return;
        }
      }
      if (this.overlay) this.overlay.body = this.setupBody();
      this.dirty = true;
    }
  }

  reloadEnv() {
    try {
      const env = features.readEnvFile();
      for (const [key, value] of Object.entries(env)) process.env[key] = value;
      features.hydrateProviderKeys();
    } catch {}
  }
}

module.exports = { App, mouseScrollDelta };
