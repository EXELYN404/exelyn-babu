'use strict';

function classify(samples = []) {
  const runs = Array.isArray(samples) ? samples.length : 0;
  const failures = (Array.isArray(samples) ? samples : []).filter((item) => item?.ok === false).length;
  if (!runs) return { status: 'unknown', runs: 0, failures: 0, flaky: false, realFailure: false };
  if (!failures) return { status: 'stable', runs, failures, flaky: false, realFailure: false };
  if (failures === runs) return { status: 'real-failure', runs, failures, flaky: false, realFailure: true };
  return { status: 'flaky', runs, failures, flaky: true, realFailure: false };
}

async function run(options = {}) {
  if (typeof options.runTest !== 'function') {
    return { ok: false, skipped: true, reason: 'runTest callback is required' };
  }
  const repeats = Math.max(2, Math.min(20, Number(options.repeats) || 5));
  const samples = [];
  for (let index = 0; index < repeats; index += 1) {
    const started = Date.now();
    try {
      const value = await options.runTest({ index, seed: index + 1 });
      samples.push({ ok: value === true || value?.ok === true, durationMs: Date.now() - started, value });
    } catch (error) {
      samples.push({ ok: false, durationMs: Date.now() - started, error: String(error.message || error) });
    }
  }
  const result = classify(samples);
  let quarantine = null;
  if (result.flaky && options.apply === true && typeof options.quarantine === 'function') {
    try { quarantine = await options.quarantine({ result, samples }); } catch (error) { quarantine = { ok: false, error: String(error.message || error) }; }
  }
  return {
    ...result,
    ok: result.status === 'stable',
    dryRun: options.apply !== true,
    samples,
    quarantine,
  };
}

module.exports = { classify, run };
