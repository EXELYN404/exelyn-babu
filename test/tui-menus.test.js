'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../tui/app');
const commands = require('../tui/commands');

function menuApp() {
  const app = Object.create(App.prototype);
  app.captured = null;
  app.openItems = (title, items, footer) => { app.captured = { kind: 'items', title, items, footer }; };
  app.openActions = (title, items) => { app.captured = { kind: 'actions', title, items }; };
  app.openBody = (title, body) => { app.captured = { kind: 'body', title, body }; };
  app.showToast = (text) => { app.captured = { kind: 'toast', text }; };
  app.render = () => {};
  app.refreshStatus = () => {};
  app.state = { status: { model: 'test/model' } };
  app.session = { id: 'session-test', messages: [] };
  app.queue = [];
  app.workspace = process.cwd();
  app.busy = false;
  return app;
}

async function run(app, name, args = '') {
  return app.executeCommand({ name, command: commands.resolve(name), args, raw: `/${name}${args ? ` ${args}` : ''}` });
}

test('project without arguments opens an action menu', async () => {
  const app = menuApp();
  await run(app, 'project');
  assert.equal(app.captured.kind, 'items');
  assert.equal(app.captured.title, 'Projects');
  assert.ok(app.captured.items.some((item) => item.label === 'Pilih project aktif'));
});

test('entity commands without arguments open pickers', async () => {
  const app = menuApp();
  await run(app, 'kanban');
  assert.equal(app.captured.kind, 'items');
  assert.equal(app.captured.title, 'Kanban');
  assert.ok(app.captured.items.some((item) => item.label === 'Tambah card'));
});

test('provider without arguments opens provider actions', async () => {
  const app = menuApp();
  await run(app, 'provider');
  assert.equal(app.captured.kind, 'actions');
  assert.equal(app.captured.title, 'Provider Hub');
  assert.ok(app.captured.items.some((item) => item.label === 'Daftar provider'));
});

test('benchmark without arguments opens a menu without requiring an id', async () => {
  const app = menuApp();
  await run(app, 'benchmark');
  assert.equal(app.captured.kind, 'items');
  assert.equal(app.captured.title, 'Benchmark');
  assert.ok(app.captured.items.some((item) => item.label === 'Jalankan benchmark'));
});

test('command palette uses arrow-navigable groups instead of typed filtering', () => {
  const app = menuApp();
  app.commandList = commands.list();
  app.openPalette();
  assert.equal(app.captured.kind, 'items');
  assert.equal(app.captured.title, 'Command palette');
  assert.ok(app.captured.items.some((item) => item.action === 'palette-group'));
  assert.ok(!app.captured.items.some((item) => item.label.startsWith('/')));
  app.openPaletteGroup('Tools');
  assert.equal(app.captured.kind, 'items');
  assert.match(app.captured.title, /Tools/);
  assert.ok(app.captured.items.every((item) => item.action === 'palette-command'));
});
