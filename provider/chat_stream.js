'use strict';

const http = require('http');
const https = require('https');
const timeouts = require('../utils/timeouts');
const { looksLikeThinking, repeatedReasoning, reasoningOnlyError, createThinkingGuard } = require('./reasoning');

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

function createAccumulator(onDelta, onActivity, onReasoning) {
  let buffer = '';
  let content = '';
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  let looped = false;
  let lastReasoningCheck = 0;
  const toolCalls = [];

  const handleChoice = (choice) => {
    if (!choice || typeof choice !== 'object') return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || choice.message || {};
    if (delta.content) {
      if (typeof onActivity === 'function') onActivity();
      content += delta.content;
      if (typeof onDelta === 'function') {
        try {
          onDelta(delta.content);
        } catch {}
      }
    }
    const reasoningDelta = delta.reasoning_content ?? delta.reasoning ?? '';
    if (reasoningDelta) {
      if (typeof onActivity === 'function') onActivity();
      reasoning += reasoningDelta;
      if (typeof onReasoning === 'function') {
        try {
          onReasoning(reasoningDelta);
        } catch {}
      }
      if (!looped && reasoning.length - lastReasoningCheck >= 400) {
        lastReasoningCheck = reasoning.length;
        looped = repeatedReasoning(reasoning);
      }
    }
    if (delta.tool_calls) {
      if (typeof onActivity === 'function') onActivity();
      mergeToolCalls(toolCalls, delta.tool_calls);
    }
  };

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
    if (json.usage && typeof json.usage === 'object') usage = json.usage;
    handleChoice(json.choices?.[0]);
  };

  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    },
    get looped() {
      return looped;
    },
    finish() {
      if (buffer) {
        handleLine(buffer);
        buffer = '';
      }
      return {
        content: content || null,
        reasoning_content: reasoning || null,
        finish_reason: finishReason,
        tool_calls: toolCalls,
        usage,
        message: { content: content || null, reasoning_content: reasoning || null, tool_calls: toolCalls },
      };
    },
  };
}

function parseCompletionJson(raw) {
  const json = JSON.parse(raw);
  const choice = json.choices?.[0] || {};
  const message = choice.message || {};
  return {
    content: message.content || null,
    reasoning_content: message.reasoning_content || message.reasoning || null,
    finish_reason: choice.finish_reason || null,
    tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    message,
  };
}

// OpenAI-compatible SSE streaming for native tool calls. Content deltas are
// forwarded as they arrive so the UI can render before the turn finishes.
function chatStream(options = {}) {
  const { hostname, port, path, protocol, headers = {}, payload, onDelta, onReasoning, timeoutMs = 120000 } = options;
  const lib = protocol === 'http:' ? http : https;
  const configuredFirstToken = options.firstTokenTimeoutMs != null
    ? Number(options.firstTokenTimeoutMs)
    : Number(process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS);
  const firstTokenMs = Number.isFinite(configuredFirstToken)
    ? Math.max(0, configuredFirstToken)
    : Math.min(timeoutMs, timeouts.firstTokenTimeout());
  const configuredIdle = Number(process.env.EXELYN_STREAM_IDLE_TIMEOUT_MS);
  const idleMs = Number.isFinite(configuredIdle)
    ? Math.max(0, configuredIdle)
    : Math.min(timeoutMs, timeouts.streamIdleTimeout());
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ ...payload, stream: true });
    let firstTimer = null;
    let idleTimer = null;
    let totalTimer = null;
    let settled = false;
    const clearFirstTimer = () => {
      if (firstTimer) clearTimeout(firstTimer);
      firstTimer = null;
    };
    const clearIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
    };
    const clearTimers = () => {
      clearFirstTimer();
      clearIdleTimer();
      if (totalTimer) clearTimeout(totalTimer);
      totalTimer = null;
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimers();
      fn(value);
    };
    const req = lib.request(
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
        const armIdle = () => {
          if (!(idleMs > 0) || settled) return;
          clearIdleTimer();
          idleTimer = setTimeout(() => {
            req.destroy(new Error(`Stream stalled for ${Math.round(idleMs / 1000)}s`));
          }, idleMs);
        };
        const onActivity = () => {
          clearFirstTimer();
          armIdle();
        };
        const guard = createThinkingGuard(onDelta);
        const acc = createAccumulator(guard.push, onActivity, onReasoning);

        res.on('data', (chunk) => {
          const value = chunk.toString();
          raw += value;
          if (!ok) return;
          acc.push(value);
          if (acc.looped) {
            req.destroy(reasoningOnlyError('Stream', 'reasoning-loop'));
          }
        });

        res.on('end', () => {
          clearTimers();
          if (!ok) {
            finish(reject, new Error(errorMessage(status, raw)));
            return;
          }
          guard.flush();
          let result = acc.finish();
          if (!result.content && !result.tool_calls.length && raw.trim().startsWith('{')) {
            try {
              result = parseCompletionJson(raw);
            } catch {}
          }
          if (guard.blocked || looksLikeThinking(result.content)) {
            finish(reject, reasoningOnlyError('Stream', result.finish_reason));
            return;
          }
          if (!result.content && !result.tool_calls.length) {
            const suffix = result.finish_reason === 'length' ? ' (reasoning kehabisan token)' : '';
            finish(reject, new Error(`Empty response stream${suffix}`));
            return;
          }
          finish(resolve, result);
        });

        res.on('error', (err) => finish(reject, err));
      }
    );
    req.on('error', (err) => finish(reject, err));
    if (firstTokenMs > 0) {
      firstTimer = setTimeout(() => {
        req.destroy(new Error(`Stream first token timeout (${Math.round(firstTokenMs / 1000)}s)`));
      }, firstTokenMs);
    }
    if (timeoutMs > 0) {
      totalTimer = setTimeout(() => {
        req.destroy(new Error(`Stream total timeout (${Math.round(timeoutMs / 1000)}s)`));
      }, timeoutMs);
    }
    req.write(body);
    req.end();
  });
}

module.exports = { chatStream, createAccumulator, mergeToolCalls };
