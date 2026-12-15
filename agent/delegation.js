'use strict';

const jobs = require('./job_store');
const loop = require('./modern_loop');
const { redactSecrets } = require('../utils/redact');

const running = new Map();
let workerTimer = null;

function owner() {
  return `delegate-${process.pid}`;
}

function enqueue(prompt, options = {}) {
  const text = String(prompt || '').trim();
  if (!text) return { ok: false, error: 'prompt delegasi wajib diisi.' };
  const job = jobs.create({
    type: options.type || 'delegate',
    title: options.title || text.slice(0, 120),
    prompt: text,
    priority: options.priority,
    parentId: options.parentId,
    deps: options.deps,
    workspace: options.workspace,
    model: options.model,
    maxSteps: options.maxSteps,
    context: options.context,
    maxAttempts: options.maxAttempts,
    tags: options.tags,
    meta: options.meta,
  });
  return { ok: true, job };
}

function transcript(jobId, limit = 200) {
  return jobs.events(jobId, limit);
}

function steer(jobId, message) {
  return jobs.steer(jobId, message);
}

function cancel(jobId, reason = 'cancelled user.') {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, error: 'job not found.' };
  if (running.has(jobId)) {
    try { running.get(jobId).cancelled = true; } catch {}
  }
  return jobs.cancel(jobId, reason);
}

async function runJob(jobId, ctx = {}) {
  if (running.has(jobId)) return { ok: false, error: 'job running.' };
  const claimed = jobs.claim(jobId, owner(), Math.max(10000, Number(ctx.leaseMs) || 60000));
  if (!claimed.ok) return claimed;
  const job = claimed.job;
  const state = { cancelled: false };
  running.set(jobId, state);
  const heartbeat = setInterval(() => {
    try { jobs.heartbeat(jobId, owner(), Math.max(10000, Number(ctx.leaseMs) || 60000)); } catch {}
  }, Math.max(5000, Math.floor((Number(ctx.leaseMs) || 60000) / 3)));
  heartbeat.unref?.();
  const onEvent = (event) => {
    try { jobs.logEvent(jobId, event); } catch {}
    if (typeof ctx.onEvent === 'function') {
      try { ctx.onEvent({ ...event, jobId, delegation: true }); } catch {}
    }
  };
  try {
    onEvent({ type: 'start', jobId, prompt: job.prompt.slice(0, 500) });
    const parentContext = String(job.context || job.meta?.context || '').trim();
    const history = parentContext
      ? [{ role: 'assistant', content: `[KONTEKS from PARENT — jangan repeat pekerjaan this]\n${parentContext.slice(0, 6000)}` }]
      : [];
    const result = await loop.run(job.prompt, {
      ...ctx,
      workspace: job.workspace || ctx.workspace,
      history,
      forceIntent: 'agent',
      isSubagent: true,
      autoApprove: ctx.autoApprove !== false,
      approvalMode: ctx.approvalMode || 'auto',
      maxSteps: Math.max(1, Math.min(24, Number(job.maxSteps) || Number(ctx.maxSteps) || 12)),
      model: job.model || ctx.model,
      resume: job.checkpoint || null,
      takeSteering: () => jobs.takeSteering(jobId),
      isCancelled: () => state.cancelled || jobs.get(jobId)?.state === 'cancelled',
      onCheckpoint: (data) => jobs.checkpoint(jobId, data),
      onEvent,
    });
    const current = jobs.get(jobId);
    if (state.cancelled || current?.state === 'cancelled') {
      jobs.transition(jobId, 'cancelled', { lease: null, result: result?.output || null });
      return { ok: false, cancelled: true, job: jobs.get(jobId), result };
    }
    if (result?.success === false || result?.cancelled) {
      const retry = (current?.attempts || 1) < (current?.maxAttempts || 1);
      jobs.transition(jobId, retry ? 'queued' : 'failed', {
        lease: null,
        error: redactSecrets(result?.error || 'Delegasi failed.'),
        result: result?.output || null,
      });
      return { ok: false, job: jobs.get(jobId), result };
    }
    jobs.transition(jobId, 'done', {
      lease: null,
      result: result?.output || '',
      artifacts: result?.savedFiles || [],
      error: null,
    });
    onEvent({ type: 'done', output: String(result?.output || '').slice(0, 2000) });
    return { ok: true, job: jobs.get(jobId), result };
  } catch (err) {
    const current = jobs.get(jobId);
    const retry = (current?.attempts || 1) < (current?.maxAttempts || 1);
    jobs.transition(jobId, retry ? 'queued' : 'failed', {
      lease: null,
      error: redactSecrets(err.message),
    });
    onEvent({ type: 'error', error: redactSecrets(err.message) });
    return { ok: false, error: redactSecrets(err.message), job: jobs.get(jobId) };
  } finally {
    clearInterval(heartbeat);
    running.delete(jobId);
  }
}

async function runMany(jobIds, ctx = {}, concurrency = 4) {
  const queue = [...jobIds];
  const results = [];
  const width = Math.max(1, Math.min(16, Number(concurrency) || 4));
  async function worker() {
    while (queue.length) {
      const id = queue.shift();
      results.push(await runJob(id, ctx));
    }
  }
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}

function resume(jobId) {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, error: 'job not found.' };
  if (!['failed', 'blocked', 'cancelled'].includes(job.state)) {
    return { ok: false, error: `job cannot dilanjutkan from state ${job.state}.` };
  }
  return jobs.transition(jobId, 'queued', { lease: null, error: null });
}

function startWorker(options = {}) {
  if (workerTimer) return { ok: true, already: true };
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || 4));
  const intervalMs = Math.max(1000, Number(options.intervalMs) || 3000);
  const active = new Set();
  workerTimer = setInterval(async () => {
    try {
      jobs.recover({ prune: 1000 });
      const slots = concurrency - active.size;
      if (slots <= 0) return;
      const candidates = jobs.list({ state: 'queued', limit: 50 })
        .filter((job) => !active.has(job.id) && job.type === 'delegate')
        .slice(0, slots);
      for (const job of candidates) {
        active.add(job.id);
        runJob(job.id, options).catch(() => {}).finally(() => active.delete(job.id));
      }
    } catch {}
  }, intervalMs);
  workerTimer.unref?.();
  return { ok: true, concurrency, intervalMs };
}

function stopWorker() {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
  return { ok: true };
}

function status(limit = 20) {
  return {
    running: running.size,
    worker: Boolean(workerTimer),
    summary: jobs.summary(),
    jobs: jobs.list({ limit }).map((job) => ({
      id: job.id, type: job.type, state: job.state, title: job.title,
      attempts: job.attempts, updatedAt: job.updatedAt,
    })),
  };
}

module.exports = {
  enqueue, runJob, runMany, resume, steer, cancel, transcript,
  startWorker, stopWorker, status, jobs,
};
