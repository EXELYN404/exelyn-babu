'use strict';

const fs = require('fs');
const path = require('path');

const trace = require('./trace');
const jobs = require('./job_store');
const trajectory = require('./trajectory');
const checkpoints = require('./checkpoints');
const audit = require('./audit');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_REPLAY_DIR ? path.resolve(process.env.EXELYN_REPLAY_DIR) : path.join(ROOT, 'memory', 'replay');

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }

function safeId(value) {
  return String(value || '').replace(/[^A-Za-z0-9_.-]/g, '-');
}

function asStep(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function jobEvents(id) {
  return jobs.events(id, 5000).map((event) => ({ ...event, source: 'job' }));
}

function traceEvents(id) {
  return trace.read(id, 5000).map((event) => ({ ...event, source: 'trace' }));
}

function trajectoryEvents(id) {
  return trajectory.read(id, 5000).map((event) => ({ ...event, source: 'trajectory' }));
}

function auditEvents(id) {
  return audit.read({ id, limit: 5000 }).map((event) => ({ ...event, source: 'audit' }));
}

function normalize(event, index) {
  const step = asStep(event.step);
  const result = String(event.result == null ? '' : event.result);
  return {
    index,
    at: Number(event.ts) || 0,
    source: event.source || 'event',
    type: String(event.type || 'event'),
    step,
    tool: event.tool ? String(event.tool) : '',
    ok: event.ok == null ? null : Boolean(event.ok),
    text: String(event.text || event.output || event.message || result || '').replace(/\s+/g, ' ').trim().slice(0, 1200),
    event,
  };
}

function dedupe(events) {
  const seen = new Set();
  const out = [];
  for (const event of events) {
    const key = [event.at, event.type, event.step, event.tool, event.text].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  return out;
}

function inspect(id) {
  const key = String(id || '').trim();
  if (!key) return { ok: false, error: 'Replay id wajib diisi.' };
  const job = jobs.get(key);
  const traceEventsRaw = traceEvents(key);
  const jobEventsRaw = job ? jobEvents(key) : [];
  const trajectoryRaw = trajectoryEvents(key);
  const auditRaw = auditEvents(key);
  const events = dedupe([
    ...traceEventsRaw,
    ...jobEventsRaw,
    ...trajectoryRaw,
    ...auditRaw,
  ].map(normalize).sort((a, b) => a.at - b.at || a.index - b.index));
  if (!job && !events.length) return { ok: false, error: `Replay ${key} tidak ditemukan.` };
  const steps = [...new Set(events.map((event) => event.step).filter((step) => step != null))].sort((a, b) => a - b);
  const checkpoint = job?.checkpoint || null;
  const turn = checkpoints.listTurn(key);
  return {
    ok: true,
    id: key,
    kind: job ? 'job' : 'trace',
    job: job ? {
      id: job.id, type: job.type, title: job.title, state: job.state,
      attempts: job.attempts, workspace: job.workspace, model: job.model,
      createdAt: job.createdAt, updatedAt: job.updatedAt, checkpoint,
    } : null,
    checkpoint,
    steps,
    events,
    turns: turn,
    files: Array.from(new Set(turn.map((item) => item.path))),
    total: events.length,
  };
}

function list(limit = 30) {
  const items = new Map();
  for (const item of trace.list(limit)) {
    items.set(item.id, { id: item.id, kind: 'trace', updatedAt: new Date(item.updatedAt).toISOString(), size: item.size });
  }
  for (const item of trajectory.list(limit)) {
    if (!items.has(item.id)) items.set(item.id, { id: item.id, kind: 'trajectory', updatedAt: item.updatedAt, size: item.size });
  }
  for (const job of jobs.list({ limit })) {
    const current = items.get(job.id) || {};
    items.set(job.id, { ...current, id: job.id, kind: 'job', state: job.state, title: job.title, updatedAt: job.updatedAt });
  }
  for (const item of audit.list(limit)) {
    const current = items.get(item.id) || {};
    items.set(item.id, { ...current, id: item.id, kind: current.kind || 'audit', updatedAt: item.updatedAt, count: item.count });
  }
  return [...items.values()]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, limit);
}

function at(id, step, options = {}) {
  const data = inspect(id, options);
  if (!data.ok) return data;
  const target = asStep(step);
  if (target == null) return data;
  const events = data.events.filter((event) => event.step == null || event.step <= target);
  return { ...data, step: target, events, steps: data.steps.filter((item) => item <= target), total: events.length };
}

function fork(id, options = {}) {
  const job = jobs.get(id);
  if (!job) return { ok: false, error: `Job ${id} tidak ditemukan.` };
  const step = asStep(options.step);
  const checkpointStep = Number(job.checkpoint?.step) || 0;
  const checkpoint = job.checkpoint && (step == null || checkpointStep <= step) ? { ...job.checkpoint } : null;
  const warning = job.checkpoint && !checkpoint
    ? `Checkpoint ${job.id} berada di step ${checkpointStep}; fork step ${step} lebih awal, jadi job baru mulai dari prompt tanpa checkpoint.`
    : '';
  const next = jobs.create({
    type: options.type || job.type || 'delegate',
    title: options.title || `fork ${job.title || job.id}`.slice(0, 240),
    prompt: String(options.prompt || job.prompt || ''),
    priority: job.priority,
    parentId: job.id,
    deps: [],
    workspace: options.workspace || job.workspace,
    model: options.model || job.model,
    maxAttempts: options.maxAttempts || job.maxAttempts,
    tags: [...(job.tags || []), 'fork'],
    checkpoint,
    meta: { ...(job.meta || {}), forkedFrom: job.id, forkStep: step, forkedAt: new Date().toISOString() },
  });
  jobs.logEvent(next.id, { type: 'forked', from: job.id, step });
  return { ok: true, job: next, from: job.id, step, warning: warning || undefined };
}

function undo(id) {
  const key = String(id || '').trim();
  if (!key || key === 'last') {
    const turnId = checkpoints.lastTurn();
    if (!turnId) return { ok: false, error: 'Tidak ada turn untuk di-undo.' };
    return { ...checkpoints.undoTurn(turnId), turnId };
  }
  const turn = checkpoints.listTurn(key);
  if (turn.length) return { ...checkpoints.undoTurn(key), turnId: key };
  const job = jobs.get(key);
  if (job?.meta?.turnId) {
    return { ...checkpoints.undoTurn(job.meta.turnId), turnId: job.meta.turnId, jobId: key };
  }
  return { ok: false, error: `Checkpoint turn ${key} tidak ditemukan.` };
}

function redo(id) {
  return checkpoints.redoBatch(id || undefined);
}

function format(data) {
  if (!data || !data.ok) return data?.error || 'Replay tidak ditemukan.';
  const lines = [
    `Replay ${data.id} · ${data.kind} · ${data.total} event${data.job ? ` · ${data.job.state}` : ''}`,
  ];
  if (data.job) {
    lines.push(`job: ${data.job.title || data.job.id} · workspace=${data.job.workspace || '-'} · attempts=${data.job.attempts || 0}`);
  }
  if (data.checkpoint) lines.push(`checkpoint: step ${data.checkpoint.step ?? '-'} · ${data.checkpoint.summary || '-'}`);
  const limit = 200;
  for (const event of data.events.slice(-limit)) {
    const step = event.step == null ? '' : `#${event.step} `;
    const tool = event.tool ? ` ${event.tool}` : '';
    const ok = event.ok === false ? ' FAIL' : '';
    lines.push(`${step}${event.type}${tool}${ok}${event.text ? ` · ${event.text.slice(0, 240)}` : ''}`);
  }
  if (data.steps.length) lines.push(`steps: ${data.steps.join(', ')}`);
  return lines.join('\n');
}

function snapshot(id, options = {}) {
  ensure();
  const data = inspect(id, options);
  if (!data.ok) return data;
  const file = path.join(DIR, `${safeId(id)}-${Date.now().toString(36)}.json`);
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return { ok: true, id, file, total: data.total };
}

module.exports = { DIR, inspect, list, at, fork, undo, redo, format, snapshot, normalize, safeId, auditEvents };
