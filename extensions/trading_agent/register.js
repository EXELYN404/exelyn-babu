'use strict';

const tools = require('./node/tools');

const DEFINITIONS = [
  {
    name: 'get_portfolio_state',
    toolset: 'trading',
    description: 'Read MT5 balance, positions, and execution status.',
    args: '{}',
    risk: 'read',
    requiresTradingMode: true,
    cache: false,
    run: (args, ctx) => tools.getPortfolioState(args, ctx),
  },
  {
    name: 'analyze_market_structure',
    toolset: 'trading',
    description: 'Multi-timeframe MT5 analysis: trend, indicators, swing, and regime.',
    args: '{"symbol":"XAUUSD","timeframes":["H4","H1","M15"]}',
    risk: 'read',
    requiresTradingMode: true,
    requiredArgs: ['symbol'],
    cache: false,
    run: (args, ctx) => tools.analyzeMarketStructure(args, ctx),
  },
  {
    name: 'execute_managed_order',
    toolset: 'trading',
    description: 'Execute MT5 with SL/TP, spread, and sizing guardrails.',
    args: '{"symbol":"XAUUSD","action":"BUY","sl_price":0,"tp_price":0,"risk_percent":1,"rationale":"..."}',
    risk: 'exec',
    approval: true,
    requiresTradingMode: true,
    requiredArgs: ['symbol', 'action', 'sl_price', 'tp_price'],
    cache: false,
    run: (args, ctx) => tools.executeManagedOrder(args, ctx),
  },
  {
    name: 'manage_open_position',
    toolset: 'trading',
    description: 'Close or change the SL/TP of an MT5 position.',
    args: '{"ticket":123,"action":"MODIFY","new_sl":0,"new_tp":0}',
    risk: 'exec',
    approval: true,
    requiresTradingMode: true,
    requiredArgs: ['ticket', 'action'],
    cache: false,
    run: (args, ctx) => tools.manageOpenPosition(args, ctx),
  },
  {
    name: 'trading_health',
    toolset: 'trading',
    description: 'Check MT5 connectivity, terminal, and account.',
    args: '{}',
    risk: 'read',
    requiresTradingMode: true,
    cache: false,
    run: (args, ctx) => tools.tradingHealth(args, ctx),
  },
  {
    name: 'trading_mode_status',
    toolset: 'trading',
    description: 'Trading Mode, API, and guardrail status.',
    args: '{}',
    risk: 'read',
    requiresTradingMode: true,
    cache: false,
    run: (args, ctx) => tools.tradingModeStatus(args, ctx),
  },
];

function register() {
  return require('../../agent/modern_tools').registerExtension('trading_agent', DEFINITIONS);
}

function unregister() {
  return require('../../agent/modern_tools').unregisterExtension('trading_agent');
}

module.exports = { DEFINITIONS, register, unregister };
