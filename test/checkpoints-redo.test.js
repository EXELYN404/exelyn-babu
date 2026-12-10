'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-checkpoints-'));
process.env.EXELYN_CHECKPOINTS_DIR = path.join(dir, 'checkpoints');
const checkpoints = require('../agent/checkpoints');

const file = path.join(dir, 'target.txt');
fs.writeFileSync(file, 'before\n');
checkpoints.create(file, 'before', { turnId: 'turn-1' });
fs.writeFileSync(file, 'after\n');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('undo captures the current content and redo restores it', () => {
  const undo = checkpoints.undoTurn('turn-1');
  assert.equal(undo.ok, true);
  assert.ok(undo.redoId);
  assert.equal(fs.readFileSync(file, 'utf8'), 'before\n');
  const redo = checkpoints.redoBatch(undo.redoId);
  assert.equal(redo.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'after\n');
});

test('redo without a previous undo returns an actionable error', () => {
  const result = checkpoints.redoBatch('missing');
  assert.equal(result.ok, false);
  assert.match(result.error, /redo/i);
});
