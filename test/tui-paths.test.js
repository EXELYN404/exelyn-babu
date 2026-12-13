'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const features = require('../tui/features');

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tui-root-'));
  const api = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-tui-api-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"workspace-marker"}\n');
  fs.writeFileSync(path.join(api, 'hello.txt'), 'hello from api\n');
  return {
    root,
    api,
    project: {
      id: 'test-project',
      name: 'Test Project',
      folders: [
        { name: 'root', path: root },
        { name: 'api', path: api },
      ],
    },
  };
}

function appFor(workspace, project) {
  const app = Object.create(require('../tui/app').App.prototype);
  app.workspace = workspace;
  app.currentWorkspace = () => workspace;
  app.currentProject = () => project;
  app.captured = null;
  app.openBody = (title, body) => { app.captured = { kind: 'body', title, body }; };
  app.openItems = (title, items) => { app.captured = { kind: 'items', title, items }; };
  app.showToast = (text, level) => { app.captured = { kind: 'toast', text, level }; };
  app.addMessage = (message) => { app.captured = { kind: 'message', message }; };
  app.render = () => {};
  app.busy = false;
  app.withBusy = async (label, fn) => fn();
  return app;
}

test('read and list prefer the active workspace over the repository root', () => {
  const { root } = tempProject();
  try {
    const read = features.readFile('package.json', { workspace: root });
    assert.equal(read.ok, true);
    assert.match(read.content, /workspace-marker/);
    const listed = features.listDir('.', { workspace: root });
    assert.equal(listed.ok, true);
    assert.ok(listed.items.some((item) => item.name === 'package.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('read resolves @folder paths from the active project', () => {
  const { root, api, project } = tempProject();
  try {
    const read = features.readFile('@api/hello.txt', { workspace: root, project });
    assert.equal(read.ok, true);
    assert.match(read.content, /hello from api/);
    assert.equal(read.path, path.join(api, 'hello.txt'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(api, { recursive: true, force: true });
  }
});

test('TUI /read and /ls use the active workspace', () => {
  const { root, api, project } = tempProject();
  try {
    const app = appFor(root, project);
    app.openRead('package.json');
    assert.equal(app.captured.kind, 'body');
    assert.match(app.captured.body.join('\n'), /workspace-marker/);

    app.openList('.');
    assert.equal(app.captured.kind, 'items');
    assert.ok(app.captured.items.some((item) => item.label === 'package.json'));

    app.openRead('@api/hello.txt');
    assert.equal(app.captured.kind, 'body');
    assert.match(app.captured.body.join('\n'), /hello from api/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(api, { recursive: true, force: true });
  }
});

test('TUI /image resolves the image path against the active workspace', async () => {
  const { root, project } = tempProject();
  const vision = require('../agent/vision');
  const originalAnalyze = vision.analyze;
  const originalFormat = vision.format;
  let seen = null;
  vision.analyze = async (file) => {
    seen = file;
    return { path: file, mime: 'image/png', size: 1, text: 'ok' };
  };
  vision.format = () => 'image ok';
  try {
    const app = appFor(root, project);
    await app.runImage('screenshot.png');
    assert.equal(seen, path.join(root, 'screenshot.png'));
  } finally {
    vision.analyze = originalAnalyze;
    vision.format = originalFormat;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('TUI /learn resolves documents against the active workspace', async () => {
  const { root, project } = tempProject();
  const original = features.ingestDocument;
  let seen = null;
  features.ingestDocument = async (file) => {
    seen = file;
    return { ok: true, source: path.basename(file), chunks: 1 };
  };
  try {
    const app = appFor(root, project);
    await app.runLearn('notes.txt');
    assert.equal(seen, path.join(root, 'notes.txt'));
  } finally {
    features.ingestDocument = original;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('/commit without a message does not commit anything', () => {
  const git = require('../agent/git_workflow');
  const original = git.commit;
  let called = false;
  git.commit = () => { called = true; return { ok: true, hash: 'x', message: 'x' }; };
  try {
    const app = appFor(process.cwd(), null);
    app.runCommit('');
    assert.equal(called, false);
    assert.equal(app.captured.kind, 'toast');
    assert.match(app.captured.text, /\/commit/);
  } finally {
    git.commit = original;
  }
});

test('/commit with an explicit message still commits', () => {
  const git = require('../agent/git_workflow');
  const original = git.commit;
  let captured = null;
  git.commit = (options) => { captured = options; return { ok: true, hash: 'abc123', message: options.message }; };
  try {
    const app = appFor(process.cwd(), null);
    app.runCommit('--all fix: perbaiki kalkulator');
    assert.equal(captured.message, 'fix: perbaiki kalkulator');
    assert.equal(captured.all, true);
    assert.equal(app.captured.kind, 'toast');
  } finally {
    git.commit = original;
  }
});
