'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sandbox = require('./sandbox');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_BEHAVIOR_DIR ? path.resolve(process.env.EXELYN_BEHAVIOR_DIR) : path.join(ROOT, 'memory', 'behavior');
const snapshots = new Map();

function enabled() {
  return process.env.EXELYN_BEHAVIOR_DIFF !== '0';
}

function normalize(value) {
  return String(value || '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, '<time>')
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>')
    .replace(/\b\d+(?:\.\d+)?ms\b/g, '<duration>')
    .replace(/\b\d{4,}\b/g, '<number>')
    .replace(/\s+/g, ' ')
    .trim();
}

function digest(value) {
  return crypto.createHash('sha256').update(normalize(value)).digest('hex');
}

function keyFor(label, ctx = {}) {
  return crypto.createHash('sha1').update(`${label}:${path.resolve(ctx.workspace || ctx.cwd || process.cwd())}`).digest('hex').slice(0, 20);
}

async function capture(label, options = {}) {
  const command = String(options.command || '').trim();
  if (!command) throw new Error('A command is required.');
  const cwd = path.resolve(options.cwd || options.workspace || process.cwd());
  const started = Date.now();
  const result = await sandbox.run(command, {
    cwd,
    timeout: Math.max(1000, Number(options.timeout) || 120000),
    env: options.env || {},
    fullAccess: options.fullAccess === true,
  });
  const snapshot = {
    id: keyFor(label, { workspace: cwd }),
    label: String(label || 'baseline'),
    command,
    cwd,
    createdAt: new Date().toISOString(),
    code: result.code,
    killed: result.killed,
    durationMs: Date.now() - started,
    stdoutHash: digest(result.stdout),
    stderrHash: digest(result.stderr),
    stdout: normalize(result.stdout).slice(0, 12000),
    stderr: normalize(result.stderr).slice(0, 12000),
  };
  snapshots.set(snapshot.id, snapshot);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, `${snapshot.id}.json`), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  } catch {}
  return snapshot;
}

async function compare(label, snapshot, options = {}) {
  const baseline = snapshot || load(label, options);
  if (!baseline) throw new Error(`No behavior baseline for ${label}.`);
  const current = await capture(label, { ...options, command: options.command || baseline.command, cwd: options.cwd || baseline.cwd });
  const drift = {
    exit: baseline.code !== current.code,
    stdout: baseline.stdoutHash !== current.stdoutHash,
    stderr: baseline.stderrHash !== current.stderrHash,
    killed: Boolean(baseline.killed) !== Boolean(current.killed),
  };
  const changed = Object.entries(drift).filter(([, value]) => value).map(([key]) => key);
  return {
    ok: changed.length === 0,
    label: baseline.label,
    baseline,
    current,
    drift,
    changed,
    summary: changed.length ? `Behavior changed: ${changed.join(', ')}` : 'Behavior is identical.',
  };
}

function load(label, options = {}) {
  const id = keyFor(label, { workspace: options.workspace || options.cwd || process.cwd() });
  if (snapshots.has(id)) return snapshots.get(id);
  try {
    const snapshot = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
    snapshots.set(id, snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

async function gate(state, ctx = {}) {
  if (!enabled() || !ctx.behaviorBaseline) return { ok: true };
  try {
    const baseline = typeof ctx.behaviorBaseline === 'object' ? ctx.behaviorBaseline : load('baseline', ctx);
    if (!baseline) return { ok: true };
    const result = await compare('baseline', baseline, {
      command: ctx.behaviorCommand || baseline.command,
      cwd: ctx.workspace,
      timeout: ctx.behaviorTimeout,
    });
    if (!result.ok) {
      return { ok: false, kind: 'behavior', message: `BEHAVIOR diff: ${result.summary}`, diff: result };
    }
    return { ok: true, diff: result };
  } catch (err) {
    return { ok: false, kind: 'behavior', message: `BEHAVIOR diff error: ${err.message}` };
  }
}

async function autoBaseline(ctx = {}) {
  if (!enabled() || !ctx.behaviorCommand || ctx.behaviorBaseline === false) return null;
  try {
    return await capture('baseline', { command: ctx.behaviorCommand, cwd: ctx.workspace, timeout: ctx.behaviorTimeout });
  } catch {
    return null;
  }
}

function status() {
  return { enabled: enabled(), dir: DIR, snapshots: snapshots.size };
}

module.exports = { enabled, DIR, capture, compare, load, gate, autoBaseline, status, normalize, digest };
