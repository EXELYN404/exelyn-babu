'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_BLACKBOARD_DIR ? path.resolve(process.env.EXELYN_BLACKBOARD_DIR) : path.join(ROOT, 'memory', 'blackboard');
const FILE = path.join(DIR, 'board.json');
const STATES = new Set(['open', 'claimed', 'review', 'done', 'blocked']);

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }
function now() { return new Date().toISOString(); }
function id(prefix = 'task') { return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; }

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return data && Array.isArray(data.tasks) ? data : { version: 1, tasks: [] };
  } catch {
    return { version: 1, tasks: [] };
  }
}

function write(data) {
  ensure();
  const tmp = `${FILE}.${process.pid}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, ...data, updatedAt: now() }, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, FILE);
  return data;
}

function normalizeContract(contract = {}) {
  const value = contract && typeof contract === 'object' ? contract : {};
  return {
    goal: String(value.goal || value.prompt || '').slice(0, 4000),
    input: String(value.input || '').slice(0, 4000),
    output: String(value.output || 'result kerja that can diverifikasi.').slice(0, 1000),
    acceptance: Array.isArray(value.acceptance) ? value.acceptance.slice(0, 20) : (Array.isArray(value.required) ? value.required.slice(0, 20) : []),
    evidence: Array.isArray(value.evidence) ? value.evidence.slice(0, 20) : [],
  };
}

function create(input = {}) {
  const task = {
    id: input.id || id('task'),
    title: String(input.title || input.prompt || 'Task').slice(0, 240),
    prompt: String(input.prompt || input.task || '').trim(),
    contract: normalizeContract(input.contract || input),
    status: STATES.has(input.status) ? input.status : 'open',
    priority: Number(input.priority) || 0,
    owner: null,
    lease: null,
    jobId: null,
    result: null,
    evidence: [],
    artifacts: [],
    checks: [],
    review: null,
    history: [{ at: now(), event: 'created' }],
    createdAt: now(),
    updatedAt: now(),
  };
  if (!task.prompt) task.prompt = task.contract.goal || task.title;
  const data = read();
  data.tasks.push(task);
  write(data);
  return { ok: true, task };
}

function get(taskId) {
  return read().tasks.find((task) => task.id === taskId) || null;
}

function list(options = {}) {
  return read().tasks
    .filter((task) => !options.status || task.status === options.status)
    .sort((a, b) => (b.priority - a.priority) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, Math.max(1, Number(options.limit) || 100));
}

function update(taskId, patch = {}, event = '') {
  const data = read();
  const index = data.tasks.findIndex((task) => task.id === taskId);
  if (index === -1) return { ok: false, error: 'Task blackboard not found.' };
  const previous = data.tasks[index];
  const next = { ...previous, ...patch, updatedAt: now() };
  if (event) next.history = [...(previous.history || []), { at: now(), event, ...(patch.historyMeta || {}) }].slice(-100);
  data.tasks[index] = next;
  write(data);
  return { ok: true, task: next };
}

function claim(taskId, owner = `worker-${process.pid}`, ttlMs = 120000) {
  const task = get(taskId);
  if (!task) return { ok: false, error: 'Task blackboard not found.' };
  if (!['open', 'blocked'].includes(task.status)) return { ok: false, error: `Task cannot diklaim from status ${task.status}.` };
  if (task.lease && task.lease.expiresAt > Date.now() && task.owner !== owner) return { ok: false, error: 'Task still dipegang worker lain.' };
  return update(taskId, {
    status: 'claimed',
    owner,
    lease: { owner, expiresAt: Date.now() + Math.max(5000, Number(ttlMs) || 120000), at: now() },
  }, 'claimed');
}

function release(taskId, owner, status = 'open') {
  const task = get(taskId);
  if (!task) return { ok: false, error: 'Task blackboard not found.' };
  if (task.owner && owner && task.owner !== owner) return { ok: false, error: 'Task dipegang worker lain.' };
  return update(taskId, { status, owner: null, lease: null }, 'released');
}

function matchesContains(criterion, text) {
  const value = String(criterion || '').trim();
  if (!value) return false;
  if (text.toLowerCase().includes(value.toLowerCase())) return true;
  const functionCheck = value.match(/^(?:fungsi|function)\s+([A-Za-z_$][\w$]*)\s+(?:ada|exists?)$/i);
  if (functionCheck) {
    const name = functionCheck[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b(?:function\\s+${name}\\b|(?:const|let|var)\\s+${name}\\s*=|\\b${name}\\s*\\()`).test(text);
  }
  return false;
}

