'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../provider/router');

const PROVIDER_KEYS = [
  'NVIDIA_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
];

function withoutProviderKeys(fn) {
  const saved = {};
  for (const key of PROVIDER_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  const previousProvider = process.env.AI_PROVIDER;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of PROVIDER_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      if (previousProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = previousProvider;
    });
}

test('unknown providers are rejected before any request', async () => {
  const previous = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = 'tidak-ada';
  try {
    await assert.rejects(() => router.call('halo'), /unknown/i);
  } finally {
    if (previous === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous;
  }
});

test('call fails fast when no provider has an API key', async () => {
  await withoutProviderKeys(async () => {
    process.env.AI_PROVIDER = 'nvidia';
    await assert.rejects(
      () => router.call('halo'),
      /No provider with API key/
    );
  });
});

test('stream fails fast when no provider has an API key', async () => {
  await withoutProviderKeys(async () => {
    process.env.AI_PROVIDER = 'nvidia';
    await assert.rejects(
      () => router.stream('halo', {}, () => {}),
      /No provider with API key/
    );
  });
});

test('resolveModel returns the provider default model', () => {
  const previousModel = process.env.EXELYN_MODEL;
  const previousDefault = process.env.MODEL_DEFAULT;
  delete process.env.EXELYN_MODEL;
  delete process.env.MODEL_DEFAULT;
  try {
    assert.equal(router.resolveModel('nvidia', 'chatter'), 'nvidia/nemotron-3.5-lightning-30b-a3b');
  } finally {
    if (previousModel === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = previousModel;
    if (previousDefault === undefined) delete process.env.MODEL_DEFAULT;
    else process.env.MODEL_DEFAULT = previousDefault;
  }
});

test('the removed exelyn-auto alias falls back to the provider default', () => {
  const previous = process.env.EXELYN_MODEL;
  process.env.EXELYN_MODEL = 'exelyn-auto/free';
  try {
    assert.equal(router.resolveModel('nvidia', 'chatter'), 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal(router.resolveModel('groq', 'chatter'), 'llama-3.3-70b-versatile');
    assert.ok(!router.MODEL_CHOICES.nvidia.includes('exelyn-auto/free'));
  } finally {
    if (previous === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = previous;
  }
});
test('removed alias is ignored even when passed explicitly', async () => {
  const prevProvider = process.env.AI_PROVIDER;
  const prevKey = process.env.NVIDIA_API_KEY;
  const prevDefault = process.env.MODEL_DEFAULT;
  const prevModel = process.env.EXELYN_MODEL;
  process.env.AI_PROVIDER = 'nvidia';
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  delete process.env.MODEL_DEFAULT;
  delete process.env.EXELYN_MODEL;
  const nvidia = require('../provider/nvidia');
  const original = nvidia.chat;
  let seen = null;
  nvidia.chat = async (messages, options) => {
    seen = options.model;
    return { content: 'ok', tool_calls: [] };
  };
  try {
    await router.chat([{ role: 'user', content: 'hi' }], { provider: 'nvidia', model: 'exelyn-auto/free' });
    assert.equal(seen, 'nvidia/nemotron-3.5-lightning-30b-a3b');
  } finally {
    nvidia.chat = original;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
    if (prevKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = prevKey;
    if (prevDefault === undefined) delete process.env.MODEL_DEFAULT;
    else process.env.MODEL_DEFAULT = prevDefault;
    if (prevModel === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = prevModel;
  }
});

test('fallback providers do not receive the active provider model id', () => {
  const prevModel = process.env.EXELYN_MODEL;
  const prevProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = 'openrouter';
  process.env.EXELYN_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
  try {
    assert.equal(router.resolveModel('openrouter', 'chatter'), 'nvidia/nemotron-3-ultra-550b-a55b:free');
    assert.equal(router.resolveModel('groq', 'chatter'), 'llama-3.3-70b-versatile');
  } finally {
    if (prevModel === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = prevModel;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
  }
});

test('call reports every provider failure, not only the last fallback', async () => {
  const prevProvider = process.env.AI_PROVIDER;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevNvidia = process.env.NVIDIA_API_KEY;
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  const groq = require('../provider/groq');
  const nvidia = require('../provider/nvidia');
  const originalGroq = groq.call;
  const originalNvidia = nvidia.call;
  groq.call = async () => { throw new Error('HTTP 429: rate limit exceeded'); };
  nvidia.call = async () => { throw new Error('NVIDIA HTTP 401: unauthorized'); };
  try {
    await assert.rejects(
      () => router.call('halo'),
      (err) => {
        assert.match(err.message, /groq: HTTP 429: rate limit exceeded/);
        assert.match(err.message, /nvidia: NVIDIA HTTP 401: unauthorized/);
        return true;
      }
    );
  } finally {
    groq.call = originalGroq;
    nvidia.call = originalNvidia;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevNvidia === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = prevNvidia;
  }
});

test('native chat reports every provider failure', async () => {
  const prevProvider = process.env.AI_PROVIDER;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevNvidia = process.env.NVIDIA_API_KEY;
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  const groq = require('../provider/groq');
  const nvidia = require('../provider/nvidia');
  const originalGroq = groq.chat;
  const originalNvidia = nvidia.chat;
  groq.chat = async () => { throw new Error('HTTP 400: tools unsupported'); };
  nvidia.chat = async () => { throw new Error('NVIDIA: timeout (60s)'); };
  try {
    await assert.rejects(
      () => router.chat([{ role: 'user', content: 'halo' }]),
      (err) => {
        assert.match(err.message, /All native providers failed/);
        assert.match(err.message, /groq: HTTP 400: tools unsupported/);
        assert.match(err.message, /nvidia: NVIDIA: timeout \(60s\)/);
        assert.equal(err.code, 'PROVIDER_FAILED');
        return true;
      }
    );
  } finally {
    groq.chat = originalGroq;
    nvidia.chat = originalNvidia;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevNvidia === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = prevNvidia;
  }
});

test('call abandons a hung provider at the per-request deadline', async () => {
  const prevProvider = process.env.AI_PROVIDER;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevNvidia = process.env.NVIDIA_API_KEY;
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  const groq = require('../provider/groq');
  const nvidia = require('../provider/nvidia');
  const originalGroq = groq.call;
  const originalNvidia = nvidia.call;
  groq.call = () => new Promise((resolve) => setTimeout(() => resolve('terlambat'), 500));
  nvidia.call = async () => 'nvidia-ok';
  try {
    const started = Date.now();
    const result = await router.call('halo', { timeoutMs: 30, deadlineMs: 5000 });
    assert.equal(result, 'nvidia-ok');
    assert.ok(Date.now() - started < 400, 'fallback harus cepat');
  } finally {
    groq.call = originalGroq;
    nvidia.call = originalNvidia;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevNvidia === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = prevNvidia;
  }
});
