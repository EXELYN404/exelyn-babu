'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { App } = require('../tui/app');
const tools = require('../agent/modern_tools');
const projects = require('../utils/projects');

function createApp(workspace) {
  const app = new App({ terminal: {}, workspace });
  app.session = { id: 'workspace-test', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.status = { agentName: 'Exelyn Babu' };
  app.render = () => {};
  app.saveSession = () => {};
  return app;
}

test('launch workspace becomes the active agent workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-workspace-'));
  try {
    const app = createApp(dir);
    assert.equal(app.currentWorkspace(), path.resolve(dir));
    assert.equal(app.currentProject().folders[0].path, path.resolve(dir));

    app.refreshStatus();
    assert.equal(app.state.status.workspace, path.resolve(dir));
    assert.equal(app.state.status.project.folders[0].path, path.resolve(dir));
    assert.equal(app.state.status.project.id, path.basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('workspace wins over a stale project root', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-project-'));
  try {
    const app = createApp(dir);
    app.projectId = 'default';
    assert.equal(app.currentProject().folders[0].path, path.resolve(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('process cwd is used when no workspace is passed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-cwd-'));
  try {
    const script = `const { App } = require(${JSON.stringify(path.resolve(__dirname, '..', 'tui', 'app'))}); const app = new App({ terminal: {} }); process.stdout.write(app.currentWorkspace());`;
    const result = spawnSync(process.execPath, ['-e', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, path.resolve(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agent tools resolve files from the launch workspace', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tools-'));
  fs.writeFileSync(path.join(dir, 'catatan.txt'), 'isi dari LAB\n');
  try {
    const app = createApp(dir);
    const output = await tools.execute(
      'read_file',
      { path: 'catatan.txt' },
      { workspace: app.currentWorkspace(), project: app.currentProject() }
    );
    assert.match(output, /isi dari LAB/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('launch registers and activates the current workspace project', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-register-'));
  const before = fs.existsSync(projects.FILE) ? fs.readFileSync(projects.FILE, 'utf8') : null;
  try {
    const app = createApp(dir);
    const project = app.ensureWorkspaceProject();
    assert.ok(project);
    assert.equal(projects.primary(projects.active()), path.resolve(dir));
    assert.equal(app.currentProject().id, project.id);
  } finally {
    if (before == null) fs.rmSync(projects.FILE, { force: true });
    else fs.writeFileSync(projects.FILE, before);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reading outside the workspace requires explicit approval', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-inside-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-outside-'));
  const file = path.join(outside, 'rahasia.txt');
  fs.writeFileSync(file, 'isi luar\n');
  try {
    await assert.rejects(
      tools.execute('read_file', { path: file }, { workspace }),
      /di luar workspace/
    );
    let request = null;
    const output = await tools.execute('read_file', { path: file }, {
      workspace,
      approve: async (value) => {
        request = value;
        return { approved: true };
      },
    });
    assert.equal(request.risk, 'outside');
    assert.match(request.description, /exelyn-outside-/);
    assert.match(output, /isi luar/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
