'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const agents = require('../agent/agents');
const budget = require('../agent/budget');
const channels = require('../agent/channels');

test('custom agent frontmatter keeps tools and body', () => {
  const agent = agents.parse([
    '---',
    'name: reviewer',
    'description: Review changes',
    'tools: [read_file, git_diff]',
    'model: test-model',
    '---',
    'Review the diff and report blockers.',
  ].join('\n'), '/tmp/reviewer.md');
  assert.equal(agent.name, 'reviewer');
  assert.deepEqual(agent.tools, ['read_file', 'git_diff']);
  assert.equal(agent.model, 'test-model');
  assert.match(agent.body, /report blockers/);
});

test('token budget stops the loop and reports estimated cost', () => {
  const tracker = budget.create({ maxTokens: 4, pricePer1k: 2 });
  tracker.add('one two three four five');
  const snapshot = tracker.snapshot();
  assert.equal(snapshot.stopped, true);
  assert.equal(snapshot.tokens, 6);
  assert.equal(snapshot.cost, 0.012);
});

test('channel payloads normalize Discord, Slack, and Telegram', () => {
  assert.deepEqual(channels.parseIncoming('discord', { content: 'hi', author: { username: 'ada' }, channel_id: 'c1' }), {
    channel: 'discord', user: 'ada', text: 'hi', thread: 'c1',
  });
  assert.deepEqual(channels.parseIncoming('slack', { event: { text: 'hello', user: 'U1' } }), {
    channel: 'slack', user: 'U1', text: 'hello', thread: '',
  });
  assert.deepEqual(channels.parseIncoming('telegram', { message: { text: 'halo', from: { username: 'budi' }, chat: { id: 7 } } }), {
    channel: 'telegram', user: 'budi', text: 'halo', thread: '7',
  });
});
