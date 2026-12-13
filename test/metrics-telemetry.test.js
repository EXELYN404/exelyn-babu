'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-metrics-'));
process.env.EXELYN_METRICS_FILE = path.join(dir, 'metrics.jsonl');
process.env.EXELYN_METRICS = '1';

const metrics = require('../agent/metrics');
const telemetry = require('../agent/telemetry');
const tools = require('../agent/modern_tools');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('metrics aggregate tokens, cost, latency, and cache usage', async () => {
  metrics.reset();
  metrics.record({
    operation: 'chat', provider: 'groq', model: 'llama-3.3-70b-versatile', role: 'builder',
    promptTokens: 100, completionTokens: 20, cacheReadTokens: 10, latencyMs: 120, ok: true,
  });
  metrics.record({
    operation: 'chat', provider: 'groq', model: 'llama-3.3-70b-versatile', role: 'builder',
    promptTokens: 50, completionTokens: 10, latencyMs: 80, ok: false, error: 'timeout',
  });
  await new Promise((resolve) => setImmediate(resolve));
  const snapshot = metrics.snapshot({ limit: 5 });
  assert.equal(snapshot.totals.calls, 2);
  assert.equal(snapshot.totals.errors, 1);
  assert.equal(snapshot.totals.promptTokens, 150);
  assert.equal(snapshot.totals.totalTokens, 190);
  assert.equal(snapshot.cacheReadTokens, 10);
  assert.equal(snapshot.byProvider.groq.calls, 2);
  assert.equal(snapshot.byModel['llama-3.3-70b-versatile'].calls, 2);
  assert.equal(snapshot.recent.length, 2);
  const lines = fs.readFileSync(process.env.EXELYN_METRICS_FILE, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).promptTokens, 100);
});

test('agent_metrics tool exposes the aggregate without provider calls', async () => {
  const output = await tools.execute('agent_metrics', { limit: 2 }, { toolsets: 'all' });
  const parsed = JSON.parse(output);
  assert.equal(parsed.enabled, true);
  assert.ok(parsed.totals.calls >= 2);
});

test('telemetry exports OTLP JSON spans and reports queue status', async () => {
  process.env.EXELYN_OTLP_ENDPOINT = 'http://collector.test/v1/traces';
  process.env.EXELYN_OTEL = '1';
  telemetry.reset();
  let captured = null;
  const previous = global.fetch;
  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 200 };
  };
  try {
    assert.equal(telemetry.enabled(), true);
    telemetry.event('exelyn.tool_result', { tool: 'read_file', ok: true });
    await telemetry.flush();
    assert.equal(captured.url, 'http://collector.test/v1/traces');
    const body = JSON.parse(captured.options.body);
    const span = body.resourceSpans[0].scopeSpans[0].spans[0];
    assert.equal(span.name, 'exelyn.tool_result');
    assert.equal(span.status.code, 1);
    assert.ok(span.traceId.length === 32);
    assert.ok(span.spanId.length === 16);
    assert.equal(telemetry.status().sent, 1);
  } finally {
    global.fetch = previous;
    delete process.env.EXELYN_OTLP_ENDPOINT;
    delete process.env.EXELYN_OTEL;
  }
});

test('observability_status tool reports OTLP configuration', async () => {
  const output = await tools.execute('observability_status', {}, { toolsets: 'all' });
  const parsed = JSON.parse(output);
  assert.equal(typeof parsed.enabled, 'boolean');
  assert.equal(typeof parsed.queued, 'number');
});
