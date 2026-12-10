'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, '.exelyn', 'policy.json');

const DEFAULT = {
  default: 'allow',
  network: true,
  allow: [],
  deny: [],
  paths: { allow: [], deny: ['.env', '.env.*', '**/.env', '**/.env.*'] },
};

function readPolicy(cwd = process.cwd()) {
  const local = path.join(path.resolve(cwd), '.exelyn', 'policy.json');
  const file = fs.existsSync(local) ? local : FILE;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      ...DEFAULT,
      ...parsed,
      paths: { ...DEFAULT.paths, ...(parsed.paths || {}) },
    };
  } catch {
    return { ...DEFAULT };
  }
}

function globToRegExp(pattern) {
  const escaped = String(pattern || '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function matches(file, patterns = []) {
  const normalized = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return patterns.some((pattern) => {
    const value = String(pattern || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (normalized === value || normalized.startsWith(`${value}/`)) return true;
    try {
      return globToRegExp(value).test(normalized);
    } catch {
      return false;
    }
  });
}

function audit(entry, cwd = process.cwd()) {
  try {
    const file = process.env.EXELYN_POLICY_AUDIT || path.join(path.resolve(cwd), '.exelyn', 'audit', 'policy.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), ...entry })}\n`);
  } catch {}
}

function evaluate(tool, args = {}, ctx = {}) {
  const policy = readPolicy(ctx.workspace || process.cwd());
  if ((policy.deny || []).includes(tool)) {
    audit({ tool, args, decision: 'deny', reason: 'tool deny list' }, ctx.workspace);
    return { decision: 'deny', reason: `Tool ${tool} dilarang oleh policy.` };
  }
  if (policy.network === false && require('./offline').NETWORK_TOOLS.has(tool)) {
    audit({ tool, args, decision: 'deny', reason: 'network disabled' }, ctx.workspace);
    return { decision: 'deny', reason: `Network dimatikan oleh policy untuk tool ${tool}.` };
  }
  const rawCandidate = String(args.path || args.file || args.target || args.source || '');
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const candidate = path.isAbsolute(rawCandidate)
    ? path.relative(workspace, rawCandidate).replace(/\\/g, '/')
    : rawCandidate.replace(/\\/g, '/');
  if (candidate.startsWith('..') && !ctx.fullAccess && !ctx.allowOutside) {
    audit({ tool, args, decision: 'deny', reason: 'path outside workspace' }, ctx.workspace);
    return { decision: 'deny', reason: `Path ${rawCandidate} di luar workspace.` };
  }
  if (candidate) {
    if (matches(candidate, policy.paths?.deny || [])) {
      audit({ tool, args, decision: 'deny', reason: 'path deny list' }, ctx.workspace);
      return { decision: 'deny', reason: `Path ${candidate} dilarang oleh policy.` };
    }
    const allowed = policy.paths?.allow || [];
    if (allowed.length && !matches(candidate, allowed)) {
      audit({ tool, args, decision: 'deny', reason: 'path outside allow list' }, ctx.workspace);
      return { decision: 'deny', reason: `Path ${candidate} di luar allow list policy.` };
    }
  }
  return { decision: policy.default === 'deny' ? 'deny' : 'allow', reason: '' };
}

function status(cwd = process.cwd()) {
  const policy = readPolicy(cwd);
  return {
    file: fs.existsSync(path.join(path.resolve(cwd), '.exelyn', 'policy.json')) ? path.join(path.resolve(cwd), '.exelyn', 'policy.json') : FILE,
    default: policy.default,
    network: policy.network !== false,
    deny: policy.deny || [],
    paths: policy.paths || {},
    audit: path.join(path.resolve(cwd), '.exelyn', 'audit', 'policy.jsonl'),
  };
}

module.exports = { readPolicy, evaluate, status, matches, audit, FILE };
