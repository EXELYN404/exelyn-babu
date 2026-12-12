'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../extensions/trading_agent');
const mode = extension.mode;
const tools = require('../agent/modern_tools');
const capabilities = require('../agent/capabilities');
const skills = require('../agent/skills');
const toolsets = require('../agent/toolsets');
const command = extension.command;

function resetMode() {
  mode.disable();
  delete process.env.ENABLE_TRADING_AGENT;
  process.env.MT5_ALLOW_LIVE_EXECUTION = 'false';
}

test('trading mode is off by default and can be toggled per context', () => {
  resetMode();
  assert.equal(mode.isEnabled({}), false);
  assert.equal(mode.isEnabled({ tradingMode: true }), true);
  assert.equal(mode.isEnabled({ tradingMode: false }), false);
  assert.equal(mode.isEnabled({ chatId: '42' }), false);
  mode.setForChat('42', true);
  assert.equal(mode.isEnabled({ chatId: '42' }), true);
  mode.setForChat('42', false);
  assert.equal(mode.isEnabled({ chatId: '42' }), false);
  resetMode();
});

test('trading toolset is never enabled when the mode is off', () => {
  resetMode();
  const off = mode.toolsetsFor({ tradingMode: false });
  assert.equal(off.includes('trading'), false);
  const on = mode.toolsetsFor({ tradingMode: true });
  assert.equal(on.includes('trading'), true);
  resetMode();
});

test('trading tools are hidden and blocked when the mode is off', async () => {
  resetMode();
  const offDescription = tools.describe(null, { tradingMode: false });
  assert.equal(offDescription.includes('get_portfolio_state'), false);
  await assert.rejects(
    () => tools.execute('trading_mode_status', {}, { tradingMode: false, toolsets: ['trading'] }),
    /tidak diizinkan/
  );
  const onDescription = tools.describe(null, { tradingMode: true, toolsets: mode.toolsetsFor({ tradingMode: true }) });
  assert.equal(onDescription.includes('get_portfolio_state'), true);
  const status = JSON.parse(await tools.execute('trading_mode_status', {}, { tradingMode: true, toolsets: mode.toolsetsFor({ tradingMode: true }) }));
  assert.equal(status.enabled, true);
  resetMode();
});

test('trading skill and capability are hidden without the toolset', () => {
  resetMode();
  const offSkills = skills.promptBlock('trading XAUUSD MT5', { availableToolsets: toolsets.enabled({ tradingMode: false }) });
  assert.equal(offSkills.includes('mt5-quantitative-analyst'), false);
  const onSkills = skills.promptBlock('trading XAUUSD MT5', { availableToolsets: mode.toolsetsFor({ tradingMode: true }) });
  assert.equal(onSkills.includes('mt5-quantitative-analyst'), true);
  const offSelection = capabilities.select('analisis XAUUSD', { tradingMode: false });
  assert.equal(offSelection.tools.includes('analyze_market_structure'), false);
  const onSelection = capabilities.select('analisis XAUUSD', { tradingMode: true, profile: 'trading', toolsets: mode.toolsetsFor({ tradingMode: true }) });
  assert.equal(onSelection.tools.includes('analyze_market_structure'), true);
  resetMode();
});

test('live execution requires explicit confirmation and an active mode', async () => {
  resetMode();
  const inactive = await command.handle('mode live confirm', {});
  assert.equal(inactive.ok, false);
  mode.enable();
  const blocked = mode.setExecutionMode('live', { confirm: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.requiresConfirmation, true);
  const live = mode.setExecutionMode('live', { confirm: true });
  assert.equal(live.ok, true);
  assert.equal(live.executionMode, 'LIVE_EXECUTION');
  const analysis = mode.setExecutionMode('analysis');
  assert.equal(analysis.ok, true);
  assert.equal(analysis.executionMode, 'ANALYSIS_ONLY_READ_ONLY');
  resetMode();
});
