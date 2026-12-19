'use strict';

const https = require('https');
const http = require('http');
const endpoint = require('./nvidia_endpoint');
const { redactSecrets, safeErrorMessage } = require('../utils/redact');
const { debugEnabled } = require('../utils/debug');
const timeouts = require('../utils/timeouts');
const { contentOf, reasoningOf, looksLikeThinking, reasoningOnlyError, createThinkingGuard } = require('./reasoning');

const MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const DEFAULT_MODEL = () => process.env.NIM_MODEL || process.env.NVIDIA_MODEL || MODEL;
const MAX_TOKENS = 2048;
const REASONING_TOKENS = 4096;

function needsReasoningBudget(model) {
  return /reasoning|thinking|omni|nemotron|deepseek-r1|qwen3|(?:^|[-/])vl(?:$|[-/])|super-vl|a3b|a12b|a55b/i.test(String(model || ''));
}

function tokenBudget(model, requested) {
  const value = Math.max(1, Number(requested) || MAX_TOKENS);
  return needsReasoningBudget(model) ? Math.max(value, REASONING_TOKENS) : value;
}

function shouldFallbackModel(err) {
  return /empty response stream|Respons stream kosong|reasoning kehabisan token|reasoning-loop|only returned its thinking|finish_reason=length|HTTP (?:400|404|422)|model.*(?:not found|unsupported|invalid)|(?:stream|request|first token|provider) timeout|timed out|timeout setelah|deadline/i.test(
    String(err && err.message ? err.message : err)
  );
}
const MAX_RETRY = 2;
const RETRY_DELAY = 500;
const TIMEOUT_MS = timeouts.requestTimeout();

function timeoutMs(options = {}) { return Math.max(5000, Number(options.timeoutMs) || TIMEOUT_MS); }
function retryCount(options = {}) { return Math.max(1, Number(options.retries ?? process.env.EXELYN_PROVIDER_RETRIES) || MAX_RETRY); }

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Qwen and other reasoning models spend the whole budget on hidden thinking
// tokens unless the chat template is told to answer directly.
const THINKING_MODEL = /(qwen3|qwen4|reasoning|thinking)/i;
function thinkingOff(model) {
  if (String(process.env.EXELYN_ENABLE_THINKING || '') === '1') return {};
  return THINKING_MODEL.test(String(model || '')) ? { chat_template_kwargs: { enable_thinking: false } } : {};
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
    ...thinkingOff(model),
  };
  if (options.topP != null) payload.top_p = options.topP;
  if (options.tools) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  return payload;
}

async function callOnce(prompt, options = {}) {
  const apiKey = endpoint.apiKey();
  if (!apiKey && !endpoint.isLocal()) throw new Error(endpoint.missingKeyMessage());
  const target = endpoint.chat();
  const lib = target.protocol === 'http:' ? http : https;

  const messages = options.systemPrompt
    ? [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model: options.model || DEFAULT_MODEL(),
    messages,
    max_tokens: tokenBudget(options.model || DEFAULT_MODEL(), options.maxTokens || MAX_TOKENS),
    temperature: options.temperature ?? 0.7,
    ...thinkingOff(options.model || DEFAULT_MODEL()),
    stream: false,
  });

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: target.path,
        method: 'POST',
        headers: {
          ...endpoint.headers(apiKey),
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
            const finish = json.choices?.[0]?.finish_reason || 'unknown';
            const text = contentOf(message).trim();
            if (!text) {
              if (reasoningOf(message).trim()) return reject(reasoningOnlyError('NVIDIA', finish));
              return reject(new Error(`NVIDIA: empty response (finish_reason=${finish})`));
            }
            if (looksLikeThinking(text)) return reject(reasoningOnlyError('NVIDIA', finish));
            resolve(text);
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
  let attemptOptions = options;
  const maxRetry = retryCount(options);
  for (let i = 1; i <= maxRetry; i++) {
    try {
      return await callOnce(prompt, attemptOptions);
    } catch (err) {
      lastErr = err;
      const reasoningOnly = err && err.code === 'REASONING_ONLY';
      const isRetryable = reasoningOnly ||
        /ECONNRESET|ECONNREFUSED|socket hang up|empty response|Respons stream kosong|rate.limit|429|503/i.test(
          err.message
        );
      if (!isRetryable || i === maxRetry) break;
      if (reasoningOnly) {
        const requested = Number(attemptOptions.maxTokens) || 0;
        attemptOptions = { ...attemptOptions, maxTokens: Math.max(2048, requested * 4, REASONING_TOKENS) };
      }
      if (debugEnabled()) {
        console.log(
          `[nvidia] Attempt ${i}/${maxRetry} failed: ${err.message}, retry inside ${(RETRY_DELAY * i) / 1000}s...`
        );
      }
      await sleep(RETRY_DELAY * i);
    }
  }
  if (debugEnabled()) {
    console.error('[nvidia] Failed after ' + MAX_RETRY + ' retries:', lastErr.message);
  }
  throw new Error(`NVIDIA failed: ${safeErrorMessage(lastErr) || 'no response'}`);
}

