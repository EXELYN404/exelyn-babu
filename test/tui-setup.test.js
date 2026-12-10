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
  assert.match(plain, /GRATIS/);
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
  assert.match(plain, /status.*terhubung/);
  assert.match(plain, /key tersimpan/);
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
    assert.match(items.find((item) => item.label === 'groq').description, /terhubung/);
    assert.match(items.find((item) => item.label === 'nvidia').description, /tersimpan/);
    assert.match(items.find((item) => item.label === 'openai').description, /belum/);
  } finally {
    features.providerConnection = originalConnection;
  }
});
