'use strict';

async function bisect(commits, check, options = {}) {
  const list = Array.isArray(commits) ? commits.slice() : [];
  if (!list.length) return { ok: false, error: 'commits are required', checked: 0 };
  if (typeof check !== 'function') return { ok: false, error: 'check callback is required', checked: 0 };
  let low = 0;
  let high = list.length - 1;
  let culprit = null;
  let checked = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const value = await check(list[mid], mid);
    checked += 1;
    const good = value === true || value?.ok === true;
    if (good) low = mid + 1;
    else {
      culprit = list[mid];
      high = mid - 1;
    }
    if (options.onEvent) {
      try { options.onEvent({ type: 'bisect', index: mid, good, checked }); } catch {}
    }
  }
  return { ok: culprit != null, culprit, checked, total: list.length };
}

async function run(options = {}) {
  const result = await bisect(options.commits, options.check, options);
  if (!result.ok) return { ...result, skipped: true, reason: result.error || 'no culprit found' };
  let replay = null;
  if (typeof options.replay === 'function') {
    try { replay = await options.replay(result.culprit); } catch (error) { replay = { ok: false, error: String(error.message || error) }; }
  }
  const apply = options.apply === true;
  let fix = null;
  if (apply && typeof options.fix === 'function') {
    try { fix = await options.fix({ culprit: result.culprit, replay }); } catch (error) { fix = { ok: false, error: String(error.message || error) }; }
  }
  return {
    ok: true,
    status: 'culprit-found',
    dryRun: !apply,
    culprit: result.culprit,
    checked: result.checked,
    total: result.total,
    replay,
    fix,
    note: 'Fix is applied only with apply=true; replay and regression evidence should gate promotion.',
  };
}

module.exports = { bisect, run };
