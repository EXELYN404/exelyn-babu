'use strict';

const jobs = require('../job_store');
const delegation = require('../delegation');
const kanban = require('../kanban');
const scheduler = require('../scheduler');
const loops = require('../loops');
const goals = require('../goals');

let started = false;
let startedAt = null;
let config = { delegation: true, kanban: true, scheduler: true };

function start(options = {}) {
  config = {
    delegation: options.delegation !== false,
    kanban: options.kanban !== false,
    scheduler: options.scheduler !== false,
  };
  if (started) return { ok: true, already: true, startedAt };
  if (config.delegation) delegation.startWorker(options.delegationOptions || {});
  if (config.kanban) kanban.startWorker(options.kanbanOptions || {});
  if (config.scheduler) scheduler.start({ intervalMs: options.schedulerIntervalMs });
  try { require('../night_shift').start({ intervalMs: options.nightShiftIntervalMs, workspace: options.workspace }); } catch {}
  jobs.recover({ prune: 1000 });
  kanban.recover();
  started = true;
  startedAt = new Date().toISOString();
  return { ok: true, startedAt, config };
}

function stop() {
  delegation.stopWorker();
  kanban.stopWorker();
  scheduler.stop();
  try { require('../night_shift').stop(); } catch {}
  started = false;
  return { ok: true };
}

function recover() {
  const recovered = jobs.recover({ prune: 1000 });
  const cards = kanban.recover();
  return { jobs: recovered.map((job) => job.id), cards };
}

function status(sessionId = 'default') {
  return {
    started,
    startedAt,
    config,
    jobs: jobs.summary(),
    delegation: delegation.status(10),
    kanban: kanban.board(),
    scheduler: { started: scheduler.started(), jobs: scheduler.list().length },
    loops: loops.status(sessionId),
    goal: goals.status(sessionId),
  };
}

async function run(prompt, options = {}) {
  const result = delegation.enqueue(prompt, {
    ...options,
    type: options.type || 'delegate',
    tags: ['autonomy', ...(options.tags || [])],
  });
  if (!result.ok) return result;
  if (options.wait === false) return result;
  return { ...(await delegation.runJob(result.job.id, options)), job: result.job };
}

function steer(jobId, message) {
  return delegation.steer(jobId, message);
}

function cancel(jobId, reason) {
  return delegation.cancel(jobId, reason);
}

function transcript(jobId, limit = 100) {
  return delegation.transcript(jobId, limit);
}

function format(statusValue = status()) {
  const s = statusValue;
  return [
    `Autonomy engine : ${s.started ? 'ACTIVE' : 'READY'}`,
    `job             : ${s.jobs.total} total · ${Object.entries(s.jobs.counts).map(([key, value]) => `${key} ${value}`).join(' · ') || 'empty'}`,
    `Delegation      : ${s.delegation.running} running · worker ${s.delegation.worker ? 'on' : 'off'}`,
    `Kanban          : ${s.kanban.total} card · ${Object.entries(s.kanban.columns).map(([key, value]) => `${key} ${value}`).join(' · ')}`,
    `Scheduler       : ${s.scheduler.started ? 'on' : 'off'} · ${s.scheduler.jobs} schedules`,
    `Goal            : ${s.goal?.status || 'none'}`,
    `Loop            : ${s.loops?.status || 'none'}`,
  ].join('\n');
}

module.exports = { start, stop, recover, status, run, steer, cancel, transcript, format };
