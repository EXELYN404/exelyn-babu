'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { estimateTokens } = require('../utils/context');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_BENCH_DIR ? path.resolve(process.env.EXELYN_BENCH_DIR) : path.join(ROOT, 'memory', 'benchmarks');
const RUNS = path.join(DIR, 'results');
const LATEST = path.join(DIR, 'latest.json');
const BASELINE = path.join(DIR, 'baseline.json');

const DEFAULT_CASES = [
  {
    id: 'smoke-reply',
    prompt: 'Reply with exactly: PONG',
    expect: 'PONG',
    maxSteps: 1,
  },
  {
    id: 'repo-read',
    prompt: 'Read package.json and report the project name and version. Do not change files.',
    expect: 'exelyn-babu',
    maxSteps: 4,
  },
];

function ensure() { fs.mkdirSync(RUNS, { recursive: true }); }
function id(prefix = 'bench') { return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function normalizeCase(value) {
  if (typeof value === 'string') return { id: value.slice(0, 80), prompt: value, expect: '', maxSteps: 8 };
  if (!value || typeof value !== 'object') return null;
  return {
    id: String(value.id || value.name || `case-${Math.random().toString(36).slice(2, 6)}`).slice(0, 120),
    category: String(value.category || value.kind || 'general').slice(0, 40),
    prompt: String(value.prompt || value.input || value.task || '').trim(),
    expect: String(value.expect || value.contains || value.expected || ''),
    expectRegex: value.regex ? String(value.regex) : '',
    expectedTools: Array.isArray(value.expectedTools) ? value.expectedTools.map(String) : [],
    maxSteps: Math.max(1, Math.min(32, Number(value.maxSteps) || 8)),
    timeoutMs: Math.max(1000, Number(value.timeoutMs) || 120000),
  };
}

function cases(input) {
  const list = Array.isArray(input) ? input : (input?.cases || DEFAULT_CASES);
  return list.map(normalizeCase).filter((item) => item && item.prompt);
}

function outputOf(result) {
  return String(result?.output || result?.text || result?.error || '');
}

function toolsOf(result) {
  return Array.from(new Set((result?.steps || [])
    .map((step) => step.tool || step.name || (step.role && step.role !== 'assistant' && step.role !== 'user' ? step.role : ''))
    .filter(Boolean)));
}

function evaluateCase(testCase, result, durationMs) {
  const output = outputOf(result);
  const tools = toolsOf(result);
  const success = result?.success !== false && !result?.cancelled;
  const expectOk = !testCase.expect || output.toLowerCase().includes(testCase.expect.toLowerCase());
  const regexOk = !testCase.expectRegex || (() => { try { return new RegExp(testCase.expectRegex, 'i').test(output); } catch { return false; } })();
  const missingTools = testCase.expectedTools.filter((tool) => !tools.includes(tool));
  const blocked = /TASK CODING BELUM|batas \d+ langkah|Task dihentikan|DIBLOKIR|\bblocked\b/i.test(output);
  const pass = success && !blocked && expectOk && regexOk && missingTools.length === 0;
  const tokens = Number(result?.usage?.total_tokens || result?.usage?.totalTokens || result?.usage?.estimatedTokens || 0) || estimateTokens(output);
  const toolAccuracy = testCase.expectedTools.length
    ? Number(((testCase.expectedTools.length - missingTools.length) / testCase.expectedTools.length).toFixed(4))
    : 1;
  return {
    id: testCase.id,
    category: testCase.category,
    pass,
    success,
    blocked,
    expectOk,
    regexOk,
    missingTools,
    tools,
    toolAccuracy,
    durationMs,
    tokens,
    tokensPerSecond: durationMs > 0 ? Number((tokens / (durationMs / 1000)).toFixed(3)) : 0,
    output: output.slice(0, 4000),
    error: result?.error || null,
  };
}

async function run(options = {}) {
  const list = cases(options.cases || readJson(path.join(DIR, 'suite.json'), null));
  if (!list.length) return { ok: false, error: 'Benchmark suite kosong.' };
  const runner = options.runner || (async (prompt, ctx) => {
    const orchestrator = require('../orchestrator');
    return orchestrator.run(prompt, ctx);
  });
  const workspace = path.resolve(options.workspace || process.cwd());
  const started = Date.now();
  const results = [];
  for (const testCase of list) {
    const caseStarted = Date.now();
    let result;
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`case timeout ${testCase.id}`)), testCase.timeoutMs);
        timer.unref?.();
      });
      result = await Promise.race([
        runner(testCase.prompt, {
          stream: false,
          autoApprove: true,
          approvalMode: 'auto',
          workspace,
          maxSteps: testCase.maxSteps,
          ...(options.ctx || {}),
        }),
        timeout,
      ]);
    } catch (err) {
      result = { success: false, error: err.message, output: '' };
    } finally {
      if (timer) clearTimeout(timer);
    }
    results.push(evaluateCase(testCase, result, Date.now() - caseStarted));
  }
  const summary = summarize(results, Date.now() - started);
  const record = {
    id: options.id || id(),
    at: new Date().toISOString(),
    workspace,
    model: options.model || options.ctx?.model || null,
    suite: list.map((item) => item.id),
    summary,
    results,
  };
  ensure();
  writeJson(path.join(RUNS, `${record.id}.json`), record);
  writeJson(LATEST, record);
  return { ok: true, ...record };
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function summarize(results, durationMs) {
  const passed = results.filter((item) => item.pass).length;
  const durations = results.map((item) => item.durationMs);
  const tokens = results.reduce((sum, item) => sum + (item.tokens || 0), 0);
  const coding = results.filter((item) => item.category === 'coding');
  const codingPassed = coding.filter((item) => item.pass).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length ? Number((passed / results.length).toFixed(4)) : 0,
    durationMs,
    avgMs: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0,
    p95Ms: percentile(durations, 95),
    tokens,
    tokensPerSecond: durationMs > 0 ? Number((tokens / (durationMs / 1000)).toFixed(3)) : 0,
    toolAccuracy: results.length
      ? Number((results.reduce((sum, item) => sum + (item.toolAccuracy ?? 1), 0) / results.length).toFixed(4))
      : 0,
    coding: { total: coding.length, passed: codingPassed, passRate: coding.length ? Number((codingPassed / coding.length).toFixed(4)) : 0 },
  };
}

