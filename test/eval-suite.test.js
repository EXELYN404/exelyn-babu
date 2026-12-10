'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-eval-'));
process.env.EXELYN_TRACE_DIR = path.join(dir, 'traces');
process.env.EXELYN_EVALS_DIR = path.join(dir, 'evals');
const trace = require('../agent/trace');
const suite = require('../agent/eval_suite');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a trace becomes a regression case with its tools and final output', () => {
  const id = 'trace-demo';
  trace.append(id, { type: 'start', input: 'buat file' });
  trace.append(id, { type: 'tool_start', tool: 'write_file' });
  trace.append(id, { type: 'tool', tool: 'write_file', output: 'ok' });
  trace.append(id, { type: 'final', ok: true, output: 'selesai' });
  const result = suite.fromTrace(id);
  assert.equal(result.ok, true);
  assert.equal(result.case.input, 'buat file');
  assert.equal(result.case.output, 'selesai');
  assert.deepEqual(result.case.tools, ['write_file']);
  assert.equal(suite.load(id).success, true);
});

test('run passes when the expected tool and success state match', async () => {
  const result = await suite.run('trace-demo', {
    runner: async () => ({ success: true, output: 'ok', steps: [{ tool: 'write_file' }] }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.pass, true);
  assert.match(suite.format(result), /PASS/);
});

test('run fails and names missing tools', async () => {
  const result = await suite.run('trace-demo', {
    runner: async () => ({ success: true, output: 'ok', steps: [] }),
  });
  assert.equal(result.pass, false);
  assert.deepEqual(result.missing, ['write_file']);
  assert.match(suite.format(result), /missing tools: write_file/);
});
