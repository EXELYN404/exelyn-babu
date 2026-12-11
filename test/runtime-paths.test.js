'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

test('packaged runs redirect writes from the read-only snapshot to EXELYN_HOME', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-pkg-root-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-pkg-home-'));
  const helper = path.resolve(__dirname, '..', 'utils', 'runtime_paths.js');
  const script = `
    const fs = require('fs');
    const path = require('path');
    const root = process.env.SNAPSHOT_ROOT;
    process.pkg = { entrypoint: path.join(root, 'main.js') };
    process.env.EXELYN_HOME = process.env.DATA_ROOT;
    require(${JSON.stringify(helper)}).install();
    const target = path.join(root, 'memory', 'note.txt');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'halo');
    if (fs.readFileSync(target, 'utf8') !== 'halo') process.exit(3);
    if (!fs.existsSync(target)) process.exit(4);
  `;
  try {
    const result = spawnSync(process.execPath, ['-e', script], {
      env: { ...process.env, SNAPSHOT_ROOT: root, DATA_ROOT: home },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(home, 'memory', 'note.txt'), 'utf8'), 'halo');
    assert.equal(fs.existsSync(path.join(root, 'memory', 'note.txt')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
