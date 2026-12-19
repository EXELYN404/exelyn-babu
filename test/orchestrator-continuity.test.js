'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-orch-memory-'));
process.env.EXELYN_MEMORY_DIR = memoryDir;
process.env.EXELYN_MEMORY_TEST_WRITES = '1';

const modernLoop = require('../agent/modern_loop');
const orchestrator = require('../orchestrator');
const memory = require('../utils/memory_engine');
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

test('a new session does not replay short-term memory from another workspace', async () => {
  memory.saveShortTerm('tambahkan fungsi bagi di src/math.js', 'Fungsi bagi selesai.');
  let captured = null;
  modernLoop.run = async (input, ctx) => {
    captured = ctx;
    return { success: true, blocked: false, output: 'ok', steps: [] };
  };
  await orchestrator.run('tambahkan fungsi kali di src/math.js', {
    history: [],
    workspace: process.cwd(),
    autoContinueRounds: 0,
    autoSkills: false,
    ambient: false,
  });
  assert.deepEqual(captured.history, []);
});

test('orchestrator keeps recovering through several rounds before reporting a blocker', async () => {
  let calls = 0;
  modernLoop.run = async () => {
    calls += 1;
    if (calls < 4) {
      return {
        success: true,
        blocked: true,
        retryable: true,
        output: `Ronde ${calls} berhenti di blocker.`,
        error: 'Hard stop: tool write_file terus dipanggil.',
        steps: [{ role: 'write_file', status: 'blocked' }],
        workingMemory: { goal: 'buat landing page', artifacts: [] },
      };
    }
    return {
      success: true,
      blocked: false,
      output: 'Landing page selesai setelah beberapa ronde recovery.',
      steps: [{ role: 'write_file', status: 'done' }],
      workingMemory: { goal: 'buat landing page', artifacts: [{ path: 'landing.html' }] },
    };
  };

  const result = await orchestrator.run('buat landing page', {
    history: [{ role: 'user', content: 'buat landing page' }],
    workspace: process.cwd(),
    autoContinueRounds: 3,
    autoSkills: false,
  });

  assert.equal(calls, 4);
  assert.equal(result.blocked, false);
  assert.match(result.output, /beberapa ronde recovery/);
});


test('orchestrator keeps going beyond the legacy two-round limit by default', async () => {
  const previous = process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
  delete process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
  let calls = 0;
  modernLoop.run = async () => {
    calls += 1;
    if (calls < 4) {
      return {
        success: true,
        blocked: true,
        retryable: true,
        output: `Ronde ${calls} belum selesai.`,
        error: 'batas 8 langkah',
        steps: [{ role: 'run_command', status: 'done' }],
        workingMemory: { goal: 'selesaikan task', artifacts: [] },
      };
    }
    return {
      success: true,
      blocked: false,
      output: 'Task selesai.',
      steps: [{ role: 'run_command', status: 'done' }],
      workingMemory: { goal: 'selesaikan task', artifacts: [] },
    };
  };
  try {
    const result = await orchestrator.run('selesaikan task', {
      history: [{ role: 'user', content: 'selesaikan task' }],
      workspace: process.cwd(),
      autoSkills: false,
    });
    assert.equal(calls, 4);
    assert.equal(result.blocked, false);
    assert.match(result.output, /Task selesai/);
  } finally {
    if (previous === undefined) delete process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
    else process.env.EXELYN_AUTO_CONTINUE_ROUNDS = previous;
    modernLoop.run = originalRun;
  }
});

