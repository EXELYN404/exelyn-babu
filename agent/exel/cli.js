'use strict';

const fs = require('fs');
const path = require('path');
const exel = require('./index');

const ROOT = path.resolve(__dirname, '..', '..');
const TOKEN_FILE = process.env.EXELYN_WEB_TOKEN_FILE || path.join(ROOT, 'web', '.token');

function token() {
  if (process.env.EXELYN_WEB_TOKEN) return process.env.EXELYN_WEB_TOKEN;
  try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { return ''; }
}

function base() {
  if (process.env.EXELYN_WEB_BASE) return process.env.EXELYN_WEB_BASE;
  return `http://127.0.0.1:${process.env.EXELYN_WEB_PORT || process.env.PORT || 12001}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function label(task) {
  const state = {
    queued: 'antre',
    running: 'berjalan',
    waiting: 'menunggu',
    done: 'selesai',
    failed: 'gagal',
    stopped: 'dihentikan',
  }[task.status] || task.status;
  return `${task.id}  ${task.title}  · ${state}${task.steps?.length ? ` · ${task.steps.length} langkah` : ''}`;
}

async function follow(id) {
  let seen = 0;
  for (;;) {
    const data = exel.get(id);
    if (!data) {
      console.error(`Tugas ${id} tidak ditemukan.`);
      return 1;
    }
    const task = data.task;
    for (const step of (task.steps || []).slice(seen)) console.log(`  ${step.n}. ${step.text}`);
    seen = (task.steps || []).length;
    if (task.pending) {
      console.log(`\nButuh persetujuan: ${task.pending.description}`);
      console.log(`Setujui: exelyn exel approve ${task.id}`);
      console.log(`Tolak:   exelyn exel reject ${task.id}`);
      return 0;
    }
    if (['done', 'failed', 'stopped'].includes(task.status)) {
      console.log(`\n${task.status.toUpperCase()}${task.result ? `\n${task.result}` : ''}${task.error ? `\n${task.error}` : ''}`);
      return task.status === 'failed' ? 1 : 0;
    }
    await sleep(1000);
  }
}

async function run(argv = []) {
  exel.configure({ base: base(), token: token(), workspace: process.cwd() });
  exel.start();
  const command = argv[0] || 'list';
  const rest = argv.slice(1);
  if (command === 'list') {
    const tasks = exel.list();
    if (!tasks.length) {
      console.log('Belum ada tugas EXEL.');
      return 0;
    }
    for (const task of tasks) console.log(label(task));
    return 0;
  }
  if (command === 'run') {
    const prompt = rest.join(' ').trim();
    if (!prompt) {
      console.error('Usage: exelyn exel run "<tugas>"');
      return 2;
    }
    const task = exel.submit({ prompt });
    console.log(`EXEL ${task.id}: ${task.title}`);
    return follow(task.id);
  }
  if (command === 'show') {
    const data = exel.get(rest[0] || '');
    if (!data) {
      console.error('Tugas tidak ditemukan.');
      return 1;
    }
    console.log(label(data.task));
    for (const step of data.task.steps || []) console.log(`  ${step.n}. ${step.text}`);
    for (const message of data.messages || []) {
      console.log(`${message.role === 'user' ? 'Kamu' : 'EXEL'}: ${message.text}`);
    }
    return 0;
  }
  if (command === 'approve' || command === 'reject') {
    const result = exel.decide(rest[0] || '', command);
    if (!result.ok) {
      console.error(result.error);
      return 1;
    }
    return follow(rest[0]);
  }
  if (command === 'stop') {
    const result = exel.stop(rest[0] || '');
    if (!result.ok) {
      console.error(result.error);
      return 1;
    }
    console.log('Tugas dihentikan.');
    return 0;
  }
  if (command === 'reply') {
    const text = rest.join(' ').trim();
    if (!text) {
      console.error('Usage: exelyn exel reply "<pesan>"');
      return 2;
    }
    const result = exel.reply(text);
    if (!result.ok) {
      console.error(result.error || 'Gagal membalas.');
      return 1;
    }
    if (result.task) console.log(`EXEL ${result.task.id}: ${result.task.title}`);
    if (result.taskId) console.log(`Persetujuan ${result.approved ? 'diberikan' : 'ditolak'} untuk ${result.taskId}.`);
    return 0;
  }
  if (command === 'watch') {
    exel.on((event) => {
      if (event.type === 'step') console.log(`${event.step.n}. ${event.step.text}`);
      else if (event.type === 'task') console.log(`[${event.task.status}] ${event.task.title}`);
      else if (event.type === 'approval') console.log(`Butuh persetujuan: ${event.approval.description}`);
    });
    console.log('Memantau EXEL. Ctrl+C untuk berhenti.');
    await new Promise(() => {});
    return 0;
  }
  console.error('Usage: exelyn exel [list|run|show|approve|reject|stop|reply|watch]');
  return 2;
}

module.exports = { run, follow };
