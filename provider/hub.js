'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const registry = require('./registry');
const vault = require('./vault');
const catalog = require('./catalog');
const policy = require('./policy');
const oauth = require('./oauth');

const ROOT = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');
const LOCAL_PROBES = [
  { id: 'ollama', url: 'http://127.0.0.1:11434/api/tags' },
  { id: 'local', url: 'http://127.0.0.1:1234/v1/models' },
  { id: 'local', url: 'http://127.0.0.1:8000/v1/models' },
  { id: 'local', url: 'http://127.0.0.1:8080/v1/models' },
];

function getJson(url, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let target;
    try { target = new URL(url); } catch { resolve(null); return; }
    const lib = target.protocol === 'http:' ? http : https;
    const req = lib.get(target, { timeout: timeoutMs }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) { resolve(null); return; }
        try { resolve(JSON.parse(raw)); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function keyFor(id) {
  return vault.getKey(id);
}

function hasKey(id) {
  const provider = registry.get(id);
  if (!provider || provider.retired) return false;
  if (provider.auth.includes('none')) return true;
  return Boolean(keyFor(id));
}

function readEnv() {
  const out = {};
  try {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
      const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
      if (match) out[match[1].trim()] = match[2].trim();
    }
  } catch {}
  return out;
}

function writeEnv(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split('\n') : [];
  const remaining = { ...updates };
  const output = lines.map((line) => {
    const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
    if (!match) return line;
    const key = match[1].trim();
    if (Object.prototype.hasOwnProperty.call(remaining, key)) {
      const value = remaining[key];
      delete remaining[key];
      return `${key}=${value == null ? '' : value}`;
    }
    return line;
  });
  for (const [key, value] of Object.entries(remaining)) output.push(`${key}=${value == null ? '' : value}`);
  fs.writeFileSync(ENV_FILE, `${output.join('\n').replace(/\n+$/, '')}\n`);
  for (const [key, value] of Object.entries(updates)) process.env[key] = value == null ? '' : String(value);
}

function activate(providerId, model) {
  const id = String(providerId || '').toLowerCase();
  if (!registry.isKnown(id)) throw new Error(`Provider tidak dikenal: ${id}`);
  const provider = registry.get(id);
  if (provider.retired) throw new Error(provider.retiredMessage || `${provider.name} sudah tidak tersedia.`);
  const selected = model || provider.defaultModel;
  writeEnv({ AI_PROVIDER: id, EXELYN_MODEL: selected });
  if (id === 'ollama') writeEnv({ OLLAMA_MODEL: selected });
  return { ok: true, provider: id, model: selected };
}

async function models(providerId, options = {}) {
  const id = String(providerId || process.env.AI_PROVIDER || 'nvidia').toLowerCase();
  const provider = registry.get(id);
  if (!provider) throw new Error(`Provider tidak dikenal: ${id}`);
  if (provider.retired) throw new Error(provider.retiredMessage || `${provider.name} sudah tidak tersedia.`);
  const key = options.apiKey || keyFor(id) || (id === 'ollama' ? process.env.OLLAMA_HOST || 'localhost' : '');
  const fetched = await catalog.fetchModels(id, key, {
    refresh: options.refresh,
    host: options.host || process.env.OLLAMA_HOST,
    baseUrl: registry.baseUrl(id),
  });
  const sorted = policy.sort(fetched, {
    // The picker shows every model the provider returns; free models are ranked
    // first by policy.sort. Callers that need a free-only subset pass it in.
    freeOnly: options.freeOnly ?? false,
    allowPaid: options.allowPaid ?? true,
    requireTools: options.requireTools,
    requireVision: options.requireVision,
  });
  return sorted.map((model) => ({ ...model, provider: id }));
}

async function detectLocal() {
  const results = await Promise.all(LOCAL_PROBES.map(async (probe) => {
    const json = await getJson(probe.url);
    if (!json) return null;
    const raw = Array.isArray(json.models) ? json.models : Array.isArray(json.data) ? json.data : [];
    if (!raw.length && probe.id === 'ollama') return null;
    return {
      provider: probe.id,
      url: probe.url,
      models: raw.map((item) => item.name || item.id || item.model).filter(Boolean),
    };
  }));
  const found = results.filter(Boolean);
  const merged = new Map();
  for (const item of found) {
    const current = merged.get(item.provider) || { provider: item.provider, url: item.url, models: [] };
    current.models = [...new Set([...current.models, ...item.models])];
    merged.set(item.provider, current);
  }
  return [...merged.values()];
}

function availableProviders() {
  return registry.list().filter((provider) => {
    if (provider.retired) return false;
    if (provider.id === 'openai') return hasKey(provider.id);
    return provider.auth.includes('none') || hasKey(provider.id);
  });
}

async function autoConfigure() {
  if (/^(0|false|off|no)$/i.test(String(process.env.EXELYN_AUTO_PROVIDER || ''))) {
    return { ok: false, skipped: true, reason: 'EXELYN_AUTO_PROVIDER off' };
  }
  vault.hydrate();
  const current = String(process.env.AI_PROVIDER || '').toLowerCase();
  if (current && registry.isKnown(current) && (hasKey(current) || registry.get(current).auth.includes('none'))) {
    const currentModels = await models(current).catch(() => []);
    if (currentModels.length) {
      const preferred = currentModels.find((model) => model.free && model.tools !== false) || currentModels[0];
      return { ok: true, provider: current, model: preferred.id, reused: true, models: currentModels.length };
    }
  }

  const local = await detectLocal();
  const localIds = new Set(local.map((item) => item.provider));
  const order = ['nvidia', 'openrouter', 'groq', 'gemini', 'github', 'mistral', 'cerebras', 'huggingface', 'ollama', 'local'];
  for (const id of order) {
    const provider = registry.get(id);
    if (!provider || provider.retired) continue;
    if (provider.auth.includes('none') && !localIds.has(id) && id !== 'custom') continue;
    if (!provider.auth.includes('none') && !hasKey(id)) continue;
    if (id === 'local') {
      const found = local.find((item) => item.provider === 'local');
      if (found) process.env.EXELYN_LOCAL_BASE_URL = found.url.replace(/\/models$/, '');
    }
    if (id === 'ollama') {
      const found = local.find((item) => item.provider === 'ollama');
      if (found) process.env.OLLAMA_HOST = found.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    }
    try {
      const list = await models(id, { freeOnly: true, allowPaid: false });
      const chosen = policy.choose(list, { freeOnly: true, allowPaid: false, requireTools: true }) || list[0];
      if (!chosen) continue;
      activate(id, chosen.id);
      return { ok: true, provider: id, model: chosen.id, models: list.length, auto: true };
    } catch {}
  }
  return { ok: false, provider: null, model: null, local };
}

async function connect(providerId, apiKey) {
  const id = String(providerId || '').toLowerCase();
  const provider = registry.get(id);
  if (!provider) throw new Error(`Provider tidak dikenal: ${id}`);
  if (provider.retired) throw new Error(provider.retiredMessage || `${provider.name} sudah tidak tersedia.`);
  if (apiKey) vault.setKey(id, apiKey);
  const list = await models(id, { refresh: true, freeOnly: false, allowPaid: true });
  if (!list.length) throw new Error(`${provider.name} tidak mengembalikan model.`);
  const chosen = policy.choose(list, { freeOnly: false, allowPaid: true, requireTools: true })
    || list.find((model) => model.free)
    || list[0];
  activate(id, chosen.id);
  return { ok: true, provider: id, model: chosen.id, models: list, chosen };
}

async function authorize(providerId, options = {}) {
  const provider = registry.get(providerId);
  if (provider?.retired) throw new Error(provider.retiredMessage || `${provider.name} sudah tidak tersedia.`);
  const result = await oauth.authorize(providerId, options);
  if (result.ok) {
    const list = await models(providerId, { refresh: true, freeOnly: false, allowPaid: true }).catch(() => []);
    const ranked = catalog.sortModels(list);
    const chosen = ranked.find((model) => model.free && model.tools !== false)
      || ranked.find((model) => model.free)
      || policy.choose(list, { freeOnly: false, allowPaid: true, requireTools: true })
      || list[0];
    activate(providerId, chosen?.id || provider.defaultModel);
    return { ...result, model: chosen?.id || provider.defaultModel, models: list.length };
  }
  return result;
}

async function allModels(options = {}) {
  const ids = options.providers || registry.list()
    .filter((provider) => !provider.retired && (provider.auth.includes('none') || hasKey(provider.id)))
    .map((provider) => provider.id);
  const lists = await Promise.all(ids.map(async (id) => {
    try {
      return await models(id, { refresh: options.refresh, freeOnly: false, allowPaid: true });
    } catch {
      return [];
    }
  }));
  return catalog.sortModels(lists.flat());
}

function status() {
  vault.hydrate();
  return registry.list().map((provider) => {
    const record = vault.get(provider.id);
    return {
      id: provider.id,
      name: provider.name,
      auth: record?.auth || (provider.auth.includes('none') ? (vault.getKey(provider.id) ? 'apiKey' : 'none') : (hasKey(provider.id) ? 'apiKey' : provider.auth[0])),
      hasKey: provider.id === 'custom' ? Boolean(process.env.EXELYN_CUSTOM_BASE_URL) : hasKey(provider.id),
      oauth: Boolean(record?.oauth),
      retired: Boolean(provider.retired),
      retiredMessage: provider.retiredMessage || null,
      local: Boolean(provider.local),
      freeTier: Boolean(provider.freeTier),
      baseUrl: registry.baseUrl(provider.id),
      updatedAt: record?.updatedAt || null,
    };
  });
}

function formatStatus() {
  return status().map((item) => {
    const mark = item.retired ? '×' : item.hasKey || item.local ? '✓' : '—';
    const state = item.retired ? 'retired' : item.freeTier ? 'free-tier' : 'paid';
    return `${mark} ${item.id.padEnd(12)} ${item.auth.padEnd(10)} ${state}`;
  }).join('\n');
}

module.exports = {
  ROOT,
  ENV_FILE,
  keyFor,
  hasKey,
  readEnv,
  writeEnv,
  activate,
  models,
  detectLocal,
  availableProviders,
  autoConfigure,
  connect,
  authorize,
  allModels,
  status,
  formatStatus,
};
