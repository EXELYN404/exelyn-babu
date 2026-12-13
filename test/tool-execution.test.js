'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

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

test('apply_patch applies a unified diff and creates an undo checkpoint', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'one\n');
  require('child_process').execFileSync('git', ['init', '-q'], { cwd: dir });
  const patch = '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-one\n+two\n';
  const result = await tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true });
  assert.match(result, /Patch applied/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'two\n');
  await tools.execute('undo_edit', { path: 'a.js' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'one\n');
});

test('apply_patch rejects paths outside the workspace', async () => {
  const dir = workspace();
  const patch = '--- a/../outside.js\n+++ b/../outside.js\n@@ -1 +1 @@\n-one\n+two\n';
  await assert.rejects(
    tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true }),
    /outside/
  );
});

test('apply_patch falls back to patch outside a git repository', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'old\n');
  const patch = '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n';
  const result = await tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true });
  assert.match(result, /Patch applied/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'new\n');
});

test('insert_file inserts content at the requested line', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  await tools.execute('insert_file', { path: 'a.txt', line: 1, content: 'middle' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\nmiddle\ntwo\n');
  await tools.execute('insert_file', { path: 'a.txt', line: 0, content: 'first' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'first\none\nmiddle\ntwo\n');
});

test('multi_edit applies edits to multiple files atomically', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(dir, 'b.js'), 'const b = 1;\n');
  const result = await tools.execute('multi_edit', {
    edits: [
      { path: 'a.js', old: '1', new: '2' },
      { path: 'b.js', old: '1', new: '3' },
    ],
  }, { workspace: dir, autoApprove: true });
  assert.match(result, /Applied 2 edit/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'const a = 2;\n');
  assert.equal(fs.readFileSync(path.join(dir, 'b.js'), 'utf8'), 'const b = 3;\n');
});

test('multi_edit leaves every file unchanged when one edit fails', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(dir, 'b.js'), 'const b = 1;\n');
  await assert.rejects(tools.execute('multi_edit', {
    edits: [
      { path: 'a.js', old: '1', new: '2' },
      { path: 'b.js', old: 'missing', new: '3' },
    ],
  }, { workspace: dir, autoApprove: true }), /not found/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'const a = 1;\n');
  assert.equal(fs.readFileSync(path.join(dir, 'b.js'), 'utf8'), 'const b = 1;\n');
});

test('apply_patch supports structured add, update, and delete sections', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'one\n');
  fs.writeFileSync(path.join(dir, 'b.js'), 'old\n');
  const patch = [
    '*** Begin Patch',
    '*** Add File: c.js',
    '+const c = 3;',
    '*** Update File: a.js',
    '@@',
    '-one',
    '+two',
    '*** Delete File: b.js',
    '*** End Patch',
  ].join('\n');
  const result = await tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true });
  assert.match(result, /structured/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'two\n');
  assert.equal(fs.existsSync(path.join(dir, 'b.js')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'c.js'), 'utf8'), 'const c = 3;\n');
});

test('apply_patch structured updates are atomic when a hunk fails', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.js'), 'one\n');
  const patch = [
    '*** Begin Patch',
    '*** Add File: c.js',
    '+new file',
    '*** Update File: a.js',
    '@@',
    '-missing',
    '+two',
    '*** End Patch',
  ].join('\n');
  await assert.rejects(
    tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true }),
    /not found/
  );
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), 'one\n');
  assert.equal(fs.existsSync(path.join(dir, 'c.js')), false);
});

test('git_diff returns unstaged changes for a path', async () => {
  const dir = workspace();
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  const diff = await tools.execute('git_diff', { path: 'a.txt' }, { workspace: dir });
  assert.match(diff, /-one/);
  assert.match(diff, /\+two/);
});

test('apply_patch structured Add File preserves a trailing blank line', async () => {
  const dir = workspace();
  const patch = [
    '*** Begin Patch',
    '*** Add File: d.js',
    '+line',
    '+',
    '*** End Patch',
  ].join('\n');
  await tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'd.js'), 'utf8'), 'line\n');
});

test('apply_patch structured Move to renames an updated file', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'old.js'), 'const value = 1;\n');
  const patch = [
    '*** Begin Patch',
    '*** Update File: old.js',
    '*** Move to: nested/new.js',
    '@@',
    '-const value = 1;',
    '+const value = 2;',
    '*** End Patch',
  ].join('\n');
  const result = await tools.execute('apply_patch', { patch }, { workspace: dir, autoApprove: true });
  assert.match(result, /nested\/new\.js/);
  assert.equal(fs.existsSync(path.join(dir, 'old.js')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'nested', 'new.js'), 'utf8'), 'const value = 2;\n');
});

test('insert_file appends past the end without adding a blank line', async () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  await tools.execute('insert_file', { path: 'a.txt', line: 99, content: 'three' }, { workspace: dir, autoApprove: true });
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\nthree\n');
});

test('ask_oracle sends a stateless second-opinion prompt', async () => {
  const provider = require('../provider/router');
  const original = provider.call;
  let captured = null;
  provider.call = async (prompt, options) => {
    captured = { prompt, options };
    return 'Pendekatan B lebih aman.';
  };
  try {
    const result = await tools.execute('ask_oracle', { question: 'A atau B?', context: 'waktu ketat' }, { workspace: workspace() });
    assert.match(result, /Pendekatan B lebih aman/);
    assert.equal(captured.options.role, 'oracle');
    assert.match(captured.prompt, /A atau B\?/);
    assert.match(captured.prompt, /waktu ketat/);
  } finally {
    provider.call = original;
  }
});

test('ask_oracle requires a question', async () => {
  await assert.rejects(
    tools.execute('ask_oracle', {}, { workspace: workspace() }),
    /question is required/
  );
});
