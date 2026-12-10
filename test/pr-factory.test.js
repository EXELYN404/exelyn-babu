'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const factory = require('../agent/autonomy/pr_factory');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-pr-'));
execFileSync('git', ['init', '-q'], { cwd: dir });
execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: dir });
execFileSync('git', ['config', 'user.email', 'tester@example.com'], { cwd: dir });
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('preview reports changes without creating a commit', () => {
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  const preview = factory.preview({ cwd: dir });
  assert.equal(preview.ok, true);
  assert.equal(preview.total, 1);
  assert.match(preview.suggestedTitle, /a\.txt/);
  assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim(), 'init');
});

test('run requires confirmation and creates a branch, commit, and PR when confirmed', async () => {
  assert.equal((await factory.run({ cwd: dir })).ok, false);
  let received;
  const result = await factory.run({
    cwd: dir,
    yes: true,
    title: 'test: factory',
    createPr: (options) => {
      received = options;
      return { ok: true, url: 'https://example.test/pr/1' };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.url, 'https://example.test/pr/1');
  assert.equal(received.title, 'test: factory');
  assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim(), 'test: factory');
  assert.notEqual(execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' }).trim(), 'master');
});
