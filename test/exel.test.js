'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.EXELYN_EXEL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exel-test-'));
process.env.EXELYN_EXEL_NOTIFY = 'web';
process.env.EXELYN_EXEL_TICK_MS = '5000';

const store = require('../agent/exel/store');
const notify = require('../agent/exel/notify');
const exel = require('../agent/exel');

function waitFor(check, timeout = 2000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      let value;
      try { value = check(); } catch (error) { clearInterval(timer); reject(error); return; }
      if (value) { clearInterval(timer); resolve(value); return; }
      if (Date.now() - started > timeout) { clearInterval(timer); reject(new Error('timeout')); }
    }, 20);
  });
}

test.beforeEach(() => {
  exel._reset();
});

test.after(() => {
  exel.shutdown();
});

test('store saves and reloads state atomically', () => {
  const state = store.empty();
  state.tasks.push({ id: 'ex_1', status: 'queued', steps: [] });
  store.save(state);
  const loaded = store.load();
  assert.equal(loaded.tasks.length, 1);
  assert.equal(loaded.tasks[0].id, 'ex_1');
});

test('task runs, emits steps, and finishes', async () => {
  exel.setRunner(async ({ onEvent }) => {
    onEvent({ type: 'tool_start', tool: 'read_file' });
    onEvent({ type: 'tool_result', tool: 'read_file' });
    return { success: true, output: 'selesai' };
  });
  exel.start();
  const task = exel.submit({ prompt: 'baca file' });
  const done = await waitFor(() => {
    const data = exel.get(task.id);
    return data.task.status === 'done' ? data : null;
  });
  assert.equal(done.task.result, 'selesai');
  assert.ok(done.task.steps.length >= 2);
});

test('approval pauses the task and resumes on approve', async () => {
  exel.setRunner(async ({ approve }) => {
    const result = await approve({ tool: 'write_file', risk: 'high', description: 'tulis file' });
    return { success: result.approved, output: result.approved ? 'ditulis' : 'ditolak' };
  });
  exel.start();
  const task = exel.submit({ prompt: 'tulis file' });
  const waiting = await waitFor(() => {
    const data = exel.get(task.id);
    return data.task.status === 'waiting' ? data : null;
  });
  assert.equal(waiting.task.pending.description, 'tulis file');
  const approvalMessage = waiting.messages.find((message) => message.kind === 'approval');
  assert.ok(approvalMessage);
  assert.equal(approvalMessage.actions.length, 2);
  const decision = exel.decide(task.id, 'approve');
  assert.equal(decision.ok, true);
  const done = await waitFor(() => {
    const data = exel.get(task.id);
    return data.task.status === 'done' ? data : null;
  });
  assert.equal(done.task.result, 'ditulis');
});

test('reply with ya approves a pending task', async () => {
  exel.setRunner(async ({ approve }) => {
    const result = await approve({ tool: 'run_command', risk: 'high', description: 'hapus file' });
    return { success: result.approved, output: result.approved ? 'ok' : 'no' };
  });
  exel.start();
  const task = exel.submit({ prompt: 'hapus file' });
  const waiting = await waitFor(() => {
    const data = exel.get(task.id);
    return data.task.status === 'waiting' ? data : null;
  });
  const message = waiting.messages.find((item) => item.kind === 'approval');
  const result = exel.reply('ya', { messageId: message.id });
  assert.equal(result.ok, true);
  assert.equal(result.approved, true);
  await waitFor(() => exel.get(task.id).task.status === 'done');
});

test('reject finishes the task without running the action', async () => {
  exel.setRunner(async ({ approve }) => {
    const result = await approve({ tool: 'delete_file', risk: 'high', description: 'hapus' });
    return { success: true, output: result.approved ? 'dihapus' : 'batal' };
  });
  exel.start();
  const task = exel.submit({ prompt: 'hapus' });
  await waitFor(() => exel.get(task.id).task.status === 'waiting');
  exel.decide(task.id, 'reject');
  const done = await waitFor(() => {
    const data = exel.get(task.id);
    return data.task.status === 'done' ? data : null;
  });
  assert.equal(done.task.result, 'batal');
});

test('queue keeps one task running at a time', async () => {
  let active = 0;
  let peak = 0;
  exel.setRunner(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 80));
    active -= 1;
    return { success: true, output: 'ok' };
  });
  exel.start();
  const first = exel.submit({ prompt: 'satu' });
  const second = exel.submit({ prompt: 'dua' });
  await waitFor(() => exel.get(first.id).task.status === 'done' && exel.get(second.id).task.status === 'done');
  assert.equal(peak, 1);
});

test('stop marks a running task stopped', async () => {
  exel.setRunner(() => new Promise(() => {}));
  exel.start();
  const task = exel.submit({ prompt: 'lama' });
  await waitFor(() => exel.get(task.id).task.status === 'running');
  const result = exel.stop(task.id);
  assert.equal(result.ok, true);
  assert.equal(exel.get(task.id).task.status, 'stopped');
});

test('web notifier receives reply and action metadata', async () => {
  const messages = [];
  notify.setBroadcaster((event, payload) => messages.push({ event, payload }));
  exel.configure({ base: 'http://127.0.0.1:1', token: 't' });
  exel.setRunner(async ({ approve }) => {
    await approve({ tool: 'write_file', risk: 'high', description: 'tulis' });
    return { success: true, output: 'ok' };
  });
  exel.start();
  const task = exel.submit({ prompt: 'tulis' });
  await waitFor(() => messages.some((item) => item.payload?.title === 'EXEL butuh persetujuan'));
  const payload = messages.find((item) => item.payload?.title === 'EXEL butuh persetujuan').payload;
  assert.equal(payload.reply, true);
  assert.equal(payload.taskId, task.id);
  assert.equal(payload.actions[0].id, 'approve');
  exel.decide(task.id, 'reject');
});
