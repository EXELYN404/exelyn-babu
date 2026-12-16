'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const sessions = require('../tui/sessions');

const ROOT = path.join(__dirname, '..');
const MEMORY = path.join(ROOT, 'memory');
const MODELS = path.join(MEMORY, 'sculta');
const TTS_DIR = path.join(__dirname, 'tts');
const PORT = Number(process.env.PORT || 12001);
const PYTHON = process.env.PYTHON || 'python3';
const VOICE = process.env.EXELYN_TTS_VOICE || 'en-US-AvaMultilingualNeural';
const SCULTA = process.env.SCULTA_BIN || path.join(ROOT, 'tools', 'sculta', process.platform === 'win32' ? 'sculta.exe' : 'sculta');

fs.mkdirSync(TTS_DIR, { recursive: true });
fs.mkdirSync(MODELS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

function json(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function safeJoin(base, name) {
  const file = path.join(base, path.basename(String(name || '')));
  return file.startsWith(base) ? file : '';
}

function serveFile(res, file, type, cache = 'no-store') {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': type || MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  });
}

function listSessions() {
  try {
    return sessions.listSessions().map((item) => ({
      id: item.id,
      title: item.title || 'Sesi',
      updatedAt: item.updatedAt,
      count: item.count || 0,
    }));
  } catch {
    return [];
  }
}

function readSession(id) {
  try {
    const session = id ? sessions.loadSession(id) : sessions.latestSession();
    if (!session) return { id: 'default', title: 'Sesi baru', messages: [] };
    return {
      id: session.id,
      title: session.title || 'Sesi',
      messages: (session.messages || []).slice(-80),
    };
  } catch {
    return { id: 'default', title: 'Sesi baru', messages: [] };
  }
}

function appendMessage(id, role, content) {
  try {
    const session = sessions.loadSession(id) || sessions.createSession('Sesi baru');
    session.messages = Array.isArray(session.messages) ? session.messages : [];
    session.messages.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      ts: Date.now(),
      role,
      name: role === 'user' ? 'You' : 'Exelyn Babu',
      content: String(content || ''),
      streaming: false,
    });
    if (role === 'user' && (!session.title || session.title === 'Sesi baru')) {
      session.title = String(content || '').trim().slice(0, 48) || session.title;
    }
    sessions.saveSession(session);
    return session;
  } catch {
    return null;
  }
}

function toolRegistry() {
  try {
    const tools = require('../agent/modern_tools');
    return (tools.TOOLS || []).map((tool) => ({
      name: tool.name,
      toolset: tool.toolset,
      risk: tool.risk,
      description: String(tool.description || '').slice(0, 160),
    }));
  } catch {
    return [];
  }
}

function telemetry() {
  const cpus = os.cpus();
  const load = os.loadavg()[0];
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  let diskFree = null;
  try {
    const stat = fs.statfsSync ? fs.statfsSync(ROOT) : null;
    if (stat) diskFree = Math.round((stat.bavail * stat.bsize) / 1024 ** 3);
  } catch {}
  let battery = null;
  try {
    const base = '/sys/class/power_supply';
    for (const dir of fs.readdirSync(base)) {
      if (!dir.startsWith('BAT')) continue;
      const cap = fs.readFileSync(path.join(base, dir, 'capacity'), 'utf8').trim();
      battery = Number(cap);
      break;
    }
  } catch {}
  return {
    cpuCores: cpus.length,
    cpuLoad: Number(load.toFixed(2)),
    cpuPct: Math.min(100, Math.round((load / cpus.length) * 100)),
    memUsedGB: Number((used / 1024 ** 3).toFixed(1)),
    memTotalGB: Number((total / 1024 ** 3).toFixed(1)),
    memPct: Math.round((used / total) * 100),
    diskFreeGB: diskFree,
    battery,
    uptimeSec: Math.round(os.uptime()),
    platform: `${os.platform()} ${os.arch()}`,
    node: process.version,
    sculta: fs.existsSync(SCULTA),
    model: process.env.EXELYN_MODEL || 'auto',
    voice: VOICE,
  };
}

function listModels() {
  try {
    return fs.readdirSync(MODELS)
      .filter((f) => f.endsWith('.glb'))
      .map((f) => {
        const full = path.join(MODELS, f);
        const stat = fs.statSync(full);
        const png = full.replace(/\.glb$/, '.png');
        return {
          name: f,
          glb: `/models/${f}`,
          png: fs.existsSync(png) ? `/models/${path.basename(png)}` : '',
          size: stat.size,
          createdAt: stat.mtimeMs,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

function runSculta(script, name) {
  return new Promise((resolve) => {
    if (!fs.existsSync(SCULTA)) {
      resolve({ ok: false, error: `Sculta binary missing at ${SCULTA}. Run: node scripts/install-sculta.js` });
      return;
    }
    const safeName = String(name || 'model').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'model';
    const id = `${Date.now().toString(36)}-${safeName}`;
    const glb = path.join(MODELS, `${id}.glb`);
    const png = path.join(MODELS, `${id}.png`);
    const child = execFile(
      SCULTA,
      ['eval', '--scene', '--out', glb, '--render', png, '--size', '768', '-'],
      { timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: String(stderr || stdout || err.message).slice(0, 800) });
          return;
        }
        resolve({
          ok: true,
          name: id,
          glb: `/models/${path.basename(glb)}`,
          png: fs.existsSync(png) ? `/models/${path.basename(png)}` : '',
          log: String(stdout || '').slice(-600),
        });
      },
    );
    child.stdin.end(script);
  });
}

const clients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch {}
  }
}

