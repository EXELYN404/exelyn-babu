'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.EXELYN_REFERENCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-ref-gate-'));

const test = require('node:test');
const assert = require('node:assert/strict');

const gate = require('../agent/tool_intent_gate');

const offered = { tools: ['sculta_model', 'write_file', 'read_file', 'run_command'] };

test('3D model requests must record a reference before building or writing files', () => {
  const state = { input: 'Buatkan model 3D roda gigi mekanik (spur gear) dengan 24 gigi' };
  assert.match(gate.check(state, offered, 'write_file') || '', /3D MODEL REQUEST/);
  assert.match(gate.check(state, offered, 'run_command') || '', /model_reference/);
  assert.match(gate.check(state, offered, 'sculta_model') || '', /object reference/);
  assert.equal(gate.check(state, offered, 'read_file'), null);
  assert.equal(gate.check(state, offered, 'web_search'), null);

  const withReference = { ...state, reference: { object: 'gear', size: [1, 1, 1], parts: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] } };
  assert.equal(gate.check(withReference, offered, 'sculta_model'), null);
  assert.match(gate.check(withReference, offered, 'write_file') || '', /next step is the build/);

  const built = { ...withReference, scultaUsed: true };
  assert.equal(gate.check(built, offered, 'sculta_model'), null);
  assert.match(gate.check(built, offered, 'write_file') || '', /does not match the reference/);
});

test('the gate stays out of unrelated and UI work', () => {
  assert.equal(gate.check({ input: 'tolong perbaiki bug di viewport 3D HUD' }, offered, 'write_file'), null);
  assert.equal(gate.check({ input: 'jelaskan cara kerja event loop' }, offered, 'write_file'), null);
  assert.equal(gate.check({ input: 'buatkan model 3D' }, { tools: ['write_file'] }, 'write_file'), null);
  assert.equal(gate.check({ input: 'buatkan model 3D' }, { ...offered, strict3d: false }, 'write_file'), null);
});
