'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const auto = require('../provider/exelyn_auto');

test('exelyn-auto/free is recognized as a virtual model', () => {
  assert.equal(auto.isAutoModel('exelyn-auto/free'), true);
  assert.equal(auto.isAutoModel('EXELYN-AUTO/FREE'), true);
  assert.equal(auto.isAutoModel('meta/llama-3.3-70b-instruct'), false);
});

test('fallback chain preserves the requested priority order', () => {
  assert.deepEqual(
    auto.MODEL_CHAIN.slice(0, 4).map((entry) => entry.logical),
    [
      'nvidia/nemotron-3.5-lightning-30b',
      'deepseek-ai/deepseek-v4.1-flash',
      'meta/llama-3.1-8b-instruct',
      'moonshotai/kimi-k2.6',
    ]
  );
  assert.equal(auto.MODEL_CHAIN[0].thinking, false);
});

test('buildPayload forwards stream, tools, and tool_choice', () => {
  const payload = auto.buildPayload(
    { model: 'nvidia/nemotron-3.5-bolt-e4b' },
    'hi',
    {
      maxTokens: 42,
      temperature: 0.2,
      tools: [{ type: 'function', function: { name: 'ping' } }],
      toolChoice: 'auto',
    },
    true
  );
  assert.equal(payload.model, 'nvidia/nemotron-3.5-bolt-e4b');
  assert.equal(payload.stream, true);
  assert.equal(payload.max_tokens, 42);
  assert.equal(payload.tool_choice, 'auto');
  assert.equal(payload.tools.length, 1);
});

test('sequential fallback moves to the next model after an error', async () => {
  const seen = [];
  const result = await auto.run('test', {
    retryDelayMs: 0,
    request: async (entry) => {
      seen.push(entry.model);
      if (seen.length < 3) {
        const error = new Error('NVIDIA HTTP 503: queue penuh');
        error.statusCode = 503;
        throw error;
      }
      return {
        text: 'ok dari fallback',
        chunks: ['ok dari fallback'],
        toolCalls: [],
      };
    },
  });

  assert.deepEqual(seen, [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
    'poolside/laguna-xs-2.1',
  ]);
  assert.equal(result.text, 'ok dari fallback');
});

test('all-model failure returns a clean sanitized message', async () => {
  const previous = process.env.NVIDIA_API_KEY;
  process.env.NVIDIA_API_KEY = 'nvapi-test-secret-123456';
  try {
    await assert.rejects(
      () =>
        auto.run('test', {
          retryDelayMs: 0,
          request: async () => {
            throw new Error('upstream leaked nvapi-test-secret-123456');
          },
        }),
      (error) => {
        assert.match(error.message, /Semua model exelyn-auto\/free gagal/);
        assert.doesNotMatch(error.message, /nvapi-test-secret-123456/);
        assert.match(error.message, /\[REDACTED\]/);
        return true;
      }
    );
  } finally {
    if (previous === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previous;
  }
});

test('stream chunks are emitted only after the successful model', async () => {
  const chunks = [];
  await auto.run(
    'test',
    {
      retryDelayMs: 0,
      request: async (entry) => {
        if (entry.model === auto.MODEL_CHAIN[0].model) {
          throw new Error('timeout');
        }
        return {
          text: 'halo dunia',
          chunks: ['halo ', 'dunia'],
          toolCalls: [],
        };
      },
    },
    true,
    (chunk) => chunks.push(chunk)
  );
  assert.deepEqual(chunks, ['halo ', 'dunia']);
});

test('total timeout stops a stalled fallback chain', async () => {
  const started = Date.now();
  await assert.rejects(
    () =>
      auto.run('test', {
        totalTimeoutMs: 25,
        retryDelayMs: 0,
        request: () => new Promise(() => {}),
      }),
    /Semua model exelyn-auto\/free gagal.*timeout/i
  );
  assert.ok(Date.now() - started < 1000);
});
