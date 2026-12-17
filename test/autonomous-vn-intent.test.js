'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-vnintent-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_WORKSPACE = dir;
process.env.EXELYN_NOTIFY = 'web';
process.env.AI_PROVIDER = '__none__';

const store = require('../core/autonomous/store');
const chat = require('../core/autonomous/chat');
const pipeline = require('../core/autonomous/vn/pipeline');
const intent = require('../core/autonomous/vn/intent');
const scheduler = require('../core/autonomous/vn/scheduler');

test.before(async () => { await store.init(); });
test.after(() => store.close());

test('intent: mendeteksi permintaan VN langsung', () => {
  const parsed = intent.parse('kirim vn sekarang halo semangat');
  assert.equal(parsed.voice, true);
  assert.equal(parsed.scheduled, false);
  assert.match(parsed.body, /halo semangat/);
});

test('intent: tidak menangkap pembicaraan biasa tentang voice', () => {
  assert.equal(intent.parse('tolong perbaiki fitur voice di aplikasi').voice, false);
  assert.equal(intent.parse('kirim voice halo').voice, true);
});

test('intent: membaca jadwal jam dan menit', () => {
  const now = new Date('2026-12-17T20:00:00');
  const clock = intent.parse('kirim voice note jam 21.30 halo semangat', now);
  assert.equal(clock.scheduled, true);
  assert.equal(clock.at.getHours(), 21);
  assert.equal(clock.at.getMinutes(), 30);
  assert.match(clock.body, /halo semangat/);

  const minutes = intent.parse('kirim vn dalam 2 menit tes suara', now);
  assert.equal(minutes.at.getTime(), now.getTime() + 120_000);

  const minuteOfHour = intent.parse('kirim vn menit ke-45 tes', now);
  assert.equal(minuteOfHour.at.getMinutes(), 45);
});

test('scheduler: menyimpan, mengambil yang jatuh tempo, dan menghapus', () => {
  const at = Date.now() + 10_000;
  const entry = scheduler.schedule({ text: 'tes', at });
  assert.equal(scheduler.list().some((item) => item.id === entry.id), true);
  assert.equal(scheduler.due(at + 1_000).some((item) => item.id === entry.id), true);
  scheduler.remove(entry.id);
  assert.equal(scheduler.list().some((item) => item.id === entry.id), false);
});

test('chat: permintaan VN langsung menghasilkan pesan voice_note', async () => {
  chat.configure({ llm: { chat: async () => ({ content: 'Halo, ini pesan suara.' }) } });
  const original = pipeline.createVoiceNote;
  pipeline.createVoiceNote = async (text) => {
    const vn = { id: 'vn_test', path: '/tmp/vn_test.ogg', durationMs: 1000, waveform: [1], text, mime: 'audio/ogg', bytes: 10 };
    store.saveVn(vn);
    return vn;
  };
  try {
    const result = await chat.handleIntent('kirim vn halo semangat');
    assert.equal(result.handled, true);
    assert.equal(result.message.kind, 'voice_note');
    assert.equal(result.message.vn.id, 'vn_test');
  } finally {
    pipeline.createVoiceNote = original;
  }
});

test('chat: permintaan VN terjadwal membuat jadwal', async () => {
  const result = await chat.handleIntent('kirim vn dalam 5 menit halo nanti');
  assert.equal(result.handled, true);
  assert.ok(result.scheduled);
  assert.ok(result.scheduled.at > Date.now());
  assert.match(result.message.content, /pukul/i);
});
