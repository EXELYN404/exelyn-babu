'use strict';

const path = require('path');
const { spawn } = require('child_process');
const toolsets = require('../../../agent/toolsets');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PACKAGE_DIR = path.resolve(__dirname, '..');
const TRADING_TOOLS = [
  'get_portfolio_state',
  'analyze_market_structure',
  'execute_managed_order',
  'manage_open_position',
  'trading_health',
  'trading_mode_status',
];

let sessionEnabled = null;
const chatEnabled = new Map();
let apiChild = null;
let apiError = '';

function boolEnv(name, fallback = false) {
  const value = process.env[name];
  if (value == null || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function numberEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

function config() {
  return {
    enabled: isEnabled(),
    host: process.env.MT5_API_HOST || '127.0.0.1',
    port: numberEnv('MT5_API_PORT', 8765),
    magic: numberEnv('MT5_MAGIC', 202699),
    maxRiskPct: numberEnv('MT5_MAX_RISK_PCT', 1.0),
    maxOpenTrades: numberEnv('MT5_MAX_OPEN_TRADES', 3),
    maxSpread: numberEnv('MT5_MAX_SPREAD', 50),
    allowLive: boolEnv('MT5_ALLOW_LIVE_EXECUTION', false),
    executionMode: executionMode(),
    python: process.env.MT5_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    apiRunning: Boolean(apiChild && !apiChild.killed),
    apiError,
  };
}

function isEnabled(ctx = {}) {
  if (ctx && ctx.tradingMode != null) return Boolean(ctx.tradingMode);
  if (ctx && ctx.chatId != null && chatEnabled.has(String(ctx.chatId))) return Boolean(chatEnabled.get(String(ctx.chatId)));
  if (sessionEnabled != null) return sessionEnabled;
  return boolEnv('ENABLE_TRADING_AGENT', false);
}

function executionMode() {
  return boolEnv('MT5_ALLOW_LIVE_EXECUTION', false) ? 'LIVE_EXECUTION' : 'ANALYSIS_ONLY_READ_ONLY';
}

function enable(options = {}) {
  if (options.chatId != null) chatEnabled.set(String(options.chatId), true);
  else sessionEnabled = true;
  return status(options);
}

function disable(options = {}) {
  if (options.chatId != null) chatEnabled.set(String(options.chatId), false);
  else sessionEnabled = false;
  process.env.MT5_ALLOW_LIVE_EXECUTION = 'false';
  return status(options);
}

function setForChat(chatId, enabled) {
  if (chatId == null) return { ok: false, error: 'chatId required' };
  chatEnabled.set(String(chatId), Boolean(enabled));
  if (!enabled) process.env.MT5_ALLOW_LIVE_EXECUTION = 'false';
  return { ok: true, enabled: Boolean(enabled), status: status({ chatId }) };
}

function setExecutionMode(mode, options = {}) {
  const requested = String(mode || '').trim().toLowerCase();
  if (!['analysis', 'live'].includes(requested)) {
    return { ok: false, error: 'Mode harus analysis atau live.' };
  }
  if (requested === 'live' && options.confirm !== true) {
    return {
      ok: false,
      error: 'Konfirmasi eksplisit diperlukan. Jalankan /trading mode live confirm.',
      requiresConfirmation: true,
    };
  }
  process.env.MT5_ALLOW_LIVE_EXECUTION = requested === 'live' ? 'true' : 'false';
  return { ok: true, executionMode: executionMode(), mode: requested };
}

function toolsetsFor(ctx = {}) {
  const base = Array.isArray(ctx.toolsets) ? ctx.toolsets.slice() : toolsets.enabled();
  const enabled = isEnabled(ctx);
  if (enabled) {
    if (!base.includes('trading')) base.push('trading');
    return base;
  }
  return base.filter((name) => name !== 'trading');
}

function toolNames() {
  return TRADING_TOOLS.slice();
}

function systemPrompt() {
  return require('../prompt').TRADING_ENGINE;
}

async function startApi() {
  if (!isEnabled()) return { ok: false, error: 'Trading Agent Mode is off.' };
  if (apiChild && !apiChild.killed) return { ok: true, pid: apiChild.pid, alreadyRunning: true };
  apiError = '';
  const script = path.join(PACKAGE_DIR, 'mt5_api_server.py');
  try {
    apiChild = spawn(config().python, [script], {
      cwd: ROOT,
      env: {
        ...process.env,
        MT5_API_HOST: process.env.MT5_API_HOST || '127.0.0.1',
        MT5_API_PORT: String(process.env.MT5_API_PORT || 8765),
      },
      stdio: 'ignore',
    });
    apiChild.on('error', (err) => { apiError = err.message; });
    apiChild.on('exit', (code) => {
      if (code && code !== 0) apiError = `MT5 API exited with code ${code}`;
      apiChild = null;
    });
    return { ok: true, pid: apiChild.pid, script };
  } catch (err) {
    apiError = err.message;
    apiChild = null;
    return { ok: false, error: `Gagal start MT5 API: ${err.message}` };
  }
}

function stopApi() {
  if (!apiChild) return { ok: true, stopped: false };
  const pid = apiChild.pid;
  try { apiChild.kill('SIGTERM'); } catch {}
  apiChild = null;
  return { ok: true, stopped: true, pid };
}

function status(ctx = {}) {
  const cfg = config();
  return {
    enabled: isEnabled(ctx),
    executionMode: executionMode(),
    apiRunning: Boolean(apiChild && !apiChild.killed),
    apiError,
    host: cfg.host,
    port: cfg.port,
    maxRiskPct: cfg.maxRiskPct,
    maxOpenTrades: cfg.maxOpenTrades,
    maxSpread: cfg.maxSpread,
    allowLive: cfg.allowLive,
    tools: TRADING_TOOLS.slice(),
  };
}

module.exports = {
  TRADING_TOOLS,
  config,
  isEnabled,
  executionMode,
  enable,
  disable,
  setForChat,
  setExecutionMode,
  toolsetsFor,
  toolNames,
  systemPrompt,
  startApi,
  stopApi,
  status,
};
