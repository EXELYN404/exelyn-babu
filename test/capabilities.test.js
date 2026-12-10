'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const capabilities = require('../agent/capabilities');
const router = require('../agent/tool_router');
const tools = require('../agent/modern_tools');

test('capability catalog reaches the 500+ target with executable skills and tools', () => {
  const stats = capabilities.stats();
  assert.ok(stats.total >= 500, `expected 500+ capabilities, got ${stats.total}`);
  assert.ok(stats.byKind.tool >= 128, `expected 128+ native tools, got ${stats.byKind.tool}`);
  assert.ok(stats.byKind.skill >= 400, `expected 400+ installed skills, got ${stats.byKind.skill}`);
  assert.equal(stats.remaining, 0);
});

test('capability search finds camera and Telegram tools for an action request', () => {
  const entries = capabilities.search('ambil foto kamera lalu kirim ke telegram', {
    kinds: ['tool'],
    includeSkills: false,
    limit: 12,
  });
  const names = entries.map((entry) => entry.name);
  assert.ok(names.includes('photo_to_telegram'), names.join(', '));
  assert.ok(names.includes('take_photo'), names.join(', '));
});

test('tool router keeps the action toolset while respecting the schema budget', () => {
  const route = router.route('ambil foto kamera lalu kirim ke telegram', { toolBudget: 24 });
  assert.ok(route.tools.includes('photo_to_telegram'), route.tools.join(', '));
  assert.ok(route.tools.includes('take_photo'), route.tools.join(', '));
  assert.ok(route.tools.includes('tool_search'));
  assert.ok(route.tools.length <= 24, `got ${route.tools.length} tools`);
  assert.ok(route.tokens <= route.budget.tokens);
});

test('tool_search discovers hidden tools and records them in loop state', async () => {
  const state = {};
  const result = await tools.execute('tool_search', { query: 'telegram photo', limit: 5 }, { state });
  assert.match(result, /telegram_photo|photo_to_telegram/);
  assert.ok(state.discoveredTools instanceof Set);
  assert.ok(state.discoveredTools.has('telegram_photo') || state.discoveredTools.has('photo_to_telegram'));
});

test('capability profiles expose focused toolsets and skills', () => {
  const coder = capabilities.profile('coder');
  assert.ok(coder.toolsets.includes('code'));
  assert.ok(coder.toolsets.includes('terminal'));
  const data = capabilities.profile('data');
  assert.ok(data.toolsets.includes('terminal'));
  assert.ok(capabilities.profiles().some((profile) => profile.id === 'reviewer'));
});

test('capability list reports the actual counts and the active profile', async () => {
  const result = await tools.execute('capability_list', { kind: 'skill', limit: 3 }, {});
  assert.match(result, /Capabilities: \d+\/500/);
  assert.match(result, /skill=/);
  assert.match(result, /Profile:/);
});
