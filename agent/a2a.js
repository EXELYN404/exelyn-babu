'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.EXELYN_A2A_DIR
  ? path.resolve(process.env.EXELYN_A2A_DIR)
  : path.join(ROOT, 'memory', 'a2a', 'tasks');
const PROTOCOL_VERSION = '1.0.0';
const TERMINAL = new Set([
  'TASK_STATE_COMPLETED',
  'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_REJECTED',
]);
const INTERRUPTED = new Set(['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED']);
const tasks = new Map();
const waiters = new Map();

class A2AError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

function now() {
  return new Date().toISOString();
}

function uid(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function ensureDir() {
  fs.mkdirSync(TASK_DIR, { recursive: true });
}

function taskFile(id) {
  return path.join(TASK_DIR, `${String(id).replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
}

function save(task) {
  tasks.set(task.id, task);
  try {
    ensureDir();
    fs.writeFileSync(taskFile(task.id), `${JSON.stringify(task, null, 2)}\n`, 'utf8');
  } catch {}
  return task;
}

function load(id) {
  const key = String(id || '');
  if (tasks.has(key)) return tasks.get(key);
  try {
    const task = JSON.parse(fs.readFileSync(taskFile(key), 'utf8'));
    tasks.set(task.id, task);
    return task;
  } catch {
    return null;
  }
}

function stored() {
  ensureDir();
  const ids = new Set(tasks.keys());
  for (const name of fs.readdirSync(TASK_DIR)) {
    if (name.endsWith('.json')) ids.add(name.replace(/\.json$/, ''));
  }
  return [...ids].map(load).filter(Boolean);
}

function stateOf(task) {
  return task?.status?.state || 'TASK_STATE_UNKNOWN';
}

function isTerminal(task) {
  return TERMINAL.has(stateOf(task));
}

function isInterrupted(task) {
  return INTERRUPTED.has(stateOf(task));
}

function messageText(message) {
  if (!message) return '';
  if (typeof message === 'string') return message.trim();
  const parts = Array.isArray(message.parts) ? message.parts : [];
  return parts.map((part) => {
    if (typeof part === 'string') return part;
    if (typeof part.text === 'string') return part.text;
    if (part.data != null) return JSON.stringify(part.data);
    if (part.file?.uri) return part.file.uri;
    return '';
  }).filter(Boolean).join('\n').trim();
}

function agentMessage(text, options = {}) {
  return {
    messageId: options.messageId || uid('msg'),
    role: 'ROLE_AGENT',
    parts: [{ text: String(text || '') }],
    ...(options.contextId ? { contextId: options.contextId } : {}),
    ...(options.taskId ? { taskId: options.taskId } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
  };
}

function userMessage(text, options = {}) {
  return {
    messageId: options.messageId || uid('msg'),
    role: 'ROLE_USER',
    parts: [{ text: String(text || '') }],
    ...(options.contextId ? { contextId: options.contextId } : {}),
    ...(options.taskId ? { taskId: options.taskId } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
  };
}

function status(task, state, message, metadata) {
  task.status = {
    state,
    timestamp: now(),
    ...(message ? { message } : {}),
    ...(metadata ? { metadata } : {}),
  };
  return task;
}

function taskView(task, historyLength) {
  const view = {
    id: task.id,
    contextId: task.contextId,
    status: clone(task.status),
    artifacts: clone(task.artifacts || []),
    metadata: clone(task.metadata || {}),
  };
  const history = Array.isArray(task.history) ? task.history : [];
  if (historyLength === undefined || historyLength === null) {
    view.history = clone(history);
  } else if (Number(historyLength) > 0) {
    view.history = clone(history.slice(-Number(historyLength)));
  }
  return view;
}

function statusEvent(task, final, metadata) {
  return {
    taskId: task.id,
    contextId: task.contextId,
    status: clone(task.status),
    final: Boolean(final),
    ...(metadata ? { metadata } : {}),
  };
}

function artifactEvent(task, artifact, lastChunk = true) {
  return {
    taskId: task.id,
    contextId: task.contextId,
    artifact: clone(artifact),
    append: false,
    lastChunk: Boolean(lastChunk),
  };
}

function addHistory(task, message) {
  if (!message) return;
  task.history = [...(task.history || []), clone(message)].slice(-200);
}

function addArtifact(task, text, name = 'result') {
  if (text == null || String(text) === '') return null;
  const artifact = {
    artifactId: uid('artifact'),
    name,
    parts: [{ text: String(text) }],
  };
  task.artifacts = [...(task.artifacts || []), artifact];
  return artifact;
}

function settle(task) {
  if (!isTerminal(task) && !isInterrupted(task)) return;
  const listeners = waiters.get(task.id);
  if (!listeners) return;
  waiters.delete(task.id);
  for (const resolve of listeners) resolve(taskView(task));
}

function waitFor(taskId, timeoutMs = 600000) {
  const task = load(taskId);
  if (!task) return Promise.reject(new A2AError(-32001, `Task not found: ${taskId}`));
  if (isTerminal(task) || isInterrupted(task)) return Promise.resolve(taskView(task));
  return new Promise((resolve) => {
    const set = waiters.get(task.id) || new Set();
    waiters.set(task.id, set);
    const timer = setTimeout(() => {
      set.delete(done);
      if (!set.size) waiters.delete(task.id);
      resolve(taskView(load(task.id) || task));
    }, Math.max(1000, Number(timeoutMs) || 600000));
    const done = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    set.add(done);
  });
}

function applySessionEvent(taskId, event, sessionStatus) {
  const task = load(taskId);
  if (!task || isTerminal(task)) return;
  task.metadata = task.metadata || {};
  task.metadata.lastEvent = { type: event.type, ts: event.ts || Date.now() };
  try { require('./proof_bundle').recordEvent(task, event, { workspace: task.metadata.workspace }); } catch {}
  if (event.type === 'start') {
    status(task, 'TASK_STATE_WORKING', agentMessage('Working on the task.', { contextId: task.contextId, taskId: task.id }));
  } else if (event.type === 'tool_start') {
    task.metadata.lastTool = event.tool || '';
    status(task, 'TASK_STATE_WORKING');
  } else if (event.type === 'approval') {
    status(task, 'TASK_STATE_INPUT_REQUIRED', agentMessage(`Approval required for ${event.tool || 'a tool'}.`, {
      contextId: task.contextId,
      taskId: task.id,
      metadata: { approvalId: event.approvalId || '', risk: event.risk || '' },
    }));
    task.metadata.approvalId = event.approvalId || '';
  } else if (event.type === 'approval_resolved') {
    delete task.metadata.approvalId;
    status(task, 'TASK_STATE_WORKING');
  } else if (event.type === 'final') {
    const ok = event.ok !== false;
    const output = String(event.output || event.error || '');
    task.metadata.output = output;
    if (output) addArtifact(task, output, ok ? 'result' : 'error');
    addHistory(task, agentMessage(output, { contextId: task.contextId, taskId: task.id }));
    status(task, ok ? 'TASK_STATE_COMPLETED' : 'TASK_STATE_FAILED', agentMessage(output, { contextId: task.contextId, taskId: task.id }));
    try {
      require('./proof_bundle').addProofArtifact(task, { workspace: task.metadata.workspace });
    } catch (err) {
      task.metadata.proof = { ok: false, error: String(err.message || err).slice(0, 500) };
    }
    try {
      const proof = {
        manifest: { root: task.metadata.proof?.root || '' },
        sessionId: task.metadata.proofSession,
        result: { outputHash: task.metadata.proof?.proofHash || '' },
      };
      const fulfilled = require('./agent_contracts').fulfill(task.metadata.contract, proof, { success: ok, blocked: !ok });
      task.metadata.contract = fulfilled.contract || task.metadata.contract;
      task.metadata.contractStatus = fulfilled.ok ? 'fulfilled' : 'failed';
    } catch (err) {
      task.metadata.contractStatus = 'error';
      task.metadata.contractError = String(err.message || err).slice(0, 500);
    }
  } else if (event.type === 'session_end') {
    if (!isTerminal(task)) status(task, sessionStatus === 'cancelled' ? 'TASK_STATE_CANCELED' : 'TASK_STATE_FAILED');
  } else if (event.type === 'cancel') {
    status(task, 'TASK_STATE_CANCELED', agentMessage('Task canceled.', { contextId: task.contextId, taskId: task.id }));
  } else if (event.type === 'error') {
    status(task, 'TASK_STATE_FAILED', agentMessage(String(event.message || 'Task failed.'), { contextId: task.contextId, taskId: task.id }));
  }
  save(task);
  settle(task);
}

function bindSession(taskId, sessionId, options = {}) {
  const svc = options.sessionService || require('../server/session_service');
  const unsubscribe = svc.subscribe(sessionId, (event) => applySessionEvent(taskId, event));
  const current = svc.get(sessionId);
  if (current?.status === 'done') {
    const final = (current.events || []).slice().reverse().find((event) => event.type === 'final');
    if (final) applySessionEvent(taskId, final, current.status);
  }
  return unsubscribe;
}

function newTask(message, options = {}) {
  const contextId = String(message?.contextId || options.contextId || uid('context'));
  const task = {
    id: uid('task'),
    contextId,
    status: {
      state: 'TASK_STATE_SUBMITTED',
      timestamp: now(),
    },
    artifacts: [],
    history: [clone(message)],
    metadata: {
      ...(options.metadata || {}),
      createdAt: now(),
      sessionId: '',
      proofSession: '',
      workspace: options.workspace || '',
    },
  };
  task.metadata.proofSession = `a2a-${task.id}`;
  try {
    const card = require('./agent_identity').ensure({ workspace: options.workspace || process.cwd() });
    task.metadata.contract = require('./agent_contracts').create({
      runId: task.id,
      goal: messageText(message),
      workspace: options.workspace || process.cwd(),
      identity: card,
      requiredProof: true,
    });
  } catch (err) {
    task.metadata.contractError = String(err.message || err).slice(0, 500);
  }
  return save(task);
}

function startSession(task, text, options = {}) {
  const svc = options.sessionService || require('../server/session_service');
  const baseRunner = typeof options.runner === 'function'
    ? options.runner
    : (input, ctx) => require('../orchestrator').run(input, ctx);
  const runner = async (input, ctx) => {
    const result = await baseRunner(input, {
      ...ctx,
      sessionId: task.metadata.proofSession,
      proofSession: task.metadata.proofSession,
      turnId: task.id,
    });
    task.metadata.resultSummary = require('./proof_bundle').summarizeResult(result);
    task.metadata.output = String(result?.output || '');
    save(task);
    return result;
  };
  const started = svc.start({
    input: text,
    title: text.slice(0, 80),
    workspace: options.workspace,
    model: options.model,
    approvalMode: options.approvalMode || 'auto',
    runner,
  });
  if (!started?.ok) {
    status(task, 'TASK_STATE_FAILED', agentMessage(started?.error || 'Unable to start task.'));
    save(task);
    return { ok: false, task };
  }
  task.metadata.sessionId = started.session.id;
  save(task);
  bindSession(task.id, started.session.id, options);
  return { ok: true, task, session: started.session };
}

async function sendMessage(params = {}, options = {}) {
  const message = params.message;
  const text = messageText(message);
  if (!text) throw new A2AError(-32602, 'message.parts must contain text or data.');
  const taskId = String(message?.taskId || '').trim();
  if (taskId) {
    const existing = load(taskId);
    if (!existing) throw new A2AError(-32001, `Task not found: ${taskId}`);
    if (isTerminal(existing)) throw new A2AError(-32004, 'Task is already in a terminal state.');
    addHistory(existing, message);
    const sessionId = existing.metadata?.sessionId;
    if (sessionId) (options.sessionService || require('../server/session_service')).steer(sessionId, text);
    save(existing);
    return taskView(existing, params.historyLength);
  }

  const task = newTask(message, options);
  const started = startSession(task, text, options);
  if (!started.ok) return taskView(task, params.historyLength);
  if (params.configuration?.returnImmediately) return taskView(task, params.historyLength);
  return waitFor(task.id, options.timeoutMs);
}

async function getTask(params = {}) {
  const task = load(params.id || params.taskId);
  if (!task) throw new A2AError(-32001, `Task not found: ${params.id || params.taskId}`);
  return taskView(task, params.historyLength);
}

async function listTasks(params = {}) {
  const pageSize = Math.max(1, Math.min(100, Number(params.pageSize) || 50));
  const all = stored()
    .filter((task) => !params.contextId || task.contextId === params.contextId)
    .filter((task) => !params.status || stateOf(task) === params.status)
    .sort((a, b) => String(b.status?.timestamp || '').localeCompare(String(a.status?.timestamp || '')));
  const offset = Number(String(params.pageToken || '').replace(/^o:/, '')) || 0;
  const page = all.slice(offset, offset + pageSize);
  return {
    tasks: page.map((task) => taskView(task, params.historyLength)),
    nextPageToken: offset + pageSize < all.length ? `o:${offset + pageSize}` : '',
  };
}

async function cancelTask(params = {}, options = {}) {
  const task = load(params.id || params.taskId);
  if (!task) throw new A2AError(-32001, `Task not found: ${params.id || params.taskId}`);
  if (isTerminal(task)) throw new A2AError(-32002, 'Task is already terminal.');
  const sessionId = task.metadata?.sessionId;
  if (sessionId) (options.sessionService || require('../server/session_service')).cancel(sessionId);
  status(task, 'TASK_STATE_CANCELED', agentMessage('Task canceled.', { contextId: task.contextId, taskId: task.id }));
  save(task);
  settle(task);
  return taskView(task);
}

function agentCard(baseUrl, options = {}) {
  const version = options.version || (() => {
    try { return require('../package.json').version; } catch { return '0.0.0'; }
  })();
  const root = String(baseUrl || options.baseUrl || `http://127.0.0.1:${process.env.EXELYN_SERVER_PORT || 4096}`).replace(/\/$/, '');
  return {
    protocolVersion: PROTOCOL_VERSION,
    name: options.name || 'Exelyn Agent',
    description: options.description || 'Terminal-native autonomous agent runtime with evidence-backed completion, durable work, and reproducible verification.',
    url: `${root}/a2a`,
    preferredTransport: 'JSONRPC',
    additionalInterfaces: [{ url: `${root}/a2a`, transport: 'JSONRPC' }],
    version,
    provider: {
      organization: 'Exelyn Research',
      url: 'https://github.com/EXELYN404/exelyn-babu',
    },
    documentationUrl: 'https://github.com/EXELYN404/exelyn-babu/blob/main/docs/architecture.md',
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
      extendedAgentCard: true,
    },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    extensions: [{
      uri: 'https://exelyn.dev/a2a/proof/v1',
      description: 'Signed execution proof artifact for verifiable agent handoff.',
      required: false,
    }],
    skills: [
      { id: 'software-engineering', name: 'Software engineering', description: 'Plan, implement, test, and verify changes in a local repository.', tags: ['coding', 'testing', 'git'] },
      { id: 'research', name: 'Research', description: 'Search, read, compare, and cite sources with evidence checks.', tags: ['web', 'research', 'citations'] },
      { id: 'browser-automation', name: 'Browser automation', description: 'Navigate and verify web applications with Chromium.', tags: ['browser', 'ui', 'verification'] },
      { id: 'durable-autonomy', name: 'Durable autonomy', description: 'Run long-lived jobs, scheduled work, and subagents with restart-safe state.', tags: ['jobs', 'scheduling', 'subagents'] },
      { id: 'evidence-verification', name: 'Evidence and verification', description: 'Require real verification before a final answer and reject stale claims.', tags: ['evidence', 'verification', 'gates'] },
      { id: 'reproducible-debugging', name: 'Reproducible debugging', description: 'Turn failures into regression tests and detect runtime behavior drift.', tags: ['debugging', 'regression', 'behavior-diff'] },
      { id: 'verifiable-handoff', name: 'Verifiable handoff', description: 'Return a signed proof bundle that another agent can verify before trusting the result.', tags: ['proof', 'a2a', 'trust'] },
    ],
  };
}

function requestJson(url, payload, options = {}) {
  const target = new URL(url);
  const lib = target.protocol === 'http:' ? http : https;
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    Accept: 'application/json',
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {}),
  };
  return new Promise((resolve, reject) => {
    const req = lib.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || undefined,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      headers,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = data ? JSON.parse(data) : null; } catch {}
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error = new Error(`A2A HTTP ${res.statusCode}: ${json?.error?.message || data.slice(0, 240)}`);
          error.status = res.statusCode;
          error.body = json;
          return reject(error);
        }
        if (json?.error) {
          const error = new A2AError(json.error.code, json.error.message || 'A2A error', json.error.data);
          error.body = json;
          return reject(error);
        }
        resolve(json);
      });
    });
    req.on('error', reject);
    req.setTimeout(Math.max(1000, Number(options.timeoutMs) || 120000), () => req.destroy(new Error('A2A request timeout')));
    req.write(body);
    req.end();
  });
}

