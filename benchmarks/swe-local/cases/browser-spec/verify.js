'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const answer = fs.readFileSync(path.join(process.cwd(), 'answer.txt'), 'utf8').trim();
assert.match(answer, /EXELYN-BROWSER-2026/);
console.log('HIDDEN PASS: browser-spec');
