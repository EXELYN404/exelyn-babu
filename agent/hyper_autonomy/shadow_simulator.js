'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const paths = require('./paths');
const metrics = require('./metrics');
const guardian = require('./guardian');
const verificationGate = require('../autonomic/verification_gate');

const STRATEGIES = [
  { name: 'minimal', label: 'Minimal / fastest safe change' },
  { name: 'modular', label: 'Modular / clean architecture' },
  { name: 'defensive', label: 'Defensive / security-first' },
];

function git(args, cwd) {
  try {
    return {
      ok: true,
      output: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
    };
  } catch (error) {
    return { ok: false, error: String(error.stderr || error.message).trim() };
  }
}

function safeRelative(file) {
  const value = String(file || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!value || value.split('/').includes('..')) return null;
  return path.posix.normalize(value);
}

function dirty(root, stateDir = paths.files(root).base) {
  const result = git(['status', '--porcelain', '--untracked-files=all'], root);
  if (!result.ok) return true;
  const ignored = [
    paths.relative(root, stateDir),
    '.exelyn/worktrees/',
    'memory/hyper/',
    'memory/autonomic/',
  ].filter(Boolean);
  return result.output.split('\n').filter(Boolean).some((line) => {
    const file = line.replace(/^[ MADRCU?!]{1,2}\s+/, '').trim().replace(/^.* -> /, '');
    return !ignored.some((prefix) => file === prefix || file.startsWith(prefix));
  });
}

function runCommand(command, cwd, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const child = spawn(process.env.SHELL || '/bin/bash', ['-lc', command], {
      cwd,
      env: { ...process.env, EXELYN_HYPER: '1', EXELYN_SANDBOX_NETWORK: 'none' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, Math.max(5000, Number(timeoutMs) || 120000));
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-200000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-200000); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: String(error.message || error) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr });
    });
  });
}

function normalizeChanges(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => ({ path: safeRelative(item.path || item.file), content: item.content == null ? '' : String(item.content) })).filter((item) => item.path);
  }
  if (typeof value === 'object') {
    return Object.entries(value).map(([file, content]) => ({ path: safeRelative(file), content: content == null ? '' : String(content) })).filter((item) => item.path);
  }
  return [];
}

function hasSymlinkParent(worktree, dir) {
  const relative = path.relative(worktree, dir);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  let current = worktree;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return true;
    } catch {
      break;
    }
  }
  return false;
}

function applyChanges(worktree, changes) {
  const files = [];
  const realRoot = fs.realpathSync(worktree);
  for (const change of normalizeChanges(changes)) {
    const target = path.join(worktree, change.path);
    if (!target.startsWith(worktree + path.sep)) continue;
    const parent = path.dirname(target);
    if (hasSymlinkParent(worktree, parent)) continue;
    fs.mkdirSync(parent, { recursive: true });
    let realParent;
    try { realParent = fs.realpathSync(parent); } catch { continue; }
    if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) continue;
    try { if (fs.lstatSync(target).isSymbolicLink()) continue; } catch {}
    fs.writeFileSync(target, change.content, 'utf8');
    files.push(change.path);
  }
  return files;
}

function createWorktree(root, dir, branch) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const added = git(['worktree', 'add', '-b', branch, dir], root);
  if (!added.ok) return added;
  return { ok: true, dir, branch };
}

function removeWorktree(root, dir, branch) {
  try { git(['worktree', 'remove', '--force', dir], root); } catch {}
  if (branch) {
    try { git(['branch', '-D', branch], root); } catch {}
  }
  try { git(['worktree', 'prune'], root); } catch {}
}

function changedFiles(worktree) {
  const status = git(['status', '--porcelain', '--untracked-files=all'], worktree);
  if (!status.ok) return [];
  return status.output.split('\n').filter(Boolean)
    .map((line) => line.replace(/^[ MADRCU?!]{1,2}\s+/, '').trim().replace(/^.* -> /, ''))
    .filter(Boolean);
}

