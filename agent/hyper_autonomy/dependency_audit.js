'use strict';

const SEVERITY = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

function severityRank(value) {
  return SEVERITY[String(value || '').toLowerCase()] ?? -1;
}

function parse(payload = {}) {
  const vulnerabilities = payload?.vulnerabilities && typeof payload.vulnerabilities === 'object' ? payload.vulnerabilities : {};
  return Object.entries(vulnerabilities).map(([name, item]) => {
    const fix = item?.fixAvailable;
    return {
      name,
      severity: String(item?.severity || 'unknown').toLowerCase(),
      range: String(item?.range || ''),
      via: Array.isArray(item?.via) ? item.via.map((entry) => String(entry?.title || entry)).slice(0, 5) : [],
      fixAvailable: Boolean(fix),
      fix: fix && typeof fix === 'object' ? { name: fix.name || '', version: fix.version || '' } : null,
    };
  });
}

function plan(findings = [], options = {}) {
  const minSeverity = String(options.minSeverity || 'high').toLowerCase();
  const floor = severityRank(minSeverity);
  const actionable = findings.filter((item) => severityRank(item.severity) >= floor);
  return {
    ok: true,
    total: findings.length,
    actionable: actionable.length,
    requiresReview: actionable.length > 0,
    minSeverity,
    items: actionable.sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
    note: actionable.length ? 'Upgrade and re-test before merging; do not auto-publish a dependency change.' : 'No actionable findings above the threshold.',
  };
}

async function run(options = {}) {
  if (typeof options.audit !== 'function') {
    return { ok: false, skipped: true, reason: 'audit adapter is required' };
  }
  let payload;
  try {
    payload = await options.audit();
  } catch (error) {
    return { ok: false, status: 'audit-failed', error: String(error.message || error) };
  }
  const findings = parse(payload);
  return { ...plan(findings, options), findings };
}

module.exports = { SEVERITY, severityRank, parse, plan, run };
