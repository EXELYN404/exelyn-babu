const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const install = require('../agent/acp_install');

const DESCRIPTOR = { command: '/usr/bin/node', args: ['/repo/main.js', 'acp', '--lyn'], env: {} };

function settingsFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-install-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'zed', 'settings.json');
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const read = (file) => install.parseJsonc(fs.readFileSync(file, 'utf8'));

test('a missing settings file is created with the agent entry', (t) => {
  const file = settingsFile(t);
  const result = install.installZed({ file, descriptor: DESCRIPTOR });
  assert.equal(result.status, 'added');
  assert.equal(result.backup, null);
  assert.deepEqual(read(file), { agent_servers: { Exelyn: DESCRIPTOR } });
});

test('an existing JSONC file keeps its comments and other agents', (t) => {
  const file = settingsFile(t);
  write(file, [
    '// Zed settings',
    '{',
    '  "theme": "One Dark",',
    '  "agent_servers": {',
    '    "Other": { "command": "other", "args": ["acp"], "env": {} },',
    '  },',
    '}',
    '',
  ].join('\n'));

  const result = install.installZed({ file, descriptor: DESCRIPTOR });
  assert.equal(result.status, 'added');
  assert.equal(result.backup, `${file}.exelyn-backup`);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /\/\/ Zed settings/);
  assert.deepEqual(read(file), {
    theme: 'One Dark',
    agent_servers: { Other: { command: 'other', args: ['acp'], env: {} }, Exelyn: DESCRIPTOR },
  });
});

test('an empty agent_servers object is filled in place', (t) => {
  const file = settingsFile(t);
  write(file, '{\n  "agent_servers": {},\n  "vim_mode": false\n}\n');
  install.installZed({ file, descriptor: DESCRIPTOR });
  assert.deepEqual(read(file), {
    agent_servers: { Exelyn: DESCRIPTOR },
    vim_mode: false,
  });
});

test('a settings file without agent_servers gets the block appended', (t) => {
  const file = settingsFile(t);
  write(file, '{\n  "theme": "One Dark"\n}\n');
  install.installZed({ file, descriptor: DESCRIPTOR });
  assert.deepEqual(read(file), { theme: 'One Dark', agent_servers: { Exelyn: DESCRIPTOR } });
});

test('running the install twice changes nothing', (t) => {
  const file = settingsFile(t);
  write(file, '{\n  "theme": "One Dark"\n}\n');
  install.installZed({ file, descriptor: DESCRIPTOR });
  const first = fs.readFileSync(file, 'utf8');
  const second = install.installZed({ file, descriptor: DESCRIPTOR });
  assert.equal(second.status, 'unchanged');
  assert.equal(fs.readFileSync(file, 'utf8'), first);
});

test('a changed descriptor replaces the entry instead of duplicating it', (t) => {
  const file = settingsFile(t);
  write(file, '{\n  "theme": "One Dark"\n}\n');
  install.installZed({ file, descriptor: DESCRIPTOR });
  const moved = { ...DESCRIPTOR, args: ['/elsewhere/main.js', 'acp', '--lyn'] };
  const result = install.installZed({ file, descriptor: moved });
  assert.equal(result.status, 'updated');
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.match(/"Exelyn"/g).length, 1);
  assert.deepEqual(read(file).agent_servers.Exelyn, moved);
});

test('uninstall drops only the Exelyn entry', (t) => {
  const file = settingsFile(t);
  write(file, [
    '{',
    '  "agent_servers": {',
    '    "Other": { "command": "other", "args": [], "env": {} },',
    '    "Second": { "command": "second", "args": [], "env": {} },',
    '  },',
    '}',
    '',
  ].join('\n'));
  install.installZed({ file, descriptor: DESCRIPTOR });
  const result = install.uninstallZed({ file });
  assert.equal(result.status, 'removed');
  const parsed = read(file);
  assert.deepEqual(parsed.agent_servers, {
    Other: { command: 'other', args: [], env: {} },
    Second: { command: 'second', args: [], env: {} },
  });
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /Exelyn/);
});

test('uninstall of the only entry leaves an empty object', (t) => {
  const file = settingsFile(t);
  write(file, '{\n  "theme": "One Dark"\n}\n');
  install.installZed({ file, descriptor: DESCRIPTOR });
  install.uninstallZed({ file });
  assert.deepEqual(read(file), { theme: 'One Dark', agent_servers: {} });
});

test('uninstall is a no-op when nothing is registered', (t) => {
  const file = settingsFile(t);
  assert.equal(install.uninstallZed({ file }).status, 'no-settings');
  write(file, '{\n  "theme": "One Dark"\n}\n');
  assert.equal(install.uninstallZed({ file }).status, 'not-installed');
});

test('a broken settings file is reported and left untouched', (t) => {
  const file = settingsFile(t);
  const broken = '{\n  "theme": "One Dark"\n';
  write(file, broken);
  assert.throws(() => install.installZed({ file, descriptor: DESCRIPTOR }), /JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
});

test('the desktop launcher runs the installer without a terminal', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-shortcut-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = install.writeShortcut({ home: dir });
  const body = fs.readFileSync(result.file, 'utf8');
  assert.match(body, /Terminal=false/);
  assert.match(body, /acp --install/);
  assert.match(body, /main\.js/);
  assert.equal(path.dirname(result.file), path.join(dir, '.local', 'share', 'applications'));
});
