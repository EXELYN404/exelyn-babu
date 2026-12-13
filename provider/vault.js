'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const registry = require('./registry');
const secretBox = require('./secret_box');

const HOME = process.env.EXELYN_HOME || path.join(os.homedir(), '.exelyn');
const FILE = process.env.EXELYN_PROVIDER_VAULT || path.join(HOME, 'providers.json');

function empty() {
  return { version: 1, providers: {} };
}

const OAUTH_SECRET_FIELDS = ['accessToken', 'refreshToken', 'idToken', 'access_token', 'refresh_token', 'id_token', 'key'];

function mapOAuthSecrets(oauth, mapper) {
  if (!oauth || typeof oauth !== 'object') return oauth;
  const mapped = { ...oauth };
  for (const field of OAUTH_SECRET_FIELDS) {
    if (mapped[field]) mapped[field] = mapper(mapped[field]);
  }
  return mapped;
}

function decodeRecord(record) {
  if (!record || typeof record !== 'object') return record;
  const decoded = { ...record };
  if (decoded.apiKey) decoded.apiKey = secretBox.decrypt(decoded.apiKey);
  decoded.oauth = mapOAuthSecrets(decoded.oauth, secretBox.decrypt);
  return decoded;
}

function encodeRecord(record) {
  if (!record || typeof record !== 'object') return record;
  const encoded = { ...record };
  if (encoded.apiKey) encoded.apiKey = secretBox.encrypt(encoded.apiKey);
  encoded.oauth = mapOAuthSecrets(encoded.oauth, secretBox.encrypt);
  return encoded;
}

function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return empty();
    const providers = parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {};
    return {
      version: 1,
      providers: Object.fromEntries(Object.entries(providers).map(([id, record]) => [id, decodeRecord(record)])),
    };
  } catch {
    return empty();
  }
}

function write(data) {
  const dir = path.dirname(FILE);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${FILE}.${process.pid}.tmp`;
  const encoded = {
    version: 1,
    providers: Object.fromEntries(Object.entries(data.providers || {}).map(([id, record]) => [id, encodeRecord(record)])),
  };
  fs.writeFileSync(temp, `${JSON.stringify(encoded, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, FILE);
  try { fs.chmodSync(FILE, 0o600); } catch {}
}

function get(provider) {
  const id = String(provider || '').toLowerCase();
  return read().providers[id] || null;
}

function set(provider, patch = {}) {
  const id = String(provider || '').toLowerCase();
  if (!registry.isKnown(id)) throw new Error(`Provider tidak dikenal: ${id}`);
  const data = read();
  data.providers[id] = {
    ...(data.providers[id] || {}),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  write(data);
  return data.providers[id];
}

function remove(provider) {
  const id = String(provider || '').toLowerCase();
  const data = read();
  const existed = Boolean(data.providers[id]);
  delete data.providers[id];
  write(data);
  return existed;
}

function envKey(provider) {
  const id = String(provider || '').toLowerCase();
  if (id === 'nvidia') return process.env.NIM_API_KEY || process.env.NVIDIA_API_KEY || '';
  const name = registry.keyName(provider);
  return name ? process.env[name] || '' : '';
}

function getKey(provider) {
  const id = String(provider || '').toLowerCase();
  const stored = get(id)?.apiKey;
  return stored || envKey(id);
}

function setKey(provider, key) {
  const id = String(provider || '').toLowerCase();
  const value = String(key || '').trim();
  if (!value) throw new Error('API key kosong');
  const record = set(id, { apiKey: value, auth: 'apiKey' });
  const name = registry.keyName(id);
  if (name) process.env[name] = value;
  return record;
}

function removeKey(provider) {
  const id = String(provider || '').toLowerCase();
  const record = get(id);
  if (record) {
    const data = read();
    delete data.providers[id].apiKey;
    delete data.providers[id].oauth;
    delete data.providers[id].auth;
    if (!Object.keys(data.providers[id]).filter((key) => key !== 'updatedAt').length) delete data.providers[id];
    write(data);
    const name = registry.keyName(id);
    if (name && process.env[name] === record.apiKey) delete process.env[name];
  }
  return Boolean(record);
}

function setOAuth(provider, token) {
  const id = String(provider || '').toLowerCase();
  const value = String(token?.access_token || token?.key || token || '').trim();
  if (!value) throw new Error('OAuth token kosong');
  const record = set(id, {
    apiKey: value,
    auth: 'oauth',
    oauth: {
      accessToken: value,
      refreshToken: token?.refresh_token || token?.refreshToken || null,
      tokenType: token?.token_type || 'bearer',
      scope: token?.scope || null,
      expiresAt: token?.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null,
    },
  });
  const name = registry.keyName(id);
  if (name) process.env[name] = value;
  return record;
}

function list() {
  const data = read();
  return registry.list().map((provider) => {
    const record = data.providers[provider.id] || {};
    const key = record.apiKey || envKey(provider.id);
    return {
      id: provider.id,
      name: provider.name,
      auth: record.auth || (key ? 'apiKey' : provider.auth[0]),
      hasKey: Boolean(key),
      masked: key ? mask(key) : null,
      oauth: Boolean(record.oauth),
      baseUrl: record.baseUrl || registry.baseUrl(provider.id),
      updatedAt: record.updatedAt || null,
    };
  });
}

function mask(value) {
  const text = String(value || '');
  if (text.length <= 8) return '••••';
  return `${text.slice(0, 4)}…${text.slice(-4)}`;
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 12);
}

function hydrate() {
  const data = read();
  for (const [id, record] of Object.entries(data.providers)) {
    const name = registry.keyName(id);
    if (name && record.apiKey) process.env[name] = record.apiKey;
  }
  return data;
}

module.exports = {
  HOME,
  FILE,
  empty,
  read,
  write,
  get,
  set,
  remove,
  getKey,
  setKey,
  removeKey,
  setOAuth,
  list,
  mask,
  fingerprint,
  hydrate,
};
