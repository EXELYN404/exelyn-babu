'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');

const DEFAULT_URL = 'http://127.0.0.1:1234/v1';
const cache = new Map();

function baseUrl() {
  return String(process.env.EXELYN_LOCAL_BASE_URL || process.env.EXELYN_LLM_URL || process.env.EXELYN_LOCAL_URL || process.env.LOCAL_LLM_URL || DEFAULT_URL).replace(/\/+$/, '');
}
function modelName() {
  return process.env.EXELYN_LLM_MODEL || process.env.LOCAL_LLM_MODEL || 'local-model';
}
function timeoutMs(options = {}) {
  return Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_LOCAL_TIMEOUT_MS) || 120000);
}
function cacheEnabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_LLM_CACHE || process.env.EXELYN_LOCAL_CACHE || ''));
}
function cacheKey(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
function cacheGet(key) {
  if (!cacheEnabled()) return null;
  const item = cache.get(key);
  if (!item || Date.now() - item.at > Math.max(60000, Number(process.env.EXELYN_LLM_CACHE_TTL_MS || process.env.EXELYN_LOCAL_CACHE_TTL_MS) || 300000)) {
    if (item) cache.delete(key);
    return null;
  }
  return item.value;
}
function cacheSet(key, value) {
  if (!cacheEnabled()) return;
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
}

function endpoint() {
  const url = new URL(baseUrl());
  if (url.pathname.endsWith('/chat/completions')) return url;
  const prefix = url.pathname.replace(/\/+$/, '');
  url.pathname = `${prefix}${prefix.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
  return url;
}

function request(payload, onDelta, options = {}) {
  const url = endpoint();
  const body = JSON.stringify(payload);
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...(process.env.EXELYN_LLM_API_KEY || process.env.EXELYN_LOCAL_API_KEY ? { Authorization: `Bearer ${process.env.EXELYN_LLM_API_KEY || process.env.EXELYN_LOCAL_API_KEY}` } : {}),
      },
      timeout: timeoutMs(options),
    }, (res) => {
      const status = res.statusCode || 0;
      let raw = '';
      let buffer = '';
      let content = '';
      let reasoning = '';
      const toolCalls = [];
      const finish = () => {
        if (status < 200 || status >= 300) {
          reject(new Error(`local model HTTP ${status}: ${raw.slice(0, 300)}`));
          return;
        }
        try {
          const json = JSON.parse(raw);
          const message = json.choices?.[0]?.message || {};
          resolve({
            content: message.content || content || null,
            reasoning_content: message.reasoning_content || reasoning || null,
            tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : toolCalls,
            message,
            model: json.model || payload.model,
            usage: json.usage || null,
          });
        } catch {
          reject(new Error(`local model bukan JSON: ${raw.slice(0, 200)}`));
        }
      };
      res.on('data', (chunk) => {
        const text = chunk.toString();
        raw += text;
        if (!payload.stream) return;
        buffer += text;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const json = JSON.parse(data);
            const delta = json.choices?.[0]?.delta || {};
            if (delta.content) {
              content += delta.content;
              if (typeof onDelta === 'function') onDelta(delta.content);
            }
            const reasoningDelta = delta.reasoning_content ?? delta.reasoning ?? '';
            if (reasoningDelta) {
              reasoning += reasoningDelta;
              if (typeof options.onReasoning === 'function') {
                try { options.onReasoning(reasoningDelta); } catch {}
              }
            }
            for (const call of delta.tool_calls || []) {
              const index = call.index || 0;
              const target = toolCalls[index] || { id: '', type: 'function', function: { name: '', arguments: '' } };
              if (call.id) target.id = call.id;
              if (call.function?.name) target.function.name += call.function.name;
              if (call.function?.arguments) target.function.arguments += call.function.arguments;
              toolCalls[index] = target;
            }
          } catch {}
        }
      });
      res.on('end', () => {
        if (payload.stream) {
          if (status < 200 || status >= 300) {
            reject(new Error(`local model HTTP ${status}: ${raw.slice(0, 300)}`));
            return;
          }
          resolve({ content: content || null, reasoning_content: reasoning || null, tool_calls: toolCalls, message: { content: content || null, reasoning_content: reasoning || null, tool_calls: toolCalls }, model: payload.model });
          return;
        }
        finish();
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`local model timeout (${Math.round(timeoutMs(options) / 1000)}s)`)));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function payloadFor(messages, options = {}, stream = false) {
  const payload = {
    model: options.model || modelName(),
    messages,
    temperature: options.temperature ?? 0.2,
    stream,
    max_tokens: Math.max(1, Number(options.maxTokens) || 2048),
  };
  if (Array.isArray(options.tools) && options.tools.length) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  return payload;
}

async function chat(messages, options = {}) {
  const payload = payloadFor(messages, options, false);
  const key = cacheKey(payload);
  const cached = cacheGet(key);
  if (cached) return cached;
  const result = await request(payload, undefined, options);
  if ((options.temperature ?? 0.2) === 0) cacheSet(key, result);
  return result;
}

async function chatStream(messages, options = {}, onDelta) {
  return request(payloadFor(messages, options, true), onDelta, options);
}

async function call(prompt, options = {}) {
  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];
  const result = await chat(messages, options);
  return String(result.content || '');
}

async function stream(prompt, options = {}, onToken) {
  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];
  const result = await chatStream(messages, options, onToken);
  return String(result.content || '');
}

function health() {
  return new Promise((resolve) => {
    const url = endpoint();
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname.replace(/\/chat\/completions$/, '/models'),
      timeout: 5000,
      headers: process.env.EXELYN_LLM_API_KEY || process.env.EXELYN_LOCAL_API_KEY ? { Authorization: `Bearer ${process.env.EXELYN_LLM_API_KEY || process.env.EXELYN_LOCAL_API_KEY}` } : {},
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: data.slice(0, 1000), url: baseUrl(), model: modelName() }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: err.message, url: baseUrl(), model: modelName() }));
  });
}

module.exports = { call, stream, chat, chatStream, health, baseUrl, modelName };
