'use strict';

const provider = require('../provider/router');
const { estimateTokens } = require('../utils/context');

const PRICES = {
  'meta/llama-3.3-70b-instruct': 0.0006,
  'llama-3.3-70b-versatile': 0.00059,
  'gemini-2.5-flash': 0.0003,
  'gpt-4o-mini': 0.00015,
  'deepseek/deepseek-r1:free': 0,
  'nvidia/nemotron-3-ultra-550b-a55b:free': 0,
  'meta/muse-ember-1.1:free': 0,
  'scaledown/toolcall:free': 0,
  'nvidia/nemotron-3.5-lightning:free': 0,
  'google/gemma-4-31b-it:free': 0,
  'openrouter/free': 0,
  'exelyn-auto/free': 0,
  'llama3.2': 0,
};

function enabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_COST_ROUTER || ''));
}

function price(model) {
  if (PRICES[model] != null) return PRICES[model];
  return Number(process.env.EXELYN_PRICE_PER_1K) || 0;
}

function classify(input) {
  const text = String(input || '');
  const tokens = estimateTokens(text);
  if (tokens < 120 && !/\b(build|refactor|implement|migrate|debug|test|fix|analisis|arsitektur)\b/i.test(text)) return 'small';
  if (tokens > 1200 || /\b(arsitektur|migrate|refactor|multi-file|seluruh repo|production)\b/i.test(text)) return 'large';
  return 'medium';
}

function choose(input, options = {}) {
  const providerName = options.provider || process.env.AI_PROVIDER || 'nvidia';
  const role = options.role || 'default';
  const baseModel = options.model || provider.resolveModel(providerName, role);
  const tier = classify(input);
  const small = process.env.EXELYN_MODEL_SMALL || process.env.MODEL_SMALL || '';
  const large = process.env.EXELYN_MODEL_LARGE || process.env.MODEL_LARGE || '';
  const model = tier === 'small' && small
    ? small
    : tier === 'large' && large
      ? large
      : baseModel;
  return {
    enabled: enabled(),
    provider: providerName,
    model,
    baseModel,
    tier,
    pricePer1k: price(model),
    reason: tier === 'small' ? 'task kecil' : tier === 'large' ? 'task besar' : 'task standar',
  };
}

function estimate(tokens, model) {
  const count = Math.max(0, Number(tokens) || 0);
  return Number(((count / 1000) * price(model)).toFixed(6));
}

module.exports = { enabled, choose, classify, price, estimate, PRICES };
