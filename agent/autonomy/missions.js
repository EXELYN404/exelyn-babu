'use strict';

const crypto = require('crypto');
const store = require('./store');

const FILE = 'missions';
const ACTIVE = new Set(['queued', 'running', 'verifying', 'replanning']);

function now() {
  return new Date().toISOString();
}

function read() {
  const value = store.readJson(FILE, []);
  return Array.isArray(value) ? value : [];
}

function write(items) {
  return store.writeJson(FILE, (Array.isArray(items) ? items : []).slice(-300));
}

function fingerprint(input = {}) {
  return crypto.createHash('sha1').update(JSON.stringify({
    kind: input.kind || 'mission',
    goal: String(input.goal || '').slice(0, 500),
    workspace: input.workspace || '',
    command: input.command || '',
  })).digest('hex');
}

const DEDUPE_MS = {
  'maintenance-scout': 6 * 60 * 60 * 1000,
  'repair-engine': 30 * 60 * 1000,
  'test-failure': 30 * 60 * 1000,
  'turn-failure': 2 * 60 * 1000,
};

function create(input = {}) {
  const items = read();
  const fp = input.fingerprint || fingerprint(input);
  const dedupeMs = Number.isFinite(Number(input.dedupeMs))
    ? Math.max(0, Number(input.dedupeMs))
    : (DEDUPE_MS[input.source] || 0);
  const existing = items.find((item) => {
    if (item.fingerprint !== fp) return false;
    if (ACTIVE.has(item.status)) return true;
    if (!dedupeMs) return false;
    return Date.now() - Date.parse(item.updatedAt || item.createdAt || 0) < dedupeMs;
  });
  if (existing) return { ...existing, duplicate: true };
  const mission = {
    id: `mission-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    fingerprint: fp,
    kind: String(input.kind || 'mission'),
    goal: String(input.goal || '').slice(0, 6000),
    workspace: input.workspace || '',
    source: String(input.source || 'autonomy'),
    priority: Math.max(0, Math.min(100, Number(input.priority) || 50)),
    risk: String(input.risk || 'low'),
    level: Math.max(1, Math.min(4, Number(input.level) || 3)),
    status: 'queued',
    attempts: 0,
    maxAttempts: Math.max(1, Math.min(10, Number(input.maxAttempts) || 3)),
    command: String(input.command || ''),
    context: input.context && typeof input.context === 'object' ? input.context : {},
    lessons: [],
    createdAt: now(),
    updatedAt: now(),
  };
  items.push(mission);
  write(items);
  return mission;
}

function get(id) {
  return read().find((item) => item.id === id) || null;
}

function update(id, patch = {}) {
  const items = read();
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return null;
  items[index] = { ...items[index], ...patch, updatedAt: now() };
  write(items);
  return items[index];
}

function next() {
  return read()
    .filter((item) => item.status === 'queued')
    .sort((a, b) => (b.priority - a.priority) || String(a.createdAt).localeCompare(String(b.createdAt)))[0] || null;
}

function list(limit = 30) {
  return read().slice(-limit).reverse();
}

function active() {
  return read().filter((item) => ACTIVE.has(item.status));
}

function recover() {
  const items = read();
  let changed = 0;
  for (const item of items) {
    if (item.status === 'running' || item.status === 'verifying') {
      item.status = 'queued';
      item.recoveredAt = now();
      item.updatedAt = now();
      changed += 1;
    }
  }
  if (changed) write(items);
  return { recovered: changed, active: active().length };
}

function status() {
  const items = read();
  return {
    total: items.length,
    active: items.filter((item) => ACTIVE.has(item.status)).length,
    queued: items.filter((item) => item.status === 'queued').length,
    done: items.filter((item) => item.status === 'done').length,
    failed: items.filter((item) => item.status === 'failed' || item.status === 'parked').length,
    latest: list(8),
  };
}

function clear() {
  write([]);
  return { ok: true };
}

module.exports = { FILE, ACTIVE, read, write, fingerprint, create, get, update, next, list, active, recover, status, clear };
