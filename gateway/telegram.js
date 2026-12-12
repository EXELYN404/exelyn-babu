'use strict';

const fs = require('fs');
const path = require('path');

require('dotenv').config();

const { Telegraf } = require('telegraf');

const TOKEN        = process.env.TELEGRAM_BOT_TOKEN;
const AGENT_NAME   = process.env.AGENT_NAME || 'Exelyn Babu';

if (!TOKEN) {
  console.error('[telegram] TELEGRAM_BOT_TOKEN belum di-set di .env');
  process.exit(1);
}

const bot         = new Telegraf(TOKEN);
const orchestrator = require('../orchestrator');
const { TelegramLiveStream } = require('./telegram_live');
const publisher = require('./telegram_publisher');

const LIVE_STREAM_ENABLED = !/^(0|false|off|no)$/i.test(String(process.env.TELEGRAM_LIVE_STREAM || 'true'));
const LIVE_STREAM_INTERVAL_MS = Math.min(1500, Math.max(1200, Number(process.env.TELEGRAM_STREAM_INTERVAL_MS) || 1300));
const LIVE_STREAM_MAX_CHARS = Number(process.env.TELEGRAM_STREAM_MAX_CHARS) || 3800;
const COMMUNITY_RESPONSE_TOPICS = new Set(
  String(process.env.TELEGRAM_RESPONSE_TOPICS || 'tanya_jawab')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

const c = {
  reset  : '\x1b[0m',
  green  : '\x1b[32m',
  yellow : '\x1b[33m',
  cyan   : '\x1b[36m',
  red    : '\x1b[31m',
  dim    : '\x1b[2m',
};

// ─── Helper ───────────────────────────────────────────────────────
function log(msg)  { console.log(`[telegram] ${msg}`); }
// Pecah pesan panjang jadi chunks (Telegram max 4096 char)
function chunkText(text, size = 4000) {
  const chunks = [];
  while (text.length > 0) {
    chunks.push(text.slice(0, size));
    text = text.slice(size);
  }
  return chunks;
}

// Kirim pesan dengan auto-chunk
async function sendMessage(ctx, text) {
  const chunks = chunkText(text);
  for (const chunk of chunks) {
    try {
      await ctx.reply(chunk, { parse_mode: 'Markdown' });
    } catch {
      // Fallback tanpa markdown kalau parse error
      await ctx.reply(chunk);
    }
  }
}


// Kirim foto ke Telegram
async function sendPhoto(ctx, photoPath, caption = '') {
  try {
    if (!fs.existsSync(photoPath)) {
      await ctx.reply('❌ File foto tidak ditemukan: ' + photoPath);
      return;
    }
    await ctx.replyWithPhoto({ source: photoPath }, { caption });
  } catch (err) {
    log('Gagal kirim foto: ' + err.message);
    await ctx.reply('❌ Gagal kirim foto: ' + err.message);
  }
}

function isGroupChat(ctx) {
  return ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
}

function loadCommunityTopics() {
  try {
    return publisher.loadTopics();
  } catch {
    return null;
  }
}

function rememberPrivateChat(ctx) {
  try {
    if (!ctx.chat || ctx.chat.type !== 'private') return;
    const file = path.join(__dirname, '..', 'memory', 'autonomy', 'telegram-chats.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let ids = [];
    try { ids = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (!Array.isArray(ids)) ids = [];
    const id = String(ctx.chat.id);
    if (!ids.includes(id)) {
      ids.push(id);
      fs.writeFileSync(file, JSON.stringify(ids.slice(-10), null, 2));
    }
  } catch {}
}

// ─── Middleware: log semua pesan ──────────────────────────────────
bot.use(async (ctx, next) => {
  const user = ctx.from;
  const text = ctx.message?.text || ctx.message?.caption || '';
  rememberPrivateChat(ctx);
  if (text) log(`[${user?.username || user?.first_name}] ${text.slice(0, 60)}`);

  if (isGroupChat(ctx) && ctx.message && !ctx.message.new_chat_members && !ctx.callbackQuery) {
    const topics = loadCommunityTopics();
    if (!topics || !publisher.isCommunityResponseAllowed(ctx, topics, COMMUNITY_RESPONSE_TOPICS)) {
      log('skip update komunitas di topik yang tidak diizinkan');
      return;
    }
  }

  return next();
});

// ─── Auto-welcome anggota baru ────────────────────────────────────
bot.on('new_chat_members', async (ctx) => {
  const members = (ctx.message?.new_chat_members || []).filter((member) => !member.is_bot);
  if (!members.length) return;
  const topics = loadCommunityTopics();
  if (!topics) {
    log('Auto-welcome dilewati: telegram_topics.json belum tersedia.');
    return;
  }
  for (const member of members) {
    try {
      await publisher.publish('kenalan', publisher.buildWelcomeMessage(member, topics), {
        html: true,
        topics,
      });
    } catch (err) {
      log(`Auto-welcome gagal untuk ${member.username || member.id}: ${err.message}`);
    }
  }
});

// ─── Command: /start ──────────────────────────────────────────────
bot.start(async (ctx) => {
  const name = ctx.from?.first_name || 'bro';
  await ctx.reply(
    `Halo ${name}! 👋\n\nGue *${AGENT_NAME}*, AI agent lo.\n\n` +
    `Yang bisa gue lakuin:\n` +
    `• Chat santai\n` +
    `• Browsing info terbaru\n` +
    `• Buatin script/kode\n` +
    `• Fix bug\n` +
    `• Riset & analisis\n\n` +
    `Ketik /help buat info lebih lanjut.\n\nMau ngapain hari ini?`,
    { parse_mode: 'Markdown' }
  );
});

// ─── Command: /help ───────────────────────────────────────────────
bot.help(async (ctx) => {
  await ctx.reply(
    `*📖 Cara Pakai ${AGENT_NAME}*\n\n` +
    `*Chat biasa*\n` +
    `Langsung ketik apa aja, gue jawab.\n\n` +
    `*Browsing*\n` +
    `_"browsing harga bitcoin sekarang"_\n\n` +
    `*Buat kode*\n` +
    `_"buatkan script rename file"_\n\n` +
    `*Fix bug*\n` +
    `_"fix: TypeError cannot read..."_\n\n` +
    `*Commands*\n` +
    `/start — Mulai\n` +
    `/help  — Bantuan\n` +
    `/status — Status agent\n` +
    `/clear — Reset percakapan\n` +
    `/mode coding|trading — Ganti mode agent\n` +
    `/trading on|off — Mode Trading MT5\n` +
    `/trading setup — Install EA/panel MT5\n` +
    `/trading mode analysis|live confirm — Ubah eksekusi`,
    { parse_mode: 'Markdown' }
  );
});

// ─── Command: /mode ──────────────────────────────────────────────
bot.command('mode', async (ctx) => {
  const action = String(ctx.payload || '').trim().toLowerCase();
  try {
    const extension = require('../extensions/trading_agent');
    const chatId = String(ctx.chat.id);
    if (action === 'trading') {
      extension.mode.enable({ chatId });
      await ctx.reply('Mode TRADING aktif untuk chat ini. Tools MT5 dan SKILL.md dimuat.');
      return;
    }
    if (action === 'coding') {
      extension.mode.disable({ chatId });
      await ctx.reply('Mode CODING aktif. Tool dan prompt trading dilepas dari chat ini.');
      return;
    }
    await ctx.reply('Pakai /mode coding atau /mode trading.');
  } catch (err) {
    await ctx.reply(`Mode error: ${err.message}`);
  }
});

// ─── Command: /trading ────────────────────────────────────────────
bot.command('trading', async (ctx) => {
  try {
    const result = await require('../extensions/trading_agent').command.handle(ctx.payload || 'status', { chatId: String(ctx.chat.id) });
    await ctx.reply(result.message, { parse_mode: 'Markdown' });
  } catch (err) {
    await ctx.reply(`Trading error: ${err.message}`);
  }
});

// ─── Command: /status ─────────────────────────────────────────────
bot.command('status', async (ctx) => {
  try {
    const mind    = require('../core/babu_mind');
    const profile = mind.getUserProfile ? mind.getUserProfile() : {};
    const memType = require('../core/babu_sadar').getMemoryType();
    const provider = process.env.AI_PROVIDER || 'nvidia';

    await ctx.reply(
      `*📊 Status ${AGENT_NAME}*\n\n` +
      `• Provider : ${provider}\n` +
      `• Memory   : ${memType}\n` +
      `• User     : ${profile.name || 'belum di-set'}\n` +
      `• Gateway  : Telegram ✅`,
      { parse_mode: 'Markdown' }
    );
  } catch {
    await ctx.reply(`Status: online ✅\nProvider: ${process.env.AI_PROVIDER || 'nvidia'}`);
  }
});

// ─── Command: /clear ──────────────────────────────────────────────
bot.command('clear', async (ctx) => {
  try {
    // Reset short term memory untuk user ini
    await ctx.reply('✅ Percakapan direset. Mulai fresh!');
  } catch {
    await ctx.reply('✅ Reset done!');
  }
});


// Filter output internal yang tidak perlu ditampilkan ke user
function cleanOutput(text) {
  if (!text) return text;
  if (
    /^(STATUS:|ISSUES:|SUMMARY:|Review Kode|STATUS: PASS|STATUS: FAIL)/m.test(text)
  ) {
    const expMatch = text.match(/EXPLANATION[:\s]+([\s\S]+)/i);
    if (expMatch) return expMatch[1].trim();
    return null;
  }
  return text
    .replace(/^#{1,4}\s+.+$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ─── Handle pesan biasa ───────────────────────────────────────────
bot.on('text', async (ctx) => {
  const input    = ctx.message.text.trim();
  const username = ctx.from?.username || ctx.from?.first_name || 'user';

  if (!input) return;

  let live = null;
  let typingInterval = null;

  if (LIVE_STREAM_ENABLED) {
    try {
      live = new TelegramLiveStream({
        telegram: ctx.telegram,
        chatId: ctx.chat.id,
        replyToMessageId: ctx.message.message_id,
        throttleMs: LIVE_STREAM_INTERVAL_MS,
        maxChars: LIVE_STREAM_MAX_CHARS,
        logger: console,
      });
      await live.start();
    } catch (err) {
      log(`Live stream gagal start: ${err.message}`);
      live = null;
    }
  }

  if (!live) {
    await ctx.sendChatAction('typing').catch(() => {});
    typingInterval = setInterval(() => {
      ctx.sendChatAction('typing').catch(() => {});
    }, 4000);
  }

  try {
    const chatId = String(ctx.chat.id);
    const tradingExtension = require('../extensions/trading_agent');
    const tradingActive = tradingExtension.isLoaded() && tradingExtension.mode.isEnabled({ chatId });
    const result = await orchestrator.run(input, {
      username,
      chatId,
      ...(tradingActive ? {
        tradingMode: true,
        profile: 'trading',
        toolsets: tradingExtension.mode.toolsetsFor({ chatId, tradingMode: true }),
      } : {}),
      stream: Boolean(live),
      ...(live ? {
        onEvent: (event) => {
          try { live.handleEvent(event); } catch {}
        },
        onToken: (token) => {
          try { live.onToken(token); } catch {}
        },
      } : {}),
    });

    if (typingInterval) clearInterval(typingInterval);

    if (!result.success) {
      const text = result.clarification
        ? `❓ ${result.clarification}`
        : `⚠️ ${result.error || 'Ada error, coba lagi ya'}`;
      if (live) await live.finish({ text, success: false }).catch((err) => log(`Live stream gagal final: ${err.message}`));
      else await sendMessage(ctx, text);
      return;
    }

    const output     = result.output || '';

    // Kirim foto kalau ada
    const photoMatch = output.match(/Foto tersimpan di:\s*(.+\.jpg)/);
    if (photoMatch) {
      if (live) await live.finish({ text: '✅ Foto siap dikirim.', success: true }).catch((err) => log(`Live stream gagal final: ${err.message}`));
      await sendPhoto(ctx, photoMatch[1].trim(), 'Foto dari Exelyn Babu');
      return;
    }

    const savedFiles = result.savedFiles || [];
    const clean = output.trim() ? cleanOutput(output) : '';
    const finalParts = [];
    if (clean) finalParts.push(clean);
    if (savedFiles.length > 0 && !(clean && /File tersimpan/i.test(clean))) {
      finalParts.push(`✅ Done! File tersimpan:\n${savedFiles.map(f => `• \`${f}\``).join('\n')}`);
    }
    if (!finalParts.length) finalParts.push('✅ Selesai!');

    const finalText = finalParts.join('\n\n');
    if (live) await live.finish({ text: finalText, success: true }).catch((err) => log(`Live stream gagal final: ${err.message}`));
    else await sendMessage(ctx, finalText);

  } catch (err) {
    if (typingInterval) clearInterval(typingInterval);
    log(`Error: ${err.message}`);
    const text = `😅 Ada error: ${err.message.slice(0, 100)}`;
    if (live) await live.finish({ text, success: false }).catch(() => {});
    else await ctx.reply(text);
  }
});

// ─── Remote approval ──────────────────────────────────────────────
const remoteApprovals = require('../agent/remote_approval');
const sentApprovals = new Set();

function approvalChats() {
  const ids = new Set();
  for (const value of String(process.env.TELEGRAM_CHAT_ID || '').split(',')) {
    if (value.trim()) ids.add(value.trim());
  }
  try {
    const file = path.join(__dirname, '..', 'memory', 'autonomy', 'telegram-chats.json');
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(stored)) for (const id of stored) ids.add(String(id));
  } catch {}
  return Array.from(ids);
}

async function pollApprovals() {
  if (!remoteApprovals.enabled()) return;
  const chats = approvalChats();
  if (!chats.length) return;
  for (const record of remoteApprovals.pending()) {
    if (sentApprovals.has(record.id)) continue;
    const text = remoteApprovals.format(record);
    for (const chatId of chats) {
      try {
        await bot.telegram.sendMessage(chatId, text, {
          reply_markup: {
            inline_keyboard: [[
              { text: 'Approve', callback_data: `approval:${record.id}:approve` },
              { text: 'Always', callback_data: `approval:${record.id}:always` },
              { text: 'Reject', callback_data: `approval:${record.id}:reject` },
            ]],
          },
        });
      } catch (err) {
        log(`Gagal kirim approval: ${err.message}`);
      }
    }
    sentApprovals.add(record.id);
  }
}

bot.action(/^approval:(.+):(approve|always|reject)$/, async (ctx) => {
  const [, id, action] = ctx.match;
  const result = remoteApprovals.resolve(id, action === 'reject' ? 'reject' : 'approve', {
    always: action === 'always',
    by: 'telegram',
  });
  await ctx.answerCbQuery(result.ok ? 'Tersimpan' : result.error).catch(() => {});
  if (result.ok) {
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    await ctx.reply(`✅ Approval ${id}: ${result.approval.status}`).catch(() => {});
  }
});

// ─── Handle foto / dokumen ────────────────────────────────────────
bot.on('document', async (ctx) => {
  await ctx.reply('📎 Kirim file teks/kode via pesan biasa ya, belum support upload file.');
});

// ─── Error handler ────────────────────────────────────────────────
bot.catch((err, ctx) => {
  log(`Bot error: ${err.message}`);
  ctx.reply('😅 Ada error internal, coba lagi.').catch(() => {});
});

// ─── Launch ───────────────────────────────────────────────────────
async function start() {
  try {
    await bot.launch();
    setInterval(() => { pollApprovals().catch(() => {}); }, 2000);
    const botInfo = bot.botInfo;
    console.log(`${c.green}✅ Telegram Gateway aktif!${c.reset}`);
    console.log(`${c.cyan}   Bot: @${botInfo?.username}${c.reset}`);
    console.log(`${c.dim}   Tekan Ctrl+C untuk stop${c.reset}`);
  } catch (err) {
    console.error(`${c.red}❌ Gagal start: ${err.message}${c.reset}`);
    process.exit(1);
  }
}

// Graceful shutdown
process.once('SIGINT',  () => { bot.stop('SIGINT');  console.log('\n[telegram] Stopped.'); });
process.once('SIGTERM', () => { bot.stop('SIGTERM'); console.log('\n[telegram] Stopped.'); });

start();
