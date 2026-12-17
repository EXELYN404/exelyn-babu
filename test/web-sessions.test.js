'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.EXELYN_SESSIONS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-sessions-'));

const sessions = require('../tui/sessions');
const { resolveSessionId } = require('../web/server');

test('a first turn keeps one session from user message to answer', () => {
  const target = resolveSessionId('');
  const again = resolveSessionId(target);
  assert.equal(again, target);
  const stored = sessions.loadSession(target);
  assert.ok(stored);
  assert.equal(sessions.listSessions().length, 1);
});

test('an empty id resumes the latest session instead of starting a new one', () => {
  const latest = sessions.createSession('Sesi lama');
  sessions.saveSession(latest);
  assert.equal(resolveSessionId(''), latest.id);
});

test('a valid id is kept and an unknown id gets its own session', () => {
  const known = sessions.createSession('Sesi dikenal');
  sessions.saveSession(known);
  assert.equal(resolveSessionId(known.id), known.id);

  const before = sessions.listSessions().length;
  const created = resolveSessionId('tidak-ada');
  assert.notEqual(created, known.id);
  assert.ok(sessions.loadSession(created));
  assert.equal(sessions.listSessions().length, before + 1);
});
