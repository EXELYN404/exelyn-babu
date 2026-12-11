'use strict';

const auto = require('./exelyn_auto');
const catalog = require('./catalog');
const quota = require('./quota');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');
const { debugEnabled } = require('../utils/debug');

const SUPPORTED = ['gemini', 'nvidia', 'groq', 'openrouter', 'ollama', 'openai', 'local'];

function currentProvider() {
  if (require('../agent/offline').isEnabled()) return 'ollama';
  return process.env.AI_PROVIDER || 'nvidia';
}

const ROLE_MODELS = {
  nvidia: {
    builder   : 'meta/llama-3.3-70b-instruct',
    checker   : 'meta/llama-3.3-70b-instruct',
    researcher: 'meta/llama-3.3-70b-instruct',
    thinker   : 'meta/llama-3.3-70b-instruct',
    planner   : 'meta/llama-3.3-70b-instruct',
    chatter   : 'meta/llama-3.3-70b-instruct',
    decider   : 'meta/llama-3.3-70b-instruct',
    default   : 'meta/llama-3.3-70b-instruct',
  },
  groq: {
    builder   : 'llama-3.3-70b-versatile',
    checker   : 'llama-3.3-70b-versatile',
    researcher: 'llama-3.3-70b-versatile',
    thinker   : 'llama-3.3-70b-versatile',
    planner   : 'llama-3.3-70b-versatile',
    chatter   : 'llama-3.3-70b-versatile',
    decider   : 'llama-3.3-70b-versatile',
    default   : 'llama-3.3-70b-versatile',
  },
  openrouter: {
    builder   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    checker   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    researcher: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    thinker   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    planner   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    chatter   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    decider   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
    default   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
  },
  gemini: {
    default   : 'gemini-2.5-flash',
  },
  openai: {
    default   : 'gpt-4o-mini',
  },
  ollama: {
    default   : process.env.OLLAMA_MODEL || 'llama3.2',
  },
  local: {
    default   : process.env.EXELYN_LLM_MODEL || process.env.LOCAL_LLM_MODEL || 'local-model',
  },
};

function resolveModel(providerName, role) {
  const roleKey = `MODEL_${String(role || 'default').toUpperCase()}`;
  const configured = process.env[roleKey] || process.env.EXELYN_MODEL;
  const providerModels = ROLE_MODELS[providerName] || ROLE_MODELS.nvidia;
  if (configured) {
    if (auto.isAutoModel(configured) && providerName !== 'nvidia') {
      return providerModels[role] || providerModels.default;
    }
    // EXELYN_MODEL belongs to the active provider. A fallback provider must use
    // its own role model instead of receiving a model id it cannot serve.
    if (providerName === currentProvider()) return configured;
    return providerModels[role] || providerModels.default;
  }
  return providerModels[role] || providerModels.default;
}

const MODEL_CHOICES = {
  nvidia: [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3-ultra-550b-a55b',
    auto.ALIAS,
    'meta/llama-3.3-70b-instruct',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
  ],
  openrouter: [
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'meta/muse-ember-1.1:free',
    'scaledown/toolcall:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-31b-it:free',
    'openrouter/free',
  ],
  gemini: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-pro'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo'],
  ollama: ['llama3.2', 'llama3.1', 'mistral', 'codellama', 'deepseek-r1'],
  local: [process.env.EXELYN_LLM_MODEL || 'local-model'],
};

function getModel(role) {
  return resolveModel(currentProvider(), role);
}

// Urutan fallback kalau provider utama gagal
const FALLBACK_ORDER = {
  nvidia    : ['groq', 'openrouter', 'gemini', 'openai'],
  groq      : ['nvidia', 'openrouter', 'gemini', 'openai'],
  openrouter: ['groq', 'nvidia', 'gemini', 'openai'],
  gemini    : ['groq', 'nvidia', 'openrouter', 'openai'],
  openai    : ['groq', 'nvidia', 'openrouter', 'gemini'],
  ollama    : ['groq', 'nvidia', 'openrouter'],
  local     : ['ollama'],
};

