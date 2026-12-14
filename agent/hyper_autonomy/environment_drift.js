'use strict';

function compare(expected = {}, actual = {}) {
  const drift = [];
  for (const [key, value] of Object.entries(expected)) {
    if (String(actual[key] ?? '') !== String(value ?? '')) drift.push({ key, expected: value, actual: actual[key] ?? null });
  }
  return { ok: drift.length === 0, drift, expected, actual };
}

async function run(options = {}) {
  let actual = options.actual;
  if (!actual && typeof options.probe === 'function') {
    try { actual = await options.probe(); } catch (error) { return { ok: false, status: 'probe-failed', error: String(error.message || error) }; }
  }
  if (!actual || typeof actual !== 'object') return { ok: false, skipped: true, reason: 'actual or probe is required' };
  const result = compare(options.expected || {}, actual);
  const apply = options.apply === true;
  let repaired = null;
  if (!result.ok && apply && typeof options.repair === 'function') {
    try { repaired = await options.repair(result.drift); } catch (error) { repaired = { ok: false, error: String(error.message || error) }; }
  }
  return { ...result, status: result.ok ? 'in-sync' : 'drift', dryRun: !apply, repaired };
}

module.exports = { compare, run };