async function chatOnce(messages, options = {}) {
  const apiKey = endpoint.apiKey();
  if (!apiKey && !endpoint.isLocal()) throw new Error(endpoint.missingKeyMessage());
  const target = endpoint.chat();
  const lib = target.protocol === 'http:' ? http : https;

  const payload = buildPayload(options.model || DEFAULT_MODEL(), { ...options, messages }, false);
  const body = JSON.stringify(payload);

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: target.path,
        method: 'POST',
        headers: {
          ...endpoint.headers(apiKey),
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
              reject(new Error('NVIDIA: empty response (none message)'));
              return;
            }
            const toolCalls = message.tool_calls || [];
            const finish = json.choices?.[0]?.finish_reason || 'unknown';
            const content = contentOf(message).trim() || null;
            if (!content && !toolCalls.length) {
              if (reasoningOf(message).trim()) reject(reasoningOnlyError('NVIDIA', finish));
              else reject(new Error(`NVIDIA: empty response (finish_reason=${finish})`));
              return;
            }
            if (looksLikeThinking(content)) {
              reject(reasoningOnlyError('NVIDIA', finish));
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
    req.on('error', (err) => reject(new Error(`NVIDIA: connection failed (${safeErrorMessage(err)})`)));
    req.setTimeout(timeoutMs(options), () => req.destroy(new Error(`NVIDIA: timeout (${timeoutMs(options) / 1000}s)`)));
    req.write(body);
    req.end();
  });
}

async function chat(messages, options = {}) {
  try {
    return await chatOnce(messages, options);
  } catch (err) {
    if (err && err.code === 'REASONING_ONLY') {
      const requested = Number(options.maxTokens) || 0;
      return chatOnce(messages, { ...options, maxTokens: Math.max(2048, requested * 4, REASONING_TOKENS) });
    }
    throw err;
  }
}

async function streamOnce(prompt, options = {}, onToken) {
  const apiKey = endpoint.apiKey();
  if (!apiKey && !endpoint.isLocal()) throw new Error(endpoint.missingKeyMessage());
  const target = endpoint.chat();
  const lib = target.protocol === 'http:' ? http : https;

  const messages = options.systemPrompt
    ? [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model: options.model || DEFAULT_MODEL(),
    messages,
    max_tokens: tokenBudget(options.model || DEFAULT_MODEL(), options.maxTokens || 1024),
    temperature: options.temperature ?? 0.7,
    stream: true,
    ...thinkingOff(options.model || DEFAULT_MODEL()),
  });

  return new Promise((resolve, reject) => {
    let fullText = '',
      reasoning = '',
      finishReason = null,
      buffer = '';
    const guard = createThinkingGuard(onToken);
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: target.path,
        method: 'POST',
        headers: {
          ...endpoint.headers(apiKey),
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
              const choice = JSON.parse(data).choices?.[0] || {};
              if (choice.finish_reason) finishReason = choice.finish_reason;
              const delta = choice.delta || {};
              const token = delta.content || '';
              if (token) {
                fullText += token;
                guard.push(token);
              }
              const thinking = delta.reasoning_content || delta.reasoning || '';
              if (thinking) reasoning += thinking;
            } catch {}
          }
        });
        res.on('end', () => {
          guard.flush();
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`NVIDIA HTTP ${res.statusCode}: ${redactSecrets(fullText).slice(0, 240)}`));
            return;
          }
          if (!fullText.trim()) {
            reject(reasoning.trim() ? reasoningOnlyError('NVIDIA stream', finishReason) : new Error('NVIDIA: empty response stream'));
            return;
          }
          if (guard.blocked || looksLikeThinking(fullText)) {
            reject(reasoningOnlyError('NVIDIA stream', finishReason));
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

async function stream(prompt, options = {}, onToken) {
  let emitted = false;
  const wrapped = (token) => { emitted = true; if (typeof onToken === 'function') onToken(token); };
  try {
    return await streamOnce(prompt, options, wrapped);
  } catch (err) {
    if (err && err.code === 'REASONING_ONLY' && !emitted) {
      const requested = Number(options.maxTokens) || 0;
      return streamOnce(prompt, { ...options, maxTokens: Math.max(2048, requested * 4, REASONING_TOKENS) }, wrapped);
    }
    throw err;
  }
}

async function chatStream(messages, options = {}, onDelta, onReset) {
  const apiKey = endpoint.apiKey();
  if (!apiKey && !endpoint.isLocal()) throw new Error(endpoint.missingKeyMessage());
  const target = endpoint.chat();

  const requested = options.model || DEFAULT_MODEL();
  let models = [requested, DEFAULT_MODEL(), 'nvidia/nemotron-3.5-bolt-e4b', 'nvidia/nemotron-3-ultra-550b-a55b']
    .filter((model, index, list) => list.indexOf(model) === index);
  if (options.fast && /(?:ultra|550b|large|pro)/i.test(requested)) {
    models = [DEFAULT_MODEL(), ...models.filter((model) => model !== DEFAULT_MODEL())];
  }
  let lastError;
  for (let index = 0; index < models.length; index++) {
    const model = models[index];
    const payload = buildPayload(model, { ...options, messages }, true);
    try {
      const result = await require('./chat_stream').chatStream({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: target.path,
        headers: endpoint.headers(apiKey),
        payload,
        onDelta,
        onReasoning: options.onReasoning,
        timeoutMs: Math.min(
          Number(options.totalTimeoutMs) || Number(options.timeoutMs) || timeouts.requestTimeout(options),
          timeouts.commandMaxTimeout()
        ),
        firstTokenTimeoutMs: options.firstTokenTimeoutMs,
        streamIdleTimeoutMs: options.streamIdleTimeoutMs,
      });
      return { ...result, model: payload.model };
    } catch (err) {
      lastError = err;
      const timedOut = /timeout|timed out|deadline/i.test(String(err && err.message ? err.message : err));
      // A hung model must not consume the first-token budget once per fallback
      // model. Stop here and let the router try another provider instead.
      if (timedOut) {
        if (typeof onReset === 'function') {
          try { onReset(); } catch {}
        }
        break;
      }
      const clientError = /HTTP 4\d\d/i.test(String(err && err.message ? err.message : err));
      if (shouldFallbackModel(err) && !clientError) {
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
