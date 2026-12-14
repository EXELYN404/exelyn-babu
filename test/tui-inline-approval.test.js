'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../tui/app');

function createApp() {
  const app = new App({ terminal: {} });
  app.approvalMode = 'manual';
  app.autoApprove = false;
  app.fullAccess = false;
  app.session = { id: 'inline-test', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.status = { agentName: 'Exelyn Babu' };
  app.render = () => {};
  app.saveSession = () => {};
  return app;
}

test('manual tool approval opens the popup and resolves', async () => {
  const app = createApp();
  const pending = app.requestApproval({
    tool: 'write_file',
    args: { path: 'x.txt', content: 'hi' },
    risk: 'write',
    description: 'Menulis file baru.',
  });

  assert.equal(app.overlay, null);
  assert.equal(app.pendingApproval.kind, 'approval');
  assert.equal(app.state.approvalDock.kind, 'approval');
  const card = app.state.messages.at(-1);
  assert.equal(card.role, 'approval');
  assert.equal(card.approval.status, 'pending');

  app.handlePendingApprovalData('y');
  const result = await pending;

  assert.deepEqual(result, { approved: true, always: false });
  assert.equal(card.approval.status, 'approved');
  assert.equal(app.pendingApproval, null);
  assert.equal(app.state.approvalDock, null);
});

test('always allow resolves inline and switches to auto approval', async () => {
  const app = createApp();
  const pending = app.requestApproval({ tool: 'run_command', args: { command: 'ls' } });

  app.handlePendingApprovalData('a');
  const result = await pending;

  assert.equal(result.approved, true);
  assert.equal(result.always, true);
  assert.equal(app.autoApprove, true);
  assert.equal(app.approvalMode, 'auto');
  assert.equal(app.state.messages.at(-1).approval.status, 'approved');
});

test('outside-workspace access still asks when auto approve is on', async () => {
  const app = createApp();
  app.autoApprove = true;
  const pending = app.requestApproval({ tool: 'read_file', risk: 'outside', args: { path: '/tmp/x' } });
  assert.equal(app.pendingApproval.kind, 'approval');
  app.handlePendingApprovalData('n');
  const result = await pending;
  assert.equal(result.approved, false);
});

test('arrow keys choose a different approval action', async () => {
  const app = createApp();
  const pending = app.requestApproval({ tool: 'run_command', args: { command: 'ls' } });

  assert.equal(app.pendingApproval.actionIndex, 0);
  app.handlePendingApprovalData('\u001b[B');
  assert.equal(app.pendingApproval.actionIndex, 1);
  app.handlePendingApprovalData('\r');
  const result = await pending;

  assert.equal(result.approved, true);
  assert.equal(result.always, true);
  assert.equal(app.approvalMode, 'auto');
});

test('rejecting inline approval keeps the card in chat as denied', async () => {
  const app = createApp();
  const pending = app.requestApproval({ tool: 'write_file', args: { path: 'x.txt' } });

  app.handlePendingApprovalData('n');
  const result = await pending;

  assert.equal(result.approved, false);
  assert.equal(app.state.messages.at(-1).approval.status, 'denied');
});

test('guardrail and other agent-only events reach a compact activity card', () => {
  const app = createApp();

  app.handleAgentEvent({ type: 'guardrail', kind: 'steer', message: 'ulangi tool yang sama' });
  app.handleAgentEvent({ type: 'judge', ok: false, reason: 'bukti kurang' });
  app.handleAgentEvent({ type: 'verification', ok: false });
  app.handleAgentEvent({ type: 'todo_gate' });
  app.handleAgentEvent({ type: 'diagnostics', ok: false, diagnostics: [] });

  assert.equal(app.state.messages.length, 1);
  const activity = app.state.messages[0];
  assert.equal(activity.role, 'activity');
  assert.doesNotMatch(activity.content, /steer/);
  assert.match(activity.content, /judge rejected/);
  assert.match(activity.content, /verification failed/);
});


test('plan review opens the popup and starts the build', async () => {
  const app = createApp();
  let started = null;
  app.runAgent = async (task, options) => { started = { task, options }; };
  app.openPlanReview({ task: 'buat file', steps: ['baca repo', 'tulis file'] });

  assert.equal(app.overlay, null);
  assert.equal(app.pendingApproval.kind, 'plan');
  assert.equal(app.state.approvalDock.kind, 'plan');
  const card = app.state.messages.at(-1);
  assert.equal(card.role, 'plan-review');
  assert.equal(card.approval.status, 'pending');

  app.handlePendingApprovalData('a');
  await Promise.resolve();

  assert.equal(card.approval.status, 'approved');
  assert.equal(app.pendingApproval, null);
  assert.equal(started.task, 'buat file');
  assert.equal(started.options.planApproved, true);
  assert.deepEqual(started.options.plan, ['baca repo', 'tulis file']);
});