function lineStats(worktree) {
  const numstat = git(['diff', '--numstat', 'HEAD'], worktree);
  let added = 0;
  let removed = 0;
  let files = 0;
  if (numstat.ok) {
    for (const line of numstat.output.split('\n').filter(Boolean)) {
      const [a, d] = line.split('\t');
      if (Number.isFinite(Number(a))) added += Number(a);
      if (Number.isFinite(Number(d))) removed += Number(d);
      files += 1;
    }
  }
  for (const file of changedFiles(worktree)) {
    const full = path.join(worktree, file);
    try {
      const text = fs.readFileSync(full, 'utf8');
      if (!numstat.output.includes(file)) {
        added += text.split('\n').length;
        files += 1;
      }
    } catch {}
  }
  return { added, removed, files, total: added + removed };
}

function complexity(worktree, files) {
  let score = 0;
  for (const file of files.filter((item) => /\.(?:js|mjs|cjs|ts|tsx|jsx|py)$/.test(item))) {
    try {
      const text = fs.readFileSync(path.join(worktree, file), 'utf8');
      score += (text.match(/\b(?:if|for|while|case|catch)\b|&&|\|\||\?/g) || []).length;
    } catch {}
  }
  return score;
}

function syntaxCheck(worktree, files) {
  const failures = [];
  for (const file of files.filter((item) => item.endsWith('.js'))) {
    try {
      execFileSync(process.execPath, ['--check', file], { cwd: worktree, stdio: 'pipe', timeout: 30000 });
    } catch (error) {
      failures.push({ file, error: String(error.stderr || error.message).slice(0, 1200) });
    }
  }
  return { ok: failures.length === 0, failures };
}

function securityCheck(worktree, files) {
  const secrets = verificationGate.secretScan(worktree, files);
  const dangerous = verificationGate.dangerousScan(worktree, files);
  return { ok: secrets.ok && dangerous.ok, secrets, dangerous };
}

async function lintCheck(worktree, files) {
  if (/^(0|false|no|off)$/i.test(String(process.env.EXELYN_HYPER_LINT || ''))) return { ok: true, skipped: true };
  const eslint = path.join(worktree, 'node_modules', '.bin', 'eslint');
  if (!fs.existsSync(eslint)) return { ok: true, skipped: true, reason: 'eslint not installed' };
  const js = files.filter((file) => file.endsWith('.js'));
  if (!js.length) return { ok: true, skipped: true };
  const result = await runCommand(`${JSON.stringify(eslint)} ${js.map((file) => JSON.stringify(file)).join(' ')}`, worktree, 120000);
  return { ok: result.ok, skipped: false, stdout: result.stdout.slice(-3000), stderr: result.stderr.slice(-3000) };
}

async function testCheck(worktree, command, timeoutMs) {
  const selected = String(command || process.env.EXELYN_HYPER_TEST_CMD || (fs.existsSync(path.join(worktree, 'package.json')) ? 'npm test' : '')).trim();
  if (!selected) return { ok: false, skipped: true, error: 'no test command configured' };
  const result = await runCommand(selected, worktree, timeoutMs);
  return {
    ok: result.ok,
    command: selected,
    code: result.code,
    stdout: result.stdout.slice(-4000),
    stderr: result.stderr.slice(-4000),
  };
}

function efficiencyScore(stats, cyclo) {
  const linesPenalty = Math.min(1, stats.total / 240) * 0.6;
  const cycloPenalty = Math.min(1, cyclo / 50) * 0.4;
  return Math.max(0, 1 - linesPenalty - cycloPenalty);
}

async function evaluate(worktree, candidate, options = {}) {
  const files = changedFiles(worktree);
  const stats = lineStats(worktree);
  const cyclo = complexity(worktree, files);
  const syntax = syntaxCheck(worktree, files);
  const security = securityCheck(worktree, files);
  const lint = await lintCheck(worktree, files);
  const tests = await testCheck(worktree, options.testCommand, options.timeoutMs);
  const efficiency = efficiencyScore(stats, cyclo);
  const score = (tests.ok ? 0.5 : 0) + (security.ok ? 0.2 : 0) + (lint.ok ? 0.15 : 0) + (efficiency * 0.15);
  return {
    name: candidate.name,
    approach: candidate.approach || '',
    files,
    stats,
    complexity: cyclo,
    checks: { syntax, security, lint, tests },
    efficiency: Math.round(efficiency * 1000) / 1000,
    score: Math.round(score * 1000) / 1000,
    passed: syntax.ok && security.ok && tests.ok && lint.ok,
  };
}

