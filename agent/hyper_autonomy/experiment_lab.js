'use strict';

function scoreVariants(variants = [], weights = {}) {
  const list = Array.isArray(variants) ? variants : [];
  const scored = list.map((variant, index) => {
    const metrics = variant?.metrics && typeof variant.metrics === 'object' ? variant.metrics : {};
    let score = 0;
    for (const [key, weight] of Object.entries(weights)) score += (Number(metrics[key]) || 0) * Number(weight || 0);
    return {
      ...variant,
      id: String(variant?.id || variant?.name || `variant-${index + 1}`),
      score: Math.round(score * 1000) / 1000,
      metrics,
    };
  }).sort((a, b) => b.score - a.score);
  return { ok: scored.length > 0, winner: scored[0] || null, variants: scored };
}

async function run(options = {}) {
  if (!Array.isArray(options.variants) || typeof options.measure !== 'function') {
    return { ok: false, skipped: true, reason: 'variants and measure callback are required' };
  }
  const measured = [];
  for (const variant of options.variants) {
    try {
      const metrics = await options.measure(variant);
      measured.push({ ...variant, metrics: metrics || {} });
    } catch (error) {
      measured.push({ ...variant, metrics: {}, error: String(error.message || error) });
    }
  }
  const result = scoreVariants(measured, options.weights || {});
  let promoted = null;
  if (result.winner && options.apply === true && typeof options.promote === 'function') {
    try { promoted = await options.promote(result.winner); } catch (error) { promoted = { ok: false, error: String(error.message || error) }; }
  }
  return { ...result, dryRun: options.apply !== true, promoted };
}

module.exports = { scoreVariants, run };
