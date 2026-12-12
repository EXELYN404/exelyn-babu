'use strict';

const path = require('path');
const { spawnSync } = require('child_process');
const mode = require('./mode');
const ROOT = path.resolve(__dirname, '..', '..', '..');

function usage() {
  return [
    'Trading Agent:',
    '  /trading status',
    '  /trading on | /trading off',
    '  /trading setup',
    '  /trading mode analysis',
    '  /trading mode live confirm',
    '',
    'Live membutuhkan konfirmasi eksplisit dan MT5_ALLOW_LIVE_EXECUTION=true.',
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
      message: `Trading Agent OFF. Toolset, skill, dan prompt MT5 dilepas dari konteks.${stopped.stopped ? ' API lokal dihentikan.' : ''}`,
      status: mode.status(ctx),
      api: stopped,
    };
  }
  if (action === 'setup') {
    const python = process.env.MT5_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const result = spawnSync(python, ['-m', 'extensions.trading_agent.install_mt5'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 300000,
    });
    const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
    return {
      ok: result.status === 0,
      message: result.status === 0
        ? `Instalasi MT5 selesai.\n${output}`.trim()
        : `Instalasi MT5 gagal (exit ${result.status ?? 'unknown'}).\n${output}`.trim(),
      status: mode.status(ctx),
    };
  }
  if (action === 'mode') {
    const requested = String(parts[1] || '').toLowerCase();
    if (requested === 'live' && !mode.isEnabled(ctx)) {
      return { ok: false, message: 'Aktifkan Mode Trading dulu dengan /trading on.', status: mode.status(ctx) };
    }
    const result = mode.setExecutionMode(requested, { confirm: String(parts[2] || '').toLowerCase() === 'confirm' });
    if (!result.ok) return { ok: false, message: result.error, status: mode.status(ctx), requiresConfirmation: result.requiresConfirmation };
    return {
      ok: true,
      message: `Execution mode: ${result.executionMode}.${result.executionMode === 'LIVE_EXECUTION' ? ' Order live dapat dieksekusi hanya jika seluruh guardrail lulus.' : ' Hanya analisis; eksekusi diblokir.'}`,
      status: mode.status(ctx),
    };
  }
  return { ok: false, message: `Perintah trading tidak dikenal.\n${usage()}`, status: mode.status(ctx) };
}

module.exports = { handle, formatStatus, usage };
