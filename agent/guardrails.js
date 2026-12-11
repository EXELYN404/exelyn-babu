'use strict';

// Read-only calls can be retried after the agent edits a file; a cached result
// would otherwise be stale. The loop grants that exception explicitly.
const READ_ONLY_TOOLS = new Set([
  'read_file', 'read_json', 'list_files', 'list_dir', 'search_files', 'git_status',
  'git_diff', 'system_info', 'time', 'todo_read', 'memory_read', 'memory_search',
  'session_search', 'capability_list', 'tool_search', 'skill_list', 'skill_view',
]);

function isReadOnly(name) {
  return READ_ONLY_TOOLS.has(name);
}

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveConfig(ctx = {}) {
  const envFailure = process.env.EXELYN_FAILURE_HARD_STOP;
  const envRepeat = process.env.EXELYN_REPEAT_HARD_STOP;
  return {
    repeatSteerAfter: number(ctx.repeatSteerAfter || process.env.EXELYN_REPEAT_STEER_AFTER, 1),
    repeatHardStop: ctx.repeatHardStop != null
      ? Boolean(ctx.repeatHardStop)
      : envRepeat != null
        ? envRepeat !== '0'
        : false,
    repeatHardStopAfter: number(ctx.repeatHardStopAfter || process.env.EXELYN_REPEAT_HARD_STOP_AFTER, 3),
    repeatRecoverAfter: number(ctx.repeatRecoverAfter || process.env.EXELYN_REPEAT_RECOVER_AFTER, 3),
    repeatBlockAfter: number(ctx.repeatBlockAfter || process.env.EXELYN_REPEAT_BLOCK_AFTER, 3),
    repeatBlockedHardStopAfter: number(ctx.repeatBlockedHardStopAfter || process.env.EXELYN_REPEAT_BLOCKED_HARD_STOP_AFTER, 2),
    failureHardStopAfter: number(ctx.failureHardStopAfter || process.env.EXELYN_FAILURE_HARD_STOP_AFTER, 3),
    failureHardStop: ctx.failureHardStop != null
      ? Boolean(ctx.failureHardStop)
      : envFailure != null
        ? envFailure !== '0'
        : false,
    hardStop: ctx.hardStop !== false,
  };
}

function create(ctx = {}) {
  return {
    config: resolveConfig(ctx),
    calls: new Map(),
    repeatSteers: new Map(),
    blocked: new Set(),
    blockedHits: new Map(),
    results: new Map(),
    failures: new Map(),
    steers: 0,
    stops: 0,
    startedAt: Date.now(),
  };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) result[key] = stable(value[key]);
    return result;
  }
  return value;
}

function signature(name, args) {
  return `${name}:${JSON.stringify(stable(args || {}))}`;
}

