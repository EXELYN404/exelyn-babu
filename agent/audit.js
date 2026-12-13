'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_AUDIT_DIR ? path.resolve(process.env.EXELYN_AUDIT_DIR) : path.join(ROOT, 'memory', 'audit');
const FILE = path.join(DIR, 'agent.jsonl');
const MAX_STRING = 16000;

const pending = [];
let flushScheduled = false;

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }

function flush() {
  if (!pending.length) return;
  const lines = pending.splice(0, pending.length).join('');
  flushScheduled = false;
  try {
    ensure();
    fs.appendFileSync(FILE, lines, 'utf8');
  } catch {}
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  setImmediate(flush);
}

function clean(value, depth = 0) {
  if (depth > 6) return '[depth-limit]';
  if (typeof value === 'string') {
    const text = redactSecrets(value);
    return text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}\n… (${text.length - MAX_STRING} karakter dipotong)` : text;
  }
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => clean(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (/token|secret|password|api.?key|authorization/i.test(key)) out[key] = '[REDACTED]';
      else out[key] = clean(item, depth + 1);
    }
    return out;
  }
  return value;
}

function record(event = {}, ctx = {}) {
  try {
    const entry = clean({
      id: `audit-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      ts: new Date().toISOString(),
      sessionId: ctx.sessionId || event.sessionId || '',
      turnId: ctx.turnId || event.turnId || '',
      step: event.step ?? null,
      type: event.type || 'event',
      tool: event.tool || '',
      ok: event.ok == null ? null : Boolean(event.ok),
      model: event.model || ctx.model || '',
      ...event,
    }, 0);
    pending.push(`${JSON.stringify(entry)}\n`);
    scheduleFlush();
    try {
      require('./attest').record(entry, ctx);
    } catch {}
    try {
      require('./telemetry').record(`exelyn.${entry.type || 'event'}`, {
        sessionId: entry.sessionId,
        turnId: entry.turnId,
        tool: entry.tool,
        ok: entry.ok,
        model: entry.model,
        step: entry.step,
      });
    } catch {}
    return entry;
  } catch {
    return null;
  }
}

function attach(ctx = {}) {
  if (ctx.__auditAttached) return ctx;
  const original = ctx.onEvent;
  const next = {
    ...ctx,
    __auditAttached: true,
    audit: (event) => record(event, next),
    onEvent: (event) => {
      record(event, next);
      if (typeof original === 'function') {
        try { original(event); } catch {}
      }
    },
  };
  return next;
}

function read(filter = {}) {
  flush();
  try {
    const id = filter.id || filter.sessionId || filter.turnId || '';
    return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean).filter((entry) => {
      if (!id) return true;
      return entry.sessionId === id || entry.turnId === id || entry.id === id;
    }).slice(-(Number(filter.limit) || 10000));
  } catch {
    return [];
  }
}

function list(limit = 30) {
  const entries = read({ limit: 100000 });
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.sessionId || entry.turnId || 'unknown';
    const current = groups.get(key) || { id: key, count: 0, updatedAt: entry.ts };
    current.count += 1;
    current.updatedAt = entry.ts;
    groups.set(key, current);
  }
  return [...groups.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, limit);
}

function exportAudit(id, target) {
  const entries = read({ id });
  const output = target || path.join(DIR, `${String(id || 'all').replace(/[^A-Za-z0-9_.-]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify({ id: id || 'all', exportedAt: new Date().toISOString(), entries }, null, 2)}\n`, 'utf8');
  return { ok: true, id: id || 'all', file: output, entries: entries.length };
}

function format(entries = []) {
  return entries.slice(-200).map((entry) => {
    const step = entry.step == null ? '' : `#${entry.step} `;
    return `${step}${entry.type}${entry.tool ? ` ${entry.tool}` : ''}${entry.ok === false ? ' FAIL' : ''}${entry.error ? ` · ${entry.error}` : ''}`;
  }).join('\n') || 'audit is empty.';
}

process.once('exit', () => {
  try { flush(); } catch {}
});

module.exports = { DIR, FILE, record, attach, read, list, exportAudit, format, clean, flush };
