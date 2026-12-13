'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIRS = [
  path.join(ROOT, '.exelyn', 'hooks'),
  path.join(os.homedir(), '.exelyn', 'hooks'),
  process.env.EXELYN_HOOKS_DIR ? path.resolve(process.env.EXELYN_HOOKS_DIR) : '',
].filter(Boolean);
const EXTRA_DIRS = new Set();
const REGISTERED = new Map();

const EVENTS = ['pre_turn', 'post_turn', 'pre_tool_use', 'post_tool_use', 'pre_compact', 'post_compact', 'session_start', 'session_end', 'stop'];
let cache = null;
let cacheKey = '';
let cacheAt = 0;
const CACHE_TTL = Math.max(1000, Number(process.env.EXELYN_HOOKS_TTL_MS) || 5000);

function reset() {
  cache = null;
  cacheKey = '';
  cacheAt = 0;
}

function registerDir(dir) {
  if (!dir) return false;
  const resolved = path.resolve(String(dir));
  EXTRA_DIRS.add(resolved);
  reset();
  return true;
}

function unregisterDir(dir) {
  const removed = EXTRA_DIRS.delete(path.resolve(String(dir)));
  if (removed) reset();
  return removed;
}

function register(hook = {}) {
  const normalized = normalize(`plugin:${hook.name || 'hook'}`, hook);
  if (!normalized) return false;
  REGISTERED.set(normalized.name, normalized);
  reset();
  return true;
}

function unregister(name) {
  const removed = REGISTERED.delete(String(name || ''));
  if (removed) reset();
  return removed;
}

function enabled() {
  return process.env.EXELYN_HOOKS !== '0';
}

function fingerprint() {
  const dirs = [...DIRS, ...EXTRA_DIRS];
  const registered = [...REGISTERED.entries()].map(([name, hook]) => `${name}:${hook.events.join(',')}:${hook.command}`).join(';');
  return `${dirs.map((dir) => {
    try {
      return fs.readdirSync(dir).map((name) => `${name}:${fs.statSync(path.join(dir, name)).mtimeMs}`).sort().join(',');
    } catch {
      return '';
    }
  }).join('|')}|${registered}`;
}

function normalize(file, value) {
  if (!value || typeof value !== 'object') return null;
  const events = value.events || value.event || [];
  const list = Array.isArray(events) ? events : [events];
  if (!list.length) return null;
  return {
    name: value.name || path.basename(file, path.extname(file)),
    file,
    events: list.map(String),
    matcher: value.matcher ? new RegExp(String(value.matcher)) : null,
    timeout: Math.max(200, Math.min(30000, Number(value.timeout) || 5000)),
    command: value.command || '',
    handler: typeof value.handler === 'function' ? value.handler : typeof value.run === 'function' ? value.run : null,
    module: value,
  };
}

function load() {
  if (!enabled()) return [];
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_TTL) return cache;
  const key = fingerprint();
  if (cache && key === cacheKey) {
    cacheAt = now;
    return cache;
  }
  const hooks = [...REGISTERED.values()];
  for (const dir of [...DIRS, ...EXTRA_DIRS]) {
    let files;
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const file of files) {
      const full = path.join(dir, file);
      try {
        if (file.endsWith('.json')) {
          const hook = normalize(full, JSON.parse(fs.readFileSync(full, 'utf8')));
          if (hook) hooks.push(hook);
        } else if (file.endsWith('.js')) {
          const mod = require(full);
          const value = mod.default || mod;
          const hook = normalize(full, { name: value.name, events: value.events || value.event, matcher: value.matcher, timeout: value.timeout, command: value.command, handler: value.handler || value.run, ...value });
          if (hook) hooks.push(hook);
        }
      } catch (err) {
        if (process.env.EXELYN_DEBUG) console.error(`[hooks] ${file}: ${err.message}`);
      }
    }
  }
  cache = hooks;
  cacheKey = key;
  cacheAt = now;
  return hooks;
}

