'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-chat-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_WORKSPACE = dir;
process.env.EXELYN_NOTIFY = 'web';
process.env.AI_PROVIDER = '__none__';

const store = require('../core/autonomous/store');
const chat = require('../core/autonomous/chat');
const tasks = require('../core/autonomous/tasks');

const broadcasts = [];
const mirrored = [];
let executed = null;

test.before(async () => {
  await store.init();
  chat.configure({
    broadcast: (type, payload) => broadcasts.push({ type, payload }),
    mirror: (message) => { mirrored.push(message); return 'sess-1'; },
    llm: { chat: async () => ({ content: 'Baik, aku bantu.' }) },
    executeTask: async (task) => { executed = task.id; return { ok: true }; },
  });
});

test.after(() => store.close());

test('chat: pesan agen proaktif tersimpan dengan metadata zona dan urgensi', async () => {
  const task = tasks.create({ title: 'Rapikan', zone: 'YELLOW', payload: { kind: 'tidy_files' } });
  const message = await chat.agent({ text: 'Sudah kurapikan.', zone: 'YELLOW', urgency: 'MEDIUM', taskId: task.id });
  assert.equal(message.sender, 'AGENT_PROACTIVE');
  assert.equal(message.zone, 'YELLOW');
  assert.equal(message.urgency, 'MEDIUM');
  assert.deepEqual(message.quickActions.map((item) => item.action), ['undo']);
  assert.equal(message.sessionId, 'sess-1');
  assert.ok(broadcasts.some((item) => item.type === 'chat' && item.payload.id === message.id));
  assert.ok(mirrored.some((item) => item.id === message.id));
});

test('chat: pesan pengguna dari notifikasi masuk ke database', async () => {
  const message = await chat.user({ text: 'tolong lanjutkan', source: 'notification' });
  assert.equal(message.sender, 'USER');
  assert.equal(message.meta.source, 'notification');
});

test('chat: balasan pengguna diproses LLM dan dibalas agen', async () => {
  const result = await chat.replyToMessage('gimana progresnya?');
  assert.equal(result.ok, true);
  assert.equal(result.answer, 'Baik, aku bantu.');
  const list = store.listMessages({ limit: 10 });
  assert.ok(list.some((item) => item.sender === 'USER' && item.content.includes('progres')));
  assert.ok(list.some((item) => item.sender === 'AGENT_PROACTIVE' && item.content === 'Baik, aku bantu.'));
});

test('chat: quick action undo memulihkan berkas dan mengirim konfirmasi', async () => {
  const file = path.join(dir, 'draft.txt');
  fs.writeFileSync(file, 'asli');
  const task = tasks.create({ title: 'Edit', zone: 'YELLOW', payload: { kind: 'edit_file', path: file } });
  tasks.recordRollback(task.id, tasks.snapshotFile(task.id, file));
  fs.writeFileSync(file, 'ubah');
  const result = await chat.quickAction('undo', task.id);
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'asli');
  const last = store.listMessages({ limit: 1 })[0];
  assert.match(last.content, /kubatalkan/i);
});

test('chat: balasan setuju pada tugas zona merah mengeksekusi tugas', async () => {
  const task = tasks.create({ title: 'Kirim email', zone: 'RED', payload: { kind: 'send_external' } });
  tasks.pause(task.id, 'menunggu');
  const source = await chat.agent({ text: 'Boleh kukirim?', zone: 'RED', urgency: 'HIGH', taskId: task.id, notify: false });
  const result = await chat.replyToMessage('ya setuju', { messageId: source.id });
  assert.equal(result.approved, true);
  assert.equal(executed, task.id);
  assert.equal(store.getTask(task.id).status, 'RUNNING');
});
