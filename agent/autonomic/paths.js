'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(process.env.EXELYN_AUTONOMIC_ROOT || path.join(__dirname, '..', '..'));
const BASE = process.env.EXELYN_AUTONOMIC_DIR
  ? path.resolve(process.env.EXELYN_AUTONOMIC_DIR)
  : path.join(ROOT, 'memory', 'autonomic');

const DIRS = {
  base: BASE,
  proposals: path.join(BASE, 'proposals'),
  proofs: path.join(BASE, 'proofs'),
  sandbox: path.join(BASE, 'sandbox'),
  worktrees: path.join(ROOT, '.exelyn', 'worktrees'),
};

const FILES = {
  telemetry: path.join(BASE, 'telemetry.db'),
  telemetryFallback: path.join(BASE, 'telemetry.jsonl'),
  selfModel: path.join(BASE, 'self_model.json'),
  queue: path.join(BASE, 'evolution_queue.json'),
  reflections: path.join(BASE, 'reflections.jsonl'),
  metrics: path.join(BASE, 'metrics.json'),
  changelog: path.join(BASE, 'evolution_changelog.md'),
  trustLock: path.join(BASE, 'trust_kernel.lock'),
  freeze: path.join(BASE, 'freeze.json'),
  guardian: path.join(BASE, 'guardian.json'),
  approvals: path.join(BASE, 'approvals.json'),
  worker: path.join(BASE, 'worker.lock'),
};

function enabled() {
  if (process.env.EXELYN_AUTONOMIC === '0') return false;
  if (process.env.NODE_TEST_CONTEXT && process.env.EXELYN_AUTONOMIC_TEST !== '1') return false;
  return true;
}

function ensure() {
  for (const dir of [DIRS.base, DIRS.proposals, DIRS.proofs, DIRS.sandbox]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(FILES.changelog)) {
    fs.writeFileSync(FILES.changelog, '# Autonomic Evolution Changelog\n\n', 'utf8');
  }
  return DIRS.base;
}

function id(prefix = 'evo') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function append(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, text, 'utf8');
}

module.exports = { ROOT, BASE, DIRS, FILES, enabled, ensure, id, readJson, writeJson, append };
