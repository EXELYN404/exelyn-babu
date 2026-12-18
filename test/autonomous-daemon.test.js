'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-daemon-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_WORKSPACE = dir;
process.env.EXELYN_NOTIFY = 'web';
process.env.AI_PROVIDER = '__none__';
process.env.EXELYN_VN_PROBABILITY = '0';

const autonomy = require('../core/autonomous');

test.before(async () => { await autonomy.init(); });
test.after(() => autonomy.store.close());

test('daemon: event jadwal menghasilkan morning brief dan pesan chat', async () => {
  const result = await autonomy.ingest({ type: 'schedule', label: 'brief' });
  assert.equal(result.ok, true);
  const messages = autonomy.store.listMessages({ limit: 5 });
  assert.ok(messages.some((item) => item.sender === 'AGENT_PROACTIVE'));
  const task = autonomy.store.listTasks({ limit: 5 }).find((item) => item.title === 'brief');
  assert.ok(task);
  assert.equal(task.status, 'COMPLETED');
});

test('daemon: peringatan keamanan ditahan sebagai zona merah', async () => {
  const result = await autonomy.ingest({ type: 'notification', app: 'Bank', title: 'Security alert: login baru', body: 'Ada login mencurigakan' });
  assert.equal(result.pending, true);
  const task = autonomy.store.listTasks({ status: 'PAUSED_APPROVAL', limit: 5 })[0];
  assert.ok(task);
  assert.equal(task.zone, 'RED');
  const message = autonomy.store.listMessages({ limit: 5 }).find((item) => item.taskId === task.id);
  assert.ok(message);
  assert.equal(message.urgency, 'HIGH');
  assert.deepEqual(message.quickActions.map((item) => item.action), ['approve', 'reject']);
});

test('daemon: event yang disaring tidak membuat tugas', async () => {
  const before = autonomy.store.listTasks({ limit: 100 }).length;
  const result = await autonomy.ingest({ type: 'notification', title: 'Kode OTP 998877' });
  assert.equal(result.skipped !== undefined, true);
  assert.equal(autonomy.store.listTasks({ limit: 100 }).length, before);
  const stored = autonomy.store.getState('events:notifications', []);
  assert.equal(stored.some((item) => /998877/.test(`${item.title} ${item.body}`)), false);
});

test('daemon: perubahan file non-log tidak membuat tugas', async () => {
  const before = autonomy.store.listTasks({ limit: 100 }).length;
  const result = await autonomy.ingest({ type: 'file', path: path.join(dir, 'README.md'), title: 'deploy catatan' });
  assert.equal(result.skipped, 'event tidak memiliki aksi otonom');
  assert.equal(autonomy.store.listTasks({ limit: 100 }).length, before);
});

test('daemon: file internal EXELYN tidak memicu obrolan', async () => {
  const before = autonomy.store.listMessages({ limit: 100 }).length;
  const result = await autonomy.ingest({ type: 'file', path: path.join(dir, 'memory', 'sessions', 'a.json'), title: 'deploy catatan' });
  assert.equal(result.skipped !== undefined, true);
  assert.equal(autonomy.store.listMessages({ limit: 100 }).length, before);
});

test('daemon: prioritas notifikasi dipetakan ke urgensi pesan', async () => {
  const result = await autonomy.ingest({ type: 'notification', app: 'Chat', title: 'Undangan rapat', body: 'Rapat dimulai 10 menit lagi', priority: 'HIGH' });
  assert.equal(result.ok, true);
  const task = autonomy.store.listTasks({ limit: 10 }).find((item) => item.title === 'Undangan rapat');
  assert.ok(task);
  const message = autonomy.store.listMessages({ limit: 10 }).find((item) => item.taskId === task.id);
  assert.ok(message);
  assert.equal(message.urgency, 'HIGH');
});
