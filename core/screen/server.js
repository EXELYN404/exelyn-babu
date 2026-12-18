'use strict';

const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { state: config } = require('./config');
const { createMcpHandler } = require('./mcp');

function equal(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function bearer(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function createScreenServer(engine, options = {}) {
  const token = options.token || config.token;
  const wsPath = options.path || config.path;
  const host = options.host || config.host;
  const port = options.port === 0 ? 0 : Number(options.port || config.port);
  const mcp = createMcpHandler(engine);
  const clients = new Map();
  const sockets = new Set();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const send = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    if (url.pathname === '/health') {
      send(200, { ok: true, service: 'exelyn-screen', protocol: '1', sessions: engine.count() });
      return;
    }
    const authorized = equal(bearer(req), token) || equal(url.searchParams.get('token'), token);
    if (!authorized) { send(401, { error: 'token diperlukan' }); return; }
    if (url.pathname === '/mcp' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; if (body.length > 2 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        try {
          const message = JSON.parse(body || '{}');
          const response = await mcp(message);
          if (!response) { send(202, { ok: true }); return; }
          send(200, response);
        } catch (err) {
          send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } });
        }
      });
      return;
    }
    if (url.pathname === '/mcp' && req.method === 'GET') {
      send(200, { service: 'exelyn-screen', protocol: 'mcp', tools: mcpTools() });
      return;
    }
    if (url.pathname === '/v1/status' && req.method === 'GET') {
      send(200, await engine.status());
      return;
    }
    if (url.pathname === '/v1/stop' && req.method === 'POST') {
      send(200, engine.current().emergencyStop('http'));
      return;
    }
    send(404, { error: 'not found' });
  });

  function mcpTools() {
    return ['exelyn_screen_observe', 'exelyn_screen_run', 'exelyn_screen_mode', 'exelyn_screen_stop', 'exelyn_screen_confirm'];
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.frameMaxBytes + 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    if (url.pathname !== wsPath) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const authorized = equal(bearer(req), token) || equal(url.searchParams.get('token'), token);
    if (!authorized) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    const session = engine.current();
    if (!clients.has(session.id)) clients.set(session.id, new Set());
    clients.get(session.id).add(ws);
    sockets.add(ws);
    const send = (type, payload) => {
      if (ws.readyState !== ws.OPEN) return;
      try { ws.send(JSON.stringify({ type, ...payload })); } catch {}
    };
    send('hello', {
      protocol: 1,
      session: session.statusReport(),
      modes: require('./modes').list(),
      frameIntervalMs: config.frameIntervalMs,
      path: wsPath,
    });
    const listener = (event) => send('event', { event });
    session.on('event', listener);

    ws.on('message', async (raw, isBinary) => {
      try {
        if (isBinary) {
          const result = session.pushFrame(Buffer.from(raw), { mime: 'image/png' });
          send('ack', { op: 'frame', ...result });
          return;
        }
        const message = JSON.parse(String(raw));
        const type = String(message.type || '');
        if (type === 'hello') {
          send('ready', { session: session.statusReport() });
          return;
        }
        if (type === 'frame') {
          const buffer = Buffer.from(String(message.data || ''), 'base64');
          const result = session.pushFrame(buffer, {
            mime: message.mime || 'image/png',
            width: message.width,
            height: message.height,
            target: message.target,
          });
          send('ack', { op: 'frame', ...result });
          return;
        }
        if (type === 'audio') {
          const buffer = Buffer.from(String(message.data || ''), 'base64');
          const result = await session.audio(buffer, message.mime || 'audio/webm');
          send('ack', { op: 'audio', result });
          return;
        }
        if (type === 'transcript') {
          const result = await session.instruction(message.text, { source: 'voice' });
          send('ack', { op: 'transcript', result });
          return;
        }
        if (type === 'instruction') {
          if (message.mode) session.setMode(message.mode);
          const result = await session.instruction(message.text);
          send('ack', { op: 'instruction', result });
          return;
        }
        if (type === 'mode') { send('ack', { op: 'mode', result: session.setMode(message.mode) }); return; }
        if (type === 'confirm') { send('ack', { op: 'confirm', result: session.confirm(message.id, Boolean(message.approve)) }); return; }
        if (type === 'key') { send('ack', { op: 'key', result: session.handleKey(message) }); return; }
        if (type === 'activity') { send('ack', { op: 'activity', result: session.userActivity(message.kind) }); return; }
        if (type === 'stop') { send('ack', { op: 'stop', result: session.emergencyStop('client') }); return; }
        if (type === 'ping') { send('pong', { at: Date.now() }); return; }
        send('error', { message: `Tipe pesan tidak dikenal: ${type}` });
      } catch (err) {
        send('error', { message: err.message });
      }
    });

    ws.on('close', () => {
      session.off('event', listener);
      clients.get(session.id)?.delete(ws);
      if (clients.get(session.id)?.size === 0) clients.delete(session.id);
      sockets.delete(ws);
    });
    ws.on('error', () => {});
    req.on('error', () => {});
  });

  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        const actual = server.address();
        resolve({ host, port: actual && typeof actual === 'object' ? actual.port : port, path: wsPath });
      });
    });
  }

  function close() {
    for (const ws of sockets) {
      try { ws.close(); } catch {}
    }
    sockets.clear();
    clients.clear();
    return new Promise((resolve) => wss.close(() => server.close(() => resolve())));
  }

  return { server, wss, listen, close, url: `ws://${host}:${port}${wsPath}`, httpUrl: `http://${host}:${port}` };
}

module.exports = { createScreenServer, equal };
