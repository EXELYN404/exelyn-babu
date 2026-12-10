'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-approval-'));
process.env.EXELYN_APPROVALS_DIR = dir;
process.env.EXELYN_REMOTE_APPROVAL = '1';
const approvals = require('../agent/remote_approval');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('remote approval is resolved by a CLI or Telegram decision', async () => {
  const waiting = approvals.register({ tool: 'write_file', risk: 'medium', description: 'tulis file' });
  assert.ok(waiting.id);
  assert.equal(approvals.pending().length, 1);
  const resolved = approvals.resolve(waiting.id, 'approve', { by: 'test', always: true });
  assert.equal(resolved.ok, true);
  const decision = await waiting;
  assert.equal(decision.approved, true);
  assert.equal(decision.always, true);
  assert.equal(decision.by, 'test');
  assert.equal(approvals.pending().length, 0);
  assert.match(approvals.format(approvals.read(waiting.id)), /approved/);
});

test('an already resolved approval cannot be resolved twice', async () => {
  const waiting = approvals.register({ tool: 'run_command' });
  approvals.resolve(waiting.id, 'reject');
  const decision = await waiting;
  assert.equal(decision.approved, false);
  assert.equal(approvals.resolve(waiting.id, 'approve').ok, false);
});
