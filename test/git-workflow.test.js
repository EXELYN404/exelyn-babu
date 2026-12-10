'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../agent/git_workflow');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-git-'));
execFileSync('git', ['init', '-q'], { cwd: dir });
execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: dir });
execFileSync('git', ['config', 'user.email', 'tester@example.com'], { cwd: dir });
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('changes lists modified and untracked files with diff stats', () => {
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'new\n');
  const result = git.changes({ cwd: dir });
  assert.equal(result.ok, true);
  assert.equal(result.total, 2);
  const modified = result.files.find((file) => file.path === 'a.txt');
  const untracked = result.files.find((file) => file.path === 'new.txt');
  assert.equal(modified.added, 1);
  assert.equal(modified.unstaged, true);
  assert.equal(untracked.untracked, true);
});

test('commit stages all files and returns the new hash', () => {
  const result = git.commit({ cwd: dir, message: 'test: add files' });
  assert.equal(result.ok, true);
  assert.match(result.hash, /^[0-9a-f]{7,}$/);
  assert.equal(git.changes({ cwd: dir }).total, 0);
  const log = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim();
  assert.equal(log, 'test: add files');
});

test('commit refuses an empty message and non-repo directories', () => {
  assert.equal(git.commit({ cwd: dir, message: '' }).ok, false);
  assert.equal(git.changes({ cwd: os.tmpdir() }).ok, false);
});
