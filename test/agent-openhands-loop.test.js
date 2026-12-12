'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const provider = require('../provider/router');
const commandJobs = require('../agent/command_jobs');
const timeouts = require('../utils/timeouts');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-openhands-'));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('native loop finishes through the finish tool', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  provider.chat = async () => ({
    content: null,
    tool_calls: [{
      id: 'call-finish-1',
      type: 'function',
      function: { name: 'finish', arguments: JSON.stringify({ message: 'Task selesai dan terverifikasi.' }) },
    }],
    message: {},
  });
  try {
    const result = await loop.runNative('Selesaikan tugas ini', {
      maxSteps: 3,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Task selesai dan terverifikasi.');
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('native loop recovers from a command timeout and finishes', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  let turn = 0;
  provider.chat = async () => {
    turn += 1;
    if (turn === 1) {
      return {
        content: null,
        tool_calls: [{
          id: 'call-slow',
          type: 'function',
          function: { name: 'run_command', arguments: JSON.stringify({ command: 'node -e "setTimeout(() => {}, 5000)"', timeout: 1000 }) },
        }],
        message: {},
      };
    }
    if (turn === 2) {
      return {
        content: null,
        tool_calls: [{
          id: 'call-fast',
          type: 'function',
          function: { name: 'run_command', arguments: JSON.stringify({ command: 'node -e "process.exit(0)"', timeout: 5000 }) },
        }],
        message: {},
      };
    }
    return {
      content: null,
      tool_calls: [{
        id: 'call-finish-2',
        type: 'function',
        function: { name: 'finish', arguments: JSON.stringify({ message: 'Build diperiksa ulang dan selesai.' }) },
      }],
      message: {},
    };
  };
  try {
    const result = await loop.runNative('Jalankan build lalu selesaikan', {
      maxSteps: 5,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Build diperiksa ulang dan selesai.');
    assert.equal(result.steps[0].ok, false);
    assert.equal(result.steps[1].ok, true);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('transient provider timeout is recoverable', () => {
  assert.equal(loop.isTransientModelError('Semua provider native gagal. nvidia: Stream timeout (20s)'), true);
  assert.equal(loop.isTerminalModelError('Semua provider native gagal. nvidia: Stream timeout (20s)'), false);
  assert.equal(loop.isHardStopReason('Semua provider native gagal. nvidia: Stream timeout (20s)'), false);
});

test('long build defaults use a ten-minute command budget', () => {
  assert.ok(timeouts.commandTimeout() >= 600000);
  assert.ok(timeouts.toolTimeout() > timeouts.commandMaxTimeout());
  const { commandTimeoutMs } = require('../agent/modern_tools');
  assert.ok(commandTimeoutMs('cargo build') >= 600000);
});

test('background command survives one step and reports output and exit code', async () => {
  const workspace = tempWorkspace();
  const meta = commandJobs.start('printf "build-output\\n"; sleep 0.15; printf "done\\n"', {
    ctx: { workspace },
    cwd: workspace,
  });
  assert.match(meta.id, /^cmd-/);
  let status;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(50);
    status = commandJobs.status(meta.id, { workspace });
    if (!status.running && status.exitCode != null) break;
  }
  assert.equal(status.running, false);
  assert.equal(status.exitCode, 0);
  assert.match(status.output, /build-output/);
  assert.match(status.output, /done/);
  fs.rmSync(workspace, { recursive: true, force: true });
});