test('orchestrator has no small default recovery-round cap', async () => {
  let calls = 0;
  modernLoop.run = async () => {
    calls += 1;
    if (calls <= 8) {
      return {
        success: true,
        blocked: true,
        retryable: true,
        output: `Ronde ${calls} belum selesai.`,
        error: 'batas langkah sementara',
        steps: [{ role: 'run_command', status: 'done' }],
        workingMemory: { goal: 'selesaikan task panjang', artifacts: [] },
      };
    }
    return {
      success: true,
      blocked: false,
      output: 'Task panjang selesai.',
      steps: [{ role: 'run_command', status: 'done' }],
      workingMemory: { goal: 'selesaikan task panjang', artifacts: [] },
    };
  };
  try {
    const result = await orchestrator.run('selesaikan task panjang', {
      history: [{ role: 'user', content: 'selesaikan task panjang' }],
      workspace: process.cwd(),
      autoSkills: false,
    });
    assert.equal(calls, 9);
    assert.equal(result.blocked, false);
    assert.match(result.output, /Task panjang selesai/);
  } finally {
    modernLoop.run = originalRun;
  }
});

test('orchestrator retries a transient runtime exception before reporting it', async () => {
  let calls = 0;
  const events = [];
  modernLoop.run = async () => {
    calls += 1;
    if (calls === 1) throw new Error('ECONNRESET: socket hang up');
    return {
      success: true,
      blocked: false,
      output: 'Pulih setelah error sementara.',
      steps: [],
      workingMemory: { goal: 'pulihkan koneksi', artifacts: [] },
    };
  };
  try {
    const result = await orchestrator.run('pulihkan koneksi', {
      history: [{ role: 'user', content: 'pulihkan koneksi' }],
      workspace: process.cwd(),
      autoSkills: false,
      onEvent: (event) => events.push(event),
    });
    assert.equal(calls, 2);
    assert.equal(result.blocked, false);
    assert.match(result.output, /Pulih/);
    assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'transient_error'));
  } finally {
    modernLoop.run = originalRun;
  }
});

