'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mcpServer = require('../agent/mcp_server');

test('MCP initialize advertises tools and server identity', async () => {
  const response = await mcpServer.handleRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  });
  assert.equal(response.result.protocolVersion, '2025-06-18');
  assert.equal(response.result.serverInfo.name, 'exelyn-babu');
  assert.equal(response.result.capabilities.tools.listChanged, false);
});

test('MCP tools/list and tools/call expose the agent runtime', async () => {
  const list = await mcpServer.handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(list.result.tools.some((tool) => tool.name === 'exelyn_run'));
  assert.ok(list.result.tools.some((tool) => tool.name === 'exelyn_status'));

  const run = await mcpServer.handleRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'exelyn_run', arguments: { task: 'verify build' } },
  }, {
    runner: async (task) => ({ success: true, output: `done: ${task}` }),
  });
  assert.equal(run.result.isError, undefined);
  assert.equal(run.result.content[0].text, 'done: verify build');

  const status = await mcpServer.handleRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'exelyn_status', arguments: {} },
  });
  const parsed = JSON.parse(status.result.content[0].text);
  assert.ok(parsed.tools > 0);
  assert.equal(typeof parsed.version, 'string');
});

test('MCP errors are JSON-RPC errors', async () => {
  const unknown = await mcpServer.handleRpc({ jsonrpc: '2.0', id: 5, method: 'missing/method' });
  assert.equal(unknown.error.code, -32601);

  const badTool = await mcpServer.handleRpc({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'not_a_tool', arguments: {} },
  });
  assert.equal(badTool.error.code, -32603);
});

test('remote server exposes MCP over HTTP', async () => {
  const remote = require('../server/remote');
  const { server, port } = await remote.createServer({
    port: 0,
    runner: async (task) => ({ success: true, output: `http: ${task}` }),
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'exelyn_run', arguments: { task: 'http mcp' } },
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.result.content[0].text, 'http: http mcp');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