function hasKey(provider) {
  const keyMap = {
    nvidia     : 'NVIDIA_API_KEY',
    gemini     : 'GEMINI_API_KEY',
    openai     : 'OPENAI_API_KEY',
    groq       : 'GROQ_API_KEY',
    openrouter : 'OPENROUTER_API_KEY',
    ollama     : null, // tidak perlu key
    local      : null, // endpoint lokal
  };
  const key = keyMap[provider];
  if (!key) return true;
  return !!process.env[key];
}

function failureSummary(failures) {
  return failures
    .map(({ provider, error }) => `${provider}: ${safeErrorMessage(error).slice(0, 260)}`)
    .join(' | ');
}

async function call(prompt, options = {}) {
  const provider = options.provider || currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`Provider "${provider}" tidak dikenal. Pilih: ${SUPPORTED.join(', ')}`);
  }

  const tryProvider = async (providerName, attempt) => {
    const p = require(`./${providerName}`);
    const model = options.model && providerName === provider
      ? options.model
      : resolveModel(providerName, options.role);

    const opts = { ...options, model };
    if (debugEnabled()) {
      console.log(`[router] Attempt ${attempt}/6 via ${providerName}, model: ${redactSecrets(model)}`);
    }
    return await p.call(prompt, opts);
  };

  const keyed = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name));
  const candidates = keyed.filter((name) => quota.available(name));
  if (candidates.length === 0) {
    throw new Error(keyed.length
      ? `Kuota harian provider habis: ${keyed.map((name) => `${name} (${quota.usage(name)}/${quota.limit(name)})`).join(', ')}. Isi kredit atau tunggu reset harian.`
      : 'Tidak ada provider dengan API key. Isi .env atau jalankan /setup.');
  }

  const failures = [];
  let attempt = 1;
  for (const candidate of candidates) {
    try {
      quota.record(candidate);
      return await tryProvider(candidate, attempt);
    } catch (err) {
      failures.push({ provider: candidate, error: err });
      if (debugEnabled()) {
        const suffix = candidate === provider ? ', coba fallback...' : '';
        console.log(`[router] ${candidate} gagal: ${safeErrorMessage(err).slice(0, 60)}${suffix}`);
      }
      attempt++;
    }
  }

  throw new Error(`Semua provider gagal. ${failures.length ? failureSummary(failures) : 'Cek API key dan koneksi internet.'}`);
}

async function stream(prompt, options = {}, onToken) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`Provider "${provider}" tidak dikenal. Pilih: ${SUPPORTED.join(', ')}`);
  }

  const keyed = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name));
  const candidates = keyed.filter((name) => quota.available(name));
  if (candidates.length === 0) {
    throw new Error(keyed.length
      ? `Kuota harian provider habis: ${keyed.map((name) => `${name} (${quota.usage(name)}/${quota.limit(name)})`).join(', ')}. Isi kredit atau tunggu reset harian.`
      : 'Tidak ada provider dengan API key. Isi .env atau jalankan /setup.');
  }

  let emitted = false;
  const emit = (token) => {
    emitted = true;
    if (onToken) onToken(token);
  };

  const failures = [];
  for (const candidate of candidates) {
    try {
      quota.record(candidate);
      const p = require(`./${candidate}`);
      const model = options.model && candidate === provider
        ? options.model
        : resolveModel(candidate, options.role);
      const opts = { ...options, model };
      if (!p.stream) {
        const result = await p.call(prompt, opts);
        for (const word of result.split(' ')) {
          emit(word + ' ');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return result;
      }
      return await p.stream(prompt, opts, emit);
    } catch (err) {
      failures.push({ provider: candidate, error: err });
      if (emitted) break;
      if (debugEnabled()) console.log(`[router] stream ${candidate} gagal: ${safeErrorMessage(err).slice(0, 60)}`);
    }
  }

  throw new Error(`Semua provider gagal. ${failures.length ? failureSummary(failures) : 'Cek API key dan koneksi internet.'}`);
}

