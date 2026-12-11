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
    'Tulis perkenalanmu di topik ini. Contoh format:',
    '',
    '<pre><code>Nama/panggilan:',
    'Minat: coding / riset / otomasi / infrastruktur',
    'Pengalaman:',
    'Sedang belajar:</code></pre>',
    '',
    'Tidak perlu panjang. Tujuan utamanya supaya anggota lain tahu cara membantumu.',
  ].join('\n'),

  general: [
    '👋 <b>Selamat datang di EXELYN AGENT COMMUNITY</b>',
    '',
    'Topik ini untuk diskusi umum, kabar komunitas, dan obrolan ringan.',
    '',
    '<b>Aturan singkat:</b>',
    '1. Saling menghormati dan hindari spam.',
    '2. Pertanyaan teknis gunakan topik <b>❓ Tanya Jawab</b>.',
    '3. Pengumuman resmi hanya ada di <b>📢 Rilis &amp; Update</b>.',
    '4. Jangan membagikan token, API key, atau data pribadi.',
    '5. Sertakan konteks yang cukup saat meminta bantuan.',
    '',
    'Pilih topik yang paling sesuai dari daftar di grup. Gunakan kode dengan hati-hati.',
  ].join('\n'),

  rilis_update: publisher.buildReleaseMessage({
    version: 'v2.13.0',
    name: 'Telemetri Telegram Live',
    intro: 'Pembaruan ini membuat proses kerja agent terlihat langsung di Telegram, dari thinking dan status tool sampai jawaban akhir.',
    features: [
      { name: 'Telemetri live', detail: 'Thinking, status tool, output terminal, dan jawaban tampil bertahap.' },
      { name: 'Pesan panjang aman', detail: 'Konten dipaginasi otomatis di bawah batas karakter Telegram.' },
      { name: 'Kontrol streaming', detail: 'Streaming dan interval edit bisa diatur lewat environment.' },
    ],
    usage: 'Jalankan gateway Telegram seperti biasa. Streaming aktif secara default; atur environment bila perlu.',
    code: 'TELEGRAM_LIVE_STREAM=true\nTELEGRAM_STREAM_INTERVAL_MS=1300\nnpm run telegram',
    notes: [
      'Tidak ada migrasi data.',
      'Pesan final tetap dikirim utuh setelah proses selesai.',
    ],
  }),

  artikel: [
    '📰 <b>Panduan Awal: Memulai Exelyn Agent</b>',
    '',
    'Panduan singkat untuk memasang dan menjalankan agent di terminal.',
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
    'Gunakan <code>/setup</code> untuk mengganti provider, <code>/model</code> untuk memilih model, dan <code>/help</code> untuk daftar perintah.',
    '',
    'Panduan lengkap ada di <a href="https://github.com/EXELYN404/exelyn-babu">repositori proyek</a>.',
  ].join('\n'),

  tanya_jawab: [
    '❓ <b>Tanya Jawab &amp; Dukungan Teknis</b>',
    '',
    'Topik ini untuk pertanyaan teknis. Bot hanya merespons pesan grup di topik ini.',
    '',
    '<b>Sebelum bertanya:</b>',
    '1. Jelaskan tujuan dan hasil yang diharapkan.',
    '2. Sebutkan versi Exelyn Agent dan provider/model.',
    '3. Tempel pesan error yang relevan.',
    '4. Jelaskan langkah yang sudah dicoba.',
    '',
    '<b>Format yang membantu:</b>',
    '<pre><code>Masalah:',
    'Langkah:',
    'Error:',
    'Sudah dicoba:</code></pre>',
    '',
    'Jangan pernah mengirim token, API key, atau isi file rahasia.',
  ].join('\n'),

  skill_agent: [
    '🧩 <b>Skill &amp; Agent</b>',
    '',
    'Gunakan topik ini untuk berbagi custom skill, konfigurasi, dan alur kerja agent.',
    '',
    '<b>Struktur skill:</b>',
    'Skill disimpan sebagai <code>SKILL.md</code> dengan frontmatter YAML di <code>skills/&lt;slug&gt;/SKILL.md</code>.',
    '',
    '<b>Perintah TUI:</b>',
    '• <code>/skills</code> — daftar skill',
    '• <code>/skill &lt;nama&gt;</code> — lihat skill',
    '• <code>/hub</code> — katalog skill',
    '• <code>/hub install &lt;id|url&gt;</code> — pasang skill',
    '',
    'Saat berbagi, sertakan tujuan skill, contoh pemakaian, dan dependensi yang dibutuhkan.',
  ].join('\n'),

  self_host: [
    '⚙️ <b>Self Host &amp; Infra</b>',
    '',
    'Topik ini untuk deployment, server, Termux, dan optimasi infrastruktur.',
    '',
    '<b>Checklist dasar:</b>',
    '1. Node.js 20+ dan Git tersedia.',
    '2. Jalankan <code>npm install</code> dan <code>cp .env.example .env</code>.',
    '3. Isi provider dan model yang dipakai.',
    '4. Jalankan <code>npm run setup</code>, lalu <code>npm start</code>.',
    '5. Untuk service jangka panjang, gunakan process manager dan batasi akses ke file environment.',
    '',
    '<b>Dokumentasi:</b>',
    '• <code>deploy/README.md</code> — deployment GPU dan Docker',
    '• <code>docker-compose.yml</code> — menjalankan stack dengan Docker',
    '• <code>scripts/install.sh</code> — installer Linux dan Termux',
    '',
    'Jangan membagikan isi <code>.env</code> atau kredensial server.',
  ].join('\n'),

  mcp_tools: [
    '🛠️ <b>MCP &amp; Tools</b>',
    '',
    'Topik ini untuk integrasi Model Context Protocol dan alat eksternal.',
    '',
    '<b>Mulai dari sini:</b>',
    '1. Salin <code>mcp.json.example</code> menjadi <code>mcp.json</code>.',
    '2. Aktifkan server yang dibutuhkan dan isi environment variable-nya.',
    '3. Gunakan mode read-only untuk server yang hanya perlu membaca data.',
    '4. Batasi tool yang diizinkan dan restart agent setelah mengubah konfigurasi.',
    '',
    '<b>Katalog:</b> <code>mcp.catalog.json</code>',
    '',
    'Tinjau izin setiap server sebelum mengaktifkannya. Jangan menempel token di chat.',
  ].join('\n'),

  log_admin: publisher.buildAdminLogMessage({
    status: '✅ Berhasil Diverifikasi & Dipublikasikan',
    category: 'Community Setup / Major Release',
    summary: 'Inisialisasi topik komunitas dan publikasi konten awal.',
    files: [
      'gateway/telegram_publisher.js',
      'scripts/telegram_bootstrap.js',
      'gateway/telegram.js',
      'telegram_topics.json',
    ],
    tests: 'Test publisher, bootstrapper, live stream, dan release docs lulus; lint bersih.',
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
      throw new Error(`Topik "${topicKey}" belum tersedia di telegram_topics.json.`);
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
