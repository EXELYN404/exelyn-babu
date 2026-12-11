'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { bootstrap } = require('../scripts/telegram_bootstrap');
const { TOPIC_DEFINITIONS } = require('../gateway/telegram_publisher');

function fakeTelegram() {
  const calls = [];
  let nextThread = 10;
  const api = async (method, params) => {
    calls.push({ method, params });
    if (method === 'getMe') return { id: 42, username: 'test_bot' };
    if (method === 'getChat') return { id: -100, is_forum: true, username: 'test_group', title: 'Test Group' };
    if (method === 'getChatMember') {
      return { status: 'administrator', can_manage_topics: true, can_pin_messages: true };
    }
    if (method === 'createForumTopic') return { message_thread_id: nextThread++ };
    if (method === 'sendMessage') return { message_id: 500 };
    return true;
  };
  return { api, calls };
}

test('bootstrap creates the complete forum map and pins the guide', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-topics-'));
  const topicsFile = path.join(dir, 'telegram_topics.json');
  const { api, calls } = fakeTelegram();

  const data = await bootstrap({ api, chatId: '@test_group', topicsFile, topicDelayMs: 0 });
  assert.equal(data.chat_id, '-100');
  assert.equal(data.general.message_thread_id, 1);
  assert.equal(data.kenalan.pinned, true);
  assert.equal(data.kenalan.welcome_message_id, 500);
  for (const topic of TOPIC_DEFINITIONS) {
    assert.ok(data[topic.key], `missing ${topic.key}`);
    assert.ok(data[topic.key].message_thread_id);
  }
  assert.equal(calls.filter((call) => call.method === 'createForumTopic').length, 8);
  assert.equal(calls.filter((call) => call.method === 'closeForumTopic').length, 3);
  assert.equal(calls.filter((call) => call.method === 'pinChatMessage').length, 1);
  assert.ok(fs.existsSync(topicsFile));
});

test('bootstrap is idempotent and does not create duplicate topics or resend the guide', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-topics-'));
  const topicsFile = path.join(dir, 'telegram_topics.json');
  const first = fakeTelegram();
  await bootstrap({ api: first.api, chatId: '@test_group', topicsFile, topicDelayMs: 0 });
  const createsAfterFirst = first.calls.filter((call) => call.method === 'createForumTopic').length;

  const second = fakeTelegram();
  const data = await bootstrap({ api: second.api, chatId: '@test_group', topicsFile, topicDelayMs: 0 });
  assert.equal(second.calls.filter((call) => call.method === 'createForumTopic').length, 0);
  assert.equal(second.calls.filter((call) => call.method === 'sendMessage').length, 0);
  assert.equal(second.calls.filter((call) => call.method === 'closeForumTopic').length, 0);
  assert.equal(second.calls.filter((call) => call.method === 'pinChatMessage').length, 0);
  assert.equal(data.kenalan.pinned, true);
  assert.equal(createsAfterFirst, 8);
});

test('bootstrap recreates a topic that no longer exists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-topics-'));
  const topicsFile = path.join(dir, 'telegram_topics.json');
  const first = fakeTelegram();
  await bootstrap({ api: first.api, chatId: '@test_group', topicsFile, topicDelayMs: 0 });
  const saved = JSON.parse(fs.readFileSync(topicsFile, 'utf8'));
  saved.kenalan.message_thread_id = 999;
  saved.kenalan.title = 'Old title';
  fs.writeFileSync(topicsFile, JSON.stringify(saved, null, 2));

  const second = fakeTelegram();
  const originalApi = second.api;
  second.api = async (method, params) => {
    if (method === 'editForumTopic' && params.message_thread_id === 999) {
      throw new Error('TOPIC_NOT_FOUND');
    }
    return originalApi(method, params);
  };
  const data = await bootstrap({ api: second.api, chatId: '@test_group', topicsFile, topicDelayMs: 0 });
  assert.notEqual(data.kenalan.message_thread_id, 999);
  assert.equal(second.calls.filter((call) => call.method === 'createForumTopic').length, 1);
});

test('AGENTS.md stores the permanent Major Release Protocol', () => {
  const agents = fs.readFileSync(path.join(__dirname, '..', 'AGENTS.md'), 'utf8');
  assert.match(agents, /MAJOR RELEASE PROTOCOL/);
  assert.match(agents, /telegram_publisher/);
  assert.match(agents, /rilis_update/);
  assert.match(agents, /log_admin/);
});
