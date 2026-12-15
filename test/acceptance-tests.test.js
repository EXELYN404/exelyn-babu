'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const acceptance = require('../agent/acceptance_tests');

const TASK = `Implement render(template, data).\nContoh:\n- render('Halo {{name}}', {name:'Ada'}) → Halo Ada`;

function workspace(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acceptance-'));
  fs.writeFileSync(path.join(root, 'template.js'), source);
  return root;
}

const TEST_CODE = JSON.stringify({
  file: '.exelyn-acceptance.test.js',
  code: [
    "const assert = require('node:assert/strict');",
    "const { render } = require('../template');",
    "assert.equal(render('Halo {{name}}', { name: 'Ada' }), 'Halo Ada');",
  ].join('\n'),
});

test('acceptance tests pass for an implementation that matches the examples', async () => {
  const root = workspace("module.exports = { render: (t, d) => t.replace('{{name}}', d.name || '') };\n");
  try {
    const result = await acceptance.run({ input: TASK, savedFiles: ['template.js'] }, {
      workspace: root,
      acceptanceModel: async () => TEST_CODE,
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(fs.existsSync(path.join(root, '.exelyn-acceptance.test.js')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance tests fail for an implementation that ignores the examples', async () => {
  const root = workspace('module.exports = { render: (t) => t };\n');
  try {
    const result = await acceptance.run({ input: TASK, savedFiles: ['template.js'] }, {
      workspace: root,
      acceptanceModel: async () => TEST_CODE,
    });
    assert.equal(result.ok, false);
    assert.match(result.output, /AssertionError|Expected values/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance tests skip tasks without explicit examples', async () => {
  const root = workspace('module.exports = {};\n');
  try {
    const result = await acceptance.run({ input: 'buat aplikasi', savedFiles: ['template.js'] }, { workspace: root });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance test parser accepts fenced JSON and rejects prose', () => {
  assert.equal(acceptance.parseGenerated('```json\n{"code":"assert.ok(true)"}\n```').code, 'assert.ok(true)');
  assert.equal(acceptance.parseGenerated('no test here'), null);
});

function pythonWorkspace(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acceptance-py-'));
  fs.writeFileSync(path.join(root, 'math_utils.py'), source);
  return root;
}

const PY_TASK = 'Implementasikan add(a, b).\nContoh:\n- add(2, 3) → 5';
const PY_TEST = JSON.stringify({
  file: '.exelyn-acceptance.test.py',
  code: 'from math_utils import add\nassert add(2, 3) == 5\n',
});

test('acceptance tests run Python examples', async () => {
  const root = pythonWorkspace('def add(a, b):\n    return a + b\n');
  try {
    const result = await acceptance.run({ input: PY_TASK, savedFiles: ['math_utils.py'] }, {
      workspace: root,
      acceptanceModel: async () => PY_TEST,
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(fs.existsSync(path.join(root, '.exelyn-acceptance.test.py')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance tests fail Python implementations that ignore examples', async () => {
  const root = pythonWorkspace('def add(a, b):\n    return a - b\n');
  try {
    const result = await acceptance.run({ input: PY_TASK, savedFiles: ['math_utils.py'] }, {
      workspace: root,
      acceptanceModel: async () => PY_TEST,
    });
    assert.equal(result.ok, false);
    assert.match(result.output, /AssertionError/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
