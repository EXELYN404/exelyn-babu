'use strict';

const fs = require('fs');
const paths = require('./paths');
const telemetry = require('./telemetry');
const selfModel = require('./self_model');
const trust = require('./trust_kernel');
const policy = require('./policy');
const queue = require('./evolution_queue');
const introspector = require('./introspector');
const metacognition = require('./metacognition');
const selfHealer = require('./self_healer');
const selfEvolver = require('./self_evolver');
const guardian = require('./guardian');

let started = false;
let worker = null;
let processing = false;
let processMonitors = false;
let providerWrapped = false;

function metrics() {
  return paths.readJson(paths.FILES.metrics, {
    turns: 0,
    failures: 0,
    toolCalls: 0,
    modelCalls: 0,
    proposals: 0,
    healed: 0,
    evolved: 0,
    rolledBack: 0,
    humanGates: 0,
    lastUpdate: null,
  });
}

function bump(name, amount = 1) {
  const current = metrics();
  current[name] = (Number(current[name]) || 0) + amount;
  current.lastUpdate = new Date().toISOString();
  paths.writeJson(paths.FILES.metrics, current);
  return current;
}

function wrapProvider() {
  if (providerWrapped || process.env.EXELYN_AUTONOMIC_WRAP_PROVIDER === '0') return;
  providerWrapped = true;
  try {
    const provider = require('../../provider/router');
    for (const name of ['call', 'chat', 'chatStream']) {
      const original = provider[name];
      if (typeof original !== 'function') continue;
      provider[name] = async function autonomicProviderWrapper(...args) {
        const startedAt = Date.now();
        const options = args[1] || {};
        try {
          const result = await original.apply(provider, args);
          introspector.recordModel(options.model || '', true, Date.now() - startedAt, '', { provider: provider.currentProvider?.() || '', fast: options.fast });
          bump('modelCalls');
          return result;
        } catch (error) {
          introspector.recordModel(options.model || '', false, Date.now() - startedAt, error.message, { provider: provider.currentProvider?.() || '', fast: options.fast });
          throw error;
        }
      };
    }
  } catch {}
}

function installProcessMonitors() {
  if (processMonitors) return;
  processMonitors = true;
  try {
    process.on('uncaughtExceptionMonitor', (error, origin) => {
      telemetry.record('exception', { name: origin || 'uncaughtException', ok: false, error: error?.stack || error?.message || String(error) });
    });
    process.on('unhandledRejection', (reason) => {
      telemetry.record('exception', { name: 'unhandledRejection', ok: false, error: reason?.stack || reason?.message || String(reason) });
    });
  } catch {}
}

function start(options = {}) {
  if (!paths.enabled()) return { enabled: false, started: false };
  if (started) return status();
  try { paths.ensure(); } catch {}
  try { telemetry.init(); } catch {}
  try { trust.ensureLock(); } catch {}
  try { selfModel.snapshot(); } catch {}
  try { wrapProvider(); } catch {}
  try { installProcessMonitors(); } catch {}
  try { startWorker(); } catch {}
  started = true;
  try { telemetry.record('autonomic_start', { name: 'core', ok: true, data: { root: paths.ROOT, base: paths.BASE, workspace: options.workspace || '' } }); } catch {}
  return status();
}

function startWorker() {
  if (worker) return;
  if (process.env.NODE_TEST_CONTEXT && process.env.EXELYN_AUTONOMIC_WORKER !== '1') return;
  const interval = Math.max(2000, Number(process.env.EXELYN_AUTONOMIC_INTERVAL_MS) || 15000);
  worker = setInterval(() => { tick().catch(() => {}); }, interval);
  worker.unref?.();
}

function stopWorker() {
  if (!worker) return;
  clearInterval(worker);
  worker = null;
}

function beginTurn(input, ctx = {}) {
  if (!paths.enabled()) return ctx;
  try {
    start({ workspace: ctx.workspace });
    const turnId = ctx.autonomicTurnId || paths.id('turn');
    ctx.autonomic = {
      turnId,
      startedAt: Date.now(),
      input: String(input || '').slice(0, 1000),
      reflections: metacognition.context(ctx),
    };
    ctx.autonomicReflections = ctx.autonomic.reflections;
    telemetry.record('turn_start', { name: turnId, ok: true, data: { input: String(input || '').slice(0, 800) } });
    bump('turns');
  } catch {}
  return ctx;
}

function finishTurn(input, result, ctx = {}) {
  if (!paths.enabled()) return result;
  try {
    introspector.recordTurn(input, result, ctx);
    const ok = result ? result.success !== false && !result.blocked : false;
    if (!ok) {
      bump('failures');
      metacognition.reflectTurn({ input, result, ctx });
    }
  } catch {}
  return result;
}

function failTurn(input, error, ctx = {}) {
  if (!paths.enabled()) return;
  try {
    telemetry.record('turn', {
      name: ctx.autonomic?.turnId || '',
      ok: false,
      durationMs: Date.now() - Number(ctx.autonomic?.startedAt || Date.now()),
      error: error?.stack || error?.message || String(error),
      data: { input: String(input || '').slice(0, 500) },
    });
    bump('failures');
    metacognition.reflectFailure({ input, error: error?.stack || error?.message || String(error), ctx });
  } catch {}
}

