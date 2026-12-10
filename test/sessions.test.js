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
