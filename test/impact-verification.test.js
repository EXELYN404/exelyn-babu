'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loop = require('../agent/modern_loop');
const impact = require('../agent/impact_tests');
const repoMap = require('../agent/repo_map');

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-impact-'));
  fs.writeFileSync(path.join(root, 'math.test.js'), [
    "const assert = require('node:assert/strict');",
    "const sum = require('./math');",
    "assert.equal(sum(2, 3), 5);",
  ].join('\n'));
  return root;
}

async function run(root, body, events) {
  let calls = 0;
  const previous = process.env.EXELYN_IMPACT_TEST_COMMAND;
  process.env.EXELYN_IMPACT_TEST_COMMAND = 'node {files}';
  try {
  return await loop.runJson('perbaiki math.js', {
    workspace: root,
    isSubagent: true,
    maxSteps: 8,
    autoApprove: true,
    fullAccess: true,
    judge: false,
    autoSkills: false,
    designLintGate: false,
    tools: ['write_file', 'read_file'],
    onEvent: (event) => events.push(event),
    callModel: async () => {
      calls += 1;
      if (calls === 1) return JSON.stringify({ action: 'write_file', args: { path: 'math.js', content: body } });
      return JSON.stringify({ action: 'read_file', args: { path: 'math.js' } });
    },
  });
  } finally {
    if (previous == null) delete process.env.EXELYN_IMPACT_TEST_COMMAND;
    else process.env.EXELYN_IMPACT_TEST_COMMAND = previous;
  }
}

test('automatic impact verification runs the related test after a code change', async () => {
  const root = workspace();
  const events = [];
  try {
    const result = await run(root, 'module.exports = (a, b) => a + b;\n', events);
    assert.equal(result.success, true);
    const verification = events.find((event) => event.type === 'verification' && event.impact);
    assert.ok(verification);
    assert.equal(verification.ok, true);
    assert.match(verification.command, /math\.test\.js/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic impact verification blocks a final answer when the related test fails', async () => {
  const root = workspace();
  const events = [];
  try {
    const result = await run(root, 'module.exports = (a, b) => a - b;\n', events);
    const verification = events.find((event) => event.type === 'verification' && event.impact);
    assert.ok(verification);
    assert.equal(verification.ok, false);
    assert.doesNotMatch(String(result.output), /^Selesai\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('impact planning normalizes absolute changed paths before selecting tests', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-impact-abs-'));
  try {
    fs.writeFileSync(path.join(root, 'math.js'), 'module.exports = (a, b) => a + b;\n');
    fs.writeFileSync(path.join(root, 'math.test.js'), "const sum = require('./math');\n");
    const info = impact.plan({ workspace: root, changedFiles: [path.join(root, 'math.js')] });
    assert.deepEqual(info.changed, ['math.js']);
    assert.deepEqual(info.tests, ['math.test.js']);
    assert.equal(info.fallback, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a new file does not inherit unrelated tests through a loose import match', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-impact-new-'));
  try {
    fs.writeFileSync(path.join(root, 'tui.js'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(root, 'tui-usage.test.js'), "const tui = require('./tui');\n");
    fs.writeFileSync(path.join(root, 'tui-probe-tmp.js'), 'const value = 1;\n');
    const changed = path.join(root, 'tui-probe-tmp.js');
    const info = impact.plan({ workspace: root, changedFiles: [changed] });
    assert.deepEqual(info.tests, []);
    assert.equal(info.fallback, true);
    assert.deepEqual(repoMap.impact(changed, { workspace: root }, 80).dependents, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic impact verification skips a redundant test run after a successful script check', async () => {
  const root = workspace();
  const events = [];
  let calls = 0;
  try {
    const result = await loop.runJson('buat math.js', {
      workspace: root,
      isSubagent: true,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      designLintGate: false,
      autoFinalize: false,
      tools: ['write_file', 'run_command'],
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'write_file', args: { path: 'math.js', content: "console.log('ok');\n" } });
        if (calls === 2) return JSON.stringify({ action: 'run_command', args: { command: 'node math.js' } });
        return JSON.stringify({ action: 'final', answer: 'Selesai: math.js dibuat dan dijalankan.' });
      },
    });
    assert.equal(result.success, true);
    assert.equal(events.filter((event) => event.type === 'verification' && event.impact).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
