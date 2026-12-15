'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomy-'));
process.env.EXELYN_AUTONOMY_DIR = path.join(tmp, 'state');
process.env.EXELYN_ENV_FILE = path.join(tmp, 'missing.env');
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.TELEGRAM_ALLOWED_CHAT_IDS;

const store = require('../agent/autonomy/store');
const reports = require('../agent/autonomy/reports');
const policy = require('../agent/autonomy/policy');
const rules = require('../agent/autonomy/rules');
const routines = require('../agent/autonomy/routines');
const watchdog = require('../agent/autonomy/watchdog');
const supervisor = require('../agent/autonomy/supervisor');
const janitor = require('../agent/autonomy/janitor');
const model = require('../agent/autonomy/model');
const telegram = require('../agent/autonomy/telegram');
const autonomy = require('../agent/autonomy');
const sessions = require('../tui/sessions');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('report renderer redacts secrets and keeps status readable', () => {
  const report = reports.make({
    feature: 'watchdog',
    status: 'failed',
    summary: 'token sk-abcdefghijklmnopqrstuvwxyz',
    error: 'Bearer abcdefghijklmnopqrstuvwxyz',
  });
  const text = reports.render(report);
  assert.match(text, /FAILED/);
  assert.match(text, /\[REDACTED\]/);
  assert.doesNotMatch(text, /sk-abcdefghijklmnopqrstuvwxyz/);
});

test('only actionable or failed reports are notifiable', () => {
  assert.equal(reports.shouldNotify(reports.make({ feature: 'janitor', status: 'success', summary: 'Workspace bersih' })), false);
  assert.equal(reports.shouldNotify(reports.make({ feature: 'watchdog', status: 'skipped', summary: 'Tidak ada perubahan' })), false);
  assert.equal(reports.shouldNotify(reports.make({ feature: 'watchdog', status: 'failed', summary: 'gagal' })), true);
  assert.equal(reports.shouldNotify(reports.make({ feature: 'supervisor', status: 'success', summary: 'restart', actions: ['restart api'] })), true);
  assert.equal(reports.shouldNotify(reports.make({ feature: 'routines', status: 'success', summary: '1 routine', notify: true })), true);
});

test('boot template reports are hidden from report history', () => {
  const noise = reports.make({
    feature: 'autonomy',
    status: 'success',
    summary: 'Autonomy aktif: watchdog, supervisor, janitor, routines, incidents.',
  });
  const real = reports.make({ feature: 'watchdog', status: 'failed', summary: 'test gagal' });
  store.writeJson('reports', [noise, real]);
  const items = store.listReports(10);
  assert.equal(items.length, 1);
  assert.equal(items[0].feature, 'watchdog');
  assert.equal(reports.isNoise(noise), true);
  fs.rmSync(store.file('reports'), { force: true });
});

test('legacy autonomy boot messages are stripped from loaded sessions', () => {
  const boot = {
    role: 'assistant',
    name: 'Exelyn Autonomy',
    autonomyReport: true,
    content: 'EXELYN BABU · SUKSES\nautonomy · 10/12/2026, 17.22.40\n\nAutonomy aktif: watchdog, supervisor, janitor, routines, incidents.\n\nTindakan:\n- jadwal watchdog',
  };
  const real = { role: 'assistant', name: 'Exelyn Autonomy', autonomyReport: true, content: 'EXELYN BABU · GAGAL\nwatchdog · ...' };
  assert.equal(sessions.isLegacyAutonomyBoot(boot), true);
  assert.deepEqual(sessions.stripLegacyAutonomyBoots([boot, real]), [real]);
});

test('policy blocks low battery, metered network, and quiet hours', () => {
  const config = store.getConfig();
  const blocked = policy.evaluate({
    config: { ...config, termux: { ...config.termux, minBattery: 40, requireCharging: false, allowMetered: false } },
    termuxStatus: { termux: true, battery: { percentage: 20, charging: false }, network: { metered: true } },
    now: new Date('2026-12-09T02:00:00'),
  });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.reasons.some((reason) => reason.includes('battery')));
  assert.ok(blocked.reasons.some((reason) => reason.includes('metered')));
});

test('rules classify common failures and safe repairs', () => {
  const missing = rules.classify({ stderr: "Error: Cannot find module 'x'" });
  assert.equal(missing.kind, 'missing-module');
  assert.equal(rules.isSafeRepair(missing.kind, { autoRepair: true }), true);
  const syntax = rules.classify({ stderr: 'SyntaxError: Unexpected token' });
  assert.equal(syntax.kind, 'syntax');
  assert.equal(rules.isSafeRepair(syntax.kind, { autoRepair: true }), false);
});

test('store persists config and jobs', () => {
  store.updateConfig({ watchdog: { commands: ['test'] } });
  const job = store.addJob({ feature: 'watchdog', status: 'running' });
  assert.equal(store.listJobs(1)[0].id, job.id);
  store.updateJob(job.id, { status: 'success' });
  assert.equal(store.listJobs(1)[0].status, 'success');
});

test('routine runs a real command with retry support', async () => {
  const cwd = path.join(tmp, 'routine');
  fs.mkdirSync(cwd, { recursive: true });
  const report = await routines.runRoutine('demo', {
    routine: {
      name: 'demo',
      steps: [
        { name: 'ok', command: process.execPath, args: ['-e', 'console.log("ok")'] },
      ],
    },
    cwd,
  });
  assert.equal(report.status, 'success');
  assert.match(report.summary, /1 langkah/);
});