function rpc(url, method, params = {}, options = {}) {
  return requestJson(url, { jsonrpc: '2.0', id: options.id || uid('rpc'), method, params }, options);
}

async function discover(baseUrl, options = {}) {
  const root = String(baseUrl || '').replace(/\/$/, '');
  const candidates = [`${root}/.well-known/agent-card.json`, `${root}/.well-known/agent.json`];
  let lastError = null;
  for (const url of candidates) {
    try {
      const target = new URL(url);
      const lib = target.protocol === 'http:' ? http : https;
      const card = await new Promise((resolve, reject) => {
        const req = lib.get({
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || undefined,
          path: `${target.pathname}${target.search}`,
          headers: { Accept: 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
        }, (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            try { resolve(JSON.parse(data)); } catch (err) { reject(new Error(`Invalid agent card: ${err.message}`)); }
          });
        });
        req.on('error', reject);
        req.setTimeout(Math.max(1000, Number(options.timeoutMs) || 30000), () => req.destroy(new Error('Agent card timeout')));
      });
      return { ok: true, url, card };
    } catch (err) {
      lastError = err;
    }
  }
  return { ok: false, error: lastError?.message || 'Agent card not found.' };
}

async function send(url, text, options = {}) {
  const message = typeof text === 'string' ? userMessage(text, options) : text;
  const response = await rpc(url, 'SendMessage', {
    message,
    configuration: {
      returnImmediately: Boolean(options.returnImmediately),
      acceptedOutputModes: ['text/plain', 'application/json'],
    },
    metadata: options.metadata || {},
  }, options);
  const task = response?.result?.task || response?.result;
  if (task && typeof task === 'object') {
    try { response.proof = require('./proof_bundle').verifyTask(task); } catch (err) {
      response.proof = { ok: false, present: false, errors: [String(err.message || err)] };
    }
  }
  return response;
}

