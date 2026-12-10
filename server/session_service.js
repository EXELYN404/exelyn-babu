'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const trace = require('../agent/trace');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_DAEMON_SESSIONS_DIR
  ? path.resolve(process.env.EXELYN_DAEMON_SESSIONS_DIR)
  : path.join(ROOT, 'memory', 'daemon-sessions');

const sessions = new Map();
const buses = new Map();

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function fileFor(id) {
  return path.join(DIR, `${id}.json`);
}

function publicState(state) {
  return {
    id: state.id,
    title: state.title,
    status: state.status,
    input: state.input,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    output: state.output || '',
    error: state.error || null,
    cancelled: Boolean(state.cancelled),
    queue: (state.queue || []).slice(),
    pendingApprovals: Array.from((state.pending || new Map()).values()).map((item) => ({
      id: item.id,
      tool: item.request.tool,
      risk: item.request.risk,
      description: item.request.description,
      createdAt: item.createdAt,
    })),
    events: (state.events || []).slice(-500),
  };
}

function persist(state) {
  try {
    ensure();
    fs.writeFileSync(fileFor(state.id), JSON.stringify(publicState(state), null, 2));
  } catch {}
}

function bus(id) {
  if (!buses.has(id)) buses.set(id, new EventEmitter());
  return buses.get(id);
}

function emit(state, event) {
  const item = { ts: Date.now(), ...event };
  state.events.push(item);
  if (state.events.length > 2000) state.events = state.events.slice(-1500);
  state.updatedAt = new Date().toISOString();
  try { trace.append(state.id, item); } catch {}
  persist(state);
  bus(state.id).emit('event', item);
}

function waitApproval(state, request) {
  const id = `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      state.pending.delete(id);
      resolve({ approved: false, reason: 'Approval timeout' });
    }, Math.max(1000, Number(process.env.EXELYN_APPROVAL_TIMEOUT_MS) || 600000));
    state.pending.set(id, {
      id,
      request,
      createdAt: new Date().toISOString(),
      resolve: (decision) => {
        clearTimeout(timer);
        state.pending.delete(id);
        resolve(decision);
      },
    });
    emit(state, { type: 'approval', approvalId: id, ...request });
  });
}

async function execute(state) {
  while (state.queue.length) {
    if (state.cancelled) break;
    const input = state.queue.shift();
    state.input = input;
    state.status = 'running';
    emit(state, { type: 'start', input });
    try {
      const runner = state.runner || ((task, ctx) => require('../orchestrator').run(task, ctx));
      const result = await runner(input, {
        stream: true,
        approvalMode: state.approvalMode,
        autoApprove: state.approvalMode !== 'manual',
        fullAccess: state.approvalMode === 'full',
        workspace: state.workspace,
        model: state.model,
        isCancelled: () => state.cancelled,
        approve: (request) => waitApproval(state, request),
        onEvent: (event) => emit(state, event),
      });
      state.output = result?.output || '';
      state.error = result?.error || null;
      emit(state, { type: 'final', ok: Boolean(result?.success), output: state.output, error: state.error });
    } catch (err) {
      state.error = err.message;
      emit(state, { type: 'final', ok: false, output: '', error: state.error });
    }
  }
  state.status = state.cancelled ? 'cancelled' : 'done';
  for (const pending of state.pending.values()) pending.resolve({ approved: false, reason: 'Session selesai.' });
  state.pending.clear();
  emit(state, { type: 'session_end', status: state.status });
}

function start(options = {}) {
  const input = String(options.input || options.task || '').trim();
  if (!input) return { ok: false, error: 'input wajib diisi' };
  const id = trace.newSessionId('daemon');
  const state = {
    id,
    title: options.title || input.slice(0, 60),
    status: 'queued',
    input,
    workspace: options.workspace,
    model: options.model,
    approvalMode: options.approvalMode || 'auto',
    runner: typeof options.runner === 'function' ? options.runner : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    events: [],
    queue: [input],
    pending: new Map(),
    cancelled: false,
    output: '',
    error: null,
  };
  sessions.set(id, state);
  persist(state);
  setImmediate(() => execute(state));
  return { ok: true, session: publicState(state) };
}

function get(id) {
  let state = sessions.get(id);
  if (!state) {
    try {
      const data = JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
      state = { ...data, queue: data.queue || [], pending: new Map(), events: data.events || [], cancelled: Boolean(data.cancelled) };
      sessions.set(id, state);
    } catch {
      return null;
    }
  }
  return publicState(state);
}

function list() {
  ensure();
  const ids = new Set([
    ...sessions.keys(),
    ...fs.readdirSync(DIR).filter((name) => name.endsWith('.json')).map((name) => name.replace(/\.json$/, '')),
  ]);
  return Array.from(ids)
    .map((id) => get(id))
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 50);
}

function approve(id, approvalId, decision, options = {}) {
  const state = sessions.get(id);
  if (!state) return { ok: false, error: 'Session tidak ditemukan.' };
  const pending = state.pending.get(approvalId);
  if (!pending) return { ok: false, error: 'Approval tidak ditemukan.' };
  const approved = decision === true || /^(approve|approved|yes|allow|always)$/i.test(String(decision));
  pending.resolve({ approved, always: Boolean(options.always), by: options.by || 'daemon' });
  emit(state, { type: 'approval_resolved', approvalId, approved });
  return { ok: true, approved };
}

function cancel(id) {
  const state = sessions.get(id);
  if (!state) return { ok: false, error: 'Session tidak ditemukan.' };
  state.cancelled = true;
  for (const pending of state.pending.values()) pending.resolve({ approved: false, reason: 'Session dibatalkan.' });
  state.pending.clear();
  emit(state, { type: 'cancel', message: 'Session dibatalkan.' });
  return { ok: true };
}

function steer(id, input) {
  const state = sessions.get(id);
  if (!state) return { ok: false, error: 'Session tidak ditemukan.' };
  const text = String(input || '').trim();
  if (!text) return { ok: false, error: 'Input kosong.' };
  state.queue.push(text);
  state.cancelled = true;
  for (const pending of state.pending.values()) pending.resolve({ approved: false, reason: 'Redirect.' });
  state.pending.clear();
  emit(state, { type: 'steer', input: text });
  // Start a fresh loop after the current turn observes cancellation.
  setTimeout(() => {
    if (state.status === 'cancelled' || state.status === 'done') {
      state.cancelled = false;
      state.status = 'queued';
      execute(state);
    }
  }, 50);
  return { ok: true, queued: state.queue.length };
}

function subscribe(id, listener) {
  const handler = (event) => listener(event);
  bus(id).on('event', handler);
  return () => bus(id).off('event', handler);
}

module.exports = { DIR, start, get, list, approve, cancel, steer, subscribe, publicState };
