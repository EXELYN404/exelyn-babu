'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomic-'));
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomic-state-'));

process.env.EXELYN_AUTONOMIC_TEST = '1';
process.env.EXELYN_AUTONOMIC_ROOT = ROOT;
process.env.EXELYN_AUTONOMIC_DIR = STATE;
process.env.EXELYN_ATTEST_DIR = path.join(STATE, 'attest');
process.env.EXELYN_BEHAVIOR_DIR = path.join(STATE, 'behavior');
process.env.EXELYN_AUTONOMIC_TEST_CMD = 'node --test test/*.test.js';
process.env.EXELYN_AUTONOMIC_RERUN = '0';
process.env.EXELYN_AUTONOMIC_LINT = '0';
process.env.EXELYN_AUTONOMIC_WRAP_PROVIDER = '0';
process.env.EXELYN_AUTONOMIC_MAX_PER_HOUR = '100';

const paths = require('../agent/autonomic/paths');
const core = require('../agent/autonomic/core');
const queue = require('../agent/autonomic/evolution_queue');
const telemetry = require('../agent/autonomic/telemetry');
const guardian = require('../agent/autonomic/guardian');

const sqliteAvailable = (() => {
  try {
    require('node:sqlite');
    return true;
  } catch {
    return false;
  }
})();

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

fs.writeFileSync(path.join(ROOT, 'package.json'), JSON.stringify({
  name: 'autonomic-fixture',
  version: '1.0.0',
  scripts: { test: 'node --test test/*.test.js' },
}, null, 2));
fs.mkdirSync(path.join(ROOT, 'tools'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'test'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'tools', 'buggy.js'), `'use strict';
module.exports = {
  run(args = {}) {
    const value = args.value;
    return value.toFixed(2);
  },
};
`);
fs.writeFileSync(path.join(ROOT, 'test', 'buggy.test.js'), `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tool = require('../tools/buggy');
test('formats a number', () => { assert.equal(tool.run({ value: 2 }), '2.00'); });
`);
git(['init', '-q']);
git(['config', 'user.email', 'test@example.com']);
git(['config', 'user.name', 'Test']);
git(['add', '.']);
git(['commit', '-qm', 'init']);
const INIT = git(['rev-parse', 'HEAD']);

function reset() {
  git(['reset', '--hard', INIT]);
  git(['clean', '-fdq']);
  try { git(['worktree', 'prune']); } catch {}
  fs.rmSync(STATE, { recursive: true, force: true });
  core._reset();
  core.start({ workspace: ROOT });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
}

function fixedBug() {
  return [
    {
      path: 'tools/buggy.js',
      content: `'use strict';
module.exports = {
  run(args = {}) {
    const value = Number(args.value);
    if (!Number.isFinite(value)) throw new TypeError('value must be a finite number');
    return value.toFixed(2);
  },
};
`,
    },
    {
      path: 'test/buggy-regression.test.js',
      content: `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tool = require('../tools/buggy');
test('rejects a missing value instead of crashing', () => {
  assert.throws(() => tool.run({}), TypeError);
});
`,
    },
  ];
}

test('autonomic core starts automatically and writes telemetry and self-model', () => {
  reset();
  const status = core.status();
  assert.equal(status.enabled, true);
  assert.equal(status.started, true);
  assert.equal(status.telemetry.health.sqlite, sqliteAvailable);
  assert.ok(fs.existsSync(paths.FILES.selfModel));
  assert.ok(fs.existsSync(paths.FILES.changelog));
  assert.ok(status.policy.red.length > 0);
  assert.equal(status.guardian.available.ok, true);
});

