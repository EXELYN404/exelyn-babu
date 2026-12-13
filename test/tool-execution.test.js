'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tools = require('../agent/modern_tools');

function workspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tools-'));
}

test('run_command reports success with exit=0', async () => {
  const result = await tools.execute('run_command', { command: 'printf ok' }, { workspace: workspace() });
  assert.match(result, /exit=0/);
  assert.match(result, /ok/);
});

test('run_command rejects a non-zero exit so the agent can recover', async () => {
  await assert.rejects(
    tools.execute('run_command', { command: 'printf boom; exit 3' }, { workspace: workspace() }),
    (err) => {
      assert.match(err.message, /exit=3/);
      assert.match(err.message, /boom/);
      assert.equal(err.exitCode, 3);
      return true;
    }
  );
});

test('run_script rejects a non-zero exit', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'fail.sh'), '#!/bin/sh\necho script-failed\nexit 7\n');
  await assert.rejects(
    tools.execute('run_script', { path: 'fail.sh' }, { workspace: dir }),
    /exit=7/
  );
});

test('every native schema only advertises its own arguments', () => {
  const schemas = tools.nativeSchemas(null, { toolsets: 'all' });
  assert.equal(schemas.length, tools.TOOLS.length);
  for (const schema of schemas) {
    const tool = tools.get(schema.function.name);
    const expected = Object.keys(JSON.parse(tool.args || '{}')).sort();
    const actual = Object.keys(schema.function.parameters.properties).sort();
    assert.deepEqual(actual, expected, `${tool.name} schema properties`);
  }
});

test('git_commit rejects when git itself fails', async () => {
  await assert.rejects(
    tools.execute('git_commit', { message: 'smoke' }, { workspace: workspace() }),
    /git failed/
  );
});

test('run_command timeout is capped for hanging Termux API commands', () => {
  const tools = require('../agent/modern_tools');
  assert.equal(tools.commandTimeoutMs('termux-battery-status', 120000), 8000);
  assert.equal(tools.commandTimeoutMs('python app.py', 120000), 120000);
  assert.equal(tools.commandTimeoutMs('npm run build', 120000), 120000);
});

test('edit_file rejects an ambiguous match unless replace_all is set', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'x\nx\n');
  await assert.rejects(
    tools.execute('edit_file', { path: 'a.js', old: 'x', new: 'y' }, { workspace: dir, autoApprove: true }),
    /appears 2 times/
  );
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'x\nx\n');
  await tools.execute('edit_file', { path: 'a.js', old: 'x', new: 'y', replace_all: true }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'y\ny\n');
});

test('run_command forwards stdin and temporary environment variables', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  try {
    const result = await tools.execute('run_command', {
      command: 'cat && node -e "console.log(process.env.EXELYN_TEST_ENV)"',
      stdin: 'stdin-ok\n',
      env: { EXELYN_TEST_ENV: 'env-ok' },
    }, { workspace: workspace() });
    assert.match(result, /stdin-ok/);
    assert.match(result, /env-ok/);
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
  }
});

test('full access allows absolute paths outside the project', () => {
  const tools = require('../agent/modern_tools');
  const outside = path.join(os.tmpdir(), 'exelyn-full-access.txt');
  assert.throws(() => tools.safePath(outside, {}));
  assert.equal(tools.safePath(outside, { fullAccess: true }), outside);
});

test('undo_edit walks back file checkpoints and can remove a newly created file', async () => {
  const dir = workspace();
  await tools.execute('write_file', { path: 'a.js', content: 'one\n' }, { workspace: dir, autoApprove: true });
  await tools.execute('edit_file', { path: 'a.js', old: 'one', new: 'two' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'two\n');
  const first = await tools.execute('undo_edit', { path: 'a.js' }, { workspace: dir, autoApprove: true });
  assert.match(first, /Undo/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'one\n');
  await tools.execute('undo_edit', { path: 'a.js' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.existsSync(path.join(dir, 'a.js')), false);
  await assert.rejects(
    tools.execute('undo_edit', { path: 'a.js' }, { workspace: dir, autoApprove: true }),
    /Tidak ada checkpoint/
  );
});

test('shell_session keeps cwd and environment across commands', async () => {
  const dir = workspace();
  fs.mkdirSync(path.join(dir, 'src'));
  const ctx = { workspace: dir, autoApprove: true, sessionId: 'shell-test' };
  try {
    await tools.execute('shell_session', { command: 'cd src && export EXELYN_SHELL_KEPT=yes' }, ctx);
    const result = await tools.execute('shell_session', { command: 'pwd; printf "|%s" "$EXELYN_SHELL_KEPT"' }, ctx);
    assert.match(result, /src/);
    assert.match(result, /\|yes/);
  } finally {
    await tools.execute('shell_session', { reset: true }, ctx);
    require('../agent/shell_session').closeAll();
  }
});

test('shell_session reports non-zero exits and resets cleanly', async () => {
  const ctx = { workspace: workspace(), autoApprove: true, sessionId: 'shell-fail' };
  try {
    await assert.rejects(
      tools.execute('shell_session', { command: 'printf boom; false' }, ctx),
      /exit=1/
    );
    const reset = await tools.execute('shell_session', { reset: true }, ctx);
    assert.match(reset, /reset/i);
  } finally {
    require('../agent/shell_session').closeAll();
  }
});