function list(limit = 20) {
  ensure();
  return fs.readdirSync(RUNS)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readJson(path.join(RUNS, name), null))
    .filter(Boolean)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}

function latest() { return readJson(LATEST, null); }

function load(idOrFile) {
  if (!idOrFile) return latest();
  const file = fs.existsSync(idOrFile) ? idOrFile : path.join(RUNS, `${idOrFile}.json`);
  return readJson(file, null);
}

function saveBaseline(idOrFile) {
  const run = load(idOrFile);
  if (!run) return { ok: false, error: 'Benchmark run tidak ditemukan.' };
  writeJson(BASELINE, run);
  return { ok: true, baseline: BASELINE, id: run.id };
}

function compare(base, current) {
  if (!base || !current) return { ok: false, error: 'Baseline/current tidak ditemukan.' };
  const delta = (key) => Number(current.summary?.[key] || 0) - Number(base.summary?.[key] || 0);
  return {
    ok: true,
    base: base.id,
    current: current.id,
    passRate: delta('passRate'),
    avgMs: delta('avgMs'),
    p95Ms: delta('p95Ms'),
    tokens: delta('tokens'),
    faster: delta('avgMs') < 0,
    better: delta('passRate') > 0 || (delta('passRate') === 0 && delta('avgMs') <= 0),
  };
}

function gate(options = {}) {
  const base = options.baseline ? load(options.baseline) : readJson(BASELINE, null);
  const current = options.current ? load(options.current) : latest();
  if (!current) return { ok: false, reasons: ['Belum ada hasil benchmark.'], current: null };
  const minPassRate = Number.isFinite(Number(options.minPassRate)) ? Number(options.minPassRate) : 1;
  const maxAvgMs = Number(options.maxAvgMs) || Number(process.env.EXELYN_BENCH_MAX_AVG_MS) || 0;
  const maxTokens = Number(options.maxTokens) || Number(process.env.EXELYN_BENCH_MAX_TOKENS) || 0;
  const maxRegressionPct = Number(options.maxRegressionPct) || Number(process.env.EXELYN_BENCH_MAX_REGRESSION_PCT) || 20;
  const reasons = [];
  if (current.summary.passRate < minPassRate) reasons.push(`passRate ${current.summary.passRate} < ${minPassRate}`);
  if (maxAvgMs && current.summary.avgMs > maxAvgMs) reasons.push(`avgMs ${current.summary.avgMs} > ${maxAvgMs}`);
  if (maxTokens && current.summary.tokens > maxTokens) reasons.push(`tokens ${current.summary.tokens} > ${maxTokens}`);
  if (base) {
    const delta = compare(base, current);
    if (delta.passRate < 0) reasons.push(`passRate turun ${delta.passRate}`);
    if (base.summary.avgMs && delta.avgMs > base.summary.avgMs * (maxRegressionPct / 100)) {
      reasons.push(`avgMs naik ${delta.avgMs}ms > ${maxRegressionPct}% baseline`);
    }
    if (base.summary.tokens && current.summary.tokens > base.summary.tokens * (1 + maxRegressionPct / 100)) {
      reasons.push(`tokens naik > ${maxRegressionPct}% baseline`);
    }
  } else if (options.requireBaseline) {
    reasons.push('baseline belum ada');
  }
  return {
    ok: reasons.length === 0,
    reasons,
    current: current.id,
    baseline: base?.id || null,
    summary: current.summary,
    delta: base ? compare(base, current) : null,
  };
}

function format(run) {
  if (!run) return 'Belum ada benchmark.';
  if (run.ok === false) return run.error || 'Benchmark gagal.';
  const lines = [
    `Benchmark ${run.id} · ${run.at}`,
    `pass ${run.summary.passed}/${run.summary.total} (${Math.round(run.summary.passRate * 100)}%) · avg ${run.summary.avgMs}ms · p95 ${run.summary.p95Ms}ms · tokens ${run.summary.tokens} · tok/s ${run.summary.tokensPerSecond} · tool ${Math.round((run.summary.toolAccuracy || 0) * 100)}%`,
  ];
  if (run.summary.coding?.total) lines.push(`coding ${run.summary.coding.passed}/${run.summary.coding.total} (${Math.round(run.summary.coding.passRate * 100)}%)`);
  for (const item of run.results || []) {
    lines.push(`${item.pass ? 'PASS' : 'FAIL'} ${item.id} · ${item.durationMs}ms · tok/s ${item.tokensPerSecond || 0}${item.error ? ` · ${item.error}` : ''}`);
  }
  return lines.join('\n');
}

module.exports = { DIR, RUNS, LATEST, BASELINE, DEFAULT_CASES, cases, run, summarize, list, latest, load, saveBaseline, compare, gate, format, evaluateCase };
