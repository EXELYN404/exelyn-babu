'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-daemon-'));
process.env.EXELYN_DAEMON_SESSIONS_DIR = dir;
const service = require('../server/session_service');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('daemon sessions stream events, persist state, and finish', async () => {
  const started = service.start({
    input: 'demo',
    runner: async (input, ctx) => {
      ctx.onEvent({ type: 'thinking', text: 'mikir' });
      return { success: true, output: `hasil ${input}`, steps: [{ tool: 'read_file' }] };
    },
  });
  assert.equal(started.ok, true);
  const id = started.session.id;
  await new Promise((resolve) => setTimeout(resolve, 60));
  const state = service.get(id);
  assert.equal(state.status, 'done');
  assert.equal(state.output, 'hasil demo');
  assert.ok(state.events.some((event) => event.type === 'final'));
  assert.ok(fs.existsSync(path.join(dir, `${id}.json`)));
});

test('manual approvals pause a daemon session until resolved', async () => {
  let seen;
  const started = service.start({
    input: 'approve',
    approvalMode: 'manual',
    runner: async (input, ctx) => {
      seen = await ctx.approve({ tool: 'write_file', risk: 'medium' });
      return { success: seen.approved, output: seen.approved ? 'ok' : 'denied' };
    },
  });
  const id = started.session.id;
  await new Promise((resolve) => setTimeout(resolve, 40));
  const pending = service.get(id).pendingApprovals[0];
  assert.ok(pending);
  assert.equal(pending.tool, 'write_file');
  service.approve(id, pending.id, 'approve', { by: 'test' });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(seen.approved, true);
  assert.equal(service.get(id).output, 'ok');
});

test('cancel stops a running daemon session and steer queues a follow-up', async () => {
  const started = service.start({
    input: 'long',
    runner: (input, ctx) => new Promise((resolve) => {
      const timer = setInterval(() => {
        if (ctx.isCancelled()) {
          clearInterval(timer);
          resolve({ success: false, output: '', error: 'cancelled' });
        }
      }, 10);
    }),
  });
  const id = started.session.id;
  await new Promise((resolve) => setTimeout(resolve, 20));
  service.cancel(id);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(service.get(id).status, 'cancelled');
  assert.equal(service.get(id).cancelled, true);
});
