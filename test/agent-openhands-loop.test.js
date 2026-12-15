'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const provider = require('../provider/router');
const commandJobs = require('../agent/command_jobs');
const stuckDetector = require('../agent/stuck_detector');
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

test('json loop extends its own step budget until the task finishes', async () => {
  const workspace = tempWorkspace();
  let calls = 0;
  try {
    const result = await loop.runJson('selesaikan task bertahap', {
      workspace,
      maxSteps: 1,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: async () => {
        calls += 1;
        if (calls < 4) {
          return JSON.stringify({
            action: 'run_command',
            args: { command: `node -e "process.exit(0)"${' '.repeat(calls)}` },
          });
        }
        return JSON.stringify({ action: 'final', answer: 'selesai bertahap' });
      },
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.equal(result.output, 'selesai bertahap');
    assert.ok(calls >= 4);
    assert.equal(result.steps.length, 3);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('native loop extends its own step budget until the task finishes', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  let calls = 0;
  provider.chat = async () => {
    calls += 1;
    if (calls < 3) {
      return {
        content: null,
        tool_calls: [{
          id: `call-${calls}`,
          type: 'function',
          function: { name: 'run_command', arguments: JSON.stringify({ command: `node -e "process.exit(0)"${' '.repeat(calls)}` }) },
        }],
        message: {},
      };
    }
    return {
      content: null,
      tool_calls: [{
        id: 'call-finish-cont',
        type: 'function',
        function: { name: 'finish', arguments: JSON.stringify({ message: 'Native selesai bertahap.' }) },
      }],
      message: {},
    };
  };
  try {
    const result = await loop.runNative('selesaikan task native bertahap', {
      maxSteps: 1,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Native selesai bertahap.');
    assert.ok(calls >= 3);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('blocked turns keep their checkpoint for automatic continuation', async () => {
  const workspace = tempWorkspace();
  try {
    const result = await loop.run('selesaikan task panjang', {
      workspace,
      maxSteps: 1,
      autoContinue: false,
      autoApprove: true,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: async () => JSON.stringify({
        action: 'run_command',
        args: { command: 'node -e "process.exit(0)"' },
      }),
    });
    assert.equal(result.blocked, true);
    const checkpointPath = path.join(workspace, '.exelyn', 'turn-state.json');
    assert.equal(fs.existsSync(checkpointPath), true);
    const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
    assert.equal(checkpoint.steps.length, 1);
    assert.equal(checkpoint.observations.length, 1);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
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

test('native loop recovers from an empty model response instead of stopping', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  let calls = 0;
  provider.chat = async () => {
    calls += 1;
    if (calls === 1) return { content: '', tool_calls: [], message: {} };
    if (calls === 2) {
      return {
        content: null,
        tool_calls: [{
          id: 'call-after-empty',
          type: 'function',
          function: { name: 'run_command', arguments: JSON.stringify({ command: 'node -e "process.exit(0)"' }) },
        }],
        message: {},
      };
    }
    return {
      content: null,
      tool_calls: [{
        id: 'call-finish-after-empty',
        type: 'function',
        function: { name: 'finish', arguments: JSON.stringify({ message: 'Selesai setelah respons kosong.' }) },
      }],
      message: {},
    };
  };
  try {
    const result = await loop.runNative('selesaikan task native', {
      maxSteps: 3,
      autoApprove: true,
      autoSkills: false,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Selesai setelah respons kosong.');
    assert.equal(calls, 3);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('json loop bounds a monologue instead of looping forever', async () => {
  const workspace = tempWorkspace();
  let calls = 0;
  try {
    const result = await loop.runJson('perbaiki file target.txt', {
      workspace,
      maxSteps: 10,
      autoContinue: false,
      autoApprove: true,
      autoSkills: false,
      judge: false,
      critic: false,
      codingGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: async () => {
        calls += 1;
        return JSON.stringify({ action: 'final', answer: 'saya akan mengerjakan' });
      },
    });
    assert.equal(result.blocked, true);
    assert.equal(result.retryable, false);
    assert.ok(calls <= 12, `expected bounded calls, got ${calls}`);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('json loop repairs a failed verification instead of accepting the first final', async () => {
  const workspace = tempWorkspace();
  const events = [];
  let calls = 0;
  try {
    const result = await loop.runJson('buat file selesai.txt lalu verifikasi', {
      workspace,
      maxSteps: 2,
      autoApprove: true,
      autoSkills: false,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: 'test -f selesai.txt',
      tools: ['read_file', 'write_file', 'run_command'],
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'final', answer: 'selesai' });
        if (calls === 2) return JSON.stringify({ action: 'write_file', args: { path: 'selesai.txt', content: 'ok' } });
        return JSON.stringify({ action: 'final', answer: 'selesai dan verifikasi lulus' });
      },
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.equal(result.output, 'selesai dan verifikasi lulus');
    assert.ok(events.some((event) => event.type === 'verification' && event.ok === false));
    assert.ok(events.some((event) => event.type === 'verification' && event.ok === true));
    assert.equal(calls, 3);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('stuck detector recognizes a repeated context-window failure', () => {
  const observations = Array.from({ length: 3 }, (_, index) => ({
    step: index + 1,
    tool: 'run_command',
    args: { command: 'npm test' },
    result: 'Error: context window exceeded; reduce the length of the prompt',
  }));
  const result = stuckDetector.detect(observations);
  assert.equal(result?.kind, 'context');
  assert.match(result.hint, /Condense|prune/i);
});

test('json loop keeps extending past the old 120-step ceiling', async () => {
  let calls = 0;
  const result = await loop.run('buat file hitung.py', {
    fast: true,
    autoSkills: false,
    judge: false,
    lsp: false,
    codingGate: false,
    workspace: process.cwd(),
    callModel: async () => {
      calls += 1;
      if (calls <= 130) return JSON.stringify({ action: 'time', args: { tick: calls } });
      return JSON.stringify({ action: 'final', answer: 'Selesai setelah 130 langkah.' });
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.equal(calls, 131);
  assert.match(result.output, /130 langkah/);
});

test('stuck detector treats three consecutive failed actions as a stuck loop', () => {
  const observations = [
    { step: 1, tool: 'read_file', args: { path: 'a.txt' }, result: 'File does not exist: a.txt' },
    { step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'Error: missing script test' },
    { step: 3, tool: 'edit_file', args: { path: 'b.js' }, result: 'Error: Old text was not found.' },
  ];
  const result = stuckDetector.detect(observations);
  assert.equal(result?.kind, 'action-error');
  assert.match(result.hint, /earliest error|root cause/i);
});

test('native loop writes to an explicit new-project target without guard conflicts', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const workspace = tempWorkspace();
  const calls = [
    { name: 'list_files', arguments: { path: 'sandbox/project-board' } },
    { name: 'write_file', arguments: { path: 'sandbox/project-board/package.json', content: '{"name":"project-board"}\n' } },
    { name: 'write_file', arguments: { path: 'sandbox/project-board/index.js', content: 'console.log("ok")\n' } },
    { name: 'run_command', arguments: { command: 'node --check index.js' } },
    { name: 'finish', arguments: { message: 'Project dibuat dan diverifikasi.' } },
  ];
  let index = 0;
  provider.supportsNativeTools = () => true;
  provider.chat = async () => {
    const call = calls[Math.min(index++, calls.length - 1)];
    return {
      content: null,
      tool_calls: [{
        id: `call-${index}`,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      }],
      message: {},
    };
  };
  try {
    const result = await loop.run(
      'Bangun aplikasi manajemen proyek tim dari nol di folder sandbox/project-board.',
      {
        workspace,
        autoApprove: true,
        judge: false,
        codingGate: false,
        webGate: false,
        autoSkills: false,
        maxSteps: 12,
        stream: false,
      }
    );
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.match(result.observations[0].result, /Target is empty/);
    assert.match(fs.readFileSync(path.join(workspace, 'sandbox', 'project-board', 'index.js'), 'utf8'), /ok/);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('native loop stops after repeated provider timeouts instead of retrying forever', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  let calls = 0;
  provider.chat = async () => {
    calls += 1;
    throw new Error('Stream first token timeout (1s)');
  };
  try {
    const result = await loop.runNative('Selesaikan tugas ini', {
      maxSteps: 10,
      recoveryAttempts: 10,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
    });
    assert.equal(result.blocked, true);
    assert.match(result.error, /Provider timed out 2x/);
    assert.match(result.output, /Provider timed out 2x/);
    assert.equal(calls, 2);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('native loop cancels promptly while waiting for the model', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  provider.supportsNativeTools = () => true;
  provider.chat = () => new Promise((resolve) => setTimeout(() => resolve({ content: 'late', tool_calls: [], message: {} }), 500));
  let cancelled = false;
  setTimeout(() => { cancelled = true; }, 20);
  try {
    const started = Date.now();
    const result = await loop.runNative('Selesaikan tugas ini', {
      maxSteps: 3,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      evidenceGate: false,
      todoGate: false,
      modelWaitPollMs: 10,
      onEvent: () => {},
      isCancelled: () => cancelled,
    });
    assert.equal(result.cancelled, true);
    assert.ok(Date.now() - started < 400, 'cancel should not wait for the provider');
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});
