'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKILL_FILE = path.join(ROOT, 'skills', 'sculta-cad-precision', 'SKILL.md');
const BIN = path.join(ROOT, 'tools', 'sculta', process.platform === 'win32' ? 'sculta.exe' : 'sculta');

function skillText() {
  return fs.readFileSync(SKILL_FILE, 'utf8');
}

function recipeFromSkill() {
  const block = skillText().split('```sculta').find((part) => part.includes('verified-recipe: phone'));
  assert.ok(block, 'skill must carry the verified phone recipe');
  return block.split('```')[0].replace('# verified-recipe: phone', '').trim();
}

test('skill file declares its frontmatter and the four mandatory rules', () => {
  const text = skillText();
  assert.match(text, /^---\nname: sculta-cad-precision/);
  for (const heading of ['Spec-Driven Decomposition', 'Anti-Primitive-Box Rule', 'Exact Coordinates and Boolean Rules', 'Self-Verification Gate']) {
    assert.ok(text.includes(heading), `missing rule: ${heading}`);
  }
  assert.ok(/6.12 named sub-components/.test(text));
  assert.ok(/bevel\(vertical/.test(text));
});

test('system prompt carries the CAD precision protocol in full and compact modes', () => {
  const prompt = require('../agent/system_prompt');
  const full = prompt.staticPrompt({ role: 'agent' });
  const compact = prompt.staticPrompt({ role: 'agent', compact: true });
  for (const marker of ['DECOMPOSE FIRST', 'NEVER SHIP A SINGLE PRIMITIVE', 'COMPUTE COORDINATES', 'SELF-VERIFY']) {
    assert.ok(full.includes(marker), `full prompt missing ${marker}`);
  }
  assert.ok(compact.includes('bevel(vertical'), 'compact prompt must show the rounded-shell skeleton');
  assert.ok(compact.includes('sculta-cad-precision'), 'compact prompt must point at the skill');
  assert.ok(compact.length < 4000, `compact prompt must stay small, got ${compact.length}`);
  assert.ok(prompt.CAD_PRECISION_PROTOCOL.includes('SELF-VERIFY'));
  assert.ok(prompt.SCULTA_PATTERN.includes('screen_glass'));
});

test('intent gate demands decomposition before the first 3D build', () => {
  const gate = require('../agent/tool_intent_gate');
  const text = gate.check({ input: 'buatkan model 3d iphone 18 promax' }, { tools: ['sculta_model'] }, 'write_file');
  assert.ok(text, 'gate must fire for a 3D request');
  assert.match(text, /6-12 named parts/);
  assert.match(text, /one box or one cylinder is not a deliverable/);
  assert.match(text, /bevel\(vertical/);
  assert.equal(gate.check({ input: 'buatkan model 3d iphone 18 promax', scultaUsed: true }, { tools: ['sculta_model'] }, 'write_file'), null);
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

test('the compact prompt pattern builds a multi-part model', { skip: !fs.existsSync(BIN) }, () => {
  const block = require('../agent/system_prompt').SCULTA_PATTERN.split('keep the order):')[1].trim();
  assert.ok(block.startsWith('units("mm")'), 'compact pattern must start with units');
  const out = execFileSync(BIN, ['eval', '--strict', '--scene', '--json', '-'], {
    input: block,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const report = JSON.parse(out.split('\n').reverse().find((row) => row.trim().startsWith('{')));
  assert.equal(report.ok, true);
  const parts = Object.keys(report.parts || {});
  assert.deepEqual(parts.sort(), ['camera_glass', 'frame', 'screen_glass']);
  for (const part of Object.values(report.parts)) assert.equal(part.watertight, true);
});

test('the recipe shipped in the skill builds watertight with real detail', { skip: !fs.existsSync(BIN) }, () => {
  const script = recipeFromSkill();
  const out = execFileSync(BIN, ['eval', '--strict', '--scene', '--json', '-'], {
    input: script,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const line = out.split('\n').reverse().find((row) => row.trim().startsWith('{'));
  assert.ok(line, 'sculta must return a json report');
  const report = JSON.parse(line);
  assert.equal(report.ok, true);
  const parts = Object.values(report.parts || {});
  assert.ok(parts.length >= 3, `expected at least 3 parts, got ${parts.length}`);
  for (const part of parts) {
    assert.equal(part.watertight, true, `${part} must be watertight`);
    assert.equal(part.non_manifold_edges, 0);
  }
  const tris = parts.reduce((total, part) => total + (part.tris || 0), 0);
  assert.ok(tris >= 1500, `expected >= 1500 tris, got ${tris}`);
  const body = parts.find((part) => part.size && part.size[0] > 70);
  assert.ok(body, 'the body part must span the phone envelope');
  assert.ok(Math.abs(body.size[0] - 78.6) < 2 && Math.abs(body.size[1] - 163) < 2, `unexpected body size ${body.size}`);
});
