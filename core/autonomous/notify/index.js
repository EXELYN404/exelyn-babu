'use strict';

const { state } = require('../config');
const web = require('./web');
const linux = require('./linux');
const macos = require('./macos');
const windows = require('./windows');
const android = require('./android');

const ADAPTERS = { linux, macos, windows, android, web };

function order() {
  if (state.notifyMode && ADAPTERS[state.notifyMode]) return [ADAPTERS[state.notifyMode], web];
  if (state.platform === 'android') return [android, web];
  if (state.platform === 'windows') return [windows, web];
  if (state.platform === 'macos') return [macos, web];
  return [linux, web];
}

async function send(message, callback) {
  const payload = {
    title: message.title || 'EXELYN',
    body: String(message.body || ''),
    urgency: message.urgency || 'LOW',
    actions: Array.isArray(message.actions) ? message.actions : [],
    reply: message.reply !== false,
    id: message.id || `n_${Date.now()}`,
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
      if (result.ok && adapter.id !== 'web') break;
    } catch (err) {
      results.push({ adapter: adapter.id, ok: false, error: err.message });
    }
  }
  return { ok: results.some((item) => item.ok), results };
}

function setBroadcaster(fn) {
  web.setBroadcaster(fn);
}

function channels() {
  return {
    LOW: { name: 'exelyn-low', importance: 'low', sound: false },
    MEDIUM: { name: 'exelyn-medium', importance: 'default', sound: true },
    HIGH: { name: 'exelyn-high', importance: 'high', sound: true, headsUp: true },
  };
}

module.exports = { send, setBroadcaster, channels, adapters: ADAPTERS };
