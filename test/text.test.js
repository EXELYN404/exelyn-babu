'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  stripAnsi,
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  ellipsizeMiddle,
  formatRelative,
  clamp,
} = require('../tui/text');

test('stripAnsi removes color codes', () => {
  assert.equal(stripAnsi('\u001b[38;5;45mEXELYN\u001b[0m'), 'EXELYN');
});

test('visibleWidth counts columns, not code units', () => {
  assert.equal(visibleWidth('\u001b[1mhello\u001b[0m'), 5);
  assert.equal(visibleWidth('terminal'), 8);
  assert.equal(visibleWidth('✓ ✗ ◆'), 5);
});

test('truncateAnsi keeps styling and respects width', () => {
  const value = truncateAnsi('\u001b[38;5;45mEXELYN BABU\u001b[0m', 6, '…');
  assert.equal(visibleWidth(value), 6);
  assert.match(value, /EXELY/);
});

test('padAnsi pads to a visible width', () => {
  const value = padAnsi('\u001b[1mok\u001b[0m', 5);
  assert.equal(visibleWidth(value), 5);
});

test('wrapText wraps long lines and keeps blank lines', () => {
  const lines = wrapText('satu dua tiga empat lima', 9);
  assert.deepEqual(lines, ['satu dua', 'tiga', 'empat', 'lima']);
  assert.deepEqual(wrapText('a\n\nb', 10), ['a', '', 'b']);
});

test('wrapText breaks a word wider than the terminal', () => {
  const lines = wrapText('abcdefghij', 4);
  assert.deepEqual(lines, ['abcd', 'efgh', 'ij']);
});

test('ellipsizeMiddle preserves both ends', () => {
  const value = ellipsizeMiddle('abcdefghij', 7);
  assert.equal(value, 'abc…hij');
});

test('formatRelative handles recent and old timestamps', () => {
  assert.equal(formatRelative(Date.now() - 5000), '5s lalu');
  assert.match(formatRelative(Date.now() - 3600 * 1000), /j lalu/);
});

test('clamp keeps values in range', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-1, 0, 3), 0);
});
