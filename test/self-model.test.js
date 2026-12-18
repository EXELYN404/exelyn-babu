'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const selfModel = require('../agent/self_model');
const tools = require('../agent/modern_tools');
const loop = require('../agent/modern_loop');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-self-model-'));
  fs.mkdirSync(path.join(root, 'agent'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'fixture-agent',
    version: '9.9.9',
    description: 'fixture runtime',
    engines: { node: '>=20' },
    scripts: { test: 'node --test' },
    dependencies: {},
  }, null, 2));
  fs.writeFileSync(path.join(root, '.version'), 'v9.9.9\n');
  fs.writeFileSync(path.join(root, 'EXELYN.md'), '# Fixture Agent\n');
  fs.writeFileSync(path.join(root, 'README.md'), '# Fixture Agent\n\n## Features\n\n- **Live model.** Reads itself.\n');
  fs.writeFileSync(path.join(root, 'agent', 'modern_loop.js'), 'module.exports = {};\n');
  fs.writeFileSync(path.join(root, 'agent', 'self_model.js'), 'module.exports = {};\n');
  return root;
}

test('runtime introspection reads identity and architecture from the live fixture', () => {
  const root = fixture();
  try {
    const snap = selfModel.snapshot({ root, workspace: root, includeSkills: false });
    assert.equal(snap.identity.package, 'fixture-agent');
    assert.equal(snap.identity.name, 'Fixture Agent');
    assert.equal(snap.identity.version.display, 'v9.9.9');
    assert.equal(snap.docs.title, 'Fixture Agent');
    assert.ok(snap.architecture.layers.some((layer) => layer.name === 'agent runtime'));
    assert.ok(snap.sources.some((item) => item.path === 'package.json' && item.exists));
    assert.equal(snap.features.some((item) => item.id === 'runtime-introspection'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('self queries are answered from the live model without a provider call', async () => {
  let called = 0;
  const result = await loop.run('siapa kamu?', {
    callModel: async () => {
      called += 1;
      throw new Error('provider should not be called for a self query');
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.selfModel, true);
  assert.equal(called, 0);
  assert.match(result.output, /Exelyn Agent/);
  assert.match(result.output, /EXELYN404/);
});

test('capability questions expose live tools, toolsets, and skills', async () => {
  const result = await loop.run('fitur apa saja yang kamu punya?', {
    callModel: async () => {
      throw new Error('provider should not be called');
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.selfModel, true);
  assert.match(result.output, /tool/i);
  assert.match(result.output, /skill/i);
  assert.match(result.output, /toolset/i);
  const possessive = selfModel.answer('apa kemampuanmu?');
  assert.match(possessive, /tool/i);
  assert.match(possessive, /skill/i);
  assert.doesNotMatch(possessive, /^(?:-|Kemampuan live|Sumber live)/m);
});

test('task prompts do not inject the self-model or expose its tool', async () => {
  const input = 'lanjut pengembangan axo agent, caritahu dulu di browser apa saja fitur/kemampuan agent pada umumnya seperti hermes agent, open hands, lalu terapkan fitur dan kemampuan tersebut secara final ke axo agent';
  let firstPrompt = '';
  await loop.run(input, {
    autoContext: false,
    autoSkills: false,
    callModel: async ({ prompt, systemPrompt }) => {
      if (!firstPrompt) firstPrompt = `${systemPrompt || ''}\n${prompt || ''}`;
      return JSON.stringify({ action: 'final', answer: 'ok' });
    },
  });
  assert.doesNotMatch(firstPrompt, /## SELF MODEL/);
  assert.doesNotMatch(firstPrompt, /self_model \[agent\]/);
  assert.match(firstPrompt, /lanjut pengembangan axo agent/);
});

test('the self_model tool is registered and returns live snapshots', () => {
  const spec = tools.get('self_model');
  assert.ok(spec);
  const identity = spec.run({ action: 'identity' });
  assert.match(identity, /Exelyn Agent/);
  const capabilities = spec.run({ action: 'capabilities' });
  assert.match(capabilities, /tool/i);
  assert.match(capabilities, /toolset/i);
  const rendered = selfModel.render({ compact: true });
  assert.match(rendered, /SELF MODEL \(live runtime introspection\)/);
  assert.match(rendered, /Live capabilities:/);
  assert.match(spec.run({ action: 'skills' }), /SELF MODEL SKILLS/);
  assert.match(spec.run({ action: 'toolsets' }), /SELF MODEL TOOLSETS/);
  assert.match(spec.run({ action: 'profile' }), /SELF MODEL PROFILE/);
  assert.match(spec.run({ action: 'sources' }), /SELF MODEL SOURCES/);
});

test('identity questions do not hijack real work requests', () => {
  assert.equal(selfModel.isSelfQuery('siapa kamu?'), true);
  assert.equal(selfModel.isSelfQuery('exelyn bisa apa?'), true);
  assert.equal(selfModel.isSelfQuery('apa fitur exelyn?'), true);
  assert.equal(selfModel.isSelfQuery('exelyn bikin script scraping'), false);
  assert.equal(selfModel.isSelfQuery('kamu bisa buat script?'), false);
  assert.equal(selfModel.isSelfQuery('kamu bisa deploy project saya?'), false);
  assert.equal(selfModel.isSelfQuery('jelaskan status project'), false);
  assert.equal(selfModel.isSelfQuery('jelaskan arsitektur'), true);
  assert.equal(selfModel.isSelfQuery('ingat memory tadi'), false);
  assert.equal(selfModel.isSelfQuery('apa kemampuanmu?'), true);
  assert.equal(selfModel.isSelfQuery('namamu siapa?'), true);
  assert.equal(selfModel.isSelfQuery('who are you?'), true);
  assert.equal(selfModel.isSelfQuery('what can you do?'), true);
  const researchTask = 'lanjut pengembangan axo agent, caritahu dulu di browser apa saja fitur/kemampuan agent pada umumnya seperti hermes agent, open hands, lalu terapkan fitur dan kemampuan tersebut secara final ke axo agent';
  assert.equal(selfModel.isSelfQuery(researchTask), false);
  assert.equal(selfModel.answer(researchTask), null);
  assert.equal(selfModel.isSelfQuery('caritahu dulu di browser apa saja fitur/kemampuan agent pada umumnya'), false);
  assert.equal(selfModel.isSelfQuery('terapkan fitur dan kemampuan tersebut secara final ke axo agent'), false);
  assert.equal(selfModel.isSelfQuery('apa saja fitur agent pada umumnya'), false);
});

test('task requests that mention agent capabilities still reach the model', async () => {
  const input = 'lanjut pengembangan axo agent, caritahu dulu di browser apa saja fitur/kemampuan agent pada umumnya seperti hermes agent, open hands, lalu terapkan fitur dan kemampuan tersebut secara final ke axo agent';
  let called = 0;
  const result = await loop.run(input, {
    autoContext: false,
    autoSkills: false,
    callModel: async () => {
      called += 1;
      return JSON.stringify({ action: 'final', answer: 'task handled' });
    },
  });
  assert.ok(called > 0, 'the model must be called for a task request');
  assert.notEqual(result.selfModel, true, 'a task request must not use the self-model shortcut');
});
