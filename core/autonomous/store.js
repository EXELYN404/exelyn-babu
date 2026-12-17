'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const initSqlJs = require('sql.js');
const { state } = require('./config');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  zone TEXT NOT NULL,
  status TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 0,
  steps TEXT NOT NULL DEFAULT '[]',
  payload TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  device TEXT,
  rollback TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, updated_at);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  sender TEXT NOT NULL,
  content TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'LOW',
  zone TEXT,
  task_id TEXT,
  source_device TEXT,
  kind TEXT NOT NULL DEFAULT 'text',
  vn_id TEXT,
  quick_actions TEXT NOT NULL DEFAULT '[]',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, created_at);
CREATE TABLE IF NOT EXISTS vn (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  waveform TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  target TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(sent_at, id);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  caps TEXT NOT NULL DEFAULT '[]',
  host TEXT,
  port INTEGER,
  last_seen INTEGER NOT NULL,
  paired INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS state (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
`;

let SQL = null;
let db = null;
let flushTimer = null;
let dirty = false;

function ensureDir() {
  fs.mkdirSync(state.dir, { recursive: true });
  fs.mkdirSync(state.vnDir, { recursive: true });
  fs.mkdirSync(state.snapshotDir, { recursive: true });
}

async function init() {
  if (db) return api;
  ensureDir();
  if (!SQL) {
    SQL = await initSqlJs({
      locateFile: (file) => path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.js')), file),
    });
  }
  if (fs.existsSync(state.dbFile)) {
    db = new SQL.Database(fs.readFileSync(state.dbFile));
  } else {
    db = new SQL.Database();
  }
  db.run(SCHEMA);
  scheduleFlush(0);
  return api;
}

function scheduleFlush(delay = 120) {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flush();
  }, delay);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function flush() {
  if (!db || !dirty) return;
  dirty = false;
  const tmp = `${state.dbFile}.${process.pid}.tmp`;
  const data = Buffer.from(db.export());
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, state.dbFile);
}

function run(sql, params = []) {
  if (!db) throw new Error('autonomous store not initialised');
  db.run(sql, params);
  scheduleFlush();
}

function all(sql, params = []) {
  if (!db) throw new Error('autonomous store not initialised');
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

function parse(value, fallback) {
  if (value == null) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
}

function insertMessage(message) {
  const row = {
    id: message.id || newId('msg'),
    session_id: message.sessionId || null,
    sender: message.sender || 'AGENT',
    content: String(message.content || ''),
    urgency: message.urgency || 'LOW',
    zone: message.zone || null,
    task_id: message.taskId || null,
    source_device: message.sourceDevice || state.deviceName,
    kind: message.kind || 'text',
    vn_id: message.vnId || null,
    quick_actions: JSON.stringify(message.quickActions || []),
    meta: JSON.stringify(message.meta || {}),
    created_at: message.createdAt || Date.now(),
    delivered: message.delivered ? 1 : 0,
  };
  run(
    `INSERT INTO messages (id, session_id, sender, content, urgency, zone, task_id, source_device, kind, vn_id, quick_actions, meta, created_at, delivered)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.session_id, row.sender, row.content, row.urgency, row.zone, row.task_id, row.source_device, row.kind, row.vn_id, row.quick_actions, row.meta, row.created_at, row.delivered],
  );
  return hydrateMessage(row);
}

function hydrateMessage(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    sender: row.sender,
    content: row.content,
    urgency: row.urgency,
    zone: row.zone,
    taskId: row.task_id,
    sourceDevice: row.source_device,
    kind: row.kind,
    vnId: row.vn_id,
    quickActions: parse(row.quick_actions, []),
    meta: parse(row.meta, {}),
    createdAt: Number(row.created_at),
    delivered: Boolean(row.delivered),
  };
}

function listMessages(options = {}) {
  const limit = Math.min(500, Math.max(1, Number(options.limit) || 60));
  const params = [];
  let where = '';
  if (options.sessionId) { where = 'WHERE session_id = ?'; params.push(options.sessionId); }
  else if (options.since) { where = 'WHERE created_at > ?'; params.push(options.since); }
  params.push(limit);
  const rows = all(`SELECT * FROM messages ${where} ORDER BY created_at DESC LIMIT ?`, params);
  return rows.reverse().map(hydrateMessage);
}

function getMessage(id) {
  const row = get('SELECT * FROM messages WHERE id = ?', [id]);
  return row ? hydrateMessage(row) : null;
}

function setMessageSession(id, sessionId) {
  run('UPDATE messages SET session_id = ? WHERE id = ?', [sessionId, id]);
}

function markDelivered(id) {
  run('UPDATE messages SET delivered = 1 WHERE id = ?', [id]);
}

