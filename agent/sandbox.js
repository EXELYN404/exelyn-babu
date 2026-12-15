'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');

let dockerCache = null;
let dockerProbe = null;

function mode() {
  return String(process.env.EXELYN_SANDBOX || 'auto').toLowerCase();
}

function dockerAvailable() {
  if (dockerCache != null) return dockerCache;
  const probe = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 1500 });
  dockerCache = probe.status === 0;
  return dockerCache;
}

function dockerAvailableAsync() {
  if (dockerCache != null) return Promise.resolve(dockerCache);
  if (dockerProbe) return dockerProbe;
  dockerProbe = new Promise((resolve) => {
    let child;
    const finish = (available) => {
      clearTimeout(timer);
      dockerCache = available;
      dockerProbe = null;
      resolve(available);
    };
    const timer = setTimeout(() => {
      try { child?.kill('SIGKILL'); } catch {}
      finish(false);
    }, 1500);
    timer.unref?.();
    try {
      child = spawn('docker', ['info'], { stdio: 'ignore' });
      child.once('error', () => finish(false));
      child.once('close', (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
  return dockerProbe;
}

function backend() {
  if (mode() === 'off' || mode() === 'process') return 'process';
  if (mode() === 'docker') return dockerAvailable() ? 'docker' : 'process';
  return dockerAvailable() ? 'docker' : 'process';
}

async function backendAsync() {
  if (mode() === 'off' || mode() === 'process') return 'process';
  return (await dockerAvailableAsync()) ? 'docker' : 'process';
}

function safeEnv(extra = {}) {
  const allowed = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'CI', 'NODE_ENV', 'TERM'];
  const env = {};
  for (const key of allowed) if (process.env[key] != null) env[key] = process.env[key];
  env.EXELYN_AGENT = '1';
  return { ...env, ...extra };
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

async function run(command, options = {}) {
  let cwd = options.cwd || process.cwd();
  try {
    if (!fs.existsSync(cwd)) cwd = process.cwd();
  } catch {
    cwd = process.cwd();
  }
  const timeout = Math.max(1000, Number(options.timeout) || 60000);
  const selected = options.fullAccess ? 'process' : (options.backend || await backendAsync());
  const detached = process.platform !== 'win32';
  const input = options.stdin == null ? null : String(options.stdin);
  const extraEnv = options.env && typeof options.env === 'object' && !Array.isArray(options.env)
    ? Object.entries(options.env).map(([key, value]) => [`${key}`, `${value}`])
    : [];
  const dockerEnv = extraEnv.flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  const child = selected === 'docker'
    ? spawn('docker', [
      'run', '--rm', '--init',
      ...(input != null ? ['--interactive'] : []),
      '--workdir', '/workspace',
      '--volume', `${cwd}:/workspace`,
      '--env', 'EXELYN_AGENT=1',
      ...dockerEnv,
      '--network', process.env.EXELYN_SANDBOX_NETWORK || 'bridge',
      process.env.EXELYN_SANDBOX_IMAGE || 'node:20-alpine',
      'sh', '-lc', command,
    ], { stdio: [input != null ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached })
    : spawn(process.env.SHELL || '/bin/bash', ['-lc', command], {
      cwd,
      env: options.fullAccess ? { ...process.env, ...(options.env || {}) } : safeEnv(options.env),
      stdio: [input != null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached,
    });
  if (input != null && child.stdin) {
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  }

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let killed = false;
    const append = (current, chunk) => (current.length < 20000 ? current + chunk.toString() : current);
    const emit = (chunk, stream) => {
      if (typeof options.onOutput !== 'function') return;
      try { options.onOutput(chunk.toString(), stream); } catch {}
    };
    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
      emit(chunk, 'stdout');
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
      emit(chunk, 'stderr');
    });
    const killTree = (signal) => {
      if (!child.pid) return;
      try {
        if (detached) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      killed = true;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 1500).unref();
    }, timeout);
    const cancelTimer = setInterval(() => {
      if (options.ctx && options.ctx.isCancelled && options.ctx.isCancelled()) {
        killed = true;
        killTree('SIGTERM');
      }
    }, 250);
    child.on('error', (err) => {
      clearTimeout(timer);
      clearInterval(cancelTimer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      clearInterval(cancelTimer);
      resolve({ stdout, stderr, code, signal, killed, backend: selected });
    });
  });
}

module.exports = { mode, backend, backendAsync, dockerAvailable, dockerAvailableAsync, safeEnv, run, quote };
