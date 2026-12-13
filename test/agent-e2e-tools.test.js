'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const loop = require('../agent/modern_loop');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-agent-e2e-'));
}

function fakeModel(responses) {
  let index = 0;
  return async () => responses[Math.min(index++, responses.length - 1)];
}

test('agent reads, edits, runs, and finishes a real coding task', async () => {
  const workspace = tempWorkspace();
  const file = path.join(workspace, 'calculator.js');
  fs.writeFileSync(file, 'function add(a, b) { return a - b; }\nconsole.log(add(40, 2));\n');
  try {
    const result = await loop.run('Perbaiki calculator.js agar add(40, 2) menghasilkan 42, lalu jalankan.', {
      workspace,
      maxSteps: 8,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: fakeModel([
        JSON.stringify({ action: 'read_file', args: { path: 'calculator.js' } }),
        JSON.stringify({ action: 'edit_file', args: { path: 'calculator.js', old_string: 'a - b', new_string: 'a + b' } }),
        JSON.stringify({ action: 'run_command', args: { command: 'node calculator.js' } }),
        JSON.stringify({ action: 'final', answer: 'calculator.js diperbaiki; add(40, 2) menghasilkan 42.' }),
      ]),
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.match(result.output, /42/);
    assert.match(fs.readFileSync(file, 'utf8'), /a \+ b/);
    assert.deepEqual(result.savedFiles, ['calculator.js']);
    assert.ok(result.steps.some((step) => step.role === 'run_command' && step.ok === true));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('agent recovers from a failed command and verifies the fix', async () => {
  const workspace = tempWorkspace();
  const file = path.join(workspace, 'check.js');
  fs.writeFileSync(file, 'process.exit(1);\n');
  try {
    const result = await loop.run('Perbaiki check.js sampai exit 0.', {
      workspace,
      maxSteps: 8,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: fakeModel([
        JSON.stringify({ action: 'run_command', args: { command: 'node check.js' } }),
        JSON.stringify({ action: 'write_file', args: { path: 'check.js', content: 'console.log("fixed");\n' } }),
        JSON.stringify({ action: 'run_command', args: { command: 'node check.js' } }),
        JSON.stringify({ action: 'final', answer: 'check.js sudah exit 0 dan mencetak fixed.' }),
      ]),
    });
    assert.equal(result.success, true);
    assert.ok(result.steps.some((step) => step.role === 'run_command' && step.ok === false));
    assert.ok(result.steps.some((step) => step.role === 'run_command' && step.ok === true));
    assert.match(result.output, /fixed/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('native tool loop writes a file and finishes with the finish tool', async () => {
  const provider = require('../provider/router');
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const workspace = tempWorkspace();
  let turn = 0;
  provider.supportsNativeTools = () => true;
  provider.chat = async () => {
    turn += 1;
    if (turn === 1) {
      return {
        content: null,
        tool_calls: [{
          id: 'call-write',
          type: 'function',
          function: { name: 'write_file', arguments: JSON.stringify({ path: 'native.txt', content: 'native ok\n' }) },
        }],
        message: {},
      };
    }
    return {
      content: null,
      tool_calls: [{
        id: 'call-finish',
        type: 'function',
        function: { name: 'finish', arguments: JSON.stringify({ message: 'File native.txt dibuat.' }) },
      }],
      message: {},
    };
  };
  try {
    const result = await loop.runNative('Buat native.txt lalu selesai.', {
      workspace,
      maxSteps: 5,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
    });
    assert.equal(result.success, true);
    assert.match(result.output, /native\.txt/);
    assert.equal(fs.readFileSync(path.join(workspace, 'native.txt'), 'utf8'), 'native ok\n');
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
