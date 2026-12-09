'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCasual } = require('../utils/response_style');

test('makeCasual preserves fenced code blocks', () => {
  const input = 'Ini contohnya:\n```js\nconst saya = "Anda";\n```\nSemoga membantu.';
  const output = makeCasual(input);
  assert.match(output, /```js/);
  assert.match(output, /const saya = "Anda";/);
  assert.match(output, /Semoga membantu/);
});

test('makeCasual still relaxes prose outside code', () => {
  const output = makeCasual('Anda bisa pakai **ini**.');
  assert.match(output, /lo bisa pakai ini/);
  assert.doesNotMatch(output, /\*\*/);
});
