'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const commands = require('../tui/commands');

test('parses slash commands and arguments', () => {
  const help = commands.parse('/help');
  assert.equal(help.command.name, 'help');
  assert.equal(help.args, '');

  const crew = commands.parse('/crew build REST API');
  assert.equal(crew.command.name, 'crew');
  assert.equal(crew.args, 'build REST API');

  const models = commands.parse('/models gpt-4o');
  assert.equal(models.command.name, 'models');
  assert.equal(models.args, 'gpt-4o');
});

test('task queue commands are not exposed', () => {
  for (const name of ['tasks', 'task', 'task-add', 'task-clear', 'daemon']) {
    assert.equal(commands.resolve(name), null);
  }
});

test('resolves aliases', () => {
  assert.equal(commands.resolve('pelajari').name, 'learn');
  assert.equal(commands.resolve('quit').name, 'exit');
  assert.equal(commands.resolve('search').name, 'research');
});

test('returns null for non-commands and unknown commands', () => {
  assert.equal(commands.parse('halo'), null);
  assert.equal(commands.parse('/tidak-ada').command, null);
});

test('every command has a unique canonical name and a usage string', () => {
  const names = commands.list().map((command) => command.name);
  assert.equal(new Set(names).size, names.length);
  for (const command of commands.list()) {
    assert.ok(command.name);
    assert.ok(command.description);
    assert.ok(command.usage.startsWith('/'));
    assert.ok(command.group);
  }
});

test('groups cover every command and help lines are populated', () => {
  const groups = commands.groups();
  const total = Array.from(groups.values()).reduce((sum, list) => sum + list.length, 0);
  assert.equal(total, commands.list().length);
  const help = commands.helpLines().join('\n');
  assert.match(help, /UMUM|AGENT|OPERASIONAL/i);
  assert.match(help, /\/help/);
});
