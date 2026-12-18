'use strict';

const store = require('./store');
const notify = require('./notify');

const MAX_ACTIVE = 20;
const APPROVAL_TIMEOUT_MS = Math.max(60000, Number(process.env.EXELYN_EXEL_APPROVAL_MS) || 15 * 60 * 1000);
const TICK_MS = Math.max(5000, Number(process.env.EXELYN_EXEL_TICK_MS) || 60000);

let state = store.load();

function reconcileState(current) {
  const now = Date.now();
  let changed = false;
  for (const task of current.tasks || []) {
    if (task.status !== 'running' && task.status !== 'waiting') continue;
    task.status = 'stopped';
    task.pending = null;
    task.error = task.error || 'Sesi berhenti sebelum tugas selesai.';
    task.finishedAt = now;
    task.updatedAt = now;
    current.messages.push({
      id: `msg_${(++current.seq).toString(36)}`,
      taskId: task.id,
      role: 'agent',
      kind: 'text',
      text: task.error,
      actions: [],
      createdAt: now,
      readAt: 0,
    });
    changed = true;
  }
  if (changed) store.save(current);
  return current;
}

reconcileState(state);
const listeners = new Set();
const pending = new Map();
let runningId = '';
let started = false;
let timer = null;
let options = { base: '', token: '', workspace: null, runner: null };

function emit(event) {
  for (const fn of listeners) {
    try { fn(event); } catch {}
  }
}

function on(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setRunner(fn) {
  options.runner = typeof fn === 'function' ? fn : null;
}

function configure(next = {}) {
  options = { ...options, ...next };
}

function touch(task) {
  task.updatedAt = Date.now();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function persist() {
  store.trim(state);
  store.save(state);
}

function emitTask(task) {
  emit({ type: 'task', task: clone(task) });
}

function pushMessage({ taskId, role, kind = 'text', text, actions = [] }) {
  const message = {
    id: store.nextId(state, 'msg'),
    taskId: taskId || '',
    role,
    kind,
    text: String(text || '').slice(0, 20000),
    actions,
    createdAt: Date.now(),
    readAt: 0,
  };
  state.messages.push(message);
  return message;
}

async function deliver(message, extra = {}) {
  const payload = {
    id: message.id,
    title: extra.title || 'EXEL',
    body: String(message.text || '').slice(0, 400),
    urgency: extra.urgent ? 'HIGH' : 'MEDIUM',
    actions: message.actions || [],
    reply: true,
    taskId: message.taskId,
    messageId: message.id,
  };
  try {
    await notify.send(payload, { base: options.base, token: options.token, taskId: message.taskId });
  } catch {}
}

function titleFor(prompt) {
  const line = String(prompt || '').split('\n').find((item) => item.trim()) || 'Tugas';
  return line.trim().slice(0, 60);
}

function activeCount() {
  return state.tasks.filter((task) => ['queued', 'running', 'waiting'].includes(task.status)).length;
}

function submit({ prompt, title, parentId } = {}) {
  const text = String(prompt || '').trim();
  if (!text) throw new Error('Tugas kosong.');
  if (activeCount() >= MAX_ACTIVE) throw new Error('Antrean tugas penuh. Selesaikan atau hentikan tugas lain dulu.');
  const task = {
    id: store.nextId(state, 'ex'),
    title: String(title || '').trim().slice(0, 80) || titleFor(text),
    prompt: text,
    parentId: parentId || '',
    status: 'queued',
    risk: 'LOW',
    steps: [],
    pending: null,
    result: '',
    error: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startedAt: 0,
    finishedAt: 0,
  };
  state.tasks.push(task);
  const message = pushMessage({ taskId: task.id, role: 'user', text });
  persist();
  emitTask(task);
  emit({ type: 'message', message });
  tick();
  return clone(task);
}

function decide(taskId, decision, note = '') {
  const entry = [...pending.values()].find((item) => item.task.id === taskId);
  if (entry) return settle(entry.approval, decision === 'approve' ? 'approve' : 'reject', note);
  const task = state.tasks.find((item) => item.id === taskId);
  if (task && task.status === 'waiting' && task.pending) {
    task.pending = null;
    task.status = 'stopped';
    task.result = decision === 'approve'
      ? 'Persetujuan diterima, tetapi sesi sudah berhenti. Kirim ulang tugas untuk melanjutkan.'
      : 'Ditolak.';
    task.finishedAt = Date.now();
    touch(task);
    pushMessage({ taskId: task.id, role: 'agent', text: task.result });
    persist();
    emitTask(task);
    return { ok: true, approved: decision === 'approve', stale: true, taskId: task.id };
  }
  return { ok: false, error: 'Tidak ada persetujuan yang menunggu.' };
}

function settle(approval, decision, note = '') {
  const entry = pending.get(approval.id);
  if (!entry) return { ok: false, error: 'Persetujuan sudah diputuskan.' };
  clearTimeout(entry.timer);
  pending.delete(approval.id);
  const { task } = entry;
  task.pending = null;
  task.status = 'running';
  touch(task);
  const label = decision === 'approve' ? 'Disetujui.' : `Ditolak.${note ? ` ${note}` : ''}`;
  const message = pushMessage({ taskId: task.id, role: 'user', text: label });
  persist();
  emitTask(task);
  emit({ type: 'message', message });
  entry.resolve({
    approved: decision === 'approve',
    reason: decision === 'approve' ? '' : (note || 'Ditolak pengguna.'),
  });
  return { ok: true, approved: decision === 'approve', taskId: task.id };
}

function reply(text, { messageId } = {}) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: 'Balasan kosong.' };
  const source = messageId ? state.messages.find((item) => item.id === messageId) : null;
  const task = source ? state.tasks.find((item) => item.id === source.taskId) : state.tasks[state.tasks.length - 1];
  if (task && task.pending) {
    if (/^(ya|yes|ok|oke|setuju|lanjut|approve|terima|boleh)\b/i.test(body)) {
      const result = decide(task.id, 'approve');
      return { ...result, taskId: task.id };
    }
    if (/^(tidak|no|tolak|batal|reject|jangan|stop)\b/i.test(body)) {
      const result = decide(task.id, 'reject', body);
      return { ...result, taskId: task.id };
    }
  }
  const created = submit({ prompt: body, parentId: task ? task.id : '' });
  return { ok: true, task: created };
}

