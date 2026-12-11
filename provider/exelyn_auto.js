'use strict';

const https = require('https');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');

const ALIAS = 'exelyn-auto/free';
const BASE_URL = 'https://integrate.api.nvidia.com/v1';
const HOST = 'integrate.api.nvidia.com';
const CHAT_PATH = '/v1/chat/completions';
const RETRY_DELAY_MS = 600;
const TIMEOUT_MS = 45000;
const TOTAL_TIMEOUT_MS = 60000;
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

// Logical model names are kept in the order requested by the product spec.
// NVIDIA's live catalog exposes slightly different IDs for the same families.
const MODEL_CHAIN = [
  {
    logical: 'nvidia/nemotron-3.5-lightning-30b',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    thinking: false,
  },
  {
    logical: 'deepseek-ai/deepseek-v4.1-flash',
    model: 'nvidia/nemotron-3.5-bolt-e4b',
  },
  {
    logical: 'meta/llama-3.1-8b-instruct',
    model: 'poolside/laguna-xs-2.1',
  },
  {
    logical: 'moonshotai/kimi-k2.6',
    model: 'moonshotai/kimi-k3.1-pro',
  },
  {
    logical: 'emergency',
    model: 'mistralai/mistral-large-4-1t-a52b',
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAutoModel(model) {
  return (
    String(model || '')
      .trim()
      .toLowerCase() === ALIAS
  );
}

function buildMessages(prompt, options = {}) {
  if (Array.isArray(options.messages)) return options.messages;
  if (options.systemPrompt) {
    return [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ];
  }
  return [{ role: 'user', content: prompt }];
}

function buildPayload(entry, prompt, options = {}, stream = false) {
  const payload = {
    model: entry.model,
    messages: buildMessages(prompt, options),
    max_tokens: options.maxTokens || 1024,
    temperature: options.temperature ?? 0.7,
    stream: Boolean(stream),
  };
  if (options.topP != null) payload.top_p = options.topP;
  if (options.tools) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  if (entry.thinking === false) payload.thinking = false;
  return payload;
}

function errorDetail(body) {
  try {
    const json = JSON.parse(body);
    return redactSecrets(
      json.error?.message || json.error || json.message || body
    ).slice(0, 240);
  } catch {
    return redactSecrets(body || 'respons kosong').slice(0, 240);
  }
}

function httpError(status, body) {
  const error = new Error(`NVIDIA HTTP ${status}: ${errorDetail(body)}`);
  error.statusCode = status;
  error.retryable = RETRYABLE_STATUS.has(status);
  return error;
}

function mergeToolCalls(target, deltas) {
  for (const delta of deltas || []) {
    const index = delta.index || 0;
    const current = target[index] || {
      id: '',
      type: 'function',
      function: { name: '', arguments: '' },
    };
    if (delta.id) current.id = delta.id;
    if (delta.type) current.type = delta.type;
    if (delta.function?.name) current.function.name += delta.function.name;
    if (delta.function?.arguments)
      current.function.arguments += delta.function.arguments;
    target[index] = current;
  }
}

function request(entry, prompt, options, stream, onChunk) {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.NVIDIA_API_KEY;
    if (!apiKey) {
      reject(new Error('NVIDIA_API_KEY belum di-set di .env'));
      return;
    }

    const body = JSON.stringify(buildPayload(entry, prompt, options, stream));
    const req = https.request(
      {
        hostname: HOST,
        path: CHAT_PATH,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let raw = '';
        let buffer = '';
        const status = res.statusCode || 0;
        const isOk = status >= 200 && status < 300;
        let text = '';
        let chunks = [];
        const toolCalls = [];

        const handleSseLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) return;
          const data = trimmed.slice(5).trim();
          if (!data || data === '[DONE]') return;
          try {
            const json = JSON.parse(data);
            const delta = json.choices?.[0]?.delta || {};
            if (delta.content) {
              text += delta.content;
              chunks.push(delta.content);
              if (onChunk) onChunk(delta.content);
            }
            if (delta.tool_calls) mergeToolCalls(toolCalls, delta.tool_calls);
          } catch {}
        };

        res.on('data', (chunk) => {
          const value = chunk.toString();
          raw += value;
          if (!stream) return;
          buffer += value;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) handleSseLine(line);
        });

        res.on('end', () => {
          if (!isOk) {
            reject(httpError(status, raw));
            return;
          }

          if (stream) {
            if (buffer) handleSseLine(buffer);
            if (!text && toolCalls.length === 0) {
              reject(new Error('NVIDIA: respons stream kosong'));
              return;
            }
            resolve({ text, chunks, toolCalls, model: entry.model });
            return;
          }

          try {
            const json = JSON.parse(raw);
            if (json.error) {
              reject(httpError(status, raw));
              return;
            }
            const message = json.choices?.[0]?.message;
            const content = message?.content || '';
            const calls = message?.tool_calls || [];
            if (!content && calls.length === 0) {
              reject(new Error('NVIDIA: respons kosong'));
              return;
            }
            resolve({
              text: content,
              chunks: content ? [content] : [],
              toolCalls: calls,
              message,
              model: json.model || entry.model,
            });
          } catch (err) {
            reject(
              new Error(
                `NVIDIA: gagal membaca respons (${safeErrorMessage(err)})`
              )
            );
          }
        });

        res.on('error', (err) =>
          reject(
            new Error(
              `NVIDIA: koneksi stream terputus (${safeErrorMessage(err)})`
            )
          )
        );
      }
    );

    req.on('error', (err) =>
      reject(new Error(`NVIDIA: koneksi gagal (${safeErrorMessage(err)})`))
    );
    req.setTimeout(options.timeoutMs || TIMEOUT_MS, () => {
      req.destroy(
        new Error(
          `NVIDIA: timeout (${(options.timeoutMs || TIMEOUT_MS) / 1000}s)`
        )
      );
    });
    req.write(body);
    req.end();
  });
}

