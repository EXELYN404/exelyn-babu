'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tui-commands-'));
process.env.EXELYN_SESSIONS_DIR = path.join(tempRoot, 'sessions');
process.env.EXELYN_HOME = path.join(tempRoot, 'home');
process.env.EXELYN_PROVIDER_VAULT = path.join(tempRoot, 'providers.json');
process.env.EXELYN_HYPER_DIR = path.join(tempRoot, 'hyper');

const { App } = require('../tui/app');
const commands = require('../tui/commands');

function makeApp() {
  const terminal = {
    isTTY: false,
    columns: 100,
    rows: 30,
    size: () => ({ cols: 100, rows: 30 }),
    write() {},
    on() {},
    off() {},
    start() {},
    stop() {},
    clear() {},
  };
  const app = new App({ terminal, workspace: process.cwd(), skipAutoSetup: true, turnTimeoutMs: 0 });
  app.session = { id: 'command-smoke', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.session = app.session;
  app.state.status = { agentName: 'Exelyn Babu', version: 'test', model: 'test/model' };
  app.captured = null;
  app.render = () => {};
  app.refreshStatus = () => {};
  app.saveSession = () => {};
  app.quit = () => { app.captured = { kind: 'quit' }; };
  app.withBusy = async (label, fn) => fn();
  app.runAgent = async (text, options) => { app.captured = { kind: 'runAgent', text, options }; };
  app.runPlan = async (text) => { app.captured = { kind: 'runPlan', text }; };
  app.runCrew = async (text, options) => { app.captured = { kind: 'runCrew', text, options }; };

  const originalOpenItems = app.openItems.bind(app);
  app.openItems = (title, items, footer) => {
    app.captured = { kind: 'items', title, items, footer };
    return originalOpenItems(title, items, footer);
  };
  const originalOpenActions = app.openActions.bind(app);
  app.openActions = (title, items) => {
    app.captured = { kind: 'actions', title, items };
    return originalOpenActions(title, items);
  };
  const originalOpenBody = app.openBody.bind(app);
  app.openBody = (title, body, footer) => {
    app.captured = { kind: 'body', title, body, footer };
    return originalOpenBody(title, body, footer);
  };
  const originalToast = app.showToast.bind(app);
  app.showToast = (text, level, duration) => {
    app.captured = { kind: 'toast', text, level, duration };
    return originalToast(text, level, duration);
  };
  const originalOverlay = app.openOverlay.bind(app);
  app.openOverlay = (overlay) => {
    app.captured = { kind: 'overlay', title: overlay?.title, overlay };
    return originalOverlay(overlay);
  };
  const originalAdd = app.addMessage.bind(app);
  app.addMessage = (message) => {
    app.captured = { kind: 'message', message };
    return originalAdd(message);
  };
  return app;
}

test('every command alias resolves to its canonical command', () => {
  for (const command of commands.list()) {
    for (const alias of command.aliases) {
      assert.equal(commands.resolve(alias)?.name, command.name, `${alias} -> ${command.name}`);
    }
  }
});

test('every safe TUI command produces a result without falling through', async () => {
  const skipped = new Set([
    'models', 'model', 'update', 'build-binary', 'clean', 'check-update',
    'watchdog', 'supervisor', 'janitor', 'task-clear',
  ]);
  const app = makeApp();
  const failures = [];
  for (const command of commands.list()) {
    if (skipped.has(command.name)) continue;
    app.captured = null;
    try {
      await app.executeCommand({ name: command.name, command, args: '', raw: `/${command.name}` });
      const text = JSON.stringify(app.captured || {});
      if (!app.captured) failures.push(`${command.name}: no output`);
      else if (/belum diimplementasikan/.test(text)) failures.push(`${command.name}: unimplemented`);
    } catch (err) {
      failures.push(`${command.name}: ${err.message}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('safe TUI command argument paths execute and return a result', async () => {
  const cases = [
    ['mode', 'auto'],
    ['thinking', 'off'],
    ['tool', 'calculator 2+2'],
    ['toolset', 'list'],
    ['provider', 'list'],
    ['memory', 'status'],
    ['project', 'list'],
    ['kanban', 'list'],
    ['autonomy', 'status'],
    ['engine', 'status'],
    ['gateway', 'telegram status'],
    ['daemon', 'status'],
    ['crew-daemon', 'status'],
    ['serve', 'status'],
    ['offline', 'status'],
    ['policy', 'status'],
    ['tests', 'plan'],
    ['blackboard', 'summary'],
    ['benchmark', 'list'],
    ['evals', 'list'],
    ['queue', 'list'],
    ['schedule', 'list'],
    ['toolsearch', 'git'],
    ['read', 'package.json'],
    ['ls', '.'],
    ['goal', 'status'],
    ['loop', 'status'],
    ['scratch', 'status'],
    ['review', 'status'],
    ['curator', 'status'],
    ['hyper', 'status'],
    ['hyper', 'route', 'refactor auth'],
    ['hyper', 'metrics'],
    ['hyper', 'learning'],
    ['hyper', 'delivery', 'npm test'],
    ['hyper', 'memory'],
    ['hyper', 'docs'],
    ['hyper', 'ops'],
    ['hyper', 'staged'],
  ];
  const app = makeApp();
  const failures = [];
  for (const [name, args] of cases) {
    app.captured = null;
    try {
      await app.executeCommand({ name, command: commands.resolve(name), args, raw: `/${name} ${args}` });
      if (!app.captured) failures.push(`${name} ${args}: no output`);
    } catch (err) {
      failures.push(`${name} ${args}: ${err.message}`);
    }
  }
  assert.deepEqual(failures, []);
});

test.after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});
