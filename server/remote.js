'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const trace = require('../agent/trace');
const sessionService = require('./session_service');
const a2a = require('../agent/a2a');
const agui = require('../agent/agui');
const mcpServer = require('../agent/mcp_server');

const WEB_DIST = path.join(__dirname, '..', 'web', 'dist');
const WEB_INDEX = path.join(WEB_DIST, 'index.html');

function serveWeb(res, pathname) {
  if (!fs.existsSync(WEB_INDEX)) return false;
  const rel = pathname.replace(/^\/+/, '');
  const asset = rel && rel !== 'share' && !rel.startsWith('share/') ? path.resolve(WEB_DIST, rel) : '';
  if (asset && asset.startsWith(`${WEB_DIST}${path.sep}`) && fs.existsSync(asset) && fs.statSync(asset).isFile()) {
    const ext = path.extname(asset);
    const types = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable' });
    fs.createReadStream(asset).pipe(res);
    return true;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  fs.createReadStream(WEB_INDEX).pipe(res);
  return true;
}

function token() {
  return process.env.EXELYN_SERVER_TOKEN || '';
}

function authorized(req) {
  const expected = token();
  if (!expected) return true;
  const header = String(req.headers.authorization || '');
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  const supplied = bearer || String(req.headers['x-exelyn-token'] || '');
  if (!supplied || supplied.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

function json(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...extraHeaders });
  res.end(body);
}

function baseUrl(req, options = {}) {
  if (options.publicUrl) return String(options.publicUrl).replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${process.env.EXELYN_SERVER_PORT || 4096}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > limit) {
        reject(new Error('Body terlalu besar.'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[char]));
}

function sharePage(id) {
  const events = trace.read(id, 5000);
  if (!events.length) return null;
  const rows = events.map((event) => {
    const safe = escapeHtml(JSON.stringify(event, null, 2));
    return `<details><summary>${new Date(event.ts).toISOString()} · ${escapeHtml(event.type)}</summary><pre>${safe}</pre></details>`;
  }).join('\n');
  return `<!doctype html>
<meta charset="utf-8">
<title>EXELYN share ${escapeHtml(id)}</title>
<style>
  :root { color-scheme: dark; }
  body { font: 14px/1.55 system-ui, sans-serif; background: #131a26; color: #e2e8f0; max-width: 960px; margin: 32px auto; padding: 0 20px; }
  h1 { font-size: 18px; letter-spacing: .04em; color: #47e4d5; }
  details { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; margin: 8px 0; }
  summary { cursor: pointer; color: #47e4d5; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 8px 0 0; color: #cbd5e1; }
</style>
<h1>EXELYN BABU trace · ${escapeHtml(id)}</h1>
${rows}`;
}

function createServer(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = options.port === undefined ? 4096 : Number(options.port);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/health') {
        return json(res, 200, { ok: true, service: 'exelyn', version: require('../tui/features').readVersion() });
      }
      if (url.pathname === '/.well-known/agent-card.json' || url.pathname === '/.well-known/agent.json') {
        return json(res, 200, a2a.agentCard(baseUrl(req, options)));
      }
      if (req.method === 'OPTIONS' && ['/a2a', '/agui', '/api/agui', '/mcp'].includes(url.pathname)) {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': String(options.corsOrigin || ''),
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Exelyn-Token',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        });
        return res.end();
      }
      if (url.pathname.startsWith('/api/share/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/share/'.length));
        const events = trace.read(id, 5000);
        if (!events.length) return json(res, 404, { error: 'trace not found' });
        return json(res, 200, { id, events });
      }
      if (url.pathname.startsWith('/share/')) {
        if (serveWeb(res, url.pathname)) return;
        const html = sharePage(url.pathname.split('/').pop());
        if (!html) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      if (url.pathname === '/' || url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico') {
        if (serveWeb(res, url.pathname)) return;
      }
      if (url.pathname === '/api/channels/slack' && req.method === 'POST') {
        const raw = await readBody(req);
        const payload = JSON.parse(raw || '{}');
        if (payload.type === 'url_verification') return json(res, 200, { challenge: payload.challenge });
        req.exelynPayload = payload;
      }
      if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });

      if (url.pathname === '/mcp' && req.method === 'POST') {
        return mcpServer.handleHttp(req, res, {
          runner: options.runner,
          workspace: options.workspace,
          model: options.model,
          approvalMode: options.approvalMode,
        });
      }
      if (url.pathname === '/a2a' && req.method === 'POST') {
        const raw = await readBody(req);
        let payload;
        try { payload = JSON.parse(raw || '{}'); } catch (err) { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }); }
        const streaming = ['SendStreamingMessage', 'message/stream', 'SubscribeToTask', 'tasks/resubscribe'].includes(String(payload?.method || ''));
        if (streaming) return a2a.handleStreamingRpc(payload, req, res, { baseUrl: baseUrl(req, options), ...options });
        return json(res, 200, await a2a.handleRpc(payload, { baseUrl: baseUrl(req, options), ...options }));
      }
      if ((url.pathname === '/agui' || url.pathname === '/api/agui') && req.method === 'POST') {
        return agui.handle(req, res, {
          readBody,
          workspace: options.workspace,
          model: options.model,
          approvalMode: options.approvalMode,
          ...options,
        });
      }
      if (url.pathname === '/api/daemon/sessions' && req.method === 'GET') {
        return json(res, 200, { sessions: sessionService.list() });
      }
      if (url.pathname === '/api/daemon/sessions' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const started = sessionService.start(body);
        return json(res, started.ok ? 202 : 400, started);
      }
      const daemonMatch = url.pathname.match(/^\/api\/daemon\/sessions\/([A-Za-z0-9_.-]+)(?:\/(approve|cancel|steer|events))?$/);
      if (daemonMatch) {
        const id = daemonMatch[1];
        const action = daemonMatch[2] || '';
        if (!action && req.method === 'GET') {
          const state = sessionService.get(id);
          return state ? json(res, 200, state) : json(res, 404, { error: 'Session not found.' });
        }
        if (action === 'events' && req.method === 'GET') {
          const state = sessionService.get(id);
          if (!state) return json(res, 404, { error: 'Session not found.' });
          const after = Number(url.searchParams.get('after') || 0);
          return json(res, 200, {
            id,
            status: state.status,
            events: state.events.filter((event) => Number(event.ts || 0) > after),
          });
        }
        if (action === 'approve' && req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          return json(res, 200, sessionService.approve(id, body.approvalId || body.id, body.decision, body));
        }
        if (action === 'cancel' && req.method === 'POST') {
          return json(res, 200, sessionService.cancel(id));
        }
        if (action === 'steer' && req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          return json(res, 200, sessionService.steer(id, body.input));
        }
        return json(res, 405, { error: 'method not allowed' });
      }

      if (url.pathname === '/api/sessions' && req.method === 'GET') {
        return json(res, 200, { sessions: trace.list(50) });
      }
      if (url.pathname === '/api/runtime' && req.method === 'GET') {
        return json(res, 200, require('../agent/runtime_os').status({ workspace: options.workspace }));
      }
      if (url.pathname === '/api/runtime/verify' && req.method === 'GET') {
        const runId = String(url.searchParams.get('runId') || url.searchParams.get('id') || '');
        if (!runId) return json(res, 400, { error: 'runId is required' });
        const value = require('../agent/runtime_os').verify(runId);
        return json(res, value.ok ? 200 : 404, value);
      }
      if (url.pathname === '/api/runtime/replay' && req.method === 'GET') {
        const runId = String(url.searchParams.get('runId') || url.searchParams.get('id') || '');
        if (!runId) return json(res, 400, { error: 'runId is required' });
        const value = require('../agent/runtime_os').inspectReplay(runId);
        return json(res, value.ok ? 200 : 404, value);
      }
      if (url.pathname === '/api/mission-control' && req.method === 'GET') {
        return json(res, 200, require('../agent/mission_control').status());
      }
      if (url.pathname === '/api/autonomic/status' && req.method === 'GET') {
        return json(res, 200, require('../agent/autonomic/core').status());
      }
      if (url.pathname === '/api/autonomic/queue' && req.method === 'GET') {
        return json(res, 200, require('../agent/autonomic/evolution_queue').status());
      }
      if (url.pathname === '/api/autonomic/changelog' && req.method === 'GET') {
        const limit = Number(url.searchParams.get('limit') || 20);
        return json(res, 200, { entries: require('../agent/autonomic/core').changelog(limit) });
      }
      if (url.pathname === '/api/autonomic/health' && req.method === 'GET') {
        const status = require('../agent/autonomic/core').status();
        return json(res, status.telemetry?.health ? 200 : 503, {
          ok: Boolean(status.started && status.telemetry?.health),
          health: status.telemetry?.health || null,
          frozen: status.frozen,
          trust: status.trust?.ok || false,
        });
      }
      if (url.pathname === '/api/autonomic/trust' && req.method === 'GET') {
        return json(res, 200, require('../agent/autonomic/trust_kernel').status());
      }
      if (url.pathname === '/api/autonomic/freeze' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const state = require('../agent/autonomic/core').freeze(body.frozen !== false, body.by || 'api', body.reason || '');
        return json(res, 200, state);
      }
      if (url.pathname === '/api/autonomic/approve' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const id = String(body.id || '');
        if (!id) return json(res, 400, { error: 'id is required' });
        const updated = require('../agent/autonomic/core').approve(id, body.decision === 'reject' ? 'reject' : 'approve', body.by || 'api', body.reason || '');
        if (!updated) return json(res, 404, { error: 'proposal not found' });
        return json(res, 200, updated);
      }
      if (url.pathname === '/api/autonomic/trust/refresh' && req.method === 'POST') {
        return json(res, 200, require('../agent/autonomic/trust_kernel').refresh());
      }
      if (url.pathname === '/api/hyper/status' && req.method === 'GET') {
        return json(res, 200, require('../agent/hyper_autonomy/core').status(options.workspace));
      }
      if (url.pathname === '/api/hyper/metrics' && req.method === 'GET') {
        return json(res, 200, require('../agent/hyper_autonomy/metrics').status(options.workspace));
      }
      if (url.pathname === '/api/hyper/learning' && req.method === 'GET') {
        return json(res, 200, require('../agent/hyper_autonomy/router_learning').status(options.workspace));
      }
      if (url.pathname === '/api/hyper/delivery/plan' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, require('../agent/hyper_autonomy/delivery_autopilot').plan({
          command: body.command || body.input || '',
          branch: body.branch || '',
          apply: body.apply === true,
          allowPush: body.allow_push === true || body.allowPush === true,
          allowPr: body.allow_pr === true || body.allowPr === true,
        }));
      }
      if (url.pathname === '/api/hyper/canary' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, require('../agent/hyper_autonomy/canary').compare(body.baseline || {}, body.current || {}, body));
      }
      if (url.pathname === '/api/hyper/dependency' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const audit = require('../agent/hyper_autonomy/dependency_audit');
        return json(res, 200, audit.plan(audit.parse(body.payload || body), body));
      }
      if (url.pathname === '/api/hyper/memory/consolidate' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, require('../agent/hyper_autonomy/memory_consolidator').run({
          workspace: options.workspace,
          max: body.max,
          threshold: body.threshold,
          apply: body.apply === true,
        }));
      }
      if (url.pathname === '/api/hyper/docs/audit' && req.method === 'GET') {
        return json(res, 200, require('../agent/hyper_autonomy/docs_sync').audit({ root: options.workspace }));
      }
      if (url.pathname === '/api/hyper/ops' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        return json(res, 200, await require('../agent/hyper_autonomy/ops').dispatch(body.action || body.op, body));
      }
      if (url.pathname === '/api/hyper/staged' && req.method === 'GET') {
        const query = String(url.searchParams.get('q') || url.searchParams.get('query') || '').trim();
        if (!query) return json(res, 200, require('../agent/hyper_autonomy/intent_predictor').status(options.workspace));
        return json(res, 200, require('../agent/hyper_autonomy/core').staged(query, options.workspace));
      }
      if (url.pathname === '/api/hyper/discover' && req.method === 'GET') {
        const need = String(url.searchParams.get('q') || url.searchParams.get('query') || '').trim();
        return json(res, 200, require('../agent/hyper_autonomy/core').discover({ workspace: options.workspace, need, limit: Number(url.searchParams.get('limit') || 5) }));
      }
      if (url.pathname === '/api/hyper/route' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        if (!String(body.input || '').trim()) return json(res, 400, { error: 'input is required' });
        return json(res, 200, require('../agent/hyper_autonomy/core').route(body.input, { workspace: options.workspace, risk: body.risk }));
      }
      if (url.pathname.startsWith('/api/channels/') && req.method === 'POST') {
        const channel = url.pathname.split('/').pop();
        const payload = req.exelynPayload || JSON.parse((await readBody(req)) || '{}');
        const incoming = require('../agent/channels').parseIncoming(channel, payload);
        if (!incoming.text) return json(res, 400, { error: 'empty text' });
        const sessionId = trace.newSessionId(channel);
        const result = await require('../orchestrator').run(incoming.text, {
          stream: false,
          autoApprove: true,
          approvalMode: 'auto',
          onEvent: (event) => trace.append(sessionId, event),
        });
        return json(res, 200, { sessionId, channel, ok: Boolean(result?.success), output: result?.output || result?.error || '' });
      }
      if (url.pathname === '/api/run' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const input = String(body.input || body.task || '').trim();
        if (!input) return json(res, 400, { error: 'input wajib diisi' });
        const sessionId = trace.newSessionId('remote');
        const stream = url.searchParams.get('stream') === '1';
        if (stream) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache' });
          const write = (event) => res.write(`${JSON.stringify({ sessionId, ...event })}\n`);
          const result = await require('../orchestrator').run(input, {
            stream: true,
            approvalMode: body.approval || 'auto',
            autoApprove: body.approval !== 'manual',
            fullAccess: body.approval === 'full',
            responseSchema: body.response_schema || body.responseSchema,
            onEvent: (event) => { trace.append(sessionId, event); write(event); },
          });
          write({ type: 'final', ok: Boolean(result?.success), output: result?.output || '', error: result?.error || null });
          return res.end();
        }
        const result = await require('../orchestrator').run(input, {
          stream: true,
          approvalMode: body.approval || 'auto',
          autoApprove: body.approval !== 'manual',
          fullAccess: body.approval === 'full',
          responseSchema: body.response_schema || body.responseSchema,
          onEvent: (event) => trace.append(sessionId, event),
        });
        return json(res, 200, { sessionId, ok: Boolean(result?.success), output: result?.output || '', error: result?.error || null });
      }
      return json(res, 404, { error: 'not found' });
    } catch (err) {
      return json(res, 500, { error: err.message });
    }
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({ server, host, port: server.address().port })));
}

async function start(options = {}) {
  try { require('../agent/autonomy/kernel').start({ workspace: process.cwd() }); } catch {}
  try { require('../agent/autonomic/core').start({ workspace: process.cwd() }); } catch {}
  try { require('../agent/hyper_autonomy/core').start({ workspace: process.cwd() }); } catch {}
  const { server, host, port } = await createServer(options);
  console.log(`EXELYN remote listening on http://${host}:${port}`);
  console.log(`Token: ${token() ? 'enabled' : 'disabled (set EXELYN_SERVER_TOKEN)'}`);
  if (!token() && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
    console.warn('WARNING: server is exposed without a token. Set EXELYN_SERVER_TOKEN before binding to a public host.');
  }
  return { server, host, port };
}

module.exports = { start, createServer, sharePage };
