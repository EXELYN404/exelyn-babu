'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const worktree = require('../agent/worktree');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-wt-'));
execFileSync('git', ['init', '-q'], { cwd: dir });
execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: dir });
execFileSync('git', ['config', 'user.email', 'tester@example.com'], { cwd: dir });
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('worktree creates an isolated branch, lists it, and removes it', () => {
  const created = worktree.create('feature-x', { cwd: dir });
  assert.equal(created.ok, true);
  assert.equal(fs.existsSync(created.path), true);
  const list = worktree.list({ cwd: dir });
  assert.equal(list.ok, true);
  assert.ok(list.worktrees.some((item) => item.worktree === created.path));
  const removed = worktree.remove('feature-x', { cwd: dir });
  assert.equal(removed.ok, true);
  assert.equal(fs.existsSync(created.path), false);
});
