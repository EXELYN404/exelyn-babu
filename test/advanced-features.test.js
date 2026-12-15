'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-advanced-'));
process.env.EXELYN_TRACE_DIR = path.join(tmp, 'traces');
process.env.EXELYN_JOBS_DIR = path.join(tmp, 'jobs');
process.env.EXELYN_TRAJECTORY_DIR = path.join(tmp, 'trajectories');
process.env.EXELYN_CHECKPOINTS_DIR = path.join(tmp, 'checkpoints');
process.env.EXELYN_REPLAY_DIR = path.join(tmp, 'replay');
process.env.EXELYN_MEMORY_DIR = path.join(tmp, 'memory');
process.env.EXELYN_MEMORY_PROVENANCE = path.join(tmp, 'memory', 'provenance.json');
process.env.EXELYN_BLACKBOARD_DIR = path.join(tmp, 'blackboard');
process.env.EXELYN_BENCH_DIR = path.join(tmp, 'benchmarks');
process.env.EXELYN_IMPACT_DIR = path.join(tmp, 'impact');
process.env.EXELYN_POLICY_AUDIT = path.join(tmp, 'audit', 'policy.jsonl');

const replay = require('../agent/replay');
const checkpoints = require('../agent/checkpoints');
const trace = require('../agent/trace');
const jobs = require('../agent/job_store');
const budget = require('../agent/budget');
const impact = require('../agent/impact_tests');
const policy = require('../agent/policy_engine');
const durable = require('../utils/durable_memory');
const provenance = require('../utils/memory_provenance');
const blackboard = require('../agent/blackboard');
const benchmark = require('../agent/benchmark');
const judge = require('../agent/judge');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('replay inspects, jumps to a step, forks, and time-travels files', () => {
  trace.append('trace-1', { type: 'start', step: 0, input: 'build' });
  trace.append('trace-1', { type: 'tool_start', step: 1, tool: 'read_file' });
  trace.append('trace-1', { type: 'final', step: 2, text: 'done' });
  const job = jobs.create({ title: 'demo', prompt: 'build', type: 'delegate' });
  jobs.checkpoint(job.id, { step: 1, summary: 'checkpoint one', messages: [] });
  jobs.logEvent(job.id, { type: 'tool_start', step: 1, tool: 'run_command' });

  const inspected = replay.inspect('trace-1');
  assert.equal(inspected.ok, true);
  assert.equal(inspected.total, 3);
  assert.deepEqual(inspected.steps, [0, 1, 2]);
  assert.equal(replay.at('trace-1', 1).total, 2);

  const jobView = replay.inspect(job.id);
  assert.equal(jobView.kind, 'job');
  assert.equal(jobView.checkpoint.step, 1);

  const fork = replay.fork(job.id, { step: 1, title: 'forked' });
  assert.equal(fork.ok, true);
  assert.equal(fork.job.parentId, job.id);
  assert.equal(fork.job.checkpoint.step, 1);

  const traceFork = replay.fork('trace-1', { step: 1 });
  assert.equal(traceFork.ok, true);
  assert.equal(traceFork.job.parentId, 'trace-1');
  assert.equal(traceFork.job.prompt, 'build');

  const file = path.join(tmp, 'file.txt');
  fs.writeFileSync(file, 'old', 'utf8');
  checkpoints.create(file, 'edit', { turnId: 'turn-replay' });
  fs.writeFileSync(file, 'new', 'utf8');
  const undone = replay.undo('turn-replay');
  assert.equal(undone.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  const redone = replay.redo(undone.redoId);
  assert.equal(redone.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'new');
});

test('judge skips read-only chat turns but still checks mutating work', () => {
  const read = { input: 'read', steps: [{ role: 'read_file', status: 'done' }, { role: 'read_file', status: 'done' }], observations: [{ tool: 'read_file', result: 'ok' }] };
  const write = { input: 'write', steps: [{ role: 'read_file', status: 'done' }, { role: 'write_file', status: 'done' }], observations: [{ tool: 'write_file', result: 'ok' }] };
  assert.equal(judge.shouldEvaluate(read, { judgeChat: false }), false);
  assert.equal(judge.shouldEvaluate(write, { judgeChat: false }), true);
});

test('budget governor stops on tokens, commands, and wall time', () => {
  const b = budget.create({ maxTokens: 4, maxCommands: 1, pricePer1k: 1 });
  b.add('one two three four five');
  assert.equal(b.check().stopped, true);
  assert.match(b.check().reason, /Token budget/);

  const commands = budget.create({ maxCommands: 1 });
  commands.tool('run_command');
  assert.equal(commands.check().stopped, true);
  assert.match(commands.check().reason, /Command budget/);

  const timed = budget.create({ maxMs: 1 });
  const start = Date.now();
  while (Date.now() - start < 5) {}
  assert.equal(timed.check().stopped, true);
  assert.match(timed.check().reason, /Time budget/);
});

test('impact runner selects only tests related to changed files', () => {
  const root = path.join(tmp, 'impact-repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'test'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(root, 'src', 'a.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(root, 'test', 'a.test.js'), "const test = require('node:test'); test('a', () => {});\n");
  fs.writeFileSync(path.join(root, 'test', 'other.test.js'), "const test = require('node:test'); test('other', () => {});\n");

  const plan = impact.plan({ workspace: root, changedFiles: ['src/a.js'] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.tests, ['test/a.test.js']);
  assert.match(plan.command, /test\/a\.test\.js/);
  const result = impact.run({ workspace: root, changedFiles: ['src/a.js'] });
  assert.equal(result.pass, true);
  assert.deepEqual(result.tests, ['test/a.test.js']);
});

test('policy engine denies commands, asks for approval, and audits decisions', () => {
  const root = path.join(tmp, 'policy-repo');
  fs.mkdirSync(path.join(root, '.exelyn'), { recursive: true });
  fs.writeFileSync(path.join(root, '.exelyn', 'policy.json'), JSON.stringify({
    default: 'allow',
    network: false,
    tools: { deny: ['kill_process'], requireApproval: ['run_script'] },
    commands: { deny: ['rm\\s+-rf'], requireApproval: ['npm\\s+publish'] },
    paths: { allow: [], deny: ['.env'] },
  }));
  assert.equal(policy.evaluate('kill_process', {}, { workspace: root }).decision, 'deny');
  assert.equal(policy.evaluate('run_script', { path: 'x.sh' }, { workspace: root }).decision, 'ask');
  assert.equal(policy.evaluate('run_command', { command: 'rm -rf /' }, { workspace: root }).decision, 'deny');
  assert.equal(policy.evaluate('run_command', { command: 'npm publish' }, { workspace: root }).decision, 'ask');
  assert.equal(policy.evaluate('write_file', { path: '.env' }, { workspace: root }).decision, 'deny');
  assert.equal(policy.evaluate('read_file', { path: 'src/a.js' }, { workspace: root }).decision, 'allow');
  const audit = policy.recentAudit(root, 20);
  assert.ok(audit.some((entry) => entry.decision === 'deny'));
  assert.ok(fs.existsSync(process.env.EXELYN_POLICY_AUDIT));
});

test('memory provenance records expiry and doctor prunes expired entries', () => {
  durable.append('memory', 'temporary fact', {
    source: 'test',
    confidence: 0.9,
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  });
  durable.append('memory', 'durable fact', { source: 'test', confidence: 0.9 });
  const report = provenance.doctor({ now: new Date() });
  assert.equal(report.ok, false);
  assert.equal(report.summary.expired, 1);
  assert.match(durable.promptBlock(), /durable fact/);
  assert.doesNotMatch(durable.promptBlock(), /temporary fact/);
  const pruned = provenance.prune({ expired: true });
  assert.equal(pruned.removed, 1);
  assert.doesNotMatch(durable.read('memory'), /temporary fact/);
  assert.match(durable.read('memory'), /durable fact/);
});

test('blackboard enforces contracts, evidence, and review', () => {
  const made = blackboard.create({
    title: 'verify feature',
    prompt: 'write code and test it',
    contract: { output: 'evidence', acceptance: ['test passed'] },
  });
  assert.equal(made.ok, true);
  const id = made.task.id;
  const failed = blackboard.submit(id, { output: 'not done' });
  assert.equal(failed.ok, true);
  assert.equal(failed.task.status, 'review');
  assert.equal(failed.task.checks[0].ok, false);
  assert.equal(blackboard.review(id, 'approve').ok, false);
  assert.equal(blackboard.review(id, 'changes', 'add evidence').task.status, 'open');
  const passed = blackboard.submit(id, { output: 'done', evidence: ['test passed'] });
  assert.equal(passed.task.checks[0].ok, true);
  const approved = blackboard.review(id, 'approve');
  assert.equal(approved.ok, true);
  assert.equal(approved.task.status, 'done');
});

test('blackboard accepts function-presence criteria from code output', () => {
  const checks = blackboard.checkAcceptance(
    { acceptance: ['fungsi bagi ada', 'fungsi kali ada'] },
    'export function bagi(a, b) { return a / b; }'
  );
  assert.equal(checks[0].ok, true);
  assert.equal(checks[1].ok, false);
  const viaCall = blackboard.checkAcceptance({ acceptance: ['fungsi bagi ada'] }, 'bagi(10, 2) === 5');
  assert.equal(viaCall[0].ok, true);
});

test('self-benchmark stores runs, compares, and gates on pass rate', async () => {
  const run = await benchmark.run({
    cases: [{ id: 'ping', prompt: 'say ok', expect: 'OK', maxSteps: 1 }],
    runner: async () => ({ success: true, output: 'OK', steps: [] }),
  });
  assert.equal(run.ok, true);
  assert.equal(run.summary.passRate, 1);
  assert.equal(run.results[0].pass, true);
  assert.ok(benchmark.latest().id);
  assert.equal(benchmark.saveBaseline(run.id).ok, true);
  const gate = benchmark.gate({ current: run.id });
  assert.equal(gate.ok, true);
  const failed = await benchmark.run({
    cases: [{ id: 'ping', prompt: 'say ok', expect: 'OK', maxSteps: 1 }],
    runner: async () => ({ success: true, output: 'NO', steps: [] }),
  });
  assert.equal(failed.results[0].pass, false);
  assert.equal(benchmark.gate({ current: failed.id }).ok, false);
});
