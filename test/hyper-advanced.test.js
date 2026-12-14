'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const incident = require('../agent/hyper_autonomy/incident_replay');
const flake = require('../agent/hyper_autonomy/flake_court');
const drift = require('../agent/hyper_autonomy/behavior_drift');
const hypothesis = require('../agent/hyper_autonomy/hypothesis_tournament');
const experiment = require('../agent/hyper_autonomy/experiment_lab');
const contract = require('../agent/hyper_autonomy/contract_agent');
const calibration = require('../agent/hyper_autonomy/self_model_calibration');
const oncall = require('../agent/hyper_autonomy/oncall');
const docsDoctor = require('../agent/hyper_autonomy/docs_doctor');
const environment = require('../agent/hyper_autonomy/environment_drift');
const ops = require('../agent/hyper_autonomy/ops');

test('incident replay bisects to the first bad commit without applying a fix', async () => {
  const commits = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
  let fixed = 0;
  const result = await incident.run({
    commits,
    check: async (commit) => commits.indexOf(commit) < 4,
    fix: async () => { fixed += 1; return { ok: true }; },
  });
  assert.equal(result.ok, true);
  assert.equal(result.culprit, 'c5');
  assert.ok(result.checked <= 4);
  assert.equal(result.dryRun, true);
  assert.equal(fixed, 0);
});

test('incident replay calls replay and fix only with apply', async () => {
  let replayed = null;
  let fixed = null;
  const result = await incident.run({
    commits: ['c1', 'c2', 'c3'],
    check: async (commit) => commit === 'c1',
    replay: async (commit) => { replayed = commit; return { ok: true, trace: 't' }; },
    apply: true,
    fix: async ({ culprit, replay }) => { fixed = { culprit, replay }; return { ok: true }; },
  });
  assert.equal(result.culprit, 'c2');
  assert.equal(replayed, 'c2');
  assert.equal(fixed.culprit, 'c2');
  assert.equal(fixed.replay.trace, 't');
  assert.equal(result.dryRun, false);
});

test('flake court separates stable, flaky, and real failures', async () => {
  assert.equal(flake.classify([{ ok: true }, { ok: true }]).status, 'stable');
  assert.equal(flake.classify([{ ok: true }, { ok: false }]).status, 'flaky');
  assert.equal(flake.classify([{ ok: false }, { ok: false }]).status, 'real-failure');

  let quarantined = 0;
  const result = await flake.run({
    repeats: 4,
    runTest: async ({ index }) => ({ ok: index % 2 === 0 }),
    apply: true,
    quarantine: async () => { quarantined += 1; return { ok: true }; },
  });
  assert.equal(result.status, 'flaky');
  assert.equal(result.ok, false);
  assert.equal(result.dryRun, false);
  assert.equal(quarantined, 1);
});

test('behavior drift detects snapshot changes and weak mutation scores', async () => {
  assert.equal(drift.compareSnapshots({ a: 1 }, { a: 1 }).changed, false);
  assert.equal(drift.compareSnapshots({ a: 1 }, { a: 2 }).changed, true);
  const score = drift.mutationScore([{ killed: true }, { killed: false }]);
  assert.equal(score.rate, 0.5);
  let strengthened = 0;
  const result = await drift.run({
    baseline: { output: 'a' },
    current: { output: 'b' },
    mutants: [{ killed: true }, { killed: false }],
    apply: true,
    strengthen: async () => { strengthened += 1; return { ok: true }; },
  });
  assert.equal(result.status, 'drift-detected');
  assert.equal(result.ok, false);
  assert.equal(result.weakTests, true);
  assert.equal(strengthened, 1);
});

test('hypothesis tournament ranks supported evidence and gates the fix', async () => {
  const ranked = hypothesis.rank([
    { id: 'cache', supported: false },
    { id: 'race', supported: true, confidence: 0.8, evidence: ['e1', 'e2'] },
    { id: 'config', supported: true, confidence: 0.5, evidence: ['e1'] },
  ]);
  assert.equal(ranked.winner.id, 'race');
  assert.equal(ranked.eliminated.length, 1);

  let fixed = null;
  const result = await hypothesis.tournament({
    hypotheses: [{ id: 'race' }, { id: 'config' }],
    probe: async (item) => ({ supported: item.id === 'race', confidence: 0.9, evidence: ['trace'] }),
    apply: true,
    fix: async (winner) => { fixed = winner.id; return { ok: true }; },
  });
  assert.equal(result.winner.id, 'race');
  assert.equal(fixed, 'race');
  assert.equal(result.dryRun, false);
});

test('experiment lab scores variants and promotes only with apply', async () => {
  const scored = experiment.scoreVariants([
    { id: 'fast', metrics: { speed: 10, errors: -1 } },
    { id: 'safe', metrics: { speed: 6, errors: 0 } },
  ], { speed: 1, errors: 1 });
  assert.equal(scored.winner.id, 'fast');

  let promoted = null;
  const result = await experiment.run({
    variants: [{ id: 'a' }, { id: 'b' }],
    measure: async (variant) => ({ speed: variant.id === 'b' ? 20 : 10 }),
    weights: { speed: 1 },
    apply: true,
    promote: async (winner) => { promoted = winner.id; return { ok: true }; },
  });
  assert.equal(result.winner.id, 'b');
  assert.equal(promoted, 'b');
  assert.equal(result.dryRun, false);
});

