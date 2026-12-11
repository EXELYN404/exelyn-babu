'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../tui/app');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const orchestrator = require('../orchestrator');

function makeApp(options = {}) {
  const app = new App({ terminal: {}, ...options });
  app.session = { id: 'test', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.status = { agentName: 'Exelyn Babu' };
  app.state.messages = app.session.messages;
  app.autoCompactIfNeeded = () => {};
  app.finishThinking = () => {};
  app.mergeActivity = () => {};
  app.refreshStatus = () => {};
  app.saveSession = () => {};
  app.render = () => {};
  app.capture = { start() {}, stop() { return []; } };
  app.addMessage = (message) => {
    const entry = { id: `${Date.now()}-${Math.random()}`, ts: Date.now(), ...message };
    app.session.messages.push(entry);
    app.state.messages.push(entry);
    return entry;
  };
  return app;
}

test('a stalled agent turn times out and clears busy instead of hanging forever', async () => {
  const app = makeApp({ turnTimeoutMs: 30 });
  const original = orchestrator.run;
  orchestrator.run = () => new Promise(() => {});
  try {
    await app.runAgent('halo');
  } finally {
    orchestrator.run = original;
  }
  assert.equal(app.busy, false);
  assert.equal(app.state.busy, false);
  assert.equal(app.turnId, null);
  const last = app.state.messages.at(-1);
  assert.equal(last.role, 'error');
  assert.match(last.content, /Turn timeout/);
});

test('a render failure cannot leave the TUI stuck busy', async () => {
  const app = makeApp({ turnTimeoutMs: 0 });
  app.render = () => { throw new Error('render rusak'); };
  await assert.doesNotReject(() => app.runAgent('halo'));
  assert.equal(app.busy, false);
  assert.equal(app.state.busy, false);
  const last = app.state.messages.at(-1);
  assert.equal(last.role, 'error');
  assert.match(last.content, /render rusak/);
});

test('runAgent passes the launch workspace to the agent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-run-workspace-'));
  const app = makeApp({ workspace: dir, turnTimeoutMs: 0 });
  const original = orchestrator.run;
  let captured = null;
  orchestrator.run = (input, options) => {
    captured = options;
    return Promise.resolve({ success: true, output: 'ok' });
  };
  try {
    await app.runAgent('halo');
  } finally {
    orchestrator.run = original;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(captured.workspace, path.resolve(dir));
  assert.equal(captured.project.folders[0].path, path.resolve(dir));
});

test('assistant_reset clears streamed partial content', () => {
  const app = makeApp();
  app.assistantMessage = { role: 'assistant', content: 'preamble', streaming: true };
  app.promptLeakBlocked = true;
  app.handleAgentEvent({ type: 'assistant_reset', step: 2 });
  assert.equal(app.assistantMessage.content, '');
  assert.equal(app.promptLeakBlocked, false);
});
