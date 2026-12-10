'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { usesCompletionTokens } = require('../provider/openai_compat');

test('reasoning models use max_completion_tokens', () => {
  for (const model of ['openai/gpt-oss-120b', 'gpt-oss-20b', 'o3', 'o3-mini', 'deepseek-r1']) {
    assert.equal(usesCompletionTokens(model), true, model);
  }
});

test('standard chat models keep max_tokens', () => {
  for (const model of ['gpt-4o-mini', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'meta/llama-3.3-70b-instruct']) {
    assert.equal(usesCompletionTokens(model), false, model);
  }
});
