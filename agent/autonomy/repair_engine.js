'use strict';

const fs = require('fs');
const path = require('path');
const sandbox = require('../sandbox');
const missions = require('./missions');
const missionRunner = require('./mission_runner');
const reports = require('./reports');
const triggers = require('./triggers');

function detectCommand(workspace) {
  const root = path.resolve(workspace || process.cwd());
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (pkg.scripts?.test && !/no test specified/i.test(pkg.scripts.test)) return 'npm test';
  } catch {}
  if (fs.existsSync(path.join(root, 'pytest.ini'))) return 'pytest -q';
  if (fs.existsSync(path.join(root, 'pyproject.toml'))) return 'pytest -q';
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo test';
  if (fs.existsSync(path.join(root, 'go.mod'))) return 'go test ./...';
  if (fs.existsSync(path.join(root, 'Makefile'))) return 'make test';
  return '';
}

async function execute(command, workspace, timeoutMs = 180000) {
  const started = Date.now();
  try {
    const result = await sandbox.run(command, { cwd: workspace, timeout: timeoutMs, fullAccess: true });
    return {
      ok: result.code === 0,
      code: result.code,
      output: [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-8000),
      durationMs: Date.now() - started,
    };
  } catch (error) {
    return { ok: false, code: null, output: String(error.message || error), durationMs: Date.now() - started };
  }
}

async function repair(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const command = String(options.command || options.testCommand || detectCommand(workspace)).trim();
  if (!command) return { ok: false, skipped: true, reason: 'no verification command found' };
  const first = await execute(command, workspace, options.timeoutMs);
  if (first.ok) return { ok: true, status: 'healthy', command, first };
  const second = await execute(command, workspace, options.timeoutMs);
  if (second.ok) {
    return { ok: true, status: 'flaky', command, first, second, note: 'failure did not reproduce; quarantined for review' };
  }
  const mission = missions.create({
    kind: 'repair',
    goal: options.goal || `Repair failing verification command: ${command}`,
    workspace,
    source: options.source || 'repair-engine',
    priority: 90,
    risk: 'medium',
    command,
    maxAttempts: Math.max(2, Number(options.maxAttempts) || 3),
    context: { failure: first.output, command, input: options.input || '' },
  });
  triggers.emit('repair.started', { workspace, key: mission.id, mission: mission.id, command });
  const result = await missionRunner.run(mission, {
    ...options,
    run: options.run,
    workspace,
    autoContinueRounds: options.autoContinueRounds || 5,
    verifyTimeoutMs: options.timeoutMs,
  });
  const after = await execute(command, workspace, options.timeoutMs);
  const report = reports.make({
    feature: 'repair',
    status: after.ok ? 'success' : 'failed',
    summary: after.ok ? `Repair verified: ${command}` : `Repair did not restore: ${command}`,
    detail: [first.output, result.error || ''].filter(Boolean).join('\n\n').slice(0, 5000),
    actions: [after.ok ? 'verification passed' : 'verification still failing'],
    files: result.savedFiles || [],
    tests: { [command]: after.ok ? 'ok' : 'fail' },
    risk: 'medium',
    notify: true,
  });
  triggers.emit(after.ok ? 'repair.done' : 'repair.failed', { workspace, key: mission.id, mission: mission.id, command });
  return { ...result, ok: after.ok, status: after.ok ? 'repaired' : 'failed', command, before: first, after, report };
}

module.exports = { detectCommand, execute, repair };
