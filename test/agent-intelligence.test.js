'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const stuck = require('../agent/stuck_detector');

test('prompt truncation keeps both the opening instructions and the tail task', () => {
  const text = `HEAD-${'a'.repeat(4000)}-TAIL-TASK-MARKER`;
  const output = loop.capPreserveTail(text, 800);
  assert.match(output, /HEAD-/);
  assert.match(output, /TAIL-TASK-MARKER/);
  assert.match(output, /truncated in the middle/);
  assert.ok(output.length <= 800);
});

test('older observations are summarized instead of silently dropped', () => {
  const observations = Array.from({ length: 14 }, (_, index) => ({
    step: index + 1,
    tool: index === 2 ? 'run_command' : 'read_file',
    args: { path: `file-${index}.txt` },
    result: `result-${index}`,
  }));
  const summary = loop.olderObservationText(observations, 8, 12);
  assert.match(summary, /result-0/);
  assert.match(summary, /run_command/);
  assert.doesNotMatch(summary, /result-13/);
});

test('native context trimming keeps a digest of dropped work', () => {
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'goal' }];
  for (let index = 0; index < 18; index += 1) {
    messages.push({
      role: 'assistant',
      content: `assistant-${index} ${'x'.repeat(600)}`,
      tool_calls: [{ id: `call-${index}`, function: { name: 'write_file', arguments: '{"path":"a.txt"}' } }],
    });
    messages.push({ role: 'tool', tool_call_id: `call-${index}`, content: `tool-${index} ${'y'.repeat(600)}` });
  }
  const trimmed = loop.trimNativeMessages(messages, 4000);
  assert.ok(trimmed.length < messages.length);
  assert.ok(trimmed.some((message) => message.role === 'system' && /PREVIOUS CONTEXT SUMMARY/.test(message.content)));
  assert.ok(trimmed.some((message) => message.role === 'system' && /write_file/.test(message.content)));
});

test('stuck detector catches repeated failures with slightly different args', () => {
  const observations = [
    { step: 1, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: exit 1' },
    { step: 2, tool: 'run_command', args: { command: 'npm test -- --runInBand' }, result: 'ERROR: exit 1' },
    { step: 3, tool: 'run_command', args: { command: 'npm test  ' }, result: 'ERROR: exit 1' },
  ];
  const result = stuck.detect(observations);
  assert.equal(result.stuck, true);
  assert.equal(result.kind, 'repeated-failure');
  assert.equal(result.tool, 'run_command');
});

test('stuck detector resets after a real edit', () => {
  const observations = [
    { step: 1, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: exit 1' },
    { step: 2, tool: 'run_command', args: { command: 'npm test -- --runInBand' }, result: 'ERROR: exit 1' },
    { step: 3, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js' },
    { step: 4, tool: 'run_command', args: { command: 'npm test -- --runInBand' }, result: 'ERROR: exit 1' },
  ];
  assert.equal(stuck.detect(observations), null);
});

test('loop recovers when the same result repeats through different arguments', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-stuck-'));
  let calls = 0;
  try {
    const result = await loop.runJson('jalankan perintah sampai selesai', {
      workspace,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      actionGate: false,
      failureGate: false,
      codingGate: false,
      todoGate: false,
      lspGate: false,
      verifyCommand: false,
      callModel: async ({ prompt }) => {
        if (/RECOVERY automatically/.test(prompt)) return JSON.stringify({ action: 'final', answer: 'New approach succeeded.' });
        calls += 1;
        return JSON.stringify({
          action: 'run_command',
          args: { command: `node -e "process.stdout.write('SAME-OUTPUT')"${' '.repeat(calls)}` },
        });
      },
    });
    assert.equal(result.success, true);
    assert.match(result.output, /New approach succeeded/);
    assert.ok(result.observations.some((item) => item.tool === 'run_command'));
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('loop ticks carry the previous tick result into the next prompt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-loops-'));
  const previousDir = process.env.EXELYN_LOOPS_DIR;
  process.env.EXELYN_LOOPS_DIR = dir;
  const orchestrator = require('../orchestrator');
  const original = orchestrator.run;
  const seen = [];
  orchestrator.run = async (prompt, ctx) => {
    seen.push(ctx.history);
    return { success: true, output: `tick-result-${seen.length}` };
  };
  try {
    delete require.cache[require.resolve('../agent/loops')];
    const loops = require('../agent/loops');
    loops.start({ sessionId: 'loop-test', prompt: 'lanjutkan pekerjaan', interval: '1m' }, {});
    await loops.tick('loop-test', {});
    await loops.tick('loop-test', {});
    assert.equal(seen[0].length, 0);
    assert.ok(seen[1].some((message) => /tick-result-1/.test(String(message.content || ''))));
    loops.stop('loop-test');
  } finally {
    orchestrator.run = original;
    if (previousDir == null) delete process.env.EXELYN_LOOPS_DIR;
    else process.env.EXELYN_LOOPS_DIR = previousDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('delegation passes parent context and a deeper child budget', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-jobs-'));
  const previousDir = process.env.EXELYN_JOBS_DIR;
  process.env.EXELYN_JOBS_DIR = dir;
  const modernLoop = require('../agent/modern_loop');
  const original = modernLoop.run;
  let seen = null;
  modernLoop.run = async (prompt, ctx) => {
    seen = ctx;
    return { success: true, output: 'child done', steps: [{ role: 'read_file', status: 'done' }], savedFiles: ['a.txt'] };
  };
  try {
    delete require.cache[require.resolve('../agent/job_store')];
    delete require.cache[require.resolve('../agent/delegation')];
    const delegation = require('../agent/delegation');
    const queued = delegation.enqueue('subtask', { context: 'PARENT-CONTEXT-MARKER', maxSteps: 15, workspace: dir });
    assert.equal(queued.ok, true);
    const result = await delegation.runJob(queued.job.id, { workspace: dir });
    assert.equal(result.ok, true);
    assert.equal(seen.maxSteps, 15);
    assert.match(seen.history[0].content, /PARENT-CONTEXT-MARKER/);
  } finally {
    modernLoop.run = original;
    if (previousDir == null) delete process.env.EXELYN_JOBS_DIR;
    else process.env.EXELYN_JOBS_DIR = previousDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
