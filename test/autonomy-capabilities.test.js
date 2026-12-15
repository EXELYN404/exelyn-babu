'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomy-cap-'));
process.env.EXELYN_AUTONOMY_DIR = path.join(dir, 'state');
process.env.EXELYN_AUTONOMY_TEST = '1';

const guard = require('../agent/autonomy/guard');
const repair = require('../agent/autonomy/repair_engine');
const maintenance = require('../agent/autonomy/maintenance_scout');
const committee = require('../agent/autonomy/committee');
const learning = require('../agent/autonomy/learning_loop');
const selfHealing = require('../agent/autonomy/self_healing');
const supervisor = require('../agent/autonomy/supervisor');

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('guard blocks destructive actions and allows safe work', () => {
  const blocked = guard.evaluate({ goal: 'rm -rf /', workspace: dir });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reasons.join(' '), /destructive/);
  const safe = guard.evaluate({ goal: 'fix the parser', workspace: dir, risk: 'low' });
  assert.equal(safe.allowed, true);
  assert.equal(safe.canApply, true);
});

test('repair engine reproduces, fixes, and verifies a failing command', async () => {
  const root = path.join(dir, 'repair');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'check.js'), "const fs=require('fs');process.exit(fs.existsSync('fixed.txt')?0:1);\n");
  let calls = 0;
  const result = await repair.repair({
    workspace: root,
    command: 'node check.js',
    run: async () => {
      calls += 1;
      fs.writeFileSync(path.join(root, 'fixed.txt'), 'yes');
      return { success: true, blocked: false, output: 'fixed', savedFiles: ['fixed.txt'], steps: [] };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'repaired');
  assert.equal(calls, 1);
});

test('maintenance scout discovers TODO work', () => {
  const root = path.join(dir, 'maint');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'app.js'), '// TODO: handle empty input\nmodule.exports = 1;\n');
  const scan = maintenance.scan(root);
  assert.equal(scan.ok, true);
  assert.equal(scan.opportunities.length, 1);
  assert.match(scan.opportunities[0].text, /TODO/);
});

test('committee uses best-of-n and reports its roles', async () => {
  const root = path.join(dir, 'committee');
  fs.mkdirSync(root, { recursive: true });
  let calls = 0;
  const result = await committee.run({
    task: 'fix security auth flow',
    workspace: root,
    attempts: 2,
    runner: async (input, ctx) => {
      calls += 1;
      fs.writeFileSync(path.join(ctx.workspace, 'answer.txt'), 'ok');
      return { success: true, savedFiles: ['answer.txt'], createdFiles: [], steps: [] };
    },
    evaluate: async (workspace) => ({ ok: fs.existsSync(path.join(workspace, 'answer.txt')), code: 0, output: '' }),
  });
  assert.equal(result.success, true);
  assert.equal(calls, 1);
  assert.ok(result.committee.roles.some((item) => item.name === 'security'));
});

test('learning loop records success and failure lessons', () => {
  const ok = learning.record({ id: 'm1', kind: 'mission', goal: 'ship it' }, { ok: true, savedFiles: ['a.js'] });
  const bad = learning.record({ id: 'm2', kind: 'repair', goal: 'fix it' }, { ok: false, error: 'test failed' });
  assert.equal(ok.outcome, 'success');
  assert.equal(bad.outcome, 'failure');
  assert.ok(learning.read().length >= 2);
});

test('supervisor treats a live stale pid as down when its port is closed', async () => {
  const pidFile = path.join(dir, 'stale.pid');
  fs.writeFileSync(pidFile, String(process.pid));
  const checked = await supervisor.check({ name: 'stale', pidFile, port: 59999 });
  assert.equal(checked.pid, process.pid);
  assert.equal(checked.port, false);
  assert.equal(checked.running, false);
});

test('self-healing is a no-op when no services are configured', async () => {
  const result = await selfHealing.run({ workspace: dir, services: [] });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'no-services');
});