function onToolResult(name, args, result, ctx = {}, extra = {}) {
  if (!paths.enabled()) return null;
  start({ workspace: ctx.workspace });
  const recorded = introspector.recordTool(name, args, result, ctx, extra);
  bump('toolCalls');
  if (recorded.gap) {
    const reflected = metacognition.reflectGap({ tool: name, error: String(result || ''), ctx });
    if (reflected?.proposal && !reflected.proposal.requiresHuman) setImmediate(() => tick().catch(() => {}));
  }
  return recorded;
}

function onToolError(name, args, error, ctx = {}) {
  if (!paths.enabled()) return null;
  start({ workspace: ctx.workspace });
  const text = error?.stack || error?.message || String(error);
  const recorded = introspector.recordTool(name, args, `ERROR: ${text}`, ctx, { ok: false });
  bump('toolCalls');
  const reflected = metacognition.reflectFailure({ input: ctx.autonomic?.input || '', tool: name, error: text, ctx });
  const recovery = selfHealer.fallback(name, args, error, ctx);
  if (reflected?.proposal) setImmediate(() => tick().catch(() => {}));
  return { ...recorded, recovery, proposal: reflected?.proposal || null };
}

function status() {
  const enabled = paths.enabled();
  const freeze = paths.readJson(paths.FILES.freeze, { frozen: false });
  return {
    enabled,
    started,
    root: paths.ROOT,
    base: paths.BASE,
    frozen: Boolean(freeze.frozen),
    worker: Boolean(worker),
    processing,
    telemetry: enabled ? telemetry.status() : null,
    selfModel: enabled ? selfModel.status() : null,
    trust: enabled ? trust.status() : null,
    policy: enabled ? policy.status() : null,
    queue: enabled ? queue.status() : null,
    reflections: enabled ? metacognition.status() : null,
    guardian: enabled ? guardian.status() : null,
    metrics: enabled ? metrics() : null,
    changelog: enabled ? paths.FILES.changelog : null,
  };
}

function changelog(limit = 20) {
  try {
    const lines = fs.readFileSync(paths.FILES.changelog, 'utf8').split('\n').filter((line) => line.startsWith('- '));
    return lines.slice(-Math.max(1, Number(limit) || 20)).reverse();
  } catch {
    return [];
  }
}

function submit(proposal = {}) {
  if (!paths.enabled()) return null;
  start();
  const created = queue.enqueue(proposal);
  bump('proposals');
  if (created && created.requiresHuman) bump('humanGates');
  if (created && !created.requiresHuman) setImmediate(() => tick().catch(() => {}));
  return created;
}

function approve(id, decision, by = 'user', reason = '') {
  if (!paths.enabled()) return null;
  const updated = queue.approve(id, decision, by, reason);
  if (updated && decision !== 'reject') {
    bump('humanGates');
    setImmediate(() => tick().catch(() => {}));
  }
  return updated;
}

function freeze(frozen, by = 'user', reason = '') {
  return policy.setFrozen(frozen, by, reason);
}

async function tick() {
  if (!paths.enabled() || !started || processing || policy.isFrozen()) return null;
  const budget = guardian.canRun();
  if (!budget.ok) return budget;
  let proposal = queue.nextAuto();
  if (!proposal) {
    metacognition.scan();
    proposal = queue.nextAuto();
  }
  if (!proposal) return null;
  processing = true;
  try {
    let result;
    if (proposal.kind === 'capability') result = await selfEvolver.autoEvolve(proposal, { workspace: paths.ROOT });
    else result = await selfHealer.autoHeal(proposal, { workspace: paths.ROOT });
    if (result?.ok) bump(proposal.kind === 'capability' ? 'evolved' : 'healed');
    if (result?.rolledBack) bump('rolledBack');
    if (result?.requiresHuman) bump('humanGates');
    if (result && !result.requiresHuman && !result.dirtyTree && !result.needsPatch) {
      guardian.record({ ok: Boolean(result.ok), proposalId: proposal.id });
    }
    return result;
  } catch (error) {
    guardian.record({ ok: false, proposalId: proposal.id });
    queue.fail(proposal.id, error?.message || String(error));
    telemetry.record('evolution', { name: proposal.id, ok: false, error: error?.stack || error?.message || String(error), data: { proposalId: proposal.id } });
    return { ok: false, error: error?.message || String(error), proposalId: proposal.id };
  } finally {
    processing = false;
  }
}

function context(ctx = {}) {
  return metacognition.context(ctx);
}

function recover() {
  if (!paths.enabled()) return { ok: false, disabled: true };
  start();
  const report = { staleWorktrees: [], queue: queue.status(), trust: trust.verify() };
  try {
    const worktree = require('../worktree');
    const listed = worktree.list({ cwd: paths.ROOT });
    for (const item of listed.worktrees || []) {
      if (String(item.path || '').includes('autonomic-')) report.staleWorktrees.push(item.path);
    }
  } catch {}
  return report;
}

function _reset() {
  stopWorker();
  telemetry.close();
  started = false;
  processing = false;
}

module.exports = {
  start, stopWorker, beginTurn, finishTurn, failTurn, onToolResult, onToolError,
  status, changelog, submit, approve, freeze, tick, context, recover, metrics, bump, _reset,
};
