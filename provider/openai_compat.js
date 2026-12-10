'use strict';

const https = require('https');

function requestJson(options, body) {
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
    req.setTimeout(90000, () => req.destroy(new Error('Native chat timeout (90s)')));
    req.write(body);
    req.end();
  });
}

function usesCompletionTokens(model) {
  return /(?:^|\/)(?:gpt-oss|o[1-9](?:-|$)|deepseek-r1)/i.test(String(model || ''));
}

async function chat(messages, options = {}, config = {}) {
  const apiKey = process.env[config.keyEnv];
  if (!apiKey) throw new Error(`${config.keyEnv} belum di-set di .env`);

  const model = options.model || config.model;
  const tokenLimit = options.maxTokens || 2048;
  const payload = {
    model,
    messages,
    temperature: options.temperature ?? 0.2,
    stream: false,
  };
  payload[usesCompletionTokens(model) ? 'max_completion_tokens' : 'max_tokens'] = tokenLimit;
  if (Array.isArray(options.tools) && options.tools.length) {
    payload.tools = options.tools;
    payload.tool_choice = options.toolChoice || 'auto';
  }
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    'Content-Length': Buffer.byteLength(body),
    ...(config.headers || {}),
  };
  const json = await requestJson({
    hostname: config.hostname,
    path: config.path,
    method: 'POST',
    headers,
  }, body);
  const message = json.choices?.[0]?.message || {};
  return {
    content: message.content || null,
    tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    message,
    model: json.model || payload.model,
    usage: json.usage || null,
  };
}

module.exports = { chat, requestJson, usesCompletionTokens };
