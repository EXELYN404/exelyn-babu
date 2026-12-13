'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const features = require('../tui/features');

test('reads version and exposes every provider id', () => {
  assert.match(features.readVersion(), /^v?\d/);
  for (const id of ['gemini', 'groq', 'nvidia', 'ollama', 'openai', 'openrouter', 'github', 'mistral', 'cerebras', 'huggingface', 'custom']) {
    assert.ok(features.PROVIDER_IDS.includes(id), id);
  }
});

test('resolves models with environment overrides', () => {
  const previous = process.env.MODEL_CHATTER;
  process.env.MODEL_CHATTER = 'test/model';
  assert.equal(features.resolveModel('chatter'), 'test/model');
  if (previous == null) delete process.env.MODEL_CHATTER;
  else process.env.MODEL_CHATTER = previous;
});

test('rejects unknown providers without writing .env', () => {
  const result = features.setProvider('not-a-provider');
  assert.equal(result.ok, false);
  assert.match(result.error, /unknown provider/);
});

test('loads plugins and Termux tools', () => {
  const info = features.toolInfo();
  assert.ok(Array.isArray(info.plugins));
  assert.ok(Array.isArray(info.termux));
  assert.ok(info.count >= info.plugins.length);
});

test('doctor reports Node and repository checks', () => {
  const checks = features.doctor();
  assert.ok(Array.isArray(checks));
  assert.ok(checks.some((check) => check.label === 'Node.js' && check.ok));
  assert.ok(checks.some((check) => check.label === 'node_modules'));
});

test('reads files and lists directories safely', () => {
  const file = features.readFile('package.json');
  assert.equal(file.ok, true);
  assert.match(file.content, /exelyn-babu/);
  const dir = features.listDir('.');
  assert.equal(dir.ok, true);
  assert.ok(dir.items.some((item) => item.name === 'main.js'));
});
