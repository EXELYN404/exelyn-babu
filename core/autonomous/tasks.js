'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const { state } = require('./config');
const policy = require('./policy');

const STATUS = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  PAUSED_APPROVAL: 'PAUSED_APPROVAL',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  ROLLED_BACK: 'ROLLED_BACK',
};

const RETRYABLE = /(rate.?limit|429|timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|503|502|overloaded)/i;

function create(options = {}) {
  const now = Date.now();
  const task = {
    id: options.id || store.newId('task'),
    title: String(options.title || 'Tugas otonom').slice(0, 160),
    zone: options.zone || 'GREEN',
    status: options.status || STATUS.PENDING,
    step: 0,
    steps: options.steps || [],
    payload: options.payload || {},
    result: null,
    error: null,
    attempts: 0,
    sessionId: options.sessionId || null,
    device: options.device || state.deviceName,
    rollback: [],
    createdAt: now,
    updatedAt: now,
  };
  store.saveTask(task);
  return task;
}

function update(id, patch) {
  const task = store.getTask(id);
  if (!task) return null;
  Object.assign(task, patch, { updatedAt: Date.now() });
  store.saveTask(task);
  return task;
}

function start(id) {
  const task = store.getTask(id);
  if (!task) return null;
  return update(id, { status: STATUS.RUNNING, attempts: task.attempts + 1, error: null });
}

function complete(id, result) {
  return update(id, { status: STATUS.COMPLETED, result: result || null, step: Number.MAX_SAFE_INTEGER });
}

function fail(id, error) {
  return update(id, { status: STATUS.FAILED, error: String(error || 'gagal').slice(0, 600) });
}

function pause(id, reason) {
  return update(id, { status: STATUS.PAUSED_APPROVAL, error: reason || null });
}

function approve(id) {
  return update(id, { status: STATUS.RUNNING, error: null });
}

function reject(id, reason = 'ditolak pengguna') {
  return update(id, { status: STATUS.ROLLED_BACK, error: reason });
}

function isRetryable(error) {
  const text = typeof error === 'string' ? error : `${error?.code || ''} ${error?.message || ''}`;
  return RETRYABLE.test(text);
}

function retryDelay(attempts) {
  const base = Math.min(15 * 60_000, 2 ** Math.min(8, attempts) * 1500);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

function snapshotPath(taskId, file) {
  const digest = crypto.createHash('sha1').update(file).digest('hex').slice(0, 12);
  return path.join(state.snapshotDir, taskId, `${digest}${path.extname(file)}`);
}

function snapshotFile(taskId, file) {
  const absolute = path.resolve(file);
  const target = snapshotPath(taskId, absolute);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!fs.existsSync(absolute)) {
    return { op: 'delete_file', path: absolute, existed: false };
  }
  fs.copyFileSync(absolute, target);
  return { op: 'restore_file', path: absolute, snapshot: target, existed: true };
}

function recordRollback(id, entry) {
  const task = store.getTask(id);
  if (!task) return null;
  task.rollback = Array.isArray(task.rollback) ? task.rollback : [];
  task.rollback.push(entry);
  return update(id, { rollback: task.rollback });
}

function applyRollback(entry) {
  if (!entry || !entry.op) return { ok: false, reason: 'entri rollback tidak valid' };
  try {
    if (entry.op === 'restore_file') {
      if (!entry.snapshot || !fs.existsSync(entry.snapshot)) return { ok: false, reason: 'snapshot hilang' };
      fs.mkdirSync(path.dirname(entry.path), { recursive: true });
      fs.copyFileSync(entry.snapshot, entry.path);
      return { ok: true, op: entry.op, path: entry.path };
    }
    if (entry.op === 'delete_file') {
      if (fs.existsSync(entry.path)) fs.unlinkSync(entry.path);
      return { ok: true, op: entry.op, path: entry.path };
    }
    if (entry.op === 'move_file') {
      if (fs.existsSync(entry.to)) {
        fs.mkdirSync(path.dirname(entry.from), { recursive: true });
        fs.renameSync(entry.to, entry.from);
        try { fs.rmdirSync(path.dirname(entry.to)); } catch {}
      }
      return { ok: true, op: entry.op, path: entry.from };
    }
    if (entry.op === 'write_file') {
      fs.mkdirSync(path.dirname(entry.path), { recursive: true });
      fs.writeFileSync(entry.path, entry.content || '');
      return { ok: true, op: entry.op, path: entry.path };
    }
    return { ok: false, reason: `op tidak dikenal: ${entry.op}` };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

function rollback(id) {
  const task = store.getTask(id);
  if (!task) return { ok: false, error: 'tugas tidak ditemukan' };
  const entries = Array.isArray(task.rollback) ? [...task.rollback].reverse() : [];
  const applied = [];
  for (const entry of entries) {
    const result = applyRollback(entry);
    applied.push(result);
    if (!result.ok) {
      update(id, { status: STATUS.FAILED, error: `rollback gagal: ${result.reason}` });
      return { ok: false, error: result.reason, applied };
    }
  }
  update(id, { status: STATUS.ROLLED_BACK, error: 'dibatalkan pengguna' });
  return { ok: true, applied };
}

function resumePending() {
  const tasks = store.listTasks({ status: [STATUS.PENDING, STATUS.RUNNING], limit: 50 });
  const resumed = [];
  for (const task of tasks) {
    if (task.attempts >= 6) {
      update(task.id, { status: STATUS.FAILED, error: 'melebihi batas percobaan' });
      continue;
    }
    resumed.push(update(task.id, { status: STATUS.PENDING, error: null }));
  }
  return resumed;
}

function pendingApprovals() {
  return store.listTasks({ status: STATUS.PAUSED_APPROVAL, limit: 50 });
}

function summarize(task) {
  return {
    id: task.id,
    title: task.title,
    zone: task.zone,
    status: task.status,
    step: task.step,
    steps: task.steps.length,
    attempts: task.attempts,
    error: task.error,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function needsSnapshot(kind) {
  return policy.classify({ kind }).rollback;
}

module.exports = {
  STATUS, create, update, start, complete, fail, pause, approve, reject,
  rollback, resumePending, pendingApprovals, snapshotFile, recordRollback,
  applyRollback, isRetryable, retryDelay, summarize, needsSnapshot,
};
