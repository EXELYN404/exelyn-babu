'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const skills = require('../agent/skills');
const tools = require('../agent/modern_tools');

function cleanup(name) {
  const skill = skills.find(name);
  if (skill?.file) fs.rmSync(path.dirname(skill.file), { recursive: true, force: true });
}

test('original upstream skill packs are installed unchanged', () => {
  assert.ok(fs.existsSync(path.join(skills.DIR, 'packs', 'hermes', 'research', 'arxiv', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(skills.DIR, 'packs', 'openhands', 'general', 'github', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(skills.DIR, 'packs', 'openhands-repo', 'general', 'verify-openhands', 'SKILL.md')));
  assert.ok(skills.list().some((skill) => skill.slug === 'arxiv' && skill.pack === 'hermes'));
  assert.ok(skills.list().some((skill) => skill.slug === 'github' && skill.pack === 'openhands'));
});

test('nested frontmatter exposes tags, triggers, platforms, and resources', () => {
  const arxiv = skills.find('arxiv');
  assert.ok(arxiv.tags.includes('Research'));
  assert.ok(arxiv.platforms.includes('linux'));
  assert.ok(arxiv.resources.some((file) => file.startsWith('scripts/')));

  const aso = skills.find('app-store-optimization');
  assert.ok(aso.triggers.includes('app store optimization'), JSON.stringify(aso.triggers));
});

test('available_skills is grouped XML with mandatory progressive disclosure', () => {
  const block = skills.promptBlock('debug a broken pipeline', { limit: 12, descriptionLimit: 120 });
  assert.match(block, /<available_skills>/);
  assert.match(block, /<category name="/);
  assert.match(block, /<name>systematic-debugging<\/name>/);
  assert.match(block, /<description>/);
});

test('keyword triggers auto-inject the matching skill and visibility gates apply', () => {
  const triggered = skills.triggeredBlock('please use /agent-creator now', { limit: 2 });
  assert.match(triggered, /agent-creator/);

  const xurl = skills.find('xurl');
  assert.equal(skills.visible(xurl, { platform: 'linux' }), true);
  assert.equal(skills.visible(xurl, { platform: 'windows' }), false);
});

test('disable-model-invocation skills stay out of the prompt but can still trigger', () => {
  const name = `hidden-skill-${Date.now()}`;
  try {
    const created = skills.manage({
      action: 'create',
      name,
      content: `---\nname: ${name}\ndescription: Hidden skill for trigger testing.\ntriggers:\n  - hidden-trigger-${Date.now()}\ndisable-model-invocation: true\n---\n# Hidden\n`,
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const skill = skills.find(name);
    assert.equal(skill.disableModelInvocation, true);
    assert.doesNotMatch(skills.promptBlock(skill.triggers[0], { limit: 30 }), new RegExp(name));
    assert.match(skills.triggeredBlock(skill.triggers[0]), new RegExp(name));
  } finally {
    cleanup(name);
  }
});

test('tool_describe returns schema and annotations for a tool', async () => {
  const raw = await tools.execute('tool_describe', { name: 'read_file' }, { toolsets: 'all' });
  const described = JSON.parse(raw);
  assert.equal(described.name, 'read_file');
  assert.equal(described.input_schema.required.includes('path'), true);
  assert.equal(described.annotations.readOnlyHint, true);
});

test('tool_call validates required arguments and executes a batch', async () => {
  const missing = JSON.parse(await tools.execute('tool_call', {
    calls: [{ name: 'read_file', arguments: {} }],
  }, { toolsets: 'all', state: {} }));
  assert.equal(missing.ok, false);
  assert.match(missing.results[0].error, /Missing required arguments/);

  const batch = JSON.parse(await tools.execute('tool_call', {
    calls: [
      { name: 'calculator', arguments: { expression: '6*7' } },
      { name: 'calculator', arguments: { expression: '40+2' } },
    ],
  }, { toolsets: 'all', state: {} }));
  assert.equal(batch.ok, true);
  assert.equal(batch.results.length, 2);
  assert.match(batch.results[0].result, /42/);
});

test('invoke_skill loads content and points at the skill directory', async () => {
  const state = { loadedSkills: new Set() };
  const output = await tools.execute('invoke_skill', { name: 'systematic-debugging' }, { toolsets: 'all', state });
  assert.match(output, /systematic-debugging/);
  assert.match(output, /Skill location:/);
  assert.ok(state.loadedSkills.has('systematic-debugging'));
});

test('interrupted turns resume from the durable turn checkpoint', () => {
  const os = require('os');
  const loop = require('../agent/modern_loop');
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-resume-'));
  try {
    const file = path.join(workspace, '.exelyn', 'turn-state.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      input: 'lanjutkan build',
      step: 4,
      messages: [{ role: 'user', content: 'lanjutkan build' }],
      observations: [{ tool: 'read_file', result: 'ok' }],
      updatedAt: new Date().toISOString(),
    }));
    const resumed = loop.autoResumeState('lanjutkan build', { workspace });
    assert.equal(resumed.step, 4);
    assert.equal(resumed.observations.length, 1);
    assert.equal(loop.autoResumeState('task lain', { workspace }), null);
    loop.clearTurnState({ workspace });
    assert.equal(fs.existsSync(file), false);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
