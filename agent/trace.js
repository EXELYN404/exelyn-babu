'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_TRACE_DIR
  ? path.resolve(process.env.EXELYN_TRACE_DIR)
  : path.join(ROOT, 'memory', 'traces');

function newSessionId(prefix = 'run') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function safeId(sessionId) {
  return /^[A-Za-z0-9_.-]+$/.test(String(sessionId || ''));
}

const pending = new Map();
const chains = new Map();
let flushScheduled = false;

function flush() {
  if (!pending.size) return;
  const entries = [...pending.entries()];
  pending.clear();
  flushScheduled = false;
  try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
  for (const [file, lines] of entries) {
    try { fs.appendFileSync(file, lines, 'utf8'); } catch {}
  }
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  setImmediate(flush);
}

function hashEvent(event) {
  const copy = { ...event };
  delete copy.hash;
  return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

function lastFromFile(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}

function chainFor(file) {
  if (chains.has(file)) return chains.get(file);
  const last = lastFromFile(file);
  const chain = { seq: Number(last?.seq) || 0, hash: String(last?.hash || '') };
  chains.set(file, chain);
  return chain;
}

function append(sessionId, event) {
  if (!safeId(sessionId)) throw new Error('session id invalid.');
  const file = path.join(DIR, `${sessionId}.jsonl`);
  const chain = chainFor(file);
  const next = { ts: Date.now(), ...event, seq: chain.seq + 1, prevHash: chain.hash };
  next.hash = hashEvent(next);
  chain.seq = next.seq;
  chain.hash = next.hash;
  const line = `${JSON.stringify(next)}\n`;
  pending.set(file, `${pending.get(file) || ''}${line}`);
  scheduleFlush();
  return file;
}

function verify(sessionId) {
  if (!safeId(sessionId)) return { ok: false, error: 'session id invalid.' };
  const events = read(sessionId, 100000);
  let previous = '';
  let sequence = 0;
  let legacy = 0;
  for (const event of events) {
    if (!event.hash) {
      legacy += 1;
      continue;
    }
    if (event.prevHash !== previous) return { ok: false, error: `broken chain at seq ${event.seq}`, seq: event.seq };
    if (event.seq !== sequence + 1) return { ok: false, error: `broken sequence at seq ${event.seq}`, seq: event.seq };
    if (hashEvent(event) !== event.hash) return { ok: false, error: `broken hash at seq ${event.seq}`, seq: event.seq };
    previous = event.hash;
    sequence = event.seq;
  }
  return { ok: true, total: events.length, legacy, seq: sequence, hash: previous };
}

function digest(sessionId) {
  const events = read(sessionId, 100000);
  if (!events.length) return { ok: false, error: `trace ${sessionId} not found.` };
  const tools = [];
  const files = [];
  let start = '';
  let final = '';
  let errors = 0;
  let steps = 0;
  for (const event of events) {
    if (event.step != null) steps = Math.max(steps, Number(event.step) || 0);
    if (event.type === 'start') start = String(event.input || event.text || '').slice(0, 2000);
    if (event.type === 'final') final = String(event.text || event.output || '').slice(0, 3000);
    if (event.type === 'error' || event.ok === false) errors += 1;
    if (event.tool) tools.push(String(event.tool));
    const args = event.args && typeof event.args === 'object' ? event.args : {};
    const target = args.path || args.file || args.to;
    if (target) files.push(String(target));
  }
  return {
    ok: true,
    id: sessionId,
    total: events.length,
    steps,
    start,
    final,
    errors,
    tools: [...new Set(tools)],
    files: [...new Set(files)],
    verify: verify(sessionId),
  };
}

function fork(sessionId, count, options = {}) {
  if (!safeId(sessionId)) return { ok: false, error: 'session id invalid.' };
  const events = read(sessionId, 100000);
  if (!events.length) return { ok: false, error: `trace ${sessionId} not found.` };
  const limit = count == null ? events.length : Math.max(0, Math.min(events.length, Number(count) || 0));
  const id = options.id || newSessionId('fork');
  for (const event of events.slice(0, limit)) {
    const copy = { ...event, forkedFrom: sessionId };
    delete copy.seq;
    delete copy.prevHash;
    delete copy.hash;
    append(id, copy);
  }
  flush();
  return { ok: true, id, source: sessionId, count: limit, events: read(id, 100000).length };
}

function read(sessionId, limit = 2000) {
  if (!safeId(sessionId)) return [];
  flush();
  const file = path.join(DIR, `${sessionId}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function list(limit = 30) {
  flush();
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => {
      const file = path.join(DIR, name);
      const stat = fs.statSync(file);
      return { id: name.replace(/\.jsonl$/, ''), file, size: stat.size, updatedAt: stat.mtimeMs };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

process.once('exit', () => {
  try { flush(); } catch {}
});

module.exports = { DIR, newSessionId, append, read, list, safeId, flush, verify, digest, fork, hashEvent };