test('watchdog runs package scripts and reports success', async () => {
  const cwd = path.join(tmp, 'watchdog');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({
    scripts: { test: 'node -e "console.log(\\"ok\\")"' },
  }));
  const report = await watchdog.runWatchdog({ cwd, commands: ['test'], force: true, config: { autoRepair: false } });
  assert.equal(report.status, 'success');
  assert.equal(report.tests.test, 'ok');
});

test('watchdog classifies a failing script without unsafe repair', async () => {
  const cwd = path.join(tmp, 'watchdog-fail');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({
    scripts: { test: 'node -e "console.error(\\"SyntaxError: bad\\"); process.exit(1)"' },
  }));
  const report = await watchdog.runWatchdog({ cwd, commands: ['test'], force: true, config: { autoRepair: false } });
  assert.equal(report.status, 'failed');
  assert.match(report.error, /SyntaxError|syntax/);
});

test('janitor clean run is quiet instead of a success report', async () => {
  const cwd = path.join(tmp, 'janitor-clean');
  fs.mkdirSync(cwd, { recursive: true });
  const report = await janitor.runJanitor({ cwd, audit: false, config: { largeFileMb: 100 } });
  assert.equal(report.status, 'success');
  assert.equal(report.notify, false);
  assert.equal(reports.shouldNotify(report), false);
});

test('autonomy command scopes feature execution to the TUI workspace', async () => {
  const cwd = path.join(tmp, 'workspace-command');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'notes.txt'), 'hello\n');
  const result = await autonomy.command('run janitor', {
    workspace: cwd,
    audit: false,
    config: { largeFileMb: 100 },
  });
  assert.equal(result.ok, true);
  assert.match(result.body, /Workspace bersih/);
  assert.doesNotMatch(result.body, /workspace\/project\/exelyn-babu/);
});

test('scheduled clean janitor records a quiet job without a report', async () => {
  const cwd = path.join(tmp, 'janitor-quiet-job');
  fs.mkdirSync(cwd, { recursive: true });
  store.writeJson('reports', []);
  store.writeJson('jobs', []);
  const report = await autonomy.runFeature('janitor', {
    trigger: 'scheduler',
    ignorePolicy: true,
    cwd,
    audit: false,
    config: { largeFileMb: 100 },
  });
  assert.equal(report.status, 'success');
  assert.equal(store.listJobs(1)[0].status, 'quiet');
  assert.equal(store.listReports(5).length, 0);
});

test('supervisor reports skipped when no services are configured', async () => {
  const report = await supervisor.runSupervisor({ services: [] });
  assert.equal(report.status, 'skipped');
});

test('janitor detects secret-like files without reading .env', async () => {
  const cwd = path.join(tmp, 'janitor');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'config.js'), 'const api_key = "abcdefghijklmnop";\n');
  fs.writeFileSync(path.join(cwd, '.env'), 'TELEGRAM_BOT_TOKEN=should-not-be-scanned\n');
  const report = await janitor.runJanitor({ cwd, audit: false, config: { largeFileMb: 100 } });
  assert.equal(report.status, 'failed');
  assert.match(report.summary, /secret/);
  assert.ok(!report.files.includes('.env'));
});

test('local model falls back when no GGUF or endpoint is configured', async () => {
  const info = model.detect({ modelPath: path.join(tmp, 'missing.gguf'), url: '' });
  assert.equal(info.available, false);
  const summary = await model.summarizeReport({ feature: 'x', status: 'failed', summary: 'gagal', error: 'err' }, { modelPath: path.join(tmp, 'missing.gguf'), url: '' });
  assert.equal(summary.ok, false);
  assert.match(summary.text, /x: failed/);
});

test('telegram detection degrades cleanly without a token', async () => {
  const info = await telegram.detect({ config: store.getConfig(), validate: false, discover: false });
  assert.equal(info.configured, false);
  assert.match(info.reason, /token/i);
});

test('telegram chat IDs survive from gateway private chats', () => {
  const file = store.file('telegram-chats.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(['12345']));
  assert.deepEqual(telegram.chatIds({}), ['12345']);
  fs.rmSync(file, { force: true });
});

test('autonomy status and command surface expose all features', async () => {
  const value = await autonomy.status();
  assert.deepEqual(value.features, []);
  assert.ok(value.config.watchdog);
  const command = await autonomy.command('jobs');
  assert.equal(command.ok, true);
  assert.match(command.title, /jobs/i);
});

test('autonomy start does not publish a boot report', async () => {
  store.updateConfig({ enabled: true });
  const events = [];
  const off = autonomy.onReport((report) => events.push(report));
  const result = autonomy.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  off();
  autonomy.stop();
  assert.equal(result.ok, true);
  assert.deepEqual(events, []);
});

test('scheduler can start and stop without running a job immediately', () => {
  store.updateConfig({ enabled: true });
  const result = autonomy.start();
  assert.equal(result.ok, true);
  assert.ok(result.features.includes('watchdog'));
  autonomy.stop();
  const status = autonomy.status();
  return status.then((value) => assert.deepEqual(value.features, []));
});

test('telegram photo sender rejects a missing file before any network call', async () => {
  const result = await telegram.sendPhoto(path.join(tmp, 'missing.jpg'));
  assert.equal(result.ok, false);
  assert.match(result.error, /not found|empty/);
});
