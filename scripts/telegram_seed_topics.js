'use strict';

const path = require('path');

require('dotenv').config();

const publisher = require('../gateway/telegram_publisher');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_TOPICS_FILE = path.join(ROOT, 'telegram_topics.json');

const TOPIC_CONTENT = {
  kenalan: [
    '👋 <b>Perkenalan</b>',
    '',
    'Write your introduction in this topic. Example format:',
    '',
    '<pre><code>Nama/panggilan:',
    'Minat: coding / riset / otomasi / infrastruktur',
    'Pengalaman:',
    'Sedang belajar:</code></pre>',
    '',
    'Keep it short. The main goal is to help other members understand how to help you.',
  ].join('\n'),

  general: [
    '👋 <b>Selamat datang di EXELYN AGENT COMMUNITY</b>',
    '',
    'This topic is for general discussion, community news, and casual chat.',
    '',
    '<b>Aturan singkat:</b>',
    '1. Respect each other and avoid spam.',
    '2. Use the <b>❓ Q&amp;A</b> topic for technical questions.',
    '3. Official announcements are only in <b>📢 Releases &amp; Updates</b>.',
    '4. Do not share tokens, API keys, or personal data.',
    '5. Include enough context when asking for help.',
    '',
    'Choose the most relevant topic from the group list. Use code carefully.',
  ].join('\n'),

  rilis_update: publisher.buildReleaseMessage({
    version: 'v2.13.0',
    name: 'Telemetri Telegram Live',
    intro: 'This update makes the agent workflow visible directly in Telegram, from thinking and tool status to the final answer.',
    features: [
      { name: 'Live telemetry', detail: 'Thinking, tool status, terminal output, and answers appear progressively.' },
      { name: 'Long messages are safe', detail: 'Content is paginated automatically below the Telegram character limit.' },
      { name: 'Streaming controls', detail: 'Streaming and edit intervals can be configured through environment variables.' },
    ],
    usage: 'Run the Telegram gateway as usual. Streaming is enabled by default; adjust the environment if needed.',
    code: 'TELEGRAM_LIVE_STREAM=true\nTELEGRAM_STREAM_INTERVAL_MS=1300\nnpm run telegram',
    notes: [
      'Tidak ada migrasi data.',
      'The final message is still sent in full when the process completes.',
    ],
  }),

  artikel: [
    '📰 <b>Panduan Awal: Memulai Exelyn Agent</b>',
    '',
    'A short guide to installing and running the agent in the terminal.',
    '',
    '<b>1. Pasang</b>',
    '<pre><code class="language-bash">curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash</code></pre>',
    '',
    '<b>2. Setup provider</b>',
    '<pre><code class="language-bash">exelyn-babu --plain</code></pre>',
    '',
    '<b>3. Jalankan TUI</b>',
    '<pre><code class="language-bash">exelyn-babu</code></pre>',
    '',
    'Use <code>/setup</code> to change the provider, <code>/model</code> to choose a model, and <code>/help</code> for the command list.',
    '',
    'Panduan lengkap ada di <a href="https://github.com/EXELYN404/exelyn-babu">repositori proyek</a>.',
  ].join('\n'),

  tanya_jawab: [
    '❓ <b>Tanya Jawab &amp; Dukungan Teknis</b>',
    '',
    'This topic is for technical questions. The bot only responds to group messages in this topic.',
    '',
    '<b>Sebelum bertanya:</b>',
    '1. Explain the goal and the expected result.',
    '2. Mention the Exelyn Agent version and the provider/model.',
    '3. Paste the relevant error message.',
    '4. Explain the steps you already tried.',
    '',
    '<b>Helpful format:</b>',
    '<pre><code>Masalah:',
    'Langkah:',
    'Error:',
    'Sudah dicoba:</code></pre>',
    '',
    'Never send tokens, API keys, or secret file contents.',
  ].join('\n'),

  skill_agent: [
    '🧩 <b>Skill &amp; Agent</b>',
    '',
    'Use this topic to share custom skills, configuration, and agent workflows.',
    '',
    '<b>Struktur skill:</b>',
    'Skills are stored as <code>SKILL.md</code> with YAML frontmatter in <code>skills/&lt;slug&gt;/SKILL.md</code>.',
    '',
    '<b>Perintah TUI:</b>',
    '• <code>/skills</code> — daftar skill',
    '• <code>/skill &lt;name&gt;</code> — view a skill',
    '• <code>/hub</code> — katalog skill',
    '• <code>/hub install &lt;id|url&gt;</code> — pasang skill',
    '',
    'When sharing, include the skill goal, usage examples, and required dependencies.',
  ].join('\n'),

  self_host: [
    '⚙️ <b>Self Host &amp; Infra</b>',
    '',
    'This topic covers deployment, servers, Termux, and infrastructure optimization.',
    '',
    '<b>Checklist dasar:</b>',
    '1. Node.js 20+ and Git are available.',
    '2. Run <code>npm install</code> and <code>cp .env.example .env</code>.',
    '3. Fill in the provider and model you use.',
    '4. Jalankan <code>npm run setup</code>, lalu <code>npm start</code>.',
    '5. For long-running services, use a process manager and restrict access to environment files.',
    '',
    '<b>Dokumentasi:</b>',
    '• <code>deploy/README.md</code> — GPU and Docker deployment',
    '• <code>docker-compose.yml</code> — run the stack with Docker',
    '• <code>scripts/install.sh</code> — Linux and Termux installer',
    '',
    'Do not share <code>.env</code> contents or server credentials.',
  ].join('\n'),

  mcp_tools: [
    '🛠️ <b>MCP &amp; Tools</b>',
    '',
    'This topic covers Model Context Protocol integrations and external tools.',
    '',
    '<b>Start here:</b>',
    '1. Salin <code>mcp.json.example</code> menjadi <code>mcp.json</code>.',
    '2. Enable the servers you need and fill in their environment variables.',
    '3. Use read-only mode for servers that only need to read data.',
    '4. Limit the allowed tools and restart the agent after changing configuration.',
    '',
    '<b>Katalog:</b> <code>mcp.catalog.json</code>',
    '',
    'Review each server\'s permissions before enabling it. Do not paste tokens in chat.',
  ].join('\n'),

  log_admin: publisher.buildAdminLogMessage({
    status: '✅ Berhasil Diverifikasi & Dipublikasikan',
    category: 'Community Setup / Major Release',
    summary: 'Initialize community topics and publish the initial content.',
    files: [
      'gateway/telegram_publisher.js',
      'scripts/telegram_bootstrap.js',
      'gateway/telegram.js',
      'telegram_topics.json',
    ],
    tests: 'Publisher, bootstrapper, live stream, and release docs tests pass; lint is clean.',
  }),
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedTopics(options = {}) {
  const api = options.api || ((method, params) => publisher.apiCall(method, params, options));
  const topicsFile = options.topicsFile || DEFAULT_TOPICS_FILE;
  const topics = publisher.loadTopics(topicsFile);
  const sent = [];
  const skipped = [];

  for (const [topicKey, html] of Object.entries(TOPIC_CONTENT)) {
    const topic = topics[topicKey];
    if (!topic || topic.message_thread_id == null) {
      throw new Error(`Topic "${topicKey}" is not available in telegram_topics.json.`);
    }
    if (topic.content_message_id && options.force !== true) {
      skipped.push(topicKey);
      continue;
    }
    if (html.length > 4096) throw new Error(`Konten ${topicKey} melebihi batas Telegram.`);
    const payload = {
      chat_id: topics.chat_id,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    };
    if (Number(topic.message_thread_id) !== 1) payload.message_thread_id = Number(topic.message_thread_id);
    const result = await api('sendMessage', payload);
    topic.content_message_id = result.message_id;
    topic.content_published_at = new Date().toISOString();
    publisher.saveTopics(topics, topicsFile);
    sent.push({ topic: topicKey, message_id: result.message_id });
    if (options.delayMs !== 0) await sleep(options.delayMs ?? 1200);
  }

  return { topics, sent, skipped };
}

async function main() {
  const force = process.argv.includes('--force');
  const result = await seedTopics({ force });
  console.log(JSON.stringify({
    ok: true,
    sent: result.sent,
    skipped: result.skipped,
  }, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[telegram-seed] ${err.message}`);
    process.exit(1);
  });
}

module.exports = { seedTopics, TOPIC_CONTENT, DEFAULT_TOPICS_FILE };
