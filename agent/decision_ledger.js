'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_DECISION_DIR ? path.resolve(process.env.EXELYN_DECISION_DIR) : path.join(ROOT, 'memory', 'decisions');

function enabled(ctx = {}) {
  return process.env.EXELYN_DECISION_LEDGER !== '0' && ctx.decisionLedger !== false;
}

function workspaceKey(ctx = {}) {
  return crypto.createHash('sha1').update(path.resolve(ctx.workspace || process.cwd())).digest('hex').slice(0, 16);
}

function fileFor(ctx = {}) {
  return path.join(DIR, `${workspaceKey(ctx)}.jsonl`);
}

function ensure(ctx = {}) {
  fs.mkdirSync(DIR, { recursive: true });
  return fileFor(ctx);
}

function record({ runId, goal, decision, alternatives = [], evidence = [], outcome = 'unknown', proofRoot = '', confidence = 0.7 }, ctx = {}) {
  if (!enabled(ctx)) return null;
  const node = {
    id: `decision-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ts: new Date().toISOString(),
    runId: String(runId || ''),
    goal: redactSecrets(String(goal || '')).slice(0, 2000),
    decision: redactSecrets(String(decision || '')).slice(0, 4000),
    alternatives: (Array.isArray(alternatives) ? alternatives : []).map((item) => redactSecrets(String(item)).slice(0, 500)).slice(0, 12),
    evidence: (Array.isArray(evidence) ? evidence : []).map((item) => String(item).slice(0, 300)).slice(0, 20),
    outcome: String(outcome || 'unknown'),
    proofRoot: String(proofRoot || ''),
    confidence: Math.max(0, Math.min(1, Number(confidence) || 0.7)),
  };
  fs.appendFileSync(ensure(ctx), `${JSON.stringify(node)}\n`, 'utf8');
  return node;
}

function read(ctx = {}, limit = 5000) {
  try {
    return fs.readFileSync(fileFor(ctx), 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function why(query, ctx = {}, limit = 10) {
  const needle = String(query || '').toLowerCase();
  return read(ctx)
    .filter((node) => !needle || `${node.goal} ${node.decision} ${node.alternatives.join(' ')}`.toLowerCase().includes(needle))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
    .slice(0, limit);
}

function status(ctx = {}) {
  const nodes = read(ctx);
  return {
    enabled: enabled(ctx),
    file: fileFor(ctx),
    total: nodes.length,
    latest: nodes[nodes.length - 1] || null,
  };
}

module.exports = { enabled, DIR, record, read, why, status, fileFor };
