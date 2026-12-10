'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-orch-memory-'));
process.env.EXELYN_MEMORY_DIR = memoryDir;

const modernLoop = require('../agent/modern_loop');
const orchestrator = require('../orchestrator');
const originalRun = modernLoop.run;

test.after(() => {
  modernLoop.run = originalRun;
  fs.rmSync(memoryDir, { recursive: true, force: true });
});

test('orchestrator retries a blocked result automatically', async () => {
  const calls = [];
  modernLoop.run = async (input, ctx) => {
    calls.push({ input, history: ctx.history });
    if (calls.length === 1) {
      return {
        success: true,
        blocked: true,
        output: 'Batas langkah tercapai; file hitung.py belum selesai.',
        error: 'batas langkah',
        steps: [{ role: 'write_file', status: 'done' }],
        workingMemory: { goal: 'buat file hitung.py', artifacts: [{ path: 'hitung.py' }] },
      };
    }
    return {
      success: true,
      blocked: false,
      output: 'File hitung.py selesai dan lolos verifikasi.',
      steps: [{ role: 'run_command', status: 'done' }],
      workingMemory: { goal: 'buat file hitung.py', artifacts: [{ path: 'hitung.py' }] },
    };
  };

  const result = await orchestrator.run('buat file hitung.py', {
    history: [{ role: 'user', content: 'buat file hitung.py' }],
    workspace: process.cwd(),
    autoContinueRounds: 1,
    autoSkills: false,
  });

  assert.equal(calls.length, 2);
  assert.equal(result.blocked, false);
  assert.match(result.output, /lolos verifikasi/);
  assert.match(calls[1].history.at(-1).content, /STATUS TURN SEBELUMNYA/);
});
