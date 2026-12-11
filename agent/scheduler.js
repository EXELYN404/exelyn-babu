'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'memory', 'schedule.json');
const running = new Set();
let timer = null;
const cron = require('./cron');
const DEFAULT_TIMEZONE = process.env.EXELYN_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const DAYS = { minggu: 0, sunday: 0, senin: 1, monday: 1, selasa: 2, tuesday: 2, rabu: 3, wednesday: 3, kamis: 4, thursday: 4, jumat: 5, friday: 5, sabtu: 6, saturday: 6 };

function load() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

function save(jobs) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(jobs.slice(-200), null, 2));
}

function parse(text) {
  const raw = String(text || '').toLowerCase().trim();
  const cronText = raw.startsWith('cron:') ? raw.slice(5).trim() : raw;
  if (/^[\w*/,\-?]+(?:\s+[\w*/,\-?]+){4,5}$/.test(cronText)) {
    cron.parse(cronText);
    return { type: 'cron', expression: cronText, timezone: DEFAULT_TIMEZONE };
  }
  const time = raw.match(/(?:pukul|jam|at)?\s*(\d{1,2})[:.](\d{2})/);
  const hour = time ? Number(time[1]) : 9;
  const minute = time ? Number(time[2]) : 0;
  const every = raw.match(/(?:setiap|every)\s+(\d+)\s*(menit|minutes?|jam|hours?)/);
  if (every) {
    const amount = Number(every[1]);
    const unit = every[2].startsWith('jam') || every[2].startsWith('hour') ? 3600000 : 60000;
    return { type: 'interval', everyMs: Math.max(60000, amount * unit) };
  }
  const dayMatch = raw.match(/(?:setiap|every)\s+(minggu|senin|selasa|rabu|kamis|jumat|sabtu|sunday|monday|tuesday|wednesday|thursday|friday|saturday)/);
  if (dayMatch) return { type: 'weekly', day: DAYS[dayMatch[1]], hour, minute };
  return { type: 'daily', hour, minute };
}

function nextRun(schedule, from = Date.now()) {
  if (!schedule) return 0;
  if (schedule.type === 'interval') return from + schedule.everyMs;
  if (schedule.type === 'cron') {
    const value = cron.next(schedule.expression, new Date(from), schedule.timezone || DEFAULT_TIMEZONE);
    return value ? value.getTime() : 0;
  }
  const date = new Date(from);
  if (schedule.type === 'weekly') {
    date.setHours(schedule.hour || 0, schedule.minute || 0, 0, 0);
    let delta = (schedule.day - date.getDay() + 7) % 7;
    if (delta === 0 && date.getTime() <= from) delta = 7;
    date.setDate(date.getDate() + delta);
    return date.getTime();
  }
  date.setHours(schedule.hour || 0, schedule.minute || 0, 0, 0);
  if (date.getTime() <= from) date.setDate(date.getDate() + 1);
  return date.getTime();
}

function add(text, task, options = {}) {
  const schedule = parse(text);
  const timezone = options.timezone || DEFAULT_TIMEZONE;
  if (schedule.type === 'cron') schedule.timezone = timezone;
  const job = {
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    scheduleText: String(text || '').trim(),
    timezone,
    task: String(task || '').trim(),
    schedule,
    channel: options.channel || '',
    enabled: true,
    createdAt: Date.now(),
    nextRun: nextRun(schedule),
  };
  if (!job.task) throw new Error('Task wajib diisi.');
  const jobs = load();
  jobs.push(job);
  save(jobs);
  return job;
}

function list() { return load(); }
function remove(id) {
  const jobs = load();
  const next = jobs.filter((job) => job.id !== id);
  save(next);
  return next.length !== jobs.length;
}
function mark(job, result = null) {
  job.lastRun = Date.now();
  job.nextRun = nextRun(job.schedule, Date.now());
  job.history = Array.isArray(job.history) ? job.history : [];
  job.history.push({
    at: job.lastRun,
    ok: result ? result.success !== false : true,
    output: String(result?.output || result?.error || '').slice(0, 500),
  });
  job.history = job.history.slice(-20);
  save(load().map((item) => item.id === job.id ? job : item));
  return job;
}

function update(id, patch = {}) {
  const jobs = load();
  const job = jobs.find((item) => item.id === id);
  if (!job) return { ok: false, error: 'Jadwal tidak ditemukan.' };
  Object.assign(job, patch);
  if (patch.enabled === true) job.nextRun = nextRun(job.schedule, Date.now());
  save(jobs);
  return { ok: true, job };
}

function pause(id) { return update(id, { enabled: false }); }
function resume(id) { return update(id, { enabled: true }); }
function history(id) {
  const job = load().find((item) => item.id === id);
  return job ? job.history || [] : [];
}

async function runDue(options = {}) {
  const now = Date.now();
  const jobs = load();
  const due = jobs.filter((job) => job.enabled && job.nextRun && job.nextRun <= now && !running.has(job.id));
  for (const job of due) {
    running.add(job.id);
    let result;
    try {
      result = await require('../orchestrator').run(job.task, { stream: false, autoApprove: true, approvalMode: 'auto' });
      const output = result?.output || result?.error || 'Selesai.';
      if (job.channel) {
        try { await require('./channels').send(job.channel, output); } catch {}
      }
      if (options.onResult) options.onResult({ job, result, output });
    } catch (err) {
      result = { success: false, error: err.message };
      if (options.onResult) options.onResult({ job, result, output: err.message });
    } finally {
      running.delete(job.id);
      mark(job, result);
    }
  }
  return due.length;
}

function start(options = {}) {
  if (timer) return timer;
  timer = setInterval(() => runDue(options).catch(() => {}), Math.max(5000, Number(options.intervalMs) || 30000));
  timer.unref?.();
  return timer;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  return { ok: true };
}

function started() {
  return Boolean(timer);
}

module.exports = { FILE, DEFAULT_TIMEZONE, parse, nextRun, add, list, remove, mark, update, pause, resume, history, runDue, start, stop, started };
