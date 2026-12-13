'use strict';

const fs = require('fs');
const path = require('path');

require('dotenv').config();

const {
  TOPIC_DEFINITIONS,
  loadTopics,
  saveTopics,
  apiCall,
  escapeHtml,
} = require('../gateway/telegram_publisher');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_TOPICS_FILE = path.join(ROOT, 'telegram_topics.json');
const DEFAULT_CHAT = process.env.TELEGRAM_GROUP_ID || process.env.TELEGRAM_CHAT_ID || '@exelynagentcommunity';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildGuide() {
  const topics = TOPIC_DEFINITIONS
    .filter((topic) => topic.key !== 'log_admin')
    .map((topic) => `• <b>${escapeHtml(topic.title)}</b> — ${escapeHtml(topic.description)}`)
    .join('\n');
  return [
    '👋 <b>Selamat datang di EXELYN AGENT COMMUNITY!</b>',
    '',
    'Introduce yourself in this topic so other members can get to know you:',
    '1. Name or nickname',
    '2. Interests: coding, research, automation, or infrastructure',
    '3. Experience or what you want to learn',
    '',
    '<b>Topik komunitas:</b>',
    topics,
    '',
    'The <b>📢 Releases &amp; Updates</b>, <b>📰 Articles &amp; Tutorials</b>, and <b>🛡️ Admin Log</b> topics are for admin posts only.',
    'Use the <b>❓ Q&amp;A</b> topic for technical questions.',
    'Use code carefully.',
  ].join('\n');
}

function isMissingTopicError(err) {
  return /topic.*not found|topic.*invalid|message thread not found|TOPIC_NOT_FOUND/i.test(String(err?.message || err));
}

function isNotModifiedError(err) {
  return /not modified|TOPIC_NOT_MODIFIED/i.test(String(err?.message || err));
}

function isAlreadyClosedError(err) {
  return /topic.*closed|already closed|TOPIC_CLOSED/i.test(String(err?.message || err));
}

function isMissingMessageError(err) {
  return /message.*not found|message_id_invalid|MESSAGE_ID_INVALID/i.test(String(err?.message || err));
}

async function ensurePinnedGuide(data, chatId, api, topicsFile) {
  const kenalan = data.kenalan;
  if (!kenalan || kenalan.message_thread_id == null) throw new Error('The introduction topic is not available.');
  if (!kenalan.welcome_message_id) {
    const message = await api('sendMessage', {
      chat_id: chatId,
      message_thread_id: Number(kenalan.message_thread_id),
      text: buildGuide(),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
    kenalan.welcome_message_id = message.message_id;
    saveTopics(data, topicsFile);
  }
  if (kenalan.pinned === true) return;
  try {
    await api('pinChatMessage', {
      chat_id: chatId,
      message_id: kenalan.welcome_message_id,
      disable_notification: true,
    });
    kenalan.pinned = true;
    saveTopics(data, topicsFile);
  } catch (err) {
    if (!isMissingMessageError(err)) throw err;
    kenalan.welcome_message_id = null;
    kenalan.pinned = false;
    saveTopics(data, topicsFile);
    return ensurePinnedGuide(data, chatId, api, topicsFile);
  }
}

async function bootstrap(options = {}) {
  const api = options.api || ((method, params) => apiCall(method, params, options));
  const chatId = options.chatId || DEFAULT_CHAT;
  const topicsFile = options.topicsFile || DEFAULT_TOPICS_FILE;

  if (!chatId) throw new Error('TELEGRAM_GROUP_ID is not set.');

  const me = await api('getMe', {});
  const chat = await api('getChat', { chat_id: chatId });
  if (!chat || chat.is_forum !== true) {
    throw new Error('Grup target bukan supergroup forum. Aktifkan Topics terlebih dahulu.');
  }
  const member = await api('getChatMember', { chat_id: chat.id, user_id: me.id });
  const isAdmin = member?.status === 'administrator' || member?.status === 'creator';
  if (!isAdmin) throw new Error('The bot must be a group administrator.');
  if (member?.status !== 'creator' && member?.can_manage_topics !== true) {
    throw new Error('Bot membutuhkan izin Manage Topics.');
  }
  if (member?.status !== 'creator' && member?.can_pin_messages !== true) {
    throw new Error('Bot membutuhkan izin Pin Messages.');
  }

  let data = {};
  if (fs.existsSync(topicsFile)) {
    try { data = loadTopics(topicsFile); } catch (err) {
      throw new Error(`telegram_topics.json is invalid: ${err.message}`, { cause: err });
    }
  }
  data.chat_id = String(chat.id);
  data.chat_username = chat.username ? `@${chat.username}` : (chat.title || '');
  data.is_forum = true;
  data.updated_at = new Date().toISOString();

  for (const definition of TOPIC_DEFINITIONS) {
    if (definition.key === 'general') {
      if (!data.general) {
        data.general = {
          key: 'general',
          title: definition.title,
          message_thread_id: 1,
          closed: false,
          builtin: true,
        };
        saveTopics(data, topicsFile);
      }
      continue;
    }

    let entry = data[definition.key];
    if (entry && entry.message_thread_id != null && entry.title !== definition.title) {
      try {
        await api('editForumTopic', {
          chat_id: chat.id,
          message_thread_id: Number(entry.message_thread_id),
          name: definition.title,
        });
        entry.title = definition.title;
        saveTopics(data, topicsFile);
      } catch (err) {
        if (isNotModifiedError(err)) {
          entry.title = definition.title;
          saveTopics(data, topicsFile);
        } else if (!isMissingTopicError(err)) {
          throw err;
        } else {
          entry = null;
        }
      }
    }

    if (!entry) {
      const created = await api('createForumTopic', { chat_id: chat.id, name: definition.title });
      entry = {
        key: definition.key,
        title: definition.title,
        message_thread_id: created.message_thread_id,
        closed: false,
        created_at: new Date().toISOString(),
      };
      data[definition.key] = entry;
      saveTopics(data, topicsFile);
      await sleep(options.topicDelayMs ?? 300);
    }

    if (definition.closed && entry.closed !== true) {
      try {
        await api('closeForumTopic', {
          chat_id: chat.id,
          message_thread_id: Number(entry.message_thread_id),
        });
        entry.closed = true;
        saveTopics(data, topicsFile);
      } catch (err) {
        if (!isAlreadyClosedError(err)) throw err;
        entry.closed = true;
        saveTopics(data, topicsFile);
      }
    }
  }

  await ensurePinnedGuide(data, chat.id, api, topicsFile);
  data.updated_at = new Date().toISOString();
  saveTopics(data, topicsFile);
  return data;
}

async function main() {
  const data = await bootstrap();
  const summary = Object.fromEntries(
    TOPIC_DEFINITIONS.map((topic) => [topic.key, data[topic.key]?.message_thread_id ?? null])
  );
  console.log(JSON.stringify({
    ok: true,
    chat_id: data.chat_id,
    chat_username: data.chat_username,
    topics: summary,
    welcome_message_id: data.kenalan?.welcome_message_id || null,
    pinned: data.kenalan?.pinned === true,
  }, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[telegram-bootstrap] ${err.message}`);
    process.exit(1);
  });
}

module.exports = { bootstrap, buildGuide, DEFAULT_TOPICS_FILE };
