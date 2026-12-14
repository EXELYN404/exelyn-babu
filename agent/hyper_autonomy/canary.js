'use strict';

function normalize(value = {}) {
  return {
    errorRate: Math.max(0, Math.min(1, Number(value.errorRate) || 0)),
    latencyMs: Math.max(0, Number(value.latencyMs) || 0),
    samples: Math.max(0, Number(value.samples) || 0),
  };
}

function compare(baselineInput = {}, currentInput = {}, options = {}) {
  const baseline = normalize(baselineInput);
  const current = normalize(currentInput);
  const maxErrorRate = Math.max(0, Math.min(1, Number(options.maxErrorRate) || 0.05));
  const maxLatencyRatio = Math.max(1, Number(options.maxLatencyRatio) || 1.5);
  const minSamples = Math.max(1, Number(options.minSamples) || 20);
  const reasons = [];
  if (baseline.samples >= minSamples && current.samples >= minSamples) {
    if (current.errorRate > maxErrorRate && current.errorRate > baseline.errorRate) {
      reasons.push(`error rate ${current.errorRate} exceeds ${maxErrorRate}`);
    }
    if (baseline.latencyMs > 0 && current.latencyMs / baseline.latencyMs > maxLatencyRatio) {
      reasons.push(`latency ratio ${Math.round((current.latencyMs / baseline.latencyMs) * 100) / 100} exceeds ${maxLatencyRatio}`);
    }
  }
  return {
    ok: reasons.length === 0,
    degraded: reasons.length > 0,
    reasons,
    baseline,
    current,
    thresholds: { maxErrorRate, maxLatencyRatio, minSamples },
  };
}

async function run(options = {}) {
  if (typeof options.probe !== 'function') {
    return { ok: false, skipped: true, reason: 'canary probe is required' };
  }
  let baseline;
  let current;
  try {
    baseline = await options.probe('baseline');
    current = await options.probe('current');
  } catch (error) {
    return { ok: false, status: 'probe-failed', error: String(error.message || error) };
  }
  const decision = compare(baseline, current, options);
  if (!decision.degraded) return { ok: true, status: 'healthy', decision };
  if (options.apply !== true || typeof options.rollback !== 'function') {
    return { ok: false, status: 'degraded', dryRun: true, decision };
  }
  try {
    const rollback = await options.rollback({ decision, reason: decision.reasons.join('; ') });
    return { ok: rollback?.ok !== false, status: 'rolled-back', decision, rollback };
  } catch (error) {
    return { ok: false, status: 'rollback-failed', error: String(error.message || error), decision };
  }
}

module.exports = { normalize, compare, run };
