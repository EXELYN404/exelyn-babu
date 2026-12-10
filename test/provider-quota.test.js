'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-quota-'));
process.env.EXELYN_QUOTA_FILE = path.join(temp, 'quota.json');
const quota = require('../provider/quota');

test.after(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});

test('quota tracker counts requests per provider and day', () => {
  quota.reset();
  assert.equal(quota.usage('openrouter'), 0);
  quota.record('openrouter');
  quota.record('openrouter', 2);
  assert.equal(quota.usage('openrouter'), 3);
  assert.equal(quota.usage('groq'), 0);
  assert.equal(quota.available('openrouter'), true);
});

test('quota tracker enforces configured daily limits', () => {
  quota.reset();
  process.env.EXELYN_QUOTA_OPENROUTER = '2';
  quota.record('openrouter', 2);
  assert.equal(quota.available('openrouter'), false);
  const row = quota.snapshot(['openrouter'])[0];
  assert.equal(row.limit, 2);
  assert.equal(row.remaining, 0);
  assert.equal(row.exhausted, true);
  delete process.env.EXELYN_QUOTA_OPENROUTER;
});

test('quota tracker resets when the day changes', () => {
  const file = process.env.EXELYN_QUOTA_FILE;
  fs.writeFileSync(file, JSON.stringify({ date: '2000-01-01', providers: { openrouter: { requests: 99 } } }));
  assert.equal(quota.usage('openrouter'), 0);
  assert.equal(quota.available('openrouter'), true);
});
