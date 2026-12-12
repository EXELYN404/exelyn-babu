'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loop = require('../agent/modern_loop');

test('transient provider failures are recoverable, not autonomy budget stops', () => {
  assert.equal(loop.isHardStopReason('Model error: Semua provider gagal. groq: HTTP 429'), false);
  assert.equal(loop.isHardStopReason('Semua provider native gagal. nvidia: timeout'), false);
  assert.equal(loop.isHardStopReason('Tidak ada provider dengan API key.'), false);
  assert.equal(loop.isHardStopReason('Batas 24 langkah tercapai'), false);
  assert.equal(loop.isTerminalModelError('Semua provider native gagal. nvidia: Stream timeout (20s)'), false);
  assert.equal(loop.isTerminalModelError('Tidak ada provider dengan API key.'), true);
});

test('only transient model errors are retried', () => {
  assert.equal(loop.isRetryableModelError(new Error('HTTP 400: unsupported parameter')), false);
  assert.equal(loop.isRetryableModelError(new Error('HTTP 429: rate limit')), true);
  assert.equal(loop.isRetryableModelError(new Error('NVIDIA: timeout (60s)')), true);
  assert.equal(loop.isRetryableModelError(new Error('ECONNRESET')), true);
});
