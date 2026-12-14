'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tools = require('../agent/modern_tools');
const jobs = require('../agent/command_jobs');

test('run_command auto-backgrounds a trailing ampersand instead of hanging the turn', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-background-'));
  const ctx = { workspace: dir, state: {} };
  try {
    const started = Date.now();
    const output = await tools.execute('run_command', {
      command: 'node -e "setTimeout(() => {}, 60000)" &',
    }, ctx);
    assert.ok(Date.now() - started < 5000);
    assert.match(output, /\[background\] id=cmd-/);
    const id = output.match(/id=(cmd-[^\s]+)/)[1];
    const status = await tools.execute('command_status', { id }, ctx);
    assert.match(status, /running=yes/);
    await tools.execute('command_stop', { id }, ctx);
  } finally {
    for (const job of jobs.list(ctx, 20)) {
      if (job.running) {
        try { jobs.stop(job.id, ctx); } catch {}
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
