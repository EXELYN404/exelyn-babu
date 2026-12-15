'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const supervisor = require('./supervisor');
const sandbox = require('../sandbox');
const reports = require('./reports');
const triggers = require('./triggers');

function services(options = {}) {
  if (Array.isArray(options.services)) return options.services;
  return Array.isArray(store.getConfig().supervisor?.services) ? store.getConfig().supervisor.services : [];
}

async function repairEnvironment(workspace, options = {}) {
  const root = path.resolve(workspace);
  const packageFile = path.join(root, 'package.json');
  if (!fs.existsSync(packageFile) || fs.existsSync(path.join(root, 'node_modules'))) return { ok: true, skipped: true };
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8')); } catch { return { ok: false, error: 'invalid package.json' }; }
  if (!Object.keys(pkg.dependencies || {}).length && !Object.keys(pkg.devDependencies || {}).length) return { ok: true, skipped: true };
  const command = fs.existsSync(path.join(root, 'package-lock.json')) ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund';
  const result = await sandbox.run(command, { cwd: root, timeout: Number(options.installTimeoutMs) || 10 * 60 * 1000, fullAccess: true });
  return { ok: result.code === 0, command, output: [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-3000) };
}

async function run(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const environment = options.environment === false ? { ok: true, skipped: true } : await repairEnvironment(workspace, options);
  const list = services(options);
  if (!list.length) {
    const repaired = Boolean(environment.command);
    return {
      ok: environment.ok !== false,
      status: repaired ? 'repaired' : 'no-services',
      services: 0,
      environment,
      report: reports.make({
        feature: 'self-healing',
        status: environment.ok === false ? 'failed' : (repaired ? 'success' : 'skipped'),
        summary: repaired ? `Environment repaired: ${environment.command}` : 'No supervised services configured.',
        detail: environment.output || '',
        notify: environment.ok === false || repaired,
      }),
    };
  }
  triggers.emit('self-healing.started', { workspace, key: String(list.length) });
  const report = await supervisor.runSupervisor({
    ...options,
    cwd: workspace,
    services: list,
    config: { ...store.getConfig().supervisor, ...(options.config || {}) },
  });
  triggers.emit(report.status === 'success' ? 'self-healing.done' : 'self-healing.failed', { workspace, key: report.id, status: report.status });
  return { ok: report.status === 'success' && environment.ok !== false, status: report.status, services: list.length, environment, report };
}

module.exports = { services, repairEnvironment, run };
