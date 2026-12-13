'use strict';

const fs = require('fs');
const path = require('path');

require('dotenv').config();

const ROOT = path.resolve(__dirname, '..');
const TOPICS_FILE = path.join(ROOT, 'telegram_topics.json');
const API_ROOT = 'https://api.telegram.org';

const TOPIC_DEFINITIONS = [
  {
    key: 'kenalan',
    title: '👋 Introductions',
    description: 'New member introductions and community guidelines.',
    closed: false,
  },
  {
    key: 'general',
    title: '# General',
    description: 'General community discussion.',
    closed: false,
    builtin: true,
    message_thread_id: 1,
  },
  {
    key: 'rilis_update',
    title: '📢 Releases & Updates',
    description: 'Major feature announcements and official updates.',
    closed: true,
  },
  {
    key: 'artikel',
    title: '📰 Articles & Tutorials',
    description: 'Technical articles and usage guides.',
    closed: true,
  },
  {
    key: 'tanya_jawab',
    title: '❓ Q&amp;A',
    description: 'Community questions and technical support.',
    closed: false,
  },
  {
    key: 'skill_agent',
    title: '🧩 Skills & Agents',
    description: 'Custom skills, configuration, and agent workflows.',
    closed: false,
  },
  {
    key: 'self_host',
    title: '⚙️ Self Host & Infra',
    description: 'Deployment, servers, Termux, and infrastructure optimization.',
    closed: false,
  },
  {
    key: 'mcp_tools',
    title: '🛠️ MCP & Tools',
    description: 'Model Context Protocol integrations and external tools.',
    closed: false,
  },
  {
    key: 'log_admin',
    title: '🛡️ Admin Log',
    description: 'Technical audits, bot status, and system recaps.',
    closed: true,
  },
];

const TOPIC_BY_KEY = new Map(TOPIC_DEFINITIONS.map((topic) => [topic.key, topic]));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function loadTopics(file = TOPICS_FILE) {
  if (!fs.existsSync(file)) throw new Error(`Topic file not found: ${file}`);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid telegram_topics.json format.');
  }
  return parsed;
}

function saveTopics(topics, file = TOPICS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(topics, null, 2)}\n`);
}

function topicKeyForThread(topics, messageThreadId) {
  const threadId = Number(messageThreadId);
  if (!Number.isFinite(threadId)) return topics.general ? 'general' : null;
  for (const [key, topic] of Object.entries(topics)) {
    if (topic && Number(topic.message_thread_id) === threadId) return key;
  }
  return null;
}

function topicKeyForContext(ctx, topics) {
  if (!ctx?.message) return null;
  const threadId = ctx.message.message_thread_id ?? ctx.message.reply_to_message?.message_thread_id;
  return topicKeyForThread(topics, threadId);
}

function isCommunityResponseAllowed(ctx, topics, allowedKeys) {
  if (!ctx?.message) return false;
  const topicKey = topicKeyForContext(ctx, topics);
  const allowed = allowedKeys instanceof Set ? allowedKeys : new Set(allowedKeys || []);
  return Boolean(topicKey && allowed.has(topicKey));
}

async function apiCall(method, params = {}, options = {}) {
  const token = options.token || process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set.');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  const maxAttempts = options.maxAttempts || 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetchImpl(`${API_ROOT}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params || {}),
    });
    const data = await response.json();
    if (data && data.ok === true) return data.result;
    const error = new Error(`${method}: ${data?.description || `HTTP ${response.status || 'error'}`}`);
    error.code = data?.error_code;
    error.parameters = data?.parameters;
    if (data?.error_code === 429 && attempt < maxAttempts - 1) {
      const waitSeconds = Math.min(60, Math.max(1, Number(data?.parameters?.retry_after) || 1));
      await sleep(waitSeconds * 1000);
      continue;
    }
    throw error;
  }
  throw new Error(`${method}: failed after ${maxAttempts} attempts.`);
}

