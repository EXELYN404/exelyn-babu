'use strict';

function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return !/^(0|false|off|no)$/i.test(String(raw));
}

function settings(overrides = {}) {
  return {
    freeOnly: envBool('EXELYN_FREE_ONLY', true),
    allowPaid: envBool('EXELYN_ALLOW_PAID', false),
    preferTools: envBool('EXELYN_PREFER_TOOLS', true),
    ...overrides,
  };
}

function isFree(model) {
  return Boolean(model && model.free);
}

function canUse(model, options = {}) {
  if (!model) return false;
  const policy = settings(options);
  if (policy.freeOnly && !isFree(model)) return false;
  if (!policy.allowPaid && !isFree(model)) return false;
  if (options.requireTools && model.tools === false) return false;
  if (options.requireVision && model.vision === false) return false;
  return true;
}

function providerAllowed(provider, options = {}) {
  const policy = settings(options);
  if (!provider) return false;
  if (provider.id === String(process.env.AI_PROVIDER || '').toLowerCase()) return true;
  if (policy.freeOnly || !policy.allowPaid) return provider.freeTier !== false;
  return true;
}

function rank(model) {
  let score = 0;
  if (isFree(model)) score += 1000;
  if (model.tools !== false) score += 200;
  if (model.vision) score += 40;
  if (model.reasoning) score += 30;
  if (model.active !== false) score += 20;
  if (model.context) score += Math.min(100, Math.log10(Math.max(1, model.context)) * 10);
  return score;
}

function sort(models = [], options = {}) {
  return [...models]
    .filter((model) => canUse(model, options))
    .sort((a, b) => rank(b) - rank(a) || String(a.id).localeCompare(String(b.id)));
}

function choose(models = [], options = {}) {
  return sort(models, options)[0] || null;
}

function describe(overrides = {}) {
  const policy = settings(overrides);
  return [
    `free-only=${policy.freeOnly ? 'on' : 'off'}`,
    `allow-paid=${policy.allowPaid ? 'on' : 'off'}`,
    `prefer-tools=${policy.preferTools ? 'on' : 'off'}`,
  ].join(' · ');
}

module.exports = { settings, isFree, canUse, providerAllowed, rank, sort, choose, describe };
