'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const headless = require('../agent/run_headless');
const orchestrator = require('../orchestrator');

test('headless run exits non-zero and reports ok=false when the agent is blocked', async () => {
  const original = orchestrator.run;
  orchestrator.run = async () => ({
    success: true,
    blocked: true,
    error: 'Model error: provider stalled',
    output: 'stopped before completion',
    steps: [],
  });
  const lines = [];
  try {
    const code = await headless.run(['do a task', '--json'], {
      write: (line) => lines.push(line),
      writeErr: (line) => lines.push(line),
    });
    assert.equal(code, 1);
    const final = JSON.parse(lines.at(-1));
    assert.equal(final.type, 'final');
    assert.equal(final.ok, false);
    assert.equal(final.blocked, true);
    assert.match(final.error, /stalled/);
  } finally {
    orchestrator.run = original;
  }
});
