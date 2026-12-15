'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tools = require('../agent/modern_tools');

test('search_files falls back from an exact phrase to all terms', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-search-'));
  fs.writeFileSync(path.join(workspace, 'notes.txt'), 'nomor 8 catatan-8.txt topik unik 8\n');
  try {
    const output = await tools.execute('search_files', {
      query: 'nomor: 8 catatan-8.txt topik unik 8',
      path: workspace,
    }, { workspace });
    assert.match(output, /Search mode: (?:all-terms|any-term)/);
    assert.match(output, /catatan-8\.txt/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('search_files keeps exact regex results when they match', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-search-'));
  fs.writeFileSync(path.join(workspace, 'notes.txt'), 'alpha beta\n');
  try {
    const output = await tools.execute('search_files', { query: 'alpha', path: workspace }, { workspace });
    assert.match(output, /notes\.txt:1: alpha beta/);
    assert.doesNotMatch(output, /Search mode/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('search_files resolves filename globs as well as content', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-search-'));
  fs.writeFileSync(path.join(workspace, 'catatan-1.txt'), 'alpha\n');
  fs.writeFileSync(path.join(workspace, 'catatan-2.txt'), 'beta\n');
  try {
    const output = await tools.execute('search_files', { query: 'catatan-*.txt', path: workspace }, { workspace });
    assert.match(output, /Files matching/);
    assert.match(output, /catatan-1\.txt/);
    assert.match(output, /catatan-2\.txt/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
