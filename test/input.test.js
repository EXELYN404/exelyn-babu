'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Editor } = require('../tui/input');
const commands = require('../tui/commands');

test('submits a command when text and Enter arrive in one chunk', () => {
  const editor = new Editor();
  const action = editor.handle('/help\r');
  assert.equal(action.type, 'submit');
  assert.equal(action.value, '/help');
});

test('treats LF as Enter for terminals that send line feed', () => {
  const editor = new Editor();
  const action = editor.handle('halo\n');
  assert.equal(action.type, 'submit');
  assert.equal(action.value, 'halo');
});

test('inserts printable text and handles backspace', () => {
  const editor = new Editor();
  editor.handle('hello');
  assert.equal(editor.text, 'hello');
  editor.handle('\u007f');
  assert.equal(editor.text, 'hell');
});

test('inserts one character per key event', () => {
  const editor = new Editor();
  for (const char of 'halo') editor.handle(char);
  assert.equal(editor.text, 'halo');
  assert.equal(editor.cursor, 4);
});

test('supports multi-line input with Alt+Enter', () => {
  const editor = new Editor();
  editor.handle('baris satu');
  editor.handle('\u001b\r');
  editor.handle('baris dua');
  assert.equal(editor.text, 'baris satu\nbaris dua');
});

test('history navigation restores the draft', () => {
  const editor = new Editor();
  editor.pushHistory('first');
  editor.pushHistory('second');
  editor.setText('draft');
  editor.handle('\u001b[A');
  assert.equal(editor.text, 'second');
  editor.handle('\u001b[A');
  assert.equal(editor.text, 'first');
  editor.handle('\u001b[B');
  assert.equal(editor.text, 'second');
  editor.handle('\u001b[B');
  assert.equal(editor.text, 'draft');
});

test('completes slash commands', () => {
  const editor = new Editor();
  editor.setText('/he');
  assert.equal(editor.complete(commands.list()), true);
  assert.equal(editor.text, '/help ');
});

test('bracketed paste inserts multi-line content', () => {
  const editor = new Editor();
  editor.handle('\u001b[200~halo\ndunia\u001b[201~');
  assert.equal(editor.text, 'halo\ndunia');
});

test('word movement and delete-word work on code points', () => {
  const editor = new Editor();
  editor.setText('halo dunia');
  editor.handle('\u0017');
  assert.equal(editor.text, 'halo ');
  editor.handle('\u001b[1;5D');
  assert.equal(editor.cursor, 0);
});

test('control keys are returned to the app', () => {
  const editor = new Editor();
  assert.equal(editor.handle('\u000b').type, 'ctrl-k');
  assert.equal(editor.handle('\u000c').type, 'ctrl-l');
  assert.equal(editor.handle('\u0014').type, 'ctrl-t');
  assert.equal(editor.handle('\u0003').type, 'ctrl-c');
});
