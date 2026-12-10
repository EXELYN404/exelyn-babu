'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-memory-'));
const workingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-working-'));
process.env.EXELYN_MEMORY_DIR = memoryDir;
process.env.EXELYN_WORKING_MEMORY_DIR = workingDir;
process.env.EXELYN_MEMORY_TEST_WRITES = '1';

const memory = require('../utils/memory_engine');
const workingMemory = require('../utils/working_memory');
const loop = require('../agent/modern_loop');
const guardrails = require('../agent/guardrails');

test.after(() => {
  fs.rmSync(memoryDir, { recursive: true, force: true });
  fs.rmSync(workingDir, { recursive: true, force: true });
});

test('working memory survives a fresh session and is hydrated from disk', () => {
  const history = [
    { role: 'user', content: 'buat file hitung.py', ts: 1 },
    { role: 'tool', name: 'write_file', content: '{"path":"hitung.py"}', result: 'File ditulis', ts: 2 },
  ];
  const state = workingMemory.derive(history, 'buat file hitung.py', null);
  assert.equal(workingMemory.save(state, '/tmp/exelyn-workspace'), true);

  const session = { messages: [] };
  const hydrated = workingMemory.hydrate(session, '/tmp/exelyn-workspace');
  assert.equal(hydrated.goal, 'buat file hitung.py');
  assert.equal(hydrated.artifacts[0].path, 'hitung.py');
  assert.equal(session.workingMemory.goal, 'buat file hitung.py');
});

test('completed and blocked tasks are recorded for cross-session recall', () => {
  memory.recordTask({
    input: 'buat file hitung.py',
    output: 'File hitung.py dibuat dan dijalankan.',
    status: 'done',
    files: ['hitung.py'],
  });
  memory.recordTask({
    input: 'perbaiki syntax hitung.py',
    output: 'SyntaxError pada baris 27 belum diperbaiki.',
    status: 'blocked',
    files: ['hitung.py'],
  });

  const tasks = memory.recentTasks(5);
  assert.equal(tasks.length, 2);
  assert.match(tasks[0].content, /Status: blocked/);
  assert.match(tasks[1].content, /Status: done/);
  assert.match(memory.retrieveRelevant('perbaiki hitung.py')[0].content, /hitung\.py/);
});

test('a follow-up resumes the active goal instead of becoming simple chat', () => {
  const active = {
    goal: 'buat file hitung.py',
    latest: 'buat file hitung.py',
    continuation: false,
    requests: ['buat file hitung.py'],
    artifacts: [{ path: 'hitung.py', action: 'ditulis', tool: 'write_file', ts: 1 }],
    commands: [],
    decisions: [],
  };
  assert.equal(loop.isSimpleChat('lanjut', { history: [], workingMemory: active }), false);
  assert.match(loop.effectiveRequest({ input: 'lanjut', history: [], workingMemory: active }), /buat file hitung\.py/);
  assert.equal(loop.isActionRequest({ input: 'lanjut', history: [], workingMemory: active }), true);
});

test('read-only tools stay repeatable after an edit, while writes keep their guard', () => {
  const guard = guardrails.create({ repeatBlockAfter: 2 });
  assert.equal(guardrails.checkRepeat(guard, 'read_file', { path: 'hitung.py' }).steer, false);
  assert.equal(guardrails.checkRepeat(guard, 'read_file', { path: 'hitung.py' }).steer, true);
  assert.equal(guardrails.isReadOnly('read_file'), true);
  assert.equal(guardrails.isReadOnly('write_file'), false);

  const firstWrite = guardrails.checkRepeat(guard, 'write_file', { path: 'hitung.py', content: 'x' });
  const secondWrite = guardrails.checkRepeat(guard, 'write_file', { path: 'hitung.py', content: 'x' });
  assert.equal(firstWrite.steer, false);
  assert.equal(secondWrite.steer, true);
});

test('a blocked repeated read does not end the turn before the budget extension', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-read-'));
  fs.writeFileSync(path.join(workspace, 'hitung.py'), 'print(1)\n');
  const events = [];
  let calls = 0;
  try {
    const result = await loop.run('analisis file hitung.py', {
      workspace,
      autoSkills: false,
      lsp: false,
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls <= 24) return JSON.stringify({ action: 'read_file', args: { path: 'hitung.py' } });
        return JSON.stringify({ action: 'final', answer: 'Selesai: hitung.py sudah dibaca dan dianalisis.' });
      },
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.ok(calls > 24, `expected the loop to continue past 24 calls, got ${calls}`);
    assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'recovery'));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('the loop extends its own budget and reaches final without a manual continue', async () => {
  let calls = 0;
  const result = await loop.run('buat file hitung.py', {
    fast: true,
    autoSkills: false,
    lsp: false,
    codingGate: false,
    workspace: process.cwd(),
    callModel: async () => {
      calls += 1;
      if (calls <= 26) return JSON.stringify({ action: 'time', args: { tick: calls } });
      return JSON.stringify({ action: 'final', answer: 'Selesai: file hitung.py sudah dibuat dan diverifikasi.' });
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.ok(calls > 24, `expected more than the initial 24-step budget, got ${calls}`);
  assert.match(result.output, /hitung\.py/);
});
