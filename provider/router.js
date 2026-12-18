'use strict';

const catalog = require('./catalog');
const quota = require('./quota');
const policy = require('./policy');
const registry = require('./registry');
const vault = require('./vault');
const promptCache = require('./prompt_cache');
const metrics = require('../agent/metrics');
const { estimateTokens } = require('../utils/context');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');
const { debugEnabled } = require('../utils/debug');
const timeouts = require('../utils/timeouts');

const SUPPORTED = registry.ids();
const MODULE_NAMES = { github: 'github_models' };

function providerModule(name) {
  return require(`./${MODULE_NAMES[name] || name}`);
}

function requestTimeout(options = {}) {
  return timeouts.requestTimeout(options);
}

const LEGACY_AUTO_MODEL = 'exelyn-auto/free';

function explicitModel(options = {}) {
  const model = String(options.model || '').trim();
  return model.toLowerCase() === LEGACY_AUTO_MODEL ? '' : model;
}

function currentProvider() {
  if (require('../agent/offline').isEnabled()) return 'ollama';
  return process.env.AI_PROVIDER || 'nvidia';
}

const ROLE_MODELS = {
  nvidia: {
    builder   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    checker   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    researcher: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    thinker   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    planner   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    chatter   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    decider   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    vision    : 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    default   : 'nvidia/nemotron-3.5-lightning-30b-a3b',
  },
  groq: {
    builder   : 'llama-3.3-70b-versatile',
    checker   : 'llama-3.3-70b-versatile',
    researcher: 'llama-3.3-70b-versatile',
    thinker   : 'llama-3.3-70b-versatile',
    planner   : 'llama-3.3-70b-versatile',
    chatter   : 'llama-3.3-70b-versatile',
    decider   : 'llama-3.3-70b-versatile',
    vision    : 'meta-llama/llama-4-scout-17b-16e-instruct',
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
    vision    : 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    default   : 'nvidia/nemotron-3-ultra-550b-a55b:free',
  },
  gemini: {
    vision    : 'gemini-2.5-flash',
    default   : 'gemini-2.5-flash',
  },
  openai: {
    vision    : 'gpt-4o-mini',
    default   : 'gpt-4o-mini',
  },
  ollama: {
    default   : process.env.OLLAMA_MODEL || 'llama3.2',
  },
  local: {
    default   : process.env.EXELYN_LLM_MODEL || process.env.LOCAL_LLM_MODEL || 'local-model',
  },
};

for (const [id, model] of Object.entries(registry.defaults())) {
  if (!ROLE_MODELS[id]) ROLE_MODELS[id] = { default: model };
}

function resolveModel(providerName, role) {
  const roleKey = `MODEL_${String(role || 'default').toUpperCase()}`;
  let configured = process.env[roleKey] || process.env.EXELYN_MODEL;
  // The old test-only virtual model was removed. Ignore stale .env values so
  // an upgrade does not keep sending an unknown model id to every request.
  if (String(configured || '').trim().toLowerCase() === LEGACY_AUTO_MODEL) configured = '';
  const providerModels = ROLE_MODELS[providerName] || ROLE_MODELS.nvidia;
  if (configured) {
    // EXELYN_MODEL belongs to the active provider. A fallback provider must use
    // its own role model instead of receiving a model id it cannot serve.
    if (providerName === currentProvider()) return configured;
    return providerModels[role] || providerModels.default;
  }
  return providerModels[role] || providerModels.default;
}

