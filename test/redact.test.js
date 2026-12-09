'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');

test('redacts NVIDIA-style keys and bearer tokens', () => {
  const value = redactSecrets(
    'request failed nvapi-abcDEF1234567890 Authorization: Bearer secret-token-123456'
  );
  assert.doesNotMatch(value, /nvapi-abcDEF1234567890/);
  assert.doesNotMatch(value, /secret-token-123456/);
  assert.match(value, /\[REDACTED\]/);
});

test('redacts the exact configured environment secret', () => {
  const previous = process.env.NVIDIA_API_KEY;
  process.env.NVIDIA_API_KEY = 'nvapi-exact-value-123456';
  try {
    assert.equal(
      redactSecrets('key=nvapi-exact-value-123456'),
      'key=[REDACTED]'
    );
  } finally {
    if (previous === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previous;
  }
});

test('safeErrorMessage never returns a raw secret', () => {
  const previous = process.env.NVIDIA_API_KEY;
  process.env.NVIDIA_API_KEY = 'nvapi-exact-value-123456';
  try {
    const message = safeErrorMessage(
      new Error('upstream rejected nvapi-exact-value-123456')
    );
    assert.equal(message, 'upstream rejected [REDACTED]');
  } finally {
    if (previous === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previous;
  }
});
