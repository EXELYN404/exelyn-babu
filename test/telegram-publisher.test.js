'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const publisher = require('../gateway/telegram_publisher');

const topics = {
  chat_id: '-100123',
  kenalan: { title: '👋 Kenalan', message_thread_id: 12 },
  general: { title: '# General', message_thread_id: 1 },
  rilis_update: { title: '📢 Rilis & Update', message_thread_id: 13 },
  tanya_jawab: { title: '❓ Tanya Jawab', message_thread_id: 14 },
  log_admin: { title: '🛡️ Log Admin', message_thread_id: 15 },
};

test('escapeHtml escapes dynamic Telegram HTML characters', () => {
  assert.equal(publisher.escapeHtml('a & b < c > d'), 'a &amp; b &lt; c &gt; d');
});

test('buildReleaseMessage follows the release template and escapes fields', () => {
  const text = publisher.buildReleaseMessage({
    version: 'v2.13.0',
    name: 'Telemetri <Live>',
    intro: 'Pembaruan & stabilitas.',
    features: [{ name: 'Streaming', detail: 'Output <real-time>' }],
    usage: 'Jalankan `exelyn-babu`.',
    code: 'npm run telegram:publish',
    notes: ['Migrasi <aman>'],
  });
  assert.match(text, /🚀 <b>EXELYN AGENT — RILIS BARU v2\.13\.0 — Telemetri &lt;Live&gt;<\/b>/);
  assert.match(text, /<b>Streaming:<\/b> Output &lt;real-time&gt;/);
  assert.match(text, /<pre><code class="language-bash">npm run telegram:publish<\/code><\/pre>/);
  assert.match(text, /Migrasi &lt;aman&gt;/);
  assert.match(text, /❓ Tanya Jawab/);
});

test('buildAdminLogMessage follows the audit template', () => {
  const text = publisher.buildAdminLogMessage({
    summary: 'Rilis <uji>',
    files: ['gateway/telegram_publisher.js'],
    tests: '12 lulus',
  });
  assert.match(text, /LOG ADMIN — DEPLOYMENT &amp; RELEASE AUDIT/);
  assert.match(text, /<code>gateway\/telegram_publisher\.js<\/code>/);
  assert.match(text, /Rilis &lt;uji&gt;/);
});

test('buildWelcomeMessage includes personal greeting and topic list', () => {
  const text = publisher.buildWelcomeMessage({ first_name: 'Budi <Admin>' }, topics);
  assert.match(text, /Selamat datang, Budi &lt;Admin&gt;/);
  assert.match(text, /❓ Tanya Jawab/);
  assert.doesNotMatch(text, /Log Admin/);
});

test('publish sends HTML to the selected topic and escapes plain text', async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url, body: JSON.parse(options.body) };
    return { json: async () => ({ ok: true, result: { message_id: 77 } }) };
  };
  const result = await publisher.publish('tanya_jawab', 'a < b & c', {
    topics,
    token: 'test-token',
    fetchImpl,
  });
  assert.equal(result.message_id, 77);
  assert.match(request.url, /\/sendMessage$/);
  assert.equal(request.body.chat_id, '-100123');
  assert.equal(request.body.message_thread_id, 14);
  assert.equal(request.body.parse_mode, 'HTML');
  assert.equal(request.body.text, 'a &lt; b &amp; c');
  assert.equal(request.body.link_preview_options.is_disabled, true);
});

test('publish keeps trusted HTML when html option is true', async () => {
  let body;
  const fetchImpl = async (_url, options) => {
    body = JSON.parse(options.body);
    return { json: async () => ({ ok: true, result: { message_id: 78 } }) };
  };
  await publisher.publish('rilis_update', '<b>Rilis</b>', {
    topics,
    token: 'test-token',
    fetchImpl,
    html: true,
  });
  assert.equal(body.text, '<b>Rilis</b>');
});

test('topicKeyForThread resolves mapped topics and General', () => {
  assert.equal(publisher.topicKeyForThread(topics, 14), 'tanya_jawab');
  assert.equal(publisher.topicKeyForThread(topics, 1), 'general');
  assert.equal(publisher.topicKeyForThread(topics, 999), null);
  assert.equal(publisher.topicKeyForThread({ general: topics.general }, undefined), 'general');
});

test('community routing only allows configured topics', () => {
  const allowed = new Set(['tanya_jawab']);
  assert.equal(publisher.isCommunityResponseAllowed({ message: { message_thread_id: 14 } }, topics, allowed), true);
  assert.equal(publisher.isCommunityResponseAllowed({ message: { message_thread_id: 13 } }, topics, allowed), false);
  assert.equal(publisher.isCommunityResponseAllowed({ message: {} }, topics, allowed), false);
  assert.equal(publisher.isCommunityResponseAllowed({ message: {} }, topics, new Set(['general'])), true);
});

test('publish omits message_thread_id for General topic', async () => {
  let body;
  const fetchImpl = async (_url, options) => {
    body = JSON.parse(options.body);
    return { json: async () => ({ ok: true, result: { message_id: 79 } }) };
  };
  await publisher.publish('general', 'Halo General', {
    topics,
    token: 'test-token',
    fetchImpl,
  });
  assert.equal(body.message_thread_id, undefined);
});
