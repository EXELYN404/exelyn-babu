'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { stripAnsi } = require('../tui/text');
const { App } = require('../tui/app');
const catalog = require('../provider/catalog');

function setupApp(setup) {
  const app = Object.create(App.prototype);
  app.overlay = { type: 'setup', body: [] };
  app.setup = setup;
  app.dirty = false;
  return app;
}

test('setup model list shows free models before paid models', () => {
  const app = setupApp({
    step: 'model',
    provider: 'openrouter',
    keyName: 'OPENROUTER_API_KEY',
    models: catalog.sortModels([
      { id: 'paid/model', free: false, tools: true, context: 0 },
      { id: 'free/model:free', free: true, tools: true, context: 1000000 },
    ]),
    index: 0,
    error: '',
  });
  const plain = stripAnsi(app.setupBody().join('\n'));
  assert.ok(plain.indexOf('free/model:free') < plain.indexOf('paid/model'));
  assert.match(plain, /FREE/);
  assert.match(plain, /PAID/);
});

test('setup model picker moves with arrow keys and chooses on Enter', () => {
  const app = setupApp({
    step: 'model',
    provider: 'groq',
    keyName: 'GROQ_API_KEY',
    models: [
      { id: 'llama-3.3-70b-versatile', free: true, tools: true, context: 131072 },
      { id: 'llama-3.1-8b-instant', free: true, tools: true, context: 131072 },
    ],
    index: 0,
    error: '',
  });
  let chosen = false;
  app.chooseSetupModel = () => { chosen = true; };
  app.handleSetupData('\u001b[B');
  assert.equal(app.setup.index, 1);
  app.handleSetupData('\r');
  assert.equal(chosen, true);
});

test('setup shows connected status for a saved provider', () => {
  const app = setupApp({
    step: 'model',
    provider: 'groq',
    keyName: 'GROQ_API_KEY',
    existing: true,
    connected: true,
    models: [{ id: 'llama-3.3-70b-versatile', free: true, tools: true, context: 131072 }],
    index: 0,
    error: '',
  });
  const plain = stripAnsi(app.setupBody().join('\n'));
  assert.match(plain, /status.*connected/);
  assert.match(plain, /key saved/);
});

test('setup checks an existing key without asking the user to press Enter', () => {
  const features = require('../tui/features');
  const originalHas = features.hasProviderKey;
  const originalConnection = features.providerConnection;
  let loaded = false;
  features.hasProviderKey = () => true;
  features.providerConnection = () => ({ hasKey: true, connected: true, error: null });
  const app = Object.create(App.prototype);
  app.openOverlay = () => {};
  app.loadSetupModels = () => { loaded = true; };
  try {
    app.openSetup('groq');
    assert.equal(app.setup.step, 'loading');
    assert.equal(app.setup.existing, true);
    assert.equal(loaded, true);
  } finally {
    features.hasProviderKey = originalHas;
    features.providerConnection = originalConnection;
  }
});

test('provider picker shows connected, saved, and missing states', () => {
  const features = require('../tui/features');
  const originalConnection = features.providerConnection;
  features.providerConnection = (id) => {
    if (id === 'groq') return { hasKey: true, connected: true, error: null };
    if (id === 'nvidia') return { hasKey: true, connected: false, error: null };
    return { hasKey: false, connected: false, error: null };
  };
  const app = Object.create(App.prototype);
  try {
    const items = app.providerSetupItems();
    assert.match(items.find((item) => item.label === 'groq').description, /connected/);
    assert.match(items.find((item) => item.label === 'nvidia').description, /saved/);
    assert.match(items.find((item) => item.label === 'openai').description, /not yet/);
  } finally {
    features.providerConnection = originalConnection;
  }
});

test('settings exposes provider, model, and approval choices', () => {
  const app = Object.create(App.prototype);
  app.approvalMode = 'manual';
  app.state = { status: { model: 'nvidia/nemotron-3.5-bolt-e4b' } };
  app.providerSetupItems = () => [{
    label: 'nvidia',
    description: 'NVIDIA_API_KEY ✓ connected',
    active: true,
    action: 'setup-provider',
    value: 'nvidia',
  }];
  app.openItems = (title, items) => { app.captured = { title, items }; };
  app.openSettings();

  assert.equal(app.captured.title, 'Settings');
  assert.ok(app.captured.items.some((item) => item.label === 'model'));
  assert.ok(app.captured.items.some((item) => item.label === 'approval'));
  assert.ok(app.captured.items.some((item) => item.label === 'interface'));
  assert.equal(app.captured.items.find((item) => item.label === 'nvidia').action, 'setup-provider');
});

test('selecting a provider opens the setup wizard instead of silently switching', () => {
  const app = Object.create(App.prototype);
  let opened = null;
  app.closeOverlay = () => {};
  app.openSetup = (id) => { opened = id; };
  app.activateOverlayItem({ action: 'setup-provider', value: 'nvidia' });
  assert.equal(opened, 'nvidia');
});

test('onboarding model selection continues to the approval picker', () => {
  const features = require('../tui/features');
  const originalWrite = features.writeEnv;
  features.writeEnv = () => {};
  const app = Object.create(App.prototype);
  app.setup = {
    provider: 'nvidia',
    onboarding: true,
    index: 0,
    models: [{ id: 'nvidia/nemotron-3.5-bolt-e4b', free: true, tools: true, context: 65536 }],
  };
  app.applyModel = () => true;
  app.closeOverlay = () => {};
  app.showToast = () => {};
  let approval = null;
  app.openApprovalMode = (options) => { approval = options; };
  try {
    app.chooseSetupModel();
    assert.deepEqual(approval, { afterSetup: true });
    assert.equal(app.setup, null);
  } finally {
    features.writeEnv = originalWrite;
  }
});

