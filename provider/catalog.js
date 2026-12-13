'use strict';

const https = require('https');
const http = require('http');
const nvidiaEndpoint = require('./nvidia_endpoint');

const CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12000;
const cache = new Map();

function isFreeModelId(id) {
  const value = String(id || '').trim().toLowerCase();
  return value.endsWith(':free') || value === 'openrouter/free';
}

function hasTools(params) {
  return Array.isArray(params) && params.some((item) => String(item).toLowerCase() === 'tools');
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundPrice(value) {
  const number = finiteNumber(value);
  if (number == null || number < 0) return null;
  if (number === 0) return 0;
  return Number(number.toPrecision(4));
}

function perMillion(value) {
  const number = finiteNumber(value);
  return number == null ? null : roundPrice(number * 1000000);
}

function normalizePricing(pricing = {}) {
  const input = perMillion(pricing.prompt ?? pricing.input ?? pricing.inputPerM);
  const output = perMillion(pricing.completion ?? pricing.output ?? pricing.outputPerM);
  if (input == null && output == null) return null;
  return { inputPerM: input, outputPerM: output, currency: 'USD' };
}

function priceLabel(model = {}) {
  if (model.free) return 'GRATIS';
  const pricing = model.pricing || {};
  const fmt = (value) => (value == null ? '?' : String(roundPrice(value)));
  if (pricing.inputPerM != null || pricing.outputPerM != null) {
    return `PAID · $${fmt(pricing.inputPerM)} in / $${fmt(pricing.outputPerM)} out per 1M`;
  }
  return 'PAID';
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
    pricing: { inputPerM: perMillion(pricing.prompt), outputPerM: perMillion(pricing.completion), currency: 'USD' },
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
  'nvidia/nemotron-3.5-bolt-e4b': 65536,
  'nvidia/nemotron-3.5-lightning-30b-a3b': 1048576,
  'nvidia/nemotron-3.5-super-vl-120b-a12b': 262144,
  'nvidia/nemotron-3-ultra-550b-a55b': 1048576,
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning': 262144,
  'minimaxai/minimax-m3.1-flash': 1000000,
  'mistralai/mistral-large-4-1t-a52b': 262144,
  'moonshotai/kimi-k3.1-pro': 1048576,
  'poolside/laguna-xs-2.1': 262144,
  'stepfun-ai/step-5-preview': 1048576,
  'thinkingmachines/inkling-2-mini': 1048576,
  'thinkingmachines/inkling-2-small': 1048576,
  'z-ai/glm-5.3-flash': 1048576,
};

const NVIDIA_NON_CHAT = /(?:^|\/)(?:.*(?:embed|rerank|clip|guard|safety|pii|translate|detector|calibration|parse|transcribe|riva|cosmos-reason|nvclip|gliner).*)$/i;

function normalizeNvidia(raw = {}) {
  const id = String(raw.id || '');
  const chat = !NVIDIA_NON_CHAT.test(id);
  return {
    id,
    name: id,
    provider: 'nvidia',
    free: true,
    tools: chat,
    chat,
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

function normalizeGeneric(raw = {}, provider = 'custom', free = false) {
  const id = String(raw.id || raw.name || raw.model || '');
  return {
    id,
    name: String(raw.name || raw.display_name || id),
    provider,
    free: Boolean(raw.free || free || isFreeModelId(id)),
    tools: raw.tools !== false && raw.supports_tools !== false,
    vision: Boolean(raw.vision || raw.supports_vision),
    reasoning: Boolean(raw.reasoning || raw.supports_reasoning),
    context: Number(raw.context_length || raw.context_window || raw.max_context_length || raw.max_input_tokens || 0),
    pricing: raw.pricing && (raw.pricing.inputPerM != null || raw.pricing.outputPerM != null)
      ? { inputPerM: roundPrice(raw.pricing.inputPerM), outputPerM: roundPrice(raw.pricing.outputPerM), currency: 'USD' }
      : null,
    active: raw.active !== false,
  };
}

function normalizeGithub(raw = {}) {
  const tier = String(raw.rate_limit_tier || raw.tier || '').toLowerCase();
  const paid = /enterprise|paid|premium/.test(tier) || raw.free === false;
  const model = normalizeGeneric(raw, 'github', !paid);
  return { ...model, pricing: normalizePricing(raw.pricing) };
}

function normalizeHuggingface(raw = {}) {
  const providers = (Array.isArray(raw.providers) ? raw.providers : [])
    .filter((provider) => !provider.status || provider.status === 'live');
  const prices = providers.map((provider) => provider.pricing).filter(Boolean);
  const inputs = prices.map((price) => finiteNumber(price.input)).filter((value) => value != null);
  const outputs = prices.map((price) => finiteNumber(price.output)).filter((value) => value != null);
  const inputPerM = inputs.length ? roundPrice(Math.min(...inputs)) : null;
  const outputPerM = outputs.length ? roundPrice(Math.min(...outputs)) : null;
  const free = providers.some((provider) => provider.is_free === true)
    || (inputPerM === 0 && outputPerM === 0);
  const tools = providers.some((provider) => provider.supports_tools === true)
    || raw.tools === true
    || raw.supports_tools === true;
  const contexts = providers.map((provider) => finiteNumber(provider.context_length)).filter((value) => value != null);
  const model = normalizeGeneric(raw, 'huggingface', free);
  return {
    ...model,
    free,
    tools,
    context: contexts.length ? Math.max(...contexts) : model.context,
    pricing: inputPerM == null && outputPerM == null
      ? null
      : { inputPerM, outputPerM, currency: 'USD' },
    providers: providers.length,
    providerNames: providers.map((provider) => provider.provider_name || provider.provider).filter(Boolean).slice(0, 6),
  };
}

const PINNED_MODELS = {
  nvidia: [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3-ultra-550b-a55b',
  ],
};

function pinnedRank(model) {
  const list = PINNED_MODELS[model.provider] || [];
  const index = list.indexOf(model.id);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

const POPULAR_FREE = /(?:deepseek|qwen|llama|gemma|gpt-oss|nemotron|mistral|phi|command|yi|glm)/i;

function popularityRank(model) {
  if (!model.free) return 0;
  return POPULAR_FREE.test(`${model.id} ${model.name || ''}`) ? 0 : 1;
}

function inputPrice(model) {
  const value = model.pricing?.inputPerM;
  return value == null ? Number.MAX_SAFE_INTEGER : Number(value);
}

function sortModels(models = []) {
  return [...models].sort((a, b) => {
    if (a.free !== b.free) return a.free ? -1 : 1;
    if (a.tools !== b.tools) return a.tools ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    const pinned = pinnedRank(a) - pinnedRank(b);
    if (pinned !== 0) return pinned;
    if (a.free && b.free) {
      const popular = popularityRank(a) - popularityRank(b);
      if (popular !== 0) return popular;
    }
    if (!a.free && !b.free) {
      const price = inputPrice(a) - inputPrice(b);
      if (price !== 0) return price;
    }
    if (a.context !== b.context) return b.context - a.context;
    return String(a.id).localeCompare(String(b.id));
  });
}

const sortModelsFreeFirst = sortModels;

function filterModels(models = [], query = '') {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [...models];
  return models.filter((model) => `${model.id || ''} ${model.name || ''} ${model.provider || ''}`
    .toLowerCase()
    .includes(needle));
}

function groupModels(models = []) {
  const sorted = sortModels(models);
  return {
    free: sorted.filter((model) => model.free),
    paid: sorted.filter((model) => !model.free),
    all: sorted,
  };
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
        if (body.trim() === 'OK') {
          reject(new Error('GitHub Models has been retired. The catalog is no longer available.'));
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
  const key = `${name}:${String(apiKey || '').slice(0, 8)}:${name === 'nvidia' ? nvidiaEndpoint.baseUrl() : ''}`;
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
      'X-Title': 'Exelyn agent',
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const json = await requestJson('https://openrouter.ai/api/v1/models', headers);
    models = (json.data || []).map(normalizeOpenRouter);
  } else if (name === 'nvidia') {
    const json = await requestJson(nvidiaEndpoint.models().url, nvidiaEndpoint.headers(apiKey));
    models = (json.data || []).map(normalizeNvidia);
  } else if (name === 'openai') {
    const json = await requestJson('https://api.openai.com/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map(normalizeOpenAI);
  } else if (name === 'gemini') {
    const json = await requestJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    models = (json.models || []).map(normalizeGemini);
  } else if (name === 'mistral') {
    const json = await requestJson('https://api.mistral.ai/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map((raw) => normalizeGeneric(raw, 'mistral', false));
  } else if (name === 'cerebras') {
    const json = await requestJson('https://api.cerebras.ai/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map((raw) => normalizeGeneric(raw, 'cerebras', false));
  } else if (name === 'github') {
    const provider = require('./registry').get('github');
    const legacy = /^(1|true|on|yes)$/i.test(String(process.env.EXELYN_GITHUB_MODELS_LEGACY || ''));
    if (provider?.retired && !legacy) throw new Error(provider.retiredMessage || 'GitHub Models telah dihentikan.');
    const json = await requestJson('https://models.github.ai/catalog/models', {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.github+json',
    });
    const rows = Array.isArray(json) ? json : json.data || json.models || [];
    models = rows.map(normalizeGithub);
  } else if (name === 'huggingface') {
    const json = await requestJson('https://router.huggingface.co/v1/models', {
      Authorization: `Bearer ${apiKey}`,
    });
    models = (json.data || []).map(normalizeHuggingface);
  } else if (name === 'custom') {
    const base = String(options.baseUrl || process.env.EXELYN_CUSTOM_BASE_URL || '').replace(/\/$/, '');
    if (!base) throw new Error('EXELYN_CUSTOM_BASE_URL not yet in-set.');
    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const json = await requestJson(`${base}/models`, headers);
    models = (json.data || json.models || []).map((raw) => normalizeGeneric(raw, 'custom', true));
  } else if (name === 'local') {
    const base = String(options.baseUrl || process.env.EXELYN_LOCAL_BASE_URL || 'http://127.0.0.1:8000/v1').replace(/\/$/, '');
    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const json = await requestJson(`${base}/models`, headers);
    models = (json.data || json.models || []).map((raw) => normalizeGeneric(raw, 'local', true));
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
  normalizeGeneric,
  normalizeGithub,
  normalizeHuggingface,
  normalizePricing,
  priceLabel,
  sortModels,
  sortModelsFreeFirst,
  filterModels,
  groupModels,
  fetchModels,
  findModel,
  modelCapability,
  clearCache,
};
