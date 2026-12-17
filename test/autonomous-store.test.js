'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-store-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.AI_PROVIDER = '__none__';

const store = require('../core/autonomous/store');

test('store: pesan, tugas, vn, outbox, perangkat tersimpan di SQLite', async () => {
  await store.init();
  const message = store.insertMessage({ sender: 'AGENT_PROACTIVE', content: 'halo', urgency: 'MEDIUM', zone: 'GREEN', quickActions: [{ id: 'undo', action: 'undo', taskId: 't1' }] });
  assert.ok(message.id.startsWith('msg_'));
  const list = store.listMessages({ limit: 5 });
  assert.equal(list.length, 1);
  assert.equal(list[0].quickActions[0].action, 'undo');

  const task = store.saveTask({ id: 'task_x', title: 'Uji', zone: 'YELLOW', status: 'PENDING', steps: ['a'], payload: { kind: 'tidy_files' } });
  assert.equal(store.getTask(task.id).payload.kind, 'tidy_files');

  store.saveVn({ id: 'vn_x', path: '/tmp/x.ogg', durationMs: 1200, waveform: [0.1, 0.2], bytes: 10, text: 'halo' });
  assert.deepEqual(store.getVn('vn_x').waveform, [0.1, 0.2]);

  const queued = store.enqueue('chat', { id: 'm1' }, 'device-a');
  assert.equal(store.pendingOutbox().length, 1);
  store.markOutboxSent(queued.id);
  assert.equal(store.pendingOutbox().length, 0);

  store.upsertDevice({ id: 'dev-a', name: 'A', platform: 'linux', caps: ['cli'] });
  assert.equal(store.listDevices()[0].caps[0], 'cli');

  store.setMessageSession(message.id, 'sess-1');
  assert.equal(store.getMessage(message.id).sessionId, 'sess-1');

  store.flush();
  const file = path.join(dir, 'exelyn.db');
  assert.ok(fs.statSync(file).size > 0);
});

test('store: data bertahan setelah dibuka ulang', async () => {
  store.close();
  await store.init();
  assert.equal(store.listMessages({ limit: 5 }).length, 1);
  assert.ok(store.getTask('task_x'));
  store.close();
});
