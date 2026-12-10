'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = process.env.EXELYN_QUOTA_FILE
  ? path.resolve(process.env.EXELYN_QUOTA_FILE)
  : path.join(ROOT, 'memory', 'quota.json');

const DEFAULT_LIMITS = {
  openrouter: 50,
  groq: 0,
  nvidia: 0,
  gemini: 0,
  openai: 0,
  ollama: 0,
};

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function readState() {
  try {
    if (!fs.existsSync(FILE)) return { date: dayKey(), providers: {} };
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!parsed || parsed.date !== dayKey()) return { date: dayKey(), providers: {} };
    return { date: parsed.date, providers: parsed.providers || {} };
  } catch {
    return { date: dayKey(), providers: {} };
  }
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
  } catch {}
}

function limit(provider) {
  const name = String(provider || '').toLowerCase();
  const envKey = `EXELYN_QUOTA_${name.toUpperCase()}`;
  const configured = Number(process.env[envKey]);
  if (Number.isFinite(configured) && configured >= 0) return configured;
  return DEFAULT_LIMITS[name] ?? 0;
}

function usage(provider, state = readState()) {
  return Number(state.providers[String(provider || '').toLowerCase()]?.requests || 0);
}

function available(provider, state = readState()) {
  const max = limit(provider);
  return max <= 0 || usage(provider, state) < max;
}

function record(provider, count = 1) {
  const name = String(provider || '').toLowerCase();
  if (!name) return;
  const state = readState();
  const current = state.providers[name] || { requests: 0 };
  current.requests = Number(current.requests || 0) + Math.max(1, Number(count) || 1);
  state.providers[name] = current;
  writeState(state);
  return current.requests;
}

function snapshot(providers = Object.keys(DEFAULT_LIMITS)) {
  const state = readState();
  return providers.map((provider) => {
    const used = usage(provider, state);
    const max = limit(provider);
    return {
      provider,
      used,
      limit: max,
      remaining: max > 0 ? Math.max(0, max - used) : null,
      exhausted: max > 0 && used >= max,
    };
  });
}

function reset() {
  writeState({ date: dayKey(), providers: {} });
}

module.exports = {
  FILE,
  DEFAULT_LIMITS,
  dayKey,
  readState,
  limit,
  usage,
  available,
  record,
  snapshot,
  reset,
};
