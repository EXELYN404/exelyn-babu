'use strict';

function compareSnapshots(baseline, current) {
  const left = JSON.stringify(baseline ?? null);
  const right = JSON.stringify(current ?? null);
  return {
    ok: left === right,
    changed: left !== right,
    baseline: baseline ?? null,
    current: current ?? null,
  };
}

function mutationScore(mutants = []) {
  const list = Array.isArray(mutants) ? mutants : [];
  const killed = list.filter((item) => item?.killed === true).length;
  const total = list.length;
  const rate = total ? killed / total : 1;
  return { total, killed, survived: total - killed, rate: Math.round(rate * 1000) / 1000 };
}

async function run(options = {}) {
  const drift = compareSnapshots(options.baseline, options.current);
  const mutation = mutationScore(options.mutants || []);
  const threshold = Math.max(0, Math.min(1, Number(options.minMutationScore) || 0.8));
  const weakTests = mutation.total > 0 && mutation.rate < threshold;
  const degraded = drift.changed || weakTests;
  let strengthen = null;
  if (degraded && options.apply === true && typeof options.strengthen === 'function') {
    try { strengthen = await options.strengthen({ drift, mutation, threshold }); } catch (error) { strengthen = { ok: false, error: String(error.message || error) }; }
  }
  return {
    ok: !degraded,
    status: degraded ? 'drift-detected' : 'stable',
    dryRun: options.apply !== true,
    drift,
    mutation,
    weakTests,
    threshold,
    strengthen,
  };
}

module.exports = { compareSnapshots, mutationScore, run };
