'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loop = require('../agent/modern_loop');

async function run(body, events) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-review-gate-'));
  let calls = 0;
  try {
    return await loop.runJson('perbaiki kode', {
      workspace: root,
      isSubagent: true,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      designLintGate: false,
      impactTests: false,
      tools: ['write_file', 'read_file'],
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'write_file', args: { path: 'app.js', content: body } });
        if (calls === 2) return JSON.stringify({ action: 'read_file', args: { path: 'app.js' } });
        return JSON.stringify({ action: 'final', answer: 'Selesai: app.js sudah diperiksa.' });
      },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('code review gate blocks eval in a changed code file', async () => {
  const events = [];
  const result = await run('module.exports = (input) => eval(input);\n', events);
  const blocked = events.find((event) => event.type === 'guardrail' && event.kind === 'code_review');
  assert.ok(blocked);
  assert.match(blocked.message, /CODE REVIEW failed/);
});

test('code review gate allows a safe changed code file', async () => {
  const events = [];
  const result = await run('module.exports = (input) => String(input).trim();\n', events);
  assert.equal(result.success, true);
  assert.equal(events.some((event) => event.type === 'guardrail' && event.kind === 'code_review'), false);
});
