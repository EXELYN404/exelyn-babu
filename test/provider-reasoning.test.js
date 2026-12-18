'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const { contentOf, reasoningOf, looksLikeThinking, createThinkingGuard } = require('../provider/reasoning');
const { chatStream } = require('../provider/chat_stream');

const LEAK = "Here's a thinking process:Analyze User Request:Role: EXELYN, personal assistantTask: Write a short proactive greeting"
  + 'Identify Key Elements: Proactive offer to help, warm tone, Indonesian language. Drafting Options (mental): "Halo! Ada yang bisa saya bantu hari ini?" '
  + 'Check constraints: max 1 sentence, warm tone, Indonesian, no markdown. Final decision: "Halo! Saya EXELYN, siap membantu apa saja yang Anda butuhkan."';

function withServer(handler, fn) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', async () => {
      const { port } = server.address();
      try {
        resolve(await fn(port));
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

function sse(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

test('looksLikeThinking catches a leaked scratchpad but not a normal answer', () => {
  assert.equal(looksLikeThinking(LEAK), true);
  assert.equal(looksLikeThinking('Halo! Saya EXELYN, siap membantu apa saja yang Anda butuhkan.'), false);
  assert.equal(looksLikeThinking('Model 3D siap: teapot. Ukuran 180 x 120 x 150 mm · 7 bagian.'), false);
});

test('content and reasoning are read from separate fields', () => {
  assert.equal(contentOf({ content: 'jawaban', reasoning_content: 'berpikir' }), 'jawaban');
  assert.equal(contentOf({ content: null, reasoning_content: 'berpikir' }), '');
  assert.equal(contentOf({ content: [{ text: 'a' }, 'b'] }), 'ab');
  assert.equal(reasoningOf({ reasoning_content: 'berpikir' }), 'berpikir');
  assert.equal(reasoningOf({ reasoning: 'pikir' }), 'pikir');
  assert.equal(reasoningOf({ content: 'jawaban' }), '');
});

test('thinking guard never forwards a scratchpad and flushes a short answer', () => {
  const leaked = [];
  const guard = createThinkingGuard((delta) => leaked.push(delta));
  guard.push(LEAK);
  assert.equal(guard.blocked, true);
  assert.equal(guard.flush(), false);
  assert.deepEqual(leaked, []);

  const answer = [];
  const ok = createThinkingGuard((delta) => answer.push(delta));
  ok.push('Halo! ');
  ok.push('Ada yang bisa saya bantu?');
  assert.equal(ok.flush(), true);
  assert.equal(answer.join(''), 'Halo! Ada yang bisa saya bantu?');
});

test('stream rejects a reasoning-only response so the router can retry', async () => {
  await withServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(sse({ choices: [{ delta: { content: LEAK }, finish_reason: null }] }));
    res.write(sse({ choices: [{ delta: {}, finish_reason: 'length' }] }));
    res.end('data: [DONE]\n\n');
  }, async (port) => {
    const tokens = [];
    await assert.rejects(
      chatStream({
        hostname: '127.0.0.1',
        port,
        path: '/v1/chat/completions',
        protocol: 'http:',
        payload: { model: 'test', messages: [{ role: 'user', content: 'halo' }] },
        onDelta: (delta) => tokens.push(delta),
        timeoutMs: 5000,
      }),
      (error) => error.code === 'REASONING_ONLY'
    );
    assert.deepEqual(tokens, []);
  });
});

test('stream still returns a normal answer', async () => {
  await withServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(sse({ choices: [{ delta: { content: 'Halo! ' } }] }));
    res.write(sse({ choices: [{ delta: { content: 'Ada yang bisa saya bantu?' }, finish_reason: 'stop' }] }));
    res.end('data: [DONE]\n\n');
  }, async (port) => {
    const tokens = [];
    const result = await chatStream({
      hostname: '127.0.0.1',
      port,
      path: '/v1/chat/completions',
      protocol: 'http:',
      payload: { model: 'test', messages: [{ role: 'user', content: 'halo' }] },
      onDelta: (delta) => tokens.push(delta),
      timeoutMs: 5000,
    });
    assert.equal(result.content, 'Halo! Ada yang bisa saya bantu?');
    assert.equal(tokens.join(''), 'Halo! Ada yang bisa saya bantu?');
  });
});

test('nvidia chat treats a reasoning-only message as a failed attempt', async () => {
  const previousBase = process.env.NIM_BASE_URL;
  const previousKey = process.env.NIM_API_KEY;
  try {
    await withServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        model: 'test',
        choices: [{ message: { content: null, reasoning_content: LEAK }, finish_reason: 'length' }],
      }));
    }, async (port) => {
      process.env.NIM_BASE_URL = `http://127.0.0.1:${port}/v1`;
      process.env.NIM_API_KEY = 'test-key';
      const nvidia = require('../provider/nvidia');
      await assert.rejects(
        nvidia.chat([{ role: 'user', content: 'halo' }], { model: 'test', maxTokens: 64 }),
        (error) => error.code === 'REASONING_ONLY'
      );
    });

    await withServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        model: 'test',
        choices: [{ message: { content: 'Jawaban singkat.' }, finish_reason: 'stop' }],
      }));
    }, async (port) => {
      process.env.NIM_BASE_URL = `http://127.0.0.1:${port}/v1`;
      const nvidia = require('../provider/nvidia');
      const result = await nvidia.chat([{ role: 'user', content: 'halo' }], { model: 'test', maxTokens: 64 });
      assert.equal(result.content, 'Jawaban singkat.');
    });
  } finally {
    if (previousBase === undefined) delete process.env.NIM_BASE_URL;
    else process.env.NIM_BASE_URL = previousBase;
    if (previousKey === undefined) delete process.env.NIM_API_KEY;
    else process.env.NIM_API_KEY = previousKey;
  }
});
