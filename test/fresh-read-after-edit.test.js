'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loop = require('../agent/modern_loop');

test('a read repeated after an edit is treated as fresh evidence, not a hard stop', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-fresh-read-'));
  const responses = [
    { action: 'write_file', args: { path: 'a.txt', content: 'alpha\n' } },
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'final', answer: 'Selesai: a.txt berisi alpha.' },
  ];
  let index = 0;
  try {
    const result = await loop.runJson('tulis a.txt lalu baca ulang untuk verifikasi', {
      workspace,
      maxSteps: 10,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      callModel: async () => JSON.stringify(responses[Math.min(index++, responses.length - 1)]),
    });
    assert.equal(result.success, true);
    assert.equal(fs.readFileSync(path.join(workspace, 'a.txt'), 'utf8'), 'alpha\n');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
