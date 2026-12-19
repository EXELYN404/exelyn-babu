'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const os = require('os');
process.env.EXELYN_REFERENCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-ref-'));

const ROOT = path.join(__dirname, '..');
const SKILL_FILE = path.join(ROOT, 'skills', 'sculta-cad-precision', 'SKILL.md');
const BIN = path.join(ROOT, 'tools', 'sculta', process.platform === 'win32' ? 'sculta.exe' : 'sculta');

const IPHONE_11_SPEC = {
  size: [75.7, 150.9, 8.3],
  parts: [
    { name: 'frame', role: 'body', size: [75.7, 150.9, 8.3], material: 'aluminium' },
    { name: 'screen_glass', role: 'display', size: [70, 145.2, 0.9], material: 'glass' },
    { name: 'camera_bump', role: 'camera', size: [26.5, 26.5, 1.3], material: 'glass' },
    { name: 'camera_glass', role: 'lens', size: [9.2, 21.2, 0.5], material: 'glass' },
    { name: 'notch', role: 'notch', size: [34, 5, 0.4], material: 'glass' },
    { name: 'logo', role: 'badge', size: [12, 12, 0.3], material: 'metal' },
  ],
  colors: [{ name: 'black', hex: '#1c1c1e' }],
  features: ['notch', 'dual vertical camera', 'apple logo'],
};

const IPHONE_11_SCRIPT = `units("mm")
W = 75.7
H = 150.9
T = 8.3
R = 12
BEZEL = 2.85
frame = box(W, H, T, z0=0) | bevel(vertical, R, segs=8) | bevel(top_rim, 1.0, segs=3) | bevel(bottom_rim, 1.0, segs=3)
_pocket = box(W - 2 * BEZEL, H - 2 * BEZEL, 3, z0=T - 1.1) | bevel(vertical, R - 2, segs=8)
frame = cut(frame, _pocket)
_cx = -(W / 2 - 15.5)
_cy = H / 2 - 15.5
camera_bump = box(26.5, 26.5, 1.3, at=(_cx, _cy, -0.65)) | bevel(vertical, 6, segs=8)
camera_glass = union([cyl(4.6, 0.5, segs=64, at=(_cx, _cy + 6, -1.55)), cyl(4.6, 0.5, segs=64, at=(_cx, _cy - 6, -1.55))]) | mat("lens", color=(0.02, 0.03, 0.05), roughness=0.05)
screen_glass = box(W - 2 * BEZEL, H - 2 * BEZEL, 0.9, z0=T - 1.0) | bevel(vertical, R - 2, segs=8) | mat("glass", color=(0.03, 0.05, 0.08), roughness=0.08)
logo = cyl(6, 0.3, segs=64, at=(0, 0, -0.15)) | mat("logo", color=(0.75, 0.76, 0.78), metallic=0.9, roughness=0.3)
notch = box(34, 5, 0.4, at=(0, H / 2 - 4.5, T / 2 - 0.2)) | bevel(vertical, 2.5, segs=8) | mat("notch", color=(0.02, 0.02, 0.03), roughness=0.2)`;

