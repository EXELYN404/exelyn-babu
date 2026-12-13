'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const AUDIT = process.env.EXELYN_MCP_AUDIT || path.join(ROOT, 'memory', 'mcp_audit.jsonl');

function settings(config = {}) {
  const value = config.sampling;
  if (value === true) return { enabled: true, maxTokens: 1024, requireApproval: false };
  if (!value || typeof value !== 'object') return { enabled: false, maxTokens: 1024, requireApproval: true };
  return {
    enabled: value.enabled !== false,
    maxTokens: Math.max(64, Math.min(8192, Number(value.maxTokens) || 1024)),
    requireApproval: value.requireApproval !== false,
    model: value.model || '',
  };
}

function audit(event) {
  try {
    fs.mkdirSync(path.dirname(AUDIT), { recursive: true });
    fs.appendFileSync(AUDIT, `${JSON.stringify({ ts: Date.now(), ...event })}\n`, 'utf8');
  } catch {}
}

function textOf(message) {
  if (typeof message?.content === 'string') return message.content;
  return (Array.isArray(message?.content) ? message.content : [])
    .map((part) => part?.type === 'text' ? part.text : '')
    .filter(Boolean)
    .join('\n');
}

async function handle(message, config = {}, options = {}) {
  const cfg = settings(config);
  const params = message?.params || {};
  if (!cfg.enabled) {
    audit({ event: 'sampling_rejected', reason: 'disabled', server: options.server });
    return { ok: false, error: 'MCP sampling dinonaktifkan for server this.' };
  }
  if (cfg.requireApproval) {
    if (typeof options.approve !== 'function') {
      audit({ event: 'sampling_rejected', reason: 'approval_required', server: options.server });
      return { ok: false, error: 'Sampling requires approval; set sampling.requireApproval=false for mode lokal.' };
    }
    const approved = await options.approve({ server: options.server, messages: params.messages || [], maxTokens: cfg.maxTokens });
    if (!approved) {
      audit({ event: 'sampling_rejected', reason: 'not_approved', server: options.server });
      return { ok: false, error: 'Sampling rejected user.' };
    }
  }
  const messages = Array.isArray(params.messages) ? params.messages : [];
  if (!messages.length) return { ok: false, error: 'Sampling without messages.' };
  const system = messages.filter((item) => item.role === 'system').map(textOf).filter(Boolean).join('\n');
  const prompt = messages.filter((item) => item.role !== 'system').map((item) => `${item.role || 'user'}: ${textOf(item)}`).join('\n');
  try {
    const provider = require('../provider/router');
    const text = String(await provider.call(prompt, {
      systemPrompt: system || undefined,
      maxTokens: Math.min(cfg.maxTokens, Number(params.maxTokens) || cfg.maxTokens),
      model: cfg.model || undefined,
      role: 'default',
    }) || '').trim();
    audit({ event: 'sampling', server: options.server, model: cfg.model || '', tokens: cfg.maxTokens, ok: true });
    return {
      ok: true,
      result: {
        role: 'assistant',
        content: { type: 'text', text },
        model: cfg.model || 'exelyn',
        stopReason: 'endTurn',
      },
    };
  } catch (err) {
    audit({ event: 'sampling', server: options.server, ok: false, error: err.message });
    return { ok: false, error: err.message };
  }
}

module.exports = { settings, handle, audit, AUDIT };
