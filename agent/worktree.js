'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function root(options = {}) {
  return path.resolve(options.cwd || options.workspace || process.cwd());
}

function run(args, options = {}) {
  try {
    return {
      ok: true,
      output: execFileSync('git', args, {
        cwd: root(options),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim(),
    };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message).trim() };
  }
}

function ensureRepo(options = {}) {
  return run(['rev-parse', '--is-inside-work-tree'], options).output === 'true';
}

function baseDir(options = {}) {
  return path.join(root(options), '.exelyn', 'worktrees');
}

function safeName(name) {
  return String(name || '').trim().replace(/[^A-Za-z0-9._/-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function create(name, options = {}) {
  if (!ensureRepo(options)) return { ok: false, error: 'Bukan git repository.' };
  const slug = safeName(name || `task-${Date.now().toString(36)}`);
  if (!slug) return { ok: false, error: 'name worktree invalid.' };
  const dir = path.join(baseDir(options), slug);
  const branch = String(options.branch || `exelyn/${slug}`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  if (fs.existsSync(dir)) return { ok: false, error: `Worktree already exists: ${dir}` };
  let result = run(['worktree', 'add', '-b', branch, dir], options);
  if (!result.ok && /already exists/i.test(result.error)) result = run(['worktree', 'add', branch, dir], options);
  if (!result.ok) return result;
  return { ok: true, name: slug, branch, path: dir };
}

function list(options = {}) {
  if (!ensureRepo(options)) return { ok: false, error: 'Bukan git repository.', worktrees: [] };
  const result = run(['worktree', 'list', '--porcelain'], options);
  if (!result.ok) return { ok: false, error: result.error, worktrees: [] };
  const worktrees = [];
  let current = {};
  for (const line of result.output.split('\n')) {
    if (!line.trim()) {
      if (current.worktree) worktrees.push(current);
      current = {};
      continue;
    }
    const [key, ...rest] = line.split(' ');
    current[key] = rest.join(' ');
  }
  if (current.worktree) worktrees.push(current);
  return { ok: true, worktrees };
}

function remove(name, options = {}) {
  const target = String(name || '').trim();
  if (!target) return { ok: false, error: 'name worktree wajib diisi.' };
  const dir = path.isAbsolute(target) ? target : path.join(baseDir(options), safeName(target));
  const result = run(['worktree', 'remove', '--force', dir], options);
  if (!result.ok) return result;
  return { ok: true, path: dir };
}

module.exports = { create, list, remove, safeName, baseDir };