const MODEL_CHOICES = {
  nvidia: [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3-ultra-550b-a55b',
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

for (const provider of registry.list()) {
  if (!MODEL_CHOICES[provider.id]) MODEL_CHOICES[provider.id] = [provider.defaultModel];
}

const MODEL_FALLBACK_LIMIT = 3;

function isModelFallbackError(err) {
  if (err && err.code === 'REASONING_ONLY') return true;
  const message = String(err && err.message ? err.message : err || '');
  return /respons stream kosong|respons kosong|response kosong|finish_reason=length|reasoning kehabisan token|only returned its thinking|NATIVE_UNSUPPORTED|HTTP (?:400|404|410|422)|model.*(?:not found|unsupported|invalid|end of life)|(?:stream|request|first token|provider) timeout|timed out|timeout setelah|deadline/i.test(message);
}

const SLOW_MODEL = /(?:ultra|550b|large|pro|opus|sonnet|reasoning|thinking)/i;
const FAST_MODEL = /(?:lightning|flash|mini|instant|bolt|turbo|haiku|small|\b8b\b|\b30b\b)/i;

function modelCandidates(providerName, primary, role, options = {}) {
  const first = primary || resolveModel(providerName, role);
  const choices = (MODEL_CHOICES[providerName] || []).filter(Boolean);
  let ordered = [first, ...choices.filter((model) => model !== first)];
  if (options.fast && SLOW_MODEL.test(first)) {
    const fast = choices.find((model) => model !== first && FAST_MODEL.test(model));
    if (fast) ordered = [fast, first, ...choices.filter((model) => model !== first && model !== fast)];
  }
  return ordered.filter(Boolean).slice(0, MODEL_FALLBACK_LIMIT);
}

function getModel(role) {
  return resolveModel(currentProvider(), role);
}

function nextModel(current, options = {}) {
  const providerName = options.provider || currentProvider();
  const choices = (MODEL_CHOICES[providerName] || []).filter(Boolean);
  if (!choices.length) return current;
  const index = choices.indexOf(current);
  if (index === -1) return choices[0];
  return choices[(index + 1) % choices.length];
}

// Fallback order when the primary provider fails
const FALLBACK_ORDER = {
  nvidia    : ['groq', 'openrouter', 'gemini', 'openai'],
  groq      : ['nvidia', 'openrouter', 'gemini', 'openai'],
  openrouter: ['groq', 'nvidia', 'gemini', 'openai'],
  gemini    : ['groq', 'nvidia', 'openrouter', 'openai'],
  openai    : ['groq', 'nvidia', 'openrouter', 'gemini'],
  ollama    : ['groq', 'nvidia', 'openrouter'],
  local     : ['ollama'],
};

for (const provider of registry.list()) {
  if (!FALLBACK_ORDER[provider.id]) {
    FALLBACK_ORDER[provider.id] = ['nvidia', 'openrouter', 'groq', 'gemini', 'github', 'ollama']
      .filter((id) => id !== provider.id);
  }
}

function hasKey(provider) {
  const record = registry.get(provider);
  if (!record || record.retired) return false;
  if (record.auth.includes('none')) return true;
  return Boolean(vault.getKey(provider));
}


function withDeadline(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    const label = timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)}s` : `${timeoutMs}ms`;
    timer = setTimeout(() => reject(new Error(`provider timeout (${label})`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTimeoutProviderError(err) {
  return /(?:first token|stream|provider|request)?\s*timeout|timed out|timeout setelah|deadline/i.test(
    String(err && err.message ? err.message : err || '')
  );
}

function isTransientProviderError(err) {
  const message = String(err && err.message ? err.message : err || '');
  if (/HTTP 4\d\d/.test(message) && !/HTTP (?:408|429)/.test(message)) return false;
  return /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|overloaded|rate.?limit|429|50[234]|respons stream kosong|response kosong/i.test(message);
}

async function retryTransient(fn, options = {}, canRetry = (err) => !isTimeoutProviderError(err)) {
  const retries = timeouts.providerRetries(options);
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= retries || !canRetry(err) || !isTransientProviderError(err)) throw err;
      const delay = timeouts.retryDelay(attempt);
      if (Number(options.deadlineAt) > 0 && Date.now() + delay >= Number(options.deadlineAt)) throw err;
      if (debugEnabled()) console.log(`[router] retry ${attempt}/${retries} after ${safeErrorMessage(err).slice(0, 80)}`);
      await sleep(delay);
    }
  }
  throw lastError;
}

function failureSummary(failures) {
  return failures
    .map(({ provider, error }) => `${provider}: ${safeErrorMessage(error).slice(0, 260)}`)
    .join(' | ');
}

function metricNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function usageTokens(result, prompt, completion) {
  const usage = result && typeof result === 'object' ? result.usage : null;
  const promptTokens = metricNumber(usage?.prompt_tokens ?? usage?.input_tokens) || estimateTokens(prompt);
  const completionTokens = metricNumber(usage?.completion_tokens ?? usage?.output_tokens) || estimateTokens(completion);
  return {
    promptTokens,
    completionTokens,
    cacheReadTokens: metricNumber(usage?.prompt_tokens_details?.cached_tokens ?? usage?.cache_read_input_tokens ?? usage?.cached_tokens),
    cacheWriteTokens: metricNumber(usage?.cache_creation_input_tokens ?? usage?.cache_write_tokens),
    reasoningTokens: metricNumber(usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens),
  };
}

function recordMetric({ operation, provider, model, role, prompt, result, completion, started, ok = true, error = '', cached = false }) {
  try {
    const tokens = usageTokens(result, prompt, completion);
    metrics.record({
      operation,
      provider,
      model,
      role,
      ...tokens,
      latencyMs: Date.now() - started,
      ok,
      cached,
      error: error ? safeErrorMessage(error) : '',
    });
  } catch {}
}

async function call(prompt, options = {}) {
  const provider = options.provider || currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`provider "${provider}" unknown. Select: ${SUPPORTED.join(', ')}`);
  }

  const tryProvider = async (providerName, attempt, timeoutMs) => {
    const p = providerModule(providerName);
    const requested = explicitModel(options);
    const primary = requested && providerName === provider
      ? requested
      : resolveModel(providerName, options.role);
    const models = modelCandidates(providerName, primary, options.role, options);
    let lastError;

    for (const model of models) {
      const started = Date.now();
      const opts = { ...options, model, timeoutMs: timeoutMs || requestTimeout(options), totalTimeoutMs: options.totalTimeoutMs || timeoutMs || requestTimeout(options) };
      const cachePayload = { prompt, role: options.role || 'default', maxTokens: options.maxTokens, temperature: options.temperature };
      const cached = promptCache.get('call', providerName, model, cachePayload, opts);
      if (cached != null) {
        recordMetric({ operation: 'call', provider: providerName, model, role: options.role, prompt, completion: cached, started, cached: true });
        return cached;
      }
      if (debugEnabled()) {
        console.log(`[router] Attempt ${attempt}/6 via ${providerName}, model: ${redactSecrets(model)}`);
      }
      try {
        const result = await retryTransient(() => p.call(prompt, opts), opts);
        promptCache.set('call', providerName, model, cachePayload, result, opts);
        recordMetric({ operation: 'call', provider: providerName, model, role: options.role, prompt, completion: result, started });
        return result;
      } catch (err) {
        recordMetric({ operation: 'call', provider: providerName, model, role: options.role, prompt, started, ok: false, error: err });
        lastError = err;
        if (!isModelFallbackError(err)) throw err;
        if (debugEnabled()) console.log(`[router] ${providerName}/${model} failed: ${safeErrorMessage(err).slice(0, 60)}, try model lain...`);
      }
    }
    throw lastError;
  };

  const keyed = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => name === provider || policy.providerAllowed(registry.get(name)))
    .filter((name) => require('../agent/offline').providerAllowed(name));
  const candidates = keyed.filter((name) => quota.available(name));
  if (candidates.length === 0) {
    throw new Error(keyed.length
      ? `Kuota harian provider habis: ${keyed.map((name) => `${name} (${quota.usage(name)}/${quota.limit(name)})`).join(', ')}. Fill kredit or wait reset harian.`
      : 'No provider with API key. Fill .env or run /setup.');
  }

  const failures = [];
  let attempt = 1;
  const deadline = Date.now() + timeouts.fallbackDeadline(options);
  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failures.push({ provider: candidate, error: new Error('fallback deadline habis') });
      break;
    }
    try {
      quota.record(candidate);
      const attemptTimeout = Math.min(remaining, Number(options.timeoutMs) || requestTimeout(options));
      return await withDeadline(tryProvider(candidate, attempt, attemptTimeout), attemptTimeout);
    } catch (err) {
      failures.push({ provider: candidate, error: err });
      if (debugEnabled()) {
        const suffix = candidate === provider ? ', try fallback...' : '';
        console.log(`[router] ${candidate} failed: ${safeErrorMessage(err).slice(0, 60)}${suffix}`);
      }
      attempt++;
    }
  }

  throw new Error(`All providers failed. ${failures.length ? failureSummary(failures) : 'Check the API key and internet connection.'}`);
}

async function stream(prompt, options = {}, onToken) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`provider "${provider}" unknown. Select: ${SUPPORTED.join(', ')}`);
  }

  const keyed = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter(hasKey)
    .filter((name) => name === provider || policy.providerAllowed(registry.get(name)))
    .filter((name) => require('../agent/offline').providerAllowed(name));
  const candidates = keyed.filter((name) => quota.available(name));
  if (candidates.length === 0) {
    throw new Error(keyed.length
      ? `Kuota harian provider habis: ${keyed.map((name) => `${name} (${quota.usage(name)}/${quota.limit(name)})`).join(', ')}. Fill kredit or wait reset harian.`
      : 'No provider with API key. Fill .env or run /setup.');
  }

  let emitted = false;
  const emit = (token) => {
    emitted = true;
    if (onToken) onToken(token);
  };

  const failures = [];
  const deadline = Date.now() + timeouts.fallbackDeadline(options);
  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failures.push({ provider: candidate, error: new Error('fallback deadline habis') });
      break;
    }
    const p = providerModule(candidate);
    const requested = explicitModel(options);
    const primary = requested && candidate === provider
      ? requested
      : resolveModel(candidate, options.role);
    const models = modelCandidates(candidate, primary, options.role, options);
    let lastError;
    quota.record(candidate);
    for (const model of models) {
      if (emitted) break;
      const started = Date.now();
      const opts = { ...options, model, timeoutMs: Math.min(remaining, requestTimeout(options)), totalTimeoutMs: Math.min(remaining, Number(options.totalTimeoutMs) || requestTimeout(options)), deadlineAt: deadline };
      const cachePayload = { prompt, role: options.role || 'default', maxTokens: options.maxTokens, temperature: options.temperature };
      const cached = promptCache.get('stream', candidate, model, cachePayload, opts);
      if (cached != null) {
        emit(cached);
        recordMetric({ operation: 'stream', provider: candidate, model, role: options.role, prompt, completion: cached, started, cached: true });
        return cached;
      }
      try {
        if (!p.stream) {
          const result = await retryTransient(() => p.call(prompt, opts), opts);
          for (const word of result.split(' ')) {
            emit(word + ' ');
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          promptCache.set('stream', candidate, model, cachePayload, result, opts);
          recordMetric({ operation: 'stream', provider: candidate, model, role: options.role, prompt, completion: result, started });
          return result;
        }
        const result = await p.stream(prompt, opts, emit);
        promptCache.set('stream', candidate, model, cachePayload, result, opts);
        recordMetric({ operation: 'stream', provider: candidate, model, role: options.role, prompt, completion: result, started });
        return result;
      } catch (err) {
        recordMetric({ operation: 'stream', provider: candidate, model, role: options.role, prompt, started, ok: false, error: err });
        lastError = err;
        if (!isModelFallbackError(err)) break;
        if (debugEnabled()) console.log(`[router] stream ${candidate}/${model} failed: ${safeErrorMessage(err).slice(0, 60)}, try model lain...`);
      }
    }
    if (lastError) failures.push({ provider: candidate, error: lastError });
    if (emitted) break;
    if (debugEnabled()) console.log(`[router] stream ${candidate} failed: ${safeErrorMessage(lastError).slice(0, 60)}`);
  }

  throw new Error(`All providers failed. ${failures.length ? failureSummary(failures) : 'Check the API key and internet connection.'}`);
}

function hasAnyProvider() {
  return SUPPORTED.some((name) => {
    const provider = registry.get(name);
    if (!provider || provider.local) return false;
    if (name === 'custom') return Boolean(process.env.EXELYN_CUSTOM_BASE_URL) && policy.providerAllowed(provider);
    return hasKey(name) && policy.providerAllowed(provider);
  }) || currentProvider() === 'ollama' || currentProvider() === 'local';
}

function providerHasNative(providerName) {
  if (!hasKey(providerName)) return false;
  try {
    return typeof providerModule(providerName).chat === 'function';
  } catch {
    return false;
  }
}

function supportsNativeTools(providerName) {
  if (providerName) return providerHasNative(providerName);
  const current = currentProvider();
  return [current, ...(FALLBACK_ORDER[current] || [])]
    .filter(hasKey)
    .filter((name) => name === current || policy.providerAllowed(registry.get(name)))
    .filter((name) => quota.available(name))
    .some(providerHasNative);
}

async function chat(messages, options = {}) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`provider "${provider}" unknown. Select: ${SUPPORTED.join(', ')}`);
  }
  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter((name) => name !== provider || hasKey(provider))
    .filter(hasKey)
    .filter((name) => name === provider || policy.providerAllowed(registry.get(name)))
    .filter((name) => require('../agent/offline').providerAllowed(name))
    .filter(providerHasNative)
    .filter((name) => quota.available(name));
  if (!candidates.length) {
    const error = new Error(hasAnyProvider()
      ? 'Provider aktif belum mendukung native tool calls. Pilih provider atau model lain di Pengaturan.'
      : 'Belum ada provider AI aktif. Buka Pengaturan dan isi API key.');
    error.code = 'NATIVE_UNSUPPORTED';
    throw error;
  }
  const failures = [];
  const deadline = Date.now() + timeouts.fallbackDeadline(options);
  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const module = providerModule(candidate);
    const requested = explicitModel(options);
    const primary = requested && candidate === provider
      ? requested
      : resolveModel(candidate, options.role);
    const models = modelCandidates(candidate, primary, options.role, options);
    let lastError;
    quota.record(candidate);
    for (const model of models) {
      const started = Date.now();
      const promptText = JSON.stringify(messages);
      const opts = { ...options, model, timeoutMs: Math.min(remaining, requestTimeout(options)) };
      const cachePayload = { messages, role: options.role || 'default', maxTokens: options.maxTokens, temperature: options.temperature, toolChoice: options.toolChoice, tools: options.tools || null };
      const cacheOptions = { ...opts, cacheTools: true };
      const cached = promptCache.get('chat', candidate, model, cachePayload, cacheOptions);
      if (cached != null) {
        recordMetric({ operation: 'chat', provider: candidate, model, role: options.role, prompt: promptText, result: cached, completion: cached?.content, started, cached: true });
        return cached;
      }
      try {
        const result = await withDeadline(
          retryTransient(() => module.chat(messages, opts), opts),
          Math.min(remaining, requestTimeout(options))
        );
        promptCache.set('chat', candidate, model, cachePayload, result, cacheOptions);
        recordMetric({ operation: 'chat', provider: candidate, model, role: options.role, prompt: promptText, result, completion: result?.content, started });
        return result;
      } catch (err) {
        recordMetric({ operation: 'chat', provider: candidate, model, role: options.role, prompt: promptText, started, ok: false, error: err });
        lastError = err;
        if (!isModelFallbackError(err)) break;
        if (debugEnabled()) console.log(`[router] chat ${candidate}/${model} failed: ${safeErrorMessage(err).slice(0, 60)}, try model lain...`);
      }
    }
    if (lastError) failures.push({ provider: candidate, error: lastError });
  }
  const lastError = failures.at(-1)?.error || null;
  const error = new Error(`All native providers failed. ${failures.length ? failureSummary(failures) : 'No provider responded.'}`);
  error.code = failures.length ? 'PROVIDER_FAILED' : 'NATIVE_UNSUPPORTED';
  error.cause = lastError;
  throw error;
}

async function chatStream(messages, options = {}, onDelta, onReset) {
  const provider = currentProvider();
  if (!SUPPORTED.includes(provider)) {
    throw new Error(`provider "${provider}" unknown. Select: ${SUPPORTED.join(', ')}`);
  }
  const emitReasoning = (result) => {
    const value = result && (result.reasoning_content || result.reasoning || result.message?.reasoning_content);
    if (!value || typeof options.onReasoning !== 'function') return;
    try { options.onReasoning(String(value)); } catch {}
  };
  const candidates = [provider, ...(FALLBACK_ORDER[provider] || [])]
    .filter((name) => name !== provider || hasKey(provider))
    .filter(hasKey)
    .filter((name) => name === provider || policy.providerAllowed(registry.get(name)))
    .filter((name) => require('../agent/offline').providerAllowed(name))
    .filter(providerHasNative)
    .filter((name) => quota.available(name));
  if (!candidates.length) {
    const error = new Error(hasAnyProvider()
      ? 'Provider aktif belum mendukung native tool calls. Pilih provider atau model lain di Pengaturan.'
      : 'Belum ada provider AI aktif. Buka Pengaturan dan isi API key.');
    error.code = 'NATIVE_UNSUPPORTED';
    throw error;
  }
  const failures = [];
  const deadline = Date.now() + timeouts.fallbackDeadline(options);
  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const module = providerModule(candidate);
    const requested = explicitModel(options);
    const primary = requested && candidate === provider
      ? requested
      : resolveModel(candidate, options.role);
    const models = modelCandidates(candidate, primary, options.role, options);
    let lastError;
    quota.record(candidate);
    for (const model of models) {
      const started = Date.now();
      const promptText = JSON.stringify(messages);
      let emittedThisAttempt = false;
      let opts = null;
      try {
        const slowModel = SLOW_MODEL.test(model);
        const firstTokenTimeoutMs = Number.isFinite(Number(options.firstTokenTimeoutMs))
          ? Number(options.firstTokenTimeoutMs)
          : slowModel ? timeouts.slowFirstTokenTimeout() : undefined;
        opts = { ...options, model, timeoutMs: Math.min(remaining, requestTimeout(options)), totalTimeoutMs: Math.min(remaining, Number(options.totalTimeoutMs) || requestTimeout(options)), deadlineAt: deadline, ...(firstTokenTimeoutMs ? { firstTokenTimeoutMs } : {}) };
        const cachePayload = { messages, role: options.role || 'default', maxTokens: options.maxTokens, temperature: options.temperature, toolChoice: options.toolChoice, tools: options.tools || null };
        const cacheOptions = { ...opts, cacheTools: true };
        const cached = promptCache.get('chatStream', candidate, model, cachePayload, cacheOptions);
        if (cached != null) {
          emitReasoning(cached);
          if (cached.content && typeof onDelta === 'function') {
            try { onDelta(cached.content); } catch {}
          }
          recordMetric({ operation: 'chatStream', provider: candidate, model, role: options.role, prompt: promptText, result: cached, completion: cached?.content, started, cached: true });
          return cached;
        }
        let result;
        const emit = (delta) => {
          emittedThisAttempt = true;
          if (typeof onDelta === 'function') onDelta(delta);
        };
        if (typeof module.chatStream === 'function') {
          result = await retryTransient(
            () => module.chatStream(messages, opts, emit, onReset),
            opts,
            (err) => !emittedThisAttempt && !isTimeoutProviderError(err)
          );
        } else {
          result = await retryTransient(() => module.chat(messages, opts), opts);
          emitReasoning(result);
          if (result?.content && typeof onDelta === 'function') {
            try {
              onDelta(result.content);
            } catch {}
          }
        }
        promptCache.set('chatStream', candidate, model, cachePayload, result, cacheOptions);
        recordMetric({ operation: 'chatStream', provider: candidate, model, role: options.role, prompt: promptText, result, completion: result?.content, started });
        return result;
      } catch (err) {
        recordMetric({ operation: 'chatStream', provider: candidate, model, role: options.role, prompt: promptText, started, ok: false, error: err });
        lastError = err;
        // A stalled streaming connection is often transport-specific. Retry
        // once with the non-streaming endpoint before burning the fallback
        // deadline on another model.
        if (isTimeoutProviderError(err) && !emittedThisAttempt && typeof module.chat === 'function') {
          try {
            const fallback = await withDeadline(
              module.chat(messages, { ...opts, stream: false }),
              Math.min(remaining, requestTimeout(options))
            );
            emitReasoning(fallback);
            if (fallback?.content && typeof onDelta === 'function') {
              try { onDelta(fallback.content); } catch {}
            }
            recordMetric({ operation: 'chatStreamFallback', provider: candidate, model, role: options.role, prompt: promptText, result: fallback, completion: fallback?.content, started });
            return fallback;
          } catch {
            // Keep the original stream error for model-fallback decisions.
            // The non-stream attempt is an optimization, not a replacement
            // for the normal model fallback path.
          }
        }
        if (typeof onReset === 'function') {
          try {
            onReset();
          } catch {}
        }
        if (!isModelFallbackError(err)) break;
        if (debugEnabled()) console.log(`[router] chatStream ${candidate}/${model} failed: ${safeErrorMessage(err).slice(0, 60)}, try model lain...`);
      }
    }
    if (lastError) failures.push({ provider: candidate, error: lastError });
  }
  const lastError = failures.at(-1)?.error || null;
  const error = new Error(`All native providers failed. ${failures.length ? failureSummary(failures) : 'No provider responded.'}`);
  error.code = failures.length ? 'PROVIDER_FAILED' : 'NATIVE_UNSUPPORTED';
  error.cause = lastError;
  throw error;
}

function isFreeModel(model) {
  return catalog.isFreeModelId(model);
}

module.exports = { call, stream, chat, chatStream, supportsNativeTools, isFreeModel, getModel, resolveModel, nextModel, currentProvider, hasKey, hasAnyProvider, ROLE_MODELS, MODEL_CHOICES, SUPPORTED };