function checkRepeat(state, name, args) {
  const key = signature(name, args);
  if (state.blocked.has(key)) {
    state.steers += 1;
    const hits = (state.blockedHits.get(key) || 0) + 1;
    state.blockedHits.set(key, hits);
    const hardStop = state.config.hardStop && hits >= state.config.repeatBlockedHardStopAfter;
    if (hardStop) state.stops += 1;
    return {
      steer: true,
      blocked: true,
      hardStop,
      count: state.calls.get(key) || 0,
      repeated: state.repeatSteers.get(key) || 0,
      message: hardStop
        ? `Hard stop: tool ${name} is still being called after it was blocked. Stop repeating it and report the blocker.`
        : `Tool ${name} is blocked for the rest of the turn because the same arguments keep repeating. Use the previous result, choose another tool, or change approach.`,
    };
  }
  const count = state.calls.get(key) || 0;
  if (count >= state.config.repeatSteerAfter) {
    state.steers += 1;
    const repeated = (state.repeatSteers.get(key) || 0) + 1;
    state.repeatSteers.set(key, repeated);
    const hardStop = state.config.repeatHardStop && state.config.hardStop && repeated >= state.config.repeatHardStopAfter;
    if (hardStop) state.stops += 1;
    if (!hardStop && repeated >= state.config.repeatBlockAfter) state.blocked.add(key);
    return {
      steer: true,
      blocked: state.blocked.has(key),
      hardStop,
      count,
      repeated,
      message: hardStop
        ? `Hard stop: tool ${name} keeps being called with the same arguments (${count + repeated} times). Stop repeating it and report the blocker.`
        : state.blocked.has(key)
          ? `Tool ${name} is blocked for the rest of the turn: the same arguments repeated ${count + repeated} times. Choose another tool, change the arguments, or answer final only when the todo list is complete.`
          : `Tool ${name} has been called ${count + repeated} times with the same arguments. Do not repeat it; use the previous result or change approach.`,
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
  const timedOut = /(timeout|timed out|ETIMEDOUT|\(timeout\/cancel\))/i.test(String(result || ''));
  if (timedOut && (name === 'run_command' || name === 'run_script')) {
    entry.timeouts = (entry.timeouts || 0) + 1;
    state.blocked.add(key);
    return {
      hardStop: false,
      blocked: true,
      timeout: true,
      count: entry.count,
      message: `${name} timed out. The command was hanging and was stopped. Do not repeat it; inspect input/stdin/loops, fix the code, then rerun after the edit.`,
    };
  }
  const hardStop = state.config.failureHardStop && state.config.hardStop && entry.count >= state.config.failureHardStopAfter;
  if (hardStop) state.stops += 1;
  return {
    hardStop,
    count: entry.count,
    message: hardStop
      ? `Hard stop: tool ${name} failed ${entry.count} times with different arguments. Stop trying and report the blocker.`
      : '',
  };
}

// An edit invalidates the previous command result. Let the agent rerun the
// verification command after it changed the code, without letting an unchanged
// hanging command loop forever.
function clearAfterEdit(state) {
  if (!state) return 0;
  let cleared = 0;
  const execPrefix = (key) => key.startsWith('run_command:') || key.startsWith('run_script:');
  const verifyPrefix = (key) => ['web_audit:', 'web_verify:', 'security_scan:', 'browser_screenshot:'].some((prefix) => key.startsWith(prefix));
  for (const key of [...state.calls.keys()]) {
    if (!execPrefix(key) && !verifyPrefix(key)) continue;
    state.calls.delete(key);
    state.repeatSteers.delete(key);
    state.blocked.delete(key);
    state.blockedHits.delete(key);
    cleared += 1;
  }
  for (const key of [...state.blocked]) {
    if (!execPrefix(key) && !verifyPrefix(key)) continue;
    state.blocked.delete(key);
    state.blockedHits.delete(key);
    cleared += 1;
  }
  for (const tool of ['run_command', 'run_script', 'web_audit', 'web_verify', 'security_scan', 'browser_screenshot']) state.failures.delete(tool);
  return cleared;
}

function block(state, name, args) {
  if (!state) return false;
  const key = signature(name, args);
  if (state.blocked.has(key)) return false;
  state.blocked.add(key);
  return true;
}

function previous(state, name, args) {
  return state.results.get(signature(name, args));
}

function stats(state) {
  return {
    repeatSteerAfter: state.config.repeatSteerAfter,
    repeatHardStop: state.config.repeatHardStop,
    repeatHardStopAfter: state.config.repeatHardStopAfter,
    repeatRecoverAfter: state.config.repeatRecoverAfter,
    repeatBlockAfter: state.config.repeatBlockAfter,
    repeatBlockedHardStopAfter: state.config.repeatBlockedHardStopAfter,
    blocked: state.blocked.size,
    failureHardStopAfter: state.config.failureHardStopAfter,
    failureHardStop: state.config.failureHardStop,
    calls: state.calls.size,
    failures: state.failures.size,
    steers: state.steers,
    stops: state.stops,
    elapsedMs: Date.now() - state.startedAt,
  };
}

module.exports = { resolveConfig, create, checkRepeat, recordResult, clearAfterEdit, block, previous, signature, stats, isReadOnly };
