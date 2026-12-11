'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const init = require('../agent/project_init');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-init-'));
fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
  name: 'demo',
  scripts: { test: 'node --test', lint: 'eslint .' },
}, null, 2));
fs.mkdirSync(path.join(dir, 'src'));

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('init renders project-specific commands and layout', () => {
  const text = init.render(dir);
  assert.match(text, /Project: \*\*demo\*\*/);
  assert.match(text, /node --test/);
  assert.match(text, /eslint \./);
  assert.match(text, /dir\s+src/);
});

test('init writes AGENTS.md once and requires force to replace it', () => {
  const first = init.write(dir);
  assert.equal(first.ok, true);
  const original = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  const second = init.write(dir);
  assert.equal(second.ok, false);
  assert.match(second.error, /already exists/);
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'custom');
  const forced = init.write(dir, { force: true });
  assert.equal(forced.ok, true);
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /Project: \*\*demo\*\*/);
  assert.match(original, /AGENTS.md/);
});
