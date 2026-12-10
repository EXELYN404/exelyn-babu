'use strict';

const path = require('path');
const runner = require('./runner');
const reports = require('./reports');
const store = require('./store');

function list() {
  return store.listRoutines();
}

function find(name) {
  const needle = String(name || '').toLowerCase();
  return list().find((item) => item && (String(item.name).toLowerCase() === needle || String(item.id || '').toLowerCase() === needle)) || null;
}

function add(routine) {
  if (!routine || !routine.name || !Array.isArray(routine.steps) || !routine.steps.length) {
    return { ok: false, error: 'routine butuh name dan steps.' };
  }
  const items = list().filter((item) => item.name !== routine.name);
  items.push(routine);
  store.saveRoutines(items);
  return { ok: true, routine };
}

async function runRoutine(name, options = {}) {
  const started = Date.now();
  const routine = options.routine || find(name);
  if (!routine) {
    return reports.make({
      feature: 'routine',
      status: 'failed',
      summary: `Routine tidak ditemukan: ${name}`,
      durationMs: Date.now() - started,
    });
  }
  const cwd = path.resolve(options.cwd || routine.cwd || store.ROOT);
  const results = [];
  const actions = [];
  for (const step of routine.steps) {
    if (!step || (!step.command && !step.run)) {
      results.push({ name: step?.name || 'step', ok: false, error: 'command kosong' });
      if (!step?.continueOnError) break;
      continue;
    }
    const command = step.command || step.run;
    const args = Array.isArray(step.args) ? step.args : [];
    const retries = Math.max(0, Number(step.retry) || 0);
    let result = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      result = await runner.run(command, args, {
        cwd: step.cwd ? path.resolve(cwd, step.cwd) : cwd,
        timeoutMs: Number(step.timeoutMs) || 120000,
        env: step.env || {},
      });
      if (result.ok) break;
    }
    results.push({ name: step.name || command, ...result });
    if (!result.ok && !step.continueOnError) break;
  }
  const failed = results.filter((item) => !item.ok);
  return reports.make({
    feature: `routine:${routine.name}`,
    status: failed.length ? 'failed' : 'success',
    summary: failed.length ? `${failed.length}/${results.length} langkah gagal.` : `${results.length} langkah selesai.`,
    detail: results.map((item) => `${item.ok ? 'OK' : 'FAIL'} ${item.name} (${item.durationMs}ms)`).join('\n'),
    actions,
    tests: Object.fromEntries(results.map((item) => [item.name, item.ok ? 'ok' : 'fail'])),
    error: failed.map((item) => `${item.name}: ${item.stderr || item.stdout || item.error || 'gagal'}`).join('\n').slice(0, 2000),
    durationMs: Date.now() - started,
    risk: 'medium',
    notify: true,
  });
}

function due(now = Date.now()) {
  const state = store.state();
  const last = state.routineLastRun || {};
  const config = store.getConfig().routines;
  const interval = Number(config.intervalMs) || 900000;
  return list().filter((routine) => {
    if (routine.enabled === false) return false;
    const lastRun = Number(last[routine.id || routine.name] || 0);
    return now - lastRun >= Number(routine.intervalMs || interval);
  });
}

function markRun(routine, when = new Date().toISOString()) {
  const state = store.state();
  const last = { ...(state.routineLastRun || {}), [routine.id || routine.name]: Date.now() };
  store.setState({ routineLastRun: last, lastRoutineAt: when });
}

module.exports = { list, find, add, runRoutine, due, markRun };
