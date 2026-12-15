/* global URL */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const { spawn } = require('child_process');
const reports = require('./reports');
const store = require('./store');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pidAlive(pidFile) {
  if (!pidFile) return null;
  try {
    const pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
    if (!pid) return false;
    process.kill(pid, 0);
    return pid;
  } catch {
    return false;
  }
}

function portOpen(port, host = '127.0.0.1', timeout = 1200) {
  return new Promise((resolve) => {
    const socket = net.connect({ port: Number(port), host });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function health(url, timeout = 2500) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      resolve(false);
      return;
    }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.get(target, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.setTimeout(timeout, () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

async function check(service) {
  const pid = pidAlive(service.pidFile);
  const port = service.port ? await portOpen(service.port) : null;
  const healthy = service.healthUrl ? await health(service.healthUrl) : null;
  // A live PID is not enough when the service exposes a port or health URL:
  // stale pid files can be reused by unrelated processes after a crash.
  const running = healthy === true
    || port === true
    || (pid !== false && !service.port && !service.healthUrl);
  return { running, pid: pid || null, port, healthy };
}

function start(service) {
  const cwd = service.cwd || store.ROOT;
  const args = Array.isArray(service.args) ? service.args : [];
  const child = spawn(service.command, args, {
    cwd,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ...(service.env || {}) },
    windowsHide: true,
  });
  child.unref();
  if (service.pidFile) {
    try {
      fs.mkdirSync(path.dirname(service.pidFile), { recursive: true });
      fs.writeFileSync(service.pidFile, String(child.pid));
    } catch {}
  }
  return child.pid;
}

async function runSupervisor(options = {}) {
  const started = Date.now();
  const config = { ...store.getConfig().supervisor, ...(options.config || {}) };
  const services = Array.isArray(options.services) ? options.services : config.services;
  if (!services.length) {
    return reports.make({
      feature: 'supervisor',
      status: 'skipped',
      summary: 'No service that configured for diawasi.',
      detail: 'Tambahkan services in memory/autonomy/config.json.',
      durationMs: Date.now() - started,
    });
  }

  const results = [];
  const actions = [];
  for (const service of services) {
    if (!service || !service.name || !service.command) continue;
    if (!service.pidFile && !service.port && !service.healthUrl) {
      results.push({ name: service.name, ok: false, error: 'requires pidFile, port, or healthUrl' });
      continue;
    }
    const before = await check(service);
    if (before.running) {
      results.push({ name: service.name, ok: true, ...before });
      continue;
    }
    if (Number(service.restartLimit ?? 2) <= 0) {
      results.push({ name: service.name, ok: false, ...before, error: 'restart dimatikan' });
      continue;
    }
    try {
      const pid = start(service);
      actions.push(`restart ${service.name} (PID ${pid})`);
      await sleep(Number(service.waitMs) || 1500);
      const after = await check(service);
      results.push({ name: service.name, ok: after.running, ...after, restarted: true, pid: after.pid || pid });
    } catch (err) {
      results.push({ name: service.name, ok: false, error: err.message });
    }
  }

  const failed = results.filter((item) => !item.ok);
  return reports.make({
    feature: 'supervisor',
    status: failed.length ? 'failed' : 'success',
    summary: failed.length ? `${failed.length} service still bermasalah.` : `${results.length} service sehat.`,
    detail: results.map((item) => `${item.ok ? 'OK' : 'FAIL'} ${item.name}${item.port != null ? ` port=${item.port}` : ''}${item.healthy != null ? ` health=${item.healthy}` : ''}`).join('\n'),
    actions,
    error: failed.map((item) => `${item.name}: ${item.error || 'unhealthy'}`).join('\n').slice(0, 2000),
    durationMs: Date.now() - started,
    risk: 'medium',
    notify: failed.length > 0 || actions.length > 0,
  });
}

module.exports = { runSupervisor, check, start, pidAlive, portOpen, health };
