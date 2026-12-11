'use strict';

const https = require('https');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');
const { debugEnabled } = require('../utils/debug');

const MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const MAX_TOKENS = 2048;
const REASONING_TOKENS = 4096;

function needsReasoningBudget(model) {
  return /reasoning|omni|(?:^|[-/])vl(?:$|[-/])|super-vl/i.test(String(model || ''));
}

function tokenBudget(model, requested) {
  const value = Math.max(1, Number(requested) || MAX_TOKENS);
  return needsReasoningBudget(model) ? Math.max(value, REASONING_TOKENS) : value;
}

function shouldFallbackModel(err) {
  return /respons stream kosong|reasoning kehabisan token|finish_reason=length|HTTP (?:400|404|422)|model.*(?:not found|unsupported|invalid)|(?:stream|request|first token|provider) timeout|timed out|timeout setelah|deadline/i.test(
    String(err && err.message ? err.message : err)
  );
}
const MAX_RETRY = 2;
const RETRY_DELAY = 500;
const TIMEOUT_MS = Math.max(5000, Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 20000);

function timeoutMs(options = {}) { return Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || TIMEOUT_MS); }
function retryCount(options = {}) { return Math.max(1, Number(options.retries ?? process.env.EXELYN_PROVIDER_RETRIES) || MAX_RETRY); }

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function buildPayload(model, options = {}, stream = false) {
  const payload = {
    model,
    messages: Array.isArray(options.messages)
      ? options.messages
      : options.systemPrompt
        ? [
          { role: 'system', content: options.systemPrompt },
          { role: 'user', content: options.prompt || '' },
        ]
        : [{ role: 'user', content: options.prompt || '' }],
    max_tokens: tokenBudget(model, options.maxTokens || 1024),
    temperature: options.temperature ?? 0.7,
    stream: Boolean(stream),
  };
  if (options.topP != null) payload.top_p = options.topP;
  if (options.tools) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  return payload;
}

async function callOnce(prompt, options = {}) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) throw new Error('NVIDIA_API_KEY belum di-set di .env');

  const messages = options.systemPrompt
    ? [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model: options.model || MODEL,
    messages,
    max_tokens: tokenBudget(options.model || MODEL, options.maxTokens || MAX_TOKENS),
    temperature: options.temperature ?? 0.7,
    stream: false,
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'integrate.api.nvidia.com',
        path: '/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (json.error)
              return reject(
                new Error(
                  `NVIDIA error: ${json.error.message || JSON.stringify(json.error)}`
                )
              );
            const message = json.choices?.[0]?.message || {};
            const text = message.content || message.reasoning_content || message.reasoning;
            if (!text) {
              const finish = json.choices?.[0]?.finish_reason || 'unknown';
              return reject(new Error(`NVIDIA: respons kosong (finish_reason=${finish})`));
            }
            resolve(text.trim());
          } catch {
            reject(
              new Error(
                `Parse error (HTTP ${res.statusCode}): ${data.slice(0, 300)}`
              )
            );
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs(options), () =>
      req.destroy(new Error(`NVIDIA: timeout (${timeoutMs(options) / 1000}s)`))
    );
    req.write(body);
    req.end();
  });
}

async function call(prompt, options = {}) {
  let lastErr;
  const maxRetry = retryCount(options);
  for (let i = 1; i <= maxRetry; i++) {
    try {
      return await callOnce(prompt, options);
    } catch (err) {
      lastErr = err;
      const isRetryable =
        /ECONNRESET|ECONNREFUSED|socket hang up|response kosong|rate.limit|429|503/i.test(
          err.message
        );
      if (!isRetryable || i === maxRetry) break;
      if (debugEnabled()) {
        console.log(
          `[nvidia] Attempt ${i}/${maxRetry} gagal: ${err.message}, retry dalam ${(RETRY_DELAY * i) / 1000}s...`
        );
      }
      await sleep(RETRY_DELAY * i);
    }
  }
  if (debugEnabled()) {
    console.error('[nvidia] Gagal setelah ' + MAX_RETRY + 'x retry:', lastErr.message);
  }
  throw new Error(`NVIDIA gagal: ${safeErrorMessage(lastErr) || 'tidak ada respons'}`);
}

