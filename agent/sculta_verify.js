'use strict';

/**
 * Compares a Sculta build report against the object reference spec.
 * Numeric checks only: overall size, per-part size, part coverage, watertightness.
 */

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function sortedSize(size) {
  return (Array.isArray(size) ? size : []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
}

function tolerance(expected) {
  return Math.max(1, Math.abs(Number(expected) || 0) * 0.03);
}

function compareSize(expected, actual) {
  const want = sortedSize(expected);
  const got = sortedSize(actual);
  if (want.length !== 3 || got.length !== 3) {
    return { ok: false, expected: want, actual: got, delta: null, allowed: null };
  }
  const delta = Math.max(...want.map((value, index) => Math.abs(value - got[index])));
  const allowed = Math.max(...want.map((value) => tolerance(value)));
  return { ok: delta <= allowed, expected: want, actual: got, delta: round(delta), allowed: round(allowed) };
}

function unionExtents(partList) {
  const mins = [Infinity, Infinity, Infinity];
  const maxs = [-Infinity, -Infinity, -Infinity];
  for (const part of partList || []) {
    if (!Array.isArray(part.bbox_min) || !Array.isArray(part.bbox_max)) continue;
    for (let axis = 0; axis < 3; axis += 1) {
      const min = Number(part.bbox_min[axis]);
      const max = Number(part.bbox_max[axis]);
      if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
      mins[axis] = Math.min(mins[axis], min);
      maxs[axis] = Math.max(maxs[axis], max);
    }
  }
  if (!Number.isFinite(mins[0])) return null;
  return [0, 1, 2].map((axis) => maxs[axis] - mins[axis]);
}

function normalizeName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findPart(partList, name) {
  const target = normalizeName(name);
  return (partList || []).find((part) => normalizeName(part.name) === target) || null;
}

function compare(report, spec) {
  if (!spec) return null;
  const partList = Array.isArray(report) ? report : (report && report.partList) || [];
  const checks = [];
  const mismatches = [];

  const overall = unionExtents(partList);
  const sizeCheck = compareSize(spec.size, overall);
  checks.push({ id: 'size', ok: sizeCheck.ok, ...sizeCheck });
  if (!sizeCheck.ok) {
    mismatches.push(`overall size ${(sizeCheck.actual || []).map(round).join(' x ')} mm vs spec ${(sizeCheck.expected || []).join(' x ')} mm (off by ${sizeCheck.delta} mm, allowed ${sizeCheck.allowed})`);
  }

  let matched = 0;
  for (const part of spec.parts || []) {
    const found = findPart(partList, part.name);
    if (!found) {
      checks.push({ id: `part:${part.name}`, ok: false, note: 'missing from the build' });
      mismatches.push(`part "${part.name}" is missing: the build must export it with this exact name`);
      continue;
    }
    matched += 1;
    const partSize = compareSize(part.size, found.size);
    checks.push({ id: `part:${part.name}`, ok: partSize.ok, ...partSize });
    if (!partSize.ok) {
      mismatches.push(`part "${part.name}" is ${(partSize.actual || []).map(round).join(' x ')} mm vs spec ${(partSize.expected || []).join(' x ')} mm`);
    }
  }

  const notWatertight = partList.filter((part) => part.watertight === false).map((part) => part.name);
  checks.push({ id: 'watertight', ok: notWatertight.length === 0, note: notWatertight.join(', ') });
  if (notWatertight.length) mismatches.push(`not watertight: ${notWatertight.join(', ')}`);

  const extra = partList
    .filter((part) => !(spec.parts || []).some((entry) => normalizeName(entry.name) === normalizeName(part.name)))
    .map((part) => part.name);

  return {
    ok: mismatches.length === 0,
    object: spec.object,
    coverage: { expected: (spec.parts || []).length, matched },
    checks,
    mismatches,
    extraParts: extra,
  };
}

const MINOR_RATIO = 0.05;

// A size deviation under 5% is a modelling tolerance, not a wrong shape. Once
// the repair budget is spent the turn continues instead of looping forever.
function minor(result) {
  if (!result || result.ok) return false;
  const failed = (result.checks || []).filter((check) => !check.ok);
  if (!failed.length) return false;
  return failed.every((check) => {
    if (check.delta == null || !Array.isArray(check.expected) || !check.expected.length) return false;
    const base = Math.max(...check.expected.map(Number).filter(Number.isFinite));
    return base > 0 && Number(check.delta) / base < MINOR_RATIO;
  });
}

function text(result) {
  if (!result) return '';
  if (result.ok) return `VERIFY ok: ${result.object} matches the reference (${result.coverage.matched}/${result.coverage.expected} parts, size within tolerance).`;
  return [
    `VERIFY FAILED for ${result.object}: fix these before reporting.`,
    ...result.mismatches.map((entry) => `- ${entry}`),
    result.extraParts.length ? `extra parts (allowed, but confirm they belong): ${result.extraParts.join(', ')}` : '',
    'Rebuild with sculta_model using the exact reference part names and sizes.',
  ].filter(Boolean).join('\n');
}

module.exports = { compare, compareSize, unionExtents, minor, MINOR_RATIO, text };
