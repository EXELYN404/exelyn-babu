'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('../tui/terminal');

function fakeTerminal() {
  const chunks = [];
  const stdout = {
    isTTY: true,
    columns: 40,
    rows: 5,
    write(chunk) { chunks.push(String(chunk)); return true; },
  };
  const stdin = { isTTY: true };
  const term = new Terminal({ stdout, stdin });
  term.active = true;
  return { term, chunks };
}

test('terminal repaints only changed rows', () => {
  const { term, chunks } = fakeTerminal();
  const first = ['header', 'chat line', 'composer', '', 'status'];
  term.render(first, { visible: false });
  assert.match(chunks.join(''), /chat line/);
  chunks.length = 0;

  term.render(first, { visible: false });
  assert.equal(chunks.join(''), '');

  const second = [...first];
  second[1] = 'chat line updated';
  term.render(second, { visible: false });
  const output = chunks.join('');
  assert.match(output, /chat line updated/);
  assert.equal((output.match(/\u001b\[2K/g) || []).length, 1);
});

test('terminal repaints fully after a resize', () => {
  const { term, chunks } = fakeTerminal();
  term.render(['a', 'b'], { visible: false });
  chunks.length = 0;
  term.stdout.columns = 60;
  term.render(['a', 'b'], { visible: false });
  const output = chunks.join('');
  assert.match(output, /\u001b\[2K/);
  assert.match(output, /\u001b\[999;1H\u001b\[2K\u001b\[998;1H\u001b\[2K/);
});

test('full repaint clears the real bottom row to remove a stray shell prompt', () => {
  const { term, chunks } = fakeTerminal();
  term.render(['a', 'b'], { visible: false });
  chunks.length = 0;
  term.invalidate();
  term.render(['a', 'b'], { visible: false });
  const output = chunks.join('');
  assert.match(output, /\u001b\[999;1H\u001b\[2K\u001b\[998;1H\u001b\[2K/);
  assert.match(output, /a/);
  assert.match(output, /b/);
});

test('restore leaves the alternate screen even when leave was skipped', () => {
  const { term, chunks } = fakeTerminal();
  let rawDisabled = false;
  term.stdin.setRawMode = (value) => {
    if (value === false) rawDisabled = true;
  };
  term.restore();
  const output = chunks.join('');
  assert.match(output, /\u001b\[2J\u001b\[H/);
  assert.match(output, /\u001b\[\?1049l/);
  assert.match(output, /\u001b\[\?25h/);
  assert.equal(rawDisabled, true);
  assert.equal(term.active, false);
});
