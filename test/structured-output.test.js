'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const structured = require('../agent/structured_output');
const orchestrator = require('../orchestrator');
const modernLoop = require('../agent/modern_loop');

test('structured output extracts fenced JSON and validates nested schemas', () => {
  const schema = {
    type: 'object',
    required: ['ok', 'items'],
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      items: { type: 'array', minItems: 1, items: { type: 'string' } },
    },
  };
  const result = structured.coerce('Here is the result:\n```json\n{"ok":true,"items":["a"]}\n```', schema);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { ok: true, items: ['a'] });

  const invalid = structured.coerce('{"ok":"yes","items":[]}', schema);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((error) => error.includes('expected boolean')));
  assert.ok(invalid.errors.some((error) => error.includes('fewer than 1 items')));
});

test('structured output tool returns normalized JSON', () => {
  const output = JSON.parse(structured.tool({
    text: '{"name":"exelyn","count":2}',
    schema: {
      type: 'object',
      required: ['name', 'count'],
      properties: { name: { type: 'string' }, count: { type: 'integer', minimum: 1 } },
    },
  }));
  assert.equal(output.ok, true);
  assert.equal(output.value.name, 'exelyn');
});

test('orchestrator normalizes a valid structured response', async () => {
  const original = modernLoop.run;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-structured-'));
  modernLoop.run = async () => ({ success: true, output: '{"ok":true,"items":["verified"]}', steps: [] });
  try {
    const result = await orchestrator.run('return the verification result', {
      workspace,
      ambient: false,
      autoContinue: false,
      responseSchema: {
        type: 'object',
        required: ['ok', 'items'],
        properties: { ok: { type: 'boolean' }, items: { type: 'array', items: { type: 'string' } } },
      },
    });
    assert.equal(result.success, true);
    assert.equal(result.structured.ok, true);
    assert.deepEqual(JSON.parse(result.output), { ok: true, items: ['verified'] });
  } finally {
    modernLoop.run = original;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('orchestrator reports a schema mismatch as a retryable blocker', async () => {
  const original = modernLoop.run;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-structured-bad-'));
  modernLoop.run = async () => ({ success: true, output: '{"ok":"not-a-boolean"}', steps: [] });
  try {
    const result = await orchestrator.run('return the verification result', {
      workspace,
      ambient: false,
      autoContinue: false,
      responseSchema: {
        type: 'object',
        required: ['ok'],
        properties: { ok: { type: 'boolean' } },
      },
    });
    assert.equal(result.success, false);
    assert.equal(result.blocked, true);
    assert.equal(result.retryable, true);
    assert.match(result.error, /Structured output/);
  } finally {
    modernLoop.run = original;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
