'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-exec-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_WORKSPACE = dir;
process.env.AI_PROVIDER = '__none__';
process.env.EXELYN_NOTIFY = 'web';

const store = require('../core/autonomous/store');
const tasks = require('../core/autonomous/tasks');
const executors = require('../core/autonomous/executors');

test.before(async () => { await store.init(); });
test.after(() => store.close());

test('executors: merapikan berkas dan rollback mengembalikan posisi', async () => {
  const inbox = path.join(dir, 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  fs.writeFileSync(path.join(inbox, 'a.txt'), 'a');
  fs.writeFileSync(path.join(inbox, 'b.md'), 'b');
  fs.writeFileSync(path.join(inbox, 'c.txt'), 'c');
  const task = tasks.create({ title: 'Rapikan', zone: 'YELLOW', payload: { kind: 'tidy_files', dir: inbox } });
  const result = await executors.execute(task);
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(path.join(inbox, 'txt', 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(inbox, 'md', 'b.md')), true);
  const undone = tasks.rollback(task.id);
  assert.equal(undone.ok, true);
  assert.equal(fs.existsSync(path.join(inbox, 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(inbox, 'txt', 'a.txt')), false);
});

test('executors: edit_file menyimpan snapshot untuk Undo', async () => {
  const file = path.join(dir, 'kode.js');
  fs.writeFileSync(file, 'const a = 1;');
  const task = tasks.create({ title: 'Edit', zone: 'YELLOW', payload: { kind: 'edit_file', path: file, content: 'const a = 2;' } });
  const result = await executors.execute(task);
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 2;');
  tasks.rollback(task.id);
  assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 1;');
});

test('executors: edit_file menolak path di luar workspace', async () => {
  const task = tasks.create({ title: 'Edit', zone: 'YELLOW', payload: { kind: 'edit_file', path: '/etc/passwd', content: 'x' } });
  const result = await executors.execute(task);
  assert.equal(result.ok, false);
});

test('executors: perintah berisiko tidak dijalankan', async () => {
  const task = tasks.create({ title: 'Hapus', zone: 'RED', payload: { kind: 'run_command', command: 'rm -rf /' } });
  const result = await executors.execute(task);
  assert.equal(result.ok, false);
  assert.match(result.summary, /ditahan/i);
});

test('executors: analisis log menghitung error', async () => {
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'app.log'), 'info ok\nerror boom\nwarning slow\nERROR lagi\n');
  const task = tasks.create({ title: 'Log', zone: 'GREEN', payload: { kind: 'analyze_logs', dir: logs } });
  const result = await executors.execute(task);
  assert.equal(result.ok, true);
  assert.match(result.summary, /2 error/);
});