test('orchestrator resumes checkpoint progress instead of repeating the same tool', async () => {
  const previousRounds = process.env.EXELYN_RECOVERY_ROUNDS;
  const previousAuto = process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
  process.env.EXELYN_RECOVERY_ROUNDS = '0';
  process.env.EXELYN_AUTO_CONTINUE_ROUNDS = '5';
  modernLoop.run = originalRun;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-resume-'));
  let calls = 0;
  try {
    const result = await orchestrator.run('perbaiki file target.txt', {
      workspace,
      maxSteps: 1,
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
      callModel: async () => {
        calls += 1;
        if (calls <= 2) {
          return JSON.stringify({
            action: 'run_command',
            args: { command: `node -e "process.exit(0)"${' '.repeat(calls)}` },
          });
        }
        return JSON.stringify({ action: 'final', answer: 'orchestrator selesai' });
      },
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.equal(result.output, 'orchestrator selesai');
    assert.equal(result.steps.length, 1);
    assert.equal(result.observations.length, 1);
    assert.equal(calls, 3);
  } finally {
    if (previousRounds === undefined) delete process.env.EXELYN_RECOVERY_ROUNDS;
    else process.env.EXELYN_RECOVERY_ROUNDS = previousRounds;
    if (previousAuto === undefined) delete process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
    else process.env.EXELYN_AUTO_CONTINUE_ROUNDS = previousAuto;
    modernLoop.run = originalRun;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('orchestrator stops retrying when consecutive rounds make no progress', async () => {
  modernLoop.run = async () => ({
    success: true,
    blocked: true,
    retryable: true,
    error: 'blocker yang sama',
    output: 'output yang sama',
    steps: [],
    observations: [],
    savedFiles: [],
  });
  let calls = 0;
  const counted = modernLoop.run;
  modernLoop.run = async (...args) => {
    calls += 1;
    return counted(...args);
  };
  try {
    const result = await orchestrator.run('task yang macet', { autoSkills: false });
    assert.equal(result.blocked, true);
    assert.equal(calls, 3);
  } finally {
    modernLoop.run = originalRun;
  }
});

test('stagnation ignores a growing cumulative step count', async () => {
  let calls = 0;
  modernLoop.run = async () => {
    calls += 1;
    return {
      success: true,
      blocked: true,
      retryable: true,
      error: 'blocker yang sama',
      output: 'output yang sama',
      steps: Array.from({ length: calls }, () => ({ role: 'run_command', status: 'done', summary: 'same' })),
      observations: [{ tool: 'run_command', result: 'same' }],
      savedFiles: [],
    };
  };
  try {
    const result = await orchestrator.run('task yang macet dengan langkah bertambah', { autoSkills: false });
    assert.equal(result.blocked, true);
    assert.equal(calls, 3);
  } finally {
    modernLoop.run = originalRun;
  }
});

test('heavy design tasks route to the strong model only when no model is forced', () => {
  const orchestrator = require('../orchestrator');
  const previous = process.env.AI_PROVIDER;
  const pinned = ['EXELYN_MODEL', 'MODEL_DEFAULT', 'MODEL_AGENT', 'NIM_MODEL', 'NVIDIA_MODEL'];
  const saved = Object.fromEntries(pinned.map((key) => [key, process.env[key]]));
  process.env.AI_PROVIDER = 'nvidia';
  for (const key of pinned) delete process.env[key];
  try {
    assert.equal(orchestrator.heavyModelFor('Redesign the dashboard and remove generic UI', {}), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(orchestrator.heavyModelFor('fix a typo', {}), null);
    assert.equal(orchestrator.heavyModelFor('Redesign the dashboard', { model: 'custom/model' }), null);
  } finally {
    if (previous == null) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous;
    for (const key of pinned) {
      if (saved[key] == null) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});


test('short-term memory replay is scoped to the current workspace', async () => {
  const workspaceA = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-ws-a-'));
  const workspaceB = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-ws-b-'));
  let captured = null;
  modernLoop.run = async (input, ctx) => {
    captured = ctx;
    return { success: true, blocked: false, output: 'ok', steps: [] };
  };
  try {
    memory.saveShortTerm('tambahkan fungsi bagi di src/math.js', 'Fungsi bagi selesai.', workspaceA);
    await orchestrator.run('tambahkan fungsi kali di src/math.js', {
      workspace: workspaceB,
      autoContinueRounds: 0,
      autoSkills: false,
      ambient: false,
    });
    assert.deepEqual(captured.history, []);

    memory.saveShortTerm('buat halaman profil', 'Halaman profil selesai.', workspaceB);
    await orchestrator.run('lanjutkan halaman profil', {
      workspace: workspaceB,
      autoContinueRounds: 0,
      autoSkills: false,
      ambient: false,
    });
    assert.match(captured.history[0].content, /buat halaman profil/);
    assert.equal(captured.history.some((item) => /fungsi bagi/.test(item.content || '')), false);
  } finally {
    fs.rmSync(workspaceA, { recursive: true, force: true });
    fs.rmSync(workspaceB, { recursive: true, force: true });
  }
});


test('task long-term memory is not recalled across workspaces', () => {
  const workspaceA = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-lt-a-'));
  const workspaceB = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-lt-b-'));
  const marker = `alpha-${Date.now()}`;
  try {
    memory.recordTask({ input: `tugas ${marker}`, output: `hasil ${marker}`, workspace: workspaceA });
    const fromB = memory.retrieveRelevant(`tugas ${marker}`, 10, workspaceB);
    assert.equal(fromB.some((item) => item.type === 'long' && String(item.content || '').includes(marker)), false);
    const fromA = memory.retrieveRelevant(`tugas ${marker}`, 10, workspaceA);
    assert.equal(fromA.some((item) => item.type === 'long' && String(item.content || '').includes(marker)), true);
    assert.equal(memory.recentTasks(20, workspaceB).some((item) => String(item.content || '').includes(marker)), false);
    assert.equal(memory.recentTasks(20, workspaceA).some((item) => String(item.content || '').includes(marker)), true);
  } finally {
    fs.rmSync(workspaceA, { recursive: true, force: true });
    fs.rmSync(workspaceB, { recursive: true, force: true });
  }
});
