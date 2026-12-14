'use strict';

const crypto = require('crypto');
const paths = require('./paths');
const policy = require('./policy');

const ACTIVE = new Set(['queued', 'approved', 'running', 'waiting_clean']);
const TERMINAL = new Set(['done', 'failed', 'rejected', 'dead', 'rolled_back']);

function read() {
  const data = paths.readJson(paths.FILES.queue, { version: 1, proposals: [] });
  if (!data || !Array.isArray(data.proposals)) return { version: 1, proposals: [] };
  return data;
}

function write(data) {
  paths.writeJson(paths.FILES.queue, { version: 1, updatedAt: new Date().toISOString(), proposals: data.proposals || [] });
}

function fingerprint(proposal) {
  const text = [
    proposal.kind || '',
    proposal.problem || '',
    proposal.rootCause || '',
    ...(proposal.affectedFiles || []),
  ].join('|');
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 20);
}

function priority(proposal) {
  const impact = Math.max(0, Math.min(1, Number(proposal.impact) || 0.5));
  const recurrence = Math.max(1, Number(proposal.recurrence) || 1);
  const confidence = Math.max(0, Math.min(1, Number(proposal.confidence) || 0.5));
  const riskWeight = proposal.risk === 'red' ? 0.15 : proposal.risk === 'yellow' ? 0.6 : 1;
  return Number(((impact * recurrence * confidence) / riskWeight).toFixed(4));
}

function enqueue(input = {}) {
  if (!paths.enabled()) return null;
  paths.ensure();
  const data = read();
  const affectedFiles = Array.isArray(input.affectedFiles) ? input.affectedFiles : [];
  const zone = input.zone || policy.classify(affectedFiles).zone;
  const fp = input.fingerprint || fingerprint(input);
  const existing = data.proposals.find((item) => item.fingerprint === fp && (ACTIVE.has(item.status) || item.status === 'waiting_human'));
  if (existing) return existing;
  const proposal = {
    id: input.id || paths.id('evo'),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    fingerprint: fp,
    kind: input.kind || 'bugfix',
    problem: String(input.problem || 'Unknown problem'),
    rootCause: String(input.rootCause || ''),
    evidence: Array.isArray(input.evidence) ? input.evidence.slice(0, 20) : [],
    affectedFiles,
    proposedChange: String(input.proposedChange || ''),
    changes: Array.isArray(input.changes) ? input.changes : [],
    patch: String(input.patch || ''),
    tests: Array.isArray(input.tests) ? input.tests : [],
    behaviorCommand: String(input.behaviorCommand || ''),
    toolSpec: input.toolSpec || null,
    skillSpec: input.skillSpec || null,
    risk: zone,
    zone,
    requiresHuman: input.requiresHuman == null ? zone === 'red' : Boolean(input.requiresHuman),
    blastRadius: String(input.blastRadius || (zone === 'red' ? 'high' : zone === 'yellow' ? 'medium' : 'low')),
    rollbackPlan: String(input.rollbackPlan || 'Remove worktree, delete branch, restore pre-merge HEAD.'),
    expectedBenefit: String(input.expectedBenefit || ''),
    confidence: Number.isFinite(Number(input.confidence)) ? Number(input.confidence) : 0.5,
    impact: Number.isFinite(Number(input.impact)) ? Number(input.impact) : 0.5,
    recurrence: Number(input.recurrence) || 1,
    attempts: 0,
    status: 'queued',
    priority: 0,
    approvedBy: '',
    approvedAt: '',
    rejectionReason: '',
    result: null,
  };
  proposal.priority = priority(proposal);
  if (proposal.requiresHuman) proposal.status = 'waiting_human';
  data.proposals.push(proposal);
  write(data);
  return proposal;
}

function list(limit = 50) {
  return read().proposals.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)).slice(0, Math.max(1, Number(limit) || 50));
}

function get(id) {
  return read().proposals.find((item) => item.id === id) || null;
}

function update(id, patch = {}) {
  const data = read();
  const index = data.proposals.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const current = data.proposals[index];
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  if (patch.risk || patch.zone) next.priority = priority(next);
  data.proposals[index] = next;
  write(data);
  return next;
}

function nextAuto() {
  const data = read();
  return data.proposals
    .filter((item) => item.status === 'queued' && !item.requiresHuman)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))[0] || null;
}

function nextHuman() {
  return read().proposals.filter((item) => item.status === 'waiting_human').sort((a, b) => (b.priority || 0) - (a.priority || 0))[0] || null;
}

function approve(id, decision, by = 'user', reason = '') {
  const current = get(id);
  if (!current) return null;
  if (decision === 'reject') {
    return update(id, { status: 'rejected', rejectionReason: String(reason || ''), approvedBy: String(by || 'user'), approvedAt: new Date().toISOString() });
  }
  return update(id, { status: 'queued', requiresHuman: false, approvedBy: String(by || 'user'), approvedAt: new Date().toISOString() });
}

function fail(id, error, attempts) {
  const current = get(id);
  if (!current) return null;
  const count = Number(attempts == null ? (current.attempts || 0) + 1 : attempts);
  return update(id, {
    attempts: count,
    status: count >= 3 ? 'dead' : 'failed',
    result: { ok: false, error: String(error || 'failed'), at: new Date().toISOString() },
  });
}

function status() {
  const proposals = read().proposals;
  return {
    file: paths.FILES.queue,
    total: proposals.length,
    queued: proposals.filter((item) => item.status === 'queued').length,
    waitingHuman: proposals.filter((item) => item.status === 'waiting_human').length,
    running: proposals.filter((item) => item.status === 'running').length,
    done: proposals.filter((item) => item.status === 'done').length,
    failed: proposals.filter((item) => item.status === 'failed' || item.status === 'dead').length,
    recent: list(5),
  };
}

module.exports = { ACTIVE, TERMINAL, read, write, enqueue, list, get, update, nextAuto, nextHuman, approve, fail, priority, fingerprint, status };
