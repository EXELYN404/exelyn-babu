'use strict';

const paths = require('./paths');
const metrics = require('./metrics');
const guardian = require('./guardian');
const router = require('./adaptive_router');
const shadow = require('./shadow_simulator');
const swarm = require('./swarm_genesis');
const intent = require('./intent_predictor');
const a2a = require('./a2a_discovery');
const routerLearning = require('./router_learning');
const ops = require('./ops');

let started = false;
let startedAt = null;

function enabled() {
  return paths.enabled();
}

function start(options = {}) {
  if (!enabled()) return { enabled: false, started: false };
  const root = paths.root(options.workspace);
  paths.ensure(root);
  started = true;
  startedAt = startedAt || new Date().toISOString();
  return status(root);
}

function stop() {
  intent.stopAll();
  started = false;
  return { ok: true };
}

function beginTurn(input, ctx = {}) {
  if (!enabled()) return ctx;
  try {
    const root = paths.root(ctx.workspace);
    start({ workspace: root });
    const route = router.route(input, ctx);
    const learned = routerLearning.recommend(root, route);
    const staged = intent.match(input, root);
    const discovery = route.capabilityGap
      ? a2a.discover({ workspace: root, need: input, limit: 3 })
      : null;
    const next = {
      ...ctx,
      hyper: {
        ...(ctx.hyper || {}),
        route,
        learned,
        staged: staged.hit ? staged.entry : null,
        stagedScore: staged.score,
        discovery,
        startedAt: Date.now(),
      },
    };
    next.hyperRoute = route;
    next.hyperLearned = learned;
    next.hyperStaged = staged.hit ? staged.entry : null;
    metrics.recordRoute(root, route);
    if (ctx.onEvent) {
      ctx.onEvent({
        type: 'hyper_route',
        mode: route.mode,
        risk: route.risk,
        complexity: route.complexity,
        domains: route.domains,
        engines: route.engines,
        latencyMs: route.latencyMs,
        staged: staged.hit,
        discovery: discovery ? discovery.candidates.length : 0,
      });
    }
    return next;
  } catch {
    return ctx;
  }
}

function finishTurn(input, result, ctx = {}) {
  if (!enabled()) return result;
  try {
    const savedFiles = Array.isArray(result?.savedFiles) ? result.savedFiles : [];
    const nextCtx = {
      ...ctx,
      savedFiles,
      hyper: {
        ...(ctx.hyper || {}),
        savedFiles,
        finishedAt: Date.now(),
      },
    };
    intent.observeTurn(input, result, nextCtx);
    if (ctx.hyper?.route) {
      routerLearning.record(paths.root(ctx.workspace), ctx.hyper.route, {
        ok: result?.success !== false,
        durationMs: Date.now() - (Number(ctx.hyper.startedAt) || Date.now()),
      });
    }
  } catch {}
  return result;
}

function failTurn(input, error, ctx = {}) {
  if (!enabled()) return;
  try {
    if (ctx.hyper?.route) {
      const root = paths.root(ctx.workspace);
      metrics.bump(root, 'routeFailures');
      routerLearning.record(root, ctx.hyper.route, {
        ok: false,
        durationMs: Date.now() - (Number(ctx.hyper.startedAt) || Date.now()),
      });
    }
  } catch {}
}

function noteToolResult(name, args, result, ctx = {}) {
  if (!enabled()) return;
  const text = String(result || '');
  if (/unknown tool|tool not found|no such tool|mcp server.*(?:missing|not found)/i.test(text)) {
    try { metrics.bump(paths.root(ctx.workspace), 'capabilityGaps'); } catch {}
  }
}

function noteToolError(name, args, error, ctx = {}) {
  if (!enabled()) return;
  const text = String(error?.message || error || '');
  if (/unknown tool|tool not found|no such tool|mcp server.*(?:missing|not found)/i.test(text)) {
    try { metrics.bump(paths.root(ctx.workspace), 'capabilityGaps'); } catch {}
  }
}

