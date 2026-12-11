'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_LOOPS_DIR ? path.resolve(process.env.EXELYN_LOOPS_DIR) : path.join(ROOT, 'memory', 'loops');
const timers = new Map();

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function fileFor(sessionId) {
  return path.join(DIR, `${String(sessionId || 'default').replace(/[^A-Za-z0-9_.-]/g, '-')}.json`);
}

function load(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(fileFor(sessionId), 'utf8'));
  } catch {
    return null;
  }
}

function save(loop) {
  ensure();
  fs.writeFileSync(fileFor(loop.sessionId), `${JSON.stringify(loop, null, 2)}\n`, 'utf8');
  return loop;
}

function parseInterval(value, fallback = 300000) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const text = String(value || '').trim().toLowerCase();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(s|sec|detik|m|min|menit|h|jam|hour|hours)?$/);
  if (!match) return fallback;
  const amount = Number(match[1]);
  const unit = match[2] || 'm';
  if (unit.startsWith('s') || unit.startsWith('detik')) return Math.max(1000, amount * 1000);
  if (unit.startsWith('h') || unit.startsWith('jam') || unit.startsWith('hour')) return Math.max(60000, amount * 3600000);
  return Math.max(60000, amount * 60000);
}

function maxTicks() {
  const value = Number(process.env.EXELYN_LOOP_MAX_TICKS);
  return Number.isFinite(value) && value > 0 ? value : 100;
}

function stop(sessionId) {
  const timer = timers.get(sessionId);
  if (timer) clearTimeout(timer);
  timers.delete(sessionId);
  const loop = load(sessionId);
  if (loop) save({ ...loop, status: 'stopped', stoppedAt: new Date().toISOString() });
  return { ok: true };
}

function pause(sessionId) {
  const timer = timers.get(sessionId);
  if (timer) clearTimeout(timer);
  timers.delete(sessionId);
  const loop = load(sessionId);
  if (!loop) return { ok: false, error: 'loop not found' };
  return { ok: true, loop: save({ ...loop, status: 'paused' }) };
}

function resume(sessionId, ctx = {}) {
  const loop = load(sessionId);
  if (!loop) return { ok: false, error: 'loop not found' };
  loop.status = 'active';
  save(loop);
  schedule(loop, ctx);
  return { ok: true, loop };
}

function schedule(loop, ctx = {}) {
  const timer = timers.get(loop.sessionId);
  if (timer) clearTimeout(timer);
  const delay = loop.status === 'active' ? Math.max(1000, Number(loop.nextDelayMs) || loop.intervalMs) : loop.intervalMs;
  const handle = setTimeout(() => tick(loop.sessionId, ctx), delay);
  handle.unref?.();
  timers.set(loop.sessionId, handle);
}

