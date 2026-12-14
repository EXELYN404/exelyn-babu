'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-runtime-os-'));
process.env.EXELYN_RUNTIME_OS_TEST = '1';
process.env.EXELYN_RUNTIME_DIR = path.join(root, 'runtime');
process.env.EXELYN_ATTEST_DIR = path.join(root, 'attest');
process.env.EXELYN_IDENTITY_DIR = path.join(root, 'identity');
process.env.EXELYN_CONTRACTS_DIR = path.join(root, 'contracts');
process.env.EXELYN_BEHAVIOR_CI_DIR = path.join(root, 'behavior-ci');
process.env.EXELYN_MISSION_DIR = path.join(root, 'mission');
process.env.EXELYN_HYBRID_DIR = path.join(root, 'hybrid');
process.env.EXELYN_SKILL_SUPPLY_DIR = path.join(root, 'skill-supply');
process.env.EXELYN_POLICY_LEARNING_DIR = path.join(root, 'policy-learning');

const runtime = require('../agent/runtime_os');
const capability = require('../agent/capability_tokens');
const contracts = require('../agent/agent_contracts');
const identity = require('../agent/agent_identity');
const behavior = require('../agent/behavior_ci');
const policy = require('../agent/policy_learning');

function context() {
  return { workspace: root, sessionId: 'session-runtime-os', autoSkills: false };
}

test('runtime OS starts automatically and issues identity, token, and contract', () => {
  const started = runtime.beginTurn('build a small feature', context());
  assert.ok(started.runtime.runId);
  assert.ok(started.ctx.capabilityToken);
  assert.ok(started.ctx.agentIdentity.did);
  assert.ok(started.ctx.runtimeContract.id);
  assert.equal(identity.verify(started.ctx.agentIdentity).ok, true);
  assert.equal(contracts.verify(started.ctx.runtimeContract).ok, true);
});

test('capability token allows workspace writes and denies sensitive or outside paths', () => {
  const started = runtime.beginTurn('write a file', context());
  const ctx = started.ctx;
  const valid = capability.check(ctx.capabilityToken, 'write_file', { path: path.join(root, 'note.txt'), content: 'ok' }, ctx);
  assert.equal(valid.ok, true);
  const sensitive = capability.check(ctx.capabilityToken, 'write_file', { path: '.env', content: 'SECRET=1' }, ctx);
  assert.equal(sensitive.ok, false);
  const outside = capability.check(ctx.capabilityToken, 'write_file', { path: '/etc/passwd', content: 'x' }, ctx);
  assert.equal(outside.ok, false);
});

test('runtime proof is created, verifies, and detects tampering', () => {
  const started = runtime.beginTurn('prove the run', context());
  const ctx = started.ctx;
  const before = runtime.beforeTool('write_file', { path: path.join(root, 'proof.txt'), content: 'hello' }, ctx);
  assert.equal(before.ok, true);
  runtime.afterTool('write_file', { path: path.join(root, 'proof.txt'), content: 'hello' }, 'File written: proof.txt', ctx, before.prediction);
  const result = runtime.finishTurn('prove the run', {
    success: true,
    output: 'proof complete',
    savedFiles: [path.join(root, 'proof.txt')],
    steps: [],
    observations: [{ tool: 'write_file', ok: true, result: 'File written: proof.txt' }],
  }, ctx);
  assert.equal(result.runtime.proof.ok, true);
  assert.ok(fs.existsSync(result.runtime.proof.file));
  const verified = runtime.verify(result.runtime.runId);
  assert.equal(verified.ok, true);
  assert.equal(verified.signatureOk, true);

  const bundle = JSON.parse(fs.readFileSync(result.runtime.proof.file, 'utf8'));
  bundle.entries[0].data.goal = 'forged goal';
  fs.writeFileSync(result.runtime.proof.file, `${JSON.stringify(bundle, null, 2)}\n`);
  const tampered = runtime.verify(result.runtime.runId);
  assert.equal(tampered.ok, false);
});

test('contract fulfillment requires a signed proof root', () => {
  const card = identity.ensure({ workspace: root });
  const contract = contracts.create({ runId: 'contract-test', goal: 'deliver proof', workspace: root, identity: card });
  assert.equal(contracts.verify(contract).ok, true);
  const missing = contracts.fulfill(contract, null, { success: true });
  assert.equal(missing.ok, false);
  const fulfilled = contracts.fulfill(contract, { manifest: { root: 'abc123' }, sessionId: 's', result: { outputHash: 'def456' } }, { success: true });
  assert.equal(fulfilled.ok, true);
  assert.equal(fulfilled.contract.status, 'fulfilled');
});

test('behavior CI records a baseline and detects drift', () => {
  const first = behavior.finish('run-a', { success: true }, { runtimeGoal: 'same goal' });
  assert.equal(first.summary, 'Baseline recorded.');
  behavior.observe('run-b', 'run_command', { command: 'node -v' }, 'v24.0.0');
  const second = behavior.finish('run-b', { success: true }, { runtimeGoal: 'same goal' });
  assert.equal(second.previousRunId, 'run-a');
  assert.ok(Array.isArray(second.changed));
});

test('policy learning turns repeated decisions into suggestions', () => {
  policy.recordDecision({ tool: 'write_file', risk: 'high', decision: 'deny', reason: 'outside workspace' }, context());
  policy.recordDecision({ tool: 'write_file', risk: 'high', decision: 'deny', reason: 'outside workspace' }, context());
  const result = policy.suggest(context());
  assert.ok(result.suggestions.some((item) => item.tool === 'write_file' && item.count >= 2));
});

test('modern loop attaches the runtime proof without manual activation', async () => {
  const modernLoop = require('../agent/modern_loop');
  const result = await modernLoop.run('hello runtime', {
    workspace: root,
    autoSkills: false,
    callModel: async () => 'runtime is active',
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'runtime is active');
  assert.ok(result.runtime);
  assert.equal(result.runtime.automatic, true);
  assert.equal(result.runtime.proof.ok, true);
  assert.equal(result.runtime.stages.capability, true);
});
