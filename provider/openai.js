'use strict';

const https = require('https');

const MODEL = 'gpt-4o-mini'; // murah + cepat
const MAX_TOKENS = 2048;

async function call(prompt, options = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not yet in-set in .env');

  const messages = options.systemPrompt
    ? [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model: options.model || MODEL,
    messages,
    max_tokens: options.maxTokens || MAX_TOKENS,
    temperature: options.temperature ?? 0.7,
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.openai.com',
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
              return reject(new Error(`OpenAI error: ${json.error.message}`));
            const text = json.choices?.[0]?.message?.content;
            if (!text) return reject(new Error('OpenAI: empty response'));
            resolve(text.trim());
          } catch {
            reject(new Error(`Parse error: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000), () => req.destroy(new Error('OpenAI: timeout')));
    req.write(body);
    req.end();
  });
}

async function chat(messages, options = {}) {
  return require('./openai_compat').chat(messages, options, {
    keyEnv: 'OPENAI_API_KEY',
    hostname: 'api.openai.com',
    path: '/v1/chat/completions',
    model: options.model || MODEL,
  });
}

async function chatStream(messages, options = {}, onDelta) {
  return require('./openai_compat').chatStream(messages, options, {
    keyEnv: 'OPENAI_API_KEY',
    hostname: 'api.openai.com',
    path: '/v1/chat/completions',
    model: options.model || MODEL,
  }, onDelta);
}

module.exports = { call, chat, chatStream };
