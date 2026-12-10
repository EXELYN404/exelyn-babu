'use strict';

const auto = require('./exelyn_auto');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');

const SUPPORTED = ['gemini', 'nvidia', 'groq', 'openrouter', 'ollama', 'openai'];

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
    builder   : 'deepseek/deepseek-r1:free',
    checker   : 'deepseek/deepseek-r1:free',
    researcher: 'meta-llama/llama-3.3-70b-instruct:free',
    thinker   : 'meta-llama/llama-3.3-70b-instruct:free',
    planner   : 'meta-llama/llama-3.3-70b-instruct:free',
    chatter   : 'meta-llama/llama-3.3-70b-instruct:free',
    decider   : 'meta-llama/llama-3.3-70b-instruct:free',
    default   : 'meta-llama/llama-3.3-70b-instruct:free',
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
};

function resolveModel(providerName, role) {
  const roleKey = `MODEL_${String(role || 'default').toUpperCase()}`;
  const configured = process.env[roleKey] || process.env.EXELYN_MODEL;
  if (configured) {
    if (auto.isAutoModel(configured) && providerName !== 'nvidia') {
      const providerModels = ROLE_MODELS[providerName] || ROLE_MODELS.nvidia;
      return providerModels[role] || providerModels.default;
    }
    return configured;
  }
  const providerModels = ROLE_MODELS[providerName] || ROLE_MODELS.nvidia;
  return providerModels[role] || providerModels.default;
}

const MODEL_CHOICES = {
  nvidia: [
    auto.ALIAS,
    'meta/llama-3.3-70b-instruct',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
  ],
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
};

function hasKey(provider) {
  const keyMap = {
    nvidia     : 'NVIDIA_API_KEY',
    gemini     : 'GEMINI_API_KEY',
    openai     : 'OPENAI_API_KEY',
    groq       : 'GROQ_API_KEY',
    openrouter : 'OPENROUTER_API_KEY',
    ollama     : null, // tidak perlu key
  };
  const key = keyMap[provider];
  if (!key) return true;
  return !!process.env[key];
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
    console.log(`[router] Attempt ${attempt}/6 via ${providerName}, model: ${redactSecrets(model)}`);
    return await p.call(prompt, opts);
  };

  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name));
  if (candidates.length === 0) {
    throw new Error('Tidak ada provider dengan API key. Isi .env atau jalankan /setup.');
  }

  let lastError = null;
  let attempt = 1;
  for (const candidate of candidates) {
    try {
      return await tryProvider(candidate, attempt);
    } catch (err) {
      lastError = err;
      if (candidate === provider) {
        console.log(`[router] ${candidate} gagal: ${safeErrorMessage(err).slice(0, 60)}, coba fallback...`);
      } else {
        console.log(`[router] ${candidate} gagal: ${safeErrorMessage(err).slice(0, 60)}`);
      }
      attempt++;
    }
  }

  throw new Error(`Semua provider gagal. ${lastError ? safeErrorMessage(lastError) : 'Cek API key dan koneksi internet.'}`);
}

async function stream(prompt, options = {}, onToken) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`Provider "${provider}" tidak dikenal. Pilih: ${SUPPORTED.join(', ')}`);
  }

  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => require('../agent/offline').providerAllowed(name));
  if (candidates.length === 0) {
    throw new Error('Tidak ada provider dengan API key. Isi .env atau jalankan /setup.');
  }

  let emitted = false;
  const emit = (token) => {
    emitted = true;
    if (onToken) onToken(token);
  };

  let lastError = null;
  for (const candidate of candidates) {
    try {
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
      lastError = err;
      if (emitted) break;
      console.log(`[router] stream ${candidate} gagal: ${safeErrorMessage(err).slice(0, 60)}`);
    }
  }

  throw new Error(`Semua provider gagal. ${lastError ? safeErrorMessage(lastError) : 'Cek API key dan koneksi internet.'}`);
}

function hasAnyProvider() {
  return SUPPORTED.some((name) => name !== 'ollama' && hasKey(name)) || currentProvider() === 'ollama';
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
  return [current, ...(FALLBACK_ORDER[current] || [])].filter(hasKey).some(providerHasNative);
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
    .filter(providerHasNative);
  if (!candidates.length) {
    const error = new Error('Provider ini belum mendukung native tool calls.');
    error.code = 'NATIVE_UNSUPPORTED';
    throw error;
  }
  let lastError = null;
  for (const candidate of candidates) {
    const module = require(`./${candidate}`);
    const model = options.model && candidate === provider
      ? options.model
      : resolveModel(candidate, options.role);
    try {
      return await module.chat(messages, { ...options, model });
    } catch (err) {
      lastError = err;
    }
  }
  const error = new Error(lastError?.message || 'Semua provider native gagal.');
  error.code = 'NATIVE_UNSUPPORTED';
  error.cause = lastError;
  throw error;
}

module.exports = { call, stream, chat, supportsNativeTools, getModel, resolveModel, currentProvider, hasKey, hasAnyProvider, ROLE_MODELS, MODEL_CHOICES, SUPPORTED };