function streamMessage(req, res, text, sessionId) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const target = sessionId || (readSession().id !== 'default' ? readSession().id : '');
  appendMessage(target, 'user', text);
  let answer = '';
  broadcast('session', { id: target });
  const args = ['main.js', 'run', text, '--json', '--cwd', ROOT];
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, EXELYN_WEB: '1' } });
  let buffer = '';
  let finished = false;
  const finish = (payload) => {
    if (finished) return;
    finished = true;
    if (answer.trim()) appendMessage(target, 'assistant', answer.trim());
    send('final', payload);
    res.end();
    broadcast('session', { id: target });
  };
  const timer = setTimeout(() => {
    try { child.kill('SIGTERM'); } catch {}
    finish({ ok: false, error: 'agent timed out after 15 minutes' });
  }, 15 * 60 * 1000);
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const data = JSON.parse(trimmed);
        const text = data.message || data.output || data.content || data.text || data.result;
        if (typeof text === 'string' && text.trim()) answer += (answer ? '\n' : '') + text.trim();
      } catch {
        if (!trimmed.startsWith('{')) answer += (answer ? '\n' : '') + trimmed;
      }
      send('log', { line: trimmed.slice(0, 4000) });
    }
  });
  child.stderr.on('data', (chunk) => send('stderr', { line: chunk.toString().slice(0, 2000) }));
  child.on('error', (err) => { clearTimeout(timer); finish({ ok: false, error: err.message }); });
  child.on('exit', (code) => {
    clearTimeout(timer);
    if (buffer.trim()) send('log', { line: buffer.trim().slice(0, 4000) });
    finish({ ok: code === 0, code });
  });
  req.on('close', () => { try { child.kill('SIGTERM'); } catch {} });
}

function tts(req, res) {
  readBody(req).then((body) => {
    const text = String((JSON.parse(body || '{}').text) || '').slice(0, 1200).trim();
    if (!text) { json(res, 400, { error: 'text is required' }); return; }
    const hash = require('crypto').createHash('sha1').update(`${VOICE}:${text}`).digest('hex').slice(0, 16);
    const file = path.join(TTS_DIR, `${hash}.mp3`);
    const send = () => { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' }); fs.createReadStream(file).pipe(res); };
    if (fs.existsSync(file)) { send(); return; }
    execFile(PYTHON, ['-m', 'edge_tts', '--voice', VOICE, '--text', text, '--write-media', file], { timeout: 45000 }, (err) => {
      if (err || !fs.existsSync(file)) { json(res, 502, { error: 'tts unavailable' }); return; }
      send();
    });
  }).catch((err) => json(res, 400, { error: err.message }));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/sessions') { json(res, 200, { sessions: listSessions() }); return; }
  if (pathname === '/api/session') { json(res, 200, readSession(url.searchParams.get('id') || '')); return; }
  if (pathname === '/api/tools') { json(res, 200, { tools: toolRegistry() }); return; }
  if (pathname === '/api/sessions' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const created = sessions.createSession(String(body.title || 'Sesi baru').slice(0, 60) || 'Sesi baru');
      sessions.saveSession(created);
      json(res, 200, { id: created.id, title: created.title });
    } catch (err) { json(res, 400, { error: err.message }); }
    return;
  }
  if (pathname === '/api/telemetry') { json(res, 200, telemetry()); return; }
  if (pathname === '/api/models') { json(res, 200, { models: listModels() }); return; }

  if (pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    clients.add(res);
    const keep = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    req.on('close', () => { clients.delete(res); clearInterval(keep); });
    return;
  }

  if (pathname === '/api/message' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const text = String(body.text || '').trim();
      if (!text) { json(res, 400, { error: 'text is required' }); return; }
      streamMessage(req, res, text, String(body.sessionId || ''));
    } catch (err) { json(res, 400, { error: err.message }); }
    return;
  }

  if ((pathname === '/api/model' || pathname === '/api/sculta') && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const script = String(body.script || '').trim();
      if (!script) { json(res, 400, { error: 'script is required' }); return; }
      const result = await runSculta(script, body.name);
      broadcast('sculta', result);
      json(res, result.ok ? 200 : 502, result);
    } catch (err) { json(res, 400, { error: err.message }); }
    return;
  }

  if (pathname === '/api/tts' && req.method === 'POST') { tts(req, res); return; }

  if (pathname.startsWith('/models/')) {
    const file = safeJoin(MODELS, pathname.slice('/models/'.length));
    if (!file) { json(res, 400, { error: 'bad path' }); return; }
    serveFile(res, file, MIME[path.extname(file)] || 'application/octet-stream');
    return;
  }

  if (pathname.startsWith('/tts/')) {
    const file = safeJoin(TTS_DIR, pathname.slice('/tts/'.length));
    if (!file) { json(res, 400, { error: 'bad path' }); return; }
    serveFile(res, file, 'audio/mpeg');
    return;
  }

  const statics = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/index.html': ['index.html', 'text/html; charset=utf-8'],
    '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/pixel.js': ['pixel.js', 'text/javascript; charset=utf-8'],
    '/vendor/model-viewer.min.js': ['vendor/model-viewer.min.js', 'text/javascript; charset=utf-8'],
  };
  if (statics[pathname]) {
    serveFile(res, path.join(__dirname, statics[pathname][0]), statics[pathname][1]);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`EXELYN web listening on http://0.0.0.0:${PORT}`);
});