test('model picker shows every model, free first, and selects with arrows', async () => {
  const features = require('../tui/features');
  const originalHas = features.hasProviderKey;
  const originalModels = features.providerModels;
  features.hasProviderKey = () => true;
  features.providerModels = async () => [
    { id: 'paid/model', free: false, tools: true, chat: true, context: 1000 },
    { id: 'free/model:free', free: true, tools: true, chat: true, context: 1000 },
    { id: 'nvidia/nv-embedqa-mistral-7b-v2', free: true, tools: false, chat: false, context: 0 },
  ];
  const app = new App({ terminal: {} });
  app.session = { id: 'picker', title: 'picker', messages: [], updatedAt: Date.now(), model: 'free/model:free' };
  app.state.messages = app.session.messages;
  app.state.status = { agentName: 'Exelyn Babu' };
  app.render = () => {};
  app.refreshStatus = () => {};
  app.saveSession = () => {};
  try {
    await app.runModel('');
    assert.equal(app.overlay.title, 'Select model · nvidia');
    assert.deepEqual(app.overlay.items.map((item) => item.label), [
      'free/model:free',
      'nvidia/nv-embedqa-mistral-7b-v2',
      'paid/model',
    ]);
    assert.ok(!app.overlay.items.some((item) => item.label === 'Auto'));
    app.handleOverlayData('x');
    assert.equal(app.overlay.items.length, 3);
    let chosen = null;
    app.applyModel = (model, role) => { chosen = { model, role }; };
    app.handleOverlayData('\u001b[B');
    app.handleOverlayData('\u001b[B');
    app.handleOverlayData('\r');
    assert.deepEqual(chosen, { model: 'paid/model', role: 'default' });
  } finally {
    features.hasProviderKey = originalHas;
    features.providerModels = originalModels;
  }
});

test('setup model list does not truncate provider models', () => {
  const models = Array.from({ length: 45 }, (_, index) => ({
    id: `model-${String(index).padStart(2, '0')}`,
    free: index % 2 === 0,
    tools: true,
    context: 1000,
  }));
  const app = setupApp({
    step: 'model',
    provider: 'openrouter',
    keyName: 'OPENROUTER_API_KEY',
    models,
    index: 44,
    error: '',
  });
  const plain = stripAnsi(app.setupBody().join('\n'));
  assert.match(plain, /45 model/);
  assert.match(plain, /model-44/);
});

test('OAuth setup offers one-click connect and starts it on Enter', () => {
  const app = setupApp({
    step: 'connect',
    provider: 'openrouter',
    keyName: 'OPENROUTER_API_KEY',
    oauth: true,
    existing: false,
    connected: false,
    models: [],
    index: 0,
    error: '',
  });
  const plain = stripAnsi(app.setupBody().join('\n'));
  assert.match(plain, /Connect with openrouter/);
  assert.match(plain, /Paste API key manual/);
  let connected = false;
  app.connectSetupOAuth = () => { connected = true; };
  app.handleSetupData('\r');
  assert.equal(connected, true);
});

test('model picker search filters by model name and selects the match', () => {
  const app = Object.create(App.prototype);
  app.overlay = {
    type: 'model-picker',
    items: [
      { label: 'free/llama', free: true, provider: 'openrouter', description: 'tools' },
      { label: 'paid/qwen', free: false, provider: 'openrouter', description: 'PAID · $1 in / $2 out per 1M' },
    ],
    index: 0,
    query: '',
    searchMode: false,
  };
  app.dirty = false;
  app.closeOverlay = () => { app.overlay = null; };
  let chosen = null;
  app.applyModel = (model, role, options) => { chosen = { model, role, options }; };
  app.handleOverlayData('/qwen');
  assert.equal(app.overlay.searchMode, true);
  assert.equal(app.overlay.query, 'qwen');
  assert.deepEqual(app.filteredModelItems().map((item) => item.label), ['paid/qwen']);
  app.handleOverlayData('\r');
  assert.deepEqual(chosen, { model: 'paid/qwen', role: 'default', options: { provider: 'openrouter' } });
});

test('interface picker offers TUI, Web Workbench, and CLI', () => {
  const app = Object.create(App.prototype);
  app.openItems = (title, items) => { app.captured = { title, items }; };
  app.openInterfaceMode();
  assert.equal(app.captured.title, 'Antarmuka');
  assert.deepEqual(app.captured.items.map((item) => item.value), ['tui', 'web', 'cli']);
});

test('choosing Web Workbench saves the interface mode', () => {
  const features = require('../tui/features');
  const originalWrite = features.writeEnv;
  const writes = [];
  features.writeEnv = (updates) => { writes.push(updates); };
  const app = Object.create(App.prototype);
  app.term = { isTTY: true };
  app.showToast = () => {};
  try {
    app.setUiMode('web');
    assert.deepEqual(writes[0], { EXELYN_UI_MODE: 'web' });
    assert.equal(process.env.EXELYN_UI_MODE, 'web');
  } finally {
    features.writeEnv = originalWrite;
    delete process.env.EXELYN_UI_MODE;
  }
});

test('after onboarding approval the interface picker opens', () => {
  const app = Object.create(App.prototype);
  app.approvalMode = 'manual';
  app.state = { approvalMode: 'manual', autoApprove: false, fullAccess: false };
  app.term = { isTTY: false };
  app.showToast = () => {};
  app.refreshStatus = () => {};
  let interfaceOptions = null;
  app.openInterfaceMode = (options) => { interfaceOptions = options; };
  app.afterSetupApproval = true;
  app.setApprovalMode('auto');
  assert.deepEqual(interfaceOptions, { afterSetup: true });
  assert.equal(app.afterSetupApproval, false);
});
