'use strict';

const paths = require('./paths');

function read(workspace) {
  const value = paths.readJson(paths.files(workspace).learning, { modes: {}, updatedAt: null });
  return { modes: value.modes && typeof value.modes === 'object' ? value.modes : {}, updatedAt: value.updatedAt || null };
}

function write(workspace, value) {
  const next = { ...value, updatedAt: new Date().toISOString() };
  paths.writeJson(paths.files(workspace).learning, next);
  return next;
}

function score(entry) {
  const attempts = Number(entry?.attempts) || 0;
  if (!attempts) return 0.5;
  const success = (Number(entry.success) || 0) / attempts;
  const avgMs = (Number(entry.totalMs) || 0) / attempts;
  const speed = 1 - Math.min(1, avgMs / 300000);
  return Math.round((success * 0.8 + speed * 0.2) * 1000) / 1000;
}

function record(workspace, route, result = {}) {
  const root = paths.root(workspace);
  const state = read(root);
  const mode = String(route?.mode || 'fast');
  const current = state.modes[mode] || { attempts: 0, success: 0, failures: 0, totalMs: 0 };
  current.attempts += 1;
  if (result.ok !== false && result.success !== false) current.success += 1;
  else current.failures += 1;
  current.totalMs += Math.max(0, Number(result.durationMs) || 0);
  state.modes[mode] = current;
  write(root, state);
  return status(root);
}

function recommend(workspace, route = {}) {
  const state = read(workspace);
  const current = String(route.mode || 'fast');
  const ranked = Object.entries(state.modes)
    .map(([mode, entry]) => ({ mode, score: score(entry), samples: Number(entry.attempts) || 0 }))
    .sort((a, b) => (b.score - a.score) || (b.samples - a.samples));
  const best = ranked[0] || { mode: current, score: 0.5, samples: 0 };
  const safe = !(route.risk === 'high' && best.mode === 'fast');
  const preferred = safe ? best.mode : current;
  return {
    mode: current,
    preferred,
    safe,
    confidence: Math.round(Math.min(1, best.samples / 5) * (preferred === current ? 1 : 0.6) * 1000) / 1000,
    scores: Object.fromEntries(ranked.map((item) => [item.mode, item.score])),
    samples: best.samples,
  };
}

function status(workspace) {
  const state = read(workspace);
  return {
    modes: Object.fromEntries(Object.entries(state.modes).map(([mode, entry]) => [mode, {
      ...entry,
      score: score(entry),
      avgMs: entry.attempts ? Math.round((Number(entry.totalMs) || 0) / entry.attempts) : 0,
    }])),
    updatedAt: state.updatedAt,
  };
}

function reset(workspace) {
  return write(workspace, { modes: {} });
}

module.exports = { read, record, recommend, status, reset, score };
