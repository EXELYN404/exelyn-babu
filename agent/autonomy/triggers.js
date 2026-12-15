'use strict';

const crypto = require('crypto');

const listeners = new Map();
const recent = new Map();

function enabled() {
  return process.env.EXELYN_AUTONOMY !== '0';
}

function fingerprint(event = {}) {
  return crypto.createHash('sha1').update(JSON.stringify({
    type: event.type,
    workspace: event.workspace,
    key: event.key || event.mission || event.command || event.error || '',
  })).digest('hex');
}

function on(type, listener) {
  const key = String(type || '*');
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(listener);
  return () => listeners.get(key)?.delete(listener);
}

function emit(type, payload = {}) {
  if (!enabled()) return null;
  const event = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    type: String(type || 'event'),
    at: new Date().toISOString(),
    ...payload,
  };
  const key = fingerprint(event);
  const last = recent.get(key) || 0;
  if (Date.now() - last < Number(process.env.EXELYN_TRIGGER_DEDUPE_MS || 30000)) {
    return { ...event, duplicate: true };
  }
  recent.set(key, Date.now());
  for (const listener of listeners.get(event.type) || []) {
    try { listener(event); } catch {}
  }
  for (const listener of listeners.get('*') || []) {
    try { listener(event); } catch {}
  }
  return event;
}

function clear() {
  listeners.clear();
  recent.clear();
}

function status() {
  return {
    enabled: enabled(),
    types: Array.from(listeners.keys()),
    listeners: Array.from(listeners.values()).reduce((total, set) => total + set.size, 0),
    recent: recent.size,
  };
}

module.exports = { enabled, on, emit, clear, status, fingerprint };
