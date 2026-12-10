'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-durable-'));
process.env.EXELYN_MEMORY_DIR = dir;
const durable = require('../utils/durable_memory');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('durable memory appends facts, deduplicates them, and reads them back', () => {
  const first = durable.append('memory', 'Termux memakai JDK 17 untuk build APK.');
  assert.equal(first.duplicate, false);
  const again = durable.append('memory', 'Termux memakai JDK 17 untuk build APK.');
  assert.equal(again.duplicate, true);
  assert.match(durable.read('memory'), /JDK 17/);
  assert.equal(durable.read('memory').match(/JDK 17/g).length, 1);
});

test('durable memory separates the user profile from agent memory', () => {
  durable.append('user', 'User memakai bahasa Indonesia dan ingin jawaban ringkas.');
  assert.match(durable.read('user'), /bahasa Indonesia/);
  assert.doesNotMatch(durable.read('memory'), /bahasa Indonesia/);
});

test('durable memory prompt block is bounded and labelled', () => {
  const block = durable.promptBlock();
  assert.match(block, /MEMORY\.md/);
  assert.match(block, /USER\.md/);
  assert.ok(block.length <= durable.status('memory').limit + durable.status('user').limit + 200);
});
