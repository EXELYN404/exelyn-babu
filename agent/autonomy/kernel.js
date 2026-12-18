'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const triggers = require('./triggers');
const missions = require('./missions');
const missionRunner = require('./mission_runner');
const maintenance = require('./maintenance_scout');
const repair = require('./repair_engine');
const selfHealing = require('./self_healing');
const learning = require('./learning_loop');
const guard = require('./guard');

const LEASE_FILE = 'kernel.lock';
const HEARTBEAT_MS = 15000;
const LEASE_TTL_MS = 60000;

let started = false;
let startedAt = null;
let workspace = null;
let lease = null;
let timers = [];
let running = false;
let healing = false;
let triggersRegistered = false;
let runner = null;
let stats = { ticks: 0, missions: 0, completed: 0, parked: 0, repairs: 0, maintenance: 0, healed: 0 };

function enabled() {
  return process.env.EXELYN_AUTONOMY !== '0' && store.getConfig().enabled !== false;
}

function testMode() {
  return Boolean(process.env.NODE_TEST_CONTEXT) && process.env.EXELYN_AUTONOMY_TEST !== '1';
}

function leaseFile() {
  return store.file(LEASE_FILE);
}

function readLease() {
  return store.readJson(LEASE_FILE, null);
}

function acquireLease(root) {
  store.ensure();
  const current = readLease();
  if (current?.pid && current.pid !== process.pid && Date.now() - Number(current.ts || 0) < LEASE_TTL_MS) {
    try {
      process.kill(current.pid, 0);
      return { ok: false, reason: `autonomy kernel already active (PID ${current.pid})` };
    } catch {}
  }
  const value = { pid: process.pid, workspace: root, ts: Date.now(), token: crypto.randomBytes(8).toString('hex') };
  store.writeJson(LEASE_FILE, value);
  return { ok: true, lease: value };
}

function heartbeat() {
  if (!lease) return null;
  lease = { ...lease, ts: Date.now() };
  store.writeJson(LEASE_FILE, lease);
  return lease;
}

function releaseLease() {
  const current = readLease();
  if (current?.pid === process.pid) {
    try { fs.rmSync(leaseFile(), { force: true }); } catch {}
  }
  lease = null;
}

function interval(fn, ms, label) {
  const timer = setInterval(() => { Promise.resolve().then(fn).catch(() => {}); }, Math.max(1000, ms));
  timer.unref?.();
  timers.push({ timer, label });
  return timer;
}

function start(options = {}) {
  if (started) return { ok: true, already: true, ...status() };
  if (!enabled()) return { ok: false, disabled: true, reason: 'autonomy disabled' };
  if (testMode() && options.test !== true) return { ok: true, test: true, started: false };
  workspace = path.resolve(options.workspace || process.cwd());
  runner = typeof options.run === 'function' ? options.run : null;
  const acquired = acquireLease(workspace);
  if (!acquired.ok) return { ok: false, ...acquired };
  lease = acquired.lease;
  if (options.subsystems !== false) {
    try { require('./index').start({ workspace }); } catch {}
    try { require('./engine').start({ workspace }); } catch {}
    try { require('../autonomic/core').start({ workspace }); } catch {}
    try { require('../hyper_autonomy/core').start({ workspace }); } catch {}
  }
  missions.recover();
  registerTriggers();
  interval(() => tick(), Number(process.env.EXELYN_AUTONOMY_TICK_MS) || 2000, 'mission-pump');
  interval(() => heartbeat(), HEARTBEAT_MS, 'heartbeat');
  if (options.maintenance !== false) {
    interval(() => maintenanceTick(), Number(process.env.EXELYN_AUTONOMY_MAINTENANCE_MS) || 30 * 60 * 1000, 'maintenance');
  }
  if (options.selfHealing !== false) {
    interval(() => selfHealingTick(), Number(process.env.EXELYN_AUTONOMY_HEAL_MS) || 5 * 60 * 1000, 'self-healing');
  }
  if (options.learning !== false) {
    interval(() => learningTick(), Number(process.env.EXELYN_AUTONOMY_LEARNING_MS) || 15 * 60 * 1000, 'learning');
  }
  started = true;
  startedAt = new Date().toISOString();
  store.setState({ kernelStartedAt: startedAt, kernelWorkspace: workspace });
  triggers.emit('kernel.started', { workspace, key: workspace });
  return { ok: true, started: true, workspace, features: timers.map((item) => item.label) };
}