async function publish(topicKey, text, options = {}) {
  const topics = options.topics || loadTopics(options.topicsFile);
  const topic = topics[topicKey];
  if (!topic || topic.message_thread_id == null) {
    throw new Error(`Topic "${topicKey}" is not available in telegram_topics.json.`);
  }
  const chatId = options.chatId || topics.chat_id || process.env.TELEGRAM_GROUP_ID || process.env.TELEGRAM_CHAT_ID;
  if (!chatId) throw new Error('TELEGRAM_GROUP_ID is not set.');
  const body = options.html === true ? String(text == null ? '' : text) : escapeHtml(text);
  if (!body.trim()) throw new Error('Message body is empty.');
  if (body.length > 4096) throw new Error(`Message is ${body.length} characters; Telegram limit is 4096.`);
  const payload = {
    chat_id: chatId,
    text: body,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (Number(topic.message_thread_id) !== 1) payload.message_thread_id = Number(topic.message_thread_id);
  if (options.disableNotification) payload.disable_notification = true;
  return apiCall('sendMessage', payload, options);
}

function buildWelcomeMessage(user, topics = {}) {
  const name = escapeHtml(user?.first_name || user?.username || 'new member');
  const available = TOPIC_DEFINITIONS
    .filter((topic) => topic.key !== 'log_admin')
    .map((topic) => `• <b>${escapeHtml(topic.title)}</b> — ${escapeHtml(topic.description)}`)
    .join('\n');
  return [
    `👋 <b>Welcome, ${name}!</b>`,
    '',
    'Glad to have you in the Exelyn Agent community. Introduce yourself and choose the topic that fits best.',
    '',
    '<b>Introduce yourself:</b>',
    '1. Name or nickname',
    '2. Interests: coding, research, automation, or infrastructure',
    '3. Experience or what you want to learn',
    '',
    '<b>Community topics:</b>',
    available,
    '',
    `Use the <b>${escapeHtml(topics.tanya_jawab?.title || '❓ Q&amp;A')}</b> topic for technical questions.`,
    'Use code carefully.',
  ].join('\n');
}

function buildReleaseMessage(data = {}) {
  const version = [data.version, data.name].filter(Boolean).join(' — ');
  const features = (Array.isArray(data.features) ? data.features : [])
    .map((feature) => {
      if (typeof feature === 'string') return `• ${escapeHtml(feature)}`;
      return `• <b>${escapeHtml(feature.name || 'New feature')}:</b> ${escapeHtml(feature.detail || '')}`;
    })
    .join('\n');
  const notes = (Array.isArray(data.notes) ? data.notes : [])
    .map((note) => `• ${escapeHtml(note)}`)
    .join('\n');
  const code = escapeHtml(data.code || 'exelyn-babu');
  return [
    `🚀 <b>EXELYN AGENT — NEW RELEASE ${escapeHtml(version || 'Latest')}</b>`,
    '',
    '',
    escapeHtml(data.intro || ''),
    '',
    '',
    '✨ <b>What\'s new:</b>',
    features,
    '',
    '',
    '⚡ <b>How to use:</b>',
    escapeHtml(data.usage || ''),
    '',
    '',
    `<pre><code class="language-bash">${code}</code></pre>`,
    '',
    '',
    '<blockquote expandable><b>📋 Technical Notes &amp; System Changes</b>',
    notes,
    '</blockquote>',
    '',
    '',
    '💬 Questions or issues with this feature? Discuss them in the <b>❓ Q&amp;A</b> topic.',
    'Use code carefully.',
  ].join('\n');
}

function buildAdminLogMessage(data = {}) {
  const files = (Array.isArray(data.files) ? data.files : [])
    .map((file) => `• <code>${escapeHtml(file)}</code>`)
    .join('\n');
  return [
    '🛡️ <b>ADMIN LOG — DEPLOYMENT &amp; RELEASE AUDIT</b>',
    '',
    '',
    `• <b>Status:</b> ${escapeHtml(data.status || '✅ Verified & Published')}`,
    `• <b>Kategori:</b> ${escapeHtml(data.category || 'Major / Significant Release')}`,
    `• <b>Summary:</b> ${escapeHtml(data.summary || '')}`,
    '',
    '',
    '📂 <b>Main files changed:</b>',
    files,
    '',
    '',
    `⚙️ <b>Test results:</b> ${escapeHtml(data.tests || '')}`,
    'Use code carefully.',
  ].join('\n');
}

function publishRelease(data, options = {}) {
  return publish('rilis_update', buildReleaseMessage(data), { ...options, html: true });
}

function publishAdminLog(data, options = {}) {
  return publish('log_admin', buildAdminLogMessage(data), { ...options, html: true });
}

function parseCli(argv) {
  const options = { topic: null, text: '', file: null, html: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--html') options.html = true;
    else if (arg === '--plain') options.html = false;
    else if (arg.startsWith('--topic=')) options.topic = arg.slice(8);
    else if (arg === '--topic') options.topic = argv[++index];
    else if (arg.startsWith('--file=')) options.file = arg.slice(7);
    else if (arg === '--file') options.file = argv[++index];
    else if (!options.topic) options.topic = arg;
    else options.text = options.text ? `${options.text} ${arg}` : arg;
  }
  return options;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  if (!options.topic) {
    console.error('Usage: node gateway/telegram_publisher.js <topicKey> "<message>" [--html]');
    console.error('       node gateway/telegram_publisher.js --topic <key> --file <path> [--html]');
    process.exit(1);
  }
  let text = options.text;
  if (options.file) text = fs.readFileSync(options.file, 'utf8');
  if (!text && !process.stdin.isTTY) text = await readStdin();
  const result = await publish(options.topic, text, { html: options.html });
  console.log(JSON.stringify({ ok: true, message_id: result.message_id, topic: options.topic }));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[Telegram-publisher] ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  ROOT,
  TOPICS_FILE,
  TOPIC_DEFINITIONS,
  TOPIC_BY_KEY,
  escapeHtml,
  escapeAttr,
  loadTopics,
  saveTopics,
  topicKeyForThread,
  topicKeyForContext,
  isCommunityResponseAllowed,
  apiCall,
  publish,
  buildWelcomeMessage,
  buildReleaseMessage,
  buildAdminLogMessage,
  publishRelease,
  publishAdminLog,
};
