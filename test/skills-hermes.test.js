'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const skills = require('../agent/skills');
const tools = require('../agent/modern_tools');
const { buildSystemPrompt } = require('../agent/system_prompt');

function cleanup(name) {
  const skill = skills.find(name);
  if (skill?.file) fs.rmSync(path.dirname(skill.file), { recursive: true, force: true });
}

test('system prompt carries Hermes-level skills guidance', () => {
  const prompt = buildSystemPrompt({ role: 'agent' });
  assert.match(prompt, /# Skills/);
  assert.match(prompt, /skill_view\(name\)/);
  assert.match(prompt, /skill_manage\(action='patch'\)/);
  assert.match(prompt, /record it with skill_manage/);
  assert.ok(tools.get('skill_manage'), 'skill_manage tool is registered');
});

test('skill_manage creates, patches, supports files, and deletes', () => {
  const name = `hermes-manage-${Date.now()}`;
  try {
    const created = skills.manage({
      action: 'create',
      name,
      content: `---\nname: ${name}\ndescription: Use when testing skill management.\n---\n# ${name}\n\n## Procedure\n- old step\n`,
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(skills.find(name).description, 'Use when testing skill management.');

    const patched = skills.manage({ action: 'patch', name, old_string: '- old step', new_string: '- new step' });
    assert.equal(patched.ok, true, JSON.stringify(patched));
    assert.match(skills.find(name).body, /new step/);

    const file = skills.manage({ action: 'write_file', name, file_path: 'references/example.md', file_content: 'reference' });
    assert.equal(file.ok, true, JSON.stringify(file));
    assert.equal(fs.readFileSync(path.join(path.dirname(skills.find(name).file), 'references/example.md'), 'utf8'), 'reference');

    const removed = skills.manage({ action: 'remove_file', name, file_path: 'references/example.md' });
    assert.equal(removed.ok, true, JSON.stringify(removed));

    const deleted = skills.manage({ action: 'delete', name });
    assert.equal(deleted.ok, true, JSON.stringify(deleted));
    assert.equal(skills.find(name), null);
  } finally {
    cleanup(name);
  }
});

test('skill list is cached but reflects new writes immediately', () => {
  const name = `hermes-cache-${Date.now()}`;
  try {
    const before = skills.list().length;
    skills.list();
    skills.manage({
      action: 'create',
      name,
      content: `---\nname: ${name}\ndescription: Use when testing the skill cache.\n---\n# Cache\n`,
    });
    const after = skills.list();
    assert.ok(after.some((skill) => skill.name === name));
    assert.ok(after.length >= before + 1);
    skills.manage({ action: 'delete', name });
    assert.equal(skills.find(name), null);
  } finally {
    cleanup(name);
  }
});

test('skill usage and quality are tracked', () => {
  const name = `hermes-usage-${Date.now()}`;
  try {
    assert.equal(skills.manage({ action: 'create', name, content: `---\nname: ${name}\ndescription: Use when tracking usage.\n---\n# Usage\n` }).ok, true);
    skills.recordOutcome(name, 'view');
    skills.recordOutcome(name, 'success');
    skills.recordOutcome(name, 'failure', 'tool gagal sekali');
    const skill = skills.find(name);
    assert.equal(skill.uses, 1);
    assert.equal(skill.successes, 1);
    assert.equal(skill.failures, 1);
    assert.equal(skill.quality, 0.5);
    assert.match(skill.body, /## Lessons/);
  } finally {
    cleanup(name);
  }
});

test('autoCreate generalizes a workflow and updates pitfalls after a failed attempt', () => {
  const title = `hermes-auto-${Date.now()}`;
  const input = `Debug workflow ${title}`;
  const first = skills.autoCreate({
    input,
    output: 'Workflow selesai dan sudah diverifikasi dengan dua tool.',
    observations: [
      { tool: 'read_file', args: { path: 'a.js' }, result: 'isi a' },
      { tool: 'run_command', args: { command: 'npm test' }, result: 'ok' },
    ],
    steps: [{ status: 'done' }, { status: 'done' }],
    project: { id: 'default', name: 'Default' },
  });
  assert.equal(first.created, true, JSON.stringify(first));
  try {
    const body = skills.find(first.name).body;
    assert.match(body, /## When to Use/);
    assert.match(body, /## Procedure/);
    assert.match(body, /## Verification/);
    assert.match(body, /## Pitfalls/);

    const second = skills.autoCreate({
      input,
      output: 'Workflow berhasil setelah satu kegagalan dan sudah diverifikasi.',
      observations: [
        { tool: 'read_file', args: { path: 'missing.js' }, result: 'ERROR: file tidak ditemukan' },
        { tool: 'read_file', args: { path: 'a.js' }, result: 'isi a' },
      ],
      steps: [{ status: 'failed' }, { status: 'done' }],
      project: { id: 'default', name: 'Default' },
    });
    assert.equal(second.updated, true, JSON.stringify(second));
    assert.match(skills.find(first.name).body, /gagal/);
  } finally {
    cleanup(first.name);
  }
});

test('recommend ranks a skill for a matching task and skill_view marks it loaded', async () => {
  const name = `hermes-recommend-${Date.now()}`;
  try {
    assert.equal(skills.manage({ action: 'create', name, content: `---\nname: ${name}\ndescription: Use when debugging a broken pipeline.\n---\n# Pipeline debugging\n` }).ok, true);
    const ranked = skills.recommend('debug broken pipeline', 5);
    assert.ok(ranked.some((skill) => skill.slug === name));
    const state = { loadedSkills: new Set() };
    const viewed = await tools.execute('skill_view', { name }, { toolsets: 'all', state });
    assert.match(viewed, /Pipeline debugging/);
    assert.ok(state.loadedSkills.has(name));
  } finally {
    cleanup(name);
  }
});

test('agent loop loads a skill, records success, and auto-creates a skill', async () => {
  const loadedName = `hermes-loaded-${Date.now()}`;
  const task = `Integration workflow ${Date.now()}`;
  const events = [];
  try {
    assert.equal(skills.manage({ action: 'create', name: loadedName, content: `---\nname: ${loadedName}\ndescription: Use when integrating a workflow.\n---\n# Integration\n` }).ok, true);
    let call = 0;
    const result = await require('../agent/modern_loop').runJson(task, {
      autoSkills: true,
      maxSteps: 5,
      onEvent: (event) => events.push(event),
      callModel: async () => {
        call += 1;
        if (call === 1) return JSON.stringify({ action: 'skill_view', args: { name: loadedName } });
        if (call === 2) return JSON.stringify({ action: 'calculator', args: { expression: '6*7' } });
        if (call === 3) return JSON.stringify({ action: 'calculator', args: { expression: '40+2' } });
        return JSON.stringify({ action: 'final', answer: 'Workflow integrasi selesai dan hasil 42 sudah diverifikasi.' });
      },
    });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.ok(result.skill?.created, JSON.stringify(result.skill));
    assert.equal(skills.find(loadedName).successes, 1);
    assert.ok(events.some((event) => event.type === 'skill_created'));
  } finally {
    cleanup(loadedName);
    const created = skills.list().find((skill) => skill.name.startsWith(`task-${skills.slugify(task).slice(0, 48)}`));
    if (created) cleanup(created.name);
  }
});

test('skills support categories, linked files, and batch operations', async () => {
  const name = `hermes-category-${Date.now()}`;
  const category = `hermes-cat-${Date.now()}`;
  try {
    const created = skills.manage({
      operations: [
        { action: 'create', name, category, content: `---\nname: ${name}\ndescription: Use when testing categories.\n---\n# Category\n` },
        { action: 'write_file', name, file_path: 'references/guide.md', file_content: 'guide body' },
      ],
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const skill = skills.find(name);
    assert.equal(skill.category, category);
    const linked = await tools.execute('skill_view', { name, file_path: 'references/guide.md' }, { toolsets: 'all', state: { loadedSkills: new Set() } });
    assert.equal(linked, 'guide body');
    assert.equal(skills.manage({ action: 'delete', name }).ok, true);
  } finally {
    cleanup(name);
    const categoryDir = path.join(skills.DIR, category);
    if (fs.existsSync(categoryDir)) fs.rmSync(categoryDir, { recursive: true, force: true });
  }
});
