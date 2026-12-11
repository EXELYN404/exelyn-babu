'use strict';

const https = require('https');
const { usesCompletionTokens } = require('./openai_compat');

const MODEL      = 'llama-3.3-70b-versatile';
const MAX_TOKENS = 2048;
const MAX_RETRY  = 3;
const RETRY_DELAY = 2000;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function callOnce(prompt, options = {}) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY belum di-set di .env');

  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];

  const model = options.model || MODEL;
  const reasoning = usesCompletionTokens(model);
  const tokenLimit = Math.max(options.maxTokens || MAX_TOKENS, reasoning ? 4096 : 0);
  const body = JSON.stringify({
    model,
    messages,
    [reasoning ? 'max_completion_tokens' : 'max_tokens']: tokenLimit,
    temperature: options.temperature ?? 0.7,
    stream     : false,
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.groq.com',
      path    : '/openai/v1/chat/completions',
      method  : 'POST',
      headers : {
        'Content-Type'  : 'application/json',
        'Authorization' : `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.error) return reject(new Error(`Groq error: ${json.error.message}`));
          const message = json.choices?.[0]?.message || {};
          const text = message.content || message.reasoning_content || message.reasoning;
          if (!text) {
            const finish = json.choices?.[0]?.finish_reason || 'unknown';
            return reject(new Error(`Groq: respons kosong (finish_reason=${finish})`));
          }
          resolve(text.trim());
        } catch {
          reject(new Error(`Parse error: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('Groq: timeout (60s)')));
    req.write(body);
    req.end();
  });
}

async function call(prompt, options = {}) {
  let lastErr;
  for (let i = 1; i <= MAX_RETRY; i++) {
    try {
      return await callOnce(prompt, options);
    } catch (err) {
      lastErr = err;
      const isRetryable = /timeout|ETIMEDOUT|ECONNRESET|rate.limit/i.test(err.message);
      if (!isRetryable || i === MAX_RETRY) break;
      console.log(`[groq] Attempt ${i}/${MAX_RETRY} gagal: ${err.message}, retry...`);
      await sleep(RETRY_DELAY * i);
    }
  }
  throw lastErr;
}

async function stream(prompt, options = {}, onToken) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY belum di-set di .env');

  const messages = options.systemPrompt
    ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];

  const model = options.model || MODEL;
  const reasoning = usesCompletionTokens(model);
  const tokenLimit = Math.max(options.maxTokens || 1024, reasoning ? 4096 : 0);
  const body = JSON.stringify({
    model,
    messages,
    [reasoning ? 'max_completion_tokens' : 'max_tokens']: tokenLimit,
    temperature: options.temperature ?? 0.7,
    stream     : true,
  });

  return new Promise((resolve, reject) => {
    let fullText = '', buffer = '';
    const req = https.request({
      hostname: 'api.groq.com',
      path    : '/openai/v1/chat/completions',
      method  : 'POST',
      headers : {
        'Content-Type'  : 'application/json',
        'Authorization' : `Bearer ${apiKey}`,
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
    req.setTimeout(120000, () => req.destroy(new Error('Groq stream timeout')));
    req.write(body);
    req.end();
  });
}

async function chat(messages, options = {}) {
  return require('./openai_compat').chat(messages, options, {
    keyEnv: 'GROQ_API_KEY',
    hostname: 'api.groq.com',
    path: '/openai/v1/chat/completions',
    model: options.model || MODEL,
  });
}

async function chatStream(messages, options = {}, onDelta) {
  return require('./openai_compat').chatStream(messages, options, {
    keyEnv: 'GROQ_API_KEY',
    hostname: 'api.groq.com',
    path: '/openai/v1/chat/completions',
    model: options.model || MODEL,
  }, onDelta);
}

module.exports = { call, stream, chat, chatStream };
