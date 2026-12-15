'use strict';

const crypto = require('crypto');
const path = require('path');

const MUTATION = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file',
  'delete_file', 'undo_edit', 'apply_patch', 'insert_file', 'multi_edit',
  'replace_in_files', 'copy_file', 'move_file', 'make_dir', 'remove_dir',
  'git_commit', 'git_push', 'tool_forge', 'speculate', 'plugin_manage',
]);

const sessions = new Map();

function enabled() {
  return process.env.EXELYN_INTENT_FIREWALL !== '0';
}

function slug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function extractForbidden(text) {
  const value = String(text || '');
  const patterns = [];
  const re = /\b(?:do not|don't|never|avoid|without|jangan|without)\s+([^.;\n]{3,160})/gi;
  let match;
  while ((match = re.exec(value))) patterns.push(match[1].trim());
  return patterns;
}

const PATH_ROOTS = new Set([
  'sandbox', 'src', 'app', 'apps', 'packages', 'projects', 'project', 'workspace',
  'home', 'tmp', 'var', 'opt', 'mnt', 'data', 'test', 'tests', 'docs', 'scripts',
  'agent', 'server', 'client', 'web', 'api', 'lib', 'libs', 'public', 'assets',
]);

function looksLikePath(candidate) {
  if (!candidate || /^https?:/i.test(candidate)) return false;
  if (/^\d{2,4}(?:\/\d{2,4})+$/.test(candidate)) return false;
  if (/^(?:\.{1,2}\/|\/|~)/.test(candidate)) return true;
  if (/\.[A-Za-z0-9]{1,8}$/.test(candidate)) return true;
  const segments = candidate.split('/').filter(Boolean);
  if (!segments.length) return false;
  if (segments.some((segment) => /[-_@]/.test(segment))) return true;
  return PATH_ROOTS.has(segments[0].toLowerCase());
}

function extractPaths(text) {
  const value = String(text || '');
  const paths = [];
  const re = /(?:^|\s)((?:\.{0,2}\/|\/)?[\w@.-]+\/[\w@./-]*)/g;
  let match;
  while ((match = re.exec(value))) {
    const candidate = match[1].replace(/[),.;:]+$/, '');
    if (looksLikePath(candidate)) paths.push(candidate);
  }
  return [...new Set(paths)].slice(0, 20);
}

const PATH_SCOPE = /\b(?:only|hanya|just|exactly|scope|work\s+only|edit\s+only|change\s+only|touch\s+only|within|inside|jangan\s+(?:ubah|sentuh|edit)|do\s+not\s+(?:touch|change|edit)|no\s+changes?\s+outside|restrict(?:ed)?\s+to)\b/i;

function compile(input, ctx = {}) {
  const text = String(input || '');
  const readOnly = /\b(read[- ]?only|audit only|review only|no changes?|without changes?|jangan change|only read)\b/i.test(text);
  // Mentioning an asset or a filename is not a path restriction. Apply the
  // firewall only when the user explicitly scopes the turn, or when the
  // caller supplies an allowed path list.
  const scoped = PATH_SCOPE.test(text);
  const allowedPaths = Array.isArray(ctx.allowedPaths) && ctx.allowedPaths.length
    ? ctx.allowedPaths.map(String)
    : scoped ? extractPaths(text) : [];
  return {
    id: `intent-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    goal: text.trim().slice(0, 4000),
    createdAt: new Date().toISOString(),
    readOnly,
    scoped,
    allowedPaths,
    allowedTools: Array.isArray(ctx.allowedTools) && ctx.allowedTools.length ? ctx.allowedTools.map(String) : null,
    forbidden: extractForbidden(text),
    strict: ctx.intentStrict === true,
    sessionId: ctx.sessionId || '',
  };
}

function begin(sessionId, contract) {
  if (!sessionId || !contract) return contract;
  sessions.set(String(sessionId), contract);
  return contract;
}

function end(sessionId) {
  if (sessionId) sessions.delete(String(sessionId));
}

function inside(target, allowed, root = '') {
  const baseRoot = path.resolve(String(root || process.cwd()));
  const absolute = path.isAbsolute(String(target || ''))
    ? path.resolve(String(target || ''))
    : path.resolve(baseRoot, String(target || ''));
  return allowed.some((item) => {
    const base = path.isAbsolute(String(item || ''))
      ? path.resolve(String(item || ''))
      : path.resolve(baseRoot, String(item || ''));
    return absolute === base || absolute.startsWith(`${base}${path.sep}`);
  });
}

function check(tool, args = {}, ctx = {}) {
  if (!enabled()) return { ok: true };
  const contract = ctx.intentContract || sessions.get(String(ctx.sessionId || ''));
  if (!contract) return { ok: true };
  const name = String(tool || '');
  if (contract.allowedTools && !contract.allowedTools.includes(name)) {
    return { ok: false, severity: 'high', reason: `Intent firewall: ${name} is outside the allowed tool set.` };
  }
  if (contract.readOnly && MUTATION.has(name)) {
    return { ok: false, severity: 'high', reason: `Intent firewall: ${name} mutates state, but the task is read-only.` };
  }
  const serialized = JSON.stringify(args || {});
  for (const pattern of contract.forbidden) {
    if (!pattern) continue;
    try {
      if (new RegExp(pattern, 'i').test(serialized)) {
        return { ok: false, severity: 'high', reason: `Intent firewall: action matches forbidden instruction "${pattern}".` };
      }
    } catch {}
  }
  if (MUTATION.has(name) && contract.allowedPaths.length) {
    const target = args.path || args.file || args.to || args.dest || args.cwd || '';
    if (target && !inside(target, contract.allowedPaths, ctx.workspace)) {
      return { ok: false, severity: 'high', reason: `Intent firewall: ${target} is outside the allowed paths (${contract.allowedPaths.join(', ')}).` };
    }
  }
  return { ok: true, goal: contract.goal.slice(0, 160), drift: 0 };
}

function score(text, goal) {
  const a = new Set(slug(text).split(' ').filter((word) => word.length > 3));
  const b = new Set(slug(goal).split(' ').filter((word) => word.length > 3));
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const word of a) if (b.has(word)) overlap += 1;
  return overlap / Math.min(a.size, b.size);
}

function summary(contract) {
  if (!contract) return 'No intent contract.';
  return [
    `goal: ${contract.goal.slice(0, 180)}`,
    `Read-only: ${contract.readOnly}`,
    `Allowed paths: ${contract.allowedPaths.length ? contract.allowedPaths.join(', ') : 'workspace default'}`,
    `Forbidden: ${contract.forbidden.length ? contract.forbidden.join('; ') : 'none'}`,
  ].join('\n');
}

module.exports = {
  enabled, compile, begin, end, check, score, summary, extractPaths, extractForbidden, PATH_SCOPE,
};
