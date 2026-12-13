'use strict';

const https = require('https');
const http = require('http');

function post(url, payload) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const body = JSON.stringify(payload);
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: target.hostname,
      port: target.port || undefined,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('channel timeout')));
    req.write(body);
    req.end();
  });
}

function webhook(channel) {
  const key = String(channel || '').toLowerCase();
  if (key === 'discord') return process.env.DISCORD_WEBHOOK_URL || '';
  if (key === 'slack') return process.env.SLACK_WEBHOOK_URL || '';
  if (key === 'telegram') return process.env.TELEGRAM_WEBHOOK_URL || '';
  return process.env.EXELYN_CHANNEL_WEBHOOK_URL || '';
}

async function send(channel, text) {
  const url = webhook(channel);
  if (!url) throw new Error(`Webhook ${channel} not yet in-set.`);
  const key = String(channel || '').toLowerCase();
  const payload = key === 'slack'
    ? { text: String(text || '') }
    : { content: String(text || ''), text: String(text || '') };
  const result = await post(url, payload);
  if (result.status < 200 || result.status >= 300) throw new Error(`channel HTTP ${result.status}: ${result.body.slice(0, 200)}`);
  return `Terkirim to ${key} (${result.status})`;
}

function parseIncoming(channel, payload = {}) {
  const key = String(channel || '').toLowerCase();
  if (key === 'slack') {
    const event = payload.event || payload;
    return { channel: key, user: event.user || '', text: String(event.text || '').trim(), thread: event.thread_ts || '' };
  }
  if (key === 'discord') {
    return { channel: key, user: payload.author?.username || payload.user?.username || '', text: String(payload.content || payload.text || '').trim(), thread: payload.channel_id || '' };
  }
  if (key === 'telegram') {
    const message = payload.message || payload.edited_message || payload;
    return { channel: key, user: message.from?.username || message.from?.first_name || '', text: String(message.text || payload.text || '').trim(), thread: String(message.chat?.id || '') };
  }
  return { channel: key, user: payload.user || '', text: String(payload.text || payload.message || '').trim(), thread: '' };
}

module.exports = { send, parseIncoming, webhook };
