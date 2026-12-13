'use strict';

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, '.exelyn', 'policy.json');
const DEFAULT = {
  version: 1,
  default: 'allow',
  network: true,
  tools: { allow: [], deny: [], requireApproval: [] },
  commands: { allow: [], deny: [], requireApproval: [] },
  paths: { allow: [], deny: ['.env', '.env.*', '**/.env', '**/.env.*'] },
  risk: { deny: [], requireApproval: [] },
};

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function merge(base, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const next = { ...base, ...value };
  for (const key of ['tools', 'commands', 'paths', 'risk']) {
    next[key] = { ...(base[key] || {}), ...(value[key] || {}) };
  }
  return next;
}

function fileFor(cwd = process.cwd()) {
  const local = path.join(path.resolve(cwd), '.exelyn', 'policy.json');
  if (fs.existsSync(local)) return local;
  return FILE;
}

function readPolicy(cwd = process.cwd()) {
  const file = fileFor(cwd);
  try {
    return merge(clone(DEFAULT), JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return clone(DEFAULT);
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
    try { return globToRegExp(value).test(normalized); } catch { return false; }
  });
}

function regexMatches(value, patterns = []) {
  const text = String(value || '');
  return patterns.some((pattern) => {
    try { return new RegExp(String(pattern), 'i').test(text); } catch { return false; }
  });
}

function audit(entry, cwd = process.cwd()) {
  try {
    const file = process.env.EXELYN_POLICY_AUDIT || path.join(path.resolve(cwd), '.exelyn', 'audit', 'policy.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), ...entry })}\n`);
    return file;
  } catch {
    return null;
  }
}

function pathCandidate(args = {}, ctx = {}) {
  const raw = String(args.path || args.file || args.target || args.source || args.from || args.to || args.destination || args.cwd || '');
  if (!raw || raw.startsWith('@')) return '';
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(workspace, raw);
  const relative = path.relative(workspace, absolute).replace(/\\/g, '/');
  return relative.startsWith('..') ? { outside: absolute, relative: raw.replace(/\\/g, '/') } : { outside: null, relative };
}

function commandOf(args = {}) {
  return String(args.command || args.cmd || args.script || args.shell || args.input || '').trim();
}

function evaluate(tool, args = {}, ctx = {}) {
  const policy = readPolicy(ctx.workspace || process.cwd());
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const candidate = pathCandidate(args, { ...ctx, workspace });
  const command = commandOf(args);
  const risk = String(ctx.risk || args.risk || '').toLowerCase();
  const base = { tool, args: redactSecrets(JSON.stringify(args || {})).slice(0, 2000), command: command.slice(0, 1000), path: candidate.relative || '', sessionId: ctx.sessionId || '', workspace };
  const deny = (reason, rule) => {
    audit({ ...base, decision: 'deny', reason, rule }, workspace);
    return { decision: 'deny', reason, rule };
  };
  const ask = (reason, rule) => {
    audit({ ...base, decision: 'ask', reason, rule }, workspace);
    return { decision: 'ask', reason, rule };
  };

  const toolDeny = [...(policy.deny || []), ...(policy.tools?.deny || [])];
  if (toolDeny.includes(tool)) return deny(`tool ${tool} dilarang by policy.`, 'tools.deny');
  if (policy.network === false && require('./offline').NETWORK_TOOLS.has(tool)) return deny(`Network dimatikan by policy for tool ${tool}.`, 'network');

  if (candidate.outside && !ctx.fullAccess && !ctx.allowOutside) {
    return deny(`path ${candidate.relative} outside workspace.`, 'paths.outside');
  }
  if (candidate.relative) {
    if (matches(candidate.relative, policy.paths?.deny || [])) return deny(`path ${candidate.relative} dilarang by policy.`, 'paths.deny');
    const allowed = policy.paths?.allow || [];
    if (allowed.length && !matches(candidate.relative, allowed)) return deny(`path ${candidate.relative} outside allow list policy.`, 'paths.allow');
  }

  if (command) {
    if (regexMatches(command, policy.commands?.deny || [])) return deny('command dilarang by policy.', 'commands.deny');
    const allowed = policy.commands?.allow || [];
    if (allowed.length && !regexMatches(command, allowed)) return deny('command outside allow list policy.', 'commands.allow');
    if (regexMatches(command, policy.commands?.requireApproval || [])) return ask('command this requires approval policy.', 'commands.requireApproval');
  }

  if (risk && (policy.risk?.deny || []).includes(risk)) return deny(`risk ${risk} dilarang by policy.`, 'risk.deny');
  if (risk && (policy.risk?.requireApproval || []).includes(risk)) return ask(`risk ${risk} requires approval policy.`, 'risk.requireApproval');
  if ((policy.tools?.requireApproval || []).includes(tool)) return ask(`tool ${tool} requires approval policy.`, 'tools.requireApproval');

  const decision = policy.default === 'deny' ? 'deny' : 'allow';
  audit({ ...base, decision, reason: decision === 'deny' ? 'default policy deny' : '' }, workspace);
  return { decision, reason: decision === 'deny' ? 'default policy deny.' : '' };
}

function status(cwd = process.cwd()) {
  const policy = readPolicy(cwd);
  const file = fileFor(cwd);
  return {
    file,
    exists: fs.existsSync(file),
    default: policy.default,
    network: policy.network !== false,
    deny: [...(policy.deny || []), ...(policy.tools?.deny || [])],
    tools: policy.tools,
    commands: policy.commands,
    paths: policy.paths,
    risk: policy.risk,
    audit: process.env.EXELYN_POLICY_AUDIT || path.join(path.resolve(cwd), '.exelyn', 'audit', 'policy.jsonl'),
  };
}

function init(cwd = process.cwd(), options = {}) {
  const dir = path.join(path.resolve(cwd), '.exelyn');
  const file = path.join(dir, 'policy.json');
  if (fs.existsSync(file) && !options.force) return { ok: false, error: `policy already exists: ${file}`, file };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(clone(DEFAULT), null, 2)}\n`, 'utf8');
  return { ok: true, file };
}

function recentAudit(cwd = process.cwd(), limit = 20) {
  const file = process.env.EXELYN_POLICY_AUDIT || path.join(path.resolve(cwd), '.exelyn', 'audit', 'policy.jsonl');
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

module.exports = { FILE, DEFAULT, readPolicy, evaluate, status, init, matches, regexMatches, audit, recentAudit, pathCandidate, commandOf };
