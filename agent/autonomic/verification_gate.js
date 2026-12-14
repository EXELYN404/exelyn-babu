'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const paths = require('./paths');
const policy = require('./policy');
const trust = require('./trust_kernel');
const sandbox = require('../sandbox');
const attest = require('../attest');
const { redactSecrets } = require('../../utils/redact');

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bnvapi-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{20,}/i,
];

const GREEN_DANGER = [
  /process\.env/,
  /(?:^|[^A-Za-z0-9_])\.env(?:[^A-Za-z0-9_]|$)/,
  /child_process/,
  /\beval\s*\(/,
  /new\s+Function\s*\(/,
  /\bfetch\s*\(/,
  /https?\.request\s*\(/,
  /net\.connect\s*\(/,
];

function normalize(file) {
  return trust.normalize(file);
}

function changedFiles(worktree) {
  try {
    const output = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: worktree, encoding: 'utf8' });
    return output.split('\n').filter(Boolean).map((line) => normalize(line.slice(3).trim().replace(/^.* -> /, ''))).filter(Boolean);
  } catch {
    return [];
  }
}

function read(worktree, file) {
  try { return fs.readFileSync(path.join(worktree, file), 'utf8'); } catch { return ''; }
}

function syntaxCheck(worktree, files) {
  const failures = [];
  for (const file of files.filter((item) => item.endsWith('.js'))) {
    try {
      execFileSync(process.execPath, ['--check', file], { cwd: worktree, stdio: 'pipe', timeout: 30000 });
    } catch (error) {
      failures.push({ file, error: String(error.stderr || error.message).slice(0, 2000) });
    }
  }
  return { ok: failures.length === 0, failures };
}

function secretScan(worktree, files) {
  const findings = [];
  for (const file of files) {
    const text = read(worktree, file);
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(text)) findings.push({ file, pattern: String(pattern) });
    }
  }
  return { ok: findings.length === 0, findings };
}

function dangerousScan(worktree, files) {
  const findings = [];
  const code = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/;
  for (const file of files.filter((item) => policy.isGreen(item) && code.test(item))) {
    const text = read(worktree, file);
    for (const pattern of GREEN_DANGER) {
      if (pattern.test(text)) findings.push({ file, pattern: String(pattern) });
    }
  }
  return { ok: findings.length === 0, findings };
}

function lint(worktree, files) {
  const eslint = path.join(worktree, 'node_modules', '.bin', 'eslint');
  if (process.env.EXELYN_AUTONOMIC_LINT === '0' || !fs.existsSync(eslint)) return { ok: true, skipped: true };
  const js = files.filter((file) => file.endsWith('.js'));
  if (!js.length) return { ok: true, skipped: true };
  try {
    execFileSync(eslint, js, { cwd: worktree, stdio: 'pipe', timeout: 120000 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error.stdout || error.stderr || error.message).slice(0, 4000) };
  }
}

async function tests(worktree) {
  const command = process.env.EXELYN_AUTONOMIC_TEST_CMD || 'npm test';
  const result = await sandbox.run(command, {
    cwd: worktree,
    timeout: Math.max(30000, Number(process.env.EXELYN_AUTONOMIC_TEST_TIMEOUT) || 300000),
    fullAccess: false,
    env: { EXELYN_SANDBOX_NETWORK: 'none', EXELYN_AUTONOMIC_SANDBOX: '1' },
  });
  return {
    ok: result.code === 0,
    command,
    code: result.code,
    stdout: String(result.stdout || '').slice(-6000),
    stderr: String(result.stderr || '').slice(-6000),
  };
}

async function behavior(worktree, proposal) {
  const command = String(proposal.behaviorCommand || process.env.EXELYN_AUTONOMIC_BEHAVIOR_CMD || '').trim();
  if (!command) return { ok: true, status: 'no-baseline' };
  if (proposal.behaviorBaseline) {
    try {
      const behaviorDiff = require('../behavior_diff');
      const compared = await behaviorDiff.compare('autonomic-baseline', proposal.behaviorBaseline, { command, cwd: worktree, timeout: 120000 });
      return { ok: compared.ok, status: 'compared', command, changed: compared.changed, summary: compared.summary };
    } catch (error) {
      return { ok: false, status: 'compare-error', command, error: String(error.message || error) };
    }
  }
  const result = await sandbox.run(command, { cwd: worktree, timeout: 120000, fullAccess: false });
  return { ok: result.code === 0, status: 'single-run', command, code: result.code, stdout: String(result.stdout || '').slice(-3000), stderr: String(result.stderr || '').slice(-3000) };
}

function writeProof(proposal, worktree, gate) {
  try {
    const diff = execFileSync('git', ['diff', 'HEAD'], { cwd: worktree, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    const proof = {
      version: 1,
      id: paths.id('evo-proof'),
      proposalId: proposal.id,
      createdAt: new Date().toISOString(),
      root: crypto.createHash('sha256').update(`${proposal.id}\n${diff}\n${JSON.stringify(gate.checks)}`).digest('hex'),
      diffHash: crypto.createHash('sha256').update(diff).digest('hex'),
      checks: JSON.parse(redactSecrets(JSON.stringify(gate.checks))),
      changedFiles: gate.files,
      rollbackPlan: proposal.rollbackPlan,
    };
    const unsigned = { ...proof };
    proof.signature = attest.sign(unsigned);
    proof.signatureOk = attest.verifyValue(unsigned, proof.signature, attest.publicKeyPem());
    paths.writeJson(path.join(paths.DIRS.proofs, `${proof.id}.json`), proof);
    return { ok: proof.signatureOk, file: path.join(paths.DIRS.proofs, `${proof.id}.json`), root: proof.root, signatureOk: proof.signatureOk };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

async function run(worktree, proposal = {}) {
  const files = changedFiles(worktree);
  const checks = {};
  checks.syntax = syntaxCheck(worktree, files);
  checks.secret = secretScan(worktree, files);
  checks.dangerous = dangerousScan(worktree, files);
  const protectedFiles = trust.touches(files);
  const approved = Boolean(proposal.approvedBy);
  checks.protected = { ok: protectedFiles.length === 0 || approved, files: protectedFiles, humanApproved: approved };
  const dependencyFiles = files.filter((file) => /^package(-lock)?\.json$/.test(file));
  checks.dependency = { ok: dependencyFiles.length === 0 || approved, files: dependencyFiles, humanApproved: approved };
  checks.lint = lint(worktree, files);
  checks.tests = await tests(worktree);
  const rerun = process.env.EXELYN_AUTONOMIC_RERUN === '1';
  checks.rerun = rerun ? await tests(worktree) : { ok: true, skipped: true };
  checks.behavior = await behavior(worktree, proposal);
  checks.rollback = { ok: Boolean(String(proposal.rollbackPlan || '').trim()), plan: proposal.rollbackPlan || '' };
  const gate = {
    ok: Object.values(checks).every((check) => check && check.ok !== false),
    files,
    checks,
  };
  gate.proof = writeProof(proposal, worktree, gate);
  gate.ok = gate.ok && gate.proof.ok;
  return gate;
}

module.exports = { run, changedFiles, syntaxCheck, secretScan, dangerousScan, lint, tests, behavior, writeProof, SECRET_PATTERNS, GREEN_DANGER };
