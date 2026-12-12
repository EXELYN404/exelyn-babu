'use strict';

const path = require('path');
const { spawnSync } = require('child_process');
const mode = require('./mode');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PACKAGE_DIR = path.resolve(__dirname, '..');
const BRIDGE = path.join(PACKAGE_DIR, 'mt5_bridge.py');

function bridgeError(message, extra = {}) {
  return JSON.stringify({ ok: false, status: 'BRIDGE_ERROR', error: message, ...extra }, null, 2);
}

function runBridge(command, payload = {}, ctx = {}, options = {}) {
  if (!mode.isEnabled(ctx)) {
    return JSON.stringify({
      ok: false,
      status: 'TRADING_MODE_OFF',
      error: 'Trading Agent Mode is off. Enable it with /trading on or --agent trading.',
    }, null, 2);
  }
  const cfg = mode.config();
  const result = spawnSync(cfg.python, [BRIDGE, command, '--json', '--payload', JSON.stringify(payload || {})], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: Math.max(5000, Number(options.timeout) || 60000),
    maxBuffer: 2 * 1024 * 1024,
    env: {
      ...process.env,
      MT5_API_HOST: process.env.MT5_API_HOST || '127.0.0.1',
      MT5_API_PORT: String(process.env.MT5_API_PORT || 8765),
    },
  });
  if (result.error) {
    return bridgeError(`Cannot run ${cfg.python} mt5_bridge.py: ${result.error.message}. Install extensions/trading_agent/requirements-mt5.txt on the MT5 Windows host.`);
  }
  const stdout = String(result.stdout || '').trim();
  const stderr = String(result.stderr || '').trim();
  if (stdout) {
    try {
      const parsed = JSON.parse(stdout);
      if (parsed && typeof parsed === 'object') return JSON.stringify(parsed, null, 2);
    } catch {
      return bridgeError(`Bridge returned non-JSON output: ${stdout.slice(0, 1000)}`);
    }
  }
  return bridgeError(stderr || `Bridge exited with code ${result.status}.`);
}

function getPortfolioState() {
  const ctx = arguments[1] || {};
  return runBridge('portfolio', {}, ctx);
}

function analyzeMarketStructure(args = {}, ctx = {}) {
  const symbol = String(args.symbol || '').trim();
  if (!symbol) throw new Error('symbol is required.');
  const timeframes = Array.isArray(args.timeframes) && args.timeframes.length
    ? args.timeframes.map(String)
    : ['H4', 'H1', 'M15'];
  return runBridge('analyze', { symbol, timeframes }, ctx, { timeout: 90000 });
}

function executeManagedOrder(args = {}, ctx = {}) {
  if (!mode.isEnabled(ctx)) {
    return JSON.stringify({ ok: false, status: 'TRADING_MODE_OFF', error: 'Trading Agent Mode is off.' }, null, 2);
  }
  if (mode.executionMode() !== 'LIVE_EXECUTION') {
    return JSON.stringify({
      ok: false,
      status: 'BLOCKED_READ_ONLY_MODE',
      error: 'MT5_ALLOW_LIVE_EXECUTION=false. Present the trade plan as analysis; do not execute.',
      execution_mode: mode.executionMode(),
    }, null, 2);
  }
  return runBridge('execute', {
    symbol: String(args.symbol || '').trim(),
    action: String(args.action || '').trim().toUpperCase(),
    sl_price: Number(args.sl_price),
    tp_price: Number(args.tp_price),
    risk_percent: Number(args.risk_percent || 1.0),
    rationale: String(args.rationale || ''),
  }, ctx, { timeout: 90000 });
}

function manageOpenPosition(args = {}, ctx = {}) {
  if (!mode.isEnabled(ctx)) {
    return JSON.stringify({ ok: false, status: 'TRADING_MODE_OFF', error: 'Trading Agent Mode is off.' }, null, 2);
  }
  if (mode.executionMode() !== 'LIVE_EXECUTION') {
    return JSON.stringify({
      ok: false,
      status: 'BLOCKED_READ_ONLY_MODE',
      error: 'MT5_ALLOW_LIVE_EXECUTION=false. Position management is read-only.',
      execution_mode: mode.executionMode(),
    }, null, 2);
  }
  return runBridge('manage', {
    ticket: Number(args.ticket),
    action: String(args.action || '').trim().toUpperCase(),
    new_sl: Number(args.new_sl || 0),
    new_tp: Number(args.new_tp || 0),
  }, ctx, { timeout: 90000 });
}

function tradingHealth() {
  const ctx = arguments[1] || {};
  return runBridge('health', {}, ctx);
}

function tradingModeStatus() {
  const ctx = arguments[1] || {};
  return JSON.stringify(mode.status(ctx), null, 2);
}

module.exports = {
  getPortfolioState,
  analyzeMarketStructure,
  executeManagedOrder,
  manageOpenPosition,
  tradingHealth,
  tradingModeStatus,
};
