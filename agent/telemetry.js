'use strict';

const crypto = require('crypto');
const { redactSecrets } = require('../utils/redact');

const SERVICE = process.env.OTEL_SERVICE_NAME || process.env.EXELYN_OTEL_SERVICE || 'exelyn-babu';
const MAX_QUEUE = Math.max(20, Number(process.env.EXELYN_OTEL_QUEUE) || 200);
const MAX_BATCH = Math.max(1, Number(process.env.EXELYN_OTEL_BATCH) || 40);
const queue = [];
let scheduled = false;
let inflight = null;
const stats = { sent: 0, failed: 0, dropped: 0, lastError: '' };

function endpoint() {
  return String(
    process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
    || process.env.EXELYN_OTLP_ENDPOINT
    || ''
  ).trim();
}

function enabled() {
  if (/^(0|false|no|off)$/i.test(String(process.env.EXELYN_OTEL || ''))) return false;
  return Boolean(endpoint());
}

function headers() {
  const raw = process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS
    || process.env.OTEL_EXPORTER_OTLP_HEADERS
    || '';
  const result = { 'content-type': 'application/json' };
  for (const pair of String(raw).split(',')) {
    const index = pair.indexOf('=');
    if (index <= 0) continue;
    const key = pair.slice(0, index).trim();
    let value = pair.slice(index + 1).trim();
    try { value = decodeURIComponent(value.replace(/\+/g, '%20')); } catch {}
    if (key) result[key] = value;
  }
  return result;
}

function traceId() {
  return crypto.randomBytes(16).toString('hex');
}

function spanId() {
  return crypto.randomBytes(8).toString('hex');
}

function valueOf(value) {
  if (value == null) return { stringValue: '' };
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) return { doubleValue: value };
  const text = redactSecrets(typeof value === 'object' ? JSON.stringify(value) : String(value));
  return { stringValue: text.slice(0, 4000) };
}

function attributes(input = {}) {
  return Object.entries(input)
    .filter(([, value]) => value !== undefined && value !== null)
    .slice(0, 64)
    .map(([key, value]) => ({ key: String(key).slice(0, 120), value: valueOf(value) }));
}

function nano(ms) {
  return String(BigInt(Math.max(0, Math.round(ms))) * 1000000n);
}

function span(name, input = {}, options = {}) {
  const now = Date.now();
  return {
    traceId: options.traceId || traceId(),
    spanId: spanId(),
    name: String(name || 'exelyn.event').slice(0, 200),
    start: options.start || now,
    end: options.end || now,
    attributes: input,
    ok: options.ok !== false,
  };
}

function finish(item, input = {}, ok = true) {
  item.end = Date.now();
  item.attributes = { ...item.attributes, ...input };
  item.ok = ok;
  return item;
}

function enqueue(item) {
  if (!enabled() || !item) return false;
  if (queue.length >= MAX_QUEUE) {
    queue.shift();
    stats.dropped += 1;
  }
  queue.push(item);
  scheduleFlush();
  return true;
}

function event(name, input = {}, options = {}) {
  return enqueue(span(name, input, options));
}

function record(name, input = {}, options = {}) {
  return enqueue(span(name, input, options));
}

function payload(items) {
  return {
    resourceSpans: [{
      resource: {
        attributes: attributes({
          'service.name': SERVICE,
          'service.version': process.env.npm_package_version || '',
          'deployment.environment': process.env.NODE_ENV || 'development',
        }),
      },
      scopeSpans: [{
        scope: { name: 'exelyn-babu', version: process.env.npm_package_version || '' },
        spans: items.map((item) => ({
          traceId: item.traceId,
          spanId: item.spanId,
          name: item.name,
          kind: 1,
          startTimeUnixNano: nano(item.start),
          endTimeUnixNano: nano(item.end),
          attributes: attributes(item.attributes),
          status: { code: item.ok === false ? 2 : 1 },
        })),
      }],
    }],
  };
}

async function send(items) {
  const url = endpoint();
  if (!url) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(process.env.EXELYN_OTEL_TIMEOUT_MS) || 5000));
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(payload(items)),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`OTLP HTTP ${response.status}`);
    stats.sent += items.length;
    stats.lastError = '';
    return true;
  } catch (err) {
    stats.failed += items.length;
    stats.lastError = redactSecrets(err.message || String(err)).slice(0, 500);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function flush() {
  if (inflight) return inflight;
  if (!queue.length || !enabled()) return Promise.resolve(false);
  const items = queue.splice(0, Math.min(MAX_BATCH, queue.length));
  inflight = send(items).finally(() => {
    inflight = null;
    if (queue.length) scheduleFlush();
  });
  return inflight;
}

function scheduleFlush() {
  if (scheduled) return;
  scheduled = true;
  setImmediate(() => {
    scheduled = false;
    flush().catch(() => {});
  });
}

function status() {
  return {
    enabled: enabled(),
    endpoint: endpoint() || null,
    service: SERVICE,
    queued: queue.length,
    inflight: Boolean(inflight),
    ...stats,
  };
}

function reset() {
  queue.length = 0;
  stats.sent = 0;
  stats.failed = 0;
  stats.dropped = 0;
  stats.lastError = '';
  return status();
}

module.exports = { SERVICE, enabled, endpoint, headers, span, finish, event, record, flush, status, reset, payload };
