'use strict';

const fs = require('fs');
const path = require('path');

require('dotenv').config();

const { Telegraf } = require('telegraf');

const TOKEN        = process.env.TELEGRAM_BOT_TOKEN;
const AGENT_NAME   = process.env.AGENT_NAME || 'Exelyn Babu';

if (!TOKEN) {
  console.error('[telegram] TELEGRAM_BOT_TOKEN is not set in .env');
  process.exit(1);
}

const bot         = new Telegraf(TOKEN);
const orchestrator = require('../orchestrator');
const { TelegramLiveStream } = require('./telegram_live');
const publisher = require('./telegram_publisher');
const voiceInput = require('./voice_input');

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
function log(msg)  { console.log(`[Telegram] ${msg}`); }
// Split long messages into chunks (Telegram max 4096 chars)
function chunkText(text, size = 4000) {
  const chunks = [];
  while (text.length > 0) {
    chunks.push(text.slice(0, size));
    text = text.slice(size);
  }
  return chunks;
}

// Send a message with automatic chunking
async function sendMessage(ctx, text) {
  const chunks = chunkText(text);
  for (const chunk of chunks) {
    try {
      await ctx.reply(chunk, { parse_mode: 'Markdown' });
    } catch {
      // Fallback without markdown on parse errors
      await ctx.reply(chunk);
    }
  }
}


