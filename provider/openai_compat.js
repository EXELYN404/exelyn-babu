'use strict';

const https = require('https');
const { contentOf, reasoningOf, looksLikeThinking, reasoningOnlyError } = require('./reasoning');

function requestJson(options, body, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json;
        try {
          json = JSON.parse(data);
        } catch {
          reject(new Error(`Parse error: ${data.slice(0, 240)}`));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const message = json?.error?.message || json?.error || data.slice(0, 240);
          reject(new Error(`HTTP ${res.statusCode}: ${message}`));
          return;
        }
        if (json.error) {
          reject(new Error(json.error.message || String(json.error)));
          return;
        }
        resolve(json);
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Native chat timeout (${timeoutMs / 1000}s)`)));
    req.write(body);
    req.end();
  });
}

function usesCompletionTokens(model) {
  return /(?:^|\/)(?:gpt-oss|o[1-9](?:-|$)|deepseek-r1)/i.test(String(model || ''));
}

async function chat(messages, options = {}, config = {}) {
  const apiKey = config.apiKey || (config.keyEnv ? process.env[config.keyEnv] : '');
  if (!apiKey && !config.allowNoKey) throw new Error(`${config.keyEnv || 'API key'} not yet in-set in .env`);

  const model = options.model || config.model;
  const reasoning = usesCompletionTokens(model);
  const tokenLimit = Math.max(options.maxTokens || 2048, reasoning ? 4096 : 0);
  const payload = {
    model,
    messages,
    temperature: options.temperature ?? 0.2,
    stream: false,
  };
  payload[reasoning ? 'max_completion_tokens' : 'max_tokens'] = tokenLimit;
  if (Array.isArray(options.tools) && options.tools.length) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(config.headers || {}),
  };
  const json = await requestJson({
    hostname: config.hostname,
    port: config.port,
    path: config.path,
    method: 'POST',
    headers,
  }, body, Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000));
  const message = json.choices?.[0]?.message || {};
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const finish = json.choices?.[0]?.finish_reason || 'unknown';
  const content = contentOf(message).trim() || null;
  if (!content && !toolCalls.length) {
    if (reasoningOf(message).trim()) throw reasoningOnlyError('HTTP 200', finish);
    throw new Error(`HTTP 200: empty response (finish_reason=${finish})`);
  }
  if (looksLikeThinking(content)) throw reasoningOnlyError('HTTP 200', finish);
  return {
    content,
    tool_calls: toolCalls,
    message,
    model: json.model || payload.model,
    usage: json.usage || null,
  };
}

async function chatStream(messages, options = {}, config = {}, onDelta) {
  const apiKey = config.apiKey || (config.keyEnv ? process.env[config.keyEnv] : '');
  if (!apiKey && !config.allowNoKey) throw new Error(`${config.keyEnv || 'API key'} not yet in-set in .env`);

  const model = options.model || config.model;
  const reasoning = usesCompletionTokens(model);
  const tokenLimit = Math.max(options.maxTokens || 2048, reasoning ? 4096 : 0);
  const payload = {
    model,
    messages,
    temperature: options.temperature ?? 0.2,
  };
  payload[reasoning ? 'max_completion_tokens' : 'max_tokens'] = tokenLimit;
  if (Array.isArray(options.tools) && options.tools.length) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }

  const result = await require('./chat_stream').chatStream({
    hostname: config.hostname,
    port: config.port,
    path: config.path,
    headers: {
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...(config.headers || {}),
    },
    payload,
    onDelta,
    onReasoning: options.onReasoning,
    timeoutMs: Math.max(5000, Number(options.timeoutMs) || Number(config.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000),
    firstTokenTimeoutMs: options.firstTokenTimeoutMs,
    streamIdleTimeoutMs: options.streamIdleTimeoutMs,
  });
  return { ...result, model };
}

module.exports = { chat, chatStream, requestJson, usesCompletionTokens };
