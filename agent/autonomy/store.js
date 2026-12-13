'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const DIR = process.env.EXELYN_AUTONOMY_DIR
  ? path.resolve(process.env.EXELYN_AUTONOMY_DIR)
  : path.join(ROOT, 'memory', 'autonomy');
const FILES = {
  config: 'config.json',
  jobs: 'jobs.json',
  reports: 'reports.json',
  incidents: 'incidents.json',
  routines: 'routines.json',
  state: 'state.json',
  lock: 'run.lock',
};

const DEFAULT_CONFIG = {
  enabled: true,
  report: { tui: true, telegram: true },
  watchdog: {
    enabled: true,
    intervalMs: 30 * 60 * 1000,
    commands: ['test'],
    autoRepair: true,
    maxRepairs: 2,
  },
  supervisor: {
    enabled: true,
    intervalMs: 5 * 60 * 1000,
    services: [],
  },
  routines: {
    enabled: true,
    intervalMs: 15 * 60 * 1000,
    items: [],
  },
  janitor: {
    enabled: true,
    intervalMs: 6 * 60 * 60 * 1000,
    largeFileMb: 5,
    audit: true,
    autoFix: false,
  },
  incidents: {
    enabled: true,
    intervalMs: 60 * 60 * 1000,
    minOccurrences: 2,
  },
  termux: {
    enabled: true,
    minBattery: 25,
    requireCharging: false,
    allowMetered: false,
    quietHours: null,
  },
  model: {
    enabled: true,
    binary: '',
    modelPath: '',
    url: '',
    context: 512,
    threads: 2,
    maxTokens: 192,
  },
  telegram: {
    enabled: true,
    chatIds: [],
    notifySuccess: true,
  },
};

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function file(name) {
  return path.join(DIR, FILES[name] || name);
}

function readJson(name, fallback) {
  try {
    const raw = fs.readFileSync(file(name), 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(name, value) {
  ensure();
  const target = file(name);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, target);
  return value;
}

function merge(base, patch) {
  if (Array.isArray(base) || Array.isArray(patch)) return patch === undefined ? base : patch;
  if (!base || typeof base !== 'object' || !patch || typeof patch !== 'object') {
    return patch === undefined ? base : patch;
  }
  const result = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    result[key] = key in base ? merge(base[key], value) : value;
  }
  return result;
}

function getConfig() {
  return merge(DEFAULT_CONFIG, readJson('config', {}));
}

function updateConfig(patch = {}) {
  const next = merge(getConfig(), patch);
  writeJson('config', next);
  return next;
}

function listJobs(limit = 30) {
  const items = readJson('jobs', []);
  return (Array.isArray(items) ? items : []).slice(-limit).reverse();
}

function addJob(job) {
  const items = readJson('jobs', []);
  const list = Array.isArray(items) ? items : [];
  const entry = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    ...job,
  };
  list.push(entry);
  writeJson('jobs', list.slice(-300));
  return entry;
}

function updateJob(id, patch = {}) {
  const items = readJson('jobs', []);
  const list = Array.isArray(items) ? items : [];
  const index = list.findIndex((item) => item.id === id);
  if (index === -1) return null;
  list[index] = { ...list[index], ...patch, updatedAt: new Date().toISOString() };
  writeJson('jobs', list);
  return list[index];
}

function isNoiseReport(report) {
  return Boolean(report && report.feature === 'autonomy' && report.status === 'success' && /^Autonomy (aktif|active):/i.test(String(report.summary || '')));
}

function listReports(limit = 30) {
  const items = readJson('reports', []);
  return (Array.isArray(items) ? items : []).filter((report) => !isNoiseReport(report)).slice(-limit).reverse();
}

function addReport(report) {
  const items = readJson('reports', []);
  const list = Array.isArray(items) ? items : [];
  list.push(report);
  writeJson('reports', list.slice(-200));
  return report;
}

function listIncidents() {
  const items = readJson('incidents', []);
  return Array.isArray(items) ? items : [];
}

function writeIncidents(items) {
  writeJson('incidents', (Array.isArray(items) ? items : []).slice(-500));
}

function listRoutines() {
  const items = readJson('routines', []);
  if (Array.isArray(items) && items.length) return items;
  const config = getConfig();
  return Array.isArray(config.routines?.items) ? config.routines.items : [];
}

function saveRoutines(items) {
  return writeJson('routines', Array.isArray(items) ? items : []);
}

function state() {
  return readJson('state', {});
}

function setState(patch = {}) {
  return writeJson('state', merge(state(), patch));
}

function acquireLock(owner = 'autonomy', ttlMs = 30 * 60 * 1000) {
  ensure();
  const current = readJson('lock', null);
  if (current && current.pid && current.ts && Date.now() - current.ts < ttlMs) {
    try {
      process.kill(current.pid, 0);
      return { ok: false, reason: `job ${current.owner || 'lain'} still running (PID ${current.pid}).` };
    } catch {}
  }
  writeJson('lock', { pid: process.pid, owner, ts: Date.now() });
  return { ok: true };
}

function releaseLock() {
  try {
    fs.rmSync(file('lock'), { force: true });
  } catch {}
}

module.exports = {
  ROOT,
  DIR,
  FILES,
  DEFAULT_CONFIG,
  ensure,
  file,
  readJson,
  writeJson,
  merge,
  getConfig,
  updateConfig,
  listJobs,
  addJob,
  updateJob,
  listReports,
  isNoiseReport,
  addReport,
  listIncidents,
  writeIncidents,
  listRoutines,
  saveRoutines,
  state,
  setState,
  acquireLock,
  releaseLock,
};
