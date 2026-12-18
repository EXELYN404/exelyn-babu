'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nvidia = require('../provider/nvidia');
const registry = require('../provider/registry');

const hasKey = Boolean(String(process.env.NVIDIA_API_KEY || process.env.NIM_API_KEY || '').trim());
const live = hasKey ? test : test.skip;

test('nvidia registry points at the hosted NIM endpoint', () => {
  const provider = registry.get('nvidia');
  assert.equal(provider.keyEnv, 'NVIDIA_API_KEY');
  assert.equal(registry.defaults().nvidia, 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.match(registry.chatUrl('nvidia'), /integrate\.api\.nvidia\.com\/v1\/chat\/completions/);
});

live('nvidia provider answers a live prompt with the configured key', { timeout: 60000 }, async () => {
  const result = await nvidia.chat(
    [{ role: 'user', content: 'Reply with exactly the word OK and nothing else.' }],
    { model: registry.defaults().nvidia, maxTokens: 32, temperature: 0 }
  );
  assert.ok(result.content && result.content.trim().length > 0);
  assert.match(String(result.model), /nemotron|nvidia/i);
});
