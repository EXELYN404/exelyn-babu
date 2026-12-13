'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_FILE = path.join(ROOT, 'memory', 'metrics', 'agent.jsonl');
const MAX_EVENTS = Math.max(100, Number(process.env.EXELYN_METRICS_EVENTS) || 500);
const events = [];
const pending = [];
let flushScheduled = false;
let totals = empty();

function enabled() {
  return !/^(0|false|no|off)$/i.test(String(process.env.EXELYN_METRICS || ''));
}

function number(value) {
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : 0;
}

function empty() {
  return {
    calls: 0,
    errors: 0,
    cached: 0,
    promptTokens: 0,
    completionTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    cost: 0,
    latencyMs: 0,
    latencySamples: [],
    byProvider: {},
    byModel: {},
    byRole: {},
    byOperation: {},
  };
}

function bucket(group, key) {
  const name = String(key || 'unknown');
  if (!group[name]) {
    group[name] = {
      calls: 0,
      errors: 0,
      cached: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cost: 0,
      latencyMs: 0,
      latencySamples: [],
    };
  }
  return group[name];
}

function addTo(bucketValue, entry) {
  bucketValue.calls += 1;
  if (entry.ok === false) bucketValue.errors += 1;
  if (entry.cached) bucketValue.cached += 1;
  bucketValue.promptTokens += entry.promptTokens;
  bucketValue.completionTokens += entry.completionTokens;
  bucketValue.totalTokens += entry.totalTokens;
  bucketValue.cost += entry.cost;
  bucketValue.latencyMs += entry.latencyMs;
  if (entry.latencyMs > 0) bucketValue.latencySamples.push(entry.latencyMs);
}

function add(entry) {
  totals.calls += 1;
  if (entry.ok === false) totals.errors += 1;
  if (entry.cached) totals.cached += 1;
  totals.promptTokens += entry.promptTokens;
  totals.completionTokens += entry.completionTokens;
  totals.cacheReadTokens += entry.cacheReadTokens;
  totals.cacheWriteTokens += entry.cacheWriteTokens;
  totals.reasoningTokens += entry.reasoningTokens;
  totals.totalTokens += entry.totalTokens;
  totals.cost += entry.cost;
  totals.latencyMs += entry.latencyMs;
  if (entry.latencyMs > 0) totals.latencySamples.push(entry.latencyMs);
  addTo(bucket(totals.byProvider, entry.provider), entry);
  addTo(bucket(totals.byModel, entry.model), entry);
  addTo(bucket(totals.byRole, entry.role), entry);
  addTo(bucket(totals.byOperation, entry.operation), entry);
}

function pricePer1k(model) {
  if (/:free$/i.test(String(model || ''))) return 0;
  return number(process.env.EXELYN_PRICE_PER_1K);
}

function normalize(event = {}) {
  const promptTokens = number(event.promptTokens);
  const completionTokens = number(event.completionTokens);
  const cacheReadTokens = number(event.cacheReadTokens);
  const cacheWriteTokens = number(event.cacheWriteTokens);
  const reasoningTokens = number(event.reasoningTokens);
  const totalTokens = number(event.totalTokens) || promptTokens + completionTokens + cacheReadTokens + cacheWriteTokens + reasoningTokens;
  const model = String(event.model || '').slice(0, 160);
  return {
    id: `metric-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ts: new Date().toISOString(),
    operation: String(event.operation || 'call').slice(0, 40),
    provider: String(event.provider || '').slice(0, 80),
    model,
    role: String(event.role || 'default').slice(0, 80),
    promptTokens,
    completionTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    totalTokens,
    cost: number(event.cost) || Number(((totalTokens / 1000) * pricePer1k(model)).toFixed(8)),
    latencyMs: number(event.latencyMs),
    ok: event.ok !== false,
    cached: Boolean(event.cached),
    attempts: number(event.attempts),
    error: String(event.error || '').slice(0, 500),
  };
}

function metricsFile() {
  return process.env.EXELYN_METRICS_FILE ? path.resolve(process.env.EXELYN_METRICS_FILE) : DEFAULT_FILE;
}

function flush() {
  if (!pending.length) return;
  const lines = pending.splice(0, pending.length).join('');
  flushScheduled = false;
  try {
    const file = metricsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lines, 'utf8');
  } catch {}
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  setImmediate(flush);
}

function record(event = {}) {
  if (!enabled()) return null;
  const entry = normalize(event);
  add(entry);
  events.push(entry);
  if (events.length > MAX_EVENTS) events.shift();
  pending.push(`${JSON.stringify(entry)}\n`);
  scheduleFlush();
  return entry;
}

function percentile(samples, value) {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((value / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 100) / 100;
}

function summarize(value) {
  const samples = value.latencySamples || [];
  return {
    calls: value.calls,
    errors: value.errors,
    cached: value.cached,
    promptTokens: value.promptTokens,
    completionTokens: value.completionTokens,
    totalTokens: value.totalTokens,
    cost: Number(value.cost.toFixed(8)),
    avgLatencyMs: value.calls ? Math.round((value.latencyMs / value.calls) * 100) / 100 : 0,
    p50LatencyMs: percentile(samples, 50),
    p95LatencyMs: percentile(samples, 95),
  };
}

function snapshot(options = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 10));
  const group = (source) => Object.fromEntries(
    Object.entries(source).sort((a, b) => b[1].calls - a[1].calls).map(([key, value]) => [key, summarize(value)])
  );
  return {
    enabled: enabled(),
    file: metricsFile(),
    totals: summarize(totals),
    cacheReadTokens: totals.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens,
    reasoningTokens: totals.reasoningTokens,
    byProvider: group(totals.byProvider),
    byModel: group(totals.byModel),
    byRole: group(totals.byRole),
    byOperation: group(totals.byOperation),
    recent: events.slice(-limit),
  };
}

function reset() {
  for (const key of Object.keys(totals)) delete totals[key];
  Object.assign(totals, empty());
  events.length = 0;
  try {
    const file = metricsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '', 'utf8');
  } catch {}
  return snapshot();
}

function format(options = {}) {
  const snap = snapshot(options);
  const t = snap.totals;
  const lines = [
    `calls=${t.calls} errors=${t.errors} tokens=${t.totalTokens} cost=$${t.cost}`,
    `latency avg=${t.avgLatencyMs}ms p50=${t.p50LatencyMs}ms p95=${t.p95LatencyMs}ms`,
  ];
  for (const [name, value] of Object.entries(snap.byModel)) {
    lines.push(`${name}: calls=${value.calls} tokens=${value.totalTokens} avg=${value.avgLatencyMs}ms`);
  }
  return lines.join('\n');
}

process.once('exit', () => {
  try { flush(); } catch {}
});

module.exports = { enabled, record, snapshot, reset, format, flush, metricsFile };
