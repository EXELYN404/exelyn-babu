'use strict';

const tools = require('./node/tools');

const DEFINITIONS = [
  {
    name: 'get_portfolio_state',
    toolset: 'trading',
    description: 'Baca saldo, posisi, dan status eksekusi MT5.',
    args: '{}',
    risk: 'read',
    requiresTradingMode: true,
    cache: false,
    run: (args, ctx) => tools.getPortfolioState(args, ctx),
  },
  {
    name: 'analyze_market_structure',
    toolset: 'trading',
    description: 'Analisis MT5 multi-timeframe: tren, indikator, swing, dan rezim.',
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
    description: 'Eksekusi MT5 dengan guardrail SL/TP, spread, dan sizing.',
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
    description: 'Tutup atau ubah SL/TP posisi MT5.',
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
    description: 'Cek koneksi MT5, terminal, dan akun.',
    args: '{}',
    risk: 'read',
    requiresTradingMode: true,
    cache: false,
    run: (args, ctx) => tools.tradingHealth(args, ctx),
  },
  {
    name: 'trading_mode_status',
    toolset: 'trading',
    description: 'Status Mode Trading, API, dan guardrail.',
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
