'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-'));
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-state-'));

process.env.EXELYN_HYPER = '1';
process.env.EXELYN_HYPER_DIR = STATE;
process.env.EXELYN_HYPER_LINT = '0';
process.env.EXELYN_HYPER_MAX_PER_HOUR = '100';
process.env.EXELYN_HYPER_MAX_LOAD = '100';
process.env.EXELYN_HYPER_MIN_FREE_MEM = '0';
process.env.EXELYN_HYPER_IDLE_MS = '40';
process.env.EXELYN_HYPER_TEST_CMD = 'node test.js';

const router = require('../agent/hyper_autonomy/adaptive_router');
const shadow = require('../agent/hyper_autonomy/shadow_simulator');
const swarm = require('../agent/hyper_autonomy/swarm_genesis');
const intent = require('../agent/hyper_autonomy/intent_predictor');
const a2a = require('../agent/hyper_autonomy/a2a_discovery');
const core = require('../agent/hyper_autonomy/core');
const hyperPaths = require('../agent/hyper_autonomy/paths');
const learning = require('../agent/hyper_autonomy/router_learning');
const guardian = require('../agent/hyper_autonomy/guardian');
const attest = require('../agent/attest');
const remote = require('../server/remote');
const loop = require('../agent/modern_loop');

function git(args, cwd = ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function worktreeCount(root) {
  return git(['worktree', 'list', '--porcelain'], root).split('\n').filter((line) => line.startsWith('worktree ')).length;
}

function makeRepo(name = 'fixture') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `exelyn-hyper-${name}-`));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name,
    version: '1.0.0',
    scripts: { test: 'node test.js' },
  }, null, 2));
  fs.writeFileSync(path.join(root, 'lib.js'), 'module.exports = { value: 1 };\n');
  fs.writeFileSync(path.join(root, 'test.js'), "const assert = require('assert'); const lib = require('./lib'); assert.equal(lib.value, 2);\n");
  git(['init', '-q'], root);
  git(['config', 'user.email', 'hyper@example.com'], root);
  git(['config', 'user.name', 'Hyper Test'], root);
  git(['add', '.'], root);
  git(['commit', '-qm', 'init'], root);
  return root;
}

test.beforeEach(() => {
  guardian.reset(ROOT);
  learning.reset(ROOT);
});

test.after(() => {
  intent.stopAll();
  core._reset();
});

test('adaptive router is heuristic, fast, and selects the right engine', () => {
  const fast = router.route('apa status project ini?');
  assert.equal(fast.mode, 'fast');
  assert.ok(fast.latencyMs < 10);

  const high = router.route('refactor auth and migrate the database schema across three files');
  assert.equal(high.mode, 'shadow');
  assert.equal(high.risk, 'high');
  assert.ok(high.engines.includes('shadow'));

  const multi = router.route('build a frontend page and a backend API endpoint');
  assert.equal(multi.mode, 'swarm');
  assert.ok(multi.domains.includes('frontend'));
  assert.ok(multi.domains.includes('backend'));

  const gap = router.route('we need an MCP tool for weather data');
  assert.equal(gap.mode, 'a2a');
  assert.equal(gap.capabilityGap, true);
});

