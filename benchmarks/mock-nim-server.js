#!/usr/bin/env node
'use strict';

const http = require('http');

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function toolCall(id, name, args) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function reply(res, model, content, calls = []) {
  json(res, 200, {
    id: `mock-${Date.now()}`,
    model,
    choices: [{
      message: { role: 'assistant', content: content || null, tool_calls: calls },
      finish_reason: calls.length ? 'tool_calls' : 'stop',
    }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  });
}

function start(port = 0) {
  let sequence = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (req.url === '/v1/models') {
        json(res, 200, { data: [{ id: 'nvidia/nemotron-mock' }] });
        return;
      }
      if (req.url !== '/v1/chat/completions') {
        json(res, 404, { error: { message: 'not found' } });
        return;
      }
      let payload = {};
      try { payload = JSON.parse(raw || '{}'); } catch {}
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      const user = [...messages].reverse().find((message) => message.role === 'user');
      const text = String(user?.content || '').toLowerCase();
      const toolResults = messages.filter((message) => message.role === 'tool').length;
      const id = () => `mock-call-${++sequence}`;
      if (text.includes('readme.md')) {
        if (toolResults === 0) return reply(res, payload.model, null, [toolCall(id(), 'read_file', { path: 'README.md' })]);
        return reply(res, payload.model, 'Benchmark fixture');
      }
      if (text.includes('fix the bug') || text.includes('test.js fails')) {
        if (toolResults === 0) {
          return reply(res, payload.model, null, [
            toolCall(id(), 'read_file', { path: 'sum.js' }),
            toolCall(id(), 'read_file', { path: 'test.js' }),
          ]);
        }
        if (toolResults === 2) return reply(res, payload.model, null, [toolCall(id(), 'edit_file', { path: 'sum.js', old: 'return a - b;', new: 'return a + b;' })]);
        if (toolResults === 3) return reply(res, payload.model, null, [toolCall(id(), 'run_command', { command: 'npm test' })]);
        return reply(res, payload.model, 'sum tests passed');
      }
      if (text.includes('run npm test') || text.includes('run the test') || text.includes('report whether it passes')) {
        if (toolResults === 0) return reply(res, payload.model, null, [toolCall(id(), 'run_command', { command: 'npm test' })]);
        return reply(res, payload.model, 'sum tests passed');
      }
      return reply(res, payload.model, 'mock: tidak ada skenario untuk prompt ini');
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

if (require.main === module) {
  const portArg = process.argv.find((item) => item.startsWith('--port='));
  const port = Number(portArg ? portArg.split('=')[1] : process.env.MOCK_NIM_PORT || 18080);
  start(port).then(({ port: actual }) => {
    console.log(`Mock NIM listening on http://127.0.0.1:${actual}/v1`);
  });
}

module.exports = { start };
