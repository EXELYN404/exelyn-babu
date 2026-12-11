'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const judge = require('../agent/judge');
const loop = require('../agent/modern_loop');
const provider = require('../provider/router');

function fakeModel(responses) {
  let index = 0;
  return async () => {
    const value = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return value;
  };
}

test('judge parser accepts fenced JSON and rejects malformed output', () => {
  assert.deepEqual(judge.parseVerdict('```json\n{"verdict":"fail","reason":"x","missing":["test"]}\n```'), {
    ok: false,
    verdict: 'fail',
    reason: 'x',
    missing: ['test'],
  });
  assert.equal(judge.parseVerdict('not json'), null);
});

test('judge rejects a weak final answer and the loop continues until it passes', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-judge-'));
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'bukti 42\n');
  const originalCall = provider.call;
  const previousMin = process.env.EXELYN_JUDGE_MIN_STEPS;
  process.env.EXELYN_JUDGE_MIN_STEPS = '1';
  let calls = 0;
  provider.call = async () => {
    calls += 1;
    if (calls === 1) return '{"verdict":"fail","reason":"belum menyebut bukti","missing":["baca file"]}';
    return '{"verdict":"pass","reason":"cukup"}';
  };
  try {
    const result = await loop.run('Baca a.txt lalu sebutkan isinya.', {
      workspace,
      maxSteps: 4,
      callModel: fakeModel([
        '{"action":"read_file","args":{"path":"a.txt"}}',
        '{"action":"final","answer":"Isinya bukti 42."}',
        '{"action":"final","answer":"Isinya bukti 42, sudah dibaca."}',
      ]),
    });
    assert.equal(result.success, true);
    assert.match(result.output, /bukti 42/);
    assert.equal(calls, 2);
    assert.ok(result.observations.some((item) => item.tool === 'judge'));
  } finally {
    provider.call = originalCall;
    if (previousMin == null) delete process.env.EXELYN_JUDGE_MIN_STEPS;
    else process.env.EXELYN_JUDGE_MIN_STEPS = previousMin;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('judge skips the extra LLM call when verification already passed', () => {
  const state = {
    steps: [{ role: 'write_file', status: 'done' }, { role: 'run_command', status: 'done' }],
    observations: [{ tool: 'verify', result: 'Verifikasi lulus: npm test' }],
  };
  assert.equal(judge.hasPassingVerification(state), true);
  assert.equal(judge.shouldEvaluate(state, {}), false);
  const failedLater = { ...state, observations: [...state.observations, { tool: 'verify', result: 'Verification failed: npm test (exit 1)' }] };
  assert.equal(judge.hasPassingVerification(failedLater), false);
  const previous = process.env.EXELYN_JUDGE_FAST;
  process.env.EXELYN_JUDGE_FAST = '0';
  try {
    assert.equal(judge.shouldEvaluate(state, {}), true);
  } finally {
    if (previous == null) delete process.env.EXELYN_JUDGE_FAST;
    else process.env.EXELYN_JUDGE_FAST = previous;
  }
});

test('judge and LSP stay enabled even when old opt-out variables are set', () => {
  const judge = require('../agent/judge');
  const lsp = require('../agent/lsp');
  const previousJudge = process.env.EXELYN_JUDGE;
  const previousLsp = process.env.EXELYN_LSP;
  process.env.EXELYN_JUDGE = '0';
  process.env.EXELYN_LSP = '0';
  try {
    assert.equal(judge.enabled({}), true);
    assert.equal(lsp.enabled({}), true);
  } finally {
    if (previousJudge == null) delete process.env.EXELYN_JUDGE;
    else process.env.EXELYN_JUDGE = previousJudge;
    if (previousLsp == null) delete process.env.EXELYN_LSP;
    else process.env.EXELYN_LSP = previousLsp;
  }
});
