'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const mcp = require('../agent/mcp');

function fakeServer() {
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        res.writeHead(400);
        return res.end('bad json');
      }
      res.setHeader('content-type', 'application/json');
      res.setHeader('mcp-session-id', 'session-test');
      if (message.method === 'initialize') {
        return res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake' } },
        }));
      }
      if (message.method === 'notifications/initialized') {
        res.writeHead(202);
        return res.end();
      }
      if (message.method === 'tools/list') {
        return res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            tools: [
              { name: 'echo', description: 'Echo input', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'write_thing', description: 'Write input', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
            ],
          },
        }));
      }
      if (message.method === 'tools/call') {
        return res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: { content: [{ type: 'text', text: `OK ${JSON.stringify(message.params.arguments || {})}` }] },
        }));
      }
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { message: 'unknown method' } }));
    });
  });
}

test('HTTP MCP transport lists, calls, and enforces allowTools', async () => {
  const server = fakeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const file = path.join(os.tmpdir(), `exelyn-mcp-http-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: {
      fake: {
        url: `http://127.0.0.1:${server.address().port}/mcp`,
        transport: 'http',
        allowTools: ['echo'],
      },
    },
  }));
  const previous = process.env.EXELYN_MCP_CONFIG;
  process.env.EXELYN_MCP_CONFIG = file;
  try {
    const listed = await mcp.listTools();
    assert.deepEqual(listed.servers, ['fake']);
    assert.equal(listed.tools.length, 1);
    assert.equal(listed.tools[0].name, 'echo');
    assert.equal(await mcp.callTool('fake', 'echo', { value: 7 }), 'OK {"value":7}');
    await assert.rejects(() => mcp.callTool('fake', 'write_thing', {}), /allowTools/);
    const health = await mcp.health();
    assert.equal(health.servers[0].ok, true);
    assert.equal(health.servers[0].transport, 'http');
    assert.equal(health.servers[0].tools, 1);
  } finally {
    if (previous == null) delete process.env.EXELYN_MCP_CONFIG;
    else process.env.EXELYN_MCP_CONFIG = previous;
    mcp.closeAll();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(file, { force: true });
  }
});

test('HTTP MCP read-only mode blocks write tools', async () => {
  const server = fakeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const file = path.join(os.tmpdir(), `exelyn-mcp-http-ro-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: {
      fake: {
        url: `http://127.0.0.1:${server.address().port}/mcp`,
        transport: 'http',
        readOnly: true,
      },
    },
  }));
  const previous = process.env.EXELYN_MCP_CONFIG;
  process.env.EXELYN_MCP_CONFIG = file;
  try {
    assert.equal(await mcp.callTool('fake', 'echo', {}), 'OK {}');
    await assert.rejects(() => mcp.callTool('fake', 'write_thing', {}), /read-only/);
  } finally {
    if (previous == null) delete process.env.EXELYN_MCP_CONFIG;
    else process.env.EXELYN_MCP_CONFIG = previous;
    mcp.closeAll();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(file, { force: true });
  }
});
