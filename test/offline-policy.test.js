'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const offline = require('../agent/offline');
const policy = require('../agent/access_policy');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-policy-'));
fs.mkdirSync(path.join(dir, '.exelyn'), { recursive: true });
fs.writeFileSync(path.join(dir, '.exelyn', 'policy.json'), JSON.stringify({
  default: 'allow',
  network: false,
  deny: ['delete_file'],
  paths: { allow: ['src/**'], deny: ['src/secrets/**'] },
}));

test.after(() => {
  offline.setEnabled(false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('offline mode blocks network tools and keeps the local provider', () => {
  offline.setEnabled(true);
  assert.equal(offline.status().provider, 'ollama');
  assert.throws(() => offline.guard('search_web'), /Mode offline/);
  assert.doesNotThrow(() => offline.guard('read_file'));
  offline.setEnabled(false);
  assert.doesNotThrow(() => offline.guard('search_web'));
});

test('policy denies tools, network, and paths outside the allow list', () => {
  assert.equal(policy.evaluate('delete_file', {}, { workspace: dir }).decision, 'deny');
  assert.equal(policy.evaluate('search_web', {}, { workspace: dir }).decision, 'deny');
  assert.equal(policy.evaluate('write_file', { path: 'src/app.js' }, { workspace: dir }).decision, 'allow');
  assert.equal(policy.evaluate('write_file', { path: 'src/secrets/key.txt' }, { workspace: dir }).decision, 'deny');
  assert.equal(policy.evaluate('write_file', { path: 'other/app.js' }, { workspace: dir }).decision, 'deny');
  assert.equal(policy.evaluate('write_file', { path: path.join(os.tmpdir(), 'outside.js') }, { workspace: dir }).decision, 'deny');
});
