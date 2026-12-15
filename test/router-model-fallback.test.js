'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const router = require('../provider/router');

function withGroq(fn) {
  const previousProvider = process.env.AI_PROVIDER;
  const previousGroq = process.env.GROQ_API_KEY;
  const previousNvidia = process.env.NVIDIA_API_KEY;
  const previousRetries = process.env.EXELYN_PROVIDER_RETRIES;
  const previousModel = process.env.EXELYN_MODEL;
  const previousDefault = process.env.MODEL_DEFAULT;
  process.env.AI_PROVIDER = 'groq';
  process.env.EXELYN_PROVIDER_RETRIES = '1';
  process.env.GROQ_API_KEY = 'test-groq-key';
  delete process.env.NVIDIA_API_KEY;
  delete process.env.EXELYN_MODEL;
  delete process.env.MODEL_DEFAULT;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (previousProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = previousProvider;
      if (previousGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = previousGroq;
      if (previousNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = previousNvidia;
      if (previousRetries === undefined) delete process.env.EXELYN_PROVIDER_RETRIES;
      else process.env.EXELYN_PROVIDER_RETRIES = previousRetries;
      if (previousModel === undefined) delete process.env.EXELYN_MODEL;
      else process.env.EXELYN_MODEL = previousModel;
      if (previousDefault === undefined) delete process.env.MODEL_DEFAULT;
      else process.env.MODEL_DEFAULT = previousDefault;
    });
}

function withNvidia(fn) {
  const previousProvider = process.env.AI_PROVIDER;
  const previousModel = process.env.EXELYN_MODEL;
  const previousNvidia = process.env.NVIDIA_API_KEY;
  const previousGroq = process.env.GROQ_API_KEY;
  const previousRetries = process.env.EXELYN_PROVIDER_RETRIES;
  const previousDefault = process.env.MODEL_DEFAULT;
  process.env.AI_PROVIDER = 'nvidia';
  process.env.EXELYN_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
  delete process.env.MODEL_DEFAULT;
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  process.env.EXELYN_PROVIDER_RETRIES = '3';
  delete process.env.GROQ_API_KEY;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (previousProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = previousProvider;
      if (previousModel === undefined) delete process.env.EXELYN_MODEL;
      else process.env.EXELYN_MODEL = previousModel;
      if (previousNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = previousNvidia;
      if (previousGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = previousGroq;
      if (previousRetries === undefined) delete process.env.EXELYN_PROVIDER_RETRIES;
      else process.env.EXELYN_PROVIDER_RETRIES = previousRetries;
      if (previousDefault === undefined) delete process.env.MODEL_DEFAULT;
      else process.env.MODEL_DEFAULT = previousDefault;
    });
}

test('router.call tries the next model in the same provider', () => withGroq(async () => {
  const groq = require('../provider/groq');
  const original = groq.call;
  const models = [];
  groq.call = async (prompt, options) => {
    models.push(options.model);
    if (models.length === 1) throw new Error('HTTP 400: model unsupported');
    return 'ok';
  };
  try {
    assert.equal(await router.call('model fallback call test'), 'ok');
    assert.deepEqual(models, ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']);
  } finally {
    groq.call = original;
  }
}));

test('router.chatStream tries the next model in the same provider', () => withGroq(async () => {
  const groq = require('../provider/groq');
  const original = groq.chatStream;
  const models = [];
  groq.chatStream = async (messages, options) => {
    models.push(options.model);
    if (models.length === 1) throw new Error('Respons stream kosong');
    return { content: 'ok', tool_calls: [], message: { content: 'ok' } };
  };
  try {
    const result = await router.chatStream([{ role: 'user', content: 'model fallback stream test' }], {}, () => {}, () => {});
    assert.equal(result.content, 'ok');
    assert.deepEqual(models, ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']);
  } finally {
    groq.chatStream = original;
  }
}));

test('router.chatStream falls through a slow model to the next model', () => withGroq(async () => {
  const groq = require('../provider/groq');
  const original = groq.chatStream;
  const models = [];
  groq.chatStream = async (messages, options) => {
    models.push(options.model);
    if (models.length === 1) throw new Error('Stream first token timeout (12s)');
    return { content: 'cepat', tool_calls: [], message: { content: 'cepat' } };
  };
  try {
    const result = await router.chatStream([{ role: 'user', content: 'stream timeout fallback' }], {}, () => {}, () => {});
    assert.equal(result.content, 'cepat');
    assert.deepEqual(models, ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']);
  } finally {
    groq.chatStream = original;
  }
}));

test('router.call prefers a fast model for small tasks when the configured model is slow', async () => {
  const previousProvider = process.env.AI_PROVIDER;
  const previousModel = process.env.EXELYN_MODEL;
  const previousDefault = process.env.MODEL_DEFAULT;
  const previousKey = process.env.NVIDIA_API_KEY;
  process.env.AI_PROVIDER = 'nvidia';
  process.env.EXELYN_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
  delete process.env.MODEL_DEFAULT;
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  const nvidia = require('../provider/nvidia');
  const original = nvidia.call;
  const models = [];
  nvidia.call = async (prompt, options) => {
    models.push(options.model);
    return 'cepat';
  };
  try {
    assert.equal(await router.call('buat landing page', { fast: true }), 'cepat');
    assert.equal(models[0], 'nvidia/nemotron-3.5-lightning-30b-a3b');
  } finally {
    nvidia.call = original;
    if (previousProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previousProvider;
    if (previousModel === undefined) delete process.env.EXELYN_MODEL;
    else process.env.EXELYN_MODEL = previousModel;
    if (previousDefault === undefined) delete process.env.MODEL_DEFAULT;
    else process.env.MODEL_DEFAULT = previousDefault;
    if (previousKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previousKey;
  }
});

test('router.chatStream falls through a first-token timeout to a faster model without retrying', () => withNvidia(async () => {
  const nvidia = require('../provider/nvidia');
  const original = nvidia.chatStream;
  const models = [];
  nvidia.chatStream = async (messages, options) => {
    models.push(options.model);
    if (/ultra|550b/i.test(options.model)) throw new Error('Stream first token timeout (12s)');
    return { content: 'cepat', tool_calls: [], message: { content: 'cepat' } };
  };
  try {
    const result = await router.chatStream([{ role: 'user', content: 'nvidia slow model fallback test' }], {}, () => {}, () => {});
    assert.equal(result.content, 'cepat');
    assert.deepEqual(models, [
      'nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
    ]);
  } finally {
    nvidia.chatStream = original;
  }
}));
