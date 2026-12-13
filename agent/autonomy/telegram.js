'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const store = require('./store');

const ROOT = path.resolve(__dirname, '../..');
const ENV_FILE = process.env.EXELYN_ENV_FILE
  ? path.resolve(process.env.EXELYN_ENV_FILE)
  : path.join(ROOT, '.env');

function readEnvFile() {
  const values = {};
  try {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
      const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
      if (match) values[match[1].trim()] = match[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch {}
  return values;
}

function env(name) {
  return process.env[name] || readEnvFile()[name] || '';
}

function token() {
  return env('TELEGRAM_BOT_TOKEN');
}

function chatIds(config = {}) {
  let remembered = [];
  try {
    remembered = store.readJson('telegram-chats.json', []);
  } catch {}
  const values = [
    ...(Array.isArray(config.chatIds) ? config.chatIds : []),
    ...(Array.isArray(remembered) ? remembered : []),
    env('TELEGRAM_CHAT_ID'),
    env('TELEGRAM_OWNER_CHAT_ID'),
    ...String(env('TELEGRAM_ALLOWED_CHAT_IDS') || '').split(','),
  ];
  return Array.from(new Set(values.map((item) => String(item).trim()).filter(Boolean)));
}

function gatewayRunning() {
  try {
    const pid = parseInt(fs.readFileSync(path.join(ROOT, 'logs', 'telegram.pid'), 'utf8').trim(), 10);
    if (!pid) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function request(method, payload = {}, timeoutMs = 10000) {
  const botToken = token();
  if (!botToken) return Promise.resolve({ ok: false, error: 'TELEGRAM_BOT_TOKEN is not set.' });
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${botToken}/${method}`,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed.ok ? { ok: true, result: parsed.result } : { ok: false, error: parsed.description || `HTTP ${res.statusCode}` });
        } catch {
          resolve({ ok: false, error: `HTTP ${res.statusCode}` });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.write(body);
    req.end();
  });
}

function multipartBody(fields, file) {
  const boundary = `----Exelyn${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value == null || value === '') continue;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  chunks.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`
  ));
  chunks.push(file.data);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { boundary, body: Buffer.concat(chunks) };
}

function requestMultipart(method, fields, file, timeoutMs = 30000) {
  const botToken = token();
  if (!botToken) return Promise.resolve({ ok: false, error: 'TELEGRAM_BOT_TOKEN is not set.' });
  const { boundary, body } = multipartBody(fields, file);
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${botToken}/${method}`,
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed.ok ? { ok: true, result: parsed.result } : { ok: false, error: parsed.description || `HTTP ${res.statusCode}` });
        } catch {
          resolve({ ok: false, error: `HTTP ${res.statusCode}` });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.write(body);
    req.end();
  });
}

async function detect(options = {}) {
  const botToken = token();
  const config = options.config || {};
  const ids = chatIds(config.telegram || {});
  const running = gatewayRunning();
  if (!botToken) {
    return { configured: false, running, chatIds: ids, botUsername: '', reason: 'Telegram token is not configured' };
  }
  let botUsername = '';
  if (options.validate !== false) {
    const me = await request('getMe', {}, 8000);
    if (!me.ok) return { configured: false, running, chatIds: ids, botUsername: '', reason: me.error };
    botUsername = me.result?.username || '';
  }
  let discovered = ids;
  if (!discovered.length && !running && options.discover !== false) {
    const updates = await request('getUpdates', { limit: 20, timeout: 0 }, 8000);
    if (updates.ok && Array.isArray(updates.result)) {
      for (const update of updates.result.slice().reverse()) {
        const id = update.message?.chat?.id || update.edited_message?.chat?.id;
        if (id) {
          discovered = [String(id)];
          break;
        }
      }
    }
  }
  return {
    configured: Boolean(botToken && discovered.length),
    token: true,
    running,
    chatIds: discovered,
    botUsername,
    reason: discovered.length ? '' : 'chat ID not detected; send a message to the bot or set TELEGRAM_CHAT_ID',
  };
}

function chunks(text, size = 3800) {
  const result = [];
  let rest = String(text || '');
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size / 2) cut = size;
    result.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n+/, '');
  }
  if (rest) result.push(rest);
  return result;
}

async function sendText(text, config = {}) {
  const info = await detect({ config, validate: false, discover: true });
  if (!info.token) return { ok: false, error: info.reason };
  const ids = chatIds(config.telegram || {});
  const targets = ids.length ? ids : info.chatIds;
  if (!targets.length) return { ok: false, error: info.reason || 'chat ID is not available' };
  if (!ids.length && targets.length) {
    try { store.updateConfig({ telegram: { chatIds: targets } }); } catch {}
  }
  const results = [];
  for (const chatId of targets) {
    for (const chunk of chunks(text)) {
      const result = await request('sendMessage', { chat_id: chatId, text: chunk, disable_web_page_preview: true });
      results.push({ chatId, ...result });
    }
  }
  return { ok: results.every((item) => item.ok), results };
}

async function sendPhoto(filePath, options = {}) {
  const file = path.resolve(String(filePath || ''));
  if (!fs.existsSync(file)) return { ok: false, error: `File foto not found: ${file}` };
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size === 0) return { ok: false, error: `Empty photo file: ${file}` };
  const info = await detect({ config: options.config || {}, validate: false, discover: true });
  if (!info.token) return { ok: false, error: info.reason };
  const ids = options.chatId ? [String(options.chatId)] : chatIds((options.config || {}).telegram || {});
  const targets = ids.length ? ids : info.chatIds;
  if (!targets.length) return { ok: false, error: info.reason || 'chat ID is not available' };
  if (!ids.length && targets.length) {
    try { store.updateConfig({ telegram: { chatIds: targets } }); } catch {}
  }
  const ext = path.extname(file).toLowerCase();
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const payload = { field: 'photo', name: path.basename(file), type, data: fs.readFileSync(file) };
  const caption = String(options.caption || '').slice(0, 1024);
  const results = [];
  for (const chatId of targets) {
    const result = await requestMultipart('sendPhoto', { chat_id: chatId, caption }, payload);
    results.push({ chatId, ...result });
  }
  return { ok: results.every((item) => item.ok), results };
}

async function sendReport(report, options = {}) {
  const text = options.text || require('./reports').render(report);
  return sendText(text, options.config || {});
}

async function sendTest(config = {}) {
  return sendText('EXELYN BABU · test report\nAutonomy Telegram channel active.', config);
}

module.exports = { detect, sendText, sendPhoto, sendReport, sendTest, chatIds, token, request, chunks, gatewayRunning };
