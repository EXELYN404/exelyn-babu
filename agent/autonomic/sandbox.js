'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const policy = require('./policy');
const trust = require('./trust_kernel');
const telemetry = require('./telemetry');
const worktree = require('../worktree');
const gate = require('./verification_gate');

function git(args, cwd) {
  try {
    return { ok: true, output: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
  } catch (error) {
    return { ok: false, error: String(error.stderr || error.message).trim() };
  }
}

function safeRelative(file) {
  const normalized = trust.normalize(file);
  if (!normalized || normalized.startsWith('/') || normalized.split('/').includes('..')) return null;
  return normalized;
}

function applyChanges(worktreeDir, proposal) {
  const written = [];
  const seen = new Set();
  for (const change of [...(proposal.changes || []), ...(proposal.tests || [])]) {
    const relative = safeRelative(change.path);
    if (!relative || seen.has(relative)) continue;
    seen.add(relative);
    const target = path.join(worktreeDir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(change.content == null ? '' : change.content), 'utf8');
    written.push(relative);
  }
  if (proposal.patch) {
    try {
      execFileSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd: worktreeDir, input: String(proposal.patch), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      throw new Error(`Patch apply failed: ${String(error.stderr || error.message).trim()}`, { cause: error });
    }
  }
  return written;
}

function dirty(root) {
  const result = git(['status', '--porcelain', '--untracked-files=all'], root);
  if (!result.ok) return true;
  const lines = result.output.split('\n').filter(Boolean).filter((line) => {
    const file = trust.normalize(line.slice(3).trim().replace(/^.* -> /, ''));
    return !file.startsWith('.exelyn/worktrees/') && !file.startsWith('memory/autonomic/') && !file.startsWith('memory/behavior/');
  });
  return lines.length > 0;
}

function cleanup(name, branch, root) {
  try { worktree.remove(name, { cwd: root }); } catch {}
  if (branch) git(['branch', '-D', branch], root);
}

function appendChangelog(proposal, result) {
  const line = `- ${new Date().toISOString()} — ${proposal.kind} — ${proposal.id} — ${proposal.problem.slice(0, 160)} — ${result.files.length} file(s) — proof ${result.gate.proof.root.slice(0, 12)}`;
  paths.append(paths.FILES.changelog, `${line}\n`);
}

async function runProposal(proposal = {}) {
  if (!paths.enabled()) return { ok: false, skipped: true, reason: 'autonomic disabled' };
  paths.ensure();
  const root = paths.ROOT;
  const files = [...(proposal.changes || []), ...(proposal.tests || [])].map((change) => safeRelative(change.path)).filter(Boolean);
  const classification = policy.classify(files);
  if ((proposal.requiresHuman || classification.requiresHuman) && !proposal.approvedBy) {
    return { ok: false, requiresHuman: true, reason: 'red-zone change requires human approval', zone: 'red' };
  }
  if (!proposal.changes?.length && !proposal.patch) {
    return { ok: false, needsPatch: true, reason: 'no concrete change was supplied' };
  }
  if (dirty(root)) {
    telemetry.record('evolution', { name: proposal.id, ok: false, error: 'working tree is dirty', data: { proposalId: proposal.id } });
    return { ok: false, dirtyTree: true, reason: 'working tree is dirty; user changes were not touched' };
  }
  const created = worktree.create(`autonomic-${proposal.id}`, { cwd: root });
  if (!created.ok) {
    telemetry.record('evolution', { name: proposal.id, ok: false, error: created.error, data: { proposalId: proposal.id } });
    return { ok: false, error: created.error };
  }
  const wt = created.path;
  try {
    const written = applyChanges(wt, proposal);
    const behaviorCommand = String(proposal.behaviorCommand || process.env.EXELYN_AUTONOMIC_BEHAVIOR_CMD || '').trim();
    if (behaviorCommand) {
      try {
        const behaviorDiff = require('../behavior_diff');
        proposal.behaviorBaseline = await behaviorDiff.capture('autonomic-baseline', { command: behaviorCommand, cwd: root, timeout: 120000 });
      } catch {}
    }
    const checked = await gate.run(wt, proposal);
    const result = {
      ok: checked.ok,
      merged: false,
      rolledBack: false,
      files: checked.files.length ? checked.files : written,
      gate: checked,
      worktree: wt,
      branch: created.branch,
    };
    if (!checked.ok) {
      cleanup(created.name, created.branch, root);
      result.rolledBack = true;
      telemetry.record('evolution', { name: proposal.id, ok: false, error: 'verification gate rejected the change', data: { proposalId: proposal.id, checks: checked.checks } });
      return result;
    }
    if (dirty(root)) {
      cleanup(created.name, created.branch, root);
      result.rolledBack = true;
      result.dirtyTree = true;
      result.reason = 'working tree became dirty before merge';
      return result;
    }
    const committed = git(['add', '-A'], wt).ok
      && git(['-c', 'user.name=Exelyn Autonomic', '-c', 'user.email=autonomic@localhost', 'commit', '-m', `autonomic: ${proposal.kind} ${proposal.id}`], wt).ok;
    if (!committed) {
      cleanup(created.name, created.branch, root);
      result.rolledBack = true;
      result.reason = 'could not commit the verified change in the worktree';
      return result;
    }
    const merged = git(['merge', '--ff-only', created.branch], root);
    if (!merged.ok) {
      cleanup(created.name, created.branch, root);
      result.rolledBack = true;
      result.reason = `atomic merge failed: ${merged.error}`;
      telemetry.record('evolution', { name: proposal.id, ok: false, error: result.reason, data: { proposalId: proposal.id } });
      return result;
    }
    cleanup(created.name, created.branch, root);
    result.merged = true;
    result.ok = true;
    appendChangelog(proposal, result);
    telemetry.record('evolution', { name: proposal.id, ok: true, data: { proposalId: proposal.id, files: result.files, proof: checked.proof } });
    return result;
  } catch (error) {
    cleanup(created.name, created.branch, root);
    telemetry.record('evolution', { name: proposal.id, ok: false, error: error.message, data: { proposalId: proposal.id } });
    return { ok: false, error: error.message, rolledBack: true, worktree: wt, branch: created.branch };
  }
}

module.exports = { runProposal, applyChanges, dirty, cleanup, git, safeRelative };
