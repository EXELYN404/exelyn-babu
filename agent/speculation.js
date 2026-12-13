'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const sandbox = require('./sandbox');
const worktree = require('./worktree');

function enabled() {
  return process.env.EXELYN_SPECULATION !== '0';
}

function safeName(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 32) || 'candidate';
}

async function applyCandidate(candidate, dir) {
  if (candidate.patch) {
    const file = path.join(os.tmpdir(), `exelyn-spec-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.patch`);
    fs.writeFileSync(file, String(candidate.patch), 'utf8');
    try {
      const result = await sandbox.run(`git apply --whitespace=nowarn ${JSON.stringify(file)}`, {
        cwd: dir,
        timeout: 30000,
        fullAccess: true,
      });
      if (result.code !== 0) throw new Error(result.stderr || result.stdout || 'git apply failed');
    } finally {
      try { fs.unlinkSync(file); } catch {}
    }
  }
  if (candidate.files && typeof candidate.files === 'object') {
    for (const [relative, content] of Object.entries(candidate.files)) {
      const target = path.resolve(dir, relative);
      if (!target.startsWith(`${path.resolve(dir)}${path.sep}`)) throw new Error(`Candidate path escapes the worktree: ${relative}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(content), 'utf8');
    }
  }
}

async function runCandidate(candidate, options = {}) {
  const name = safeName(candidate.name || `candidate-${Math.random().toString(36).slice(2, 6)}`);
  const created = worktree.create(`spec-${name}-${Date.now().toString(36)}`, { cwd: options.cwd });
  if (!created.ok) return { name, ok: false, error: created.error };
  const started = Date.now();
  try {
    await applyCandidate(candidate, created.path);
    let test = { code: 0, stdout: '', stderr: '' };
    if (options.testCommand) {
      test = await sandbox.run(String(options.testCommand), {
        cwd: created.path,
        timeout: Math.max(1000, Number(options.timeout) || 120000),
        fullAccess: true,
      });
    }
    const diff = await sandbox.run('git diff --stat', { cwd: created.path, timeout: 30000, fullAccess: true });
    return {
      name,
      ok: test.code === 0,
      code: test.code,
      durationMs: Date.now() - started,
      stdout: String(test.stdout || '').slice(-4000),
      stderr: String(test.stderr || '').slice(-4000),
      diff: String(diff.stdout || '').slice(-4000),
      worktree: created.path,
      branch: created.branch,
      candidate,
    };
  } catch (err) {
    return { name, ok: false, error: err.message, durationMs: Date.now() - started, worktree: created.path, candidate };
  }
}

async function run(options = {}) {
  if (!enabled()) throw new Error('Speculative execution is disabled.');
  const candidates = Array.isArray(options.candidates) ? options.candidates.slice(0, Math.max(1, Math.min(4, Number(options.maxCandidates) || 3))) : [];
  if (!candidates.length) throw new Error('At least one candidate is required.');
  const results = [];
  for (const candidate of candidates) {
    results.push(await runCandidate(candidate, options));
  }
  const passing = results.filter((item) => item.ok).sort((a, b) => {
    const aLines = (a.diff.match(/\d+ insertions?/g) || []).length;
    const bLines = (b.diff.match(/\d+ insertions?/g) || []).length;
    return a.durationMs - b.durationMs || aLines - bLines;
  });
  const winner = passing[0] || null;
  if (options.cleanup !== false) {
    for (const result of results) {
      if (!winner || result.worktree !== winner.worktree) {
        try { worktree.remove(result.worktree, { cwd: options.cwd }); } catch {}
      }
    }
  }
  return {
    ok: Boolean(winner),
    candidates: results.map((item) => ({ ...item, candidate: undefined })),
    winner: winner ? { name: winner.name, worktree: winner.worktree, branch: winner.branch, diff: winner.diff } : null,
    message: winner ? `Winner: ${winner.name}` : 'No candidate passed the test command.',
  };
}

module.exports = { enabled, run, runCandidate, applyCandidate, safeName };