async function chat(messages, options = {}) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) throw new Error('NVIDIA_API_KEY belum di-set di .env');

  const payload = buildPayload(options.model || MODEL, { ...options, messages }, false);
  const body = JSON.stringify(payload);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'integrate.api.nvidia.com',
        path: '/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`NVIDIA HTTP ${res.statusCode}: ${redactSecrets(data).slice(0, 240)}`));
            return;
          }
          try {
            const json = JSON.parse(data);
            if (json.error) {
              reject(new Error(`NVIDIA error: ${redactSecrets(json.error.message || json.error)}`));
              return;
            }
            const message = json.choices?.[0]?.message;
            if (!message) {
              reject(new Error('NVIDIA: respons kosong (tidak ada message)'));
              return;
            }
            const toolCalls = message.tool_calls || [];
            const content = message.content || message.reasoning_content || message.reasoning || null;
            if (!content && !toolCalls.length) {
              const finish = json.choices?.[0]?.finish_reason || 'unknown';
              reject(new Error(`NVIDIA: respons kosong (finish_reason=${finish})`));
              return;
            }
            resolve({
              content,
              tool_calls: toolCalls,
              message,
              model: json.model || payload.model,
            });
          } catch (err) {
            reject(new Error(`NVIDIA: parse error (${safeErrorMessage(err)})`));
          }
        });
      }
    );
    req.on('error', (err) => reject(new Error(`NVIDIA: koneksi gagal (${safeErrorMessage(err)})`)));
    req.setTimeout(timeoutMs(options), () => req.destroy(new Error(`NVIDIA: timeout (${timeoutMs(options) / 1000}s)`)));
    req.write(body);
    req.end();
  });
}

async function stream(prompt, options = {}, onToken) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) throw new Error('NVIDIA_API_KEY belum di-set di .env');

  const messages = options.systemPrompt
    ? [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model: options.model || MODEL,
    messages,
    max_tokens: tokenBudget(options.model || MODEL, options.maxTokens || 1024),
    temperature: options.temperature ?? 0.7,
    stream: true,
  });

  return new Promise((resolve, reject) => {
    let fullText = '',
      buffer = '';
    const req = https.request(
      {
        hostname: 'integrate.api.nvidia.com',
        path: '/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        res.on('data', (chunk) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop();
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
              const delta = JSON.parse(data).choices?.[0]?.delta || {};
              const token = delta.content || delta.reasoning_content || delta.reasoning || '';
              if (token) {
                fullText += token;
                if (onToken) onToken(token);
              }
            } catch {}
          }
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`NVIDIA HTTP ${res.statusCode}: ${redactSecrets(fullText).slice(0, 240)}`));
            return;
          }
          if (!fullText.trim()) {
            reject(new Error('NVIDIA: respons stream kosong'));
            return;
          }
          resolve(fullText.trim());
        });
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs(options), () =>
      req.destroy(new Error('NVIDIA stream timeout'))
    );
    req.write(body);
    req.end();
  });
}

async function chatStream(messages, options = {}, onDelta, onReset) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) throw new Error('NVIDIA_API_KEY belum di-set di .env');

  const requested = options.model || MODEL;
  let models = [requested, MODEL, 'nvidia/nemotron-3.5-bolt-e4b', 'nvidia/nemotron-3-ultra-550b-a55b']
    .filter((model, index, list) => list.indexOf(model) === index);
  if (options.fast && /(?:ultra|550b|large|pro)/i.test(requested)) {
    models = [MODEL, ...models.filter((model) => model !== MODEL)];
  }
  let lastError;
  for (let index = 0; index < models.length; index++) {
    const model = models[index];
    const payload = buildPayload(model, { ...options, messages }, true);
    try {
      const result = await require('./chat_stream').chatStream({
        hostname: 'integrate.api.nvidia.com',
        path: '/v1/chat/completions',
        headers: { Authorization: `Bearer ${apiKey}` },
        payload,
        onDelta,
        timeoutMs: Math.min(
          Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 20000,
          120000
        ),
      });
      return { ...result, model: payload.model };
    } catch (err) {
      lastError = err;
      const timedOut = /timeout|timed out|deadline/i.test(String(err && err.message ? err.message : err));
      if (shouldFallbackModel(err) && !timedOut) {
        if (typeof onReset === 'function') {
          try { onReset(); } catch {}
        }
        try {
          const result = await module.exports.chat(messages, { ...options, model });
          if (result.content && typeof onDelta === 'function') {
            try { onDelta(result.content); } catch {}
          }
          return result;
        } catch (chatError) {
          lastError = chatError;
        }
      }
      if (index === models.length - 1 || !shouldFallbackModel(err)) break;
    }
  }
  throw lastError;
}

module.exports = { call, stream, chat, chatStream };
