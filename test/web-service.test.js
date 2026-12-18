'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-service-'));
process.env.EXELYN_STATE_DIR = stateDir;
process.env.EXELYN_AUTONOMY = '0';
process.env.EXELYN_SCREEN = '0';
process.env.EXELYN_NO_BROWSER = '1';
process.env.EXELYN_WEB_AUTOSTART = '0';
process.env.EXELYN_NO_WEB = '1';
process.env.EXELYN_WEB_TOKEN = 'test-token';
process.env.EXELYN_WEB_TOKEN_FILE = path.join(stateDir, 'web.token');

const service = require('../web/service');
const port = 19000 + (process.pid % 500);

test('background web service starts, reports status, reuses the process, and stops', async (t) => {
  t.after(async () => {
    await service.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  const first = await service.start({ port, open: false, timeoutMs: 15000 });
  assert.equal(first.ok, true);
  assert.equal(first.started, true);
  assert.equal(first.url, `http://127.0.0.1:${port}/`);
  assert.ok(first.pid > 0);

  const response = await fetch(`http://127.0.0.1:${port}/api/config`);
  assert.equal(response.status, 200);
  const config = await response.json();
  const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  assert.match(page, /data-inline="ui\.css"/);
  assert.doesNotMatch(page, /href="\/ui\.css"/);
  assert.equal(typeof config.version, 'string');

  const status = await service.status({ port });
  assert.equal(status.running, true);
  assert.equal(status.pid, first.pid);
  assert.equal(status.token, 'test-token');

  const second = await service.start({ port, open: false, timeoutMs: 5000 });
  assert.equal(second.ok, true);
  assert.equal(second.alreadyRunning, true);

  const stopped = await service.stop();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.stopped, true);
  assert.equal(await service.probe(port, 300), null);
});

test('localUrl is clickable and never uses a wildcard host', () => {
  assert.equal(service.localUrl(12001), 'http://127.0.0.1:12001/');
  assert.equal(service.localUrl('12001'), 'http://127.0.0.1:12001/');
});

test('ensureStarted can be disabled for tests and scripts', async () => {
  const result = await service.ensureStarted({ port });
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});
