'use strict';

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_TRAJECTORY_DIR ? path.resolve(process.env.EXELYN_TRAJECTORY_DIR) : path.join(ROOT, 'memory', 'trajectories');

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }
function fileFor(id) { return path.join(DIR, `${String(id || 'run').replace(/[^A-Za-z0-9_.-]/g, '-')}.jsonl`); }

function clean(value) {
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = clean(item);
    return out;
  }
  return value;
}

function append(id, event) {
  ensure();
  const entry = clean({ ts: Date.now(), ...event });
  fs.appendFileSync(fileFor(id), `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function read(id, limit = 10000) {
  try {
    return fs.readFileSync(fileFor(id), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function list(limit = 50) {
  try {
    return fs.readdirSync(DIR)
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => {
        const file = path.join(DIR, name);
        const stat = fs.statSync(file);
        return { id: name.replace(/\.jsonl$/, ''), file, size: stat.size, updatedAt: stat.mtime.toISOString() };
      })
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function exportTrajectory(id, target) {
  const entries = read(id);
  const output = target || path.join(DIR, `${id}.json`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify({ id, exportedAt: new Date().toISOString(), entries }, null, 2)}\n`, 'utf8');
  return { ok: true, id, file: output, entries: entries.length };
}

function compress(id, maxEntries = 80) {
  const entries = read(id);
  const keep = entries.length <= maxEntries ? entries : [
    ...entries.slice(0, 10),
    { ts: Date.now(), type: 'compressed', omitted: entries.length - maxEntries },
    ...entries.slice(-(maxEntries - 11)),
  ];
  const output = path.join(DIR, `${id}.compressed.json`);
  fs.writeFileSync(output, `${JSON.stringify({ id, entries: keep }, null, 2)}\n`, 'utf8');
  return { ok: true, id, file: output, before: entries.length, after: keep.length };
}

function captureJob(jobId, events = []) {
  for (const event of events) append(jobId, event);
  return { ok: true, id: jobId, entries: events.length };
}

module.exports = { ROOT, DIR, append, read, list, exportTrajectory, compress, captureJob, clean };