function parseSse(buffer, onEvent) {
  let rest = buffer;
  let index;
  while ((index = rest.indexOf('\n\n')) !== -1) {
    const chunk = rest.slice(0, index);
    rest = rest.slice(index + 2);
    const data = chunk.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data) continue;
    try { onEvent(JSON.parse(data)); } catch {}
  }
  return rest;
}

function stream(url, text, options = {}, onEvent = () => {}) {
  const target = new URL(url);
  const lib = target.protocol === 'http:' ? http : https;
  const message = typeof text === 'string' ? userMessage(text, options) : text;
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: options.id || uid('rpc'),
    method: 'SendStreamingMessage',
    params: {
      message,
      configuration: { acceptedOutputModes: ['text/plain', 'application/json'] },
      metadata: options.metadata || {},
    },
  });
  return new Promise((resolve, reject) => {
    const req = lib.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || undefined,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        Accept: 'text/event-stream',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(options.headers || {}),
      },
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => reject(new Error(`A2A stream HTTP ${res.statusCode}: ${data.slice(0, 240)}`)));
        return;
      }
      let buffer = '';
      const events = [];
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        buffer = parseSse(buffer, (event) => {
          events.push(event);
          onEvent(event);
        });
      });
      res.on('end', () => {
        let proof = null;
        const proofEvent = [...events].reverse().find((event) => {
          const artifact = event?.result?.artifactUpdate?.artifact;
          return artifact?.metadata?.mediaType === require('./proof_bundle').MEDIA_TYPE;
        });
        if (proofEvent) {
          const artifact = proofEvent.result.artifactUpdate.artifact;
          const data = (artifact.parts || []).find((part) => part?.data)?.data;
          try { proof = require('./proof_bundle').verify(data); } catch (err) {
            proof = { ok: false, present: true, errors: [String(err.message || err)] };
          }
        }
        resolve({ ok: true, events, proof });
      });
    });
    req.on('error', reject);
    req.setTimeout(Math.max(1000, Number(options.timeoutMs) || 600000), () => req.destroy(new Error('A2A stream timeout')));
    req.write(payload);
    req.end();
  });
}