function matches(hook, event, payload) {
  if (!hook.events.includes(event) && !hook.events.includes('*')) return false;
  if (!hook.matcher) return true;
  const tool = String(payload.tool || payload.name || '');
  return hook.matcher.test(tool);
}

function runCommand(hook, event, payload) {
  return new Promise((resolve) => {
    const child = spawn(hook.command, {
      shell: true,
      cwd: payload.cwd || ROOT,
      env: { ...process.env, EXELYN_HOOK_EVENT: event },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, hook.timeout);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      clearTimeout(timer);
      let parsed = null;
      try { parsed = stdout.trim() ? JSON.parse(stdout) : null; } catch {}
      resolve({
        ok: code === 0,
        block: code === 2 || Boolean(parsed && parsed.block),
        reason: String((parsed && parsed.reason) || stderr || stdout || `hook exited ${code}`).slice(0, 2000),
      });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, block: false, reason: redactSecrets(err.message) });
    });
    child.stdin.on('error', () => {});
    try { child.stdin.end(JSON.stringify(payload)); } catch {}
  });
}

async function runHandler(hook, event, payload) {
  try {
    const result = await Promise.race([
      Promise.resolve(hook.handler(payload, { event, hook: hook.name })),
      new Promise((_, reject) => setTimeout(() => reject(new Error('hook timeout')), hook.timeout)),
    ]);
    if (result === false) return { ok: true, block: true, reason: `blocked by ${hook.name}` };
    if (result && typeof result === 'object') {
      return { ok: result.ok !== false, block: Boolean(result.block), reason: String(result.reason || '').slice(0, 2000) };
    }
    return { ok: true, block: false };
  } catch (err) {
    return { ok: false, block: false, reason: redactSecrets(err.message) };
  }
}

async function run(event, payload = {}) {
  if (!enabled()) return { ok: true, results: [] };
  const results = [];
  for (const hook of load()) {
    if (!matches(hook, event, payload)) continue;
    const result = hook.command ? await runCommand(hook, event, payload) : hook.handler ? await runHandler(hook, event, payload) : { ok: true, block: false };
    results.push({ hook: hook.name, ...result });
    if (result.block) return { ok: false, block: true, reason: result.reason, results };
  }
  return { ok: results.every((item) => item.ok), results };
}

async function preToolUse(tool, args, ctx = {}) {
  return run('pre_tool_use', { tool, args, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function postToolUse(tool, args, result, ctx = {}) {
  run('post_tool_use', { tool, args, result: String(result == null ? '' : result).slice(0, 4000), cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' }).catch(() => {});
}

function preTurn(input, ctx = {}) {
  return run('pre_turn', { input: String(input || '').slice(0, 4000), cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function postTurn(input, result, ctx = {}) {
  run('post_turn', { input: String(input || '').slice(0, 4000), output: String(result?.output || '').slice(0, 4000), ok: result?.success !== false, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' }).catch(() => {});
}

function sessionStart(payload = {}, ctx = {}) {
  return run('session_start', { ...payload, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function sessionEnd(payload = {}, ctx = {}) {
  return run('session_end', { ...payload, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function preCompact(payload, ctx = {}) {
  return run('pre_compact', { ...payload, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function postCompact(payload, ctx = {}) {
  run('post_compact', { ...payload, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' }).catch(() => {});
}

function stop(payload, ctx = {}) {
  return run('stop', { ...payload, cwd: ctx.workspace || process.cwd(), sessionId: ctx.sessionId || '' });
}

function status() {
  return { enabled: enabled(), dirs: [...DIRS, ...EXTRA_DIRS], hooks: load().map((hook) => ({ name: hook.name, events: hook.events, matcher: hook.matcher ? String(hook.matcher) : null, command: Boolean(hook.command) })) };
}

module.exports = {
  reset, EVENTS, DIRS, enabled, load, run, preToolUse, postToolUse, preTurn, postTurn, sessionStart, sessionEnd, preCompact, postCompact, stop, status,
  registerDir, unregisterDir, register, unregister };
