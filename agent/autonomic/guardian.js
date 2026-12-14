'use strict';

const paths = require('./paths');

const HOUR = 60 * 60 * 1000;

function state() {
  return paths.readJson(paths.FILES.guardian, {
    version: 1,
    history: [],
    consecutiveFailures: 0,
    cooldownUntil: 0,
    lastResult: null,
  });
}

function save(value) {
  paths.writeJson(paths.FILES.guardian, value);
  return value;
}

function maxPerHour() {
  return Math.max(1, Number(process.env.EXELYN_AUTONOMIC_MAX_PER_HOUR) || 6);
}

function cooldownMs() {
  return Math.max(1000, Number(process.env.EXELYN_AUTONOMIC_COOLDOWN_MS) || 15 * 60 * 1000);
}

function canRun(now = Date.now()) {
  const current = state();
  if (Number(current.cooldownUntil) > now) {
    return { ok: false, reason: 'cooldown', until: new Date(Number(current.cooldownUntil)).toISOString() };
  }
  const recent = (current.history || []).filter((item) => now - Date.parse(item.at) < HOUR);
  if (recent.length >= maxPerHour()) {
    return { ok: false, reason: 'hourly budget', used: recent.length, max: maxPerHour() };
  }
  return { ok: true, used: recent.length, max: maxPerHour() };
}

function record(result = {}) {
  const current = state();
  const at = new Date().toISOString();
  current.history = [...(current.history || []), { at, ok: Boolean(result.ok), proposalId: String(result.proposalId || result.id || '') }].slice(-200);
  current.lastResult = current.history[current.history.length - 1];
  if (result.ok) {
    current.consecutiveFailures = 0;
    current.cooldownUntil = 0;
  } else {
    current.consecutiveFailures = (Number(current.consecutiveFailures) || 0) + 1;
    if (current.consecutiveFailures >= 3) current.cooldownUntil = Date.now() + cooldownMs();
  }
  return save(current);
}

function reset() {
  return save({ version: 1, history: [], consecutiveFailures: 0, cooldownUntil: 0, lastResult: null });
}

function status() {
  const current = state();
  return {
    ...current,
    available: canRun(),
    maxPerHour: maxPerHour(),
    cooldownMs: cooldownMs(),
  };
}

module.exports = { HOUR, state, canRun, record, reset, status, maxPerHour, cooldownMs };
