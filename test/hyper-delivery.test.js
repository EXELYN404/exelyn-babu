'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const delivery = require('../agent/hyper_autonomy/delivery_autopilot');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-delivery-'));
}

function failedCi(overrides = {}) {
  return {
    status: async () => ({ ok: true, green: false, repo: 'owner/repo', run: { id: 10, conclusion: 'failure' } }),
    failedLogs: async () => ({ run: { id: 10, conclusion: 'failure' }, text: 'AssertionError: boom' }),
    fixPrompt: (run, logs) => `fix ${run.id}: ${logs}`,
    ...overrides,
  };
}

test('delivery plan is dry-run by default and lists approvals', () => {
  const plan = delivery.plan({ command: 'npm test' });
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.command, 'npm test');
  assert.ok(plan.steps.includes('open-pr'));
  assert.deepEqual(plan.approvals, { push: false, pr: false });
});

test('delivery returns green without calling the fixer', async () => {
  const ci = {
    status: async () => ({ ok: true, green: true, run: { id: 1, conclusion: 'success' } }),
    failedLogs: async () => { throw new Error('must not be called'); },
  };
  const result = await delivery.run({ ci, fix: async () => { throw new Error('must not be called'); } });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'green');
  assert.equal(result.dryRun, true);
});

test('delivery plans a fix without pushing by default', async () => {
  const ci = failedCi();
  let fixed = 0;
  let pushed = 0;
  ci.commitAndPush = () => { pushed += 1; return { ok: true }; };
  const result = await delivery.run({
    ci,
    fix: async ({ prompt }) => {
      fixed += 1;
      assert.match(prompt, /fix 10/);
      return { ok: true };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'planned');
  assert.equal(result.dryRun, true);
  assert.equal(fixed, 1);
  assert.equal(pushed, 0);
  assert.equal(result.commit.dryRun, true);
});

test('delivery requires explicit push approval before applying', async () => {
  const ci = failedCi();
  let pushed = 0;
  ci.commitAndPush = () => { pushed += 1; return { ok: true }; };
  const result = await delivery.run({ ci, apply: true, fix: async () => ({ ok: true }) });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'approval-required');
  assert.equal(pushed, 0);
});

test('delivery applies a verified fix and creates a PR only with approval', async () => {
  const ci = failedCi();
  let pushed = 0;
  let waited = 0;
  ci.commitAndPush = () => { pushed += 1; return { ok: true, changed: true, commit: 'abcdef123456' }; };
  ci.waitForRun = async () => { waited += 1; return { id: 11, conclusion: 'success' }; };
  let prPayload = null;
  const pr = { create: async (payload) => { prPayload = payload; return { ok: true, url: 'https://example.test/pr/1' }; } };
  const result = await delivery.run({
    ci,
    apply: true,
    allowPush: true,
    createPr: true,
    allowPr: true,
    branch: 'fix/ci',
    pr,
    fix: async () => ({ ok: true }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'green');
  assert.equal(result.dryRun, false);
  assert.equal(pushed, 1);
  assert.equal(waited, 1);
  assert.equal(prPayload.branch, 'fix/ci');
  assert.equal(result.pr.ok, true);
});

test('regression capture is dry-run unless apply is explicit', async () => {
  const workspace = tempWorkspace();
  const repro = {
    capture: async () => ({ failed: true, command: 'node -e "process.exit(1)"', cwd: workspace }),
    testSource: () => "'use strict';\n// regression",
    forge: () => { throw new Error('must not forge in dry-run'); },
    runTest: () => { throw new Error('must not run in dry-run'); },
  };
  try {
    const result = await delivery.regression({ cwd: workspace, command: 'node -e "process.exit(1)"', repro });
    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.equal(result.status, 'planned');
    assert.match(result.source, /regression/);
    assert.ok(result.testPath);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('regression apply forges and verifies a failing test', async () => {
  const workspace = tempWorkspace();
  const repro = {
    capture: async () => ({ failed: true, command: 'node -e "process.exit(1)"', cwd: workspace }),
    testSource: () => "'use strict';\n// regression",
    forge: (bundle, options) => ({ file: path.join(workspace, options.testPath), relative: options.testPath }),
    runTest: async () => ({ ok: false, code: 1 }),
  };
  try {
    const result = await delivery.regression({ cwd: workspace, command: 'node -e "process.exit(1)"', repro, apply: true });
    assert.equal(result.ok, true);
    assert.equal(result.status, 'reproduced');
    assert.equal(result.dryRun, false);
    assert.equal(result.verification.ok, false);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('regression skips a command that already passes', async () => {
  const repro = { capture: async () => ({ failed: false, command: 'true' }) };
  const result = await delivery.regression({ command: 'true', repro });
  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
  assert.equal(result.status, 'not-failing');
});

const canary = require('../agent/hyper_autonomy/canary');
const dependencyAudit = require('../agent/hyper_autonomy/dependency_audit');

test('canary reports a healthy rollout and a degraded rollout', async () => {
  const healthy = await canary.run({
    probe: async (phase) => phase === 'baseline'
      ? { errorRate: 0.01, latencyMs: 100, samples: 40 }
      : { errorRate: 0.02, latencyMs: 110, samples: 40 },
  });
  assert.equal(healthy.ok, true);
  assert.equal(healthy.status, 'healthy');

  const degraded = await canary.run({
    probe: async (phase) => phase === 'baseline'
      ? { errorRate: 0.01, latencyMs: 100, samples: 40 }
      : { errorRate: 0.2, latencyMs: 400, samples: 40 },
  });
  assert.equal(degraded.ok, false);
  assert.equal(degraded.status, 'degraded');
  assert.equal(degraded.dryRun, true);
  assert.ok(degraded.decision.reasons.length >= 2);
});

test('canary rolls back only when apply is explicit', async () => {
  let rolledBack = 0;
  const result = await canary.run({
    apply: true,
    probe: async (phase) => phase === 'baseline'
      ? { errorRate: 0.01, latencyMs: 100, samples: 40 }
      : { errorRate: 0.2, latencyMs: 400, samples: 40 },
    rollback: async ({ reason }) => {
      rolledBack += 1;
      assert.match(reason, /error rate|latency/i);
      return { ok: true, to: 'previous' };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'rolled-back');
  assert.equal(rolledBack, 1);
});

test('dependency audit parses npm output and filters by severity', async () => {
  const payload = {
    vulnerabilities: {
      left: { severity: 'critical', range: '<1.0.0', via: [{ title: 'RCE' }], fixAvailable: true },
      right: { severity: 'moderate', range: '<2.0.0', via: ['prototype pollution'], fixAvailable: false },
      top: { severity: 'high', range: '<3.0.0', via: ['DoS'], fixAvailable: { name: 'top', version: '3.0.1' } },
    },
  };
  const findings = dependencyAudit.parse(payload);
  assert.equal(findings.length, 3);
  const plan = dependencyAudit.plan(findings, { minSeverity: 'high' });
  assert.equal(plan.total, 3);
  assert.equal(plan.actionable, 2);
  assert.equal(plan.items[0].severity, 'critical');
  assert.equal(plan.items[0].fixAvailable, true);

  const result = await dependencyAudit.run({ audit: async () => payload, minSeverity: 'high' });
  assert.equal(result.ok, true);
  assert.equal(result.requiresReview, true);
  assert.equal(result.actionable, 2);
});

test('dependency audit skips without an adapter', async () => {
  const result = await dependencyAudit.run({});
  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
});
