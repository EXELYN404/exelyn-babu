'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const persona = require('../agent/persona');
const { buildSystemPrompt } = require('../agent/system_prompt');

test('EXELYN.md is the canonical persona and SOUL.md remains a fallback', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-persona-'));
  try {
    fs.writeFileSync(path.join(root, 'SOUL.md'), 'legacy soul');
    assert.equal(persona.text(root), 'legacy soul');
    fs.writeFileSync(path.join(root, 'EXELYN.md'), 'canonical persona');
    assert.equal(persona.text(root), 'canonical persona');
    assert.equal(path.basename(persona.source(root)), 'EXELYN.md');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('persona is present in every system prompt tier', () => {
  for (const options of [{ role: 'agent' }, { role: 'agent', compact: true }]) {
    const prompt = buildSystemPrompt(options);
    assert.match(prompt, /Exelyn Babu/);
    assert.match(prompt, /Always answer the user in the language of their latest message/);
  }
});

test('persona ships with the packaged binary', () => {
  const pkg = require('../package.json');
  assert.ok(pkg.pkg.assets.includes('EXELYN.md'));
});
