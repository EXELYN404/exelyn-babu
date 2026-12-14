'use strict';

const telemetry = require('./telemetry');

const FAILURE = /^(?:ERROR|REJECTED|FAIL|FAILED|Verification failed)\b/i;
const EXCEPTION = /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|UnhandledPromiseRejection|ECONNRESET|ETIMEDOUT|ENOENT|EACCES)\b/;

function failed(result) {
  const text = String(result == null ? '' : result);
  return FAILURE.test(text) || EXCEPTION.test(text);
}

function recordTool(name, args, result, ctx = {}, extra = {}) {
  const ok = extra.ok == null ? !failed(result) : Boolean(extra.ok);
  telemetry.record('tool', {
    name,
    ok,
    durationMs: extra.durationMs,
    risk: extra.risk,
    error: ok ? '' : String(result || '').slice(0, 1200),
    data: {
      args: args || {},
      result: String(result == null ? '' : result).slice(0, 1200),
      cached: Boolean(extra.cached),
      workspace: ctx.workspace || '',
    },
  });
  if (ok) return { ok: true, failures: 0, gap: false };
  const recent = telemetry.failures(name, 10 * 60 * 1000);
  const gap = recent.length >= 3;
  if (gap) recordGap(name, String(result || ''), ctx, recent.length);
  return { ok: false, failures: recent.length, gap, recent };
}

function recordModel(model, ok, durationMs, error = '', ctx = {}) {
  telemetry.record('model', {
    name: model || 'default',
    ok,
    durationMs,
    error: ok ? '' : String(error || '').slice(0, 1200),
    data: { provider: ctx.provider || '', fast: Boolean(ctx.fast) },
  });
}

function recordTurn(input, result, ctx = {}) {
  const ok = result ? result.success !== false && !result.blocked : false;
  telemetry.record('turn', {
    name: ctx.autonomic?.turnId || ctx.turnId || '',
    ok,
    durationMs: Date.now() - Number(ctx.autonomic?.startedAt || Date.now()),
    data: {
      input: String(input || '').slice(0, 500),
      steps: Array.isArray(result?.steps) ? result.steps.length : 0,
      blocked: Boolean(result?.blocked),
      error: String(result?.error || '').slice(0, 500),
    },
  });
}

function recordGap(name, error, ctx = {}, failures = 0) {
  const recent = telemetry.rows(100, 'capability_gap').filter((row) => row.name === name);
  if (recent.length) {
    const last = Date.parse(recent[0].ts);
    if (Number.isFinite(last) && Date.now() - last < 10 * 60 * 1000) return recent[0];
  }
  return telemetry.record('capability_gap', {
    name,
    ok: false,
    error: String(error || '').slice(0, 1200),
    data: { failures, workspace: ctx.workspace || '' },
  });
}

function health() {
  return telemetry.health();
}

function weaknesses(limit = 10) {
  return telemetry.weaknesses(limit);
}

module.exports = { failed, recordTool, recordModel, recordTurn, recordGap, health, weaknesses };
