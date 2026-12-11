'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const coding = require('../agent/coding_guard');
const loop = require('../agent/modern_loop');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-coding-'));
}

function fakeModel(responses) {
  let index = 0;
  return async () => responses[Math.min(index++, responses.length - 1)];
}

test('a coding task cannot finish from audit/read steps alone', () => {
  const workspace = tempWorkspace();
  try {
    const state = {
      input: 'buat file hitung.py yang menjumlahkan dua angka',
      history: [],
      savedFiles: [],
      steps: [{ role: 'read_file', status: 'done' }],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, false);
    assert.equal(gate.kind, 'coding');
    assert.match(gate.message, /BELUM MENGUBAH FILE/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('an edited code file needs verification before final', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'hitung.py'), 'print(1)\n');
    const state = {
      input: 'buat file hitung.py',
      history: [],
      savedFiles: ['hitung.py'],
      steps: [{ role: 'write_file', status: 'done' }],
      observations: [],
    };
    const blocked = coding.codingGate(state, { workspace }, state.input);
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /BELUM DIVERIFIKASI/);

    state.steps.push({ role: 'run_command', status: 'done' });
    const passed = coding.codingGate(state, { workspace }, state.input);
    assert.equal(passed.ok, true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a write performed through run_command counts as an edit and can be verified', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'hello.js'), "console.log('halo')\n");
    const state = {
      input: 'buat file hello.js lalu jalankan',
      history: [],
      savedFiles: ['hello.js'],
      steps: [
        { role: 'run_command', status: 'done', summary: 'File ditulis: hello.js (21 karakter)' },
        { role: 'run_command', status: 'done', summary: 'exit=0 [sandbox]' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a syntax error in an edited file blocks final with file and line context', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'hitung.py'), 'def broken(:\n  pass\n');
    const state = {
      input: 'perbaiki error hitung.py',
      history: [],
      savedFiles: ['hitung.py'],
      steps: [
        { role: 'write_file', status: 'done' },
        { role: 'run_command', status: 'done' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, false);
    assert.match(gate.message, /KODE MASIH ERROR/);
    assert.match(gate.message, /hitung\.py/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('repair hints name the traceback target and the bytes/encode mistake', () => {
  const hint = coding.repairHint([
    'Traceback (most recent call last):',
    '  File "/tmp/hitung.py", line 27, in <module>',
    '    self._input.encode(self.stdin.encoding)',
    "AttributeError: 'bytes' object has no attribute 'encode'",
  ].join('\n'));
  assert.equal(hint.file, '/tmp/hitung.py');
  assert.equal(hint.line, '27');
  assert.equal(hint.type, 'AttributeError');
  assert.match(hint.hint, /sudah bytes/);
  assert.match(coding.repairText('ERROR: timeout setelah 8000 ms'), /Perintah menggantung/);
});

test('the loop rejects a code final until the script is run after the edit', async () => {
  const workspace = tempWorkspace();
  const events = [];
  try {
    const result = await loop.run('buat file hitung.py yang mencetak 1', {
      workspace,
      maxSteps: 8,
      judge: false,
      autoApprove: true,
      onEvent: (event) => events.push(event),
      callModel: fakeModel([
        '{"action":"write_file","args":{"path":"hitung.py","content":"print(1)\\n"}}',
        '{"action":"final","answer":"Selesai."}',
        '{"action":"run_command","args":{"command":"python3 hitung.py"}}',
        '{"action":"final","answer":"Selesai: hitung.py berjalan dan mencetak 1."}',
      ]),
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.match(result.output, /mencetak 1/);
    assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'coding' && /BELUM DIVERIFIKASI/.test(event.message)));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('project facts detect package scripts and pytest', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({
      scripts: { test: 'node --test', lint: 'eslint .', build: 'node build.js' },
    }));
    fs.writeFileSync(path.join(workspace, 'pytest.ini'), '[pytest]\n');
    const facts = coding.projectFacts({ workspace });
    assert.ok(facts.verifyCommands.includes('npm test'));
    assert.ok(facts.verifyCommands.includes('npm run lint'));
    assert.ok(facts.verifyCommands.includes('pytest -q'));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
