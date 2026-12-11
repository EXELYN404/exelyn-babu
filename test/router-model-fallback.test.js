'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const router = require('../provider/router');

function withGroq(fn) {
  const previousProvider = process.env.AI_PROVIDER;
  const previousGroq = process.env.GROQ_API_KEY;
  const previousNvidia = process.env.NVIDIA_API_KEY;
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq-key';
  delete process.env.NVIDIA_API_KEY;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (previousProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = previousProvider;
      if (previousGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = previousGroq;
      if (previousNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = previousNvidia;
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
