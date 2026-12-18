'use strict';

const fs = require('fs');
const web = require('./web');
const linux = require('./linux');
const macos = require('./macos');
const windows = require('./windows');
const android = require('./android');

const ADAPTERS = { android, linux, macos, windows, web };

function isTermux() {
  return Boolean(process.env.TERMUX_VERSION) || String(process.env.PREFIX || '').includes('com.termux');
}

function order() {
  const forced = String(process.env.EXELYN_EXEL_NOTIFY || '').toLowerCase();
  if (forced && ADAPTERS[forced]) return [ADAPTERS[forced], web];
  if (process.platform === 'win32') return [windows, web];
  if (process.platform === 'darwin') return [macos, web];
  if (isTermux() || fs.existsSync('/data/data/com.termux')) return [android, web];
  return [linux, web];
}

async function send(message, callback = {}) {
  const payload = {
    id: message.id || `n_${Date.now()}`,
    title: message.title || 'EXEL',
    body: String(message.body || '').slice(0, 400),
    urgency: message.urgency || 'MEDIUM',
    actions: Array.isArray(message.actions) ? message.actions.slice(0, 2) : [],
    reply: message.reply !== false,
    taskId: message.taskId || '',
    messageId: message.messageId || message.id || '',
  };
  const results = [];
  for (const adapter of order()) {
    try {
      if (!(await adapter.available())) {
        results.push({ adapter: adapter.id, ok: false, error: 'tidak tersedia' });
        continue;
      }
      const result = await adapter.send(payload, callback);
      results.push({ adapter: adapter.id, ...result });
    } catch (error) {
      results.push({ adapter: adapter.id, ok: false, error: error.message });
    }
  }
  return { ok: results.some((item) => item.ok), results };
}

function setBroadcaster(fn) {
  web.setBroadcaster(fn);
}

module.exports = { send, setBroadcaster, adapters: ADAPTERS };
