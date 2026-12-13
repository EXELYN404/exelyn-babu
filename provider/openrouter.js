'use strict';

const https = require('https');

const MODEL      = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const MAX_TOKENS = 2048;
const MAX_RETRY  = 2;
const RETRY_DELAY = 500;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function timeoutMs(options = {}) { return Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000); }
function retryCount(options = {}) { return Math.max(1, Number(options.retries ?? process.env.EXELYN_PROVIDER_RETRIES) || MAX_RETRY); }

async function callOnce(prompt, options = {}) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not yet in-set in .env');

  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model      : options.model || MODEL,
    messages,
    max_tokens : options.maxTokens || MAX_TOKENS,
    temperature: options.temperature ?? 0.7,
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'openrouter.ai',
      path    : '/api/v1/chat/completions',
      method  : 'POST',
      headers : {
        'Content-Type'        : 'application/json',
        'Authorization'       : `Bearer ${apiKey}`,
        'HTTP-Referer'        : 'https://github.com/exelyn-babu',
        'X-Title'             : 'Exelyn agent',
        'Content-Length'      : Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.error) return reject(new Error(`OpenRouter error: ${json.error.message}`));
          const text = json.choices?.[0]?.message?.content;
          if (!text) return reject(new Error('OpenRouter: empty response'));
          resolve(text.trim());
        } catch {
          reject(new Error(`Parse error: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs(options), () => req.destroy(new Error(`OpenRouter: timeout (${timeoutMs(options) / 1000}s)`)));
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
      const isRetryable = /rate.limit|429|503|ECONNRESET/i.test(err.message);
      if (!isRetryable || i === maxRetry) break;
      console.log(`[openrouter] Attempt ${i}/${maxRetry} failed: ${err.message}, retry...`);
      await sleep(RETRY_DELAY * i);
    }
  }
  throw lastErr;
}

async function stream(prompt, options = {}, onToken) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not yet in-set in .env');

  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];

  const body = JSON.stringify({
    model      : options.model || MODEL,
    messages,
    max_tokens : options.maxTokens || 1024,
    temperature: options.temperature ?? 0.7,
    stream     : true,
  });

  return new Promise((resolve, reject) => {
    let fullText = '', buffer = '';
    const req = https.request({
      hostname: 'openrouter.ai',
      path    : '/api/v1/chat/completions',
      method  : 'POST',
      headers : {
        'Content-Type'  : 'application/json',
        'Authorization' : `Bearer ${apiKey}`,
        'HTTP-Referer'  : 'https://github.com/exelyn-babu',
        'X-Title'       : 'Exelyn agent',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      res.on('data', chunk => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data === '[DONE]') continue;
          try {
            const token = JSON.parse(data).choices?.[0]?.delta?.content || '';
            if (token) { fullText += token; if (onToken) onToken(token); }
          } catch {}
        }
      });
      res.on('end', () => resolve(fullText.trim()));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs(options), () => req.destroy(new Error('OpenRouter stream timeout')));
    req.write(body);
    req.end();
  });
}

async function chat(messages, options = {}) {
  return require('./openai_compat').chat(messages, options, {
    keyEnv: 'OPENROUTER_API_KEY',
    hostname: 'openrouter.ai',
    path: '/api/v1/chat/completions',
    model: options.model || MODEL,
    headers: { 'HTTP-Referer': 'https://github.com/exelyn-babu', 'X-Title': 'Exelyn agent' },
  });
}

async function chatStream(messages, options = {}, onDelta) {
  return require('./openai_compat').chatStream(messages, options, {
    keyEnv: 'OPENROUTER_API_KEY',
    hostname: 'openrouter.ai',
    path: '/api/v1/chat/completions',
    model: options.model || MODEL,
    headers: { 'HTTP-Referer': 'https://github.com/exelyn-babu', 'X-Title': 'Exelyn agent' },
  }, onDelta);
}

module.exports = { call, stream, chat, chatStream };
