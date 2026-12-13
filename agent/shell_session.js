'use strict';

const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const sandbox = require('./sandbox');

const sessions = new Map();

function sessionKey(ctx = {}) {
  const cwd = path.resolve(ctx.creationMode && ctx.creationTarget ? ctx.creationTarget : (ctx.workspace || process.cwd()));
  return `${ctx.sessionId || 'default'}\u0000${cwd}`;
}

function shellPath() {
  return process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : '/bin/bash');
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch {}
  }
}

function closeSession(session) {
  if (!session) return;
  session.alive = false;
  killTree(session.child);
  if (session.pending) {
    const pending = session.pending;
    session.pending = null;
    pending.resolve({ stdout: session.buffer, stderr: '', code: null, killed: true, closed: true });
  }
  sessions.delete(session.key);
}

function closeAll() {
  for (const session of [...sessions.values()]) closeSession(session);
}

function start(ctx = {}) {
  const cwd = path.resolve(ctx.creationMode && ctx.creationTarget ? ctx.creationTarget : (ctx.workspace || process.cwd()));
  const key = sessionKey({ ...ctx, workspace: cwd });
  const existing = sessions.get(key);
  if (existing?.alive) return existing;
  const child = spawn(shellPath(), ['-l'], {
    cwd,
    env: sandbox.safeEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  const session = {
    key,
    cwd,
    child,
    alive: true,
    buffer: '',
    pending: null,
    queue: Promise.resolve(),
  };
  const onData = (chunk) => {
    session.buffer += String(chunk);
    if (session.buffer.length > 500000) session.buffer = session.buffer.slice(-200000);
    if (session.pending) drain(session);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.stdin.on('error', () => {});
  child.on('error', (err) => {
    session.alive = false;
    if (session.pending) {
      const pending = session.pending;
      session.pending = null;
      pending.resolve({ stdout: session.buffer, stderr: err.message, code: null, killed: true });
    }
  });
  child.on('exit', (code, signal) => {
    session.alive = false;
    if (session.pending) {
      const pending = session.pending;
      session.pending = null;
      pending.resolve({ stdout: session.buffer, stderr: '', code, signal, killed: false });
    }
    if (sessions.get(key) === session) sessions.delete(key);
  });
  child.unref?.();
  child.stdout.unref?.();
  child.stderr.unref?.();
  child.stdin.unref?.();
  sessions.set(key, session);
  return session;
}

function drain(session) {
  const pending = session.pending;
  if (!pending) return;
  const marker = `${pending.marker}:`;
  const index = session.buffer.indexOf(marker);
  if (index === -1) return;
  const after = session.buffer.slice(index + marker.length);
  const newline = after.indexOf('\n');
  if (newline === -1) return;
  const codeText = after.slice(0, newline).trim();
  const output = session.buffer.slice(0, index).replace(/\r/g, '').replace(/\n$/, '');
  session.buffer = after.slice(newline + 1);
  session.pending = null;
  pending.resolve({
    stdout: output,
    stderr: '',
    code: /^-?\d+$/.test(codeText) ? Number(codeText) : null,
    signal: /^-?\d+$/.test(codeText) ? null : (codeText || null),
    killed: false,
  });
}

function run(command, ctx = {}, options = {}) {
  const session = start(ctx);
  const marker = `__EXELYN_DONE_${crypto.randomBytes(8).toString('hex')}__`;
  const timeout = Math.max(1000, Number(options.timeout) || 120000);
  const job = session.queue.then(() => new Promise((resolve) => {
    if (!session.alive) {
      resolve({ stdout: '', stderr: 'shell session is not running', code: null, killed: true });
      return;
    }
    let timer;
    session.pending = {
      marker,
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result);
      },
    };
    timer = setTimeout(() => {
      const pending = session.pending;
      session.pending = null;
      closeSession(session);
      if (pending) pending.resolve({ stdout: session.buffer, stderr: '', code: null, killed: true, timeout: true });
    }, timeout);
    try {
      session.child.stdin.write(`${command}\nprintf '\\n${marker}:%s\\n' "$?"\n`);
    } catch (err) {
      session.pending = null;
      clearTimeout(timer);
      resolve({ stdout: '', stderr: err.message, code: null, killed: true });
    }
  }));
  session.queue = job.catch(() => {});
  return job;
}

function reset(ctx = {}) {
  const key = sessionKey(ctx);
  const session = sessions.get(key);
  if (session) closeSession(session);
  return { ok: true, reset: Boolean(session) };
}

process.once('exit', closeAll);

module.exports = { start, run, reset, closeAll, sessionKey, sessions };
