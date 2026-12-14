#!/usr/bin/env node
'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const benchmark = require('../agent/benchmark');

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1] || fallback;
}

function flag(name) {
  return process.argv.includes(name);
}

async function main() {
  let current = arg('--current', '');
  if (flag('--run')) {
    const suiteFile = arg('--cases', '');
    let suite;
    if (suiteFile) {
      try {
        suite = JSON.parse(require('fs').readFileSync(suiteFile, 'utf8'));
      } catch (err) {
        console.error(`Suite could not be read: ${err.message}`);
        process.exitCode = 1;
        return;
      }
    }
    const result = await benchmark.run({
      workspace: process.cwd(),
      model: arg('--model', process.env.EXELYN_BENCH_MODEL || ''),
      cases: suite,
    });
    if (!result.ok) {
      console.error(result.error || 'Benchmark failed.');
      process.exitCode = 1;
      return;
    }
    current = result.id;
    console.log(benchmark.format(result));
  }
  const gate = benchmark.gate({
    baseline: arg('--baseline', ''),
    current,
    minPassRate: arg('--min-pass-rate', process.env.EXELYN_BENCH_MIN_PASS_RATE || '1'),
    maxAvgMs: arg('--max-avg-ms', process.env.EXELYN_BENCH_MAX_AVG_MS || ''),
    maxTokens: arg('--max-tokens', process.env.EXELYN_BENCH_MAX_TOKENS || ''),
    maxRegressionPct: arg('--max-regression-pct', process.env.EXELYN_BENCH_MAX_REGRESSION_PCT || '20'),
    requireBaseline: flag('--require-baseline'),
  });
  console.log(`Gate: ${gate.ok ? 'PASS' : 'FAIL'}`);
  console.log(`current: ${gate.current || '-'} · baseline: ${gate.baseline || '-'}`);
  if (gate.summary) {
    console.log(`pass=${gate.summary.passRate} avg=${gate.summary.avgMs}ms p95=${gate.summary.p95Ms}ms tokens=${gate.summary.tokens}`);
  }
  for (const reason of gate.reasons || []) console.log(`- ${reason}`);
  if (gate.ok && flag('--update-baseline')) {
    const saved = benchmark.saveBaseline(current || undefined);
    console.log(saved.ok ? `Baseline diperbarui: ${saved.baseline}` : saved.error);
  }
  process.exitCode = gate.ok ? 0 : 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
