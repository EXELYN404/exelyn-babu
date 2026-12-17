'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const stages = require('../agent/sculta_stages');

const SCRIPT = `units("mm")
_g = gear(20, m=2.3077, h=10, bore=0)
_hub = cyl(14, 8, at=(0,0,9))
_body = cut(add(_g, _hub), cyl(6, 40, at=(0,0,7)))
_holes = radial(cyl(3, 12, at=(21,0,7)), 6)
gear_20t = cut(_body, _holes)`;

test('stage planning keeps setup lines out of the build and numbers every part', () => {
  const plan = stages.planStages(SCRIPT);
  assert.equal(plan.preamble.length, 1);
  assert.match(plan.preamble[0], /^units/);
  assert.equal(plan.stages.length, 5);
  assert.deepEqual(plan.stages.map((stage) => stage.index), [1, 2, 3, 4, 5]);
  assert.equal(plan.stages.every((stage) => stage.total === 5), true);
  assert.equal(plan.stages[0].code.startsWith('units("mm")'), true);
});

test('intermediate stages expose underscore locals so every step can export', () => {
  const plan = stages.planStages(SCRIPT);
  assert.match(plan.stages[0].code, /stage_1 = gear\(20/);
  assert.match(plan.stages[2].code, /stage_3 = cut\(add\(_g, _hub\)/);
  assert.equal(/^_/m.test(plan.stages[2].code.split('\n').pop()), false);
});

test('stages are classified by the geometry operation they introduce', () => {
  const plan = stages.planStages(SCRIPT);
  assert.deepEqual(plan.stages.map((stage) => stage.kind), ['primitive', 'primitive', 'boolean', 'pattern', 'boolean']);
  assert.equal(stages.classify('a = box(1,1,1)'), 'primitive');
  assert.equal(stages.classify('b = radial(cyl(2,4), 6)'), 'pattern');
});

test('sculta report parsing aggregates bounding box and triangle counts', () => {
  const report = stages.parseReport(JSON.stringify({
    ok: true,
    parts: {
      a: { size: [10, 20, 5], verts: 100, tris: 50, watertight: true },
      b: { size: [8, 12, 9], verts: 20, tris: 10, watertight: true },
    },
  }));
  assert.deepEqual(report.size, [10, 20, 9]);
  assert.equal(report.tris, 60);
  assert.equal(report.verts, 120);
  assert.equal(report.watertight, true);
  assert.equal(stages.parseReport('noise'), null);
});

test('web paths stay inside the model directory', () => {
  const root = path.join(__dirname, '..', 'memory', 'sculta');
  assert.equal(stages.toWebPath(path.join(root, 'x.glb')), '/models/x.glb');
  assert.equal(stages.toWebPath(path.join(__dirname, '..', 'secrets.txt')), '');
  assert.equal(stages.toWebPath(''), '');
});

test('build events reach file sinks and in-process listeners', () => {
  const file = path.join(require('os').tmpdir(), `exelyn-events-${Date.now()}.jsonl`);
  const seen = [];
  const stop = stages.onScultaEvent((event) => seen.push(event.type));
  const previous = process.env.EXELYN_EVENT_FILE;
  process.env.EXELYN_EVENT_FILE = file;
  try {
    stages.emitScultaEvent({ type: 'sculta:build_step', index: 1 });
    assert.deepEqual(seen, ['sculta:build_step']);
    assert.match(fs.readFileSync(file, 'utf8'), /sculta:build_step/);
  } finally {
    stop();
    if (previous === undefined) delete process.env.EXELYN_EVENT_FILE;
    else process.env.EXELYN_EVENT_FILE = previous;
    try { fs.unlinkSync(file); } catch {}
  }
});

test('literal assignments stay out of the build stages', () => {
  const plan = stages.planStages('units("mm")\n_g = gear(16, m=2, h=8, bore=6)\n_name = "gear16"');
  assert.equal(plan.stages.length, 1);
  assert.equal(plan.preamble.includes('_name = "gear16"'), true);
});
