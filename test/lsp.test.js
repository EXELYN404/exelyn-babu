'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const lsp = require('../agent/lsp');

function fakeLsp(dir) {
  const server = path.join(dir, 'lsp-server.js');
  fs.writeFileSync(server, `
let buffer = Buffer.alloc(0);
function send(message) {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  process.stdout.write('Content-Length: ' + Buffer.byteLength(body) + '\\r\\n\\r\\n' + body);
}
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    const end = buffer.indexOf('\\r\\n\\r\\n');
    if (end === -1) return;
    const header = buffer.slice(0, end).toString();
    const match = header.match(/Content-Length:\\s*(\\d+)/i);
    if (!match) { buffer = buffer.slice(end + 4); continue; }
    const length = Number(match[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.slice(end + 4, end + 4 + length).toString();
    buffer = buffer.slice(end + 4 + length);
    const message = JSON.parse(body);
    if (message.method === 'initialize') {
      send({ id: message.id, result: { capabilities: {} } });
    } else if (message.method === 'textDocument/didOpen') {
      send({ method: 'textDocument/publishDiagnostics', params: {
        uri: message.params.textDocument.uri,
        diagnostics: [{ severity: 1, message: 'fake type error', range: { start: { line: 1, character: 2 }, end: { line: 1, character: 3 } } }],
      } });
    } else if (message.id != null) {
      send({ id: message.id, result: null });
    }
  }
});
`);
  return server;
}

test('LSP diagnostics run automatically through a real stdio language server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-lsp-'));
  const file = path.join(dir, 'sample.ts');
  fs.writeFileSync(file, 'const x: string = 1;\n');
  const server = fakeLsp(dir);
  const previousCommand = process.env.EXELYN_LSP_TYPESCRIPT_COMMAND;
  const previousArgs = process.env.EXELYN_LSP_TYPESCRIPT_ARGS;
  process.env.EXELYN_LSP_TYPESCRIPT_COMMAND = process.execPath;
  process.env.EXELYN_LSP_TYPESCRIPT_ARGS = server;
  try {
    const result = await lsp.diagnoseFile(file, { workspace: dir });
    assert.equal(result.skipped, false);
    assert.equal(result.diagnostics[0].severity, 'error');
    assert.equal(result.diagnostics[0].line, 2);
    assert.match(result.diagnostics[0].message, /fake type error/);
  } finally {
    lsp.closeAll();
    if (previousCommand == null) delete process.env.EXELYN_LSP_TYPESCRIPT_COMMAND;
    else process.env.EXELYN_LSP_TYPESCRIPT_COMMAND = previousCommand;
    if (previousArgs == null) delete process.env.EXELYN_LSP_TYPESCRIPT_ARGS;
    else process.env.EXELYN_LSP_TYPESCRIPT_ARGS = previousArgs;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the agent loop runs LSP diagnostics after edits and blocks a bad final', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-lsp-loop-'));
  const server = fakeLsp(dir);
  const previousCommand = process.env.EXELYN_LSP_TYPESCRIPT_COMMAND;
  const previousArgs = process.env.EXELYN_LSP_TYPESCRIPT_ARGS;
  process.env.EXELYN_LSP_TYPESCRIPT_COMMAND = process.execPath;
  process.env.EXELYN_LSP_TYPESCRIPT_ARGS = server;
  const loop = require('../agent/modern_loop');
  let index = 0;
  const responses = [
    '{"action":"write_file","args":{"path":"bad.ts","content":"const x: string = 1;"}}',
    '{"action":"final","answer":"Selesai."}',
  ];
  try {
    const result = await loop.run('Buat bad.ts.', {
      workspace: dir,
      autoApprove: true,
      maxSteps: 2,
      callModel: async () => responses[Math.min(index++, responses.length - 1)],
    });
    assert.equal(result.blocked, true);
    assert.equal(result.diagnostics[0].severity, 'error');
    assert.match(result.diagnostics[0].message, /fake type error/);
  } finally {
    lsp.closeAll();
    if (previousCommand == null) delete process.env.EXELYN_LSP_TYPESCRIPT_COMMAND;
    else process.env.EXELYN_LSP_TYPESCRIPT_COMMAND = previousCommand;
    if (previousArgs == null) delete process.env.EXELYN_LSP_TYPESCRIPT_ARGS;
    else process.env.EXELYN_LSP_TYPESCRIPT_ARGS = previousArgs;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