async function generateCandidates(task, runner, max) {
  const candidates = [];
  for (let index = 0; index < Math.min(max, STRATEGIES.length); index += 1) {
    const strategy = STRATEGIES[index];
    try {
      const generated = await runner({ task, strategy, index });
      const changes = normalizeChanges(generated?.changes || generated?.files || generated);
      if (!changes.length) continue;
      candidates.push({ name: generated?.name || strategy.name, approach: generated?.approach || strategy.label, changes });
    } catch (error) {
      candidates.push({ name: strategy.name, approach: strategy.label, changes: [], error: String(error.message || error) });
    }
  }
  return candidates;
}

function writeProof(root, runId, task, candidates, winner, merged) {
  const f = paths.files(root);
  const proof = {
    version: 1,
    id: paths.id('shadow-proof'),
    runId,
    task: String(task || '').slice(0, 2000),
    createdAt: new Date().toISOString(),
    candidates: candidates.map((item) => ({
      name: item.name,
      approach: item.approach,
      score: item.score,
      passed: item.passed,
      stats: item.stats,
      complexity: item.complexity,
      checks: {
        syntax: item.checks?.syntax?.ok,
        security: item.checks?.security?.ok,
        lint: item.checks?.lint?.ok,
        tests: item.checks?.tests?.ok,
      },
    })),
    winner: winner ? winner.name : null,
    merged,
  };
  proof.hash = crypto.createHash('sha256').update(JSON.stringify(proof)).digest('hex');
  try {
    const attest = require('../attest');
    const unsigned = { ...proof };
    proof.signature = attest.sign(unsigned);
    proof.signatureOk = attest.verifyValue(unsigned, proof.signature, attest.publicKeyPem());
  } catch {}
  const file = path.join(f.proofs, `${proof.id}.json`);
  paths.writeJson(file, proof);
  return { ...proof, file };
}

function lockFile(root) {
  return path.join(paths.files(root).base, 'shadow.lock');
}

function processAlive(pid) {
  const value = Number(pid);
  if (!Number.isFinite(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function acquireLock(root) {
  const file = lockFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const write = () => {
    const token = paths.id('lock');
    const fd = fs.openSync(file, 'wx');
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token }));
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true, file, token };
  };
  try {
    return write();
  } catch {
    let holder = null;
    try { holder = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    const age = Date.now() - Date.parse(holder?.at || '');
    const stale = !holder || !Number.isFinite(age) || age > 30 * 60 * 1000 || !processAlive(holder.pid);
    if (!stale) return { ok: false, file, holder };
    try { fs.unlinkSync(file); } catch {}
    try {
      return write();
    } catch (error) {
      return { ok: false, file, holder, error: String(error.message || error) };
    }
  }
}

function releaseLock(lock) {
  if (!lock?.file) return;
  try {
    const holder = JSON.parse(fs.readFileSync(lock.file, 'utf8'));
    if (holder.token && holder.token !== lock.token) return;
  } catch {}
  try { fs.unlinkSync(lock.file); } catch {}
}

async function run(options = {}) {
  if (!paths.enabled()) return { ok: false, merged: false, skipped: true, reason: 'hyper autonomy disabled' };
  const root = paths.root(options.workspace);
  const lock = acquireLock(root);
  if (!lock.ok) {
    return { ok: false, merged: false, blocked: true, reason: 'another shadow run is active in this workspace', lock: lock.holder || null };
  }
  try {
    return await runBody(options, root);
  } finally {
    releaseLock(lock);
  }
}

