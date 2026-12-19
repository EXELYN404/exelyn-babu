'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-memory-'));
process.env.EXELYN_MEMORY_DIR = memoryDir;
const tools = require('../agent/modern_tools');
const ctx = { workspace: memoryDir, autoApprove: true, approvalMode: 'auto' };

test.after(() => fs.rmSync(memoryDir, { recursive: true, force: true }));

test('memory_search finds a durable fact saved by memory_save', async () => {
  await tools.execute('memory_save', { target: 'memory', content: 'Deployment uses blue-green rollout on Fridays.' }, ctx);
  const result = await tools.execute('memory_search', { query: 'blue-green rollout Friday' }, ctx);
  assert.match(result, /blue-green rollout/i);
  assert.doesNotMatch(result, /^\[\d+\] memory · #/m);
});

test('todo_read sees todos written without an agent loop state', async () => {
  await tools.execute('todo_write', { todos: [{ content: 'Verify release gate', status: 'pending' }] }, ctx);
  const result = await tools.execute('todo_read', {}, ctx);
  assert.match(result, /Verify release gate/);
});
