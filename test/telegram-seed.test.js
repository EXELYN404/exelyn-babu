'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { seedTopics, TOPIC_CONTENT } = require('../scripts/telegram_seed_topics');
const { TOPIC_DEFINITIONS, loadTopics, saveTopics } = require('../gateway/telegram_publisher');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-seed-'));
  const file = path.join(dir, 'telegram_topics.json');
  const topics = { chat_id: '-100123', is_forum: true };
  for (const definition of TOPIC_DEFINITIONS) {
    topics[definition.key] = {
      key: definition.key,
      title: definition.title,
      message_thread_id: definition.key === 'general' ? 1 : 100 + TOPIC_DEFINITIONS.indexOf(definition),
      closed: Boolean(definition.closed),
    };
  }
  saveTopics(topics, file);
  return { file, topics };
}

function fakeApi() {
  let next = 900;
  const calls = [];
  const api = async (method, params) => {
    calls.push({ method, params });
    if (method === 'sendMessage') return { message_id: next++ };
    return true;
  };
  return { api, calls };
}

test('every forum topic has seed content below the Telegram limit', () => {
  assert.deepEqual(Object.keys(TOPIC_CONTENT).sort(), TOPIC_DEFINITIONS.map((topic) => topic.key).sort());
  for (const [key, html] of Object.entries(TOPIC_CONTENT)) {
    assert.ok(html.length > 0, `${key} empty`);
    assert.ok(html.length <= 4096, `${key} too long`);
  }
});

test('seed publishes content to every topic and stores message ids', async () => {
  const { file } = fixture();
  const { api, calls } = fakeApi();
  const result = await seedTopics({ api, topicsFile: file, delayMs: 0 });
  assert.equal(result.sent.length, TOPIC_DEFINITIONS.length);
  assert.equal(calls.filter((call) => call.method === 'sendMessage').length, TOPIC_DEFINITIONS.length);
  const saved = loadTopics(file);
  for (const definition of TOPIC_DEFINITIONS) {
    assert.ok(saved[definition.key].content_message_id, `${definition.key} missing message id`);
  }
});

test('seed is idempotent and force republishes content', async () => {
  const { file } = fixture();
  const first = fakeApi();
  await seedTopics({ api: first.api, topicsFile: file, delayMs: 0 });
  const second = fakeApi();
  const skipped = await seedTopics({ api: second.api, topicsFile: file, delayMs: 0 });
  assert.equal(second.calls.filter((call) => call.method === 'sendMessage').length, 0);
  assert.equal(skipped.skipped.length, TOPIC_DEFINITIONS.length);

  const forced = fakeApi();
  const result = await seedTopics({ api: forced.api, topicsFile: file, delayMs: 0, force: true });
  assert.equal(result.sent.length, TOPIC_DEFINITIONS.length);
  assert.equal(forced.calls.filter((call) => call.method === 'sendMessage').length, TOPIC_DEFINITIONS.length);
});

test('seed omits message_thread_id for General topic', async () => {
  const { file } = fixture();
  const { api, calls } = fakeApi();
  await seedTopics({ api, topicsFile: file, delayMs: 0 });
  const general = calls.find((call) => call.params.text.includes('EXELYN AGENT COMMUNITY'));
  assert.ok(general);
  assert.equal(general.params.message_thread_id, undefined);
});
