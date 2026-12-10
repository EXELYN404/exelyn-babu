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
    await assert.rejects(() => router.call('halo'), /tidak dikenal/i);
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
      /Tidak ada provider dengan API key/
    );
  });
});

test('stream fails fast when no provider has an API key', async () => {
  await withoutProviderKeys(async () => {
    process.env.AI_PROVIDER = 'nvidia';
    await assert.rejects(
      () => router.stream('halo', {}, () => {}),
      /Tidak ada provider dengan API key/
    );
  });
});

test('resolveModel returns the provider default model', () => {
  assert.equal(router.resolveModel('nvidia', 'chatter'), 'meta/llama-3.3-70b-instruct');
});

test('resolveModel accepts exelyn-auto/free for NVIDIA only', () => {
  const previous = process.env.EXELYN_MODEL;
  process.env.EXELYN_MODEL = 'exelyn-auto/free';
  try {
    assert.equal(router.resolveModel('nvidia', 'chatter'), 'exelyn-auto/free');
    assert.equal(router.resolveModel('groq', 'chatter'), 'llama-3.3-70b-versatile');
    assert.ok(router.MODEL_CHOICES.nvidia.includes('exelyn-auto/free'));
  } finally {
    if (previous === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = previous;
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
