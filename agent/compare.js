'use strict';

const hub = require('../provider/hub');
const policy = require('../provider/policy');
const invoke = require('../provider/invoke');
const { safeErrorMessage } = require('../utils/redact');

function truncate(text, max = 1200) {
  const value = String(text || '').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

async function modelsFor(provider, limit = 3) {
  const list = await hub.models(provider, { freeOnly: true, allowPaid: false, requireTools: true });
  return policy.sort(list, { freeOnly: true, allowPaid: false, requireTools: true }).slice(0, limit);
}

async function run(prompt, options = {}) {
  const provider = options.provider || process.env.AI_PROVIDER || 'nvidia';
  const limit = Math.max(1, Math.min(6, Number(options.limit) || 3));
  const models = options.models || await modelsFor(provider, limit);
  if (!models.length) throw new Error(`Tidak ada model free dengan tools untuk ${provider}.`);
  const results = await Promise.all(models.map(async (model) => {
    const started = Date.now();
    try {
      const output = await invoke.call(provider, prompt, {
        model: model.id,
        maxTokens: options.maxTokens || 700,
        temperature: options.temperature ?? 0.2,
      });
      return {
        provider,
        model: model.id,
        ok: true,
        latencyMs: Date.now() - started,
        output: truncate(output),
      };
    } catch (err) {
      return {
        provider,
        model: model.id,
        ok: false,
        latencyMs: Date.now() - started,
        error: safeErrorMessage(err),
      };
    }
  }));
  return { prompt, provider, results };
}

function format(result) {
  const lines = [`Provider: ${result.provider}`, `Prompt: ${truncate(result.prompt, 180)}`, ''];
  for (const item of result.results) {
    lines.push(`${item.ok ? '✓' : '✗'} ${item.model} · ${item.latencyMs}ms`);
    lines.push(item.ok ? item.output : `  ${item.error}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

module.exports = { modelsFor, run, format };
