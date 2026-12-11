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
    title: '👋 Kenalan',
    description: 'Perkenalan anggota baru dan panduan komunitas.',
    closed: false,
  },
  {
    key: 'general',
    title: '# General',
    description: 'Diskusi umum komunitas.',
    closed: false,
    builtin: true,
    message_thread_id: 1,
  },
  {
    key: 'rilis_update',
    title: '📢 Rilis & Update',
    description: 'Pengumuman fitur besar dan pembaruan resmi.',
    closed: true,
  },
  {
    key: 'artikel',
    title: '📰 Artikel & Tutorial',
    description: 'Artikel teknis dan panduan penggunaan.',
    closed: true,
  },
  {
    key: 'tanya_jawab',
    title: '❓ Tanya Jawab',
    description: 'Pertanyaan dan dukungan teknis komunitas.',
    closed: false,
  },
  {
    key: 'skill_agent',
    title: '🧩 Skill & Agent',
    description: 'Custom skill, konfigurasi, dan alur kerja agen.',
    closed: false,
  },
  {
    key: 'self_host',
    title: '⚙️ Self Host & Infra',
    description: 'Deployment, server, Termux, dan optimasi infrastruktur.',
    closed: false,
  },
  {
    key: 'mcp_tools',
    title: '🛠️ MCP & Tools',
    description: 'Integrasi Model Context Protocol dan alat eksternal.',
    closed: false,
  },
  {
    key: 'log_admin',
    title: '🛡️ Log Admin',
    description: 'Audit teknis, status bot, dan rekap sistem.',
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
  if (!fs.existsSync(file)) throw new Error(`File topik tidak ditemukan: ${file}`);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Format telegram_topics.json tidak valid.');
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
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN belum di-set.');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API tidak tersedia.');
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
  throw new Error(`${method}: gagal setelah ${maxAttempts} percobaan.`);
}

async function publish(topicKey, text, options = {}) {
  const topics = options.topics || loadTopics(options.topicsFile);
  const topic = topics[topicKey];
  if (!topic || topic.message_thread_id == null) {
    throw new Error(`Topik "${topicKey}" belum tersedia di telegram_topics.json.`);
  }
  const chatId = options.chatId || topics.chat_id || process.env.TELEGRAM_GROUP_ID || process.env.TELEGRAM_CHAT_ID;
  if (!chatId) throw new Error('TELEGRAM_GROUP_ID belum di-set.');
  const body = options.html === true ? String(text == null ? '' : text) : escapeHtml(text);
  if (!body.trim()) throw new Error('Isi pesan kosong.');
  if (body.length > 4096) throw new Error(`Pesan ${body.length} karakter; batas Telegram 4096.`);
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
  const name = escapeHtml(user?.first_name || user?.username || 'anggota baru');
  const available = TOPIC_DEFINITIONS
    .filter((topic) => topic.key !== 'log_admin')
    .map((topic) => `• <b>${escapeHtml(topic.title)}</b> — ${escapeHtml(topic.description)}`)
    .join('\n');
  return [
    `👋 <b>Selamat datang, ${name}!</b>`,
    '',
    'Senang kamu bergabung di komunitas Exelyn Agent. Silakan perkenalkan diri dan pilih topik yang paling sesuai.',
    '',
    '<b>Perkenalkan diri:</b>',
    '1. Nama atau panggilan',
    '2. Minat: coding, riset, otomasi, atau infrastruktur',
    '3. Pengalaman atau hal yang ingin dipelajari',
    '',
    '<b>Topik komunitas:</b>',
    available,
    '',
    `Gunakan topik <b>${escapeHtml(topics.tanya_jawab?.title || '❓ Tanya Jawab')}</b> untuk pertanyaan teknis.`,
    'Gunakan kode dengan hati-hati.',
  ].join('\n');
}

function buildReleaseMessage(data = {}) {
  const version = [data.version, data.name].filter(Boolean).join(' — ');
  const features = (Array.isArray(data.features) ? data.features : [])
    .map((feature) => {
      if (typeof feature === 'string') return `• ${escapeHtml(feature)}`;
      return `• <b>${escapeHtml(feature.name || 'Fitur baru')}:</b> ${escapeHtml(feature.detail || '')}`;
    })
    .join('\n');
  const notes = (Array.isArray(data.notes) ? data.notes : [])
    .map((note) => `• ${escapeHtml(note)}`)
    .join('\n');
  const code = escapeHtml(data.code || 'exelyn-babu');
  return [
    `🚀 <b>EXELYN AGENT — RILIS BARU ${escapeHtml(version || 'Terbaru')}</b>`,
    '',
    '',
    escapeHtml(data.intro || ''),
    '',
    '',
    '✨ <b>Apa yang Baru:</b>',
    features,
    '',
    '',
    '⚡ <b>Cara Menggunakan:</b>',
    escapeHtml(data.usage || ''),
    '',
    '',
    `<pre><code class="language-bash">${code}</code></pre>`,
    '',
    '',
    '<blockquote expandable><b>📋 Catatan Teknis &amp; Perubahan Sistem</b>',
    notes,
    '</blockquote>',
    '',
    '',
    '💬 Ada pertanyaan atau kendala saat mencoba fitur ini? Silakan diskusikan di topik <b>❓ Tanya Jawab</b>.',
    'Gunakan kode dengan hati-hati.',
  ].join('\n');
}

function buildAdminLogMessage(data = {}) {
  const files = (Array.isArray(data.files) ? data.files : [])
    .map((file) => `• <code>${escapeHtml(file)}</code>`)
    .join('\n');
  return [
    '🛡️ <b>LOG ADMIN — DEPLOYMENT &amp; RELEASE AUDIT</b>',
    '',
    '',
    `• <b>Status:</b> ${escapeHtml(data.status || '✅ Berhasil Diverifikasi & Dipublikasikan')}`,
    `• <b>Kategori:</b> ${escapeHtml(data.category || 'Major / Significant Release')}`,
    `• <b>Ringkasan:</b> ${escapeHtml(data.summary || '')}`,
    '',
    '',
    '📂 <b>File Utama yang Diubah:</b>',
    files,
    '',
    '',
    `⚙️ <b>Hasil Pengujian:</b> ${escapeHtml(data.tests || '')}`,
    'Gunakan kode dengan hati-hati.',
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
    console.error('Usage: node gateway/telegram_publisher.js <topicKey> "<pesan>" [--html]');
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
    console.error(`[telegram-publisher] ${err.message}`);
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
