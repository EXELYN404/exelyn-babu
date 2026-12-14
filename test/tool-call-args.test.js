'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const toolArgs = require('../agent/tool_call_args');
const tools = require('../agent/modern_tools');

test('tool arguments parse fenced and wrapped JSON', () => {
  assert.deepEqual(toolArgs.parse('```json\n{"path":"a.txt"}\n```').args, { path: 'a.txt' });
  assert.deepEqual(toolArgs.parse('Saya akan membaca file: {"path":"a.txt"}').args, { path: 'a.txt' });
});

test('tool arguments repair trailing commas and smart quotes', () => {
  const result = toolArgs.parse('{"path":"a.txt",}');
  assert.equal(result.ok, true);
  assert.equal(result.repaired, true);
  assert.deepEqual(result.args, { path: 'a.txt' });
});

test('tool arguments reject invalid JSON and missing required fields', () => {
  assert.equal(toolArgs.parse('not json').ok, false);
  const checked = toolArgs.validate('read_file', {}, tools);
  assert.equal(checked.ok, false);
  assert.match(checked.error, /path/);
});

test('tool argument validation normalizes common synonyms', () => {
  const checked = toolArgs.parseAndValidate('{"file":"a.txt"}', 'read_file', tools);
  assert.equal(checked.ok, true);
  assert.equal(checked.args.path, 'a.txt');
});

test('repair message tells the model exactly what to do', () => {
  assert.match(toolArgs.repairMessage('read_file', 'path wajib'), /valid JSON object/);
  assert.match(toolArgs.repairMessage('read_file', 'path wajib'), /read_file/);
});

test('write_file requires complete content before the tool runs', () => {
  const checked = toolArgs.parseAndValidate('{"path":"a.txt"}', 'write_file', tools);
  assert.equal(checked.ok, false);
  assert.match(checked.error, /content/);
  assert.match(toolArgs.repairMessage('write_file', checked.error), /append_file/);
});