function hydrateTask(row) {
  return {
    id: row.id,
    title: row.title,
    zone: row.zone,
    status: row.status,
    step: Number(row.step),
    steps: parse(row.steps, []),
    payload: parse(row.payload, {}),
    result: parse(row.result, null),
    error: row.error,
    attempts: Number(row.attempts),
    sessionId: row.session_id,
    device: row.device,
    rollback: parse(row.rollback, []),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function saveTask(task) {
  const now = Date.now();
  run(
    `INSERT INTO tasks (id, title, zone, status, step, steps, payload, result, error, attempts, session_id, device, rollback, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title=excluded.title, zone=excluded.zone, status=excluded.status, step=excluded.step,
       steps=excluded.steps, payload=excluded.payload, result=excluded.result, error=excluded.error,
       attempts=excluded.attempts, session_id=excluded.session_id, device=excluded.device,
       rollback=excluded.rollback, updated_at=excluded.updated_at`,
    [
      task.id, task.title, task.zone, task.status, task.step || 0,
      JSON.stringify(task.steps || []), JSON.stringify(task.payload || {}),
      task.result == null ? null : JSON.stringify(task.result), task.error || null,
      task.attempts || 0, task.sessionId || null, task.device || state.deviceName,
      JSON.stringify(task.rollback || []), task.createdAt || now, now,
    ],
  );
  return task;
}

function getTask(id) {
  const row = get('SELECT * FROM tasks WHERE id = ?', [id]);
  return row ? hydrateTask(row) : null;
}

function listTasks(filter = {}) {
  const params = [];
  const clauses = [];
  if (filter.status) {
    const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
    clauses.push(`status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  if (filter.zone) { clauses.push('zone = ?'); params.push(filter.zone); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(Math.min(200, Number(filter.limit) || 40));
  return all(`SELECT * FROM tasks ${where} ORDER BY updated_at DESC LIMIT ?`, params).map(hydrateTask);
}

function saveVn(vn) {
  run(
    `INSERT INTO vn (id, path, mime, duration_ms, waveform, bytes, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [vn.id, vn.path, vn.mime || 'audio/ogg', vn.durationMs, JSON.stringify(vn.waveform || []), vn.bytes || 0, vn.text || '', vn.createdAt || Date.now()],
  );
  return vn;
}

function getVn(id) {
  const row = get('SELECT * FROM vn WHERE id = ?', [id]);
  if (!row) return null;
  return {
    id: row.id,
    path: row.path,
    mime: row.mime,
    durationMs: Number(row.duration_ms),
    waveform: parse(row.waveform, []),
    bytes: Number(row.bytes),
    text: row.text,
    createdAt: Number(row.created_at),
  };
}

function enqueue(kind, payload, target) {
  run('INSERT INTO outbox (kind, payload, target, created_at) VALUES (?, ?, ?, ?)', [kind, JSON.stringify(payload), target || null, Date.now()]);
  const row = get('SELECT * FROM outbox WHERE id = (SELECT MAX(id) FROM outbox)');
  return { id: Number(row.id), kind, payload, target: row.target, createdAt: Number(row.created_at), attempts: 0 };
}

function pendingOutbox(limit = 25) {
  return all('SELECT * FROM outbox WHERE sent_at IS NULL ORDER BY id ASC LIMIT ?', [limit]).map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    payload: parse(row.payload, {}),
    target: row.target,
    createdAt: Number(row.created_at),
    attempts: Number(row.attempts),
  }));
}

function markOutboxSent(id) {
  run('UPDATE outbox SET sent_at = ?, attempts = attempts + 1 WHERE id = ?', [Date.now(), id]);
}

function bumpOutboxAttempt(id) {
  run('UPDATE outbox SET attempts = attempts + 1 WHERE id = ?', [id]);
}

function upsertDevice(device) {
  run(
    `INSERT INTO devices (id, name, platform, caps, host, port, last_seen, paired)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, platform=excluded.platform, caps=excluded.caps,
       host=excluded.host, port=excluded.port, last_seen=excluded.last_seen, paired=excluded.paired`,
    [device.id, device.name || device.id, device.platform || 'unknown', JSON.stringify(device.caps || []), device.host || null, device.port || null, Date.now(), device.paired ? 1 : 0],
  );
}

function listDevices() {
  return all('SELECT * FROM devices ORDER BY last_seen DESC').map((row) => ({
    id: row.id,
    name: row.name,
    platform: row.platform,
    caps: parse(row.caps, []),
    host: row.host,
    port: row.port,
    lastSeen: Number(row.last_seen),
    paired: Boolean(row.paired),
  }));
}

function pruneDevices(maxAgeMs = 5 * 60_000) {
  run('DELETE FROM devices WHERE last_seen < ?', [Date.now() - maxAgeMs]);
}

function getState(key, fallback = null) {
  const row = get('SELECT v FROM state WHERE k = ?', [key]);
  return row ? parse(row.v, row.v) : fallback;
}

function setState(key, value) {
  run('INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', [key, JSON.stringify(value)]);
}

function close() {
  flush();
  if (db) { db.close(); db = null; }
}

const api = {
  init, run, all, get, flush, close, newId,
  insertMessage, listMessages, getMessage, setMessageSession, markDelivered, hydrateMessage,
  saveTask, getTask, listTasks,
  saveVn, getVn,
  enqueue, pendingOutbox, markOutboxSent, bumpOutboxAttempt,
  upsertDevice, listDevices, pruneDevices,
  getState, setState,
};

module.exports = api;