function registerTriggers() {
  if (triggersRegistered) return;
  triggersRegistered = true;
  triggers.on('turn.failed', (event) => {
    if (!event?.input || event.autonomyMission || event.testCommand) return;
    const failure = `${event.error || ''}\n${event.output || ''}`;
    if (/(?:HTTP\s*401|Unauthorized|invalid (?:api )?key|api key|no provider|model error)/i.test(failure)) return;
    missions.create({
      kind: 'mission',
      goal: String(event.input),
      workspace: event.workspace || workspace,
      source: 'turn-failure',
      priority: 80,
      risk: event.risk || 'medium',
      maxAttempts: 3,
      context: { failure: event.error || '', output: event.output || '' },
    });
  });
  triggers.on('test.failed', (event) => {
    if (event.autonomyMission) return;
    missions.create({
      kind: 'repair',
      goal: `Repair failing verification: ${event.command || 'project tests'}`,
      workspace: event.workspace || workspace,
      source: 'test-failure',
      priority: 95,
      risk: 'medium',
      command: event.command || '',
      maxAttempts: 3,
      context: { failure: event.error || event.output || '', command: event.command || '' },
    });
  });
  triggers.on('service.down', (event) => {
    selfHealingTick({ workspace: event.workspace || workspace, services: event.services }).catch(() => {});
  });
}

async function tick() {
  if (!started || running || testMode()) return { ok: true, skipped: true };
  const mission = missions.next();
  if (!mission) return { ok: true, idle: true };
  running = true;
  stats.ticks += 1;
  stats.missions += 1;
  try {
    const result = await missionRunner.run(mission, { workspace: mission.workspace || workspace, run: runner });
    if (result.ok) stats.completed += 1;
    else stats.parked += 1;
    try { learning.record(result.mission || mission, result); } catch {}
    try { require('./index').publish(missionRunner.reportFor(result.mission || mission, result)); } catch {}
    return result;
  } finally {
    running = false;
  }
}

async function maintenanceTick(options = {}) {
  if (!started || running || testMode()) return { ok: true, skipped: true };
  if (!options.force && missions.active().length) return { ok: true, skipped: true, reason: 'mission active' };
  running = true;
  try {
    const result = await maintenance.run({ workspace: options.workspace || workspace, execute: true, apply: true, max: 1, dedupeMs: options.dedupeMs });
    if (result.status !== 'cooldown') stats.maintenance += 1;
    for (const item of result.results || []) {
      try { learning.record(item.mission || {}, item); } catch {}
    }
    if (result.report) {
      try { require('./index').publish(result.report); } catch {}
    }
    return result;
  } finally {
    running = false;
  }
}

async function selfHealingTick(options = {}) {
  if (testMode() && options.test !== true) return { ok: true, skipped: true };
  if (healing) return { ok: true, skipped: true, reason: 'self-healing active' };
  healing = true;
  try {
    const result = await selfHealing.run({ workspace: options.workspace || workspace, services: options.services });
    stats.healed += 1;
    if (result.report && result.report.status !== 'skipped') {
      try { require('./index').publish(result.report); } catch {}
    }
    return result;
  } finally {
    healing = false;
  }
}

function learningTick() {
  if (!started || testMode()) return { ok: true, skipped: true };
  const result = learning.run({ apply: true });
  if (result.report) {
    try { require('./index').publish(result.report); } catch {}
  }
  return result;
}

async function repairNow(options = {}) {
  if (running) return { ok: false, skipped: true, reason: 'mission active' };
  running = true;
  try {
    const result = await repair.repair({ ...options, workspace: options.workspace || workspace });
    stats.repairs += 1;
    try { learning.record(result.mission || { kind: 'repair' }, result); } catch {}
    if (result.report) {
      try { require('./index').publish(result.report); } catch {}
    }
    return result;
  } finally {
    running = false;
  }
}

