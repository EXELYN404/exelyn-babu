'use strict';

const https = require('https');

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
    if (delta.function?.arguments) current.function.arguments += delta.function.arguments;
    target[index] = current;
  }
}

function errorMessage(status, raw) {
  let detail = String(raw || '').slice(0, 300);
  try {
    const json = JSON.parse(raw);
    detail = json.error?.message || json.error || json.message || detail;
  } catch {}
  return `HTTP ${status}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 400);
}

function createAccumulator(onDelta) {
  let buffer = '';
  let content = '';
  const toolCalls = [];

  const handleLine = (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const delta = json.choices?.[0]?.delta || {};
    if (delta.content) {
      content += delta.content;
      if (typeof onDelta === 'function') {
        try {
          onDelta(delta.content);
        } catch {}
      }
    }
    if (delta.tool_calls) mergeToolCalls(toolCalls, delta.tool_calls);
  };

  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    },
    finish() {
      if (buffer) {
        handleLine(buffer);
        buffer = '';
      }
      return {
        content: content || null,
        tool_calls: toolCalls,
        message: { content: content || null, tool_calls: toolCalls },
      };
    },
  };
}

// OpenAI-compatible SSE streaming for native tool calls. Content deltas are
// forwarded as they arrive so the UI can render before the turn finishes.
function chatStream(options = {}) {
  const { hostname, port, path, headers = {}, payload, onDelta, timeoutMs = 120000 } = options;
  const configuredFirstToken = Number(process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS);
  const firstTokenMs = Number.isFinite(configuredFirstToken)
    ? Math.max(0, configuredFirstToken)
    : Math.min(timeoutMs, 15000);
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ ...payload, stream: true });
    let firstTimer = null;
    let settled = false;
    const clearFirstTimer = () => {
      if (firstTimer) clearTimeout(firstTimer);
      firstTimer = null;
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearFirstTimer();
      fn(value);
    };
    const req = https.request(
      {
        hostname,
        port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const ok = status >= 200 && status < 300;
        let raw = '';
        const acc = createAccumulator(onDelta);

        res.on('data', (chunk) => {
          clearFirstTimer();
          const value = chunk.toString();
          raw += value;
          if (!ok) return;
          acc.push(value);
        });

        res.on('end', () => {
          clearFirstTimer();
          if (!ok) {
            finish(reject, new Error(errorMessage(status, raw)));
            return;
          }
          const result = acc.finish();
          if (!result.content && !result.tool_calls.length) {
            finish(reject, new Error('Respons stream kosong'));
            return;
          }
          finish(resolve, result);
        });

        res.on('error', (err) => finish(reject, err));
      }
    );
    req.on('error', (err) => finish(reject, err));
    req.setTimeout(timeoutMs, () =>
      req.destroy(new Error(`Stream timeout (${Math.round(timeoutMs / 1000)}s)`))
    );
    if (firstTokenMs > 0) {
      firstTimer = setTimeout(() => {
        req.destroy(new Error(`Stream first token timeout (${Math.round(firstTokenMs / 1000)}s)`));
      }, firstTokenMs);
      firstTimer.unref?.();
    }
    req.write(body);
    req.end();
  });
}

module.exports = { chatStream, createAccumulator, mergeToolCalls };
