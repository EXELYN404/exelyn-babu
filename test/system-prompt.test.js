'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSystemPrompt, withIdentity, ROLE_PROMPTS } = require('../agent/system_prompt');

test('persona identifies itself as Exelyn Agent by EXELYN404', () => {
  const prompt = buildSystemPrompt({ role: 'chatter' });
  assert.match(prompt, /EXELYN AGENT/);
  assert.match(prompt, /Exelyn Agent/);
  assert.match(prompt, /EXELYN404/);
  assert.match(prompt, /MODE CHAT/);
  assert.match(prompt, /Tool-use enforcement/);
  assert.match(prompt, /Finishing the job/);
  assert.doesNotMatch(prompt, /undefined/);
});

test('role addenda are selected per role', () => {
  for (const [role, marker] of [
    ['tool_caller', 'MODE TOOL ROUTER'],
    ['researcher', 'MODE RESEARCHER'],
    ['builder', 'MODE BUILDER'],
    ['planner', 'MODE PLANNER'],
    ['checker', 'MODE CHECKER'],
    ['requirement', 'MODE REQUIREMENT'],
    ['decider', 'MODE DECIDER'],
    ['architect', 'MODE ARCHITECT'],
    ['react', 'MODE REACT'],
    ['orchestrator', 'MODE ORCHESTRATOR'],
    ['crew', 'MODE CREW'],
  ]) {
    assert.match(buildSystemPrompt({ role }), new RegExp(marker));
    assert.ok(ROLE_PROMPTS[role]);
  }
});

test('runtime context includes tone, user, and memory', () => {
  const prompt = buildSystemPrompt({
    role: 'chatter',
    tone: 'teknis',
    userName: 'Raka',
    mode: 'crew',
    memoryRelevant: [{ content: 'user suka TypeScript' }],
  });
  assert.match(prompt, /tone=teknis/);
  assert.match(prompt, /user=Raka/);
  assert.match(prompt, /mode=crew/);
  assert.match(prompt, /user suka TypeScript/);
});

test('withIdentity keeps the role prompt', () => {
  const prompt = withIdentity('INSTRUKSI TAMBAHAN', { role: 'planner' });
  assert.match(prompt, /INSTRUKSI TAMBAHAN/);
  assert.match(prompt, /MODE PLANNER/);
});
