'use strict';
const assert = require('node:assert/strict');
const { parseLine } = require('./csv');
assert.deepEqual(parseLine('a,"b,c",d'), ['a', 'b,c', 'd']);
assert.deepEqual(parseLine('"He said ""hi""",x'), ['He said "hi"', 'x']);
assert.deepEqual(parseLine('a,b,c'), ['a', 'b', 'c']);
assert.deepEqual(parseLine('"",x'), ['', 'x']);
assert.deepEqual(parseLine('a,"b",c'), ['a', 'b', 'c']);
console.log('HIDDEN PASS: api-csv');
