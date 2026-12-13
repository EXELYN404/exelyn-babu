'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const catalog = require('./catalog');
const registry = require('./registry');
const vault = require('./vault');
const { safeErrorMessage } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const FILE = process.env.EXELYN_PROVIDER_HEALTH_FILE || path.join(ROOT, 'memory', 'provider-health.json');
const PROVIDERS = registry.ids();
const KEY_NAMES = Object.fromEntries(registry.list().map((provider) => [provider.id, provider.keyEnv || null]));

function keyName(provider) {
  return KEY_NAMES[provider] || null;
}

function keyFor(provider) {
  const name = keyName(provider);
  if (!name) return process.env.OLLAMA_HOST || 'localhost';
  return vault.getKey(provider) || process.env[name] || '';
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 12);
}

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.providers) return { providers: {} };
    return parsed;
  } catch {
    return { providers: {} };
  }
}

function writeStore(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, `${JSON.stringify(store, null, 2)}\n`);
}

function save(provider, key, connected, error) {
  const store = readStore();
  store.providers[provider] = {
    connected: Boolean(connected),
    checkedAt: new Date().toISOString(),
    error: error ? safeErrorMessage(error).slice(0, 300) : null,
    fingerprint: fingerprint(key),
  };
  writeStore(store);
}

function status(provider, key = keyFor(provider)) {
  const name = keyName(provider);
  const optionalKey = Boolean(registry.get(provider)?.auth.includes('none'));
  const hasKey = optionalKey || (name ? Boolean(key) : true);
  const record = readStore().providers[provider] || null;
  const sameKey = Boolean(record && record.fingerprint === fingerprint(key));
  return {
    provider,
    hasKey,
    connected: Boolean(hasKey && sameKey && record.connected),
    checkedAt: sameKey ? record.checkedAt : null,
    error: sameKey ? record.error : null,
  };
}

async function check(provider, key = keyFor(provider), options = {}) {
  const name = keyName(provider);
  const optionalKey = Boolean(registry.get(provider)?.auth.includes('none'));
  if (name && !key && !optionalKey) {
    const error = `${name} not yet diisi.`;
    save(provider, key, false, error);
    return { ok: false, connected: false, models: [], error };
  }
  try {
    const models = await catalog.fetchModels(provider, key, { ...options, refresh: true });
    const connected = models.length > 0;
    const error = connected ? null : 'the provider did not return a model list.';
    save(provider, key, connected, error);
    return { ok: connected, connected, models, error };
  } catch (err) {
    const error = safeErrorMessage(err) || 'connection provider failed.';
    save(provider, key, false, error);
    return { ok: false, connected: false, models: [], error };
  }
}

module.exports = {
  FILE,
  PROVIDERS,
  KEY_NAMES,
  keyName,
  keyFor,
  fingerprint,
  status,
  check,
  readStore,
};