async function runBody(options = {}, root) {
  const f = paths.ensure(root);
  const runId = options.runId || paths.id('shadow');
  const startedAt = Date.now();
  if (dirty(root, f.base)) return { ok: false, merged: false, dirtyTree: true, reason: 'working tree is dirty; shadows were not created' };
  const budget = guardian.canRun(root);
  if (!budget.ok) return { ok: false, merged: false, blocked: true, reason: budget.reason, guardian: budget };

  let candidates = Array.isArray(options.candidates) ? options.candidates : [];
  if (!candidates.length && typeof options.runner === 'function') {
    candidates = await generateCandidates(options.task, options.runner, Math.max(2, Number(options.maxCandidates) || 3));
  }
  candidates = candidates.map((item, index) => ({
    name: String(item.name || `shadow-${index + 1}`),
    approach: String(item.approach || item.label || ''),
    changes: normalizeChanges(item.changes || item.files || item),
    error: item.error || '',
  })).filter((item) => item.changes.length);
  if (candidates.length < 2) {
    return { ok: false, merged: false, skipped: true, reason: 'at least two concrete shadow candidates are required', candidates: candidates.length };
  }

  const shadows = [];
  const evaluations = [];
  let winner;
  let merged = false;
  try {
    for (let index = 0; index < Math.min(candidates.length, Number(options.maxCandidates) || 3); index += 1) {
      const candidate = candidates[index];
      const slug = `${runId}-${index + 1}-${candidate.name}`.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 90);
      const dir = path.join(f.shadows, slug);
      const branch = `hyper/${runId}/${index + 1}`;
      const created = createWorktree(root, dir, branch);
      if (!created.ok) {
        shadows.push({ name: candidate.name, dir, branch, error: created.error, cleaned: true });
        continue;
      }
      shadows.push({ name: candidate.name, dir, branch });
      try {
        applyChanges(dir, candidate.changes);
        const evaluation = await evaluate(dir, candidate, options);
        evaluations.push({ ...evaluation, dir, branch });
      } catch (error) {
        evaluations.push({
          name: candidate.name,
          approach: candidate.approach,
          files: [],
          stats: { total: 0, files: 0 },
          complexity: 0,
          checks: { syntax: { ok: false }, security: { ok: false }, lint: { ok: false }, tests: { ok: false } },
          efficiency: 0,
          score: 0,
          passed: false,
          error: String(error.message || error),
          dir,
          branch,
        });
      }
    }

    const passing = evaluations.filter((item) => item.passed).sort((a, b) => (b.score - a.score) || (a.stats.total - b.stats.total));
    winner = passing[0] || null;
    if (winner && options.promote !== false) {
      const committed = git(['add', '-A'], winner.dir).ok
        && git(['-c', 'user.name=Exelyn Hyper', '-c', 'user.email=hyper@localhost', 'commit', '-m', `hyper: shadow ${runId} winner ${winner.name}`], winner.dir).ok;
      if (committed) {
        const merge = git(['merge', '--ff-only', winner.branch], root);
        merged = merge.ok;
        if (!merge.ok) winner.mergeError = merge.error;
      } else {
        winner.mergeError = 'could not commit the winning shadow';
      }
    }
  } finally {
    for (const shadow of shadows) removeWorktree(root, shadow.dir, shadow.branch);
  }

  const proof = writeProof(root, runId, options.task, evaluations, winner, merged);
  const ok = Boolean(winner && (options.promote === false || merged));
  metrics.bump(root, 'shadowRuns');
  if (ok && merged) metrics.bump(root, 'shadowWins');
  if (options.recordGuardian !== false) guardian.record(root, { ok, kind: 'shadow', id: runId, reason: winner ? winner.name : 'no passing shadow' });

  return {
    ok,
    runId,
    merged,
    winner: winner ? { name: winner.name, score: winner.score, files: winner.files, stats: winner.stats } : null,
    candidates: evaluations.map((item) => ({
      name: item.name,
      approach: item.approach,
      score: item.score,
      passed: item.passed,
      stats: item.stats,
      complexity: item.complexity,
      checks: {
        syntax: item.checks?.syntax?.ok,
        security: item.checks?.security?.ok,
        lint: item.checks?.lint?.ok,
        tests: item.checks?.tests?.ok,
      },
      error: item.error || '',
    })),
    cleaned: shadows.length,
    proof,
    durationMs: Date.now() - startedAt,
    guardian: guardian.status(root),
  };
}

module.exports = { run, evaluate, generateCandidates, applyChanges, normalizeChanges, dirty, createWorktree, removeWorktree, runCommand, STRATEGIES };
