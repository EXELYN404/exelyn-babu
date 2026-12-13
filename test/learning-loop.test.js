'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-learning-'));
process.env.EXELYN_MEMORY_DIR = path.join(tmp, 'memory');
process.env.EXELYN_REVIEW_STATE = path.join(tmp, 'review_state.json');
process.env.EXELYN_BACKGROUND_REVIEW_TEST = '1';

const review = require('../agent/background_review');
const provider = require('../provider/router');
const skills = require('../agent/skills');
const store = require('../agent/skill_store');

function setEnv(values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value == null) delete process.env[key];
    else process.env[key] = String(value);
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function resetState() {
  try { fs.unlinkSync(process.env.EXELYN_REVIEW_STATE); } catch {}
}

function cleanupSkill(name) {
  const skill = skills.find(name);
  if (skill?.file) fs.rmSync(path.dirname(skill.file), { recursive: true, force: true });
}

test('memory review fires every N user turns even without tool calls', async () => {
  resetState();
  const restore = setEnv({
    EXELYN_MEMORY_NUDGE_INTERVAL: 2,
    EXELYN_SKILL_NUDGE_INTERVAL: 2,
    EXELYN_REVIEW_NATIVE: 0,
  });
  const original = provider.call;
  const calls = [];
  provider.call = async (prompt) => {
    calls.push(prompt);
    return JSON.stringify({ memory: [], skills: [], notes: '' });
  };
  try {
    const first = await review.reviewTurn({ input: 'halo', result: { success: true, output: 'ok', observations: [] }, ctx: {} });
    assert.equal(first.skipped, true);
    const second = await review.reviewTurn({ input: 'halo lagi', result: { success: true, output: 'ok', observations: [] }, ctx: {} });
    assert.equal(second.skipped, undefined);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /consider saving to memory/i);
    assert.equal(review.readState().turnsSinceMemory, 0);
  } finally {
    provider.call = original;
    restore();
  }
});

test('skill review fires after N tool iterations and resets its counter', async () => {
  resetState();
  const restore = setEnv({
    EXELYN_MEMORY_NUDGE_INTERVAL: 0,
    EXELYN_SKILL_NUDGE_INTERVAL: 2,
    EXELYN_REVIEW_NATIVE: 0,
  });
  const original = provider.call;
  const calls = [];
  provider.call = async (prompt) => {
    calls.push(prompt);
    return JSON.stringify({ memory: [], skills: [], notes: '' });
  };
  try {
    const result = await review.reviewTurn({
      input: 'debug pipeline',
      result: {
        success: true,
        output: 'fixed',
        observations: [
          { tool: 'read_file', args: { path: 'a.js' }, result: 'a' },
          { tool: 'run_command', args: { command: 'npm test' }, result: 'ok' },
        ],
      },
      ctx: {},
    });
    assert.equal(result.skipped, undefined);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /update the skill library/i);
    assert.equal(review.readState().itersSinceSkill, 0);
  } finally {
    provider.call = original;
    restore();
  }
});

test('failed turns still reach the review cadence', async () => {
  resetState();
  const restore = setEnv({ EXELYN_MEMORY_NUDGE_INTERVAL: 1, EXELYN_SKILL_NUDGE_INTERVAL: 0, EXELYN_REVIEW_NATIVE: 0 });
  const original = provider.call;
  let prompt = '';
  provider.call = async (value) => {
    prompt = value;
    return JSON.stringify({ memory: [], skills: [], notes: '' });
  };
  try {
    const result = await review.reviewTurn({
      input: 'broken build',
      result: { success: false, error: 'tests failed', output: '', observations: [] },
      ctx: {},
    });
    assert.equal(result.skipped, undefined);
    assert.match(prompt, /FAILED/);
  } finally {
    provider.call = original;
    restore();
  }
});

