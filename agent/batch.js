'use strict';

const fs = require('fs');
const path = require('path');
const jobs = require('./job_store');
const delegation = require('./delegation');
const trajectory = require('./trajectory');

const RESULT_DIR = process.env.EXELYN_BATCH_DIR || path.join(path.resolve(__dirname, '..'), 'memory', 'batches');

function normalize(input) {
  if (typeof input === 'string') return { prompt: input.trim(), tags: [], meta: {} };
  if (!input || typeof input !== 'object') return null;
  return {
    prompt: String(input.prompt || input.task || '').trim(),
    title: String(input.title || input.id || input.prompt || '').slice(0, 160),
    model: input.model || '',
    expected: input.expected ?? input.expect ?? null,
    tags: Array.isArray(input.tags) ? input.tags : [],
    meta: input.meta || {},
  };
}

function readInputs(file) {
  const raw = fs.readFileSync(file, 'utf8');
  if (String(file).endsWith('.jsonl')) {
    return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  }
  if (String(file).endsWith('.json')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  return raw.split('\n').filter((line) => line.trim()).map((line) => ({ prompt: line.trim() }));
}

async function run(inputs, options = {}) {
  const list = (Array.isArray(inputs) ? inputs : [inputs]).map(normalize).filter((item) => item && item.prompt);
  if (!list.length) return { ok: false, error: 'Batch kosong.' };
  const runId = `batch-${Date.now().toString(36)}`;
  const created = list.map((item, index) => jobs.create({
    type: 'batch',
    title: item.title || `Batch ${index + 1}`,
    prompt: item.prompt,
    priority: options.priority,
    workspace: options.workspace,
    model: item.model || options.model,
    maxAttempts: options.maxAttempts,
    tags: [...(options.tags || []), ...item.tags],
    meta: { runId, index, expected: item.expected, ...item.meta },
  }));
  for (const job of created) trajectory.append(runId, { type: 'queued', jobId: job.id, prompt: job.prompt });
  const results = await delegation.runMany(created.map((job) => job.id), {
    ...options,
    maxSteps: options.maxSteps,
    onEvent: (event) => {
      trajectory.append(runId, { jobId: event.jobId, ...event });
      if (typeof options.onEvent === 'function') options.onEvent(event);
    },
  }, Math.max(1, Math.min(16, Number(options.concurrency) || 2)));
  const byId = new Map(results.map((result) => [result.job?.id, result]));
  const output = created.map((job, index) => {
    const result = byId.get(job.id) || {};
    return {
      jobId: job.id,
      prompt: list[index]?.prompt,
      expected: list[index]?.expected,
      ok: Boolean(result.ok),
      output: result.result?.output || result.job?.result || '',
      error: result.error || result.job?.error || '',
    };
  });
  trajectory.append(runId, { type: 'finished', total: output.length, ok: output.filter((item) => item.ok).length });
  const summary = {
    ok: output.some((item) => item.ok),
    runId,
    total: output.length,
    passed: output.filter((item) => item.ok).length,
    results: output,
  };
  fs.mkdirSync(RESULT_DIR, { recursive: true });
  fs.writeFileSync(resultFile(runId), JSON.stringify(summary, null, 2));
  return summary;
}

function resultFile(runId) {
  return path.join(RESULT_DIR, `${String(runId || '').replace(/[^A-Za-z0-9_.-]/g, '-')}.json`);
}

function loadResult(runId) {
  try {
    return JSON.parse(fs.readFileSync(resultFile(runId), 'utf8'));
  } catch {
    return null;
  }
}

function listResults(limit = 20) {
  try {
    return fs.readdirSync(RESULT_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const file = path.join(RESULT_DIR, name);
        const stat = fs.statSync(file);
        return { runId: name.replace(/\.json$/, ''), file, updatedAt: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function evaluateRun(runId, criteria = {}) {
  const result = loadResult(runId);
  if (!result) return { ok: false, error: `Batch ${runId} tidak ditemukan.` };
  return { ...evaluate(result.results, criteria), runId };
}

async function runFile(file, options = {}) {
  return run(readInputs(file), { ...options, source: file });
}

function evaluate(results, criteria = {}) {
  const checks = [];
  for (const item of results || []) {
    const text = String(item.output || '');
    const contains = criteria.contains ? text.includes(String(criteria.contains)) : true;
    const notContains = criteria.notContains ? !text.includes(String(criteria.notContains)) : true;
    const minLength = criteria.minLength ? text.length >= Number(criteria.minLength) : true;
    checks.push({
      jobId: item.jobId,
      ok: Boolean(item.ok && contains && notContains && minLength),
      contains,
      notContains,
      minLength,
    });
  }
  return {
    total: checks.length,
    passed: checks.filter((item) => item.ok).length,
    failed: checks.filter((item) => !item.ok).length,
    checks,
  };
}

module.exports = { RESULT_DIR, run, runFile, readInputs, evaluate, evaluateRun, loadResult, listResults, normalize };