test('contract agent finds impacted dependents and gates cross-repo PRs', async () => {
  const planned = contract.plan({
    changedFiles: ['agent/api.js'],
    dependents: [
      { name: 'web', watches: ['agent/api.js'] },
      { name: 'mobile', watches: ['agent/other.js'] },
    ],
  });
  assert.equal(planned.impacted.length, 1);
  assert.equal(planned.impacted[0].name, 'web');

  let opened = 0;
  const result = await contract.run({
    changedFiles: ['agent/api.js'],
    dependents: [{ name: 'web', watches: ['agent/api.js'] }],
    check: async () => ({ ok: false, reason: 'schema mismatch' }),
    apply: true,
    openPr: async () => { opened += 1; return { ok: true, url: 'pr' }; },
  });
  assert.equal(result.status, 'contract-broken');
  assert.equal(result.ok, false);
  assert.equal(opened, 1);
});

test('self-model calibration reports Brier score and requests approval when uncertain', () => {
  const result = calibration.calibrate([
    { confidence: 0.9, success: true },
    { confidence: 0.8, success: false },
    { confidence: 0.2, success: false },
  ]);
  assert.equal(result.samples, 3);
  assert.ok(result.brier > 0);
  assert.equal(calibration.recommend(0.4, result).requestApproval, true);
  assert.equal(calibration.recommend(0.9, { brier: 0.05 }).requestApproval, false);
});

test('on-call assessor recommends rollback only for a recent deploy', async () => {
  const healthy = oncall.assess({ errorRate: 0.01, latencyMs: 100, deployAgeMs: 60000 });
  assert.equal(healthy.ok, true);
  const degraded = oncall.assess({ errorRate: 0.2, latencyMs: 4000, deployAgeMs: 60000 });
  assert.equal(degraded.degraded, true);
  assert.equal(degraded.recommendRollback, true);
  const stale = oncall.assess({ errorRate: 0.2, latencyMs: 4000, deployAgeMs: 2 * 60 * 60 * 1000 });
  assert.equal(stale.recommendRollback, false);

  let rolledBack = 0;
  const result = await oncall.run({
    probe: async () => ({ errorRate: 0.2, latencyMs: 4000, deployAgeMs: 60000 }),
    apply: true,
    rollback: async () => { rolledBack += 1; return { ok: true }; },
  });
  assert.equal(result.status, 'incident-rollback-ready');
  assert.equal(rolledBack, 1);
});

test('docs doctor extracts and executes code blocks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-docs-doctor-'));
  fs.writeFileSync(path.join(root, 'README.md'), '# Demo\n\n```bash\necho ok\n```\n\n```js\nthrow new Error("bad")\n```\n');
  try {
    const blocks = docsDoctor.extractCodeBlocks(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), 'bash');
    assert.equal(blocks.length, 1);
    const result = await docsDoctor.run({
      root,
      docs: ['README.md'],
      execute: async ({ block }) => ({ ok: block.language === 'bash' }),
    });
    assert.equal(result.blocks, 2);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].language, 'js');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('environment drift compares values and repairs only with apply', async () => {
  const compared = environment.compare({ node: '24', mode: 'prod' }, { node: '24', mode: 'dev' });
  assert.equal(compared.ok, false);
  assert.equal(compared.drift[0].key, 'mode');
  let repaired = null;
  const result = await environment.run({
    expected: { node: '24' },
    actual: { node: '20' },
    apply: true,
    repair: async (items) => { repaired = items; return { ok: true }; },
  });
  assert.equal(result.status, 'drift');
  assert.equal(result.dryRun, false);
  assert.equal(repaired[0].key, 'node');
});

test('advanced ops dispatcher exposes safe tool actions', async () => {
  const flakeResult = await ops.dispatch('flake', { samples: [{ ok: true }, { ok: false }] });
  assert.equal(flakeResult.status, 'flaky');
  const incidentResult = await ops.dispatch('incident', {
    commits: ['a', 'b', 'c'],
    checkResults: [true, false, false],
  });
  assert.equal(incidentResult.culprit, 'b');
  const hypothesisResult = await ops.dispatch('hypothesis', {
    hypotheses: [{ id: 'cache', supported: false }, { id: 'race', supported: true, confidence: 0.9 }],
  });
  assert.equal(hypothesisResult.winner.id, 'race');
  const envResult = await ops.dispatch('environment', { expected: { node: '24' }, actual: { node: '20' } });
  assert.equal(envResult.drift[0].key, 'node');
  assert.deepEqual(ops.list(), ['incident', 'flake', 'drift', 'hypothesis', 'experiment', 'contract', 'calibration', 'oncall', 'docs', 'environment']);
});
