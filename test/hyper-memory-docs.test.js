'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memory = require('../agent/hyper_autonomy/memory_consolidator');
const docs = require('../agent/hyper_autonomy/docs_sync');

test('memory consolidation deduplicates similar entries and merges tags', () => {
  const result = memory.consolidate([
    { content: 'deploy the worker with a health check', tags: ['ops'], ts: 1 },
    { content: 'deploy the worker with health checks', tags: ['deploy'], ts: 2 },
    { content: 'rotate the signing key', tags: ['security'], ts: 3 },
  ], { threshold: 0.5, max: 10 });
  assert.equal(result.total, 3);
  assert.equal(result.kept, 2);
  assert.equal(result.removed, 1);
  assert.deepEqual(result.entries[0].tags.sort(), ['deploy', 'ops']);
});

test('memory consolidation is dry-run by default and writes only on apply', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-memory-'));
  const file = path.join(root, 'memory.json');
  fs.writeFileSync(file, JSON.stringify([
    { content: 'same note', ts: 1 },
    { content: 'same note', ts: 2 },
  ]));
  try {
    const dry = memory.run({ workspace: root, file, max: 10 });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.kept, 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 2);
    const applied = memory.run({ workspace: root, file, max: 10, apply: true });
    assert.equal(applied.dryRun, false);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('docs audit extracts paths and reports missing references', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hyper-docs-'));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'module.exports = {};\n');
  fs.writeFileSync(path.join(root, 'docs', 'guide.md'), 'See `src/app.js` and `src/missing.js`.\n');
  try {
    const paths = docs.extractPaths('Use `src/app.js`, `https://x.test/a.js`, and `~/.config/x.js`.');
    assert.deepEqual(paths, ['src/app.js']);
    const audit = docs.audit({ root, docs: ['docs/guide.md'] });
    assert.equal(audit.ok, false);
    assert.equal(audit.checked, 2);
    assert.deepEqual(audit.missing, [{ doc: 'docs/guide.md', target: 'src/missing.js' }]);
    const plan = docs.plan({ root, docs: ['docs/guide.md'] });
    assert.match(plan.steps[0], /src\/missing\.js/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('docs audit accepts module-relative references in hyper docs', () => {
  const result = docs.audit({ root: process.cwd(), docs: ['docs/hyper-autonomy.md'] });
  assert.equal(result.ok, true);
  assert.ok(result.checked > 0);
});
