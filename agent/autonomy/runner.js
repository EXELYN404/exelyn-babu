'use strict';

const { spawn } = require('child_process');
const path = require('path');
const checkpoints = require('../checkpoints');

const MAX_OUTPUT = 200 * 1024;

function executable(name) {
  if (process.platform !== 'win32') return name;
  if (name === 'npm') return 'npm.cmd';
  if (name === 'npx') return 'npx.cmd';
  return name;
}

function run(command, args = [], options = {}) {
  const started = Date.now();
  const cwd = options.cwd || process.cwd();
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 120000);
  const maxOutput = Math.max(4096, Number(options.maxOutput) || MAX_OUTPUT);
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(executable(command), args, {
        cwd,
        env: { ...process.env, ...(options.env || {}) },
        shell: false,
        windowsHide: true,
      });
    } catch (err) {
      resolve({ ok: false, code: null, stdout: '', stderr: err.message, durationMs: Date.now() - started, command: [command, ...args].join(' ') });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000).unref?.();
    }, timeoutMs);

    const append = (current, chunk) => {
      if (current.length >= maxOutput) return current;
      return (current + chunk.toString()).slice(0, maxOutput);
    };
    child.stdout?.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr?.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: `${stderr}\n${err.message}`.trim(), durationMs: Date.now() - started, command: [command, ...args].join(' ') });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({
        ok: !timedOut && code === 0,
        code,
        signal: signal || null,
        timedOut,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        command: [command, ...args].join(' '),
      });
    });
  });
}

function npm(args, options = {}) {
  return run('npm', args, options);
}

function snapshot(files, label) {
  const entries = [];
  for (const file of files || []) {
    const absolute = path.resolve(file);
    try {
      if (!require('fs').existsSync(absolute)) continue;
      entries.push(checkpoints.create(absolute, label || `autonomy: ${path.basename(absolute)}`));
    } catch {}
  }
  return entries;
}

function restore(entries) {
  const results = [];
  for (const entry of entries || []) {
    try {
      results.push(checkpoints.restore(entry.id));
    } catch (err) {
      results.push({ ok: false, error: err.message });
    }
  }
  return results;
}

module.exports = { run, npm, executable, snapshot, restore, MAX_OUTPUT };