function checkAcceptance(contract, output, evidence = []) {
  const criteria = contract?.acceptance || [];
  const text = `${output || ''}\n${(evidence || []).join('\n')}`;
  return criteria.map((criterion, index) => {
    if (typeof criterion === 'string') {
      return { index, type: 'contains', value: criterion, ok: matchesContains(criterion, text) };
    }
    if (criterion && typeof criterion === 'object') {
      const type = String(criterion.type || (criterion.regex ? 'regex' : criterion.file ? 'file' : 'contains'));
      const value = String(criterion.value || criterion.regex || criterion.file || criterion.contains || '');
      if (type === 'regex') {
        let ok = false;
        try { ok = new RegExp(value, 'i').test(text); } catch {}
        return { index, type, value, ok };
      }
      if (type === 'file') {
        return { index, type, value, ok: (evidence || []).some((item) => String(item).includes(value)) };
      }
      return { index, type: 'contains', value, ok: matchesContains(value, text) };
    }
    return { index, type: 'unknown', ok: false };
  });
}

function submit(taskId, result = {}, owner = '') {
  const task = get(taskId);
  if (!task) return { ok: false, error: 'Task blackboard not found.' };
  if (task.owner && owner && task.owner !== owner) return { ok: false, error: 'Task dipegang worker lain.' };
  const output = redactSecrets(String(result.output || result.text || '')).slice(0, 20000);
  const evidence = (Array.isArray(result.evidence) ? result.evidence : []).map((item) => redactSecrets(String(item)).slice(0, 2000));
  const artifacts = (Array.isArray(result.artifacts) ? result.artifacts : result.files || []).map(String);
  const checks = checkAcceptance(task.contract, output, evidence);
  return update(taskId, {
    status: 'review',
    owner: null,
    lease: null,
    result: output,
    evidence,
    artifacts,
    checks,
  }, 'submitted', { historyMeta: { checks: checks.filter((item) => !item.ok).length } });
}

function review(taskId, decision = 'approve', note = '') {
  const task = get(taskId);
  if (!task) return { ok: false, error: 'Task blackboard not found.' };
  if (task.status !== 'review') return { ok: false, error: `Task not yet siap review (status ${task.status}).` };
  const value = String(decision || '').toLowerCase();
  const approved = /^(approve|approved|done|ok|yes)$/.test(value);
  const changes = /^(changes|change|reject|revise|revision|no)$/.test(value);
  if (!approved && !changes) return { ok: false, error: 'decision must approve or changes.' };
  const failed = (task.checks || []).filter((item) => !item.ok);
  if (approved && failed.length) return { ok: false, error: `contract not yet terpenuhi: ${failed.map((item) => item.value || item.type).join(', ')}` };
  return update(taskId, {
    status: approved ? 'done' : 'open',
    review: { decision: approved ? 'approved' : 'changes', note: String(note || '').slice(0, 2000), at: now() },
    owner: null,
    lease: null,
  }, approved ? 'approved' : 'changes-requested');
}

