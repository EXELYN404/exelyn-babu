/**
 * provider/gemini.js — Google Gemini API
 */

'use strict';

const https = require('https');

const MODEL = 'gemini-2.5-flash';
const MAX_TOKENS = 2048;

async function call(prompt, options = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY not yet in-set in .env');

  const model = options.model || MODEL;
  const tokens = options.maxTokens || MAX_TOKENS;

  const bodyPayload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      maxOutputTokens: tokens,
      temperature: options.temperature ?? 0.7,
    },
  };
  if (options.systemPrompt) {
    bodyPayload.systemInstruction = { parts: [{ text: options.systemPrompt }] };
  }
  const body = JSON.stringify(bodyPayload);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'generativelanguage.googleapis.com',
        path: `/v1beta/models/${model}:generateContent?key=${apiKey}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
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
            if (json.error) {
              return reject(
                new Error(`Gemini API error: ${json.error.message}`)
              );
            }
            const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!text) return reject(new Error('Gemini: empty response'));
            resolve(text.trim());
          } catch {
            reject(new Error(`Parse error: ${data.slice(0, 200)}`));
          }
        });
      }
    );

    req.on('error', reject);
    req.setTimeout(Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000), () => {
      req.destroy(new Error('Gemini: request timeout (30s)'));
    });

    req.write(body);
    req.end();
  });
}

module.exports = { call };

function geminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (['additionalProperties', '$schema', 'title', 'default'].includes(key)) continue;
    if (key === 'type' && typeof value === 'string') out.type = value.toUpperCase();
    else if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, geminiSchema(child)]));
    } else if (key === 'items') out.items = geminiSchema(value);
    else out[key] = value;
  }
  return out;
}

function geminiParts(message) {
  const parts = [];
  if (message.content) parts.push({ text: String(message.content) });
  for (const call of message.tool_calls || []) {
    let args = call.function?.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { args = {}; }
    }
    parts.push({ functionCall: { name: call.function?.name, args: args || {} } });
  }
  return parts;
}

function geminiContents(messages) {
  const contents = [];
  let system = '';
  for (const message of messages) {
    if (!message) continue;
    if (message.role === 'system') {
      system += `${system ? '\n\n' : ''}${message.content || ''}`;
      continue;
    }
    if (message.role === 'tool') {
      let response = message.content || '';
      try { response = JSON.parse(response); } catch {}
      contents.push({
        role: 'user',
        parts: [{ functionResponse: { name: message.name || message.tool_name || 'tool', response: { result: response } } }],
      });
      continue;
    }
    const parts = geminiParts(message);
    if (!parts.length) continue;
    contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
  }
  return { system, contents };
}

async function chat(messages, options = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY not yet in-set in .env');
  const model = options.model || MODEL;
  const { system, contents } = geminiContents(messages);
  const payload = {
    contents,
    generationConfig: {
      maxOutputTokens: options.maxTokens || 2048,
      temperature: options.temperature ?? 0.2,
    },
  };
  if (system) payload.systemInstruction = { parts: [{ text: system }] };
  if (Array.isArray(options.tools) && options.tools.length) {
    payload.tools = [{
      functionDeclarations: options.tools.map((tool) => ({
        name: tool.function.name,
        description: tool.function.description,
        parameters: geminiSchema(tool.function.parameters),
      })),
    }];
    payload.toolConfig = {
      functionCallingConfig: { mode: options.toolChoice === 'none' ? 'NONE' : 'AUTO' },
    };
  }
  const body = JSON.stringify(payload);
  const json = await new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/${model}:generateContent?key=${apiKey}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(data); } catch {
          reject(new Error(`Parse error: ${data.slice(0, 240)}`));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`Gemini HTTP ${res.statusCode}: ${parsed?.error?.message || data.slice(0, 240)}`));
          return;
        }
        if (parsed.error) reject(new Error(parsed.error.message || String(parsed.error)));
        else resolve(parsed);
      });
    });
    req.on('error', reject);
    req.setTimeout(Math.max(5000, Number(options.timeoutMs) || Number(process.env.EXELYN_REQUEST_TIMEOUT_MS) || 30000), () => req.destroy(new Error('Gemini native timeout')));
    req.write(body);
    req.end();
  });
  const parts = json.candidates?.[0]?.content?.parts || [];
  const content = parts.map((part) => part.text || '').join('').trim();
  const tool_calls = parts
    .filter((part) => part.functionCall)
    .map((part, index) => ({
      id: `gemini-${Date.now().toString(36)}-${index}`,
      type: 'function',
      function: {
        name: part.functionCall.name,
        arguments: JSON.stringify(part.functionCall.args || {}),
      },
    }));
  if (!content && !tool_calls.length) throw new Error('Gemini: empty response');
  return {
    content: content || null,
    tool_calls,
    message: { content: content || null, tool_calls },
    model,
    usage: json.usageMetadata || null,
  };
}

module.exports = { call, chat };
