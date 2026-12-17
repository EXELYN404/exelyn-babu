'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const universal = require('../agent/universal_3d');
const critic = require('../agent/visual_critic');
const build = require('../agent/sculta_build');

const SPEC = {
  object: 'Test Lamp',
  size: [120, 120, 340],
  parts: [
    { name: 'base', role: 'body', size: [120, 120, 20], pos: [0, 0, -140], material: 'metal' },
    { name: 'stem', role: 'stem', size: [12, 12, 250], pos: [0, 0, -15], material: 'metal' },
    { name: 'shade', role: 'shade', size: [110, 110, 60], pos: [0, 0, 160], material: 'plastic' },
    { name: 'bulb', role: 'lens', size: [24, 24, 20], pos: [0, 0, 120], material: 'glass' },
    { name: 'switch', role: 'button', size: [10, 10, 8], pos: [0, 55, -140], material: 'plastic', axis: 'y' },
    { name: 'cable', role: 'port', size: [6, 6, 20], pos: [40, 0, -140], material: 'rubber', axis: 'x' },
  ],
};

test('specWarnings flags too few parts', () => {
  const warnings = universal.specWarnings({ size: [10, 10, 10], parts: [{ name: 'a', role: 'body', size: [10, 10, 10], pos: [0, 0, 0] }] });
  assert.ok(warnings.some((line) => /needs 6-15/.test(line)));
});

test('specWarnings flags interpenetrating detail parts', () => {
  const warnings = universal.specWarnings({
    size: [100, 100, 100],
    parts: [
      { name: 'body', role: 'body', size: [100, 100, 100], pos: [0, 0, 0] },
      { name: 'dial', role: 'dial', size: [30, 30, 6], pos: [0, 0, 50] },
      { name: 'knob', role: 'knob', size: [20, 20, 20], pos: [0, 0, 52] },
      { name: 'a', role: 'button', size: [5, 5, 5], pos: [0, 40, 60] },
      { name: 'b', role: 'button', size: [5, 5, 5], pos: [20, 40, 60] },
      { name: 'c', role: 'button', size: [5, 5, 5], pos: [-20, 40, 60] },
    ],
  });
  assert.ok(warnings.some((line) => /"dial" and "knob" overlap/.test(line)));
});

test('specWarnings flags a part floating inside the body', () => {
  const warnings = universal.specWarnings({
    size: [100, 100, 100],
    parts: [
      { name: 'body', role: 'body', size: [100, 100, 100], pos: [0, 0, 0] },
      { name: 'chip', role: 'chip', size: [10, 10, 10], pos: [0, 0, 0] },
      { name: 'a', role: 'button', size: [5, 5, 5], pos: [0, 40, 60] },
      { name: 'b', role: 'button', size: [5, 5, 5], pos: [20, 40, 60] },
      { name: 'c', role: 'button', size: [5, 5, 5], pos: [-20, 40, 60] },
      { name: 'd', role: 'port', size: [5, 5, 5], pos: [0, -40, 60] },
    ],
  });
  assert.ok(warnings.some((line) => /"chip" floats inside/.test(line)));
});

test('specWarnings does not complain about parts seated in the body', () => {
  const warnings = universal.specWarnings(SPEC);
  assert.deepStrictEqual(warnings.filter((line) => /overlap|floats|needs 6-15/.test(line)), []);
});

test('gate requires a visual review after a build', () => {
  const gate = universal.gate({ scultaUsed: true });
  assert.strictEqual(gate.ok, false);
  assert.match(gate.message, /NO VISUAL CHECK/);
});

test('gate passes a model the critic accepted', () => {
  assert.deepStrictEqual(universal.gate({ scultaUsed: true, visualCritic: { ok: true, score: 88 } }), { ok: true });
});

test('gate passes when the vision model is unavailable', () => {
  assert.deepStrictEqual(universal.gate({ scultaUsed: true, visualCritic: { ok: true, skipped: true, reason: 'no key' } }), { ok: true });
});

test('gate blocks a mismatch and lists the fixes', () => {
  const gate = universal.gate({ scultaUsed: true, visualCritic: { ok: false, score: 30, issues: ['missing lens'], fixes: ['move lens to the back'] }, visualRounds: 1 });
  assert.strictEqual(gate.ok, false);
  assert.match(gate.message, /VISUAL MISMATCH \(round 1\/3\)/);
  assert.match(gate.message, /missing lens/);
  assert.match(gate.message, /fix: move lens to the back/);
});

test('gate releases the turn after the retry budget', () => {
  const gate = universal.gate({ scultaUsed: true, visualCritic: { ok: false, issues: ['still blocky'] }, visualRounds: universal.MAX_VISUAL_ROUNDS });
  assert.strictEqual(gate.ok, true);
});

