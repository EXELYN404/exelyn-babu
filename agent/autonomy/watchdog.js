'use strict';

const fs = require('fs');
const path = require('path');
const runner = require('./runner');
const rules = require('./rules');
const reports = require('./reports');
const store = require('./store');

function packageScripts(cwd) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    return pkg.scripts || {};
  } catch {
    return {};
  }
}

function git(cwd, args, timeoutMs = 10000) {
  return runner.run('git', args, { cwd, timeoutMs, maxOutput: 100000 });
}

async function changedFiles(cwd) {
  const inside = await git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok) return { git: false, files: [], clean: false };
  const status = await git(cwd, ['status', '--porcelain']);
  const files = status.stdout
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  return { git: true, files, clean: files.length === 0 };
}

async function runWatchdog(options = {}) {
  const started = Date.now();
  const cwd = path.resolve(options.cwd || store.ROOT);
  const config = { ...store.getConfig().watchdog, ...(options.config || {}) };
  const scripts = packageScripts(cwd);
  const requested = Array.isArray(options.commands) ? options.commands : config.commands;
  const commands = requested.filter((name) => scripts[name]);
  const changes = await changedFiles(cwd);

  if (!options.force && changes.git && changes.clean) {
    return reports.make({
      feature: 'watchdog',
      status: 'skipped',
      summary: 'Tidak ada perubahan git; watchdog tidak menjalankan test.',
      files: [],
      durationMs: Date.now() - started,
    });
  }

  if (!commands.length) {
    return reports.make({
      feature: 'watchdog',
      status: 'skipped',
      summary: 'Tidak ada script package.json yang cocok untuk watchdog.',
      detail: `Script tersedia: ${Object.keys(scripts).join(', ') || '(kosong)'}`,
      files: changes.files,
      durationMs: Date.now() - started,
    });
  }

  const results = [];
  const actions = [];
  let repairs = 0;
  for (const name of commands) {
    const result = await runner.npm(['run', name, '--silent'], { cwd, timeoutMs: Number(config.timeoutMs) || 180000 });
    const entry = { name, ...result };
    results.push(entry);
    if (result.ok) continue;

    const classified = rules.classify(result);
    entry.kind = classified.kind;
    entry.summary = classified.summary;
    if (repairs < Number(config.maxRepairs || 0) && rules.isSafeRepair(classified.kind, config)) {
      const repair = rules.repairCommand(classified.repair || classified.kind);
      if (repair) {
        repairs += 1;
        const snapshots = runner.snapshot([path.join(cwd, 'package.json'), path.join(cwd, 'package-lock.json')], `watchdog repair: ${repair.label}`);
        const fixed = await runner.run(repair.command, repair.args, { cwd, timeoutMs: 180000 });
        actions.push(`${repair.label}: ${fixed.ok ? 'berhasil' : 'gagal'}`);
        if (!fixed.ok) runner.restore(snapshots);
        const retry = await runner.npm(['run', name, '--silent'], { cwd, timeoutMs: Number(config.timeoutMs) || 180000 });
        results.push({ name: `${name} (retry)`, ...retry, repaired: fixed.ok });
        entry.retry = retry;
      }
    }
  }

  const failed = results.filter((item) => !item.ok && !item.retry?.ok);
  const status = failed.length ? 'failed' : 'success';
  const summary = failed.length
    ? `${failed.length} pemeriksaan gagal: ${failed.map((item) => item.name).join(', ')}`
    : `Semua ${commands.length} pemeriksaan lolos${actions.length ? ` setelah ${actions.length} repair` : ''}.`;
  return reports.make({
    feature: 'watchdog',
    status,
    summary,
    detail: results.map((item) => `${item.ok ? 'OK' : 'FAIL'} ${item.name}${item.kind ? ` [${item.kind}]` : ''} (${item.durationMs}ms)`).join('\n'),
    actions,
    files: changes.files,
    tests: Object.fromEntries(results.map((item) => [item.name, item.ok ? 'ok' : 'fail'])),
    error: failed.length ? failed.map((item) => item.summary || item.stderr || item.stdout).join('\n').slice(0, 2000) : '',
    durationMs: Date.now() - started,
    risk: 'low',
    notify: failed.length > 0 || actions.length > 0,
  });
}

module.exports = { runWatchdog, changedFiles, packageScripts };
