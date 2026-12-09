'use strict';

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveConfig(ctx = {}) {
  const envEnabled = process.env.EXELYN_FAILURE_HARD_STOP;
  return {
    repeatSteerAfter: number(ctx.repeatSteerAfter || process.env.EXELYN_REPEAT_STEER_AFTER, 1),
    failureHardStopAfter: number(ctx.failureHardStopAfter || process.env.EXELYN_FAILURE_HARD_STOP_AFTER, 3),
    failureHardStop: ctx.failureHardStop != null
      ? Boolean(ctx.failureHardStop)
      : envEnabled != null
        ? envEnabled !== '0'
        : true,
    hardStop: ctx.hardStop !== false,
  };
}

function create(ctx = {}) {
  return {
    config: resolveConfig(ctx),
    calls: new Map(),
    results: new Map(),
    failures: new Map(),
    steers: 0,
    stops: 0,
    startedAt: Date.now(),
  };
}

function signature(name, args) {
  return `${name}:${JSON.stringify(args || {})}`;
}

function checkRepeat(state, name, args) {
  const key = signature(name, args);
  const count = state.calls.get(key) || 0;
  if (count >= state.config.repeatSteerAfter) {
    state.steers += 1;
    return {
      steer: true,
      count,
      message: `Tool ${name} sudah dipanggil ${count} kali dengan argumen yang sama. Jangan ulangi; gunakan hasil sebelumnya atau ubah pendekatan.`,
    };
  }
  state.calls.set(key, count + 1);
  return { steer: false, count: count + 1 };
}

function recordResult(state, name, args, ok, result) {
  const key = signature(name, args);
  state.results.set(key, result);
  if (ok) {
    state.failures.delete(name);
    return { hardStop: false };
  }
  const entry = state.failures.get(name) || { count: 0, signatures: new Set() };
  if (!entry.signatures.has(key)) {
    entry.count += 1;
    entry.signatures.add(key);
  }
  state.failures.set(name, entry);
  const hardStop = state.config.failureHardStop && state.config.hardStop && entry.count >= state.config.failureHardStopAfter;
  if (hardStop) state.stops += 1;
  return {
    hardStop,
    count: entry.count,
    message: hardStop
      ? `Hard stop: tool ${name} gagal ${entry.count} kali dengan argumen berbeda. Hentikan percobaan dan laporkan blocker.`
      : '',
  };
}

function previous(state, name, args) {
  return state.results.get(signature(name, args));
}

function stats(state) {
  return {
    repeatSteerAfter: state.config.repeatSteerAfter,
    failureHardStopAfter: state.config.failureHardStopAfter,
    failureHardStop: state.config.failureHardStop,
    calls: state.calls.size,
    failures: state.failures.size,
    steers: state.steers,
    stops: state.stops,
    elapsedMs: Date.now() - state.startedAt,
  };
}

module.exports = { resolveConfig, create, checkRepeat, recordResult, previous, signature, stats };