function promptFor(task) {
  const contract = task.contract || {};
  return [
    'work on SATU TASK BLACKBOARD BERIKUT.',
    `Judul: ${task.title}`,
    `Tujuan: ${task.prompt}`,
    contract.input ? `input: ${contract.input}` : '',
    `output wajib: ${contract.output}`,
    contract.acceptance.length ? `criteria received:\n${contract.acceptance.map((item) => `- ${typeof item === 'string' ? item : item.value || item.regex || item.file || JSON.stringify(item)}`).join('\n')}` : '',
    'Include verification evidence (test/command/file output) in the final answer. Do not merely claim completion.',
  ].filter(Boolean).join('\n\n');
}

async function run(taskId, ctx = {}) {
  const task = get(taskId);
  if (!task) return { ok: false, error: 'Task blackboard not found.' };
  const claimed = claim(taskId, ctx.owner || `blackboard-${process.pid}`, ctx.leaseMs);
  if (!claimed.ok) return claimed;
  const delegation = require('./delegation');
  const queued = delegation.enqueue(promptFor(task), {
    type: 'delegate',
    title: `blackboard: ${task.title}`.slice(0, 240),
    priority: task.priority,
    workspace: ctx.workspace,
    model: ctx.model,
    tags: ['blackboard', task.id],
    meta: { blackboardTask: task.id, turnId: ctx.turnId || null },
  });
  if (!queued.ok) {
    release(taskId, claimed.task.owner);
    return queued;
  }
  update(taskId, { jobId: queued.job.id }, 'job-created');
  const runResult = await delegation.runJob(queued.job.id, {
    ...ctx,
    maxSteps: Math.max(1, Math.min(24, Number(ctx.maxSteps) || 8)),
    onEvent: (event) => {
      if (typeof ctx.onEvent === 'function') ctx.onEvent({ ...event, blackboardTask: taskId });
    },
  });
  if (!runResult.ok) {
    release(taskId, claimed.task.owner, 'open');
    return { ...runResult, task: get(taskId) };
  }
  const submitted = submit(taskId, {
    output: runResult.result?.output || runResult.job?.result || '',
    evidence: runResult.result?.verification || runResult.result?.steps?.map((step) => step.summary) || [],
    artifacts: runResult.job?.artifacts || runResult.result?.savedFiles || [],
  }, claimed.task.owner);
  return { ...submitted, job: runResult.job, result: runResult.result };
}

async function runMany(taskIds, ctx = {}, concurrency = 3) {
  const queue = [...taskIds];
  const results = [];
  async function worker() {
    while (queue.length) results.push(await run(queue.shift(), ctx));
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, Number(concurrency) || 3)) }, worker));
  return results;
}

function summary() {
  const counts = {};
  for (const task of read().tasks) counts[task.status] = (counts[task.status] || 0) + 1;
  return { total: Object.values(counts).reduce((sum, value) => sum + value, 0), counts };
}

function format(task) {
  if (!task) return 'Task blackboard not found.';
  const lines = [
    `${task.id} · ${task.status} · ${task.title}`,
    `owner: ${task.owner || '-'} · job: ${task.jobId || '-'}`,
    `goal: ${task.prompt}`,
    `output: ${task.contract?.output || '-'}`,
    `acceptance: ${(task.contract?.acceptance || []).map((item) => typeof item === 'string' ? item : item.value || item.regex || item.file).join(' | ') || '-'}`,
  ];
  if (task.checks?.length) lines.push(`checks: ${task.checks.map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.value || item.type}`).join(' · ')}`);
  if (task.result) lines.push('', task.result.slice(0, 3000));
  if (task.review) lines.push('', `review: ${task.review.decision}${task.review.note ? ` · ${task.review.note}` : ''}`);
  return lines.join('\n');
}

function formatList(tasks) {
  if (!tasks.length) return 'Blackboard is empty.';
  return tasks.map((task) => `${task.status.padEnd(8)} ${task.id}  ${task.title}${task.owner ? `  @${task.owner}` : ''}`).join('\n');
}

module.exports = { DIR, FILE, STATES, create, get, list, update, claim, release, submit, review, run, runMany, summary, format, formatList, checkAcceptance, promptFor };