function stop(taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return { ok: false, error: 'Tugas tidak ditemukan.' };
  if (task.pending) settle(task.pending, 'reject', 'Dihentikan pengguna.');
  if (task.status === 'queued' || task.status === 'running' || task.status === 'waiting') {
    task.status = 'stopped';
    task.finishedAt = Date.now();
    touch(task);
    const message = pushMessage({ taskId: task.id, role: 'agent', kind: 'report', text: 'Tugas dihentikan.' });
    persist();
    emitTask(task);
    emit({ type: 'message', message });
  }
  return { ok: true, task: clone(task) };
}

function list() {
  return state.tasks
    .slice()
    .sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt))
    .map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      risk: task.risk,
      steps: task.steps.length,
      pending: Boolean(task.pending),
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    }));
}

function get(id) {
  const task = state.tasks.find((item) => item.id === id);
  if (!task) return null;
  return {
    task: clone(task),
    messages: state.messages.filter((message) => message.taskId === task.id).map(clone),
  };
}

function status() {
  const counts = { queued: 0, running: 0, waiting: 0, done: 0, failed: 0, stopped: 0 };
  for (const task of state.tasks) counts[task.status] = (counts[task.status] || 0) + 1;
  return { started, runningId, pending: pending.size, counts, tasks: state.tasks.length };
}

function buildPrompt(task) {
  const lines = [
    'EXEL task. Finish the request end to end and verify the result.',
    '',
    `Task: ${task.prompt}`,
  ];
  if (task.parentId) {
    const parent = state.tasks.find((item) => item.id === task.parentId);
    if (parent?.result) {
      lines.push('', 'Previous task result (context, do not repeat):', String(parent.result).slice(0, 3000));
    }
  }
  return lines.join('\n');
}

function recordEvent(task, event) {
  if (!event || !event.type) return;
  let text = '';
  if (event.type === 'tool_start') text = `Menjalankan ${event.tool || 'tool'}`;
  else if (event.type === 'tool_result') text = `Selesai ${event.tool || 'tool'}`;
  else if (event.type === 'plan' || event.type === 'thought') text = String(event.message || event.text || '').slice(0, 300);
  else if (event.type === 'blocked') text = `Terhenti: ${String(event.message || event.reason || '').slice(0, 300)}`;
  else if (event.type === 'verification') text = 'Verifikasi hasil';
  if (!text) return;
  const step = { n: task.steps.length + 1, text, ts: Date.now() };
  task.steps.push(step);
  touch(task);
  persist();
  emit({ type: 'step', taskId: task.id, step });
}

