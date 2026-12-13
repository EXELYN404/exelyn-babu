'use strict';

const { estimateTokens } = require('../utils/context');

function num(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function fromEnv(overrides = {}) {
  return {
    maxTokens: overrides.maxTokens ?? num(process.env.EXELYN_BUDGET_TOKENS),
    maxCost: overrides.maxCost ?? num(process.env.EXELYN_BUDGET_COST),
    maxMs: overrides.maxMs ?? num(process.env.EXELYN_BUDGET_MS),
    maxCommands: overrides.maxCommands ?? num(process.env.EXELYN_BUDGET_COMMANDS),
    maxToolCalls: overrides.maxToolCalls ?? num(process.env.EXELYN_BUDGET_TOOL_CALLS),
    pricePer1k: overrides.pricePer1k ?? num(process.env.EXELYN_PRICE_PER_1K),
  };
}

function create(options = {}) {
  const config = fromEnv(options);
  const startedAt = Date.now();
  const state = {
    maxTokens: config.maxTokens,
    maxCost: config.maxCost,
    maxMs: config.maxMs,
    maxCommands: config.maxCommands,
    maxToolCalls: config.maxToolCalls,
    pricePer1k: config.pricePer1k,
    tokens: 0,
    cost: 0,
    commands: 0,
    toolCalls: 0,
    steps: 0,
    stopped: false,
    reason: '',
    startedAt,
  };

  function stop(reason) {
    if (!state.stopped) {
      state.stopped = true;
      state.reason = String(reason || 'Budget exhausted.');
    }
    return state;
  }

  function check() {
    if (state.stopped) return { ok: false, stopped: true, reason: state.reason, snapshot: snapshot() };
    if (state.maxTokens && state.tokens >= state.maxTokens) stop(`Token budget exhausted (${state.tokens}/${state.maxTokens}).`);
    if (state.maxCost && state.cost >= state.maxCost) stop(`Cost budget exhausted (${state.cost.toFixed(4)}/${state.maxCost}).`);
    if (state.maxMs && Date.now() - state.startedAt >= state.maxMs) stop(`Time budget exhausted (${Date.now() - state.startedAt}/${state.maxMs} ms).`);
    if (state.maxCommands && state.commands >= state.maxCommands) stop(`Command budget exhausted (${state.commands}/${state.maxCommands}).`);
    if (state.maxToolCalls && state.toolCalls >= state.maxToolCalls) stop(`Tool-call budget exhausted (${state.toolCalls}/${state.maxToolCalls}).`);
    return { ok: !state.stopped, stopped: state.stopped, reason: state.reason, snapshot: snapshot() };
  }

  function add(text) {
    const tokens = estimateTokens(text);
    state.tokens += tokens;
    state.cost += (tokens / 1000) * state.pricePer1k;
    check();
    return tokens;
  }

  function tool(name) {
    state.toolCalls += 1;
    if (String(name || '') === 'run_command' || String(name || '') === 'run_script') state.commands += 1;
    check();
    return state.toolCalls;
  }

  function step() {
    state.steps += 1;
    check();
    return state.steps;
  }

  function snapshot() {
    return {
      tokens: state.tokens,
      cost: Number(state.cost.toFixed(6)),
      commands: state.commands,
      toolCalls: state.toolCalls,
      steps: state.steps,
      maxTokens: state.maxTokens,
      maxCost: state.maxCost,
      maxMs: state.maxMs,
      maxCommands: state.maxCommands,
      maxToolCalls: state.maxToolCalls,
      elapsedMs: Date.now() - state.startedAt,
      stopped: state.stopped,
      reason: state.reason,
    };
  }

  function reset() {
    state.tokens = 0;
    state.cost = 0;
    state.commands = 0;
    state.toolCalls = 0;
    state.steps = 0;
    state.stopped = false;
    state.reason = '';
    state.startedAt = Date.now();
    return snapshot();
  }

  return {
    maxTokens: state.maxTokens,
    maxCost: state.maxCost,
    maxMs: state.maxMs,
    maxCommands: state.maxCommands,
    maxToolCalls: state.maxToolCalls,
    pricePer1k: state.pricePer1k,
    get tokens() { return state.tokens; },
    get cost() { return state.cost; },
    get stopped() { return state.stopped; },
    get reason() { return state.reason; },
    add, tool, step, check, snapshot, reset,
  };
}

function status(budget) {
  if (!budget) return { enabled: false };
  return { enabled: true, ...budget.snapshot() };
}

module.exports = { create, fromEnv, status };
