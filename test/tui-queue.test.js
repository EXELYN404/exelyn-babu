'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../tui/app');

function makeApp() {
  const app = new App({ terminal: {} });
  app.session = { id: 'queue-test', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.status = { agentName: 'Exelyn Babu' };
  app.autoCompactIfNeeded = () => {};
  app.finishThinking = () => {};
  app.mergeActivity = () => {};
  app.refreshStatus = () => {};
  app.saveSession = () => {};
  app.render = () => {};
  app.showToast = () => {};
  app.capture = { start() {}, stop() { return []; }, mark() { return 0; }, since() { return []; } };
  app.addMessage = (message) => {
    const entry = { id: `${Date.now()}-${Math.random()}`, ts: Date.now(), ...message };
    app.session.messages.push(entry);
    app.state.messages.push(entry);
    return entry;
  };
  return app;
}

test('messages sent while busy are queued instead of dropped', () => {
  const app = makeApp();
  app.busy = true;
  app.submit('pesan kedua');
  assert.equal(app.queue.length, 1);
  assert.equal(app.queue[0].text, 'pesan kedua');
  assert.equal(app.session.messages.at(-1).content, 'pesan kedua');
  assert.equal(app.state.queueCount, 1);
});

test('flushQueue starts the next queued message once the turn is free', async () => {
  const app = makeApp();
  app.busy = true;
  app.submit('pertama');
  app.submit('kedua');
  assert.equal(app.queue.length, 2);
  let called = null;
  app.runAgent = async (text) => { called = text; };
  app.busy = false;
  app.flushQueue();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(called, 'pertama');
  assert.equal(app.queue.length, 1);
});

test('Ctrl+Enter is tokenized as an interrupting submit', () => {
  const app = makeApp();
  app.editor.setText('halo');
  const action = app.editor.handle('\u001b[13;5u', { commands: [] });
  assert.equal(action.type, 'ctrl-submit');
  assert.equal(action.value, 'halo');
});
