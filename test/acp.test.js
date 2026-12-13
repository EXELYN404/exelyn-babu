'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-'));
const server = path.join(dir, 'fake-acp.js');
fs.writeFileSync(server, `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
let promptId = null;
function send(message) { process.stdout.write(JSON.stringify(message) + '\\n'); }
function update(text) {
  send({ jsonrpc: '2.0', method: 'session/update', params: {
    sessionId: 'session-1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
  }});
}
rl.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1 } });
  } else if (message.method === 'session/new') {
    send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 'session-1' } });
  } else if (message.method === 'session/prompt') {
    promptId = message.id;
    update('Halo ');
    send({ jsonrpc: '2.0', id: 99, method: 'session/request_permission', params: {
      sessionId: 'session-1',
      toolCall: { toolCallId: 'tool-1', title: 'read file' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
    }});
  } else if (message.id === 99) {
    update('dunia');
    send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
  }
});
`);

const acp = require('../agent/acp');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('ACP client initializes a session, streams text, and approves a permission request', async () => {
  const result = await acp.run({
    command: process.execPath,
    args: [server],
    cwd: dir,
    prompt: 'Say hello',
    timeoutMs: 8000,
  });
  assert.equal(result.sessionId, 'session-1');
  assert.equal(result.stopReason, 'end_turn');
  assert.equal(result.text, 'Halo dunia');
  assert.equal(result.toolCalls.length, 0);
});

test('ACP client rejects permission when auto-approval is disabled', async () => {
  const result = await acp.run({
    command: process.execPath,
    args: [server],
    cwd: dir,
    prompt: 'Say hello',
    timeoutMs: 8000,
    autoApprove: false,
  });
  assert.equal(result.stopReason, 'end_turn');
  assert.equal(result.text, 'Halo dunia');
});
