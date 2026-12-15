'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loop = require('../agent/modern_loop');

test('recovery tells the model to finish when the deliverable was already written and checked', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-evidence-hint-'));
  let sawHint = false;
  let reads = 0;
  try {
    const result = await loop.runJson('tulis hasil.txt lalu verifikasi', {
      workspace,
      maxSteps: 12,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      autoFinalize: false,
      callModel: async ({ prompt }) => {
        if (/EVIDENCE COMPLETE/.test(prompt)) {
          sawHint = true;
          return JSON.stringify({ action: 'final', answer: 'Selesai: hasil.txt sudah ditulis dan dibaca.' });
        }
        reads += 1;
        if (reads === 1) return JSON.stringify({ action: 'write_file', args: { path: 'hasil.txt', content: 'ok\n' } });
        return JSON.stringify({ action: 'read_file', args: { path: 'hasil.txt' } });
      },
    });
    assert.equal(result.success, true);
    assert.equal(sawHint, true);
    assert.match(result.output, /hasil\.txt/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
