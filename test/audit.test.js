'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-audit-'));
process.env.EXELYN_AUDIT_DIR = dir;
delete require.cache[require.resolve('../agent/audit')];
const audit = require('../agent/audit');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('audit records redacted structured events', () => {
  const entry = audit.record({
    type: 'tool_result',
    tool: 'read_file',
    ok: true,
    token: 'secret-token',
    output: 'Authorization: Bearer abcdefgh1234',
  }, { sessionId: 'session-1', turnId: 'turn-1' });
  assert.equal(entry.type, 'tool_result');
  assert.equal(entry.sessionId, 'session-1');
  assert.equal(entry.token, '[REDACTED]');
  assert.doesNotMatch(entry.output, /abcdefgh1234/);
  const rows = audit.read({ id: 'session-1' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool, 'read_file');
});

test('audit attach wraps onEvent and keeps the original callback', () => {
  const seen = [];
  const ctx = audit.attach({ sessionId: 'session-2', onEvent: (event) => seen.push(event.type) });
  ctx.onEvent({ type: 'start', input: 'halo' });
  assert.deepEqual(seen, ['start']);
  assert.equal(audit.read({ id: 'session-2' }).length, 1);
});

test('audit exports a replayable JSON snapshot', () => {
  audit.record({ type: 'final', content: 'selesai' }, { sessionId: 'session-3' });
  const target = path.join(dir, 'export.json');
  const result = audit.exportAudit('session-3', target);
  assert.equal(result.entries, 1);
  const snapshot = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.equal(snapshot.entries[0].type, 'final');
});
