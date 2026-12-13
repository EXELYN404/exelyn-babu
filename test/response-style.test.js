'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCasual } = require('../utils/response_style');

test('makeCasual preserves fenced code blocks', () => {
  const input = 'Here is an example:\n```js\nconst value = "AI";\n```\nHope this helps.';
  const output = makeCasual(input);
  assert.match(output, /```js/);
  assert.match(output, /const value = "AI";/);
  assert.match(output, /Hope this helps/);
});

test('makeCasual still relaxes prose outside code', () => {
  const output = makeCasual('Of course, you can use **this**.');
  assert.match(output, /you can use this/);
  assert.doesNotMatch(output, /\*\*/);
});
