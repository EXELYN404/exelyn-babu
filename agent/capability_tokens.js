'use strict';

const crypto = require('crypto');
const path = require('path');
const attest = require('./attest');
const policy = require('./policy_engine');
const offline = require('./offline');

const NETWORK = new Set([
  ...offline.NETWORK_TOOLS,
  'web_search', 'web_open', 'web_extract', 'browser_eval', 'browser_text',
]);

const MUTATION = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file', 'insert_file',
  'delete_file', 'move_file', 'copy_file', 'make_dir', 'remove_dir', 'apply_patch',
  'multi_edit', 'replace_in_files', 'undo_edit', 'git_commit', 'git_push',
]);

function enabled(ctx = {}) {
  return process.env.EXELYN_CAPABILITY_TOKENS !== '0' && ctx.capabilityTokens !== false;
}

function idFor(runId) {
  return `cap-${String(runId || 'run').replace(/[^A-Za-z0-9_.-]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
}

function isInside(file, root) {
  if (!file || !root) return false;
  const target = path.resolve(String(file));
  const base = path.resolve(String(root));
  return target === base || target.startsWith(base + path.sep);
}

function issue({ runId, workspace, creationTarget, input, identity, budget, ttlMs } = {}) {
  const root = path.resolve(workspace || process.cwd());
  const target = creationTarget ? path.resolve(String(creationTarget)) : '';
  const now = Date.now();
  const token = {
    version: 1,
    id: idFor(runId),
    runId: String(runId || ''),
    issuer: identity?.did || '',
    issuerPublicKey: identity?.publicKey || attest.publicKeyPem(),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + (Number(ttlMs) || 24 * 60 * 60 * 1000)).toISOString(),
    scope: {
      workspace: root,
      paths: [root, target].filter(Boolean),
      deniedPaths: ['.env', '.env.*', '**/.env', '**/.env.*', '.ssh/**', '.aws/**', 'id_rsa', 'id_ed25519'],
      network: true,
      mutations: true,
      commands: { deny: [] },
      risk: { deny: [], requireApproval: [] },
      maxToolCalls: Number(budget?.maxToolCalls) || 0,
    },
    intentHash: attest.hash(String(input || '')),
  };
  token.signature = attest.sign(token);
  return token;
}

function check(token, tool, args = {}, ctx = {}) {
  if (!enabled(ctx)) return { ok: true, skipped: true, reason: 'capability tokens disabled' };
  if (!token) return { ok: true, skipped: true, reason: 'no token attached' };
  const unsigned = { ...token };
  delete unsigned.signature;
  const publicKey = token.issuerPublicKey || ctx.agentIdentity?.publicKey;
  if (!attest.verifyValue(unsigned, token.signature, publicKey)) {
    return { ok: false, reason: 'CAPABILITY TOKEN invalid: signature mismatch.' };
  }
  if (Date.now() > Date.parse(token.expiresAt)) {
    return { ok: false, reason: `CAPABILITY TOKEN expired at ${token.expiresAt}.` };
  }
  if (token.scope?.workspace && !isInside(ctx.workspace || process.cwd(), token.scope.workspace) && !ctx.fullAccess) {
    return { ok: false, reason: `CAPABILITY TOKEN workspace mismatch: ${ctx.workspace || process.cwd()}.` };
  }
  const candidate = policy.pathCandidate(args || {}, { ...ctx, workspace: token.scope?.workspace || ctx.workspace });
  if (candidate && typeof candidate === 'object' && candidate.outside) {
    if (!ctx.fullAccess && !ctx.allowOutside) {
      return { ok: false, reason: `CAPABILITY TOKEN denied path outside scope: ${candidate.outside}.` };
    }
  }
  if (candidate && typeof candidate === 'object' && candidate.relative) {
    if (policy.matches(candidate.relative, token.scope?.deniedPaths || [])) {
      return { ok: false, reason: `CAPABILITY TOKEN denied sensitive path: ${candidate.relative}.` };
    }
    const allowed = token.scope?.paths || [];
    if (allowed.length && !allowed.some((root) => isInside(path.resolve(token.scope.workspace, candidate.relative), root))) {
      return { ok: false, reason: `CAPABILITY TOKEN path outside allowed scope: ${candidate.relative}.` };
    }
  }
  if (MUTATION.has(String(tool)) && token.scope?.mutations === false) {
    return { ok: false, reason: `CAPABILITY TOKEN denies mutation tool ${tool}.` };
  }
  if (NETWORK.has(String(tool)) && token.scope?.network === false) {
    return { ok: false, reason: `CAPABILITY TOKEN denies network tool ${tool}.` };
  }
  const command = policy.commandOf(args || {});
  if (command && policy.regexMatches(command, token.scope?.commands?.deny || [])) {
    return { ok: false, reason: 'CAPABILITY TOKEN denied command by scope.' };
  }
  const budget = ctx.budget?.snapshot?.();
  if (budget?.stopped) {
    return { ok: false, reason: `CAPABILITY TOKEN budget exhausted: ${budget.reason || 'limit reached'}.` };
  }
  return { ok: true, tokenId: token.id, runId: token.runId };
}

function describe(token) {
  if (!token) return null;
  return {
    id: token.id,
    runId: token.runId,
    issuer: token.issuer,
    expiresAt: token.expiresAt,
    scope: token.scope,
  };
}

module.exports = { enabled, issue, check, describe, NETWORK, MUTATION };
