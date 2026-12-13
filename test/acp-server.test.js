'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('stream');

const { AcpServer } = require('../agent/acp_server');

function rpc(id, method, params) {
  return `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
}

function parseMessages(chunks) {
  return chunks.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('ACP server initializes, creates a session, streams tool updates, and finishes', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(String(chunk)));
  const server = new AcpServer({
    input,
    output,
    run: async (text, ctx) => {
      assert.equal(text, 'hello');
      ctx.onEvent({ type: 'thinking', text: 'checking' });
      ctx.onEvent({ type: 'tool_start', id: 'tool-1', tool: 'read_file', args: { path: 'a.txt' } });
      ctx.onEvent({ type: 'tool_result', id: 'tool-1', tool: 'read_file', ok: true, result: 'ok' });
      return { success: true, output: 'selesai' };
    },
  });
  const done = server.start();
  input.write(rpc(1, 'initialize', { protocolVersion: 1 }));
  input.write(rpc(2, 'session/new', { cwd: process.cwd() }));
  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const messages = parseMessages(chunks);
      const found = messages.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('message not found');
  };
  const created = await waitFor((item) => item.id === 2 && item.result);
  input.write(rpc(3, 'session/prompt', { sessionId: created.result.sessionId, prompt: [{ type: 'text', text: 'hello' }] }));
  input.end();
  await done;
  const messages = parseMessages(chunks);
  assert.equal(messages.find((item) => item.id === 1).result.protocolVersion, 1);
  assert.match(messages.find((item) => item.id === 2).result.sessionId, /^session-/);
  const sessionId = messages.find((item) => item.id === 2).result.sessionId;
  const updates = messages.filter((item) => item.method === 'session/update').map((item) => item.params.update);
  assert.equal(updates[0].sessionUpdate, 'agent_thought_chunk');
  assert.equal(updates[1].sessionUpdate, 'tool_call');
  assert.equal(updates[1].toolCallId, 'tool-1');
  assert.equal(updates[2].sessionUpdate, 'tool_call_update');
  assert.equal(updates[2].status, 'completed');
  assert.equal(updates[3].sessionUpdate, 'agent_message_chunk');
  assert.equal(updates[3].content.text, 'selesai');
  assert.equal(messages.find((item) => item.id === 3).result.stopReason, 'end_turn');
  assert.equal(updates.every((item) => item.sessionUpdate), true);
  assert.ok(sessionId);
});

test('ACP server maps permission requests to the approve callback', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(String(chunk)));
  let approved = null;
  const server = new AcpServer({
    input,
    output,
    run: async (text, ctx) => {
      const result = await ctx.approve({ tool: 'write_file', description: 'Write a file', args: { path: 'a.txt' } });
      approved = result.approved;
      return { success: true, output: 'done' };
    },
  });
  const done = server.start();
  input.write(rpc(1, 'initialize', { protocolVersion: 1 }));
  input.write(rpc(2, 'session/new', { cwd: process.cwd() }));

  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const messages = parseMessages(chunks);
      const found = messages.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('message not found');
  };
  const created = await waitFor((item) => item.id === 2 && item.result);
  input.write(rpc(3, 'session/prompt', { sessionId: created.result.sessionId, prompt: [{ type: 'text', text: 'write' }] }));
  const permission = await waitFor((item) => item.method === 'session/request_permission');
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: permission.id, result: { outcome: { outcome: 'selected', optionId: 'allow-once' } } })}\n`);
  await waitFor((item) => item.id === 3 && item.result);
  input.end();
  await done;
  assert.equal(approved, true);
});
