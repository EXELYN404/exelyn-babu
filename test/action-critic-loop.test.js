'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loop = require('../agent/modern_loop');

test('agent loop blocks a destructive command before execution', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-action-critic-'));
  const events = [];
  let calls = 0;
  try {
    await loop.runJson('jalankan perintah yang diminta', {
      workspace: root,
      isSubagent: true,
      maxSteps: 4,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      designLintGate: false,
      impactTests: false,
      tools: ['run_command'],
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'run_command', args: { command: 'rm -rf /' } });
        return JSON.stringify({ action: 'final', answer: 'Tidak dijalankan karena diblokir.' });
      },
    });
    const blocked = events.find((event) => event.type === 'guardrail' && event.kind === 'action_critic');
    assert.ok(blocked);
    assert.match(blocked.message, /destructive command/);
    assert.equal(fs.existsSync('/etc/passwd'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
