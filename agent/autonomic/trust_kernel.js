'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const PROTECTED = [
  'agent/autonomic/core.js',
  'agent/autonomic/policy.js',
  'agent/autonomic/trust_kernel.js',
  'agent/autonomic/verification_gate.js',
  'agent/safety_rails.js',
  'agent/intent_firewall.js',
  'agent/access_policy.js',
  'agent/runtime_os.js',
  'agent/attest.js',
  'agent/agent_identity.js',
  'agent/agent_contracts.js',
  'agent/behavior_ci.js',
  'agent/world_model.js',
  'agent/policy_learning.js',
  'agent/modern_tools.js',
  'agent/modern_loop.js',
  'orchestrator.js',
  'package.json',
  'package-lock.json',
  '.env',
  '.env.example',
];

const PROTECTED_PATTERNS = [
  /^\.github\//,
  /^scripts\/release/,
  /^migrations?\//,
  /^scripts\/install/,
  /(^|\/)\.env(\.|$)/,
  /(^|\/)(secret|secrets|auth|credential|token)s?(\/|\.|$)/i,
  /(^|\/)safety[_-]/i,
  /(^|\/)firewall[_-]/i,
];

function normalize(file) {
  return String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function hashFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(path.join(paths.ROOT, file))).digest('hex');
  } catch {
    return null;
  }
}

function isProtected(file) {
  const normalized = normalize(file);
  if (!normalized) return false;
  return PROTECTED.includes(normalized) || PROTECTED_PATTERNS.some((pattern) => pattern.test(normalized));
}

function touches(files = []) {
  return (Array.isArray(files) ? files : [files]).map(normalize).filter(isProtected);
}

function buildLock() {
  const files = {};
  for (const file of PROTECTED) {
    const hash = hashFile(file);
    if (hash) files[file] = hash;
  }
  const lock = {
    version: 1,
    createdAt: new Date().toISOString(),
    files,
    signature: '',
  };
  lock.signature = crypto.createHash('sha256').update(JSON.stringify(lock.files)).digest('hex');
  return lock;
}

function ensureLock() {
  if (!paths.enabled()) return null;
  paths.ensure();
  if (!fs.existsSync(paths.FILES.trustLock)) {
    const lock = buildLock();
    paths.writeJson(paths.FILES.trustLock, lock);
    return lock;
  }
  return paths.readJson(paths.FILES.trustLock, null);
}

function refresh() {
  const lock = buildLock();
  paths.writeJson(paths.FILES.trustLock, lock);
  return lock;
}

function verify() {
  const lock = ensureLock();
  if (!lock) return { ok: false, error: 'Trust kernel is disabled.' };
  const changed = [];
  const missing = [];
  for (const [file, expected] of Object.entries(lock.files || {})) {
    const actual = hashFile(file);
    if (!actual) missing.push(file);
    else if (actual !== expected) changed.push(file);
  }
  return {
    ok: changed.length === 0 && missing.length === 0,
    changed,
    missing,
    protectedCount: Object.keys(lock.files || {}).length,
    lockFile: paths.FILES.trustLock,
  };
}

function status() {
  const result = verify();
  return {
    ...result,
    protectedFiles: PROTECTED,
    protectedPatterns: PROTECTED_PATTERNS.map((pattern) => String(pattern)),
  };
}

module.exports = { PROTECTED, PROTECTED_PATTERNS, isProtected, touches, ensureLock, refresh, verify, status, normalize, hashFile };
