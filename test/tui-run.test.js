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
  app.capture = { start() {}, stop() { return []; }, mark() { return 0; }, since() { return []; } };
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
  assert.match(last.content, /turn timed out/);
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

test('assistant_reset preserves streamed partial content as a draft', () => {
  const app = makeApp();
  app.assistantMessage = { role: 'assistant', content: 'preamble', streaming: true };
  app.promptLeakBlocked = true;
  app.handleAgentEvent({ type: 'assistant_reset', step: 2 });
  assert.equal(app.assistantMessage.content, '');
  assert.equal(app.promptLeakBlocked, false);
  const draft = app.session.messages.find((message) => message.role === 'thinking' && message.draft);
  assert.ok(draft);
  assert.equal(draft.content, 'preamble');
  assert.equal(draft.streaming, false);
});

test('plan events render dynamic labels and details from the task', () => {
  const app = makeApp();
  app.handleAgentEvent({
    type: 'plan',
    plan: {
      phases: [
        { label: 'Audit auth routes', detail: 'read src/auth.js' },
        { label: 'Add OAuth callback', detail: 'write src/oauth.js' },
      ],
    },
  });
  const plan = app.session.messages.find((message) => message.role === 'plan');
  assert.ok(plan);
  assert.match(plan.content, /Audit auth routes — read src\/auth\.js/);
  assert.match(plan.content, /Add OAuth callback — write src\/oauth\.js/);
});

test('tool_output events update a running tool card before it finishes', () => {
  const app = makeApp();
  app.handleAgentEvent({ type: 'tool_start', id: 't1', tool: 'run_command', args: { command: 'npm test' } });
  const message = app.toolMessages.get('t1');
  app.handleAgentEvent({ type: 'tool_output', id: 't1', tool: 'run_command', chunk: 'baris satu\n', stream: 'stdout' });
  assert.equal(message.toolStatus, 'running');
  assert.match(message.result, /baris satu/);
  app.handleAgentEvent({ type: 'tool_output', id: 't1', tool: 'run_command', chunk: 'baris dua\n', stream: 'stdout' });
  assert.match(message.result, /baris satu\nbaris dua/);
  app.handleAgentEvent({ type: 'tool_result', id: 't1', tool: 'run_command', ok: true, result: 'exit=0\nbaris satu\nbaris dua', durationMs: 12 });
  assert.equal(message.toolStatus, 'done');
  assert.match(message.result, /exit=0/);
});

test('internal agent events are written to a live activity card', () => {
  const app = makeApp();
  app.handleAgentEvent({ type: 'guardrail', kind: 'recovery', message: 'melanjutkan otomatis 12 langkah' });
  app.handleAgentEvent({ type: 'judge', ok: false, reason: 'bukti kurang' });
  const activity = app.session.messages.find((message) => message.role === 'activity');
  assert.ok(activity);
  assert.match(activity.content, /judge rejected/);
  assert.doesNotMatch(activity.content, /recovery/);
  assert.equal(activity.streaming, true);
});

test('guardrail repeat warnings never reach the activity card', () => {
  const app = makeApp();
  app.handleAgentEvent({ type: 'guardrail', kind: 'repeat', message: 'Tool write_file sudah dipanggil 4 kali.' });
  assert.equal(app.state.messages.length, 0);
  assert.equal(app.activityMessage, null);
});

test('agent activity keeps a long autonomous turn alive past the timeout window', async () => {
  const app = makeApp({ turnTimeoutMs: 30 });
  const original = orchestrator.run;
  orchestrator.run = (input, options) => new Promise((resolve) => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      options.onEvent({ type: 'thinking', text: 'masih bekerja', step: ticks, done: false });
      if (ticks >= 6) {
        clearInterval(timer);
        resolve({ success: true, output: 'selesai setelah aktivitas panjang' });
      }
    }, 15);
  });
  try {
    await app.runAgent('kerjakan task panjang');
  } finally {
    orchestrator.run = original;
  }
  assert.equal(app.busy, false);
  const assistant = [...app.state.messages].reverse().find((message) => message.role === 'assistant');
  assert.ok(assistant);
  assert.match(assistant.content, /selesai setelah aktivitas panjang/);
});

test('recovery status is visible without exposing guardrail warnings', () => {
  const app = makeApp();
  app.handleAgentEvent({ type: 'guardrail', kind: 'repeat', message: 'Tool write_file diblokir.' });
  app.handleAgentEvent({ type: 'recovery', attempt: 2, max: 6, message: 'Mencoba pendekatan lain (2/6).' });
  const activity = app.session.messages.find((message) => message.role === 'activity');
  assert.ok(activity);
  assert.match(activity.content, /Mencoba pendekatan lain/);
  assert.doesNotMatch(activity.content, /diblokir/);
});
