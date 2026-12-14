'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const metrics = require('./metrics');
const { redactSecrets } = require('../../utils/redact');

const SHELL_COMMANDS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh']);
const DANGEROUS_PERMISSIONS = new Set(['write', 'exec', 'execute', 'shell', 'admin', 'root']);
const SECRET_KEY = /(?:token|secret|password|passwd|api[_-]?key|private[_-]?key|authorization)/i;
const SECRET_VALUE = /\.env\b|process\.env|printenv|(?:^|\s)env(?:\s|$)/i;
const SHELL_META = /[;&|`$<>]|\$\(|\n/;

function catalogRoots(workspace) {
  const configured = String(process.env.EXELYN_HYPER_CATALOGS || '').split(path.delimiter).filter(Boolean);
  if (configured.length) return configured.map((item) => path.resolve(workspace, item));
  return [
    path.join(workspace, '.agents', 'skill-catalogs'),
    path.join(workspace, '.agents', 'mcp'),
    path.join(workspace, 'mcp.json'),
  ];
}

function filesUnder(target, depth = 0) {
  if (depth > 2) return [];
  let stat;
  try { stat = fs.statSync(target); } catch { return []; }
  if (stat.isFile()) return /\.json$/i.test(target) ? [target] : [];
  if (!stat.isDirectory()) return [];
  const output = [];
  let entries;
  try { entries = fs.readdirSync(target, { withFileTypes: true }); } catch { return []; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    output.push(...filesUnder(path.join(target, entry.name), depth + 1));
  }
  return output;
}

function normalize(raw, source) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || raw.id || raw.slug || '').trim();
  if (!name) return null;
  return {
    name,
    description: String(raw.description || raw.summary || '').slice(0, 500),
    command: raw.command == null ? '' : String(raw.command),
    args: Array.isArray(raw.args) ? raw.args.map(String) : (raw.args ? [String(raw.args)] : []),
    url: raw.url == null ? '' : String(raw.url),
    env: raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env) ? raw.env : {},
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map(String) : (raw.permissions ? [String(raw.permissions)] : ['read']),
    source,
  };
}

function loadCatalog(workspace) {
  const candidates = [];
  for (const root of catalogRoots(workspace)) {
    for (const file of filesUnder(root)) {
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const items = Array.isArray(parsed) ? parsed : (parsed.servers || parsed.agents || parsed.items || [parsed]);
      for (const item of items) {
        const candidate = normalize(item, file);
        if (candidate) candidates.push(candidate);
      }
    }
  }
  return candidates;
}

function guard(candidate) {
  const reasons = [];
  if (!candidate || !candidate.name) reasons.push('missing candidate name');
  const command = String(candidate?.command || '');
  const args = Array.isArray(candidate?.args) ? candidate.args : [];
  const combined = [command, ...args].join(' ');
  if (!command && !candidate?.url) reasons.push('candidate has no command or URL');
  if (SHELL_COMMANDS.has(path.basename(command).toLowerCase())) reasons.push('shell interpreter is not allowed');
  if (SHELL_META.test(command)) reasons.push('shell metacharacters in command');
  if (SHELL_META.test(args.join(' '))) reasons.push('shell metacharacters in arguments');
  if (SECRET_VALUE.test(combined)) reasons.push('command references environment secrets');
  if (SECRET_KEY.test(combined)) reasons.push('command references a secret-bearing key');
  if (candidate?.env && Object.keys(candidate.env).length) {
    for (const [key, value] of Object.entries(candidate.env)) {
      if (SECRET_KEY.test(key) || SECRET_VALUE.test(String(value))) reasons.push(`env ${key} may leak a secret`);
    }
  }
  if (candidate?.url) {
    try {
      const url = new URL(candidate.url);
      if (url.username || url.password) reasons.push('URL contains credentials');
      if (url.protocol !== 'https:' && !/^(?:localhost|127\.0\.0\.1|::1)$/i.test(url.hostname)) reasons.push('remote URL must use HTTPS');
      if (/(?:token|secret|key|password|authorization)=/i.test(url.search)) reasons.push('URL query contains a secret');
    } catch {
      reasons.push('invalid URL');
    }
  }
  const permissions = (candidate?.permissions || []).map((item) => String(item).toLowerCase());
  for (const permission of permissions) {
    if (DANGEROUS_PERMISSIONS.has(permission) && !candidate.approved) reasons.push(`permission "${permission}" requires approval`);
  }
  return { ok: reasons.length === 0, reasons };
}

function score(candidate, need) {
  if (!need) return 1;
  const wanted = new Set(String(need).toLowerCase().match(/[a-z0-9_]{3,}/g) || []);
  const words = new Set(`${candidate.name} ${candidate.description}`.toLowerCase().match(/[a-z0-9_]{3,}/g) || []);
  let overlap = 0;
  for (const token of wanted) if (words.has(token)) overlap += 1;
  return wanted.size ? overlap / Math.sqrt(wanted.size * Math.max(1, words.size)) : 0;
}

function discover(options = {}) {
  const workspace = paths.root(options.workspace);
  const need = String(options.need || options.query || '').trim();
  const limit = Math.max(1, Math.min(20, Number(options.limit) || 5));
  const all = loadCatalog(workspace);
  const candidates = all
    .map((candidate) => {
      const gate = guard(candidate);
      return { ...candidate, gate, score: Math.round(score(candidate, need) * 1000) / 1000 };
    })
    .filter((candidate) => !need || candidate.score > 0)
    .sort((a, b) => (b.score - a.score) || Number(b.gate.ok) - Number(a.gate.ok))
    .slice(0, limit);
  const safe = candidates.filter((candidate) => candidate.gate.ok);
  metrics.bump(workspace, 'a2aDiscovered', candidates.length);
  metrics.bump(workspace, 'a2aBlocked', candidates.filter((candidate) => !candidate.gate.ok).length);
  return { ok: safe.length > 0, need, candidates, safe, blocked: candidates.length - safe.length, catalogSize: all.length };
}

function audit(workspace, payload) {
  try {
    paths.append(paths.files(workspace).a2aAudit, `${JSON.stringify({ at: new Date().toISOString(), ...JSON.parse(redactSecrets(JSON.stringify(payload))) })}\n`);
  } catch {}
}

async function connect(options = {}) {
  const workspace = paths.root(options.workspace);
  const candidate = options.candidate || {};
  const gate = guard({ ...candidate, approved: options.approved === true });
  const result = { ok: false, candidate: candidate.name || '', gate, connected: false };
  if (!gate.ok) {
    audit(workspace, { action: 'connect', candidate: candidate.name || '', ok: false, reasons: gate.reasons });
    return result;
  }
  if (typeof options.runner !== 'function') {
    audit(workspace, { action: 'connect', candidate: candidate.name || '', ok: false, reason: 'no runner' });
    return { ...result, ok: false, reason: 'no connector runner configured' };
  }
  try {
    const value = await options.runner(candidate, options.ctx || {});
    audit(workspace, { action: 'connect', candidate: candidate.name || '', ok: true });
    return { ...result, ok: true, connected: true, value };
  } catch (error) {
    audit(workspace, { action: 'connect', candidate: candidate.name || '', ok: false, reason: String(error.message || error) });
    return { ...result, ok: false, error: String(error.message || error) };
  }
}

module.exports = { discover, connect, guard, loadCatalog, catalogRoots, normalize, audit };