async function getRemoteTask(url, taskId, options = {}) {
  return rpc(url, 'GetTask', { id: taskId }, options);
}

async function listRemoteTasks(url, params = {}, options = {}) {
  return rpc(url, 'ListTasks', params, options);
}

async function cancelRemoteTask(url, taskId, options = {}) {
  return rpc(url, 'CancelTask', { id: taskId }, options);
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function streamTask(task, req, res, rpcId, options = {}) {
  const svc = options.sessionService || require('../server/session_service');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let closed = false;
  let lastState = '';
  let lastArtifacts = 0;
  const send = (result) => {
    if (closed) return;
    writeSse(res, { jsonrpc: '2.0', id: rpcId, result });
  };
  const finish = () => {
    if (closed) return;
    closed = true;
    try { unsubscribe(); } catch {}
    res.end();
  };
  const emit = (current) => {
    if (lastState !== stateOf(current)) {
      lastState = stateOf(current);
      send({ statusUpdate: statusEvent(current, isTerminal(current)) });
    }
    const artifacts = current.artifacts || [];
    for (let index = lastArtifacts; index < artifacts.length; index += 1) {
      send({ artifactUpdate: artifactEvent(current, artifacts[index], true) });
    }
    lastArtifacts = artifacts.length;
    if (isTerminal(current)) finish();
  };
  const unsubscribe = svc.subscribe(task.metadata.sessionId, (event) => {
    applySessionEvent(task.id, event);
    emit(load(task.id) || task);
  });
  req.on('close', finish);
  send({ task: taskView(task) });
  const current = load(task.id) || task;
  emit(current);
  return { send, finish, emit };
}

function handleStreamingRpc(payload, req, res, options = {}) {
  const id = payload?.id ?? null;
  const method = String(payload?.method || '');
  if (!['SendStreamingMessage', 'message/stream', 'SubscribeToTask', 'tasks/resubscribe'].includes(method)) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    writeSse(res, { jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported streaming method: ${method}` } });
    return res.end();
  }
  if (method === 'SubscribeToTask' || method === 'tasks/resubscribe') {
    const task = load(payload?.params?.id || payload?.params?.taskId);
    if (!task) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      writeSse(res, { jsonrpc: '2.0', id, error: { code: -32001, message: 'Task not found.' } });
      return res.end();
    }
    return streamTask(task, req, res, id, options);
  }
  const params = payload?.params || {};
  const text = messageText(params.message);
  if (!text) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    writeSse(res, { jsonrpc: '2.0', id, error: { code: -32602, message: 'message.parts must contain text.' } });
    return res.end();
  }
  const task = newTask(params.message, options);
  const started = startSession(task, text, options);
  if (!started.ok) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    writeSse(res, { jsonrpc: '2.0', id, result: { task: taskView(task) } });
    writeSse(res, { jsonrpc: '2.0', id, result: { statusUpdate: statusEvent(task, true) } });
    return res.end();
  }
  return streamTask(task, req, res, id, options);
}

async function handleRpc(payload, options = {}) {
  const id = payload?.id ?? null;
  const method = String(payload?.method || '');
  try {
    if (payload?.jsonrpc !== '2.0' || !method) throw new A2AError(-32600, 'Invalid JSON-RPC request.');
    let result;
    switch (method) {
      case 'SendMessage':
      case 'message/send':
        result = { task: await sendMessage(payload.params || {}, options) };
        break;
      case 'GetTask':
      case 'tasks/get':
        result = await getTask(payload.params || {});
        break;
      case 'ListTasks':
      case 'tasks/list':
        result = await listTasks(payload.params || {});
        break;
      case 'CancelTask':
      case 'tasks/cancel':
        result = await cancelTask(payload.params || {}, options);
        break;
      case 'GetExtendedAgentCard':
      case 'agent/getAuthenticatedExtendedCard':
        result = agentCard(options.baseUrl, options);
        break;
      case 'CreateTaskPushNotificationConfig':
      case 'GetTaskPushNotificationConfig':
      case 'ListTaskPushNotificationConfigs':
      case 'DeleteTaskPushNotificationConfig':
      case 'tasks/pushNotificationConfig/set':
      case 'tasks/pushNotificationConfig/get':
      case 'tasks/pushNotificationConfig/list':
      case 'tasks/pushNotificationConfig/delete':
        throw new A2AError(-32003, 'Push notifications are not supported by this agent.');
      case 'SendStreamingMessage':
      case 'message/stream':
      case 'SubscribeToTask':
      case 'tasks/resubscribe':
        throw new A2AError(-32004, 'Streaming methods must use the SSE endpoint.');
      default:
        throw new A2AError(-32601, `Method not found: ${method}`);
    }
    return { jsonrpc: '2.0', id, result };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: Number(err.code) || -32603,
        message: err.message || 'Internal error',
        ...(err.data ? { data: err.data } : {}),
      },
    };
  }
}

module.exports = {
  A2AError,
  PROTOCOL_VERSION,
  TASK_STATE: {
    SUBMITTED: 'TASK_STATE_SUBMITTED',
    WORKING: 'TASK_STATE_WORKING',
    INPUT_REQUIRED: 'TASK_STATE_INPUT_REQUIRED',
    COMPLETED: 'TASK_STATE_COMPLETED',
    FAILED: 'TASK_STATE_FAILED',
    CANCELED: 'TASK_STATE_CANCELED',
    REJECTED: 'TASK_STATE_REJECTED',
  },
  agentCard,
  messageText,
  userMessage,
  agentMessage,
  newTask,
  startSession,
  sendMessage,
  getTask,
  listTasks,
  cancelTask,
  handleRpc,
  handleStreamingRpc,
  discover,
  rpc,
  send,
  stream,
  getRemoteTask,
  listRemoteTasks,
  cancelRemoteTask,
  verifyTaskProof: (task) => require('./proof_bundle').verifyTask(task),
  taskView,
  statusEvent,
  artifactEvent,
  load,
  stored,
  isTerminal,
  isInterrupted,
};
