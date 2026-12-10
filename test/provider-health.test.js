'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const file = path.join(os.tmpdir(), `exelyn-health-${process.pid}.json`);
process.env.EXELYN_PROVIDER_HEALTH_FILE = file;

const health = require('../provider/health');
const catalog = require('../provider/catalog');

test('provider health tracks the exact key that was checked', async () => {
  const original = catalog.fetchModels;
  catalog.fetchModels = async () => [{ id: 'model-a' }];
  try {
    const result = await health.check('groq', 'key-one');
    assert.equal(result.ok, true);
    assert.equal(health.status('groq', 'key-one').connected, true);
    assert.equal(health.status('groq', 'key-two').connected, false);
  } finally {
    catalog.fetchModels = original;
    fs.rmSync(file, { force: true });
  }
});

test('provider health clears connected state on failure', async () => {
  const original = catalog.fetchModels;
  catalog.fetchModels = async () => [{ id: 'model-a' }];
  try {
    await health.check('groq', 'key-one');
    catalog.fetchModels = async () => { throw new Error('HTTP 401: unauthorized'); };
    const result = await health.check('groq', 'key-one');
    assert.equal(result.ok, false);
    const status = health.status('groq', 'key-one');
    assert.equal(status.connected, false);
    assert.match(status.error, /HTTP 401/);
  } finally {
    catalog.fetchModels = original;
    fs.rmSync(file, { force: true });
  }
});
