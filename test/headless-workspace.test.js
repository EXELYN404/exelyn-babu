'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('orchestrator keeps an explicit workspace separate from the active project', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-headless-workspace-'));
  const orchestrator = require('../orchestrator');
  let call = 0;
  try {
    await orchestrator.run('Buat file note.txt berisi halo lalu jalankan.', {
      workspace: dir,
      autoApprove: true,
      maxSteps: 4,
      callModel: async () => {
        call += 1;
        if (call === 1) return '{"action":"write_file","args":{"path":"note.txt","content":"halo"}}';
        if (call === 2) return '{"action":"run_command","args":{"command":"cat note.txt"}}';
        return '{"action":"final","answer":"File note.txt berisi halo sudah dibuat dan diverifikasi."}';
      },
    });
    assert.equal(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'halo');
    assert.equal(fs.existsSync(path.join(path.resolve(__dirname, '..'), 'note.txt')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('headless run passes the process cwd to the orchestrator', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-headless-cwd-'));
  const orchestratorPath = require.resolve('../orchestrator');
  const original = require.cache[orchestratorPath];
  let captured = null;
  const headlessPath = require.resolve('../agent/run_headless');
  const previousHeadless = require.cache[headlessPath];
  require.cache[orchestratorPath] = {
    id: orchestratorPath,
    filename: orchestratorPath,
    loaded: true,
    exports: {
      run: async (input, ctx) => {
        captured = ctx;
        return { success: true, output: 'ok', steps: [] };
      },
    },
  };
  delete require.cache[headlessPath];
  const previousCwd = process.cwd();
  try {
    const headless = require('../agent/run_headless');
    const code = await headless.run(['test', '--cwd', dir, '--json', '--no-trace'], { write: () => {}, writeErr: () => {} });
    assert.equal(code, 0);
    assert.equal(captured.workspace, dir);
  } finally {
    process.chdir(previousCwd);
    if (original) require.cache[orchestratorPath] = original;
    else delete require.cache[orchestratorPath];
    if (previousHeadless) require.cache[headlessPath] = previousHeadless;
    else delete require.cache[headlessPath];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
