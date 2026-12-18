#!/usr/bin/env node
'use strict';

const readline = require('readline');
const engine = require('./index');
const { createMcpHandler } = require('./mcp');
const { state } = require('./config');

async function remote(pathname, options = {}) {
  const res = await fetch(`http://${state.host}:${state.port}${pathname}`, {
    ...options,
    headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function remoteTool(name, args) {
  const response = await remote('/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (response.error) throw new Error(response.error.message);
  const content = response.result?.content?.[0]?.text || '{}';
  return JSON.parse(content);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    console.log([
      'EXELYN Screen & Live Engine',
      '',
      '  exelyn screen start            Start the local session server',
      '  exelyn screen status           Print runtime and session status',
      '  exelyn screen stop             Emergency stop and shutdown',
      '  exelyn screen mode <mode>      background | drive | guide | dry-run',
      '  exelyn screen run "<goal>"     Run one instruction',
      '  exelyn screen mcp              Serve MCP over stdio',
      '',
      `Session: ws://${state.host}:${state.port}${state.path}`,
      `Token  : ${state.tokenFile}`,
    ].join('\n'));
    return;
  }
  if (command === 'mcp') {
    const handler = createMcpHandler(engine);
    engine.current();
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    rl.on('line', async (line) => {
      if (!line.trim()) return;
      try {
        const response = await handler(JSON.parse(line));
        if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
      } catch (err) {
        process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } })}\n`);
      }
    });
    return;
  }
  if (command === 'start') {
    await engine.start();
    const status = await engine.status();
    if (!status.started) {
      console.error(status.lastError || 'Server layar gagal dimulai.');
      process.exitCode = 1;
      return;
    }
    console.log(`EXELYN screen listening on ${status.url}`);
    console.log(`MCP endpoint ${status.mcp}`);
    console.log(`Token file ${state.tokenFile}`);
    const shutdown = async () => { await engine.stop(); process.exit(0); };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    setInterval(() => {}, 1 << 30);
    return;
  }
  if (command === 'status') {
    const local = await engine.status();
    if (local.started) {
      console.log(JSON.stringify(local, null, 2));
      return;
    }
    try {
      console.log(JSON.stringify(await remote('/v1/status'), null, 2));
    } catch {
      console.log(JSON.stringify(local, null, 2));
    }
    return;
  }
  if (command === 'stop') {
    console.log(JSON.stringify(await engine.stop(), null, 2));
    return;
  }
  if (command === 'mode') {
    const mode = rest[0];
    const local = await engine.status();
    if (local.started) {
      console.log(JSON.stringify(engine.setMode(mode), null, 2));
      return;
    }
    try {
      console.log(JSON.stringify(await remoteTool('exelyn_screen_mode', { mode }), null, 2));
    } catch (err) {
      console.error(`Server layar tidak berjalan: ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'run') {
    const text = rest.join(' ').trim();
    if (!text) { console.error('Perintah kosong.'); process.exitCode = 1; return; }
    const started = await engine.start();
    if (started.started) {
      console.log(JSON.stringify(await engine.run(text), null, 2));
      return;
    }
    try {
      console.log(JSON.stringify(await remoteTool('exelyn_screen_run', { instruction: text }), null, 2));
    } catch (err) {
      console.error(`Server layar tidak berjalan: ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }
  console.error(`Perintah tidak dikenal: ${command}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