test('review applies a durable memory lesson instead of only reporting it', async () => {
  resetState();
  const restore = setEnv({ EXELYN_MEMORY_NUDGE_INTERVAL: 1, EXELYN_SKILL_NUDGE_INTERVAL: 0, EXELYN_REVIEW_NATIVE: 0 });
  const original = provider.call;
  provider.call = async () => JSON.stringify({
    memory: [{ action: 'add', target: 'memory', content: 'Use node --check before running a generated script.' }],
    skills: [],
    notes: '',
  });
  try {
    const result = await review.reviewTurn({
      input: 'fix the generated script',
      result: { success: true, output: 'done', observations: [] },
      ctx: {},
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const saved = fs.readFileSync(path.join(process.env.EXELYN_MEMORY_DIR, 'MEMORY.md'), 'utf8');
    assert.match(saved, /node --check/);
  } finally {
    provider.call = original;
    restore();
  }
});

test('skill_manage resets the skill nudge counter', () => {
  resetState();
  review.readState();
  fs.writeFileSync(process.env.EXELYN_REVIEW_STATE, JSON.stringify({ itersSinceSkill: 7 }), 'utf8');
  review.noteSkillManage();
  assert.equal(review.readState().itersSinceSkill, 0);
});

test('native review loop reads and patches a skill through tools', async () => {
  resetState();
  const name = `learning-native-${Date.now()}`;
  const restore = setEnv({
    EXELYN_MEMORY_NUDGE_INTERVAL: 1,
    EXELYN_SKILL_NUDGE_INTERVAL: 1,
    EXELYN_REVIEW_NATIVE: 1,
    EXELYN_WRITE_APPROVAL: 0,
  });
  const originalCall = provider.call;
  const originalSupports = provider.supportsNativeTools;
  const originalChat = provider.chat;
  let step = 0;
  try {
    const created = skills.manage({
      action: 'create',
      name,
      content: `---\nname: ${name}\ndescription: Use when testing the native review loop.\n---\n# Native review\n\nold step\n`,
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const slug = skills.find(name).slug;
    provider.supportsNativeTools = () => true;
    provider.chat = async () => {
      step += 1;
      if (step === 1) {
        return {
          content: '',
          tool_calls: [{ id: 'call-1', function: { name: 'skill_view', arguments: JSON.stringify({ name: slug }) } }],
        };
      }
      if (step === 2) {
        return {
          content: '',
          tool_calls: [{
            id: 'call-2',
            function: {
              name: 'skill_manage',
              arguments: JSON.stringify({ action: 'patch', name: slug, old_string: 'old step', new_string: 'new step' }),
            },
          }],
        };
      }
      return { content: 'Done', tool_calls: [] };
    };
    const result = await review.reviewTurn({
      input: 'native review loop test',
      result: {
        success: true,
        output: 'ok',
        observations: [{ tool: 'read_file', args: { path: 'a.js' }, result: 'a' }],
      },
      ctx: {},
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.mode, 'native');
    assert.ok(result.actions.some((action) => action.tool === 'skill_manage' && action.ok !== false));
    assert.match(skills.find(name).body, /new step/);
  } finally {
    provider.call = originalCall;
    provider.supportsNativeTools = originalSupports;
    provider.chat = originalChat;
    restore();
    cleanupSkill(name);
  }
});

test('support-file overwrite requires a prior read', () => {
  const name = `learning-support-${Date.now()}`;
  try {
    const created = skills.manage({
      action: 'create',
      name,
      content: `---\nname: ${name}\ndescription: Use when testing support file reads.\n---\n# Support\n`,
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const skill = skills.find(name);
    const ref = path.join(path.dirname(skill.file), 'references', 'guide.md');
    fs.mkdirSync(path.dirname(ref), { recursive: true });
    fs.writeFileSync(ref, 'old', 'utf8');
    const denied = store.manage({
      action: 'write_file',
      name: skill.slug,
      file_path: 'references/guide.md',
      file_content: 'new',
    }, { readSkills: new Set([skill.slug]), readFiles: new Set() });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /Read-before-write/);
    const allowed = store.manage({
      action: 'write_file',
      name: skill.slug,
      file_path: 'references/guide.md',
      file_content: 'new',
    }, { readSkills: new Set([skill.slug]), readFiles: new Set([`${skill.slug}:references/guide.md`]) });
    assert.equal(allowed.ok, true, JSON.stringify(allowed));
    assert.equal(fs.readFileSync(ref, 'utf8'), 'new');
  } finally {
    cleanupSkill(name);
  }
});
