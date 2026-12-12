'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const sandbox = require('./sandbox');

const EXIT_MARKER = /\[exit=(-?\d+|signal)\]\s*$/;

function root(ctx = {}) {
  return path.join(path.resolve(ctx.workspace || process.cwd()), '.exelyn', 'commands');
}

function safeId(value) {
  const id = String(value || '').trim();
  if (!/^cmd-[a-z0-9-]+$/i.test(id)) throw new Error('Invalid command id.');
  return id;
}

function paths(id, ctx = {}) {
  const dir = root(ctx);
  return {
    dir,
    log: path.join(dir, `${id}.log`),
    meta: path.join(dir, `${id}.json`),
  };
}

function readMeta(id, ctx = {}) {
  const item = paths(safeId(id), ctx);
  const meta = JSON.parse(fs.readFileSync(item.meta, 'utf8'));
  return { ...meta, logPath: item.log, metaPath: item.meta };
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function tail(file, maxChars = 8000) {
  try {
    const stat = fs.statSync(file);
    const start = Math.max(0, stat.size - Math.max(1000, Number(maxChars) || 8000));
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      return buffer.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function start(command, options = {}) {
  const ctx = options.ctx || {};
  const text = String(command || '').trim();
  if (!text) throw new Error('command is required');
  const id = `cmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const item = paths(id, ctx);
  fs.mkdirSync(item.dir, { recursive: true });
  const logFd = fs.openSync(item.log, 'a');
  const wrapped = [
    text,
    '__exelyn_code=$?',
    `printf '\\n[exit=%s]\\n' "$__exelyn_code" >> ${shellQuote(item.log)}`,
  ].join('\n');
  const child = spawn(process.env.SHELL || '/bin/bash', ['-lc', wrapped], {
    cwd: path.resolve(options.cwd || ctx.workspace || process.cwd()),
    env: options.fullAccess ? { ...process.env, ...(options.env || {}) } : sandbox.safeEnv(options.env),
    detached: process.platform !== 'win32',
    stdio: ['ignore', logFd, logFd],
  });
  fs.closeSync(logFd);
  child.unref();
  const meta = {
    id,
    pid: child.pid,
    command: text,
    cwd: path.resolve(options.cwd || ctx.workspace || process.cwd()),
    startedAt: new Date().toISOString(),
    log: path.relative(path.resolve(ctx.workspace || process.cwd()), item.log).replace(/\\/g, '/'),
  };
  fs.writeFileSync(item.meta, JSON.stringify(meta, null, 2));
  return meta;
}

function status(id, ctx = {}) {
  const meta = readMeta(id, ctx);
  const full = tail(meta.logPath, 8000);
  const marker = full.match(EXIT_MARKER);
  return {
    ...meta,
    running: !marker && alive(meta.pid),
    exitCode: marker ? (marker[1] === 'signal' ? null : Number(marker[1])) : null,
    output: full.slice(-1200),
  };
}

function output(id, options = {}, ctx = {}) {
  const meta = readMeta(id, ctx);
  return { ...meta, output: tail(meta.logPath, options.tail || options.maxChars || 8000) };
}

function stop(id, ctx = {}) {
  const meta = readMeta(id, ctx);
  if (!alive(meta.pid)) return { ...meta, stopped: false, reason: 'already exited' };
  try {
    if (process.platform !== 'win32') process.kill(-meta.pid, 'SIGTERM');
    else process.kill(meta.pid, 'SIGTERM');
  } catch {
    try { process.kill(meta.pid, 'SIGTERM'); } catch {}
  }
  return { ...meta, stopped: true };
}

function list(ctx = {}, limit = 20) {
  const dir = root(ctx);
  try {
    return fs.readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
          return { ...meta, running: alive(meta.pid) };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, Math.max(1, Number(limit) || 20));
  } catch {
    return [];
  }
}

module.exports = { start, status, output, stop, list, root, EXIT_MARKER };
