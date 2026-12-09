'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { mouseScrollDelta } = require('../tui/app');
const { Editor } = require('../tui/input');

test('mouse wheel maps to transcript scroll direction', () => {
  assert.equal(mouseScrollDelta('\u001b[<64;10;5M'), 3);
  assert.equal(mouseScrollDelta('\u001b[<65;10;5M'), -3);
  assert.equal(mouseScrollDelta('\u001b[<64;10;5M\u001b[<64;10;5M'), 6);
  assert.equal(mouseScrollDelta('\u001b[<0;10;5M'), 0);
  assert.equal(mouseScrollDelta('biasa'), null);
});

test('keyboard scroll shortcuts are tokenized', () => {
  const editor = new Editor({ history: [] });
  assert.equal(editor.handle('\u001b[5;2~').type, 'page-up');
  assert.equal(editor.handle('\u001b[6;2~').type, 'page-down');
  assert.equal(editor.handle('\u001b[1;3A').type, 'scroll-up');
  assert.equal(editor.handle('\u001b[1;3B').type, 'scroll-down');
});
