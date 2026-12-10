'use strict';

const https = require('https');
const http = require('http');

const CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12000;
const cache = new Map();

function isFreeModelId(id) {
  const value = String(id || '').trim().toLowerCase();
  return value.endsWith(':free') || value === 'openrouter/free' || value === 'exelyn-auto/free';
}

function hasTools(params) {
  return Array.isArray(params) && params.some((item) => String(item).toLowerCase() === 'tools');
}

function normalizeOpenRouter(raw = {}) {
  const pricing = raw.pricing || {};
  const prompt = Number(pricing.prompt || 0);
  const completion = Number(pricing.completion || 0);
  const free = (prompt === 0 && completion === 0) || isFreeModelId(raw.id);
  return {
    id: String(raw.id || ''),
    name: String(raw.name || raw.id || ''),
    provider: 'openrouter',
    free,
    tools: hasTools(raw.supported_parameters),
    context: Number(raw.context_length || raw.top_provider?.context_length || 0),
    active: true,
  };
}

function normalizeGroq(raw = {}) {
  return {
    id: String(raw.id || ''),
    name: String(raw.id || ''),
    provider: 'groq',
    free: true,
    tools: true,
    context: Number(raw.context_window || 0),
    active: raw.active !== false,
  };
}

const NVIDIA_CONTEXT = {
  'nvidia/nemotron-3.5-super-vl-120b-a12b': 1000000,
  'nvidia/nemotron-3-ultra-550b-a55b': 1000000,
};

function normalizeNvidia(raw = {}) {
  const id = String(raw.id || '');
  return {
    id,
    name: id,
    provider: 'nvidia',
    free: true,
    tools: true,
    context: Number(raw.context_window || raw.context_length || NVIDIA_CONTEXT[id] || 0),
    active: true,
  };
}

function normalizeOpenAI(raw = {}) {
  return {
    id: String(raw.id || ''),
    name: String(raw.id || ''),
    provider: 'openai',
    free: isFreeModelId(raw.id),
    tools: true,
    context: 0,
    active: true,
  };
}

function normalizeGemini(raw = {}) {
  const id = String(raw.name || raw.id || '').replace(/^models\//, '');
  return {
    id,
    name: String(raw.displayName || id),
    provider: 'gemini',
    free: true,
    tools: Array.isArray(raw.supportedGenerationMethods)
      && raw.supportedGenerationMethods.includes('generateContent'),
    context: Number(raw.inputTokenLimit || 0),
    active: true,
  };
}

function normalizeOllama(raw = {}) {
  return {
    id: String(raw.name || raw.model || ''),
    name: String(raw.name || raw.model || ''),
    provider: 'ollama',
    free: true,
    tools: true,
    context: 0,
    active: true,
  };
}

const PINNED_MODELS = {
  nvidia: [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3-ultra-550b-a55b',
  ],
};

function pinnedRank(model) {
  const list = PINNED_MODELS[model.provider] || [];
  const index = list.indexOf(model.id);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function sortModels(models = []) {
  return [...models].sort((a, b) => {
    if (a.free !== b.free) return a.free ? -1 : 1;
    if (a.tools !== b.tools) return a.tools ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    const pinned = pinnedRank(a) - pinnedRank(b);
    if (pinned !== 0) return pinned;
    if (a.context !== b.context) return b.context - a.context;
    return String(a.id).localeCompare(String(b.id));
  });
}

function requestJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('http://') ? http : https;
    const req = lib.get(url, { headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        const status = res.statusCode || 0;
        if (status < 200 || status >= 300) {
          reject(new Error(`HTTP ${status}: ${body.slice(0, 160)}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`Respons bukan JSON: ${body.slice(0, 120)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('timeout model catalog')));
  });
}

async function fetchModels(provider, apiKey, options = {}) {
  const name = String(provider || '').toLowerCase();
  const key = `${name}:${String(apiKey || '').slice(0, 8)}`;
  const cached = cache.get(key);
  if (!options.refresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.models;

  let models = [];
  if (name === 'groq') {
    const json = await requestJson('https://api.groq.com/openai/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map(normalizeGroq);
  } else if (name === 'openrouter') {
    const headers = {
      'HTTP-Referer': 'https://github.com/exelyn-babu',
      'X-Title': 'Exelyn Agent',
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const json = await requestJson('https://openrouter.ai/api/v1/models', headers);
    models = (json.data || []).map(normalizeOpenRouter);
  } else if (name === 'nvidia') {
    const json = await requestJson('https://integrate.api.nvidia.com/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map(normalizeNvidia);
  } else if (name === 'openai') {
    const json = await requestJson('https://api.openai.com/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map(normalizeOpenAI);
  } else if (name === 'gemini') {
    const json = await requestJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    models = (json.models || []).map(normalizeGemini);
  } else if (name === 'ollama') {
    const raw = String(options.host || apiKey || 'localhost').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const [host, configuredPort] = raw.split(':');
    const port = configuredPort || options.port || process.env.OLLAMA_PORT || 11434;
    const json = await requestJson(`http://${host}:${port}/api/tags`);
    models = (json.models || []).map(normalizeOllama);
  }

  models = sortModels(models.filter((model) => model.id));
  cache.set(key, { ts: Date.now(), models });
  return models;
}

function findModel(models, id) {
  const target = String(id || '').trim();
  return (models || []).find((model) => model.id === target) || null;
}

function modelCapability(models, id) {
  const model = findModel(models, id);
  if (!model) return null;
  return { id: model.id, free: model.free, tools: model.tools, context: model.context };
}

function clearCache() {
  cache.clear();
}

module.exports = {
  CACHE_TTL_MS,
  PINNED_MODELS,
  isFreeModelId,
  hasTools,
  normalizeOpenRouter,
  normalizeGroq,
  normalizeNvidia,
  normalizeOpenAI,
  normalizeGemini,
  normalizeOllama,
  sortModels,
  fetchModels,
  findModel,
  modelCapability,
  clearCache,
};
