'use strict';

const crypto = require('crypto');

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = Math.max(20, Number(process.env.EXELYN_PROMPT_CACHE_ENTRIES) || 240);

const store = new Map();
const stats = {
  hits: 0,
  misses: 0,
  sets: 0,
  evictions: 0,
  savedChars: 0,
  cachedTokens: 0,
};

function enabled() {
  return process.env.EXELYN_PROMPT_CACHE !== '0';
}

function ttlMs() {
  return Math.max(1000, Number(process.env.EXELYN_PROMPT_CACHE_TTL_MS) || DEFAULT_TTL_MS);
}

function stable(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function key(namespace, provider, model, payload) {
  return crypto.createHash('sha256')
    .update(`${namespace}\n${provider}\n${model}\n${stable(payload)}`)
    .digest('hex');
}

function eligible(options = {}) {
  if (!enabled() || options.cache === false) return false;
  if (Array.isArray(options.tools) && options.tools.length && options.cacheTools !== true) return false;
  const temperature = options.temperature == null ? 0.2 : Number(options.temperature);
  return !Number.isFinite(temperature) || temperature <= 0.35;
}

function clone(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function prune() {
  const now = Date.now();
  for (const [id, entry] of store) {
    if (entry.expiresAt <= now) {
      store.delete(id);
      stats.evictions += 1;
    }
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    store.delete(oldest);
    stats.evictions += 1;
  }
}

function get(namespace, provider, model, payload, options = {}) {
  if (!eligible(options)) {
    stats.misses += 1;
    return null;
  }
  prune();
  const id = key(namespace, provider, model, payload);
  const entry = store.get(id);
  if (!entry) {
    stats.misses += 1;
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    store.delete(id);
    stats.evictions += 1;
    stats.misses += 1;
    return null;
  }
  entry.hits += 1;
  stats.hits += 1;
  stats.savedChars += Number(entry.chars) || 0;
  stats.cachedTokens += Number(entry.tokens) || 0;
  return clone(entry.value);
}

function set(namespace, provider, model, payload, value, options = {}) {
  if (!eligible(options) || value == null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const tokens = Number(options.usage?.prompt_tokens_details?.cached_tokens || options.usage?.cached_tokens || 0) || 0;
  const id = key(namespace, provider, model, payload);
  store.set(id, {
    value: clone(value),
    chars: text.length,
    tokens,
    hits: 0,
    createdAt: Date.now(),
    expiresAt: Date.now() + ttlMs(),
  });
  stats.sets += 1;
  prune();
  return id;
}

function clear() {
  const size = store.size;
  store.clear();
  return { ok: true, cleared: size };
}

function info() {
  prune();
  return {
    enabled: enabled(),
    entries: store.size,
    maxEntries: MAX_ENTRIES,
    ttlMs: ttlMs(),
    ...stats,
    hitRate: stats.hits + stats.misses ? Number((stats.hits / (stats.hits + stats.misses)).toFixed(3)) : 0,
  };
}

module.exports = { enabled, eligible, key, get, set, clear, info, stable };
