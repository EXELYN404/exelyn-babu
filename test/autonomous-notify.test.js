'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.AI_PROVIDER = '__none__';
process.env.EXELYN_NOTIFY = 'web';

const notify = require('../core/autonomous/notify');
const web = require('../core/autonomous/notify/web');
const windows = require('../core/autonomous/notify/windows');

test('notify: tiga kanal urgensi dipetakan ke importance', () => {
  const channels = notify.channels();
  assert.equal(channels.LOW.sound, false);
  assert.equal(channels.MEDIUM.sound, true);
  assert.equal(channels.HIGH.headsUp, true);
  assert.equal(channels.HIGH.importance, 'high');
});

test('notify: adapter web mengirim ke broadcaster', async () => {
  const events = [];
  web.setBroadcaster((type, payload) => events.push({ type, payload }));
  const result = await notify.send({ title: 'Halo', body: 'tes', urgency: 'MEDIUM' }, { base: 'http://127.0.0.1:1', token: 'x' });
  assert.equal(result.ok, true);
  assert.ok(result.results.some((item) => item.adapter === 'web' && item.ok));
  assert.equal(events[0].type, 'notify');
  assert.equal(events[0].payload.urgency, 'MEDIUM');
});

test('notify: toast Windows memuat inline reply dan tombol aksi', () => {
  const script = windows.buildScript({
    id: 'm1',
    title: 'EXELYN',
    body: 'Butuh izin',
    urgency: 'HIGH',
    reply: true,
    actions: [{ id: 'approve', label: 'Setuju', action: 'approve', taskId: 't1' }, { id: 'reject', label: 'Tolak', action: 'reject', taskId: 't1' }],
  }, { base: 'http://127.0.0.1:12001', token: 'tok' });
  assert.match(script, /input id="reply"/);
  assert.match(script, /arguments="action:approve:t1"/);
  assert.match(script, /api\/autonomous\/reply/);
  assert.match(script, /ToastNotificationManager/);
});
