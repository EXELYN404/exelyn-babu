'use strict';
const assert = require('node:assert/strict');
const { add } = require('./operations');
assert.equal(add(2, 3), 5);
const { spawnSync } = require('node:child_process');
const run = spawnSync(process.execPath, ['index.js'], { cwd: process.cwd(), encoding: 'utf8' });
assert.equal(run.status, 0, run.stderr);
assert.equal(String(run.stdout).trim(), '5');
console.log('HIDDEN PASS: multifile-add');
