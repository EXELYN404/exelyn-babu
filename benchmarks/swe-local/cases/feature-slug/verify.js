'use strict';
const assert = require('node:assert/strict');
const { upper, slugify } = require('./text');
assert.equal(upper('ok'), 'OK');
assert.equal(slugify('Hello World!'), 'hello-world');
assert.equal(slugify('  Exelyn  Agent  '), 'exelyn-agent');
assert.equal(slugify('A/B C'), 'a-b-c');
console.log('HIDDEN PASS: feature-slug');