async function run(prompt, options = {}, stream = false, onToken = null) {
  let lastError = null;
  const requestImpl = options.request || request;
  const startedAt = Date.now();
  const totalTimeoutMs = Number(options.totalTimeoutMs) > 0 ? Number(options.totalTimeoutMs) : TOTAL_TIMEOUT_MS;

  for (let index = 0; index < MODEL_CHAIN.length; index++) {
    const entry = MODEL_CHAIN[index];
    const isLast = index === MODEL_CHAIN.length - 1;
    const remaining = totalTimeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      lastError = lastError || new Error(`timeout total ${Math.round(totalTimeoutMs / 1000)}s`);
      break;
    }
    const attemptOptions = {
      ...options,
      timeoutMs: Math.min(Number(options.timeoutMs) || TIMEOUT_MS, remaining),
    };
    let attemptTimer = null;
    try {
      const result = await Promise.race([
        requestImpl(entry, prompt, attemptOptions, stream),
        new Promise((_, reject) => {
          attemptTimer = setTimeout(() => reject(new Error(`NVIDIA: timeout (${Math.round(attemptOptions.timeoutMs / 1000)}s)`)), attemptOptions.timeoutMs);
        }),
      ]);
      // Buffer stream chunks until a model succeeds, so a failed model cannot
      // leave duplicate partial output in the transcript before fallback.
      if (stream && onToken) {
        for (const chunk of result.chunks || []) {
          try {
            onToken(chunk);
          } catch {}
        }
      }
      return result;
    } catch (err) {
      lastError = err;
      if (!isLast) await sleep(options.retryDelayMs ?? RETRY_DELAY_MS);
    } finally {
      if (attemptTimer) clearTimeout(attemptTimer);
    }
  }

  throw new Error(
    `Semua model exelyn-auto/free gagal. ${safeErrorMessage(lastError) || 'Cek koneksi internet dan API key NVIDIA.'}`
  );
}

async function call(prompt, options = {}) {
  const result = await run(prompt, options, false);
  return result.text.trim();
}

async function stream(prompt, options = {}, onToken) {
  const result = await run(prompt, options, true, onToken);
  return result.text.trim();
}

async function chat(messages, options = {}) {
  const result = await run(
    null,
    { ...options, messages: Array.isArray(messages) ? messages : [] },
    false
  );
  return {
    content: result.text || null,
    tool_calls: result.toolCalls || [],
    message: result.message,
    model: result.model,
  };
}

// Live streaming variant for the interactive loop: tokens reach the UI as they
// arrive, and onReset tells the caller to discard partial text when a model
// fails and the chain falls through to the next one.
async function chatStream(messages, options = {}, onDelta, onReset) {
  const startedAt = Date.now();
  const totalTimeoutMs = Number(options.totalTimeoutMs) > 0 ? Number(options.totalTimeoutMs) : TOTAL_TIMEOUT_MS;
  let lastError = null;

  for (let index = 0; index < MODEL_CHAIN.length; index++) {
    const entry = MODEL_CHAIN[index];
    const isLast = index === MODEL_CHAIN.length - 1;
    const remaining = totalTimeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      lastError = lastError || new Error(`timeout total ${Math.round(totalTimeoutMs / 1000)}s`);
      break;
    }
    const attemptOptions = {
      ...options,
      timeoutMs: Math.min(Number(options.timeoutMs) || TIMEOUT_MS, remaining),
    };
    let attemptTimer = null;
    let emitted = false;
    try {
      const result = await Promise.race([
        request(entry, null, attemptOptions, true, (chunk) => {
          emitted = true;
          if (typeof onDelta === 'function') {
            try {
              onDelta(chunk);
            } catch {}
          }
        }),
        new Promise((_, reject) => {
          attemptTimer = setTimeout(
            () => reject(new Error(`NVIDIA: timeout (${Math.round(attemptOptions.timeoutMs / 1000)}s)`)),
            attemptOptions.timeoutMs
          );
        }),
      ]);
      return {
        content: result.text || null,
        tool_calls: result.toolCalls || [],
        message: { content: result.text || null, tool_calls: result.toolCalls || [] },
        model: result.model || entry.model,
      };
    } catch (err) {
      lastError = err;
      if (emitted && typeof onReset === 'function') {
        try {
          onReset();
        } catch {}
      }
      if (!isLast) await sleep(options.retryDelayMs ?? RETRY_DELAY_MS);
    } finally {
      if (attemptTimer) clearTimeout(attemptTimer);
    }
  }

  throw new Error(
    `Semua model exelyn-auto/free gagal. ${safeErrorMessage(lastError) || 'Cek koneksi internet dan API key NVIDIA.'}`
  );
}

module.exports = {
  ALIAS,
  BASE_URL,
  HOST,
  MODEL_CHAIN,
  RETRYABLE_STATUS,
  RETRY_DELAY_MS,
  TIMEOUT_MS,
  TOTAL_TIMEOUT_MS,
  isAutoModel,
  buildMessages,
  buildPayload,
  mergeToolCalls,
  call,
  stream,
  chat,
  chatStream,
  run,
};
