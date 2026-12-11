'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const auto = require('../agent/auto_context');

test('auto context async worker returns candidates without blocking the caller', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-auto-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'auto-context-fixture' }));
  fs.writeFileSync(path.join(root, 'src', 'renderer.js'), 'function renderFrame() { return "frame"; }\n');
  try {
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 5);
    const pending = auto.discoverAsync('render frame', { workspace: root });
    await new Promise((resolve) => setTimeout(resolve, 25));
    const result = await pending;
    clearInterval(timer);
    assert.ok(ticks >= 2, 'event loop stayed responsive');
    assert.equal(result.changed, true);
    assert.ok(result.files.includes('src/renderer.js'));
  } finally {
    auto.stopWorker();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
