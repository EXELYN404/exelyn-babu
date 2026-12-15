'use strict';
const assert = require('node:assert/strict');
const { sum } = require('./math');
assert.equal(sum(2, 3), 5);
assert.equal(sum(-4, 4), 0);
assert.equal(sum(10, -3), 7);
console.log('HIDDEN PASS: bugfix-sum');
