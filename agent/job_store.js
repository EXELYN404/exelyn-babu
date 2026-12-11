'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_JOBS_DIR
  ? path.resolve(process.env.EXELYN_JOBS_DIR)
  : path.join(ROOT, 'memory', 'jobs');
const INDEX = path.join(DIR, 'index.json');
const STATES = new Set(['queued', 'running', 'reviewing', 'done', 'failed', 'blocked', 'cancelled']);
const TRANSITIONS = {
  queued: ['running', 'cancelled', 'blocked'],
  running: ['reviewing', 'done', 'failed', 'blocked', 'cancelled', 'queued'],
  reviewing: ['done', 'failed', 'queued', 'blocked'],
  done: [],
  failed: ['queued'],
  blocked: ['queued', 'cancelled'],
  cancelled: ['queued'],
};

function now() { return new Date().toISOString(); }
function ensure() { fs.mkdirSync(DIR, { recursive: true }); }
function id(prefix = 'job') { return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; }
function fileFor(jobId) { return path.join(DIR, `${String(jobId).replace(/[^A-Za-z0-9_.-]/g, '-')}.json`); }
function eventsFile(jobId) { return path.join(DIR, `${String(jobId).replace(/[^A-Za-z0-9_.-]/g, '-')}.events.jsonl`); }

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensure();
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return value;
}

function withLock(fn) {
  ensure();
  const lock = path.join(DIR, '.lock');
  const started = Date.now();
  let fd;
  while (Date.now() - started < 3000) {
    try {
      fd = fs.openSync(lock, 'wx');
      break;
    } catch {
      const stale = (() => {
        try { return Date.now() - fs.statSync(lock).mtimeMs > 5000; } catch { return true; }
      })();
      if (stale) { try { fs.unlinkSync(lock); } catch {} }
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try {
    return fn();
  } finally {
    if (fd != null) {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(lock); } catch {}
    }
  }
}

function index() {
  const data = readJson(INDEX, null);
  if (Array.isArray(data)) return data;
  const items = [];
  try {
    for (const name of fs.readdirSync(DIR)) {
      if (!name.endsWith('.json') || name === 'index.json') continue;
      const job = readJson(path.join(DIR, name), null);
      if (job && job.id) items.push(job);
    }
  } catch {}
  writeJson(INDEX, items);
  return items;
}

function saveIndex(items) {
  writeJson(INDEX, items);
}

function create(input = {}) {
  const job = {
    id: input.id || id(input.type || 'job'),
    type: String(input.type || 'task'),
    title: String(input.title || input.prompt || '').slice(0, 240),
    prompt: String(input.prompt || input.task || ''),
    state: STATES.has(input.state) ? input.state : 'queued',
    priority: Number(input.priority) || 0,
    parentId: input.parentId || null,
    deps: Array.isArray(input.deps) ? input.deps.map(String) : [],
    tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
    workspace: input.workspace || '',
    model: input.model || '',
    maxSteps: Math.max(0, Number(input.maxSteps) || 0),
    context: String(input.context || ''),
    maxAttempts: Math.max(1, Number(input.maxAttempts) || 3),
    attempts: 0,
    lease: null,
    checkpoint: input.checkpoint || null,
    steering: [],
    artifacts: [],
    result: null,
    error: null,
    meta: input.meta && typeof input.meta === 'object' ? input.meta : {},
    createdAt: now(),
    updatedAt: now(),
  };
  withLock(() => {
    writeJson(fileFor(job.id), job);
    const items = index();
    items.push(job);
    saveIndex(items);
  });
  logEvent(job.id, { type: 'created', state: job.state });
  return job;
}

function get(jobId) {
  return readJson(fileFor(jobId), null);
}

function list(options = {}) {
  const items = index();
  const state = options.state ? new Set(String(options.state).split(',')) : null;
  const type = options.type ? new Set(String(options.type).split(',')) : null;
  return items
    .filter((job) => !state || state.has(job.state))
    .filter((job) => !type || type.has(job.type))
    .sort((a, b) => (b.priority - a.priority) || String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, Math.max(1, Number(options.limit) || 100));
}

function update(jobId, patch = {}) {
  return withLock(() => {
    const current = get(jobId);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now() };
    writeJson(fileFor(jobId), next);
    const items = index().map((job) => job.id === jobId ? next : job);
    saveIndex(items);
    return next;
  });
}

function transition(jobId, state, patch = {}) {
  const current = get(jobId);
  if (!current) return { ok: false, error: 'Job tidak ditemukan.' };
  if (!STATES.has(state)) return { ok: false, error: `State tidak dikenal: ${state}` };
  if (current.state !== state && !(TRANSITIONS[current.state] || []).includes(state)) {
    return { ok: false, error: `Transisi ${current.state} -> ${state} tidak diizinkan.` };
  }
  const job = update(jobId, { ...patch, state });
  logEvent(jobId, { type: 'state', state, previous: current.state });
  return { ok: true, job };
}