function build(script) {
  const out = execFileSync(BIN, ['eval', '--strict', '--scene', '--json', '-'], {
    input: script,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const line = out.split('\n').reverse().find((row) => row.trim().startsWith('{'));
  assert.ok(line, 'sculta must return a json report');
  const report = JSON.parse(line);
  assert.equal(report.ok, true, 'sculta build failed');
  return report;
}

function partListOf(report) {
  return Object.entries(report.parts || {}).map(([name, part]) => ({
    name,
    size: part.size,
    bbox_min: part.bbox_min,
    bbox_max: part.bbox_max,
    watertight: part.watertight,
    tris: part.tris,
  }));
}

test('skill describes the reference-first pipeline and ships no object recipe', () => {
  const text = fs.readFileSync(SKILL_FILE, 'utf8');
  assert.match(text, /^---\nname: sculta-cad-precision/);
  for (const marker of ['Pipeline, in order', 'model_reference action=save', 'Reference schema', 'verify.ok', 'Kernel facts']) {
    assert.ok(text.includes(marker), `skill missing: ${marker}`);
  }
  assert.doesNotMatch(text, /77\.6|163\.0/, 'skill must not carry a copyable object recipe');
});

test('prompt asks for a reference and carries no object dimensions', () => {
  const prompt = require('../agent/system_prompt');
  const full = prompt.staticPrompt({ role: 'agent' });
  const compact = prompt.staticPrompt({ role: 'agent', compact: true });
  for (const marker of ['REFERENCE FIRST', 'IDENTIFY', 'model_reference', 'VERIFY']) {
    assert.ok(full.includes(marker), `full prompt missing ${marker}`);
  }
  assert.ok(prompt.REFERENCE_FIRST_PROTOCOL.includes('verify.ok'));
  for (const text of [full, compact]) {
    assert.doesNotMatch(text, /77\.6|163\.0|screen_glass/, 'prompt must not embed a shape to copy');
  }
  assert.ok(compact.includes('model_reference'), 'compact prompt must mention the reference tool');
  assert.ok(compact.length < 4000, `compact prompt must stay small, got ${compact.length}`);
});

test('reference store validates and round-trips a spec', () => {
  const references = require('../agent/model_reference');
  const object = 'Test Fixture Phone';
  const file = path.join(references.DIR, 'test-fixture-phone.json');
  try {
    const saved = references.save({ object, spec: IPHONE_11_SPEC, source: 'user' });
    assert.equal(saved.spec.size.join(','), '75.7,150.9,8.3');
    assert.equal(saved.spec.parts.length, IPHONE_11_SPEC.parts.length);
    const loaded = references.get(object);
    assert.deepEqual(loaded.parts.map((part) => part.name), IPHONE_11_SPEC.parts.map((part) => part.name));
    assert.ok(references.list().some((entry) => entry.object === object));

    assert.throws(() => references.save({ object, spec: { ...IPHONE_11_SPEC, size: [75.7, 150.9] }, source: 'user' }), /size must be \[x, y, z\]/);
    assert.throws(() => references.save({ object, spec: { ...IPHONE_11_SPEC, parts: IPHONE_11_SPEC.parts.slice(0, 2) }, source: 'user' }), /at least 5/);
    assert.throws(() => references.save({ object, spec: IPHONE_11_SPEC, source: 'web' }), /needs at least one source URL/);
    assert.throws(() => references.save({ object, spec: { ...IPHONE_11_SPEC, parts: [IPHONE_11_SPEC.parts[0], IPHONE_11_SPEC.parts[0], IPHONE_11_SPEC.parts[1], IPHONE_11_SPEC.parts[2], IPHONE_11_SPEC.parts[3]] }, source: 'user' }), /duplicate part name/);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('a model-written envelope follows the parts it describes', () => {
  const references = require('../agent/model_reference');
  const object = 'Envelope Fixture';
  const file = path.join(references.DIR, 'envelope-fixture.json');
  try {
    const spec = { ...IPHONE_11_SPEC, size: [400, 400, 400] };
    const saved = references.save({ object, spec, source: 'model' });
    const extents = [0, 1, 2].map((axis) => {
      const min = Math.min(...saved.spec.parts.map((part) => (part.pos || [0, 0, 0])[axis] - part.size[axis] / 2));
      const max = Math.max(...saved.spec.parts.map((part) => (part.pos || [0, 0, 0])[axis] + part.size[axis] / 2));
      return Math.round((max - min) * 1000) / 1000;
    });
    assert.deepEqual(saved.spec.size, extents);
    assert.ok(saved.spec.size.some((value) => value < 400), 'nominal envelope must not survive');
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('skeleton turns a spec into a named starter script', () => {
  const references = require('../agent/model_reference');
  const code = references.skeleton({ object: 'iPhone 11', ...IPHONE_11_SPEC });
  const lines = code.split('\n');
  assert.equal(lines[0], 'units("mm")');
  for (const part of IPHONE_11_SPEC.parts) {
    const line = lines.find((entry) => entry.startsWith(`${part.name} = `));
    assert.ok(line, `missing ${part.name} in skeleton`);
    assert.match(line, /box\(|cyl\(/);
  }
});

test('verifier accepts a matching build and explains mismatches', () => {
  const verify = require('../agent/sculta_verify');
  const spec = { object: 'Fixture', ...IPHONE_11_SPEC };
  const good = IPHONE_11_SPEC.parts.map((part) => ({
    name: part.name,
    size: part.size,
    bbox_min: [0, 0, 0],
    bbox_max: part.size,
    watertight: true,
  }));
  const ok = verify.compare(good, spec);
  assert.equal(ok.ok, true);
  assert.equal(ok.coverage.matched, spec.parts.length);

  const wrongSize = verify.compare([{ name: 'frame', size: [150, 75, 8], bbox_min: [0, 0, 0], bbox_max: [150, 75, 8], watertight: true }], spec);
  assert.equal(wrongSize.ok, false);
  assert.ok(wrongSize.mismatches.some((line) => /missing/.test(line)));
  assert.match(verify.text(wrongSize), /VERIFY FAILED/);

  const oversized = verify.compare([{ name: 'frame', size: [95.7, 150.9, 8.3], bbox_min: [0, 0, 0], bbox_max: [95.7, 150.9, 8.3], watertight: true }], spec);
  assert.equal(oversized.ok, false);
  assert.ok(oversized.mismatches.some((line) => /overall size/.test(line)));
});

test('intent gate walks reference, build, then verify', () => {
  const gate = require('../agent/tool_intent_gate');
  const ctx = { tools: ['sculta_model'] };
  const state = { input: 'buatkan 3d model iphone 11' };

  assert.match(gate.check(state, ctx, 'sculta_model'), /blocked until the object reference exists/);
  assert.match(gate.check(state, ctx, 'write_file'), /blocked until the object reference exists/);
  assert.equal(gate.check(state, ctx, 'web_search'), null);
  assert.equal(gate.check(state, ctx, 'model_reference'), null);
  assert.equal(gate.check(state, ctx, 'invoke_skill'), null);

  const withReference = { ...state, reference: IPHONE_11_SPEC };
  assert.equal(gate.check(withReference, ctx, 'sculta_model'), null);
  assert.equal(gate.check(withReference, ctx, 'model_reference'), null);
  assert.match(gate.check(withReference, ctx, 'web_search'), /next step is the build/);
  assert.match(gate.check(withReference, ctx, 'write_file'), /next step is the build/);

  const built = { ...withReference, scultaUsed: true };
  assert.equal(gate.check(built, ctx, 'sculta_model'), null);
  assert.match(gate.check(built, ctx, 'write_file'), /does not match the reference/);

  assert.equal(gate.check({ input: 'buatkan website portfolio' }, ctx, 'write_file'), null);
});

test('quality gate flags a single primitive and passes a decomposed model', () => {
  const { cadQuality } = require('../agent/modern_tools');
  const bad = cadQuality({ parts: 1, tris: 420, lint: { findings: [] } });
  assert.equal(bad.parts, 1);
  assert.ok(bad.advice.some((line) => /6-12 named parts/.test(line)));
  assert.ok(bad.advice.some((line) => /tris is low/.test(line)));

  const good = cadQuality({ parts: 3, tris: 3049, lint: { findings: [{ code: 'GRAZING_GAP', message: 'seat flush', severity: 'warn' }] } });
  assert.equal(good.ok, true);
  assert.equal(good.findings.length, 1);

  const blocked = cadQuality({ parts: 3, tris: 3049, lint: { findings: [{ code: 'BAD', message: 'broken', severity: 'error' }] } });
  assert.equal(blocked.ok, false);
});

test('a model built from the recorded spec passes verification', { skip: !fs.existsSync(BIN) }, () => {
  const verify = require('../agent/sculta_verify');
  const report = build(IPHONE_11_SCRIPT);
  const result = verify.compare(partListOf(report), { object: 'iPhone 11', ...IPHONE_11_SPEC });
  assert.equal(result.ok, true, verify.text(result));
  assert.equal(result.coverage.matched, IPHONE_11_SPEC.parts.length);
  const frame = report.parts.frame;
  assert.ok(Math.abs(frame.size[0] - 75.7) < 0.2, `frame width ${frame.size[0]}`);
  assert.ok(Math.abs(frame.size[1] - 150.9) < 0.2, `frame height ${frame.size[1]}`);
  assert.equal(frame.watertight, true);
});

test('sculta_model builds from a saved reference and verifies', { skip: !fs.existsSync(BIN) }, async () => {
  const references = require('../agent/model_reference');
  const tools = require('../agent/modern_tools');
  const object = 'Reference Build Fixture';
  const file = path.join(references.DIR, 'reference-build-fixture.json');
  try {
    const saved = references.save({ object, spec: { ...IPHONE_11_SPEC, parts: IPHONE_11_SPEC.parts.map((part) => ({ ...part, pos: part.pos || [0, 0, 0] })) }, source: 'user' });
    const ctx = { state: { input: 'buatkan 3d model', reference: saved.spec } };
    const payload = JSON.parse(await tools.execute('sculta_model', { reference: object, name: 'refbuild' }, ctx));
    assert.equal(payload.verify.ok, true, payload.verifyText);
    assert.equal(payload.parts, IPHONE_11_SPEC.parts.length);
    assert.ok(Math.abs(payload.size[0] - 75.7) < 0.3, `width ${payload.size[0]}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('a generic box fails verification against the same spec', { skip: !fs.existsSync(BIN) }, () => {
  const verify = require('../agent/sculta_verify');
  const report = build('units("mm")\nphone = box(150, 75, 8.5)');
  const result = verify.compare(partListOf(report), { object: 'iPhone 11', ...IPHONE_11_SPEC });
  assert.equal(result.ok, false);
  assert.ok(result.mismatches.length >= 4, 'a single box must miss every reference part');
});

test('skill steers curved objects away from box bodies with parseable examples', () => {
  const file = path.join(__dirname, '..', 'skills', 'universal-3d-architect', 'SKILL.md');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /Never box a curved body/);
  const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]));
  assert.ok(blocks.length >= 3, 'skill needs worked specs');
  for (const spec of blocks) {
    assert.ok(Array.isArray(spec.parts) && spec.parts.length >= 3, `${spec.object} needs parts`);
    assert.ok(['dome', 'ellipsoid', 'profile', 'loft'].includes(spec.parts[0].shape), `${spec.object} body must be curved`);
  }
});

test('a child part that overshoots the envelope by a few millimetres is seated on the shell', () => {
  const build = require('../agent/sculta_build');
  const envelope = [100, 200, 40];
  const poking = { name: 'handle', size: [10, 10, 10], pos: [0, 0, 18] };
  const seated = build.clampToEnvelope(poking, envelope);
  assert.equal(Math.abs(seated.pos[2]) + seated.size[2] / 2, 20, 'part must touch the envelope, not cross it');
  const far = { name: 'handle', size: [10, 10, 10], pos: [0, 0, 30] };
  assert.deepEqual(build.clampToEnvelope(far, envelope), far, 'a large overshoot is a real mismatch');
});

test('the reference store clamps a small overshoot and still rejects a large one', () => {
  const references = require('../agent/model_reference');
  const object = 'Clamp Fixture';
  const file = path.join(references.DIR, 'clamp-fixture.json');
  const shift = (part, dz) => ({ ...part, pos: [(part.pos || [0, 0, 0])[0], (part.pos || [0, 0, 0])[1], (part.pos || [0, 0, 0])[2] + dz] });
  const parts = IPHONE_11_SPEC.parts.map((part, index) => (index === 1 ? shift(part, 3) : part));
  try {
    const saved = references.save({ object, spec: { ...IPHONE_11_SPEC, parts }, source: 'user' });
    const clamped = saved.spec.parts.find((part) => part.name === IPHONE_11_SPEC.parts[1].name);
    assert.ok(Math.abs(clamped.pos[2]) + clamped.size[2] / 2 <= 8.3 / 2 + 0.01, 'clamped part must stay inside the envelope');
    // A child part far outside the envelope is seated too, not rejected.
    const pushed = IPHONE_11_SPEC.parts.map((part, index) => (index === 1 ? shift(part, 40) : part));
    const seated = references.save({ object, spec: { ...IPHONE_11_SPEC, parts: pushed }, source: 'user' }).spec;
    const far = seated.parts.find((part) => part.name === IPHONE_11_SPEC.parts[1].name);
    assert.ok(Math.abs(far.pos[2]) + far.size[2] / 2 <= 8.3 / 2 + 0.01);
    // The body itself must still describe the object.
    const oversized = IPHONE_11_SPEC.parts.map((part, index) => (index === 0 ? { ...part, size: [200, 400, 60] } : part));
    assert.throws(() => references.save({ object, spec: { ...IPHONE_11_SPEC, parts: oversized }, source: 'user' }), /sticks out|mm on axis/);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('verifier treats a deviation under five percent as minor', () => {
  const verify = require('../agent/sculta_verify');
  const spec = { object: 'Fixture', size: [100, 200, 40], parts: [] };
  const close = verify.compare([{ name: 'body', size: [100, 200, 40], bbox_min: [-50, -100, -20], bbox_max: [50, 108, 20], watertight: true }], spec);
  assert.equal(close.ok, false, '4% overshoot fails the 3% tolerance');
  assert.equal(verify.minor(close), true, '4% overshoot is still minor');
  const off = verify.compare([{ name: 'body', size: [100, 200, 40], bbox_min: [-50, -100, -20], bbox_max: [50, 140, 20], watertight: true }], spec);
  assert.equal(verify.minor(off), false, '20% overshoot is not minor');
  const missing = verify.compare([], spec);
  assert.equal(verify.minor(missing), false, 'a missing part is never minor');
});

test('visual critic stops after two rounds', () => {
  assert.equal(require('../agent/universal_3d').MAX_VISUAL_ROUNDS, 2);
});

test('active-file UI context does not disable the 3D fast path', () => {
  const quick = require('../agent/quick_3d');
  const input = 'buatkan 3D model robot humanoid realistic\n\nActive file: examples/generator_mesh.py';
  assert.equal(quick.handles(input), true);
  assert.equal(quick.objectName(input), 'robot humanoid realistic');
});

test('heavy 3D requests get a structural budget and humanoid completeness', () => {
  const quick = require('../agent/quick_3d');
  assert.equal(quick.heavyRequest('buatkan 3D model robot humanoid realistis'), true);
  assert.equal(quick.heavyRequest('buatkan 3D model tangan robotik realistis'), false);
  assert.deepEqual(quick.partBudget('buatkan 3D model robot humanoid realistis'), { min: 12, max: 20 });
  const spec = {
    object: 'humanoid',
    size: [500, 250, 1500],
    parts: [
      { name: 'torso', role: 'body', size: [300, 200, 500], pos: [0, 0, 500] },
      { name: 'head', role: 'head', size: [200, 200, 250], pos: [0, 0, 900] },
      { name: 'left_arm', role: 'arm', size: [80, 80, 300], pos: [-200, 0, 600] },
      { name: 'right_arm', role: 'arm', size: [80, 80, 300], pos: [200, 0, 600] },
    ],
  };
  const missing = quick.missingStructure('robot humanoid realistis', spec);
  assert.ok(missing.includes('legs'), 'a humanoid without legs must be incomplete');
  const completed = quick.completeHumanoid(spec, 'robot humanoid realistis');
  for (const name of ['left_thigh', 'right_thigh', 'left_shin', 'right_shin', 'left_foot', 'right_foot']) {
    assert.ok(completed.parts.some((part) => part.name === name), `missing completed part ${name}`);
  }
  assert.equal(quick.missingStructure('robot humanoid realistis', completed).includes('legs'), false);
});

test('generic detail pass adds shape-appropriate surface parts to any object', () => {
  const quick = require('../agent/quick_3d');
  const boxSpec = {
    object: 'control box',
    size: [200, 120, 80],
    parts: [
      { name: 'body', role: 'body', shape: 'box', size: [200, 120, 80], pos: [0, 0, 0] },
      { name: 'display', role: 'display', shape: 'box', size: [100, 4, 40], pos: [0, -58, 0] },
    ],
  };
  const boxed = quick.detailSpec(boxSpec, 'buatkan 3D model control box realistis');
  for (const name of ['body_panel', 'body_vent_1', 'body_fastener_1']) {
    assert.ok(boxed.parts.some((part) => part.name === name), `box detail missing ${name}`);
  }
  const roundSpec = {
    object: 'ceramic mug',
    size: [85, 85, 100],
    parts: [
      { name: 'body', role: 'body', shape: 'cyl', size: [85, 85, 100], pos: [0, 0, 0] },
      { name: 'handle', role: 'handle', shape: 'loop', size: [30, 50, 70], pos: [45, 0, 0] },
    ],
  };
  const round = quick.detailSpec(roundSpec, 'buatkan 3D model mug keramik realistis');
  assert.ok(round.parts.some((part) => part.name === 'body_trim'), 'curved object needs a trim');
  assert.ok(round.parts.some((part) => part.name === 'body_seam'), 'curved object needs a seam');
});

test('generated CAD scripts carry smooth normals and UVs for PBR surfaces', () => {
  const build = require('../agent/sculta_build');
  const script = build.generate(IPHONE_11_SPEC);
  assert.match(script, /smooth\(35\)/);
  assert.match(script, /unwrap\(45, 0\.01\)/);
  assert.match(script, /bevel\(all,/);
});

test('context-aware shape pass removes boxes from organic objects but keeps flat devices', () => {
  const quick = require('../agent/quick_3d');
  const organic = {
    object: 'organic creature',
    size: [100, 80, 120],
    parts: [
      { name: 'body', role: 'body', shape: 'box', size: [100, 80, 120], pos: [0, 0, 0] },
      { name: 'left_leg', role: 'leg', shape: 'box', size: [20, 20, 60], pos: [-30, 0, -30] },
      { name: 'head', role: 'head', shape: 'box', size: [60, 60, 60], pos: [0, 0, 70] },
    ],
  };
  const rounded = quick.deboxSpec(organic, 'buatkan 3D model kucing realistis');
  assert.equal(rounded.parts.find((part) => part.name === 'body').shape, 'ellipsoid');
  assert.equal(rounded.parts.find((part) => part.name === 'left_leg').shape, 'cyl');
  assert.equal(rounded.parts.find((part) => part.name === 'head').shape, 'ellipsoid');

  const phone = {
    object: 'phone',
    size: [76, 8, 151],
    parts: [{ name: 'body', role: 'body', shape: 'box', size: [76, 8, 151], pos: [0, 0, 0] }],
  };
  assert.equal(quick.deboxSpec(phone, 'buatkan 3D model smartphone').parts[0].shape, 'box');
});