function status(workspace) {
  const root = paths.root(workspace);
  return {
    enabled: enabled(),
    started,
    startedAt,
    stateDir: paths.stateDir(root),
    route: metrics.status(root),
    learning: routerLearning.status(root),
    guardian: guardian.status(root),
    staging: intent.status(root),
    shadow: { dir: paths.files(root).shadows, proofs: paths.files(root).proofs },
    swarm: { dir: paths.files(root).swarms },
    a2a: { audit: paths.files(root).a2aAudit },
  };
}

function route(input, ctx = {}) {
  return router.route(input, ctx);
}

async function runShadow(options = {}) {
  return shadow.run(options);
}

async function runSwarm(options = {}) {
  return swarm.run(options);
}

async function executeRoute(input, ctx = {}) {
  const route = ctx.hyperRoute || router.route(input, ctx);
  if (route.mode === 'a2a') {
    return { ok: true, route, discovery: a2a.discover({ workspace: ctx.workspace, need: input, limit: 5 }) };
  }
  if (route.mode === 'shadow') {
    if (typeof ctx.hyperShadowRunner !== 'function') {
      return { ok: false, skipped: true, route, reason: 'shadow promotion requires a candidate runner' };
    }
    return shadow.run({
      workspace: ctx.workspace,
      task: input,
      runner: ctx.hyperShadowRunner,
      testCommand: ctx.hyperTestCommand,
      timeoutMs: route.budget?.timeoutMs,
      maxCandidates: route.budget?.maxShadows,
    });
  }
  if (route.mode === 'swarm') {
    if (typeof ctx.hyperSwarmRunner !== 'function' && ctx.hyperUseProvider !== true) {
      return { ok: false, skipped: true, route, reason: 'swarm execution requires a runner or provider opt-in' };
    }
    return swarm.run({
      workspace: ctx.workspace,
      task: input,
      runner: ctx.hyperSwarmRunner,
      useProvider: ctx.hyperUseProvider === true,
      maxAgents: route.budget?.maxAgents,
    });
  }
  return { ok: true, route, skipped: true, reason: 'route does not require a heavy engine' };
}

function discover(options = {}) {
  return a2a.discover(options);
}

function staged(input, workspace) {
  return intent.match(input, workspace);
}

function consume(id, workspace) {
  return intent.consume(id, workspace);
}

function clearStaged(workspace) {
  return intent.clear(workspace);
}

function formatStatus(workspace) {
  const value = status(workspace);
  const m = value.route || {};
  const g = value.guardian?.available || {};
  const s = value.staging || {};
  return [
    `hyper ${value.enabled ? 'on' : 'off'} · started ${value.started ? 'yes' : 'no'} · state ${value.stateDir}`,
    `routes ${m.routes || 0} · fast ${m.fastRoutes || 0} · shadows ${m.shadowRuns || 0}/${m.shadowWins || 0} · swarms ${m.swarmRuns || 0}/${m.swarmConsensus || 0}`,
    `staged ${s.entries || 0} · cache hits ${m.cacheHits || 0} · a2a ${m.a2aDiscovered || 0} (${m.a2aBlocked || 0} blocked)`,
    `guardian ${g.ok ? 'ready' : g.reason || 'unknown'} · ${g.used || 0}/${g.max || 0} this hour`,
    `learning ${Object.keys(value.learning?.modes || {}).length} modes`,
  ].join('\n');
}

function _reset() {
  intent.stopAll();
  started = false;
  startedAt = null;
}

module.exports = {
  start, stop, enabled, beginTurn, finishTurn, failTurn, status,
  route, runShadow, runSwarm, executeRoute, discover, staged, consume, clearStaged, formatStatus, _reset,
  noteToolResult, noteToolError,
  modules: { router, shadow, swarm, intent, a2a, guardian, metrics, routerLearning, ops },
};
