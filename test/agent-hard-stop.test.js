'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loop = require('../agent/modern_loop');

test('provider failures are hard stops, not autonomy budget stops', () => {
  assert.equal(loop.isHardStopReason('Model error: Semua provider gagal. groq: HTTP 429'), true);
  assert.equal(loop.isHardStopReason('Semua provider native gagal. nvidia: timeout'), true);
  assert.equal(loop.isHardStopReason('Tidak ada provider dengan API key.'), true);
  assert.equal(loop.isHardStopReason('Batas 24 langkah tercapai'), false);
});

test('only transient model errors are retried', () => {
  assert.equal(loop.isRetryableModelError(new Error('HTTP 400: unsupported parameter')), false);
  assert.equal(loop.isRetryableModelError(new Error('HTTP 429: rate limit')), false);
  assert.equal(loop.isRetryableModelError(new Error('NVIDIA: timeout (60s)')), true);
  assert.equal(loop.isRetryableModelError(new Error('ECONNRESET')), true);
});