function failedVerificationCommand(result) {
  const observations = Array.isArray(result?.observations) ? result.observations : [];
  for (const observation of [...observations].reverse()) {
    const command = String(observation?.args?.command || observation?.args?.cmd || '');
    if (!/\b(?:npm\s+(?:run\s+)?test|pytest|cargo\s+test|go\s+test|make\s+test)\b/i.test(command)) continue;
    const text = String(observation?.result || '');
    if (/exit=[1-9]|\b(?:FAIL|FAILED|failed|error)\b/i.test(text)) return command;
  }
  return '';
}

function observeTurn(input, result, ctx = {}) {
  if (!enabled() || testMode() || ctx.autonomyMission || ctx.isSubagent) return null;
  const root = path.resolve(ctx.workspace || workspace || process.cwd());
  const failed = result?.success === false || result?.blocked;
  if (failed) {
    const testCommand = failedVerificationCommand(result);
    const event = triggers.emit('turn.failed', {
      workspace: root,
      key: String(input || '').slice(0, 500),
      input: String(input || ''),
      error: result?.error || '',
      output: String(result?.output || '').slice(0, 2000),
      risk: result?.blocked ? 'medium' : 'low',
      autonomyMission: Boolean(ctx.autonomyMission),
      testCommand,
    });
    if (testCommand || (result?.tests && Object.values(result.tests).some((value) => String(value).toLowerCase() === 'fail'))) {
      triggers.emit('test.failed', {
        workspace: root,
        key: `${String(input || '').slice(0, 300)}:${testCommand || result.error || ''}`.slice(0, 500),
        command: testCommand || result.testCommand || '',
        error: result.error || '',
        output: String(result.output || '').slice(0, 2000),
      });
    }
    return event;
  }
  try { learning.record({ kind: 'turn', goal: String(input || '') }, { ok: true, savedFiles: result?.savedFiles || [] }); } catch {}
  triggers.emit('turn.completed', { workspace: root, key: String(input || '').slice(0, 500), input: String(input || '') });
  return null;
}

function stop() {
  for (const item of timers) clearInterval(item.timer);
  timers = [];
  try { require('./index').stop(); } catch {}
  try { require('./engine').stop(); } catch {}
  releaseLease();
  started = false;
  startedAt = null;
  return { ok: true };
}

function status() {
  let autonomy = null;
  let engine = null;
  try { autonomy = require('./index').status(); } catch {}
  try { engine = require('./engine').status(); } catch {}
  return {
    enabled: enabled(),
    started,
    startedAt,
    workspace,
    lease: readLease(),
    features: timers.map((item) => item.label),
    running,
    stats: { ...stats },
    guard: guard.settings(),
    missions: missions.status(),
    triggers: triggers.status(),
    learning: { lessons: learning.read().length },
    autonomy,
    engine,
  };
}

function formatStatus(value = status()) {
  const s = value;
  return [
    `Autonomy kernel : ${s.started ? 'ACTIVE' : 'READY'}`,
    `Workspace       : ${s.workspace || '-'}`,
    `Features        : ${s.features.join(', ') || '(none)'}`,
    `Missions        : ${s.missions.active} active · ${s.missions.queued} queued · ${s.missions.done} done · ${s.missions.failed} failed`,
    `Triggers        : ${s.triggers.listeners} listener(s) · ${s.triggers.types.join(', ') || '(none)'}`,
    `Learning        : ${s.learning.lessons} lesson(s)`,
    `Guard           : level ${s.guard.level} · publish ${s.guard.publish ? 'on' : 'off'}`,
    `Stats           : ${s.stats.missions} mission(s) · ${s.stats.repairs} repair(s) · ${s.stats.maintenance} maintenance`,
  ].join('\n');
}

function _reset() {
  stop();
  stats = { ticks: 0, missions: 0, completed: 0, parked: 0, repairs: 0, maintenance: 0, healed: 0 };
  runner = null;
  triggersRegistered = false;
  triggers.clear();
}

module.exports = {
  start, stop, tick, observeTurn, repairNow, maintenanceTick, selfHealingTick, learningTick,
  status, formatStatus, enabled, triggers, missions, _reset,
};
