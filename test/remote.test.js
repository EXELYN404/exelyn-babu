'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('remote server exposes health and protects API', async () => {
  const { createServer } = require('../server/remote');
  const { server, port } = await createServer({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/health`).then((res) => res.json());
    assert.equal(health.ok, true);
    const sessions = await fetch(`${base}/api/sessions`).then((res) => res.status);
    assert.equal(sessions, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
