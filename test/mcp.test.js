'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mcp = require('../agent/mcp');

function tempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-mcp-'));
  const server = path.join(dir, 'server.js');
  fs.writeFileSync(server, `
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\\n')) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.id == null) continue;
    let result = {};
    if (message.method === 'initialize') {
      result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1.0.0' } };
    } else if (message.method === 'tools/list') {
      result = { tools: [{ name: 'echo', description: 'Echo input', inputSchema: { type: 'object' } }] };
    } else if (message.method === 'tools/call') {
      result = { content: [{ type: 'text', text: JSON.stringify(message.params.arguments || {}) }] };
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
  }
});
`);
  const config = path.join(dir, 'mcp.json');
  fs.writeFileSync(config, JSON.stringify({
    mcpServers: { fake: { command: process.execPath, args: [server] } },
  }));
  return { dir, config };
}

test('MCP client lists and calls a stdio tool', async () => {
  const { dir, config } = tempServer();
  const previous = process.env.EXELYN_MCP_CONFIG;
  process.env.EXELYN_MCP_CONFIG = config;
  try {
    const listing = await mcp.listTools();
    assert.equal(listing.missing, false);
    assert.deepEqual(listing.servers, ['fake']);
    assert.equal(listing.tools[0].server, 'fake');
    assert.equal(listing.tools[0].name, 'echo');
    const output = await mcp.callTool('fake', 'echo', { value: 42 });
    assert.match(output, /"value":42/);
  } finally {
    mcp.closeAll();
    if (previous == null) delete process.env.EXELYN_MCP_CONFIG;
    else process.env.EXELYN_MCP_CONFIG = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP reports a missing config instead of spawning anything', async () => {
  const previous = process.env.EXELYN_MCP_CONFIG;
  process.env.EXELYN_MCP_CONFIG = path.join(os.tmpdir(), 'exelyn-no-mcp-config.json');
  try {
    const listing = await mcp.listTools();
    assert.equal(listing.missing, true);
    assert.deepEqual(listing.tools, []);
  } finally {
    if (previous == null) delete process.env.EXELYN_MCP_CONFIG;
    else process.env.EXELYN_MCP_CONFIG = previous;
  }
});
