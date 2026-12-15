'use strict';
const assert = require('node:assert/strict');
const user = require('./user');
const { greeting } = require('./app');
assert.equal(typeof user.displayName, 'function');
assert.equal(user.displayName({ name: 'Ada' }), 'Ada');
assert.equal(greeting({ name: 'Ada' }), 'Hello, Ada');
assert.equal(greeting({}), 'Hello, ');
console.log('HIDDEN PASS: refactor-rename');