async function tick(sessionId, ctx = {}) {
  const loop = load(sessionId);
  if (!loop || loop.status !== 'active' || loop.running) return;
  loop.running = true;
  loop.lastTickAt = new Date().toISOString();
  save(loop);
  if (ctx.onEvent) ctx.onEvent({ type: 'loop_tick', tick: loop.ticks + 1, prompt: loop.prompt });
  let result;
  try {
    result = await require('../orchestrator').run(loop.prompt, {
      ...ctx,
      autoContinue: false,
      loopTick: true,
      history: Array.isArray(loop.history) ? loop.history : [],
    });
  } catch (err) {
    result = { success: false, error: err.message };
  }
  loop.ticks += 1;
  loop.lastOutput = String(result?.output || result?.error || '').slice(0, 2000);
  loop.history = [
    ...(Array.isArray(loop.history) ? loop.history : []),
    { role: 'user', content: loop.prompt },
    { role: 'assistant', content: String(result?.output || result?.error || '').slice(0, 4000) },
  ].slice(-24);
  loop.running = false;
  if (ctx.onEvent) ctx.onEvent({ type: 'loop_result', tick: loop.ticks, ok: result?.success !== false, output: loop.lastOutput });
  const output = String(result?.output || '');
  if (/\bLOOP_COMPLETE\b/i.test(output)) {
    loop.status = 'done';
    loop.stoppedAt = new Date().toISOString();
    save(loop);
    return;
  }
  if (loop.times && loop.ticks >= loop.times) {
    loop.status = 'done';
    loop.stoppedAt = new Date().toISOString();
    save(loop);
    return;
  }
  if (loop.ticks >= maxTicks()) {
    loop.status = 'paused';
    loop.pausedReason = 'max ticks reached';
    save(loop);
    return;
  }
  if (loop.until) {
    try {
      const verdict = await require('./goals').judge({ text: loop.until, contract: {}, gates: [] }, result || {}, ctx);
      loop.lastVerdict = verdict;
      if (verdict.verdict === 'done') {
        loop.status = 'done';
        loop.stoppedAt = new Date().toISOString();
        save(loop);
        return;
      }
    } catch {}
  }
  if (loop.selfPaced) {
    loop.nextDelayMs = Math.min(15 * 60000, Math.max(60000, (Number(loop.nextDelayMs) || loop.intervalMs) * 2));
  } else {
    loop.nextDelayMs = loop.intervalMs;
  }
  loop.nextAt = new Date(Date.now() + loop.nextDelayMs).toISOString();
  save(loop);
  schedule(loop, ctx);
}

function parseArgs(input) {
  const parts = String(input || '').trim().split(/\s+/).filter(Boolean);
  let interval = '5m';
  if (parts.length && /^\d+(?:\.\d+)?(?:s|m|h|sec|min|menit|jam)?$/i.test(parts[0])) interval = parts.shift();
  const options = { interval, prompt: '', times: 0, until: '', selfPaced: false };
  const prompt = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part === '--times') { options.times = Number(parts[index + 1]) || 0; index += 1; continue; }
    if (part === '--until') { options.until = parts.slice(index + 1).join(' '); break; }
    if (part === '--self-paced') { options.selfPaced = true; continue; }
    if (part === '--forever') { options.times = 0; continue; }
    prompt.push(part);
  }
  options.prompt = prompt.join(' ');
  return options;
}

function start(options = {}, ctx = {}) {
  const sessionId = options.sessionId || ctx.sessionId || 'default';
  stop(sessionId);
  const loop = save({
    id: `loop-${Date.now().toString(36)}`,
    sessionId,
    prompt: String(options.prompt || '').trim(),
    intervalMs: parseInterval(options.interval, 300000),
    nextDelayMs: options.later ? parseInterval(options.later, 60000) : parseInterval(options.interval, 300000),
    times: Number(options.times) || 0,
    until: String(options.until || '').trim(),
    selfPaced: Boolean(options.selfPaced),
    ticks: 0,
    history: [],
    status: 'active',
    createdAt: new Date().toISOString(),
    nextAt: new Date(Date.now() + (options.later ? parseInterval(options.later, 60000) : parseInterval(options.interval, 300000))).toISOString(),
  });
  if (!loop.prompt) return { ok: false, error: 'loop prompt required' };
  schedule(loop, ctx);
  return { ok: true, loop };
}

function status(sessionId) {
  return load(sessionId);
}

function format(loop) {
  if (!loop) return 'Tidak ada loop aktif. Pakai /loop <interval> <prompt>.';
  return [
    `Loop: ${loop.prompt}`,
    `status: ${loop.status} · tick ${loop.ticks}${loop.times ? `/${loop.times}` : ''}`,
    `interval: ${Math.round(loop.intervalMs / 1000)}s${loop.selfPaced ? ' (self-paced)' : ''}`,
    loop.until ? `until: ${loop.until}` : '',
    loop.nextAt ? `next: ${loop.nextAt}` : '',
    loop.lastOutput ? `last: ${loop.lastOutput.slice(0, 500)}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { DIR, fileFor, parseInterval, parseArgs, start, stop, pause, resume, status, format, tick };
