'use strict';

const os = require('os');
const paths = require('./paths');

const HOUR = 60 * 60 * 1000;

function config() {
  return {
    maxPerHour: Math.max(1, Number(process.env.EXELYN_HYPER_MAX_PER_HOUR) || 12),
    cooldownMs: Math.max(1000, Number(process.env.EXELYN_HYPER_COOLDOWN_MS) || 15 * 60 * 1000),
    failureLimit: Math.max(1, Number(process.env.EXELYN_HYPER_FAILURE_LIMIT) || 3),
    maxLoad: Math.max(0.1, Number(process.env.EXELYN_HYPER_MAX_LOAD) || 0.9),
    minFreeMem: Math.max(0, Math.min(1, Number(process.env.EXELYN_HYPER_MIN_FREE_MEM) || 0.08)),
  };
}

function read(workspace) {
  return paths.readJson(paths.files(workspace).guardian, { attempts: [] });
}

function write(workspace, value) {
  return paths.writeJson(paths.files(workspace).guardian, value);
}

function recent(workspace, now = Date.now()) {
  const state = read(workspace);
  return (state.attempts || []).filter((item) => {
    const at = Date.parse(item.at || '');
    return Number.isFinite(at) && now - at < HOUR;
  });
}

function consecutiveFailures(items) {
  let count = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index].ok) break;
    count += 1;
  }
  return count;
}

function status(workspace, now = Date.now()) {
  const cfg = config();
  const items = recent(workspace, now);
  const failures = consecutiveFailures(items);
  const last = items[items.length - 1];
  const cooldownUntil = failures >= cfg.failureLimit && last ? Date.parse(last.at) + cfg.cooldownMs : 0;
  const cooling = cooldownUntil > now;
  const used = items.length;
  const cpus = Math.max(1, os.cpus().length);
  const loadRatio = os.loadavg()[0] / cpus;
  const freeMemRatio = os.freemem() / Math.max(1, os.totalmem());
  const resources = {
    load1: Math.round(loadRatio * 1000) / 1000,
    freeMem: Math.round(freeMemRatio * 1000) / 1000,
    ok: loadRatio <= cfg.maxLoad && freeMemRatio >= cfg.minFreeMem,
  };
  return {
    ...cfg,
    used,
    remaining: Math.max(0, cfg.maxPerHour - used),
    failures,
    cooling,
    cooldownUntil: cooling ? new Date(cooldownUntil).toISOString() : null,
    resources,
    available: {
      ok: !cooling && used < cfg.maxPerHour && resources.ok,
      used,
      max: cfg.maxPerHour,
      reason: cooling
        ? `cooldown until ${new Date(cooldownUntil).toISOString()}`
        : (used >= cfg.maxPerHour
          ? 'hourly budget exhausted'
          : (!resources.ok ? 'resource governor paused background work' : 'ready')),
    },
  };
}

function canRun(workspace, now = Date.now()) {
  return status(workspace, now).available;
}

function record(workspace, result = {}, now = Date.now()) {
  const items = recent(workspace, now);
  items.push({
    at: new Date(now).toISOString(),
    ok: result.ok !== false,
    kind: String(result.kind || 'hyper'),
    id: String(result.id || ''),
    reason: String(result.reason || '').slice(0, 300),
  });
  write(workspace, { attempts: items.slice(-200), lastUpdate: new Date(now).toISOString() });
  return status(workspace, now);
}

function reset(workspace) {
  return write(workspace, { attempts: [], lastUpdate: new Date().toISOString() });
}

module.exports = { config, status, canRun, record, recent, reset };
