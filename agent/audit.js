'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');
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

// The audit log grows to tens of MB, so readers stream it line by line and
// retain only the requested window instead of the whole parsed file.
function forEachLine(file, visit) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return; }
  const decoder = new StringDecoder('utf8');
  const buf = Buffer.alloc(1 << 20);
  let rest = '';
  try {
    let bytes;
    while ((bytes = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const lines = (rest + decoder.write(buf.subarray(0, bytes))).split('\n');
      rest = lines.pop();
      for (const line of lines) if (line) visit(line);
    }
    rest += decoder.end();
    if (rest) visit(rest);
  } finally {
    fs.closeSync(fd);
  }
}

function read(filter = {}) {
  flush();
  const id = filter.id || filter.sessionId || filter.turnId || '';
  const limit = Number(filter.limit) || 10000;
  const out = [];
  forEachLine(FILE, (line) => {
    let entry;
    try { entry = JSON.parse(line); } catch { return; }
    if (id && entry.sessionId !== id && entry.turnId !== id && entry.id !== id) return;
    out.push(entry);
    if (out.length > limit * 2) out.splice(0, out.length - limit);
  });
  return out.slice(-limit);
}

function list(limit = 30) {
  flush();
  const groups = new Map();
  forEachLine(FILE, (line) => {
    let entry;
    try { entry = JSON.parse(line); } catch { return; }
    const key = entry.sessionId || entry.turnId || 'unknown';
    const current = groups.get(key) || { id: key, count: 0, updatedAt: entry.ts };
    current.count += 1;
    current.updatedAt = entry.ts;
    groups.set(key, current);
  });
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