test('gate ignores turns that never built a model', () => {
  assert.deepStrictEqual(universal.gate({}), { ok: true });
  assert.deepStrictEqual(universal.gate(null), { ok: true });
});

test('nextVisualRound counts rounds on the turn state', () => {
  const state = {};
  assert.strictEqual(universal.nextVisualRound(state), 1);
  assert.strictEqual(universal.nextVisualRound(state), 2);
  assert.strictEqual(universal.visualRounds(state), 2);
});

test('emitStage records the stage and streams it on the sculta channel', () => {
  const file = path.join(os.tmpdir(), `exelyn-stage-${process.pid}.ndjson`);
  const previous = process.env.EXELYN_EVENT_FILE;
  process.env.EXELYN_EVENT_FILE = file;
  try {
    const state = {};
    universal.emitStage(state, 'research', 'active', 'measuring');
    assert.strictEqual(state.pipeline.research.status, 'active');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const event = lines.find((entry) => entry.type === 'sculta:pipeline');
    assert.ok(event);
    assert.strictEqual(event.stage, 'research');
    assert.strictEqual(event.index, 1);
    assert.strictEqual(event.total, 3);
    assert.strictEqual(event.detail, 'measuring');
  } finally {
    if (previous === undefined) delete process.env.EXELYN_EVENT_FILE;
    else process.env.EXELYN_EVENT_FILE = previous;
    fs.rmSync(file, { force: true });
  }
});

test('researchDone summarises parts and size', () => {
  const state = {};
  universal.researchDone(state, SPEC);
  assert.match(state.pipeline.research.detail, /6 komponen/);
  assert.match(state.pipeline.research.detail, /120 × 120 × 340 mm/);
});

test('critic parses a JSON verdict out of chatty output', () => {
  const parsed = critic.parseJson('Sure!\n{"score":72,"matches":true,"issues":[],"fixes":["tighten the bezel"]}\nDone.');
  assert.strictEqual(parsed.score, 72);
  const report = critic.normalize(parsed);
  assert.strictEqual(report.ok, true);
  assert.strictEqual(report.score, 72);
});

test('critic rejects a low score or many issues', () => {
  assert.strictEqual(critic.normalize({ score: 40, matches: true }).ok, false);
  const many = critic.normalize({ score: 80, matches: true, issues: ['a', 'b', 'c', 'd'] });
  assert.strictEqual(many.ok, false);
  assert.strictEqual(critic.normalize({ matches: false, score: 90 }).ok, false);
});

test('critic prompt names the object and the spec parts', () => {
  const prompt = critic.prompt('Test Lamp', SPEC, ['previous problem']);
  assert.match(prompt, /real Test Lamp/);
  assert.match(prompt, /stem 12x12x250mm/);
  assert.match(prompt, /previous problem/);
  assert.match(prompt, /"score":0-100/);
});

test('critic skips a missing render without failing the turn', async () => {
  const report = await critic.review({ image: '/tmp/definitely-not-here.png', object: 'x', spec: SPEC });
  assert.strictEqual(report.ok, true);
  assert.strictEqual(report.skipped, true);
});

test('critic can be disabled by environment', async () => {
  const previous = process.env.EXELYN_VISUAL;
  process.env.EXELYN_VISUAL = '0';
  try {
    const report = await critic.review({ image: __filename, object: 'x', spec: SPEC });
    assert.strictEqual(report.skipped, true);
    assert.match(report.reason, /disabled/);
  } finally {
    if (previous === undefined) delete process.env.EXELYN_VISUAL;
    else process.env.EXELYN_VISUAL = previous;
  }
});

