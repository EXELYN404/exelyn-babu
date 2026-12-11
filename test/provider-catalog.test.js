'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../provider/catalog');

test('OpenRouter models are marked free and tool-capable from catalog metadata', () => {
  const free = catalog.normalizeOpenRouter({
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron Ultra',
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['tools', 'temperature'],
    context_length: 1000000,
  });
  assert.equal(free.free, true);
  assert.equal(free.tools, true);
  assert.equal(free.context, 1000000);

  const paid = catalog.normalizeOpenRouter({
    id: 'anthropic/claude-sonnet-4.5',
    pricing: { prompt: '0.000003', completion: '0.000015' },
    supported_parameters: ['tools'],
  });
  assert.equal(paid.free, false);
  assert.equal(paid.tools, true);

  const noTools = catalog.normalizeOpenRouter({
    id: 'meta/llama-3.1-8b-instruct:free',
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['temperature'],
  });
  assert.equal(noTools.free, true);
  assert.equal(noTools.tools, false);
});

test('Groq models are treated as free-tier and tool-capable', () => {
  const model = catalog.normalizeGroq({ id: 'llama-3.3-70b-versatile', context_window: 131072 });
  assert.equal(model.id, 'llama-3.3-70b-versatile');
  assert.equal(model.free, true);
  assert.equal(model.tools, true);
  assert.equal(model.context, 131072);
});

test('catalog sorting puts free tool models first', () => {
  const sorted = catalog.sortModels([
    { id: 'paid-no-tools', free: false, tools: false, context: 200000, active: true },
    { id: 'paid-tools', free: false, tools: true, context: 200000, active: true },
    { id: 'free-no-tools', free: true, tools: false, context: 200000, active: true },
    { id: 'free-tools-small', free: true, tools: true, context: 8000, active: true },
    { id: 'free-tools-large', free: true, tools: true, context: 1000000, active: true },
  ]);
  assert.deepEqual(sorted.map((model) => model.id), [
    'free-tools-large',
    'free-tools-small',
    'free-no-tools',
    'paid-tools',
    'paid-no-tools',
  ]);
});

test('free model detection covers OpenRouter aliases and ignores removed auto ids', () => {
  assert.equal(catalog.isFreeModelId('exelyn-auto/free'), false);
  assert.equal(catalog.isFreeModelId('openrouter/free'), true);
  assert.equal(catalog.isFreeModelId('nvidia/nemotron-3-ultra-550b-a55b:free'), true);
  assert.equal(catalog.isFreeModelId('gpt-4o-mini'), false);
});

test('model capability lookup reports tools and context', () => {
  const models = catalog.sortModels([
    catalog.normalizeOpenRouter({
      id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      pricing: { prompt: '0', completion: '0' },
      supported_parameters: ['tools'],
      context_length: 1000000,
    }),
  ]);
  assert.deepEqual(catalog.modelCapability(models, 'nvidia/nemotron-3-ultra-550b-a55b:free'), {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    free: true,
    tools: true,
    context: 1000000,
  });
  assert.equal(catalog.modelCapability(models, 'missing'), null);
});

test('NVIDIA pinned models lead the free tool-capable list', () => {
  const sorted = catalog.sortModels([
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', provider: 'nvidia', free: true, tools: true, context: 0, active: true },
    { id: 'nvidia/nemotron-3.5-bolt-e4b', provider: 'nvidia', free: true, tools: true, context: 0, active: true },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b', provider: 'nvidia', free: true, tools: true, context: 0, active: true },
    { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', provider: 'nvidia', free: true, tools: true, context: 0, active: true },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b', provider: 'nvidia', free: true, tools: true, context: 0, active: true },
  ]);
  assert.deepEqual(sorted.slice(0, 2).map((model) => model.id), [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
  ]);
});

test('NVIDIA fallback choices put the pinned models first', () => {
  const { MODEL_CHOICES } = require('../provider/router');
  assert.deepEqual(MODEL_CHOICES.nvidia.slice(0, 2), [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
  ]);
});

test('NVIDIA catalog marks chat and embedding capabilities', () => {
  const chat = catalog.normalizeNvidia({ id: 'nvidia/nemotron-3.5-lightning-30b-a3b' });
  assert.equal(chat.chat, true);
  assert.equal(chat.tools, true);
  assert.equal(chat.context, 1048576);

  const embed = catalog.normalizeNvidia({ id: 'nvidia/nv-embedqa-mistral-7b-v2' });
  assert.equal(embed.chat, false);
  assert.equal(embed.tools, false);
});
