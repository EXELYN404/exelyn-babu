'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sandbox = require('../agent/sandbox');

test('sandbox falls back to a process backend automatically', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-sandbox-'));
  try {
    const result = await sandbox.run('printf halo', { cwd: dir, timeout: 5000 });
    assert.equal(result.code, 0);
    assert.equal(result.backend, 'process');
    assert.match(result.stdout, /halo/);
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox falls back when the project workspace was removed', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  try {
    const result = await sandbox.run('pwd', { cwd: path.join(os.tmpdir(), 'exelyn-missing-workspace-does-not-exist'), timeout: 5000 });
    assert.equal(result.code, 0);
    assert.equal(result.stdout.trim(), process.cwd());
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
  }
});

test('sandbox resolves its backend without blocking the event loop', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  try {
    assert.equal(await sandbox.backendAsync(), 'process');
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
  }
});

test('sandbox can be explicitly disabled for debugging', () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'off';
  try {
    assert.equal(sandbox.backend(), 'process');
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
  }
});

test('sandbox kills a hanging process group at the timeout', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-sandbox-timeout-'));
  const started = Date.now();
  try {
    const result = await sandbox.run('sleep 5', { cwd: dir, timeout: 800 });
    assert.equal(result.killed, true);
    assert.ok(Date.now() - started < 3500);
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox streams command output while the process is running', async () => {
  const previous = process.env.EXELYN_SANDBOX;
  process.env.EXELYN_SANDBOX = 'process';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-sandbox-stream-'));
  const chunks = [];
  try {
    const result = await sandbox.run('printf "satu\n"; printf "dua\n" >&2', {
      cwd: dir,
      timeout: 5000,
      onOutput: (chunk, stream) => chunks.push({ chunk, stream }),
    });
    assert.equal(result.code, 0);
    assert.match(chunks.map((item) => item.chunk).join(''), /satu/);
    assert.ok(chunks.some((item) => item.stream === 'stdout'));
    assert.ok(chunks.some((item) => item.stream === 'stderr' && /dua/.test(item.chunk)));
  } finally {
    if (previous == null) delete process.env.EXELYN_SANDBOX;
    else process.env.EXELYN_SANDBOX = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
