'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const parallel = require('../agent/parallel');
const loop = require('../agent/modern_loop');

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

test('parallel tasks use git worktrees and merge independent changes', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-parallel-test-'));
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'Test']);
  git(repo, ['config', 'user.email', 'test@example.com']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# test\n');
  git(repo, ['add', '.']);
  git(repo, ['commit', '-m', 'initial']);

  const original = loop.run;
  loop.run = async (task, ctx) => {
    fs.writeFileSync(path.join(ctx.workspace, `${task}.txt`), task);
    return { success: true, output: task, savedFiles: [`${task}.txt`] };
  };
  try {
    const result = await parallel.runTasks(['alpha', 'beta'], { workspace: repo, maxSteps: 1 });
    assert.equal(result.mode, 'worktree');
    assert.equal(result.results.length, 2);
    assert.ok(fs.existsSync(path.join(repo, 'alpha.txt')));
    assert.ok(fs.existsSync(path.join(repo, 'beta.txt')));
    const branches = git(repo, ['branch', '--list', 'exelyn/*']);
    assert.equal(branches.trim(), '');
  } finally {
    loop.run = original;
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
