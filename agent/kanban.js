'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const jobs = require('./job_store');
const delegation = require('./delegation');
const worktree = require('./worktree');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_KANBAN_DIR ? path.resolve(process.env.EXELYN_KANBAN_DIR) : path.join(ROOT, 'memory', 'kanban');
const FILE = path.join(DIR, 'board.json');
const COLUMNS = ['backlog', 'ready', 'running', 'review', 'done', 'blocked'];
let workerTimer = null;

function now() { return new Date().toISOString(); }
function ensure() { fs.mkdirSync(DIR, { recursive: true }); }

function withLock(fn) {
  ensure();
  const lock = path.join(DIR, '.lock');
  const started = Date.now();
  let fd;
  while (Date.now() - started < 3000) {
    try {
      fd = fs.openSync(lock, 'wx');
      break;
    } catch {
      const stale = (() => {
        try { return Date.now() - fs.statSync(lock).mtimeMs > 5000; } catch { return true; }
      })();
      if (stale) { try { fs.unlinkSync(lock); } catch {} }
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try { return fn(); } finally {
    if (fd != null) {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(lock); } catch {}
    }
  }
}
function read() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { cards: Array.isArray(data.cards) ? data.cards : [], updatedAt: data.updatedAt || now() };
  } catch {
    return { cards: [], updatedAt: now() };
  }
}
function write(board) {
  ensure();
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ ...board, updatedAt: now() }, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, FILE);
  return board;
}
function id() { return `card-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; }

function create(input = {}) {
  return withLock(() => {
    const board = read();
    const card = {
      id: id(),
      title: String(input.title || input.prompt || '').slice(0, 200),
      prompt: String(input.prompt || input.task || '').trim(),
      column: COLUMNS.includes(input.column) ? input.column : 'ready',
      priority: Number(input.priority) || 0,
      deps: Array.isArray(input.deps) ? input.deps.map(String) : [],
      workspace: input.workspace || '',
      baseWorkspace: input.baseWorkspace || '',
      model: input.model || '',
      jobId: null,
      lease: null,
      attempts: 0,
      reviewNotes: '',
      artifacts: [],
      history: [{ at: now(), event: 'created', column: input.column || 'ready' }],
      createdAt: now(),
      updatedAt: now(),
    };
    if (!card.prompt) return { ok: false, error: 'prompt card wajib diisi.' };
    board.cards.push(card);
    write(board);
    return { ok: true, card };
  });
}

function list(options = {}) {
  const board = read();
  return board.cards
    .filter((card) => !options.column || card.column === options.column)
    .sort((a, b) => (b.priority - a.priority) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

function get(cardId) {
  return read().cards.find((card) => card.id === cardId) || null;
}

function update(cardId, patch, event = '') {
  return withLock(() => {
    const board = read();
    const index = board.cards.findIndex((card) => card.id === cardId);
    if (index === -1) return { ok: false, error: 'card not found.' };
    const card = { ...board.cards[index], ...patch, updatedAt: now() };
    if (event) card.history = [...(card.history || []), { at: now(), event, column: card.column }];
    board.cards[index] = card;
    write(board);
    return { ok: true, card };
  });
}

function dependenciesDone(card) {
  return (card.deps || []).every((dep) => {
    const target = get(dep);
    return target && target.column === 'done';
  });
}

function claim(cardId, owner = `kanban-${process.pid}`) {
  return withLock(() => {
    const board = read();
    const index = board.cards.findIndex((card) => card.id === cardId);
    if (index === -1) return { ok: false, error: 'card not found.' };
    const card = board.cards[index];
    if (card.column !== 'ready') return { ok: false, error: `card is not ready: ${card.column}` };
    if (!dependenciesDone(card)) return { ok: false, error: 'dependency not complete.' };
    if (card.lease && card.lease.expiresAt > Date.now()) return { ok: false, error: 'card dipegang worker lain.' };
    const next = {
      ...card,
      column: 'running',
      lease: { owner, expiresAt: Date.now() + 60000 },
      attempts: (card.attempts || 0) + 1,
      updatedAt: now(),
      history: [...(card.history || []), { at: now(), event: 'claimed', column: 'running' }],
    };
    board.cards[index] = next;
    write(board);
    return { ok: true, card: next };
  });
}

function release(cardId, column = 'ready', patch = {}) {
  return update(cardId, { column, lease: null, ...patch }, `released:${column}`);
}

function addArtifact(cardId, artifact) {
  const card = get(cardId);
  if (!card) return { ok: false, error: 'card not found.' };
  return update(cardId, { artifacts: [...(card.artifacts || []), String(artifact)] }, 'artifact');
}

function review(cardId, decision, note = '') {
  const card = get(cardId);
  if (!card) return { ok: false, error: 'card not found.' };
  if (card.column !== 'review') return { ok: false, error: `card not yet in review: ${card.column}` };
  const approved = /^(approve|ok|done|lulus)$/i.test(String(decision || ''));
  return update(cardId, {
    column: approved ? 'done' : 'ready',
    reviewNotes: String(note || ''),
    lease: null,
  }, approved ? 'approved' : 'changes-requested');
}

function merge(cardId, options = {}) {
  const card = get(cardId);
  if (!card) return { ok: false, error: 'card not found.' };
  if (!card.workspace) return { ok: false, error: 'card has no worktree.' };
  let branch;
  try {
    branch = execFileSync('git', ['-C', card.workspace, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['-C', options.cwd || ROOT, 'merge', '--no-ff', branch, '-m', `Kanban: ${card.title}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message).trim().slice(0, 1000) };
  }
  if (options.remove !== false) worktree.remove(card.workspace, { cwd: options.cwd || ROOT });
  update(cardId, { reviewNotes: `${card.reviewNotes || ''}
merged ${branch}`.trim() }, 'merged');
  return { ok: true, branch, card: get(cardId) };
}