function claim(jobId, owner = `${process.pid}`, ttlMs = 60000) {
  return withLock(() => {
    const job = get(jobId);
    if (!job) return { ok: false, error: 'Job tidak ditemukan.' };
    if (job.state !== 'queued' && job.state !== 'failed') return { ok: false, error: `Job tidak bisa diambil dari state ${job.state}.` };
    if (job.lease && job.lease.expiresAt > Date.now()) return { ok: false, error: 'Job masih dipegang worker lain.' };
    const ready = (job.deps || []).every((dep) => {
      const item = get(dep);
      return item && item.state === 'done';
    });
    if (!ready) return { ok: false, error: 'Dependency belum selesai.' };
    const next = {
      ...job,
      state: 'running',
      attempts: (job.attempts || 0) + 1,
      lease: { owner, expiresAt: Date.now() + ttlMs, heartbeatAt: Date.now() },
      updatedAt: now(),
    };
    writeJson(fileFor(jobId), next);
    saveIndex(index().map((item) => item.id === jobId ? next : item));
    logEvent(jobId, { type: 'claimed', owner, ttlMs });
    return { ok: true, job: next };
  });
}

function heartbeat(jobId, owner, ttlMs = 60000) {
  const job = get(jobId);
  if (!job || !job.lease || job.lease.owner !== owner) return { ok: false, error: 'Lease bukan milik worker ini.' };
  return { ok: true, job: update(jobId, { lease: { ...job.lease, heartbeatAt: Date.now(), expiresAt: Date.now() + ttlMs } }) };
}

function release(jobId, owner, state = 'queued', patch = {}) {
  const job = get(jobId);
  if (!job || !job.lease || job.lease.owner !== owner) return { ok: false, error: 'Lease bukan milik worker ini.' };
  const result = transition(jobId, state, { ...patch, lease: null });
  logEvent(jobId, { type: 'released', owner, state });
  return result;
}

function cancel(jobId, reason = 'cancelled') {
  return transition(jobId, 'cancelled', { error: String(reason) });
}

function steer(jobId, message) {
  const text = String(message || '').trim();
  if (!text) return { ok: false, error: 'Steering kosong.' };
  const job = get(jobId);
  if (!job) return { ok: false, error: 'Job tidak ditemukan.' };
  const steering = [...(job.steering || []), { id: id('steer'), text, at: now(), consumed: false }];
  update(jobId, { steering });
  logEvent(jobId, { type: 'steer', text: text.slice(0, 500) });
  return { ok: true, steering };
}

function takeSteering(jobId) {
  const job = get(jobId);
  if (!job) return [];
  const pending = (job.steering || []).filter((item) => !item.consumed);
  if (!pending.length) return [];
  update(jobId, { steering: (job.steering || []).map((item) => ({ ...item, consumed: true })) });
  return pending;
}

function checkpoint(jobId, data) {
  const job = get(jobId);
  if (!job) return null;
  const value = { ...data, at: now() };
  update(jobId, { checkpoint: value });
  logEvent(jobId, { type: 'checkpoint', step: value.step, summary: String(value.summary || '').slice(0, 500) });
  return value;
}

function logEvent(jobId, event) {
  try {
    ensure();
    fs.appendFileSync(eventsFile(jobId), `${JSON.stringify({ ts: Date.now(), ...event })}\n`, 'utf8');
  } catch {}
}

function events(jobId, limit = 200) {
  try {
    return fs.readFileSync(eventsFile(jobId), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function recover(options = {}) {
  const nowMs = Date.now();
  const recovered = [];
  for (const job of list({ state: 'running', limit: 1000 })) {
    if (!job.lease || job.lease.expiresAt > nowMs) continue;
    const next = job.attempts >= job.maxAttempts ? 'failed' : 'queued';
    const result = transition(job.id, next, {
      lease: null,
      error: job.attempts >= job.maxAttempts ? 'Lease kedaluwarsa; batas attempt tercapai.' : 'Lease kedaluwarsa; dikembalikan ke antrean.',
    });
    if (result.ok) recovered.push(result.job);
  }
  if (options.prune) prune(options.prune);
  return recovered;
}

function prune(keep = 500) {
  const items = list({ limit: 10000 });
  const terminal = new Set(['done', 'failed', 'cancelled']);
  const removable = items
    .filter((job) => terminal.has(job.state))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const remove = removable.slice(Math.max(0, keep));
  if (!remove.length) return 0;
  const removeIds = new Set(remove.map((job) => job.id));
  withLock(() => {
    for (const job of remove) {
      try { fs.unlinkSync(fileFor(job.id)); } catch {}
      try { fs.unlinkSync(eventsFile(job.id)); } catch {}
    }
    saveIndex(items.filter((job) => !removeIds.has(job.id)));
  });
  return remove.length;
}

function summary() {
  const counts = {};
  for (const job of list({ limit: 10000 })) counts[job.state] = (counts[job.state] || 0) + 1;
  return { total: Object.values(counts).reduce((sum, value) => sum + value, 0), counts };
}

module.exports = {
  ROOT, DIR, INDEX, STATES, TRANSITIONS,
  create, get, list, update, transition, claim, heartbeat, release, cancel,
  steer, takeSteering, checkpoint, logEvent, events, recover, prune, summary,
};
