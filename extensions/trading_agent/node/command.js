'use strict';

const mode = require('./mode');

function usage() {
  return [
    'Trading Agent:',
    '  /trading status',
    '  /trading on | /trading off',
    '  /trading setup [ai|local]',
    '  /trading mode analysis',
    '  /trading mode live confirm',
    '',
    'Live mode requires explicit confirmation and MT5_ALLOW_LIVE_EXECUTION=true.',
  ].join('\n');
}

function formatStatus(status) {
  return [
    `Trading Agent: ${status.enabled ? 'ON' : 'OFF'}`,
    `Execution: ${status.executionMode}`,
    `API lokal: ${status.apiRunning ? `running (${status.host}:${status.port})` : 'stopped'}${status.apiError ? ` · ${status.apiError}` : ''}`,
    `Guardrail: max risk ${status.maxRiskPct}% · max posisi ${status.maxOpenTrades} · max spread ${status.maxSpread} poin`,
    `Tools: ${status.tools.join(', ')}`,
  ].join('\n');
}

async function handle(text, ctx = {}) {
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean);
  const action = String(parts[0] || 'status').toLowerCase();
  if (action === 'help') return { ok: true, message: usage(), status: mode.status(ctx) };
  if (action === 'status') return { ok: true, message: formatStatus(mode.status(ctx)), status: mode.status(ctx) };
  if (action === 'on') {
    const status = mode.enable(ctx);
    let api = null;
    if (ctx.chatId == null && String(process.env.EXELYN_TRADING_AUTOSTART_API || '1') !== '0') {
      api = await mode.startApi();
    }
    return {
      ok: true,
      message: `Trading Agent ON.\n${formatStatus(status)}${api && !api.ok ? `\nAPI: ${api.error}` : ''}`,
      status: mode.status(ctx),
      api,
    };
  }
  if (action === 'off') {
    mode.disable(ctx);
    const stopped = ctx.chatId == null ? mode.stopApi() : { stopped: false };
    return {
      ok: true,
      message: `Trading Agent OFF. Toolset, skill, and MT5 prompt were removed from context.${stopped.stopped ? ' Local API stopped.' : ''}`,
      status: mode.status(ctx),
      api: stopped,
    };
  }
  if (action === 'setup') {
    return {
      ok: true,
      message: 'Interactive setup is available in the TUI with /trading setup, or from the terminal with exelyn-babu --setup-trading. Choose Trading AI or Trading Local in the wizard.',
      status: mode.status(ctx),
    };
  }
  if (action === 'mode') {
    const requested = String(parts[1] || '').toLowerCase();
    if (requested === 'live' && !mode.isEnabled(ctx)) {
      return { ok: false, message: 'Enable Trading Mode first with /trading on.', status: mode.status(ctx) };
    }
    const result = mode.setExecutionMode(requested, { confirm: String(parts[2] || '').toLowerCase() === 'confirm' });
    if (!result.ok) return { ok: false, message: result.error, status: mode.status(ctx), requiresConfirmation: result.requiresConfirmation };
    return {
      ok: true,
      message: `Execution mode: ${result.executionMode}.${result.executionMode === 'LIVE_EXECUTION' ? ' Live orders can execute only when every guardrail passes.' : ' Analysis only; execution is blocked.'}`,
      status: mode.status(ctx),
    };
  }
  return { ok: false, message: `Unknown trading command.\n${usage()}`, status: mode.status(ctx) };
}

module.exports = { handle, formatStatus, usage };
