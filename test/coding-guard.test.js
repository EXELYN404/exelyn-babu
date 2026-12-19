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
    assert.match(gate.message, /HAS NOT CHANGED ANY FILE/);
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
    assert.match(blocked.message, /NOT VERIFIED/);

    state.steps.push({ role: 'run_command', status: 'done' });
    const passed = coding.codingGate(state, { workspace }, state.input);
    assert.equal(passed.ok, true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('running or testing a script does not require a code edit', () => {
  const state = { input: 'jalankan script python', history: [], savedFiles: [], steps: [], workingMemory: { continuation: false } };
  assert.equal(coding.isCodingMutation('jalankan script python', state), false);
  assert.equal(coding.isCodingMutation('buat script python', state), true);
});

test('a question turn ignores coding history from a different task', () => {
  const state = {
    input: 'apa itu closure?',
    history: [{ role: 'user', content: 'perbaiki bug hitung.py' }],
    workingMemory: { goal: 'apa itu closure?', continuation: false },
    savedFiles: [],
    steps: [],
    observations: [],
  };
  assert.equal(coding.isCodingMutation(state.input, state, {}), false);
});

test('apply_patch counts as an edit and needs verification', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'app.js'), 'console.log(1)\n');
    const state = {
      input: 'patch app.js',
      history: [],
      savedFiles: ['app.js'],
      steps: [{ role: 'apply_patch', status: 'done' }],
      observations: [],
    };
    const blocked = coding.codingGate(state, { workspace }, state.input);
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /NOT VERIFIED/);
    state.steps.push({ role: 'run_command', status: 'done' });
    assert.equal(coding.codingGate(state, { workspace }, state.input).ok, true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a deleted code file still needs verification', () => {
  const state = {
    input: 'hapus file.py',
    history: [],
    savedFiles: [],
    steps: [{ role: 'delete_file', status: 'done' }],
    observations: [],
  };
  const blocked = coding.codingGate(state, { workspace: process.cwd() }, state.input);
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /NOT VERIFIED/);
  state.steps.push({ role: 'run_command', status: 'done' });
  assert.equal(coding.codingGate(state, { workspace: process.cwd() }, state.input).ok, true);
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
        { role: 'run_command', status: 'done', summary: 'File written: hello.js (21 characters)' },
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
    assert.match(gate.message, /STILL HAS AN ERROR/);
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
  assert.match(hint.hint, /already bytes/);
  assert.match(coding.repairText('ERROR: timeout setelah 8000 ms'), /command is hanging/);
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
    assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'coding' && /NOT VERIFIED/.test(event.message)));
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

test('a requested file must exist with the exact name', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'app.js'), "console.log('ok')\n");
    fs.writeFileSync(path.join(workspace, 'README.md'), '# App\n\nTiny.\n');
    const state = {
      input: 'Create app.js and README.md and a LICENSE file. Include install and usage in README.md.',
      history: [],
      savedFiles: ['app.js', 'README.md'],
      steps: [
        { role: 'write_file', status: 'done' },
        { role: 'run_command', status: 'done' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, false);
    assert.match(gate.message, /REQUESTED FILE MISSING OR EMPTY: LICENSE/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a substantial README requirement blocks a thin README', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'app.js'), "console.log('ok')\n");
    fs.writeFileSync(path.join(workspace, 'README.md'), '# App\n\nTiny.\n');
    const state = {
      input: 'Create app.js and a substantial README.md with install, usage, examples, and project structure.',
      history: [],
      savedFiles: ['app.js', 'README.md'],
      steps: [
        { role: 'write_file', status: 'done' },
        { role: 'run_command', status: 'done' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, false);
    assert.match(gate.message, /README IS TOO SHORT/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a Node built-ins only task rejects external dependencies', () => {
  const workspace = tempWorkspace();
  try {
    fs.writeFileSync(path.join(workspace, 'app.js'), "console.log('ok')\n");
    fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({
      name: 'demo',
      version: '1.0.0',
      scripts: { test: 'jest' },
      devDependencies: { jest: '^30.0.0' },
    }, null, 2));
    const state = {
      input: 'Create app.js and package.json using only Node built-ins. Run node:test.',
      history: [],
      savedFiles: ['app.js', 'package.json'],
      steps: [
        { role: 'write_file', status: 'done' },
        { role: 'run_command', status: 'done' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, false);
    assert.match(gate.message, /DEPENDENCY CONSTRAINT VIOLATED: package\.json declares jest/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a deliverable with exact files and no dependencies passes', () => {
  const workspace = tempWorkspace();
  try {
    const readme = [
      '# Demo',
      '',
      '## Install',
      '',
      'Run `npm install` and then `npm test`. This project has no runtime dependencies and uses only Node built-ins.',
      '',
      '## Usage',
      '',
      'Run `node app.js` to print the demo output. The CLI accepts one optional argument.',
      '',
      '## Examples',
      '',
      '```bash',
      'node app.js',
      'npm test',
      '```',
      '',
      '## Project structure',
      '',
      '- `app.js` — entry point',
      '- `test/app.test.js` — tests',
      '',
      '## License',
      '',
      'MIT. This demo is intentionally small so the documented commands stay reproducible.',
      '',
      '## Verification',
      '',
      'Run `npm test` before publishing. The test command uses the built-in Node test runner and exits non-zero on failure.',
    ].join('\n');
    fs.writeFileSync(path.join(workspace, 'app.js'), "console.log('ok')\n");
    fs.writeFileSync(path.join(workspace, 'README.md'), readme);
    fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({
      name: 'demo',
      version: '1.0.0',
      type: 'module',
      scripts: { test: 'node --test' },
    }, null, 2));
    const state = {
      input: 'Create app.js, README.md, and package.json using only Node built-ins. README.md must include install, usage, examples, and project structure.',
      history: [],
      savedFiles: ['app.js', 'README.md', 'package.json'],
      steps: [
        { role: 'write_file', status: 'done' },
        { role: 'run_command', status: 'done' },
      ],
      observations: [],
    };
    const gate = coding.codingGate(state, { workspace }, state.input);
    assert.equal(gate.ok, true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('framework names are not treated as requested files', () => {
  const input = 'Create a Node.js CLI with package.json, src/cli.js, README.md, LICENSE, .gitignore, and .github/workflows/ci.yml.';
  assert.deepEqual(coding.requestedFiles(input), [
    'package.json',
    'src/cli.js',
    'README.md',
    'LICENSE',
    '.gitignore',
    '.github/workflows/ci.yml',
  ]);
});
