'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

function cwdFor(options = {}) {
  return path.resolve(options.cwd || options.workspace || process.cwd());
}

function git(args, options = {}) {
  try {
    return {
      ok: true,
      output: execFileSync('git', args, {
        cwd: cwdFor(options),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trimEnd(),
    };
  } catch (err) {
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    return { ok: false, error: stderr || err.message, output: '' };
  }
}

function gh(args, options = {}) {
  try {
    return {
      ok: true,
      output: execFileSync('gh', args, {
        cwd: cwdFor(options),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      }).trim(),
    };
  } catch (err) {
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    return { ok: false, error: stderr || err.message, output: '' };
  }
}

function isRepo(options = {}) {
  return git(['rev-parse', '--is-inside-work-tree'], options).output === 'true';
}

function branch(options = {}) {
  return git(['branch', '--show-current'], options).output || 'HEAD';
}

function statusEntries(options = {}) {
  const result = git(['status', '--porcelain=v1', '-z'], options);
  if (!result.ok) return [];
  const parts = result.output.split('\0').filter(Boolean);
  const entries = [];
  for (let index = 0; index < parts.length; index += 1) {
    const raw = parts[index];
    if (raw.length < 4) continue;
    const code = raw.slice(0, 2);
    const file = raw.slice(3);
    if (code.includes('R') && parts[index + 1]) {
      entries.push({ code, path: file, from: parts[index + 1] });
      index += 1;
    } else {
      entries.push({ code, path: file });
    }
  }
  return entries;
}

function numstat(options = {}) {
  const map = new Map();
  const result = git(['diff', '--numstat', 'HEAD', '--'], options);
  if (!result.ok) return map;
  for (const line of result.output.split('\n')) {
    const match = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!match) continue;
    map.set(match[3], {
      added: match[1] === '-' ? 0 : Number(match[1]),
      removed: match[2] === '-' ? 0 : Number(match[2]),
    });
  }
  return map;
}

function changes(options = {}) {
  if (!isRepo(options)) {
    return { ok: false, error: 'Bukan git repository.', files: [], branch: null };
  }
  const stats = numstat(options);
  const files = statusEntries(options).map((entry) => {
    const counts = stats.get(entry.path) || { added: 0, removed: 0 };
    const untracked = entry.code === '??';
    return {
      path: entry.path,
      from: entry.from || null,
      status: entry.code,
      staged: !untracked && entry.code[0] !== ' ' && entry.code[0] !== '?',
      unstaged: !untracked && entry.code[1] !== ' ',
      untracked,
      added: untracked ? 0 : counts.added,
      removed: untracked ? 0 : counts.removed,
    };
  });
  const stat = git(['diff', '--stat', 'HEAD', '--'], options).output;
  return {
    ok: true,
    branch: branch(options),
    files,
    stat,
    total: files.length,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
  };
}

function suggestCommitMessage(options = {}) {
  const info = changes(options);
  if (!info.ok || !info.files.length) return 'chore: update project files';
  const names = info.files.slice(0, 3).map((file) => file.path).join(', ');
  const suffix = info.files.length > 3 ? ` +${info.files.length - 3} more` : '';
  return `chore: update ${names}${suffix}`;
}

function commit(options = {}) {
  const message = String(options.message || '').trim();
  if (!message) return { ok: false, error: 'Pesan commit wajib diisi.' };
  if (!isRepo(options)) return { ok: false, error: 'Bukan git repository.' };
  if (options.all !== false) {
    const added = git(['add', '-A'], options);
    if (!added.ok) return added;
  }
  const staged = git(['diff', '--cached', '--quiet'], options);
  if (staged.ok) return { ok: false, error: 'Tidak ada perubahan untuk di-commit.' };
  const check = git(['diff', '--cached', '--check'], options);
  if (!check.ok) return { ok: false, error: check.error || 'Diff mengandung whitespace error.' };
  const result = git(['commit', '-m', message], options);
  if (!result.ok) return result;
  const hash = git(['rev-parse', '--short', 'HEAD'], options).output;
  return { ok: true, hash, message, output: result.output };
}

function defaultBase(options = {}) {
  const head = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], options);
  if (head.ok && head.output.startsWith('origin/')) return head.output.slice(7);
  const remote = git(['branch', '-r', '--format=%(refname:short)'], options);
  if (remote.ok) {
    const names = remote.output.split('\n').map((line) => line.trim()).filter(Boolean);
    for (const name of ['origin/main', 'origin/master']) {
      if (names.includes(name)) return name.slice(7);
    }
  }
  return 'main';
}

function createPr(options = {}) {
  if (!isRepo(options)) return { ok: false, error: 'Bukan git repository.' };
  const current = branch(options);
  const base = String(options.base || defaultBase(options)).trim();
  if (!current || current === 'HEAD') return { ok: false, error: 'Tidak berada di branch.' };
  if (current === base) return { ok: false, error: `Branch saat ini (${base}) tidak bisa menjadi PR ke dirinya sendiri.` };
  const pushed = git(['push', '-u', 'origin', 'HEAD'], options);
  if (!pushed.ok) return { ok: false, error: pushed.error || 'Push gagal.' };
  const title = String(options.title || '').trim() || `chore: ${current}`;
  const body = String(options.body || '').trim() || 'Dibuat oleh Exelyn Babu.';
  const args = ['pr', 'create', '--title', title, '--body', body, '--base', base];
  if (options.draft) args.push('--draft');
  const result = gh(args, options);
  if (!result.ok) {
    return { ok: false, error: result.error || 'gh pr create gagal. Pastikan gh sudah login.', pushed: true };
  }
  return { ok: true, url: result.output.split('\n').pop().trim(), branch: current, base };
}

function prStatus(options = {}) {
  const result = gh(['pr', 'view', '--json', 'number,title,state,url,mergeable,statusCheckRollup'], options);
  if (!result.ok) return { ok: false, error: result.error || 'Tidak ada PR aktif.' };
  try {
    return { ok: true, pr: JSON.parse(result.output) };
  } catch {
    return { ok: false, error: 'Output gh tidak valid.' };
  }
}

module.exports = {
  isRepo, branch, changes, commit, createPr, prStatus,
  suggestCommitMessage, statusEntries, git, gh,
};