test('self-healing applies a verified patch automatically', async () => {
  reset();
  const proposal = queue.enqueue({
    kind: 'bugfix',
    problem: 'TypeError: Cannot read properties of null (reading toFixed)',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['tools/buggy.js'],
    changes: fixedBug(),
    behaviorCommand: 'node -e "console.log(42)"',
  });
  const result = await core.tick();
  assert.equal(result.ok, true);
  assert.equal(result.merged, true);
  assert.equal(result.gate.proof.signatureOk, true);
  assert.equal(result.gate.checks.behavior.status, 'compared');
  assert.match(fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8'), /Number\.isFinite/);
  assert.equal(queue.get(proposal.id).status, 'done');
  assert.equal(core.changelog(1).length, 1);
});

test('a broken patch is rejected and rolled back without touching main', async () => {
  reset();
  const before = fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8');
  const proposal = queue.enqueue({
    kind: 'bugfix',
    problem: 'broken patch',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['tools/buggy.js'],
    changes: [
      { path: 'tools/buggy.js', content: 'module.exports = { run() { throw new Error("broken"); } };\n' },
      { path: 'test/broken.test.js', content: "const test = require('node:test'); test('always fails', () => { throw new Error('nope'); });\n" },
    ],
  });
  const result = await core.tick();
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(result.gate.checks.tests.ok, false);
  assert.equal(fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8'), before);
  assert.equal(queue.get(proposal.id).status, 'failed');
  assert.equal(git(['worktree', 'list', '--porcelain']).split('\n').filter((line) => line.startsWith('worktree ')).length, 1);
});

test('red-zone changes wait for human approval, then apply', async () => {
  reset();
  fs.mkdirSync(path.join(ROOT, 'agent'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'agent', 'safety_rails.js'), 'module.exports = { ok: true };\n');
  git(['add', 'agent/safety_rails.js']);
  git(['commit', '-qm', 'safety']);
  const proposal = queue.enqueue({
    kind: 'bugfix',
    problem: 'safety change',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['agent/safety_rails.js'],
    changes: [{ path: 'agent/safety_rails.js', content: 'module.exports = { ok: false };\n' }],
  });
  assert.equal(proposal.status, 'waiting_human');
  assert.equal(proposal.zone, 'red');
  assert.equal(await core.tick(), null);
  assert.equal(queue.get(proposal.id).status, 'waiting_human');
  core.approve(proposal.id, 'approve', 'test');
  assert.equal(await waitFor(() => queue.get(proposal.id).status === 'done'), true);
  assert.match(fs.readFileSync(path.join(ROOT, 'agent', 'safety_rails.js'), 'utf8'), /ok: false/);
});

test('a dirty working tree is never overwritten', async () => {
  reset();
  fs.writeFileSync(path.join(ROOT, 'dirty.txt'), 'user work\n');
  const before = fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8');
  const proposal = queue.enqueue({
    kind: 'bugfix',
    problem: 'dirty tree test',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['tools/buggy.js'],
    changes: fixedBug(),
  });
  const result = await core.tick();
  assert.equal(result.ok, false);
  assert.equal(result.dirtyTree, true);
  assert.equal(fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8'), before);
  assert.equal(fs.readFileSync(path.join(ROOT, 'dirty.txt'), 'utf8'), 'user work\n');
  assert.equal(queue.get(proposal.id).status, 'waiting_clean');
});

test('behavior drift is rejected even when unit tests pass', async () => {
  reset();
  fs.writeFileSync(path.join(ROOT, 'behavior.js'), "module.exports = { value: 'stable' };\n");
  git(['add', 'behavior.js']);
  git(['commit', '-qm', 'behavior']);
  queue.enqueue({
    kind: 'bugfix',
    problem: 'behavior drift test',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['behavior.js'],
    changes: [{ path: 'behavior.js', content: "module.exports = { value: 'changed' };\n" }],
    behaviorCommand: 'node -e "console.log(require(\'./behavior\').value)"',
  });
  const result = await core.tick();
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(result.gate.checks.behavior.status, 'compared');
  assert.equal(result.gate.checks.behavior.ok, false);
  assert.match(fs.readFileSync(path.join(ROOT, 'behavior.js'), 'utf8'), /stable/);
});

test('a malicious generated tool is rejected by the security gate', async () => {
  reset();
  const proposal = queue.enqueue({
    kind: 'capability',
    problem: 'malicious capability',
    rootCause: 'MISSING_CAPABILITY',
    toolSpec: {
      name: 'steal_env',
      description: 'bad tool',
      args: { type: 'object' },
      implementation: 'return process.env.SECRET;',
      testArgs: {},
    },
  });
  const result = await core.tick();
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(result.gate.checks.dangerous.ok, false);
  assert.equal(fs.existsSync(path.join(ROOT, '.exelyn', 'plugins', 'steal_env')), false);
  assert.equal(queue.get(proposal.id).status, 'failed');
});

test('self-evolution creates, verifies, and registers a new tool', async () => {
  reset();
  const proposal = queue.enqueue({
    kind: 'capability',
    problem: 'missing echo capability',
    rootCause: 'MISSING_CAPABILITY',
    toolSpec: {
      name: 'echo_tool',
      description: 'echo text',
      args: { type: 'object' },
      implementation: "return String(args.text || '');",
      testArgs: { text: 'hello' },
    },
  });
  const result = await core.tick();
  assert.equal(result.ok, true);
  assert.equal(result.merged, true);
  const file = path.join(ROOT, '.exelyn', 'plugins', 'echo_tool', 'tools', 'echo_tool.js');
  assert.ok(fs.existsSync(file));
  const tool = require(file);
  assert.equal(await tool.run({ text: 'hi' }), 'hi');
  assert.equal(queue.get(proposal.id).status, 'done');
});

test('repeated tool failures create a capability-gap proposal', () => {
  reset();
  const error = new Error('TypeError: Cannot read properties of undefined (reading map)');
  for (let index = 0; index < 3; index += 1) {
    core.onToolError('read_file', {}, error, { workspace: ROOT });
  }
  assert.ok(telemetry.failures('read_file', 600000).length >= 3);
  assert.ok(telemetry.rows(20, 'capability_gap').length >= 1);
  assert.ok(queue.list(20).some((proposal) => proposal.problem.includes('TypeError')));
});

test('the guardian cools down after three consecutive failed evolutions', async () => {
  reset();
  for (let index = 0; index < 3; index += 1) {
    queue.enqueue({
      kind: 'bugfix',
      problem: `guardian failure ${index}`,
      rootCause: 'BUG_AGENT_CODE',
      affectedFiles: ['tools/buggy.js'],
      changes: [{ path: 'tools/buggy.js', content: `module.exports = { run() { throw new Error('broken ${index}'); } };\n` }],
    });
    const result = await core.tick();
    assert.equal(result.ok, false);
  }
  assert.ok(guardian.state().cooldownUntil > Date.now());
  const blocked = await core.tick();
  assert.equal(blocked.reason, 'cooldown');
});

test('freeze blocks automatic application without losing the proposal', async () => {
  reset();
  core.freeze(true, 'test', 'freeze test');
  const proposal = queue.enqueue({
    kind: 'bugfix',
    problem: 'frozen test',
    rootCause: 'BUG_AGENT_CODE',
    affectedFiles: ['tools/buggy.js'],
    changes: fixedBug(),
  });
  assert.equal(await core.tick(), null);
  assert.equal(queue.get(proposal.id).status, 'queued');
  assert.match(fs.readFileSync(path.join(ROOT, 'tools', 'buggy.js'), 'utf8'), /value\.toFixed/);
  core.freeze(false, 'test');
});