function commitWorkspace(cwd, message) {
  try {
    const status = execFileSync('git', ['-C', cwd, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    if (!status) return { ok: true, committed: false };
    execFileSync('git', ['-C', cwd, 'add', '-A'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['-C', cwd, 'commit', '-m', message], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const hash = execFileSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    return { ok: true, committed: true, hash };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message).trim().slice(0, 1000) };
  }
}

function prepareWorkspace(card) {
  if (card.workspace) return { workspace: card.workspace };
  const base = card.baseWorkspace || ROOT;
  const result = worktree.create(`kanban-${card.id}`, { cwd: base });
  return result.ok ? { workspace: result.path, worktree: result } : { workspace: base, worktree: null };
}

async function runCard(cardId, ctx = {}) {
  const claimed = claim(cardId, `kanban-${process.pid}`);
  if (!claimed.ok) return claimed;
  const card = claimed.card;
  const prepared = ctx.isolate === false ? { workspace: card.workspace || ctx.workspace || ROOT } : prepareWorkspace(card);
  const job = jobs.create({
    type: 'kanban',
    title: card.title,
    prompt: card.prompt,
    parentId: card.id,
    workspace: prepared.workspace,
    model: card.model,
    maxAttempts: 3,
    meta: { cardId, worktree: prepared.worktree?.path || null },
  });
  update(cardId, { jobId: job.id, ...(prepared.worktree || card.workspace ? { workspace: prepared.workspace } : {}) }, 'job-created');
  const result = await delegation.runJob(job.id, {
    ...ctx,
    autoApprove: ctx.autoApprove !== false,
    approvalMode: ctx.approvalMode || 'auto',
    workspace: prepared.workspace,
    onEvent: (event) => {
      if (typeof ctx.onEvent === 'function') ctx.onEvent({ ...event, cardId });
    },
  });
  if (result.ok) {
    const commit = prepared.worktree || card.workspace
      ? commitWorkspace(prepared.workspace, `Kanban: ${card.title}`)
      : { ok: true, committed: false };
    update(cardId, {
      column: 'review',
      lease: null,
      artifacts: result.job?.artifacts || result.result?.savedFiles || [],
      reviewNotes: commit.committed ? `commit ${commit.hash}` : commit.error ? `commit failed: ${commit.error}` : '',
    }, 'review');
  } else {
    const current = get(cardId);
    const retry = (current?.attempts || 1) < 3;
    release(cardId, retry ? 'ready' : 'blocked', {
      reviewNotes: String(result.error || result.result?.error || 'Worker failed.'),
    });
  }
  return { ...result, card: get(cardId) };
}

function recover() {
  const board = read();
  const recovered = [];
  for (const card of board.cards) {
    if (card.column !== 'running') continue;
    if (card.lease && card.lease.expiresAt > Date.now()) continue;
    const next = (card.attempts || 0) >= 3 ? 'blocked' : 'ready';
    update(card.id, { column: next, lease: null }, `recovered:${next}`);
    recovered.push(card.id);
  }
  return recovered;
}

function startWorker(options = {}) {
  if (workerTimer) return { ok: true, already: true };
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || 2));
  const active = new Set();
  const intervalMs = Math.max(1000, Number(options.intervalMs) || 3000);
  workerTimer = setInterval(() => {
    recover();
    const slots = concurrency - active.size;
    if (slots <= 0) return;
    const ready = list({ column: 'ready' })
      .filter((card) => dependenciesDone(card) && !active.has(card.id))
      .slice(0, slots);
    for (const card of ready) {
      active.add(card.id);
      runCard(card.id, options).catch(() => {}).finally(() => active.delete(card.id));
    }
  }, intervalMs);
  workerTimer.unref?.();
  return { ok: true, concurrency, intervalMs };
}

function stopWorker() {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
  return { ok: true };
}

function board() {
  const cards = list();
  return {
    total: cards.length,
    columns: Object.fromEntries(COLUMNS.map((column) => [column, cards.filter((card) => card.column === column).length])),
    cards: cards.map((card) => ({
      id: card.id, title: card.title, column: card.column, priority: card.priority,
      deps: card.deps, jobId: card.jobId, attempts: card.attempts, artifacts: card.artifacts,
    })),
  };
}

module.exports = {
  ROOT, DIR, FILE, COLUMNS,
  create, list, get, update, claim, release, review, addArtifact,
  runCard, recover, startWorker, stopWorker, board, dependenciesDone, merge,
};