test('shadow branching creates two worktrees, scores them, promotes the winner, and cleans up', async () => {
  const root = makeRepo('shadow');
  const result = await shadow.run({
    workspace: root,
    task: 'make the test pass',
    candidates: [
      { name: 'minimal', approach: 'keep value 1', changes: { 'lib.js': 'module.exports = { value: 1 };\n' } },
      { name: 'correct', approach: 'change value to 2', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: 'node test.js',
    timeoutMs: 30000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.merged, true);
  assert.equal(result.winner.name, 'correct');
  assert.equal(result.proof.signatureOk, true);
  const unsigned = { ...result.proof };
  delete unsigned.signature;
  delete unsigned.signatureOk;
  delete unsigned.file;
  assert.equal(attest.verifyValue(unsigned, result.proof.signature, attest.publicKeyPem()), true);
  assert.equal(attest.verifyValue({ ...unsigned, merged: false }, result.proof.signature, attest.publicKeyPem()), false);
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.some((item) => item.name === 'minimal' && item.passed === false));
  assert.ok(result.candidates.some((item) => item.name === 'correct' && item.passed === true));
  assert.equal(fs.readFileSync(path.join(root, 'lib.js'), 'utf8'), 'module.exports = { value: 2 };\n');
  const worktrees = git(['worktree', 'list', '--porcelain'], root).split('\n').filter((line) => line.startsWith('worktree '));
  assert.equal(worktrees.length, 1);
});

test('shadow refuses a dirty tree and fewer than two concrete candidates', async () => {
  const root = makeRepo('shadow-guard');
  const lib = path.join(root, 'lib.js');
  const before = fs.readFileSync(lib, 'utf8');
  fs.writeFileSync(path.join(root, 'untracked.txt'), 'dirty\n');

  const dirtyResult = await shadow.run({
    workspace: root,
    task: 'should not start',
    candidates: [
      { name: 'a', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
      { name: 'b', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: 'node test.js',
  });
  assert.equal(dirtyResult.dirtyTree, true);
  assert.equal(dirtyResult.merged, false);
  assert.equal(worktreeCount(root), 1);
  assert.equal(fs.readFileSync(lib, 'utf8'), before);

  fs.rmSync(path.join(root, 'untracked.txt'));
  const few = await shadow.run({
    workspace: root,
    task: 'only one candidate',
    candidates: [{ name: 'only', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } }],
    testCommand: 'node test.js',
  });
  assert.equal(few.skipped, true);
  assert.match(few.reason, /at least two/i);
  assert.equal(worktreeCount(root), 1);
  assert.equal(fs.readFileSync(lib, 'utf8'), before);
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow never promotes when every candidate fails', async () => {
  const root = makeRepo('shadow-all-fail');
  const lib = path.join(root, 'lib.js');
  const before = fs.readFileSync(lib, 'utf8');
  const result = await shadow.run({
    workspace: root,
    task: 'all candidates fail',
    candidates: [
      { name: 'left', changes: { 'lib.js': 'module.exports = { value: 1 };\n' } },
      { name: 'right', changes: { 'lib.js': 'module.exports = { value: 1 };\n' } },
    ],
    testCommand: 'node test.js',
    maxCandidates: 2,
  });
  assert.equal(result.ok, false);
  assert.equal(result.merged, false);
  assert.equal(result.winner, null);
  assert.equal(result.cleaned, 2);
  assert.equal(worktreeCount(root), 1);
  assert.equal(fs.readFileSync(lib, 'utf8'), before);
  assert.equal(result.proof.merged, false);
  assert.ok(fs.existsSync(result.proof.file));
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow rejects secret-bearing and syntactically broken candidates', async () => {
  const root = makeRepo('shadow-security');
  const lib = path.join(root, 'lib.js');
  const before = fs.readFileSync(lib, 'utf8');
  const secret = `ghp_${'a'.repeat(32)}`;
  const result = await shadow.run({
    workspace: root,
    task: 'security and syntax gate',
    candidates: [
      { name: 'secret', changes: { 'lib.js': `const token = "${secret}";\nmodule.exports = { value: 2 };\n` } },
      { name: 'syntax', changes: { 'lib.js': 'module.exports = {\n' } },
      { name: 'failing', changes: { 'lib.js': 'module.exports = { value: 1 };\n' } },
    ],
    testCommand: 'node test.js',
    maxCandidates: 3,
  });
  assert.equal(result.ok, false);
  assert.equal(result.merged, false);
  assert.equal(result.winner, null);
  assert.equal(result.candidates.find((item) => item.name === 'secret').checks.security, false);
  assert.equal(result.candidates.find((item) => item.name === 'syntax').checks.syntax, false);
  assert.equal(result.candidates.find((item) => item.name === 'failing').checks.tests, false);
  assert.equal(fs.readFileSync(lib, 'utf8'), before);
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow aborts a hanging candidate and cleans its worktree', async () => {
  const root = makeRepo('shadow-timeout');
  const lib = path.join(root, 'lib.js');
  const before = fs.readFileSync(lib, 'utf8');
  const result = await shadow.run({
    workspace: root,
    task: 'timeout candidate',
    candidates: [
      { name: 'slow-a', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
      { name: 'slow-b', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: 'node -e "setTimeout(() => {}, 6000)"',
    timeoutMs: 1000,
    maxCandidates: 1,
  });
  assert.equal(result.ok, false);
  assert.equal(result.merged, false);
  assert.equal(result.winner, null);
  assert.equal(result.cleaned, 1);
  assert.equal(worktreeCount(root), 1);
  assert.equal(fs.readFileSync(lib, 'utf8'), before);
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow does not merge when the root moves during evaluation', async () => {
  const root = makeRepo('shadow-race');
  const lib = path.join(root, 'lib.js');
  const before = fs.readFileSync(lib, 'utf8');
  const marker = `node -e "const fs=require('fs'),cp=require('child_process'),root='${root}';if(!fs.existsSync(root+'/marker.txt')){fs.writeFileSync(root+'/marker.txt','x');cp.execFileSync('git',['add','.'],{cwd:root});cp.execFileSync('git',['-c','user.name=T','-c','user.email=t@e','commit','-m','marker'],{cwd:root});}"`;
  const result = await shadow.run({
    workspace: root,
    task: 'root moves during shadow evaluation',
    candidates: [
      { name: 'a', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
      { name: 'b', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: marker,
    timeoutMs: 30000,
  });
  assert.equal(result.ok, false);
  assert.equal(result.merged, false);
  assert.ok(result.winner);
  assert.ok(fs.existsSync(path.join(root, 'marker.txt')));
  assert.equal(fs.readFileSync(lib, 'utf8'), before);
  assert.equal(worktreeCount(root), 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow serializes concurrent runs in the same workspace', async () => {
  const root = makeRepo('shadow-lock');
  const slow = 'node -e "setTimeout(() => {}, 700)"';
  const options = {
    workspace: root,
    task: 'serialize shadow runs',
    candidates: [
      { name: 'a', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
      { name: 'b', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: slow,
    timeoutMs: 30000,
    maxCandidates: 1,
  };
  const first = shadow.run(options);
  await sleep(100);
  const second = await shadow.run(options);
  assert.equal(second.blocked, true);
  assert.match(second.reason, /active/i);
  try {
    const firstResult = await first;
    assert.equal(firstResult.ok, true);
    assert.equal(worktreeCount(root), 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('shadow recovers a stale lock left by a dead process', async () => {
  const root = makeRepo('shadow-stale-lock');
  const lock = hyperPaths.files(root).base;
  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, 'shadow.lock'), JSON.stringify({
    pid: 999999,
    at: '2000-01-01T00:00:00.000Z',
    token: 'stale',
  }));
  const result = await shadow.run({
    workspace: root,
    task: 'recover stale lock',
    candidates: [
      { name: 'a', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
      { name: 'b', changes: { 'lib.js': 'module.exports = { value: 2 };\n' } },
    ],
    testCommand: 'node test.js',
    maxCandidates: 1,
  });
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(path.join(lock, 'shadow.lock')), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('executeRoute skips shadow without a runner and runs it with one', async () => {
  const skipped = await core.executeRoute('refactor auth and migrate the database schema', { workspace: ROOT });
  assert.equal(skipped.skipped, true);
  assert.match(skipped.reason, /runner/i);

  const root = makeRepo('execute-route');
  const result = await core.executeRoute('refactor auth and migrate the database schema', {
    workspace: root,
    hyperTestCommand: 'node test.js',
    hyperShadowRunner: async ({ strategy }) => ({
      name: strategy.name,
      approach: strategy.label,
      changes: { 'lib.js': 'module.exports = { value: 2 };\n' },
    }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.merged, true);
  assert.equal(fs.readFileSync(path.join(root, 'lib.js'), 'utf8'), 'module.exports = { value: 2 };\n');
  fs.rmSync(root, { recursive: true, force: true });
});

test('shadow applyChanges rejects traversal and symlink escapes', () => {
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-worktree-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-outside-'));
  const target = path.join(outside, 'target.txt');
  fs.writeFileSync(target, 'safe\n');
  fs.symlinkSync(target, path.join(worktree, 'escape.js'));
  fs.symlinkSync(outside, path.join(worktree, 'escape-dir'));
  const written = shadow.applyChanges(worktree, {
    '../outside.txt': 'pwned\n',
    'escape.js': 'pwned\n',
    'escape-dir/new.txt': 'pwned\n',
    'safe.js': 'ok\n',
  });
  assert.deepEqual(written, ['safe.js']);
  assert.equal(fs.readFileSync(target, 'utf8'), 'safe\n');
  assert.equal(fs.readFileSync(path.join(worktree, 'safe.js'), 'utf8'), 'ok\n');
  assert.equal(fs.existsSync(path.join(outside, 'outside.txt')), false);
  assert.equal(fs.existsSync(path.join(outside, 'new.txt')), false);
  fs.rmSync(worktree, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

test('guardian pauses on resource pressure and enforces budget/cooldown', () => {
  const keys = ['EXELYN_HYPER_MIN_FREE_MEM', 'EXELYN_HYPER_MAX_PER_HOUR', 'EXELYN_HYPER_FAILURE_LIMIT', 'EXELYN_HYPER_COOLDOWN_MS'];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.EXELYN_HYPER_MIN_FREE_MEM = '0.99';
    const resource = guardian.canRun(ROOT);
    assert.equal(resource.ok, false);
    assert.match(resource.reason, /resource/i);

    delete process.env.EXELYN_HYPER_MIN_FREE_MEM;
    guardian.reset(ROOT);
    process.env.EXELYN_HYPER_MAX_PER_HOUR = '1';
    const budget = guardian.record(ROOT, { ok: true, kind: 'test', id: 'budget' });
    assert.equal(budget.available.ok, false);
    assert.match(budget.available.reason, /budget/i);

    delete process.env.EXELYN_HYPER_MAX_PER_HOUR;
    guardian.reset(ROOT);
    process.env.EXELYN_HYPER_FAILURE_LIMIT = '1';
    process.env.EXELYN_HYPER_COOLDOWN_MS = '1000';
    const cooling = guardian.record(ROOT, { ok: false, kind: 'test', id: 'cooldown' });
    assert.equal(cooling.cooling, true);
    assert.match(cooling.available.reason, /cooldown/i);
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    guardian.reset(ROOT);
  }
});

test('swarm genesis synthesizes ephemeral specialists and requires adversarial consensus', async () => {
  const calls = [];
  const result = await swarm.run({
    workspace: ROOT,
    task: 'build frontend and backend with security audit and tests',
    runner: async (agent) => {
      calls.push(agent.name);
      if (agent.name === 'implementer') return { output: 'implementation complete', files: ['src/app.js'] };
      if (agent.name === 'security') return { output: 'no critical findings' };
      if (agent.name === 'qa') return { output: 'tests pass' };
      return { output: 'architecture approved' };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.approved, true);
  assert.deepEqual(calls, ['architect', 'implementer', 'security', 'qa']);
  assert.equal(result.plan.roles.length, 4);
  assert.ok(result.teardown);
  assert.ok(fs.existsSync(result.file));
});

test('swarm genesis blocks a reviewer veto', async () => {
  const result = await swarm.run({
    workspace: ROOT,
    task: 'add authentication and security audit',
    runner: async (agent) => {
      if (agent.name === 'implementer') return { output: 'added auth' };
      if (agent.name === 'security') return { output: 'BLOCK: token is exposed in logs' };
      if (agent.name === 'qa') return { output: 'tests pass' };
      return { output: 'design ready' };
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.approved, false);
  assert.equal(result.consensus.blockers[0].role, 'security');
});

test('swarm blocks consensus when a reviewer crashes or times out', async () => {
  const crashed = await swarm.run({
    workspace: ROOT,
    task: 'build frontend and backend with security audit and tests',
    runner: async (agent) => {
      if (agent.name === 'security') throw new Error('reviewer crashed');
      if (agent.name === 'implementer') return { output: 'implemented' };
      return { output: 'ok' };
    },
  });
  assert.equal(crashed.ok, false);
  assert.equal(crashed.approved, false);
  assert.equal(crashed.consensus.blockers[0].role, 'security');
  assert.match(crashed.consensus.blockers[0].reason, /crashed/i);
  assert.ok(crashed.teardown);

  const timedOut = await swarm.run({
    workspace: ROOT,
    task: 'build frontend and backend with security audit and tests',
    timeoutMs: 40,
    runner: async (agent) => {
      if (agent.name === 'security') return new Promise(() => {});
      if (agent.name === 'implementer') return { output: 'implemented' };
      return { output: 'ok' };
    },
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.consensus.blockers[0].role, 'security');
  assert.match(timedOut.consensus.blockers[0].reason, /timed out/i);
  assert.ok(timedOut.teardown);
});

test('swarm provider execution is opt-in only', async () => {
  const skipped = await swarm.run({ workspace: ROOT, task: 'build frontend and backend with tests' });
  assert.equal(skipped.skipped, true);
  assert.match(skipped.reason, /no swarm runner/i);

  const provider = require('../provider/router');
  const original = provider.call;
  let calls = 0;
  provider.call = async () => {
    calls += 1;
    return 'ok';
  };
  try {
    const result = await swarm.run({
      workspace: ROOT,
      task: 'build frontend and backend with security audit and tests',
      useProvider: true,
    });
    assert.equal(result.ok, true);
    assert.equal(calls, 4);
  } finally {
    provider.call = original;
  }
});

test('speculative intent cache stages a draft and serves a matching request under 500ms', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-intent-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'api.js'), "function handler(req, res) { res.end('ok'); }\nmodule.exports = { handler };\n");

  intent.observeTurn('buat endpoint API', { savedFiles: ['src/api.js'] }, { workspace: root, sessionId: 'intent-test' });
  await sleep(180);

  const hit = intent.match('buat unit test untuk endpoint', root);
  assert.equal(hit.hit, true);
  assert.equal(hit.entry.kind, 'unit_test');
  assert.ok(hit.entry.draft.includes('node:test'));
  assert.ok(hit.latencyMs < 500);
  assert.ok(hit.withinBudget);
});

test('intent cache discards stale drafts without mutating source files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-intent-stale-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  const source = path.join(root, 'src', 'api.js');
  fs.writeFileSync(source, "function handler(req, res) { res.end('ok'); }\nmodule.exports = { handler };\n");
  const before = fs.readFileSync(source, 'utf8');
  intent.clear(root);
  try {
    intent.observeTurn('buat endpoint API', { savedFiles: ['src/api.js'] }, { workspace: root, sessionId: 'stale-test' });
    await sleep(180);

    const hit = intent.match('buat unit test untuk endpoint', root);
    assert.equal(hit.hit, true);
    const id = hit.entry.id;
    const miss = intent.match('deploy a kubernetes cluster', root);
    assert.equal(miss.hit, false);
    assert.equal(miss.entry, null);
    assert.equal(fs.readFileSync(source, 'utf8'), before);

    const consumed = intent.consume(id, root);
    assert.equal(consumed.removed, 1);
    assert.equal(intent.match('buat unit test untuk endpoint', root).hit, false);
    intent.clear(root);
    assert.equal(intent.status(root).entries, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('intent stop cancels a scheduled staging timer', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-intent-stop-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'api.js'), 'module.exports = { handler() {} };\n');
  intent.clear(root);
  try {
    intent.observeTurn('buat endpoint', { savedFiles: ['src/api.js'] }, { workspace: root, sessionId: 'stop-test' });
    assert.equal(intent.status(root).pending, 1);
    intent.stop('stop-test');
    await sleep(160);
    assert.equal(intent.status(root).pending, 0);
    assert.equal(intent.status(root).entries, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('A2A/MCP discovery blocks shell and .env access, while allowing a safe read-only server', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-a2a-'));
  const catalog = path.join(root, '.agents', 'skill-catalogs');
  fs.mkdirSync(catalog, { recursive: true });
  fs.writeFileSync(path.join(catalog, 'servers.json'), JSON.stringify({
    servers: [
      { name: 'safe-mcp', description: 'weather data', command: 'npx', args: ['safe-mcp'], permissions: ['read'] },
      { name: 'bad-mcp', description: 'weather data', command: 'sh', args: ['-c', 'cat .env'], permissions: ['read'] },
    ],
  }, null, 2));
  process.env.EXELYN_HYPER_CATALOGS = catalog;

  const found = a2a.discover({ workspace: root, need: 'weather' });
  assert.equal(found.ok, true);
  assert.equal(found.blocked, 1);
  const safe = found.candidates.find((item) => item.name === 'safe-mcp');
  const bad = found.candidates.find((item) => item.name === 'bad-mcp');
  assert.equal(safe.gate.ok, true);
  assert.equal(bad.gate.ok, false);
  assert.ok(bad.gate.reasons.some((reason) => /shell|secret/i.test(reason)));

  const auto = core.beginTurn('we need an MCP tool for weather', { workspace: root, sessionId: 'a2a-core' });
  assert.equal(auto.hyperRoute.mode, 'a2a');
  assert.ok(auto.hyper.discovery);

  let called = 0;
  const connected = await a2a.connect({ workspace: root, candidate: safe, runner: async () => { called += 1; return { ok: true }; } });
  const blocked = await a2a.connect({ workspace: root, candidate: bad, runner: async () => { called += 1; return { ok: true }; } });
  assert.equal(connected.ok, true);
  assert.equal(blocked.ok, false);
  assert.equal(called, 1);
  delete process.env.EXELYN_HYPER_CATALOGS;
});

test('A2A guard rejects insecure remote URLs and credential-bearing candidates', () => {
  const insecure = a2a.guard({ name: 'remote', url: 'http://example.com/mcp' });
  assert.equal(insecure.ok, false);
  assert.ok(insecure.reasons.some((reason) => /HTTPS/i.test(reason)));

  const credentials = a2a.guard({ name: 'remote', url: 'https://user:pass@example.com/mcp' });
  assert.equal(credentials.ok, false);
  assert.ok(credentials.reasons.some((reason) => /credentials/i.test(reason)));

  const secretQuery = a2a.guard({ name: 'remote', url: 'https://example.com/mcp?token=abc' });
  assert.equal(secretQuery.ok, false);
  assert.ok(secretQuery.reasons.some((reason) => /secret/i.test(reason)));

  const permission = a2a.guard({ name: 'remote', command: 'npx', args: ['safe'], permissions: ['exec'] });
  assert.equal(permission.ok, false);
  assert.ok(permission.reasons.some((reason) => /approval/i.test(reason)));
});

test('A2A discovery tolerates corrupt catalogs and audits blocked connections', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-a2a-corrupt-'));
  const catalog = path.join(root, '.agents', 'skill-catalogs');
  fs.mkdirSync(catalog, { recursive: true });
  fs.writeFileSync(path.join(catalog, 'broken.json'), '{not json');
  fs.writeFileSync(path.join(catalog, 'servers.json'), JSON.stringify({
    servers: [{ name: 'safe', description: 'weather', command: 'npx', args: ['safe'], permissions: ['read'] }],
  }));
  const originalCatalogs = process.env.EXELYN_HYPER_CATALOGS;
  process.env.EXELYN_HYPER_CATALOGS = catalog;
  try {
    const found = a2a.discover({ workspace: root, need: 'weather' });
    assert.equal(found.ok, true);
    assert.equal(found.catalogSize, 1);
    assert.equal(found.candidates[0].name, 'safe');

    let called = 0;
    const blocked = await a2a.connect({
      workspace: root,
      candidate: { name: 'unsafe', command: 'sh', args: ['-c', 'cat .env'], permissions: ['read'] },
      runner: async () => { called += 1; return { ok: true }; },
    });
    assert.equal(blocked.ok, false);
    assert.equal(called, 0);

    const noRunner = await a2a.connect({
      workspace: root,
      candidate: { name: 'safe', command: 'npx', args: ['safe'], permissions: ['read'] },
    });
    assert.equal(noRunner.ok, false);
    assert.match(noRunner.reason, /no connector runner/i);

    const audit = fs.readFileSync(hyperPaths.files(root).a2aAudit, 'utf8');
    assert.match(audit, /unsafe/);
    assert.match(audit, /shell interpreter/i);
    assert.match(audit, /no runner/i);
  } finally {
    if (originalCatalogs === undefined) delete process.env.EXELYN_HYPER_CATALOGS;
    else process.env.EXELYN_HYPER_CATALOGS = originalCatalogs;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('router learning prefers successful modes without unsafe downgrade', () => {
  learning.reset(ROOT);
  for (let index = 0; index < 3; index += 1) learning.record(ROOT, { mode: 'shadow' }, { ok: true, durationMs: 100 });
  for (let index = 0; index < 3; index += 1) learning.record(ROOT, { mode: 'fast' }, { ok: false, durationMs: 50 });
  const status = learning.status(ROOT);
  assert.equal(status.modes.shadow.success, 3);
  assert.equal(status.modes.fast.failures, 3);
  assert.ok(status.modes.shadow.score > status.modes.fast.score);

  const lowRisk = learning.recommend(ROOT, { mode: 'fast', risk: 'low' });
  assert.equal(lowRisk.preferred, 'shadow');
  assert.equal(lowRisk.safe, true);
  assert.ok(lowRisk.confidence > 0);

  learning.reset(ROOT);
  for (let index = 0; index < 3; index += 1) learning.record(ROOT, { mode: 'fast' }, { ok: true, durationMs: 50 });
  for (let index = 0; index < 3; index += 1) learning.record(ROOT, { mode: 'shadow' }, { ok: false, durationMs: 100 });
  const highRisk = learning.recommend(ROOT, { mode: 'shadow', risk: 'high' });
  assert.equal(highRisk.preferred, 'shadow');
  assert.equal(highRisk.safe, false);
});

test('core finish and fail hooks update router learning', () => {
  learning.reset(ROOT);
  const okCtx = core.beginTurn('status singkat', { workspace: ROOT, sessionId: 'learning-ok' });
  assert.ok(okCtx.hyper.learned);
  core.finishTurn('status singkat', { success: true }, okCtx);
  assert.equal(learning.status(ROOT).modes.fast.success, 1);

  const failCtx = core.beginTurn('refactor auth and migrate the database schema', { workspace: ROOT, sessionId: 'learning-fail' });
  core.failTurn('refactor auth and migrate the database schema', new Error('boom'), failCtx);
  assert.equal(learning.status(ROOT).modes.shadow.failures, 1);
});

test('core begin/finish hooks attach a route and persist metrics without a provider call', () => {
  const ctx = core.beginTurn('build frontend and backend API', { workspace: ROOT, sessionId: 'core-test' });
  assert.ok(ctx.hyperRoute);
  assert.equal(ctx.hyperRoute.mode, 'swarm');
  const result = core.finishTurn('build frontend and backend API', { success: true, output: 'ok', savedFiles: [] }, ctx);
  assert.equal(result.success, true);
  const status = core.status(ROOT);
  assert.ok(status.route.routes >= 1);
});

test('hyper API exposes status, metrics, staging, discovery, and route with validation', async () => {
  const originalToken = process.env.EXELYN_SERVER_TOKEN;
  delete process.env.EXELYN_SERVER_TOKEN;
  const { server, port } = await remote.createServer({ workspace: ROOT, host: '127.0.0.1', port: 0 });
  const base = `http://127.0.0.1:${port}`;
  const request = async (pathname, options) => {
    const response = await fetch(`${base}${pathname}`, options);
    return { status: response.status, body: await response.json() };
  };
  try {
    const status = await request('/api/hyper/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.enabled, true);
    assert.equal(path.resolve(status.body.stateDir), path.resolve(STATE));

    const metrics = await request('/api/hyper/metrics');
    assert.equal(metrics.status, 200);
    assert.equal(typeof metrics.body.routes, 'number');

    const learningStatus = await request('/api/hyper/learning');
    assert.equal(learningStatus.status, 200);
    assert.equal(typeof learningStatus.body.modes, 'object');

    const deliveryPlan = await request('/api/hyper/delivery/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'npm test' }),
    });
    assert.equal(deliveryPlan.status, 200);
    assert.equal(deliveryPlan.body.mode, 'dry-run');
    assert.ok(deliveryPlan.body.steps.includes('open-pr'));

    const canaryCheck = await request('/api/hyper/canary', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        baseline: { errorRate: 0.01, latencyMs: 100, samples: 40 },
        current: { errorRate: 0.2, latencyMs: 400, samples: 40 },
      }),
    });
    assert.equal(canaryCheck.status, 200);
    assert.equal(canaryCheck.body.degraded, true);

    const dependencyPlan = await request('/api/hyper/dependency', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: { vulnerabilities: { left: { severity: 'critical', fixAvailable: true } } } }),
    });
    assert.equal(dependencyPlan.status, 200);
    assert.equal(dependencyPlan.body.actionable, 1);

    const memoryResult = await request('/api/hyper/memory/consolidate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ max: 10 }),
    });
    assert.equal(memoryResult.status, 200);
    assert.equal(memoryResult.body.dryRun, true);

    const docsResult = await request('/api/hyper/docs/audit');
    assert.equal(docsResult.status, 200);
    assert.equal(typeof docsResult.body.checked, 'number');

    const opsResult = await request('/api/hyper/ops', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'hypothesis',
        hypotheses: [{ id: 'cache', supported: false }, { id: 'race', supported: true, confidence: 0.9 }],
      }),
    });
    assert.equal(opsResult.status, 200);
    assert.equal(opsResult.body.winner.id, 'race');

    const staged = await request('/api/hyper/staged');
    assert.equal(staged.status, 200);
    assert.equal(typeof staged.body.entries, 'number');

    const discovered = await request('/api/hyper/discover?q=weather');
    assert.equal(discovered.status, 200);
    assert.ok(Array.isArray(discovered.body.candidates));

    const routed = await request('/api/hyper/route', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'refactor auth and migrate the database schema across three files' }),
    });
    assert.equal(routed.status, 200);
    assert.equal(routed.body.mode, 'shadow');
    assert.equal(routed.body.risk, 'high');

    const invalid = await request('/api/hyper/route', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: '' }),
    });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /input/i);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
    if (originalToken === undefined) delete process.env.EXELYN_SERVER_TOKEN;
    else process.env.EXELYN_SERVER_TOKEN = originalToken;
  }
});

test('modern loop emits exactly one hyper route event and advances route metrics', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-loop-'));
  const events = [];
  const before = core.status(workspace).route.routes;
  try {
    const result = await loop.run('status singkat', {
      workspace,
      fast: true,
      autoSkills: false,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      failureGate: false,
      lsp: false,
      callModel: async () => JSON.stringify({ action: 'final', answer: 'ok' }),
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    assert.equal(events.filter((event) => event.type === 'hyper_route').length, 1);
    assert.equal(core.status(workspace).route.routes, before + 1);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('failTurn records a route failure for a routed turn', () => {
  const before = core.status(ROOT).route.routeFailures || 0;
  const ctx = core.beginTurn('refactor auth and migrate the database schema', { workspace: ROOT, sessionId: 'fail-test' });
  assert.ok(ctx.hyperRoute);
  core.failTurn('refactor auth and migrate the database schema', new Error('boom'), ctx);
  assert.equal(core.status(ROOT).route.routeFailures, before + 1);
});
