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
