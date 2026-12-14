'use strict';

const fs = require('fs');
const { redactSecrets } = require('../../utils/redact');
const paths = require('./paths');

let db = null;
let dbError = null;
let initialized = false;

function clean(value, limit = 6000) {
  return redactSecrets(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function json(value, limit = 6000) {
  try {
    return clean(JSON.stringify(value), limit);
  } catch {
    return clean(value, limit);
  }
}

function init() {
  if (initialized) return db;
  initialized = true;
  paths.ensure();
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(paths.FILES.telemetry);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT,
        ok INTEGER,
        duration_ms INTEGER,
        risk TEXT,
        error TEXT,
        data TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_events_kind_ts ON events(kind, ts);
      CREATE INDEX IF NOT EXISTS idx_events_name_ts ON events(name, ts);
    `);
  } catch (error) {
    dbError = clean(error.message, 500);
    db = null;
  }
  return db;
}

function record(kind, data = {}) {
  if (!paths.enabled()) return null;
  init();
  const entry = {
    ts: new Date().toISOString(),
    kind: String(kind || 'event'),
    name: data.name == null ? '' : String(data.name).slice(0, 240),
    ok: data.ok == null ? null : (data.ok ? 1 : 0),
    durationMs: Number.isFinite(Number(data.durationMs)) ? Number(data.durationMs) : null,
    risk: data.risk == null ? '' : String(data.risk).slice(0, 40),
    error: clean(data.error || '', 1200),
    data: json(data.data == null ? data : data.data),
  };
  try {
    if (db) {
      db.prepare('INSERT INTO events (ts, kind, name, ok, duration_ms, risk, error, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(entry.ts, entry.kind, entry.name, entry.ok, entry.durationMs, entry.risk, entry.error, entry.data);
    } else {
      paths.append(paths.FILES.telemetryFallback, `${JSON.stringify(entry)}\n`);
    }
  } catch (error) {
    dbError = clean(error.message, 500);
    try { paths.append(paths.FILES.telemetryFallback, `${JSON.stringify(entry)}\n`); } catch {}
  }
  return entry;
}

function rows(limit = 100, kind = '') {
  init();
  const max = Math.max(1, Math.min(2000, Number(limit) || 100));
  if (db) {
    try {
      const statement = kind
        ? db.prepare('SELECT * FROM events WHERE kind = ? ORDER BY id DESC LIMIT ?')
        : db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?');
      const result = kind ? statement.all(kind, max) : statement.all(max);
      return result.map((row) => ({ ...row, data: safeJson(row.data) }));
    } catch (error) {
      dbError = clean(error.message, 500);
    }
  }
  try {
    return fs.readFileSync(paths.FILES.telemetryFallback, 'utf8').split('\n').filter(Boolean).slice(-max).reverse().map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function safeJson(value) {
  try { return JSON.parse(value); } catch { return value; }
}

function failures(name, windowMs = 10 * 60 * 1000) {
  init();
  const since = new Date(Date.now() - Math.max(1000, Number(windowMs) || 600000)).toISOString();
  if (db) {
    try {
      return db.prepare('SELECT * FROM events WHERE kind = ? AND name = ? AND ok = 0 AND ts >= ? ORDER BY id DESC LIMIT 50')
        .all('tool', String(name || ''), since).map((row) => ({ ...row, data: safeJson(row.data) }));
    } catch (error) {
      dbError = clean(error.message, 500);
    }
  }
  return rows(500, 'tool').filter((row) => row.name === name && row.ok === 0 && row.ts >= since);
}

function counts(windowMs = 24 * 60 * 60 * 1000) {
  init();
  const since = new Date(Date.now() - Math.max(1000, Number(windowMs) || 86400000)).toISOString();
  if (db) {
    try {
      return db.prepare('SELECT kind, ok, COUNT(*) AS total FROM events WHERE ts >= ? GROUP BY kind, ok').all(since);
    } catch (error) {
      dbError = clean(error.message, 500);
    }
  }
  return [];
}

function health() {
  const recent = rows(200);
  const tools = recent.filter((row) => row.kind === 'tool');
  const failuresCount = tools.filter((row) => row.ok === 0).length;
  const gaps = recent.filter((row) => row.kind === 'capability_gap').length;
  return {
    events: recent.length,
    tools: tools.length,
    failures: failuresCount,
    successRate: tools.length ? Number(((tools.length - failuresCount) / tools.length).toFixed(3)) : 1,
    capabilityGaps: gaps,
    sqlite: Boolean(db),
    sqliteError: dbError,
  };
}

function weaknesses(limit = 10) {
  const recent = rows(500, 'tool');
  const map = new Map();
  for (const row of recent) {
    if (row.ok !== 0) continue;
    const item = map.get(row.name) || { name: row.name, failures: 0, lastError: '' };
    item.failures += 1;
    if (!item.lastError) item.lastError = row.error || '';
    map.set(row.name, item);
  }
  return [...map.values()].sort((a, b) => b.failures - a.failures).slice(0, limit);
}

function close() {
  try { db?.close(); } catch {}
  db = null;
  dbError = null;
  initialized = false;
}

function status() {
  return { file: paths.FILES.telemetry, health: health(), weaknesses: weaknesses(5) };
}

module.exports = { init, close, record, rows, failures, counts, health, weaknesses, status, clean, json };
