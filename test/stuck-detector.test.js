'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const detector = require('../agent/stuck_detector');

function observation(tool, result, extra = {}) {
  return { tool, result, args: {}, ...extra };
}

test('stuck detector flags repeated non-action monologue', () => {
  const stuck = detector.detect([
    observation('plan', 'plan A'),
    observation('protocol', 'invalid JSON'),
    observation('action_gate', 'still a plan'),
  ]);
  assert.equal(stuck.kind, 'monologue');
  assert.match(stuck.hint, /concrete tool/i);
});

test('stuck detector flags alternating action-observation ping-pong', () => {
  const stuck = detector.detect(Array.from({ length: 6 }).flatMap(() => [
    observation('read_file', 'same content'),
    observation('write_file', 'same result'),
  ]));
  assert.equal(stuck.kind, 'alternating');
  assert.match(stuck.hint, /ping-pong/i);
});

test('stuck detector recognizes lowercase tool errors', () => {
  const observations = [
    { step: 1, tool: 'read_file', args: { path: 'missing.txt' }, result: 'error: File does not exist: missing.txt' },
    { step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'error: exit=1' },
    { step: 3, tool: 'edit_file', args: { path: 'missing.txt' }, result: 'error: old text was not found.' },
  ];
  const result = detector.detect(observations);
  assert.equal(result?.kind, 'action-error');
});

test('stuck detector does not flag genuine progress', () => {
  const stuck = detector.detect([
    observation('run_command', 'test failed: 1 failing'),
    observation('write_file', 'written'),
    observation('run_command', 'test passed: 0 failing'),
  ]);
  assert.equal(stuck, null);
});

test('stuck detector flags repeated gate-only observations', () => {
  const stuck = detector.detect([
    observation('contract_gate', 'TASK CONTRACT failed: no file created'),
    observation('contract_gate', 'TASK CONTRACT failed: no file created'),
    observation('contract_gate', 'TASK CONTRACT failed: no file created'),
  ]);
  assert.equal(stuck.kind, 'monologue');
  assert.match(stuck.hint, /concrete tool/i);
});
