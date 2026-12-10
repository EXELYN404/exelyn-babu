'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-sessions-'));
process.env.EXELYN_SESSIONS_DIR = dir;
const sessions = require('../tui/sessions');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('TUI startup creates a fresh session and keeps old sessions resumable', () => {
  const old = sessions.createSession('Sesi lama');
  old.messages = [{ role: 'user', content: 'halo' }];
  sessions.saveSession(old);

  const resumed = sessions.startupSession(true);
  assert.equal(resumed.id, old.id);
  assert.equal(resumed.messages.length, 1);

  const fresh = sessions.startupSession(false);
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.messages.length, 0);
  assert.equal(fresh.title, 'Sesi baru');

  const latest = sessions.startupSession(true);
  assert.equal(latest.id, fresh.id);
  assert.equal(latest.messages.length, 0);
});

test('forkSession copies messages up to a chosen point and keeps the source intact', () => {
  const source = sessions.createSession('Fork source');
  source.messages = [
    { role: 'user', content: 'one' },
    { role: 'assistant', content: 'two' },
    { role: 'user', content: 'three' },
  ];
  sessions.saveSession(source);
  const fork = sessions.forkSession(source.id, 2);
  assert.ok(fork.id);
  assert.notEqual(fork.id, source.id);
  assert.equal(fork.messages.length, 2);
  assert.equal(fork.messages[1].content, 'two');
  assert.equal(fork.forkedFrom.id, source.id);
  assert.equal(sessions.loadSession(source.id).messages.length, 3);
});

test('legacy autonomy boot messages are removed from a loaded session', () => {
  const session = sessions.createSession('legacy');
  session.messages = [
    {
      role: 'assistant',
      name: 'Exelyn Autonomy',
      autonomyReport: true,
      content: 'EXELYN BABU · SUKSES\nautonomy · 10/12/2026, 17.22.40\n\nAutonomy aktif: watchdog, supervisor, janitor, routines, incidents.\n\nTindakan:\n- jadwal watchdog',
    },
    { role: 'user', content: 'halo' },
  ];
  sessions.saveSession(session);
  const loaded = sessions.loadSession(session.id);
  assert.deepEqual(loaded.messages, [{ role: 'user', content: 'halo' }]);
});
