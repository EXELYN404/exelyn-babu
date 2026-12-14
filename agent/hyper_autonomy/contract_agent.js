'use strict';

function plan(options = {}) {
  const dependents = Array.isArray(options.dependents) ? options.dependents : [];
  const changedFiles = Array.isArray(options.changedFiles) ? options.changedFiles : [];
  const impacted = dependents.filter((item) => {
    if (!changedFiles.length) return true;
    const watches = Array.isArray(item.watches) ? item.watches : [];
    return watches.some((watch) => changedFiles.some((file) => String(file).includes(String(watch))));
  });
  return {
    version: 1,
    repo: String(options.repo || ''),
    changedFiles,
    dependents: dependents.length,
    impacted,
    requiresReview: impacted.length > 0,
    note: 'Cross-repo changes require a contract check in each impacted repository.',
  };
}

async function run(options = {}) {
  const planned = plan(options);
  if (typeof options.check !== 'function') return { ...planned, ok: false, skipped: true, reason: 'check callback is required' };
  const checks = [];
  for (const dependent of planned.impacted) {
    try {
      const value = await options.check(dependent);
      checks.push({ dependent: dependent.name || dependent.repo || 'dependent', ok: value?.ok !== false, value });
    } catch (error) {
      checks.push({ dependent: dependent.name || dependent.repo || 'dependent', ok: false, error: String(error.message || error) });
    }
  }
  const broken = checks.filter((item) => !item.ok);
  const apply = options.apply === true;
  let prs = null;
  if (apply && broken.length && typeof options.openPr === 'function') {
    prs = [];
    for (const item of broken) {
      try { prs.push({ dependent: item.dependent, result: await options.openPr(item) }); } catch (error) { prs.push({ dependent: item.dependent, error: String(error.message || error) }); }
    }
  }
  return { ...planned, ok: broken.length === 0, status: broken.length ? 'contract-broken' : 'contract-ok', checks, broken, dryRun: !apply, prs };
}

module.exports = { plan, run };
