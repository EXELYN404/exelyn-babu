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
process.env.EXELYN_HYPER_IDLE_MS = '40';
process.env.EXELYN_HYPER_TEST_CMD = 'node test.js';

const router = require('../agent/hyper_autonomy/adaptive_router');
const shadow = require('../agent/hyper_autonomy/shadow_simulator');
const swarm = require('../agent/hyper_autonomy/swarm_genesis');
const intent = require('../agent/hyper_autonomy/intent_predictor');
const a2a = require('../agent/hyper_autonomy/a2a_discovery');
const core = require('../agent/hyper_autonomy/core');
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
