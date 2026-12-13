'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hooksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-stop-hook-'));
fs.writeFileSync(path.join(hooksDir, 'stop.json'), JSON.stringify({
  name: 'stop-until-artifact',
  events: ['stop'],
  command: 'if [ -f allow-stop ]; then exit 0; else exit 2; fi',
  timeout: 2000,
}), 'utf8');
process.env.EXELYN_HOOKS_DIR = hooksDir;

const loop = require('../agent/modern_loop');
const hooks = require('../agent/hooks');

test.after(() => {
  hooks.reset();
  delete process.env.EXELYN_HOOKS_DIR;
  fs.rmSync(hooksDir, { recursive: true, force: true });
});

test('a stop hook can deny completion until the missing artifact exists', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-stop-workspace-'));
  const events = [];
  let calls = 0;
  try {
    const result = await loop.run('buat file allow-stop lalu selesaikan', {
      workspace,
      autoApprove: true,
      autoSkills: false,
      judge: false,
      critic: false,
      codingGate: false,
      actionGate: false,
      failureGate: false,
      todoGate: false,
      lspGate: false,
      evidenceGate: false,
      verifyCommand: false,
      maxSteps: 6,
      onEvent: (event) => events.push(event),
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'final', answer: 'Selesai.' });
        if (calls === 2) return JSON.stringify({ action: 'write_file', args: { path: 'allow-stop', content: 'ok' } });
        return JSON.stringify({ action: 'final', answer: 'Selesai setelah artefak dibuat.' });
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.equal(result.output, 'Selesai setelah artefak dibuat.');
    assert.equal(calls, 3);
    assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'stop'));
    assert.equal(fs.readFileSync(path.join(workspace, 'allow-stop'), 'utf8'), 'ok');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
