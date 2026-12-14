'use strict';

const readline = require('readline');

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'exelyn-babu', version: (() => {
  try { return require('../package.json').version; } catch { return '0.0.0'; }
})() };

const TOOLS = [
  {
    name: 'exelyn_run',
    description: 'Run an autonomous Exelyn task in a workspace. Returns the verified final answer or the blocker.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task or question for the agent.' },
        workspace: { type: 'string', description: 'Absolute or relative workspace path.' },
        approval: { type: 'string', enum: ['auto', 'manual', 'full'], description: 'Tool approval mode. Default auto.' },
        model: { type: 'string', description: 'Optional model override.' },
      },
      required: ['task'],
      additionalProperties: false,
    },
  },
  {
    name: 'exelyn_status',
    description: 'Read Exelyn version, tool count, and runtime metrics.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'exelyn_tools',
    description: 'List the Exelyn tools visible to the agent, with toolset and risk.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional text filter.' },
        limit: { type: 'number', description: 'Maximum tools to return. Default 80.' },
      },
      additionalProperties: false,
    },
  },
];

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text: String(text == null ? '' : text) }], ...(isError ? { isError: true } : {}) };
}

async function callTool(name, args = {}, options = {}) {
  if (name === 'exelyn_run') {
    const task = String(args.task || args.input || '').trim();
    if (!task) throw new Error('task is required.');
    const runner = options.runner || ((input, ctx) => require('../orchestrator').run(input, ctx));
    const result = await runner(task, {
      stream: false,
      workspace: args.workspace || options.workspace,
      model: args.model || options.model,
      approvalMode: args.approval || options.approvalMode || 'auto',
      autoApprove: (args.approval || options.approvalMode || 'auto') !== 'manual',
      fullAccess: (args.approval || options.approvalMode) === 'full',
    });
    return textResult(result?.output || result?.error || '', result?.success === false);
  }
  if (name === 'exelyn_status') {
    const tools = require('./modern_tools').allTools();
    let metrics = {};
    try { metrics = require('./metrics').snapshot({ limit: 5 }); } catch {}
    return textResult(JSON.stringify({ version: SERVER_INFO.version, tools: tools.length, metrics }, null, 2));
  }
  if (name === 'exelyn_tools') {
    const query = String(args.query || '').toLowerCase();
    const limit = Math.max(1, Math.min(500, Number(args.limit) || 80));
    const tools = require('./modern_tools').allTools()
      .filter((tool) => !query || `${tool.name} ${tool.description || ''} ${tool.toolset || ''}`.toLowerCase().includes(query))
      .slice(0, limit)
      .map((tool) => ({ name: tool.name, toolset: tool.toolset || 'core', risk: tool.risk || 'read', description: tool.description || '' }));
    return textResult(JSON.stringify(tools, null, 2));
  }
  throw new Error(`Unknown tool: ${name}`);
}

async function handleRpc(message, options = {}) {
  const id = message?.id ?? null;
  const method = String(message?.method || '');
  try {
    if (message?.jsonrpc !== '2.0' || !method) throw Object.assign(new Error('Invalid JSON-RPC request.'), { code: -32600 });
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false }, resources: {}, prompts: {} },
          serverInfo: SERVER_INFO,
          instructions: 'Use exelyn_run for autonomous repository work. Exelyn verifies changes before it returns.',
        },
      };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (method === 'tools/call') {
      const name = String(message?.params?.name || '');
      const args = message?.params?.arguments && typeof message.params.arguments === 'object' ? message.params.arguments : {};
      const result = await callTool(name, args, options);
      return { jsonrpc: '2.0', id, result };
    }
    if (method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: [] } };
    if (method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: [] } };
    if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
    throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: Number(err.code) || -32603, message: err.message || 'Internal error' },
    };
  }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > limit) {
        reject(new Error('Body too large.'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function handleHttp(req, res, options = {}) {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: 'MCP Streamable HTTP uses POST.' }));
  }
  let payload;
  try {
    payload = JSON.parse((await readBody(req)) || '{}');
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }));
  }
  const response = Array.isArray(payload)
    ? (await Promise.all(payload.map((item) => handleRpc(item, options)))).filter(Boolean)
    : await handleRpc(payload, options);
  if (response == null) {
    res.writeHead(202, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end();
  }
  const body = JSON.stringify(response);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function startStdio(options = {}) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
      return;
    }
    const response = await handleRpc(message, options);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });
  return rl;
}

if (require.main === module) {
  startStdio();
  process.stderr.write(`Exelyn MCP server ready on stdio (${SERVER_INFO.version})\n`);
}

module.exports = { PROTOCOL_VERSION, SERVER_INFO, TOOLS, callTool, handleRpc, handleHttp, startStdio };
