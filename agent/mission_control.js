'use strict';

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_MISSION_DIR
  ? path.resolve(process.env.EXELYN_MISSION_DIR)
  : path.join(ROOT, '.exelyn', 'mission');
const FILE = path.join(DIR, 'state.json');

function enabled(ctx = {}) {
  return process.env.EXELYN_MISSION_CONTROL !== '0' && ctx.missionControl !== false;
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function read() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { version: 1, updatedAt: null, current: null, runs: [] };
  }
}

function write(state) {
  ensure();
  const next = { ...state, updatedAt: new Date().toISOString() };
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, FILE);
  return next;
}

function start(ctx, meta = {}) {
  if (!enabled(ctx)) return null;
  const state = read();
  const run = {
    id: ctx.runtimeId,
    goal: redactSecrets(String(meta.input || ctx.runtimeGoal || '')).slice(0, 1000),
    status: 'running',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    workspace: path.resolve(ctx.workspace || process.cwd()),
    tools: 0,
    failures: 0,
    warnings: 0,
    lastTool: '',
    proof: null,
    contract: meta.contract?.id || null,
    identity: meta.identity?.did || null,
  };
  state.current = run;
  state.runs = [run, ...(state.runs || []).filter((item) => item.id !== run.id)].slice(0, 50);
  return write(state);
}

function update(ctx, patch = {}) {
  if (!enabled(ctx) || !ctx.runtimeId) return null;
  const state = read();
  const index = (state.runs || []).findIndex((item) => item.id === ctx.runtimeId);
  if (index < 0) return null;
  const run = { ...state.runs[index], ...patch, updatedAt: new Date().toISOString() };
  state.runs[index] = run;
  if (state.current?.id === run.id) state.current = run;
  return write(state);
}

function toolStart(ctx, tool, prediction = null) {
  const state = read();
  const run = (state.runs || []).find((item) => item.id === ctx.runtimeId);
  if (!run) return null;
  return update(ctx, {
    tools: (run.tools || 0) + 1,
    lastTool: String(tool || ''),
    lastRisk: prediction?.risk || run.lastRisk || 'LOW',
    warnings: (run.warnings || 0) + (prediction?.warnings?.length || 0),
  });
}

function toolEnd(ctx, tool, ok) {
  const state = read();
  const run = (state.runs || []).find((item) => item.id === ctx.runtimeId);
  if (!run) return null;
  return update(ctx, {
    failures: (run.failures || 0) + (ok ? 0 : 1),
    lastTool: String(tool || ''),
  });
}

function finish(ctx, result, proof = null, behavior = null) {
  if (!enabled(ctx) || !ctx.runtimeId) return null;
  return update(ctx, {
    status: result?.success === false || result?.blocked ? 'failed' : 'done',
    finishedAt: new Date().toISOString(),
    ok: result?.success !== false && !result?.blocked,
    proof: proof?.manifest?.root || null,
    behavior: behavior?.summary || null,
  });
}

function status() {
  const state = read();
  return {
    enabled: enabled({}),
    file: FILE,
    current: state.current,
    runs: (state.runs || []).slice(0, 10),
    total: (state.runs || []).length,
  };
}

module.exports = { enabled, DIR, FILE, start, update, toolStart, toolEnd, finish, status, read };
