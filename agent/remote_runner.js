'use strict';

const http = require('http');
const https = require('https');

function baseUrl(options = {}) {
  return String(options.url || process.env.EXELYN_REMOTE_URL || `http://127.0.0.1:${process.env.EXELYN_SERVER_PORT || 4096}`).replace(/\/$/, '');
}

function token() {
  return process.env.EXELYN_SERVER_TOKEN || '';
}

function request(method, target, body, options = {}) {
  const url = new URL(target);
  const lib = url.protocol === 'https:' ? https : http;
  const payload = body == null ? null : JSON.stringify(body);
  const headers = {
    Accept: 'application/json',
    ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
    ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
  };
  return new Promise((resolve, reject) => {
    const req = lib.request({
      hostname: url.hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method,
      headers,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = data ? JSON.parse(data) : null; } catch {}
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error = new Error(`Remote HTTP ${res.statusCode}: ${json?.error || data.slice(0, 240)}`);
          error.status = res.statusCode;
          return reject(error);
        }
        resolve(json);
      });
    });
    req.on('error', reject);
    req.setTimeout(Math.max(5000, Number(options.timeoutMs) || 30000), () => req.destroy(new Error('Remote request timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function submit(input, options = {}) {
  const base = baseUrl(options);
  const result = await request('POST', `${base}/api/daemon/sessions`, {
    input: String(input || ''),
    title: options.title,
    workspace: options.workspace,
    model: options.model,
    approvalMode: options.approvalMode || options.approval || 'auto',
  }, options);
  return { ok: Boolean(result?.ok), ...result, url: base };
}

async function status(id, options = {}) {
  const base = baseUrl(options);
  const state = await request('GET', `${base}/api/daemon/sessions/${encodeURIComponent(id)}`, null, options);
  return { ok: true, url: base, state };
}

async function events(id, after = 0, options = {}) {
  const base = baseUrl(options);
  const data = await request('GET', `${base}/api/daemon/sessions/${encodeURIComponent(id)}/events?after=${Number(after) || 0}`, null, options);
  return { ok: true, ...data };
}

async function cancel(id, options = {}) {
  const base = baseUrl(options);
  return request('POST', `${base}/api/daemon/sessions/${encodeURIComponent(id)}/cancel`, {}, options);
}

async function steer(id, input, options = {}) {
  const base = baseUrl(options);
  return request('POST', `${base}/api/daemon/sessions/${encodeURIComponent(id)}/steer`, { input: String(input || '') }, options);
}

async function approve(id, approvalId, decision, options = {}) {
  const base = baseUrl(options);
  return request('POST', `${base}/api/daemon/sessions/${encodeURIComponent(id)}/approve`, { approvalId, decision }, options);
}

async function wait(id, options = {}) {
  const started = Date.now();
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 30 * 60 * 1000);
  const pollMs = Math.max(500, Number(options.pollMs) || 1500);
  let after = Number(options.after) || 0;
  let state = null;
  while (Date.now() - started < timeoutMs) {
    const current = await status(id, options);
    state = current.state;
    if (options.onEvent) {
      const fresh = (state.events || []).filter((event) => Number(event.ts || 0) > after);
      for (const event of fresh) {
        after = Math.max(after, Number(event.ts || 0));
        try { options.onEvent(event, state); } catch {}
      }
    }
    if (['done', 'cancelled', 'failed'].includes(String(state.status || ''))) {
      return { ok: state.status === 'done', status: state.status, state };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return { ok: false, status: 'timeout', error: 'Remote session timeout.', state };
}

function format(result) {
  if (!result) return 'Remote tidak tersedia.';
  if (result.state) {
    const state = result.state;
    return [
      `Session ${state.id}`,
      `Status  ${state.status}`,
      `Output  ${String(state.output || state.error || '').slice(0, 1200) || '-'}`,
      `Events  ${(state.events || []).length}`,
    ].join('\n');
  }
  if (result.session) return `Session ${result.session.id} · ${result.session.status}\n${result.session.title || ''}`;
  if (result.ok === false) return `Remote gagal: ${result.error || 'unknown'}`;
  return JSON.stringify(result, null, 2);
}

module.exports = { baseUrl, token, request, submit, status, events, cancel, steer, approve, wait, format };
