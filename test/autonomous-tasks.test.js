'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tasks-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_WORKSPACE = dir;
process.env.AI_PROVIDER = '__none__';

const store = require('../core/autonomous/store');
const tasks = require('../core/autonomous/tasks');

test.before(async () => { await store.init(); });
test.after(() => store.close());

test('tasks: siklus status dan checkpoint tersimpan', () => {
  const task = tasks.create({ title: 'Uji', zone: 'YELLOW', payload: { kind: 'tidy_files' } });
  assert.equal(task.status, 'PENDING');
  assert.equal(tasks.start(task.id).status, 'RUNNING');
  assert.equal(tasks.pause(task.id, 'izin').status, 'PAUSED_APPROVAL');
  assert.equal(tasks.approve(task.id).status, 'RUNNING');
  assert.equal(tasks.complete(task.id, { ok: true }).status, 'COMPLETED');
  assert.equal(store.getTask(task.id).result.ok, true);
});

test('tasks: rollback memulihkan berkas dari snapshot', () => {
  const file = path.join(dir, 'catatan.txt');
  fs.writeFileSync(file, 'versi awal');
  const task = tasks.create({ title: 'Edit', zone: 'YELLOW', payload: { kind: 'edit_file', path: file } });
  const snapshot = tasks.snapshotFile(task.id, file);
  tasks.recordRollback(task.id, snapshot);
  fs.writeFileSync(file, 'versi baru');
  const result = tasks.rollback(task.id);
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'versi awal');
  assert.equal(store.getTask(task.id).status, 'ROLLED_BACK');
});

test('tasks: rollback menghapus berkas baru', () => {
  const file = path.join(dir, 'baru.txt');
  const task = tasks.create({ title: 'Buat', zone: 'YELLOW', payload: { kind: 'edit_file', path: file } });
  const snapshot = tasks.snapshotFile(task.id, file);
  tasks.recordRollback(task.id, snapshot);
  fs.writeFileSync(file, 'baru');
  tasks.rollback(task.id);
  assert.equal(fs.existsSync(file), false);
});

test('tasks: resumePending memulihkan tugas RUNNING setelah crash', () => {
  const task = tasks.create({ title: 'Lama', zone: 'GREEN', payload: { kind: 'summarize' } });
  tasks.start(task.id);
  const resumed = tasks.resumePending();
  const found = resumed.find((item) => item.id === task.id);
  assert.ok(found);
  assert.equal(found.status, 'PENDING');
  assert.equal(found.attempts, 1);
});

test('tasks: error rate limit dianggap retryable', () => {
  assert.equal(tasks.isRetryable(new Error('429 rate limit exceeded')), true);
  assert.equal(tasks.isRetryable(new Error('socket hang up')), true);
  assert.equal(tasks.isRetryable(new Error('validation failed')), false);
  assert.ok(tasks.retryDelay(2) > 0);
});
