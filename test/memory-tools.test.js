'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-memory-tools-'));
process.env.EXELYN_MEMORY_DIR = dir;
process.env.EXELYN_MEMORY_TEST_WRITES = '1';

const tools = require('../agent/modern_tools');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('memory tools save, search, delete, and read durable files in the configured memory dir', async () => {
  const ctx = { workspace: dir, state: {} };
  await tools.execute('memory_save', { target: 'memory', content: 'The release uses Node 24.' }, ctx);
  await tools.execute('memory_save', { target: 'user', content: 'User prefers Indonesian.' }, ctx);
  await tools.execute('memory_save', { content: 'Browser checks run at three viewport widths.' }, ctx);

  assert.match(await tools.execute('memory_read', { target: 'memory' }, ctx), /Node 24/);
  assert.match(await tools.execute('memory_read', { target: 'user' }, ctx), /Indonesian/);
  assert.match(await tools.execute('memory_search', { query: 'viewport' }, ctx), /three viewport/);

  const list = await tools.execute('memory_list', { limit: 10 }, ctx);
  const id = list.split('\n').find((line) => line.includes('three viewport')).split(' · ')[0];
  const deleted = await tools.execute('memory_delete', { id }, ctx);
  assert.match(deleted, /memory deleted/);
  assert.doesNotMatch(await tools.execute('memory_list', { limit: 10 }, ctx), /three viewport/);

  assert.equal(fs.existsSync(path.join(dir, 'long_term.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'MEMORY.md')), true);
  assert.equal(fs.existsSync(path.join(dir, 'USER.md')), true);
});

test('memory_doctor reports the provenance file inside the configured memory dir', async () => {
  const report = await tools.execute('memory_doctor', { action: 'doctor' }, { workspace: dir, state: {} });
  assert.match(report, new RegExp(path.join(dir, 'provenance.json').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