test('build honours a declared axis and cuts a seat for embedded parts', () => {
  const script = build.generate(SPEC);
  assert.match(script, /switch = cyl\(4, 10, segs=48, axis=y/);
  assert.match(script, /cable = cyl\(3, 6, segs=48, axis=x/);
  assert.match(script, /_seat\d+ = box\(12\.6, 12\.6, 250\.6/);
  assert.match(script, /base = cut\(_body, /);
});

test('build sizes the shell from the body part, not the whole envelope', () => {
  const script = build.generate(SPEC);
  assert.match(script, /^W = 120$/m);
  assert.match(script, /^T = 20$/m);
  assert.match(script, /_body = (?:box\(W, H, T|cyl\(60, 20, segs=96), at=\(0, 0, -140\)\)/);
  assert.match(script, /# Test Lamp: 120 x 120 x 340 mm/);
});

test('build colours parts by material when no hex is given', () => {
  const script = build.generate(SPEC);
  assert.match(script, /shade = .*metallic=0, roughness=0\.6/);
  assert.match(script, /bulb = .*metallic=0, roughness=0\.08/);
  assert.match(script, /base = .*metallic=0\.85/);
});

test('build joins a lens from a barrel and glass instead of one disc', () => {
  const script = build.generate(SPEC);
  assert.match(script, /bulb = union\(\[cyl\(/);
});

test('build never inherits another object reference', async () => {
  const previous = process.env.EXELYN_REFERENCE_DIR;
  process.env.EXELYN_REFERENCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-refs-'));
  try {
    const tools = require('../agent/modern_tools');
    const other = { object: 'iPhone 11', size: [75.7, 150.9, 8.3], parts: [] };
    await assert.rejects(
      () => tools.execute('sculta_model', { reference: 'Mug', name: 'mug' }, { state: { input: 'buatkan 3d model mug', reference: other } }),
      /No reference saved for "Mug"/,
    );
  } finally {
    if (previous === undefined) delete process.env.EXELYN_REFERENCE_DIR;
    else process.env.EXELYN_REFERENCE_DIR = previous;
  }
});

test('intent gate ignores a reference restored from another request', () => {
  const gate = require('../agent/tool_intent_gate');
  const state = { input: 'buatkan 3d model mug', reference: { object: 'iPhone 11' }, referenceInput: 'buatkan 3d model iphone 11' };
  assert.strictEqual(gate.resolveReference(state), null);
  assert.strictEqual(gate.stageOf(state), 'reference');
});

test('a new 3D object is not treated as a continuation of the previous one', () => {
  const workingMemory = require('../utils/working_memory');
  const previous = {
    goal: 'build the phone',
    latest: 'buatkan 3d model iphone 11',
    continuation: true,
    requests: ['buatkan 3d model iphone 11'],
    artifacts: [{ path: 'memory/reference/iphone-11.json', action: 'mentioned', tool: 'run_command' }],
  };
  const fresh = workingMemory.derive([], 'buatkan 3d model mug keramik sederhana', previous);
  assert.strictEqual(fresh.continuation, false);
  assert.deepStrictEqual(fresh.artifacts, []);
  const edit = workingMemory.derive([], 'buatkan ulang versi 3d yang lebih besar', previous);
  assert.strictEqual(edit.continuation, true);
});

const SHAPE_SPEC = {
  object: 'Shape Test',
  size: [300, 300, 400],
  parts: [
    { name: 'body', role: 'body', shape: 'box', size: [100, 100, 200], pos: [0, 0, 0], material: 'plastic' },
    { name: 'ball', role: 'part', shape: 'sphere', size: [60, 60, 60], pos: [-120, 0, 0], material: 'plastic' },
    { name: 'cap', role: 'part', shape: 'dome', size: [120, 120, 60], pos: [120, 0, 0], material: 'plastic' },
    { name: 'egg', role: 'part', shape: 'ellipsoid', size: [80, 50, 40], pos: [0, 120, 0], material: 'plastic' },
    { name: 'spout', role: 'part', shape: 'cone', size: [40, 40, 80], pos: [0, -120, 0], material: 'plastic' },
    { name: 'bar', role: 'part', shape: 'rod', size: [12, 12, 120], pos: [0, 0, 140], material: 'plastic' },
    { name: 'ring', role: 'part', shape: 'loop', size: [40, 10, 60], pos: [60, 0, 60], material: 'plastic' },
    { name: 'vase', role: 'part', shape: 'profile', size: [40, 40, 80], pos: [-60, 0, 80], material: 'ceramic', profile: [[0, 0], [1, 0], [1, 0.8], [0.85, 1], [0, 1]] },
    { name: 'cable', role: 'part', shape: 'sweep', size: [60, 20, 90], pos: [0, 60, 100], material: 'rubber', path: [[0, 0, 0], [0, 0, 50], [30, 0, 80]], thickness: 5 },
    { name: 'wing', role: 'part', shape: 'loft', size: [80, 40, 100], pos: [-60, 60, 100], material: 'carbon', sections: [{ z: 0, points: [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]] }, { z: 1, points: [[-0.5, -0.25], [0.5, -0.25], [0.5, 0.25], [-0.5, 0.25]] }] },
  ],
};

test('build emits the declared primitive for every shape family', () => {
  const script = build.generate(SHAPE_SPEC);
  assert.match(script, /^ball = sphere\(30, segs=48, at=\(-120, 0, 0\)\)/m);
  assert.match(script, /^cap = cut\(sphere\(1, segs=48\) \| scale\(60, 60, 60\), box\(240, 240, 60/m);
  assert.match(script, /^egg = sphere\(1, segs=48\) \| scale\(40, 25, 20\)/m);
  assert.match(script, /^spout = cone\(20, 11, 80, segs=64/m);
  assert.match(script, /^bar = cyl\(6, 120/m);
  assert.match(script, /^ring = torus\(25, 5, segs=48, rings=16\) \| rot\(90, 0, 0\)/m);
  assert.match(script, /^vase = revolve\(\[\(0, 0\), \(20, 0\)/m);
  assert.match(script, /^cable = tube\(\[\(0, 0, 0\), \(0, 0, 50\)/m);
  assert.match(script, /^wing = loft\(\[\(0, \[\(-80, -20\)/m);
});

test('build makes a vessel hollow when the spec asks for a wall', () => {
  const spec = {
    object: 'Vessel',
    size: [80, 80, 100],
    parts: [
      { name: 'body', role: 'body', shape: 'profile', hollow: true, wall: 4, profile: [[0, 0], [1, 0], [1, 0.9], [0.8, 1], [0, 1]], size: [80, 80, 100], pos: [0, 0, 0], material: 'ceramic' },
      { name: 'handle', role: 'handle', shape: 'loop', size: [40, 12, 60], pos: [50, 0, 10], material: 'ceramic' },
      { name: 'lip', role: 'rim', shape: 'cyl', size: [84, 84, 4], pos: [0, 0, 50], material: 'ceramic' },
      { name: 'base', role: 'foot', shape: 'cyl', size: [60, 60, 6], pos: [0, 0, -50], material: 'ceramic' },
      { name: 'badge', role: 'logo', shape: 'box', size: [16, 2, 16], pos: [0, -40, 0], material: 'ceramic' },
    ],
  };
  const script = build.generate(spec);
  assert.match(script, /shell\(4, open_top=true\)/);
  assert.match(script, /^handle = torus\(24, 6/m);
});

test('build never turns a part into a torus from its name alone', () => {
  const spec = {
    object: 'Spoon',
    size: [40, 180, 20],
    parts: [
      { name: 'bowl', role: 'body', size: [36, 56, 14], pos: [0, -60, 0], material: 'steel' },
      { name: 'handle', role: 'handle', size: [12, 120, 6], pos: [0, 55, 0], material: 'steel' },
      { name: 'tip', role: 'tip', size: [12, 10, 6], pos: [0, 118, 0], material: 'steel' },
      { name: 'neck', role: 'neck', size: [14, 12, 8], pos: [0, -20, 0], material: 'steel' },
      { name: 'mark', role: 'logo', size: [6, 1, 6], pos: [0, 55, 3], material: 'steel' },
    ],
  };
  const script = build.generate(spec);
  assert.doesNotMatch(script, /torus\(/);
  assert.match(script, /^handle = box\(12, 120, 6/m);
});

test('reference schema validates shape fields before anything is built', () => {
  process.env.EXELYN_REFERENCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ref-shapes-'));
  const references = require('../agent/model_reference');
  const parts = [
    { name: 'body', role: 'body', size: [100, 100, 100], pos: [0, 0, 0], material: 'ceramic' },
    { name: 'handle', role: 'handle', size: [20, 10, 40], pos: [40, 0, 0], material: 'ceramic' },
    { name: 'lip', role: 'rim', size: [60, 60, 4], pos: [0, 0, 48], material: 'ceramic' },
    { name: 'base', role: 'foot', size: [60, 60, 6], pos: [0, 0, -47], material: 'ceramic' },
    { name: 'badge', role: 'logo', size: [10, 1, 10], pos: [0, -50, 0], material: 'ceramic' },
  ];
  assert.throws(
    () => references.save({ object: 'Bad Shape', source: 'user', spec: { size: [100, 100, 100], parts: [{ ...parts[0], shape: 'banana' }, ...parts.slice(1)] } }),
    /not one of/,
  );
  assert.throws(
    () => references.save({ object: 'Bad Profile', source: 'user', spec: { size: [100, 100, 100], parts: [{ ...parts[0], shape: 'profile' }, ...parts.slice(1)] } }),
    /profile needs at least 3/,
  );
  assert.throws(
    () => references.save({ object: 'Bad Sweep', source: 'user', spec: { size: [100, 100, 100], parts: [{ ...parts[0], shape: 'sweep', path: [[0, 0, 0]] }, ...parts.slice(1)] } }),
    /path needs at least 2/,
  );
  const saved = references.save({
    object: 'Good Vessel',
    source: 'user',
    spec: {
      size: [100, 100, 100],
      parts: [{ ...parts[0], shape: 'profile', hollow: true, wall: 4, profile: [[0, 0], [1, 0], [0.9, 1], [0, 1]] }, ...parts.slice(1)],
    },
  });
  assert.strictEqual(saved.spec.parts[0].shape, 'profile');
  assert.strictEqual(saved.spec.parts[0].hollow, true);
  assert.strictEqual(saved.spec.parts[0].wall, 4);
  assert.deepStrictEqual(saved.spec.parts[0].profile[2], [0.9, 1]);
});