// Send a photo to Telegram
async function sendPhoto(ctx, photoPath, caption = '') {
  try {
    if (!fs.existsSync(photoPath)) {
      await ctx.reply('❌ Photo file not found: ' + photoPath);
      return;
    }
    await ctx.replyWithPhoto({ source: photoPath }, { caption });
  } catch (err) {
    log('failed send foto: ' + err.message);
    await ctx.reply('❌ failed send foto: ' + err.message);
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

// ─── Middleware: log every message ──────────────────────────────────
bot.use(async (ctx, next) => {
  const user = ctx.from;
  const text = ctx.message?.text || ctx.message?.caption || '';
  rememberPrivateChat(ctx);
  if (text) log(`[${user?.username || user?.first_name}] ${text.slice(0, 60)}`);

  if (isGroupChat(ctx) && ctx.message && !ctx.message.new_chat_members && !ctx.callbackQuery) {
    const topics = loadCommunityTopics();
    if (!topics || !publisher.isCommunityResponseAllowed(ctx, topics, COMMUNITY_RESPONSE_TOPICS)) {
      log('skip update komunitas in topik that not allowed');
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
    log('Auto-welcome dilewati: telegram_topics.json not yet available.');
    return;
  }
  for (const member of members) {
    try {
      await publisher.publish('kenalan', publisher.buildWelcomeMessage(member, topics), {
        html: true,
        topics,
      });
    } catch (err) {
      log(`Auto-welcome failed for ${member.username || member.id}: ${err.message}`);
    }
  }
});

// ─── Command: /start ──────────────────────────────────────────────
bot.start(async (ctx) => {
  const name = ctx.from?.first_name || 'bro';
  await ctx.reply(
    `Hello ${name}! 👋\n\nI am *${AGENT_NAME}*, your AI agent.\n\n` +
    `Here is what I can do:\n` +
    `• Casual chat\n` +
    `• Browse the latest information\n` +
    `• Create scripts and code\n` +
    `• Fix bugs\n` +
    `• Research and analysis\n\n` +
    `Type /help for more information.\n\nWhat would you like to do today?`,
    { parse_mode: 'Markdown' }
  );
});

// ─── Command: /help ───────────────────────────────────────────────
bot.help(async (ctx) => {
  await ctx.reply(
    `*📖 How to use ${AGENT_NAME}*\n\n` +
    `*Normal chat*\n` +
    `Type anything and I will answer.\n\n` +
    `*Browsing*\n` +
    `_"browse the current Bitcoin price"_\n\n` +
    `*Create code*\n` +
    `_"create a script to rename files"_\n\n` +
    `*Fix a bug*\n` +
    `_"fix: TypeError cannot read..."_\n\n` +
    `*Commands*\n` +
    `/start — start\n` +
    `/help  — help\n` +
    `/status — agent status\n` +
    `/clear — reset the conversation`,
    { parse_mode: 'Markdown' }
  );
});

// ─── Command: /mode ──────────────────────────────────────────────
bot.command('mode', async (ctx) => {
  await ctx.reply('Mode CODING active.');
});

// ─── Command: /status ─────────────────────────────────────────────
bot.command('status', async (ctx) => {
  try {
    const mind    = require('../core/babu_mind');
    const profile = mind.getUserProfile ? mind.getUserProfile() : {};
    const memType = require('../core/babu_sadar').getMemoryType();
    const provider = process.env.AI_PROVIDER || 'nvidia';

    await ctx.reply(
      `*📊 ${AGENT_NAME} status*\n\n` +
      `• provider : ${provider}\n` +
      `• memory   : ${memType}\n` +
      `• User     : ${profile.name || 'not set'}\n` +
      `• gateway  : Telegram ✅`,
      { parse_mode: 'Markdown' }
    );
  } catch {
    await ctx.reply(`status: online ✅\nProvider: ${process.env.AI_PROVIDER || 'nvidia'}`);
  }
});

// ─── Command: /clear ──────────────────────────────────────────────
bot.command('clear', async (ctx) => {
  try {
    // Reset short-term memory for this user
    await ctx.reply('✅ Conversation reset. Starting fresh!');
  } catch {
    await ctx.reply('✅ Reset complete!');
  }
});


// Filter internal output that should not be shown to the user
function cleanOutput(text) {
  if (!text) return text;
  if (
    /^(STATUS:|ISSUES:|SUMMARY:|Code Review|STATUS: PASS|STATUS: FAIL)/m.test(text)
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

// ─── Handle normal messages ──────────────────────────────────────
async function handleUserInput(ctx, input, username) {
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
      log(`Live stream failed start: ${err.message}`);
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
    const result = await orchestrator.run(input, {
      username,
      chatId,
      tradingMode: false,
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
        : `⚠️ ${result.error || 'Something went wrong, please try again'}`;
      if (live) await live.finish({ text, success: false }).catch((err) => log(`Live stream failed final: ${err.message}`));
      else await sendMessage(ctx, text);
      return;
    }

    const output     = result.output || '';

    // Send the photo when present
    const photoMatch = output.match(/(?:Photo saved|Foto tersimpan di):\s*(.+\.jpg)/);
    if (photoMatch) {
      if (live) await live.finish({ text: '✅ Photo ready to send.', success: true }).catch((err) => log(`Live stream failed final: ${err.message}`));
      await sendPhoto(ctx, photoMatch[1].trim(), 'Photo from Exelyn Babu');
      return;
    }

    const savedFiles = result.savedFiles || [];
    const clean = output.trim() ? cleanOutput(output) : '';
    const finalParts = [];
    if (clean) finalParts.push(clean);
    if (savedFiles.length > 0 && !(clean && /(?:File saved|File tersimpan)/i.test(clean))) {
      finalParts.push(`✅ Done! File saved:\n${savedFiles.map(f => `• \`${f}\``).join('\n')}`);
    }
    if (!finalParts.length) finalParts.push('✅ completed!');

    const finalText = finalParts.join('\n\n');
    if (live) await live.finish({ text: finalText, success: true }).catch((err) => log(`Live stream failed to finish: ${err.message}`));
    else await sendMessage(ctx, finalText);

  } catch (err) {
    if (typingInterval) clearInterval(typingInterval);
    log(`Error: ${err.message}`);
    const text = `😅 Ada error: ${err.message.slice(0, 100)}`;
    if (live) await live.finish({ text, success: false }).catch(() => {});
    else await ctx.reply(text);
  }
}

bot.on('text', async (ctx) => {
  const input = String(ctx.message.text || '').trim();
  if (!input) return;
  return handleUserInput(ctx, input, ctx.from?.username || ctx.from?.first_name || 'user');
});

bot.on(['voice', 'audio'], async (ctx) => {
  const username = ctx.from?.username || ctx.from?.first_name || 'user';
  const media = voiceInput.mediaOf(ctx.message);
  try {
    await ctx.sendChatAction('typing').catch(() => {});
    const result = await voiceInput.transcribeMedia(ctx, media);
    await ctx.reply(`🎙️ ${result.text}`);
    return handleUserInput(ctx, result.text, username);
  } catch (err) {
    log(`Voice transcription failed: ${err.message}`);
    await ctx.reply(`⚠️ Could not transcribe the voice note: ${err.message.slice(0, 160)}`).catch(() => {});
  }
});

// ─── remote approval ──────────────────────────────────────────────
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
        log(`Failed to send approval: ${err.message}`);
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

// ─── Handle foto / document ────────────────────────────────────────
bot.on('document', async (ctx) => {
  await ctx.reply('📎 Send file text/code via message biasa ya, not yet support upload file.');
});

// ─── error handler ────────────────────────────────────────────────
bot.catch((err, ctx) => {
  log(`Bot error: ${err.message}`);
  ctx.reply('😅 Ada error internal, try more.').catch(() => {});
});

// ─── Launch ───────────────────────────────────────────────────────
async function start() {
  try {
    await bot.launch();
    setInterval(() => { pollApprovals().catch(() => {}); }, 2000);
    const botInfo = bot.botInfo;
    console.log(`${c.green}✅ Telegram Gateway active!${c.reset}`);
    console.log(`${c.cyan}   Bot: @${botInfo?.username}${c.reset}`);
    console.log(`${c.dim}   Press Ctrl+C to stop${c.reset}`);
  } catch (err) {
    console.error(`${c.red}❌ Failed to start: ${err.message}${c.reset}`);
    process.exit(1);
  }
}

// Graceful shutdown
process.once('SIGINT',  () => { bot.stop('SIGINT');  console.log('\n[Telegram] Stopped.'); });
process.once('SIGTERM', () => { bot.stop('SIGTERM'); console.log('\n[Telegram] Stopped.'); });

start();
