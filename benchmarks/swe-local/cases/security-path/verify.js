'use strict';
const assert = require('node:assert/strict');
const { safeJoin } = require('./path_utils');
assert.equal(safeJoin('/srv/app', 'notes/a.txt'), '/srv/app/notes/a.txt');
assert.equal(safeJoin('/srv/app', '../secret'), null);
assert.equal(safeJoin('/srv/app', '/etc/passwd'), null);
assert.equal(safeJoin('/srv/app', 'a/../../b'), null);
assert.equal(safeJoin('/srv/app', './notes/../a.txt'), '/srv/app/a.txt');
console.log('HIDDEN PASS: security-path');
