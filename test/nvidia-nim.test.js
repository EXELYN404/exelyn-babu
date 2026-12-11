'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const os = require('os');
const path = require('path');

const endpoint = require('../provider/nvidia_endpoint');

function withEnv(values, fn) {
  const saved = {};
  for (const key of Object.keys(values)) {
    saved[key] = process.env[key];
    if (values[key] == null) delete process.env[key];
    else process.env[key] = values[key];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const key of Object.keys(values)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
}



test('a hung NIM stream does not multiply the first-token timeout across models', async () => {
  let requests = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    requests += 1;
    req.on('data', () => {});
    // Keep the request open; the client must abort after its first-token budget.
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await withEnv({
      NIM_BASE_URL: `http://127.0.0.1:${port}/v1`,
      NIM_API_KEY: 'test-key',
      NVIDIA_API_KEY: null,
      EXELYN_FIRST_TOKEN_TIMEOUT_MS: '60',
    }, async () => {
      const nvidia = require('../provider/nvidia');
      await assert.rejects(nvidia.chatStream([{ role: 'user', content: 'halo' }], { timeoutMs: 5000 }, () => {}));
      assert.equal(requests, 1);
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('provider key lookup accepts NIM_API_KEY as an NVIDIA alias', () => withEnv({
  NIM_API_KEY: 'nim-alias-key',
  NVIDIA_API_KEY: null,
  EXELYN_PROVIDER_VAULT: path.join(os.tmpdir(), `exelyn-vault-${process.pid}.json`),
}, async () => {
  delete require.cache[require.resolve('../provider/vault')];
  const vault = require('../provider/vault');
  assert.equal(vault.getKey('nvidia'), 'nim-alias-key');
}));

test('NIM endpoint normalizes base URLs and strips resource suffixes', () => {
  assert.equal(endpoint.cleanBase('http://localhost:8000'), 'http://localhost:8000/v1');
  assert.equal(endpoint.cleanBase('http://localhost:8000/v1/'), 'http://localhost:8000/v1');
  assert.equal(endpoint.cleanBase('https://nim.example/v1/chat/completions'), 'https://nim.example/v1');
  assert.equal(endpoint.cleanBase('https://nim.example/v1/models'), 'https://nim.example/v1');
});

test('NIM endpoint resolves chat, models, auth and local detection', () => withEnv({
  NIM_BASE_URL: 'http://127.0.0.1:8000/v1',
  NIM_API_KEY: 'local-key',
  NVIDIA_API_KEY: null,
}, async () => {
  assert.equal(endpoint.baseUrl(), 'http://127.0.0.1:8000/v1');
  assert.equal(endpoint.chat().url, 'http://127.0.0.1:8000/v1/chat/completions');
  assert.equal(endpoint.models().url, 'http://127.0.0.1:8000/v1/models');
  assert.equal(endpoint.isLocal(), true);
  assert.equal(endpoint.headers()['Content-Type'], 'application/json');
  assert.equal(endpoint.headers().Authorization, 'Bearer local-key');
}));

test('NVIDIA provider speaks OpenAI-compatible HTTP to a local NIM', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = body ? JSON.parse(body) : {};
      seen.push({ url: req.url, auth: req.headers.authorization, payload });
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'nvidia/nemotron-test' }] }));
        return;
      }
      if (payload.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'halo' } }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: payload.model,
        choices: [{ message: { content: 'ok', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] }, finish_reason: 'stop' }],
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await withEnv({
      NIM_BASE_URL: `http://127.0.0.1:${port}/v1`,
      NIM_API_KEY: 'test-key',
      NVIDIA_API_KEY: null,
    }, async () => {
      const nvidia = require('../provider/nvidia');
      const catalog = require('../provider/catalog');
      const chat = await nvidia.chat([{ role: 'user', content: 'halo' }]);
      assert.equal(chat.content, 'ok');
      assert.equal(chat.tool_calls[0].function.name, 'read_file');

      let streamed = '';
      const streamedText = await nvidia.stream('halo', {}, (token) => { streamed += token; });
      assert.equal(streamedText, 'halo');
      assert.equal(streamed, 'halo');

      let chatStreamed = '';
      const response = await nvidia.chatStream([{ role: 'user', content: 'halo' }], {}, (token) => { chatStreamed += token; });
      assert.equal(response.content, 'halo');
      assert.equal(chatStreamed, 'halo');

      const models = await catalog.fetchModels('nvidia', 'test-key', { refresh: true });
      assert.equal(models[0].id, 'nvidia/nemotron-test');
      assert.equal(seen.every((item) => item.auth === 'Bearer test-key'), true);
      assert.equal(seen.some((item) => item.url === '/v1/chat/completions'), true);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
