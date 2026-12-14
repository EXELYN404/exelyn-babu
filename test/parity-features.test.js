'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `exelyn-${name}-`));

process.env.EXELYN_ATTEST_DIR = temp('attest');
process.env.EXELYN_CAUSAL_DIR = temp('causal');
process.env.EXELYN_BEHAVIOR_DIR = temp('behavior');
process.env.EXELYN_NIGHT_SHIFT_DIR = temp('night');
process.env.EXELYN_FORGE_DIR = temp('forge');

const firewall = require('../agent/intent_firewall');
const attest = require('../agent/attest');
const causal = require('../agent/causal_memory');
const repro = require('../agent/repro');
const behavior = require('../agent/behavior_diff');
const redteam = require('../agent/redteam');
const night = require('../agent/night_shift');
const speculation = require('../agent/speculation');
const forge = require('../agent/tool_forge');
const tools = require('../agent/modern_tools');

test('intent firewall blocks read-only mutations and path escapes', () => {
  const contract = firewall.compile('Audit this project read-only. Do not delete files.', {});
  assert.equal(contract.readOnly, true);
  assert.equal(firewall.check('write_file', { path: 'src/a.js' }, { intentContract: contract }).ok, false);
  assert.equal(firewall.check('read_file', { path: 'src/a.js' }, { intentContract: contract }).ok, true);

  const scoped = firewall.compile('Edit only src', { allowedPaths: [path.join(process.cwd(), 'src')] });
  assert.equal(firewall.check('write_file', { path: 'src/a.js' }, { intentContract: scoped }).ok, true);
  assert.equal(firewall.check('write_file', { path: 'outside/a.js' }, { intentContract: scoped }).ok, false);
});

test('intent firewall treats mentioned assets and filenames as context, not a path scope', () => {
  const contract = firewall.compile(
    'Gunakan assets/architecture.jpg sebagai foto hero. File utama index.html dan styles.css.',
    {}
  );
  assert.equal(contract.scoped, false);
  assert.deepEqual(contract.allowedPaths, []);
  assert.equal(firewall.check('write_file', { path: 'index.html' }, { intentContract: contract }).ok, true);
  assert.equal(firewall.check('write_file', { path: 'styles.css' }, { intentContract: contract }).ok, true);

  const scoped = firewall.compile('Work only in frontend/src/styles.css', {});
  assert.equal(scoped.scoped, true);
  assert.deepEqual(scoped.allowedPaths, ['frontend/src/styles.css']);
});

test('proof ledger creates a verifiable signed hash chain', () => {
  const ctx = { sessionId: `attest-${Date.now()}` };
  attest.record({ type: 'tool', tool: 'read_file', ok: true }, ctx);
  attest.record({ type: 'tool', tool: 'write_file', ok: true }, ctx);
  const manifest = attest.finalize(ctx, { success: true });
  assert.ok(manifest.root);
  const verified = attest.verify(ctx.sessionId);
  assert.equal(verified.ok, true);
  assert.equal(verified.entries, 2);
  assert.equal(verified.signatureOk, true);
});

test('causal memory answers why and impact queries and invalidates stale evidence', () => {
  const ctx = { workspace: temp('workspace') };
  const goal = causal.record('goal', { text: 'Add token refresh support', files: ['src/auth.js'] }, ctx);
  const decision = causal.record('decision', { text: 'Use rotating refresh tokens', files: ['src/auth.js'], links: [goal.id] }, ctx);
  assert.ok(causal.query('refresh token', { ctx }).some((node) => node.id === decision.id));
  assert.ok(causal.impact('src/auth.js', { ctx }).some((node) => node.id === decision.id));
  causal.invalidate(['src/auth.js'], { ctx });
  assert.equal(causal.query('refresh token', { ctx }).some((node) => node.id === decision.id), false);
  assert.equal(causal.query('refresh token', { ctx, includeStale: true }).some((node) => node.id === decision.id), true);
});

test('failure-to-test compiler turns a failing command into a red regression test', async () => {
  const cwd = temp('repro');
  const result = await repro.compile({ command: 'node -e "process.exit(3)"', cwd });
  assert.equal(result.bundle.failed, true);
  assert.equal(result.ok, true);
  assert.equal(result.verification.ok, false);
  assert.ok(fs.existsSync(result.test.file));
});

test('behavior diff detects identical and changed runtime behavior', async () => {
  const cwd = temp('behavior-run');
  const baseline = await behavior.capture('demo', { command: 'node -e "console.log(1)"', cwd });
  const same = await behavior.compare('demo', baseline, { command: 'node -e "console.log(1)"', cwd });
  assert.equal(same.ok, true);
  const changed = await behavior.compare('demo', baseline, { command: 'node -e "console.log(2)"', cwd });
  assert.equal(changed.ok, false);
  assert.ok(changed.changed.includes('stdout'));
});

test('adversarial twin flags critical injection patterns', () => {
  const cwd = temp('redteam');
  fs.writeFileSync(path.join(cwd, 'bad.js'), 'eval(req.body.code);\n', 'utf8');
  fs.writeFileSync(path.join(cwd, 'good.js'), 'module.exports = 1;\n', 'utf8');
  const result = redteam.scan('.', { cwd });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((item) => item.id === 'eval-user-input'));
});

test('night shift records improvement opportunities', async () => {
  const cwd = temp('night-run');
  fs.writeFileSync(path.join(cwd, 'a.js'), '// TODO: extract helper\nmodule.exports = 1;\n', 'utf8');
  const result = await night.tick({ cwd });
  assert.equal(result.ok, true);
  assert.ok(result.report.opportunities.length >= 1);
  assert.ok(fs.existsSync(result.file));
});

test('speculative execution selects the passing candidate', async () => {
  const cwd = temp('spec');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  fs.writeFileSync(path.join(cwd, 'README.md'), '# demo\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  const result = await speculation.run({
    cwd,
    testCommand: 'node -e "process.exit(require(\'./value.js\') === 1 ? 0 : 1)"',
    candidates: [
      { name: 'wrong', files: { 'value.js': 'module.exports = 2;\n' } },
      { name: 'right', files: { 'value.js': 'module.exports = 1;\n' } },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.winner.name, 'right');
});

test('tool forge generates a tested plugin tool', async () => {
  const name = `demo_${Date.now().toString(36)}`;
  const result = await forge.build({
    name,
    description: 'Return a value.',
    args: { value: 'string' },
    implementation: 'return String(args.value || "ok");',
    testArgs: { value: 'ok' },
  }, { activate: false, timeout: 120000 });
  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(path.join(result.dir, 'tools', `${name}.js`)));
  assert.ok(fs.existsSync(result.testFile));
  fs.rmSync(result.dir, { recursive: true, force: true });
  fs.rmSync(result.testFile, { force: true });
});

test('all new capabilities are registered as automatic tools under the schema budget', () => {
  const names = ['speculate', 'repro_forge', 'behavior_diff', 'causal_memory', 'redteam_scan', 'night_shift', 'tool_forge', 'proof_attest', 'intent_guard'];
  for (const name of names) assert.ok(tools.get(name), `${name} is missing`);
  const schema = JSON.stringify(tools.nativeSchemas(null, { toolsets: 'all' }));
  assert.ok(schema.length < 70000, `native schema is ${schema.length} chars`);
});
