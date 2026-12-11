'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

test('Ollama provider forwards think and num_predict controls', async () => {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      bodies.push(JSON.parse(raw));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { content: 'ok', tool_calls: [] }, eval_count: 1 }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const env = {
    OLLAMA_HOST: process.env.OLLAMA_HOST,
    OLLAMA_PORT: process.env.OLLAMA_PORT,
    OLLAMA_THINK: process.env.OLLAMA_THINK,
    OLLAMA_NUM_PREDICT: process.env.OLLAMA_NUM_PREDICT,
    OLLAMA_NUM_CTX: process.env.OLLAMA_NUM_CTX,
  };
  const providerPath = require.resolve('../provider/ollama');
  const previous = require.cache[providerPath];
  try {
    process.env.OLLAMA_HOST = '127.0.0.1';
    process.env.OLLAMA_PORT = String(port);
    process.env.OLLAMA_THINK = '0';
    process.env.OLLAMA_NUM_PREDICT = '512';
    process.env.OLLAMA_NUM_CTX = '2048';
    delete require.cache[providerPath];
    const ollama = require('../provider/ollama');
    const result = await ollama.chat([{ role: 'user', content: 'halo' }], {
      model: 'qwen3:14b',
      maxTokens: 1800,
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
    });
    assert.equal(result.content, 'ok');
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].think, false);
    assert.equal(bodies[0].options.num_predict, 512);
    assert.equal(bodies[0].options.num_ctx, 2048);
    assert.equal(bodies[0].tools.length, 1);
  } finally {
    for (const [key, value] of Object.entries(env)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
    if (previous) require.cache[providerPath] = previous;
    else delete require.cache[providerPath];
    await new Promise((resolve) => server.close(resolve));
  }
});
