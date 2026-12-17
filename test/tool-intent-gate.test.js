'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const gate = require('../agent/tool_intent_gate');

const offered = { tools: ['sculta_model', 'write_file', 'read_file', 'run_command'] };

test('3D model requests must call sculta_model before writing files', () => {
  const state = { input: 'Buatkan model 3D roda gigi mekanik (spur gear) dengan 24 gigi' };
  assert.match(gate.check(state, offered, 'write_file') || '', /3D MODEL REQUEST/);
  assert.match(gate.check(state, offered, 'run_command') || '', /sculta_model/);
  assert.equal(gate.check(state, offered, 'read_file'), null);
  assert.equal(gate.check(state, offered, 'sculta_model'), null);
  gate.note(state, 'sculta_model');
  assert.equal(gate.check(state, offered, 'write_file'), null);
});

test('the gate stays out of unrelated and UI work', () => {
  assert.equal(gate.check({ input: 'tolong perbaiki bug di viewport 3D HUD' }, offered, 'write_file'), null);
  assert.equal(gate.check({ input: 'jelaskan cara kerja event loop' }, offered, 'write_file'), null);
  assert.equal(gate.check({ input: 'buatkan model 3D' }, { tools: ['write_file'] }, 'write_file'), null);
  assert.equal(gate.check({ input: 'buatkan model 3D' }, { ...offered, strict3d: false }, 'write_file'), null);
});
