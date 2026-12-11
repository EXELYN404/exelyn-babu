'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const tools = require('../agent/modern_tools');
const workspaceState = require('../agent/workspace_state');
const workspaceGuard = require('../agent/workspace_guard');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-workspace-'));
}

test('empty workspace is reported as a new project, not a failed scan', async () => {
  const dir = tempWorkspace();
  try {
    const state = workspaceState.inspect({ workspace: dir });
    assert.equal(state.empty, true);
    assert.equal(workspaceState.creationMode('buat project baru aplikasi catatan', { workspace: dir, workspaceState: state }), true);

    const listed = await tools.execute('list_files', { path: '.' }, { workspace: dir });
    assert.match(listed, /Empty workspace/);
    assert.match(listed, /write_file/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('empty file read gives explicit guidance instead of an empty observation', async () => {
  const dir = tempWorkspace();
  try {
    fs.writeFileSync(path.join(dir, 'empty.js'), '');
    const result = await tools.execute('read_file', { path: 'empty.js' }, { workspace: dir });
    assert.match(result, /Empty file/);
    assert.match(result, /write_file/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('empty code file writes are rejected instead of creating a blank source file', async () => {
  const dir = tempWorkspace();
  try {
    await assert.rejects(
      tools.execute('write_file', { path: 'app.js', content: '' }, { workspace: dir, autoApprove: true }),
      /content is empty/
    );
    assert.equal(fs.existsSync(path.join(dir, 'app.js')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('new project turn cannot loop on list_files before creating files', async () => {
  const dir = tempWorkspace();
  const prompts = [];
  try {
    const result = await loop.run('buat project baru aplikasi catatan sederhana', {
      workspace: dir,
      autoApprove: true,
      codingGate: false,
      maxSteps: 4,
      callModel: async ({ prompt }) => {
        prompts.push(prompt);
        if (prompts.length === 1) return '{"action":"list_files","args":{"path":"."}}';
        if (prompts.length === 2) return '{"action":"write_file","args":{"path":"app.js","content":"console.log(1)\\n"}}';
        return '{"action":"final","answer":"Project dibuat."}';
      },
    });

    assert.equal(result.success, true);
    assert.match(prompts[0], /WORKSPACE STATE/);
    assert.match(prompts[0], /NEW PROJECT/);
    assert.equal(result.steps[0].status, 'failed');
    assert.match(result.observations[0].result, /Empty workspace/);
    assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'console.log(1)\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shell commands cannot list or change paths outside the workspace', async () => {
  const dir = tempWorkspace();
  try {
    for (const command of ['ls /', 'find / -maxdepth 2', 'cat /etc/passwd', 'cd .. && ls', 'echo x > /tmp/exelyn-outside']) {
      await assert.rejects(
        tools.execute('run_command', { command }, { workspace: dir }),
        /outside the workspace/,
        command
      );
    }
    assert.doesNotThrow(() => workspaceGuard.assertCommand('ls .', { workspace: dir }));
    assert.doesNotThrow(() => workspaceGuard.assertCommand(`ls ${dir}/src`, { workspace: dir }));
    assert.doesNotThrow(() => workspaceGuard.assertCommand('node --check app.js', { workspace: dir }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reviewDiff hunk selection applies the selected diff without a module/object mixup', async () => {
  const dir = tempWorkspace();
  try {
    const file = path.join(dir, 'app.js');
    fs.writeFileSync(file, 'const a = 1;\nconst b = 2;\n');
    const result = await tools.execute('write_file', {
      path: 'app.js',
      content: 'const a = 1;\nconst b = 3;\n',
    }, {
      workspace: dir,
      autoApprove: true,
      reviewDiff: async () => ({ approved: true, hunks: [0] }),
    });
    assert.match(result, /File written/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 1;\nconst b = 3;\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