function requestApproval(task, request = {}) {
  const approval = {
    id: store.nextId(state, 'ap'),
    taskId: task.id,
    tool: request.tool || '',
    risk: String(request.risk || 'high').toUpperCase(),
    description: String(request.description || request.security?.summary || request.tool || 'Aksi berisiko').slice(0, 500),
    createdAt: Date.now(),
  };
  task.pending = approval;
  task.status = 'waiting';
  task.risk = approval.risk;
  touch(task);
  persist();
  emitTask(task);
  emit({ type: 'approval', taskId: task.id, approval: clone(approval) });
  const message = pushMessage({
    taskId: task.id,
    role: 'agent',
    kind: 'approval',
    text: `Butuh persetujuan: ${approval.description}`,
    actions: [{ id: 'approve', label: 'Setujui' }, { id: 'reject', label: 'Tolak' }],
  });
  emit({ type: 'message', message });
  deliver(message, { urgent: true, title: 'EXEL butuh persetujuan' });
  return new Promise((resolve) => {
    const timerHandle = setTimeout(() => settle(approval, 'reject', 'Waktu persetujuan habis.'), APPROVAL_TIMEOUT_MS);
    timerHandle.unref?.();
    pending.set(approval.id, { task, approval, resolve, timer: timerHandle });
  });
}

async function defaultRunner({ prompt, workspace, approve, onEvent }) {
  const orchestrator = require('../../orchestrator');
  return orchestrator.run(prompt, {
    workspace: workspace || undefined,
    onEvent,
    approve,
    autoApprove: false,
  });
}

async function runTask(task) {
  runningId = task.id;
  task.status = 'running';
  task.startedAt = Date.now();
  touch(task);
  persist();
  emitTask(task);
  try {
    const result = await (options.runner || defaultRunner)({
      task: clone(task),
      prompt: buildPrompt(task),
      workspace: options.workspace,
      approve: (request) => requestApproval(task, request),
      onEvent: (event) => recordEvent(task, event),
    });
    if (task.status === 'stopped') return;
    if (result && result.success === false) throw new Error(result.error || 'Tugas gagal.');
    task.status = 'done';
    task.result = String(result?.output || 'Selesai.').slice(0, 20000);
    task.finishedAt = Date.now();
    touch(task);
    persist();
    emitTask(task);
    const message = pushMessage({ taskId: task.id, role: 'agent', kind: 'report', text: task.result });
    emit({ type: 'message', message });
    deliver(message, { title: `EXEL selesai: ${task.title}` });
  } catch (error) {
    if (task.status === 'stopped') return;
    task.status = 'failed';
    task.error = String(error.message || error).slice(0, 2000);
    task.finishedAt = Date.now();
    touch(task);
    persist();
    emitTask(task);
    const message = pushMessage({ taskId: task.id, role: 'agent', kind: 'report', text: `Gagal: ${task.error}` });
    emit({ type: 'message', message });
    deliver(message, { urgent: true, title: `EXEL gagal: ${task.title}` });
  } finally {
    runningId = '';
  }
}

function tick() {
  if (!started || runningId) return;
  const next = state.tasks.find((task) => task.status === 'queued');
  if (!next) return;
  runTask(next).finally(() => setImmediate(() => tick()));
}

function start() {
  if (started) return status();
  started = true;
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  tick();
  return status();
}

function shutdown() {
  started = false;
  if (timer) clearInterval(timer);
  timer = null;
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.resolve({ approved: false, reason: 'EXEL dimatikan.' });
  }
  pending.clear();
}

function _reset() {
  shutdown();
  state = store.empty();
  listeners.clear();
  runningId = '';
  options = { base: '', token: '', workspace: null, runner: null };
  try { require('fs').rmSync(store.FILE, { force: true }); } catch {}
}

module.exports = {
  submit,
  reply,
  decide,
  stop,
  list,
  get,
  status,
  start,
  shutdown,
  tick,
  on,
  setRunner,
  configure,
  snapshot: () => clone(state),
  _reset,
  APPROVAL_TIMEOUT_MS,
};
