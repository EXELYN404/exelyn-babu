'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tools = require('../agent/modern_tools');

function workspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-write-guard-'));
}

test('write_file rejects a test file path used as a directory', async () => {
  const dir = workspace();
  try {
    await assert.rejects(
      () => tools.execute('write_file', { path: 'test/server.test.js/README.md', content: '# x' }, { workspace: dir, state: {} }),
      /looks like a file path/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('write_file rejects viewport numbers used as nested directories', async () => {
  const dir = workspace();
  try {
    await assert.rejects(
      () => tools.execute('write_file', { path: '390/768/1440/server.js', content: '// x' }, { workspace: dir, state: {} }),
      /viewport numbers/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('write_file rejects an empty extensionless path that looks like a directory', async () => {
  const dir = workspace();
  try {
    await assert.rejects(
      () => tools.execute('write_file', { path: 'public', content: '' }, { workspace: dir, state: {} }),
      /looks like a directory/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