function hasAnyProvider() {
  return SUPPORTED.some((name) => name !== 'ollama' && name !== 'local' && hasKey(name))
    || currentProvider() === 'ollama'
    || currentProvider() === 'local';
}

function providerHasNative(providerName) {
  if (!hasKey(providerName)) return false;
  try {
    return typeof require(`./${providerName}`).chat === 'function';
  } catch {
    return false;
  }
}

function supportsNativeTools(providerName) {
  if (providerName) return providerHasNative(providerName);
  const current = currentProvider();
  return [current, ...(FALLBACK_ORDER[current] || [])]
    .filter(hasKey)
    .filter((name) => quota.available(name))
    .some(providerHasNative);
}

async function chat(messages, options = {}) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`Provider "${provider}" tidak dikenal. Pilih: ${SUPPORTED.join(', ')}`);
  }
  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter((name) => name !== provider || hasKey(provider))
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name))
    .filter(providerHasNative)
    .filter((name) => quota.available(name));
  if (!candidates.length) {
    const error = new Error('Provider ini belum mendukung native tool calls.');
    error.code = 'NATIVE_UNSUPPORTED';
    throw error;
  }
  const failures = [];
  for (const candidate of candidates) {
    const module = require(`./${candidate}`);
    const model = options.model && candidate === provider
      ? options.model
      : resolveModel(candidate, options.role);
    try {
      quota.record(candidate);
      return await module.chat(messages, { ...options, model });
    } catch (err) {
      failures.push({ provider: candidate, error: err });
    }
  }
  const lastError = failures.at(-1)?.error || null;
  const error = new Error(`Semua provider native gagal. ${failures.length ? failureSummary(failures) : 'Tidak ada provider yang merespons.'}`);
  error.code = failures.length ? 'PROVIDER_FAILED' : 'NATIVE_UNSUPPORTED';
  error.cause = lastError;
  throw error;
}

async function chatStream(messages, options = {}, onDelta, onReset) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`Provider "${provider}" tidak dikenal. Pilih: ${SUPPORTED.join(', ')}`);
  }
  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter((name) => name !== provider || hasKey(provider))
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name))
    .filter(providerHasNative)
    .filter((name) => quota.available(name));
  if (!candidates.length) {
    const error = new Error('Provider ini belum mendukung native tool calls.');
    error.code = 'NATIVE_UNSUPPORTED';
    throw error;
  }
  const failures = [];
  for (const candidate of candidates) {
    const module = require(`./${candidate}`);
    const model = options.model && candidate === provider
      ? options.model
      : resolveModel(candidate, options.role);
    try {
      quota.record(candidate);
      if (typeof module.chatStream === 'function') {
        return await module.chatStream(messages, { ...options, model }, onDelta, onReset);
      }
      const result = await module.chat(messages, { ...options, model });
      if (result?.content && typeof onDelta === 'function') {
        try {
          onDelta(result.content);
        } catch {}
      }
      return result;
    } catch (err) {
      failures.push({ provider: candidate, error: err });
      if (typeof onReset === 'function') {
        try {
          onReset();
        } catch {}
      }
    }
  }
  const lastError = failures.at(-1)?.error || null;
  const error = new Error(`Semua provider native gagal. ${failures.length ? failureSummary(failures) : 'Tidak ada provider yang merespons.'}`);
  error.code = failures.length ? 'PROVIDER_FAILED' : 'NATIVE_UNSUPPORTED';
  error.cause = lastError;
  throw error;
}

function isFreeModel(model) {
  return catalog.isFreeModelId(model);
}

module.exports = { call, stream, chat, chatStream, supportsNativeTools, isFreeModel, getModel, resolveModel, currentProvider, hasKey, hasAnyProvider, ROLE_MODELS, MODEL_CHOICES, SUPPORTED };
