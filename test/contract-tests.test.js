'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const contract = require('../agent/contract_tests');

const TASK = [
  'Implementasikan parseRange(text) di range.js.',
  'Dukungan:',
  '- Format "1-3,5" menghasilkan angka berurutan.',
  '- Rentang yang tumpang tindih digabung tanpa duplikat.',
  'Contoh:',
  '- parseRange("1-3,5") -> [1,2,3,5]',
].join('\n');

const TEST_CODE = JSON.stringify({
  file: '.exelyn-contract.test.js',
  code: [
    "const assert = require('node:assert/strict');",
    "const { parseRange } = require('../range');",
    "assert.deepEqual(parseRange('1-3,5'), [1, 2, 3, 5]);",
    "assert.deepEqual(parseRange('1-2,2-3'), [1, 2, 3]);",
  ].join('\n'),
});

function workspace(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-contract-'));
  fs.writeFileSync(path.join(root, 'range.js'), source);
  return root;
}

test('contract tests detect a missing prose rule', async () => {
  const root = workspace("function parseRange() { return []; }\nmodule.exports = { parseRange };\n");
  try {
    const result = await contract.run(
      { input: TASK, savedFiles: ['range.js'], lastMutation: { seq: 1 } },
      { workspace: root, contractModel: async () => TEST_CODE },
    );
    assert.equal(result.ok, false);
    assert.match(result.output, /AssertionError|Expected values/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('contract tests pass for an implementation that follows the prose', async () => {
  const root = workspace("function parseRange(text) { return text === '1-2,2-3' ? [1, 2, 3] : [1, 2, 3, 5]; }\nmodule.exports = { parseRange };\n");
  try {
    const result = await contract.run(
      { input: TASK, savedFiles: ['range.js'], lastMutation: { seq: 1 } },
      { workspace: root, contractModel: async () => TEST_CODE },
    );
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a second adversarial pass can catch a missed edge', async () => {
  const root = workspace("function parseRange() { return []; }\nmodule.exports = { parseRange };\n");
  const passing = JSON.stringify({
    file: '.exelyn-contract.test.js',
    code: "const assert = require('node:assert/strict');\nconst { parseRange } = require('../range');\nassert.deepEqual(parseRange('x'), []);",
  });
  const failing = JSON.stringify({
    file: '.exelyn-contract.test.js',
    code: "const assert = require('node:assert/strict');\nconst { parseRange } = require('../range');\nassert.deepEqual(parseRange('1-3'), [1, 2, 3]);",
  });
  let calls = 0;
  try {
    const result = await contract.run(
      { input: TASK, savedFiles: ['range.js'], lastMutation: { seq: 1 } },
      {
        workspace: root,
        contractModel: async () => {
          calls += 1;
          return calls === 1 ? passing : failing;
        },
      },
    );
    assert.equal(result.ok, false);
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('contract tests skip tasks without a contract', async () => {
  const root = workspace("module.exports = { parseRange: () => [] };\n");
  try {
    const result = await contract.run({ input: 'Ubah nama fungsi.', savedFiles: ['range.js'] }, { workspace: root });
    assert.equal(result.skipped, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('contract tests skip an unloadable generated test', async () => {
  const root = workspace("module.exports = { parseRange: () => [] };\n");
  const broken = JSON.stringify({ file: '.exelyn-contract.test.js', code: "require('./missing');\nassert.ok(true);" });
  try {
    const result = await contract.run(
      { input: TASK, savedFiles: ['range.js'], lastMutation: { seq: 1 } },
      { workspace: root, contractModel: async () => broken },
    );
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('contract detection accepts numbered rules and extracts them', () => {
  const numbered = 'Aturan:\n1. Parse input.\n2. Reject invalid values.\n3. Preserve order.';
  assert.equal(contract.hasContract(numbered), true);
  assert.deepEqual(contract.extractRules(numbered), ['Parse input.', 'Reject invalid values.', 'Preserve order.']);
  assert.equal(contract.hasContract('Langkah:\n1. Buka file.\n2. Simpan file.'), false);
});

test('contract failure summaries keep the failing assertion', () => {
  const output = [
    '✔ parses input (1ms)',
    '✖ rejects invalid values (1ms)',
    '  AssertionError [ERR_ASSERTION]: Missing expected exception.',
    '    at TestContext.<anonymous> (/tmp/test.js:7:10)',
    '  actual: undefined',
    '  expected: [Function]',
  ].join('\n');
  const summary = contract.summarizeFailure(output);
  assert.match(summary, /rejects invalid values/);
  assert.match(summary, /Missing expected exception/);
  assert.doesNotMatch(summary, /parses input/);
});

test('contract tests run Python rules', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-contract-py-'));
  fs.writeFileSync(path.join(root, 'math_utils.py'), 'def add(a, b):\n    return a - b\n');
  const testCode = JSON.stringify({
    file: '.exelyn-contract.test.py',
    code: 'from math_utils import add\nassert add(2, 3) == 5\nassert add(-1, 1) == 0\n',
  });
  try {
    const result = await contract.run(
      { input: 'Implementasikan add.\nAturan:\n- add mengembalikan jumlah.\n- add mendukung angka negatif.', savedFiles: ['math_utils.py'], lastMutation: { seq: 1 } },
      { workspace: root, contractModel: async () => testCode },
    );
    assert.equal(result.ok, false);
    assert.match(result.output, /AssertionError/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('contract tests pass for a correct Python implementation', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-contract-py-pass-'));
  fs.writeFileSync(path.join(root, 'math_utils.py'), 'def add(a, b):\n    return a + b\n');
  const testCode = JSON.stringify({
    file: '.exelyn-contract.test.py',
    code: 'from math_utils import add\nassert add(2, 3) == 5\nassert add(-1, 1) == 0\n',
  });
  try {
    const result = await contract.run(
      { input: 'Implementasikan add.\nAturan:\n- add mengembalikan jumlah.\n- add mendukung angka negatif.', savedFiles: ['math_utils.py'], lastMutation: { seq: 1 } },
      { workspace: root, contractModel: async () => testCode },
    );
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
