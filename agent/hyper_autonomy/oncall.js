'use strict';

function assess(input = {}, options = {}) {
  const errorRate = Math.max(0, Math.min(1, Number(input.errorRate) || 0));
  const latencyMs = Math.max(0, Number(input.latencyMs) || 0);
  const deployAgeMs = Math.max(0, Number(input.deployAgeMs) || 0);
  const maxErrorRate = Math.max(0, Math.min(1, Number(options.maxErrorRate) || 0.05));
  const maxLatencyMs = Math.max(1, Number(options.maxLatencyMs) || 2000);
  const reasons = [];
  if (errorRate > maxErrorRate) reasons.push(`error rate ${errorRate} exceeds ${maxErrorRate}`);
  if (latencyMs > maxLatencyMs) reasons.push(`latency ${latencyMs}ms exceeds ${maxLatencyMs}ms`);
  const recentDeploy = deployAgeMs > 0 && deployAgeMs < Math.max(1000, Number(options.deployWindowMs) || 30 * 60 * 1000);
  return {
    ok: reasons.length === 0,
    degraded: reasons.length > 0,
    reasons,
    recentDeploy,
    recommendRollback: reasons.length > 0 && recentDeploy,
  };
}

async function run(options = {}) {
  if (typeof options.probe !== 'function') return { ok: false, skipped: true, reason: 'probe callback is required' };
  let state;
  try { state = await options.probe(); } catch (error) { return { ok: false, status: 'probe-failed', error: String(error.message || error) }; }
  const decision = assess(state, options);
  if (!decision.degraded) return { ok: true, status: 'healthy', decision, state };
  const apply = options.apply === true;
  let rollback = null;
  if (apply && decision.recommendRollback && typeof options.rollback === 'function') {
    try { rollback = await options.rollback({ decision, state }); } catch (error) { rollback = { ok: false, error: String(error.message || error) }; }
  }
  return { ok: false, status: decision.recommendRollback ? 'incident-rollback-ready' : 'incident', dryRun: !apply, decision, state, rollback };
}

module.exports = { assess, run };
