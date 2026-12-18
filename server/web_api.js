'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile, spawn } = require('child_process');
const sessions = require('../tui/sessions');
const scultaStages = require('../agent/sculta_stages');
const exGraph = require('../agent/ex_graph');
const { stripReasoning, friendlyError } = require('./sanitize');
const tuiBridge = require('./tui_bridge');

const ROOT = path.join(__dirname, '..');
try { require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true }); } catch {}
try { require('../provider/vault').hydrate(); } catch {}
const MEMORY = path.join(ROOT, 'memory');
const MODELS = path.join(MEMORY, 'sculta');
const EXPORTS = path.join(MEMORY, 'exports');
const TTS_DIR = path.join(__dirname, 'tts');
const TOKEN_FILE = process.env.EXELYN_WEB_TOKEN_FILE || path.join(__dirname, '.token');
const PORT = Number(process.env.EXELYN_WEB_PORT || process.env.PORT || 12001);
const HOST = process.env.WEB_HOST || '::';
const PYTHON = process.env.PYTHON || 'python3';
const VOICE = process.env.EXELYN_TTS_VOICE || 'id-ID-GadisNeural';
const SCULTA = process.env.SCULTA_BIN || path.join(ROOT, 'tools', 'sculta', process.platform === 'win32' ? 'sculta.exe' : 'sculta');

const PUBLIC_API = new Set(['/api/config', '/api/telemetry']);
const SECRET_PATTERNS = [/^\.env/i, /\.(pem|key|p12|pfx|crt)$/i, /^id_(rsa|ed25519|ecdsa)/i, /^\.token$/];
const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', 'dist', 'coverage', '.openhands']);
const MAX_FILE = 512 * 1024;
const gzipCache = new Map();
const STATE_DIR = process.env.EXELYN_STATE_DIR || path.join(ROOT, '.exelyn');
const PID_FILE = path.join(STATE_DIR, 'web.pid');

function writePid() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, `${process.pid}\n`, { mode: 0o600 });
  } catch {}
}

function clearPid() {
  try {
    if (Number(fs.readFileSync(PID_FILE, 'utf8').trim()) === process.pid) fs.unlinkSync(PID_FILE);
  } catch {}
}

function stopServer() {
  clearPid();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

fs.mkdirSync(TTS_DIR, { recursive: true });
fs.mkdirSync(MODELS, { recursive: true });
fs.mkdirSync(EXPORTS, { recursive: true });

const AUTH_OFF = process.env.EXELYN_WEB_AUTH === 'off';
const TOKEN = process.env.EXELYN_WEB_TOKEN || (!process.pkg && fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : crypto.randomBytes(12).toString('hex'));
fs.writeFileSync(TOKEN_FILE, `${TOKEN}\n`, { mode: 0o600 });
try { fs.chmodSync(TOKEN_FILE, 0o600); } catch {}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.zip': 'application/zip',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function json(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function authorized(req, url) {
  if (AUTH_OFF) return true;
  if (req.headers['x-web-token'] === TOKEN || url.searchParams.get('token') === TOKEN) return true;
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)exelyn_web=([^;]+)/);
  return Boolean(match && match[1] === TOKEN);
}

function safeJoin(base, name) {
  const file = path.resolve(base, String(name || '').replace(/^\/+/, ''));
  return file === base || file.startsWith(`${base}${path.sep}`) ? file : '';
}

function isSecret(file) {
  return SECRET_PATTERNS.some((re) => re.test(path.basename(file)));
}

function serveFile(req, res, file, type) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    const mime = type || MIME[path.extname(file)] || 'application/octet-stream';
    const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
    const headers = { 'Content-Type': mime, ETag: etag, 'Cache-Control': 'no-cache' };
    if (file.includes(`${path.sep}vendor${path.sep}`)) headers['Cache-Control'] = 'public, max-age=604800';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    const compressible = /^(text\/|application\/(javascript|json|xml)|image\/svg)/.test(mime);
    if (compressible && stat.size > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      const key = `${file}:${stat.size}:${Math.round(stat.mtimeMs)}`;
      const cached = gzipCache.get(key);
      if (cached) {
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': cached.length });
        res.end(cached);
        return;
      }
      fs.readFile(file, (readErr, data) => {
        if (readErr) { res.writeHead(404); res.end('not found'); return; }
        zlib.gzip(data, (zipErr, zipped) => {
          if (zipErr) { res.writeHead(200, headers); res.end(data); return; }
          if (gzipCache.size > 60) gzipCache.clear();
          gzipCache.set(key, zipped);
          res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': zipped.length });
          res.end(zipped);
        });
      });
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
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
  } catch { return []; }
}

function readSession(id) {
  try {
    const session = id ? sessions.loadSession(id) : sessions.latestSession();
    if (!session) return { id: 'default', title: 'New session', messages: [] };
    return { id: session.id, title: session.title || 'Sesi', messages: (session.messages || []).slice(-120) };
  } catch { return { id: 'default', title: 'New session', messages: [] }; }
}

function appendMessage(id, role, content) {
  try {
    const session = sessions.loadSession(id) || sessions.createSession('New session');
    session.messages = Array.isArray(session.messages) ? session.messages : [];
    session.messages.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      ts: Date.now(),
      role,
      name: role === 'user' ? 'You' : 'Exelyn AI',
      content: String(content || ''),
      streaming: false,
    });
    if (role === 'user' && (!session.title || session.title === 'Sesi baru')) {
      session.title = String(content || '').trim().slice(0, 48) || session.title;
    }
    sessions.saveSession(session);
    return session;
  } catch { return null; }
}

function resolveSessionId(id) {
  if (id) {
    const existing = sessions.loadSession(id);
    return existing ? existing.id : sessions.createSession('New session').id;
  }
  const latest = sessions.latestSession();
  return latest ? latest.id : sessions.createSession('New session').id;
}

function telemetry() {
  const total = os.totalmem();
  const used = total - os.freemem();
  let diskFree = null;
  try {
    const stat = fs.statfsSync ? fs.statfsSync(ROOT) : null;
    if (stat) diskFree = Math.round((stat.bavail * stat.bsize) / 1024 ** 3);
  } catch {}
  let battery = null;
  try {
    for (const dir of fs.readdirSync('/sys/class/power_supply')) {
      if (!dir.startsWith('BAT')) continue;
      battery = Number(fs.readFileSync(`/sys/class/power_supply/${dir}/capacity`, 'utf8').trim());
      break;
    }
  } catch {}
  return {
    cpuCores: os.cpus().length,
    cpuLoad: Number(os.loadavg()[0].toFixed(2)),
    cpuPct: Math.min(100, Math.round((os.loadavg()[0] / os.cpus().length) * 100)),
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
    version: require('../package.json').version,
  };
}

function providerKeys() {
  try {
    const registry = require('../provider/registry');
    return registry.list().filter((provider) => !provider.retired).map((provider) => ({
      key: provider.id,
      name: provider.name,
      env: provider.keyEnv,
      set: Boolean(provider.keyEnv && process.env[provider.keyEnv]),
    }));
  } catch {
    return [];
  }
}

function providerCatalog() {
  const registry = require('../provider/registry');
  const hub = require('../provider/hub');
  const status = new Map(hub.status().map((item) => [item.id, item]));
  return registry.list().map((provider) => ({
    id: provider.id,
    name: provider.name,
    auth: provider.auth,
    keyEnv: provider.keyEnv,
    defaultModel: provider.defaultModel,
    freeTier: Boolean(provider.freeTier),
    local: Boolean(provider.local),
    retired: Boolean(provider.retired),
    retiredMessage: provider.retiredMessage || null,
    docs: provider.docs || '',
    oauth: provider.auth.some((auth) => auth.startsWith('oauth')),
    ...status.get(provider.id),
  }));
}

const SETTINGS_DIR = path.join(ROOT, '.exelyn');
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'web-settings.json');

function readSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function writeSettings(next) {
  fs.mkdirSync(SETTINGS_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  try { fs.chmodSync(SETTINGS_FILE, 0o600); } catch {}
}

function providerReady() {
  const settings = readSettings();
  if (settings.apiKey) return true;
  try {
    const router = require('../provider/router');
    if (router.hasAnyProvider()) return true;
  } catch {}
  try {
    const registry = require('../provider/registry');
    return registry.list().some((provider) => provider.keyEnv && process.env[provider.keyEnv]);
  } catch {
    return false;
  }
}

const PROVIDER_ENV = {
  nvidia: 'NVIDIA_API_KEY',
  openai: 'OPENAI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  gemini: 'GEMINI_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  cerebras: 'CEREBRAS_API_KEY',
  huggingface: 'HF_TOKEN',
  deepseek: 'DEEPSEEK_API_KEY',
  xai: 'XAI_API_KEY',
};

function applySettingsToEnv(settings = readSettings(), previous = null) {
  if (settings.provider) process.env.AI_PROVIDER = String(settings.provider);
  if (settings.model) {
    process.env.EXELYN_MODEL = String(settings.model);
    process.env.NIM_MODEL = String(settings.model);
  }
  const envName = PROVIDER_ENV[settings.provider];
  const oldName = previous?.apiKey ? PROVIDER_ENV[previous.provider] : null;
  if (oldName && oldName !== envName && process.env[oldName] === previous.apiKey) delete process.env[oldName];
  if (settings.apiKey && envName) process.env[envName] = String(settings.apiKey);
  if (!settings.apiKey && oldName && process.env[oldName] === previous.apiKey) delete process.env[oldName];
}

function agentEnv() {
  const env = { ...process.env, EXELYN_WEB: '1' };
  const settings = readSettings();
  if (settings.provider) env.AI_PROVIDER = String(settings.provider);
  if (settings.model) {
    env.EXELYN_MODEL = String(settings.model);
    env.NIM_MODEL = String(settings.model);
  } else {
    delete env.EXELYN_MODEL;
    delete env.NIM_MODEL;
  }
  if (settings.apiKey) {
    const key = String(settings.apiKey);
    const provider = String(settings.provider || 'nvidia');
    const envName = PROVIDER_ENV[provider];
    if (envName) env[envName] = key;
  }
  try {
    const vault = require('../provider/vault');
    const provider = String(settings.provider || process.env.AI_PROVIDER || 'nvidia');
    const key = vault.getKey(provider);
    const envName = PROVIDER_ENV[provider];
    if (key && envName) env[envName] = key;
  } catch {}
  return env;
}

const NIM_BASE = process.env.NIM_BASE_URL || 'https://integrate.api.nvidia.com/v1';

const TEST_MODELS = {
  nvidia: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  openai: 'gpt-4o-mini',
  mistral: 'mistral-small-latest',
  deepseek: 'deepseek-chat',
  xai: 'grok-2-latest',
};

async function testProviderKey(provider, apiKey, model) {
  const bases = {
    nvidia: NIM_BASE,
    groq: 'https://api.groq.com/openai/v1',
    openrouter: 'https://openrouter.ai/api/v1',
    openai: 'https://api.openai.com/v1',
    mistral: 'https://api.mistral.ai/v1',
    deepseek: 'https://api.deepseek.com/v1',
    xai: 'https://api.x.ai/v1',
  };
  const base = bases[provider];
  if (!base) return 0;
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model || TEST_MODELS[provider] || TEST_MODELS.nvidia,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
      temperature: 0,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new Error(`HTTP ${res.status} ${detail}`);
  }
  await res.arrayBuffer();
  return 1;
}

function toolRegistry() {
  try {
    const tools = require('../agent/modern_tools');
    return (tools.TOOLS || []).map((tool) => ({
      name: tool.name,
      toolset: tool.toolset,
      risk: tool.risk,
      description: String(tool.description || '').slice(0, 200),
    }));
  } catch { return []; }
}

function listDir(rel) {
  const dir = safeJoin(ROOT, rel || '.');
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
  const entries = [];
  for (const name of fs.readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || isSecret(name)) continue;
    const full = path.join(dir, name);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (stat.isSymbolicLink()) continue;
    entries.push({
      name,
      path: path.relative(ROOT, full).split(path.sep).join('/'),
      type: stat.isDirectory() ? 'dir' : 'file',
      size: stat.size,
      mtime: stat.mtimeMs,
    });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  return { path: path.relative(ROOT, dir).split(path.sep).join('/') || '.', entries };
}

function listModels() {
  try {
    return fs.readdirSync(MODELS).filter((f) => f.endsWith('.glb')).map((f) => {
      const full = path.join(MODELS, f);
      const png = full.replace(/\.glb$/, '.png');
      return {
        name: f,
        glb: `/models/${f}`,
        png: fs.existsSync(png) ? `/models/${path.basename(png)}` : '',
        size: fs.statSync(full).size,
        createdAt: fs.statSync(full).mtimeMs,
      };
    }).sort((a, b) => b.createdAt - a.createdAt);
  } catch { return []; }
}

function safeExportName(value, fallback = 'exelyn-export') {
  return String(value || fallback).replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-').slice(0, 80) || fallback;
}

function exportArchive(scope, name) {
  return new Promise((resolve) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeScope = scope === 'model' ? 'model' : 'project';
    const base = safeExportName(name || safeScope, safeScope);
    const file = path.join(EXPORTS, `${base}-${stamp}.zip`);
    const python = String.raw`
import os, sys, zipfile
root, out, scope, wanted = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
skip_dirs = {'.git','node_modules','memory','logs','.exelyn','.openhands','dist','coverage','.cache','__pycache__','.venv','venv'}
skip_files = {'.env','.env.local','.env.production','.token','daemon.pid','crew_daemon.pid'}
if scope == 'model':
    model_dir = os.path.join(root, 'memory', 'sculta')
    names = []
    for entry in os.listdir(model_dir):
        if wanted and wanted not in entry:
            continue
        if entry.endswith(('.glb','.png','.stl','.step','.sculta')):
            names.append(os.path.join(model_dir, entry))
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for full in names:
            z.write(full, os.path.basename(full))
    sys.exit(0)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for current, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        rel = os.path.relpath(current, root)
        if rel == '.':
            rel = ''
        for entry in files:
            if entry in skip_files or entry.startswith('.env'):
                continue
            if entry.endswith(('.zip','.pid')):
                continue
            full = os.path.join(current, entry)
            arc = os.path.join(rel, entry) if rel else entry
            try:
                z.write(full, arc)
            except Exception:
                pass
`;
    execFile(PYTHON, ['-c', python, ROOT, file, safeScope, String(name || '')], { timeout: 120000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err || !fs.existsSync(file)) {
        resolve({ ok: false, error: String(stderr || stdout || err?.message || 'export failed').slice(0, 500) });
        return;
      }
      resolve({ ok: true, scope: safeScope, name: path.basename(file), url: `/exports/${encodeURIComponent(path.basename(file))}`, bytes: fs.statSync(file).size });
    });
  });
}

function runSculta(script, name) {
  return new Promise((resolve) => {
    if (!fs.existsSync(SCULTA)) {
      resolve({ ok: false, error: `Binary tidak ditemukan: ${SCULTA}. Jalankan node scripts/install-sculta.js` });
      return;
    }
    const safeName = String(name || 'model').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'model';
    const id = `${Date.now().toString(36)}-${safeName}`;
    const glb = path.join(MODELS, `${id}.glb`);
    const png = path.join(MODELS, `${id}.png`);
    const child = execFile(SCULTA, ['eval', '--scene', '--out', glb, '--render', png, '--size', '768', '-'],
      { timeout: 120000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) { resolve({ ok: false, error: String(stderr || stdout || err.message).slice(0, 800) }); return; }
        resolve({
          ok: true,
          name: id,
          glb: `/models/${path.basename(glb)}`,
          png: fs.existsSync(png) ? `/models/${path.basename(png)}` : '',
          log: String(stdout || '').slice(-600),
        });
      });
    child.stdin.end(script);
  });
}


async function streamModel(req, res, script, name) {
  const send = sse(res);
  const result = await scultaStages.buildProgressive({
    script,
    name: name || 'model',
    outDir: MODELS,
    bin: SCULTA,
    onStage: (stage) => {
      send('step', {
        index: stage.index,
        total: stage.total,
        ok: stage.ok,
        label: stage.label,
        kind: stage.kind,
        line: stage.line,
        ms: stage.ms,
        size: stage.size,
        verts: stage.verts,
        tris: stage.tris,
        glb: stage.ok ? scultaStages.toWebPath(stage.glb) : '',
        png: stage.ok ? scultaStages.toWebPath(stage.png) : '',
        error: stage.error || '',
        script,
      });
    },
  });
  if (!result.ok) {
    send('final', { ok: false, error: result.error || 'build failed', stages: result.stages || [] });
    res.end();
    return;
  }
  send('final', {
    ok: true,
    name: result.id,
    glb: scultaStages.toWebPath(result.glb),
    png: scultaStages.toWebPath(result.png),
    stl: scultaStages.toWebPath(result.stl),
    step: scultaStages.toWebPath(result.step),
    sculta: scultaStages.toWebPath(result.sculta),
    size: result.size,
    verts: result.verts,
    tris: result.tris,
    ms: result.totalMs,
    steps: result.totalStages,
    stages: result.stages,
  });
  res.end();
}

// EX-Graph is a headless engine: load the saved index at boot and refresh it
// in the background. Agent turns re-check it, so changed files are re-parsed
// before the graph is queried.
exGraph.bootstrap(ROOT, { inline: true });

const clients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(payload); } catch {} }
}

function sse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
  });
  return (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function localChatReply(text) {
  const value = String(text || '').toLowerCase().replace(/[.!?]+$/g, '').trim();
  if (/^(halo|hai|hello|hi|hey|pagi|siang|sore|malam|tes|test|ping)\b/.test(value)) return 'Halo, saya Exelyn. Ada yang bisa saya bantu?';
  if (/^(apa kabar|how are you)\b/.test(value)) return 'Saya siap membantu. Ada yang ingin dikerjakan?';
  if (/^(siapa kamu|who are you)\b/.test(value)) return 'Saya Exelyn, agent workspace untuk kode dan model 3D.';
  if (/^(terima kasih|makasih|thanks|thank you)\b/.test(value)) return 'Sama-sama. Kalau ada yang lain, tinggal bilang.';
  return '';
}

function fastRoute(text) {
  try {
    const route = require('./agent/hyper_autonomy/adaptive_router').route(text);
    return route.mode === 'fast' && route.risk === 'low' && !route.codeAction && String(text).length < 500;
  } catch {
    return false;
  }
}

async function fastModelReply(text) {
  if (!providerReady()) return '';
  try {
    const router = require('../provider/router');
    const result = await Promise.race([
      router.chat([
        { role: 'system', content: 'Jawab singkat, jelas, dan ramah dalam bahasa Indonesia. Maksimal 3 kalimat. Jangan memakai markdown.' },
        { role: 'user', content: String(text).slice(0, 500) },
      ], { role: 'chatter', maxTokens: 180, temperature: 0.4, timeoutMs: 900, deadlineMs: 1000, retries: 1 }),
      new Promise((resolve) => setTimeout(() => resolve(null), 900)),
    ]);
    return String(result?.content || result?.text || '').replace(/\s+/g, ' ').trim().slice(0, 700);
  } catch {
    return '';
  }
}

async function streamMessage(req, res, text, sessionId, options = {}) {
  const send = sse(res);
  const target = resolveSessionId(sessionId);
  const started = appendMessage(target, 'user', text);
  send('session', { id: target, title: started ? started.title : '' });
  broadcast('session', { id: target });
  send('activity', { type: 'thinking', text: 'Menerima permintaan…' });
  const localReply = localChatReply(text);
  if (localReply) {
    appendMessage(target, 'assistant', localReply);
    send('token', { text: localReply });
    send('final', { ok: true, text: localReply });
    res.end();
    broadcast('session', { id: target });
    return;
  }
  if (fastRoute(text)) {
    const fastReply = await fastModelReply(text);
    if (fastReply) {
      appendMessage(target, 'assistant', fastReply);
      send('token', { text: fastReply });
      send('final', { ok: true, text: fastReply });
      res.end();
      broadcast('session', { id: target });
      return;
    }
  }
  send('activity', { type: 'thinking', text: 'Agent mulai bekerja…' });
  let answer = '';
  let stderrTail = '';
  let finished = false;
  if (!providerReady()) {
    const message = 'Provider AI belum dikonfigurasi. Buka Pengaturan, isi API key (mis. NVIDIA), lalu kirim lagi.';
    send('final', { ok: false, code: 'missing_api_key', error: message });
    res.end();
    broadcast('session', { id: target });
    return;
  }
  const child = spawn(process.execPath, [
    'main.js', 'run', text, '--json', '--cwd', ROOT,
    ...(options.intent ? ['--intent', options.intent] : []),
    ...(options.model ? ['--model', options.model] : []),
  ], {
    cwd: ROOT,
    env: agentEnv(),
  });
  const finish = (payload) => {
    if (finished) return;
    finished = true;
    const clean = stripReasoning(answer);
    if (clean) {
      answer = clean;
      appendMessage(target, 'assistant', clean);
    }
    const next = { ...payload };
    if (!next.ok) {
      const detail = next.error || stderrTail.trim().split('\n').filter(Boolean).pop() || '';
      next.error = friendlyError(detail) || next.error;
    }
    next.text = clean || '';
    send('final', next);
    res.end();
    broadcast('session', { id: target });
  };
  const timer = setTimeout(() => {
    try { child.kill('SIGTERM'); } catch {}
    finish({ ok: false, error: 'timeout 15 menit' });
  }, 15 * 60 * 1000);
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const data = JSON.parse(trimmed);
        const isAnswerText = !data.type || ['token', 'message', 'assistant', 'assistant_message', 'text', 'answer'].includes(data.type);
        const piece = isAnswerText ? (data.message || data.output || data.content || data.text) : '';
        if (typeof piece === 'string' && piece.trim()) {
          answer += piece.trim();
          if (data.type === 'token' || data.type === 'message' || data.type === 'assistant' || data.type === 'assistant_message') {
            send('token', { text: piece });
          }
        }
        if (data.type === 'final') {
          const spoken = [data.output, data.text].find((value) => typeof value === 'string' && value.trim());
          if (spoken) answer = spoken.trim();
        }
        if (data.type && data.type.startsWith('sculta:')) {
          send(data.type, data);
          send('log', { line: trimmed.slice(0, 4000) });
          continue;
        }
        if (data.type && data.type !== 'start' && data.type !== 'token') {
          const activity = {
            type: data.type,
            step: data.step || 0,
            id: data.id || '',
            tool: data.tool || data.tool_name || data.name || '',
            kind: data.kind || '',
            ok: typeof data.ok === 'boolean' ? data.ok : null,
            text: typeof data.text === 'string' ? data.text.slice(0, 4000) : typeof data.chunk === 'string' ? data.chunk.slice(0, 4000) : '',
            detail: String(data.summary || data.detail || data.reason || data.mode || '').slice(0, 300),
          };
          if (data.args) {
            try { activity.args = JSON.stringify(data.args).slice(0, 1200); } catch {}
          }
          if (typeof data.result === 'string') activity.result = data.result.slice(0, 8000);
          else if (data.result != null) {
            try { activity.result = JSON.stringify(data.result).slice(0, 8000); } catch {}
          }
          send('activity', activity);
        }
      } catch {
        if (!trimmed.startsWith('{')) answer += (answer ? '\n' : '') + trimmed;
      }
      send('log', { line: trimmed.slice(0, 4000) });
    }
  });
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    stderrTail = (stderrTail + text).slice(-4000);
    send('stderr', { line: text.slice(0, 2000) });
  });
  child.on('error', (err) => { clearTimeout(timer); finish({ ok: false, error: err.message }); });
  child.on('exit', (code) => {
    clearTimeout(timer);
    if (buffer.trim()) send('log', { line: buffer.trim().slice(0, 4000) });
    finish({ ok: code === 0, code });
  });
  req.on('close', () => { try { child.kill('SIGTERM'); } catch {} });
}

function streamExec(req, res, command, cwd) {
  const send = sse(res);
  const dir = safeJoin(ROOT, cwd || '.') || ROOT;
  if (!fs.existsSync(dir)) { send('exit', { code: -1, error: 'cwd tidak ditemukan' }); res.end(); return; }
  const child = spawn(process.env.SHELL || 'bash', ['-lc', command], {
    cwd: dir,
    env: { ...process.env, EXELYN_WEB: '1' },
  });
  let output = 0;
  const push = (stream) => (chunk) => {
    if (output > 400000) return;
    output += chunk.length;
    send('chunk', { stream, text: chunk.toString().slice(0, 16000) });
  };
  child.stdout.on('data', push('stdout'));
  child.stderr.on('data', push('stderr'));
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 10 * 60 * 1000);
  child.on('error', (err) => { clearTimeout(timer); send('exit', { code: -1, error: err.message }); res.end(); });
  child.on('exit', (code) => { clearTimeout(timer); send('exit', { code }); res.end(); });
  req.on('close', () => { try { child.kill('SIGTERM'); } catch {} });
}


function tts(req, res) {
  readBody(req).then((body) => {
    const text = String((JSON.parse(body || '{}').text) || '').slice(0, 1200).trim();
    if (!text) { json(res, 400, { error: 'text is required' }); return; }
    const hash = crypto.createHash('sha1').update(`${VOICE}:${text}`).digest('hex').slice(0, 16);
    const file = path.join(TTS_DIR, `${hash}.mp3`);
    fs.mkdirSync(TTS_DIR, { recursive: true });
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
  const route = url.pathname;
  const method = req.method;

  try {
    if (route.startsWith('/api/') && !PUBLIC_API.has(route) && !authorized(req, url)) {
      json(res, 401, { error: 'token diperlukan' });
      return;
    }
    if (route === '/api/settings' && method === 'GET') {
      if (!authorized(req, url)) { json(res, 401, { error: 'token diperlukan' }); return; }
      const settings = readSettings();
      json(res, 200, {
        provider: settings.provider || process.env.AI_PROVIDER || 'nvidia',
        model: settings.model || process.env.EXELYN_MODEL || '',
        keySet: Boolean(settings.apiKey || Object.values(PROVIDER_ENV).some((name) => process.env[name])),
        stored: Boolean(settings.apiKey),
      });
      return;
    }
    if (route === '/api/settings' && method === 'POST') {
      if (!authorized(req, url)) { json(res, 401, { error: 'token diperlukan' }); return; }
      const body = JSON.parse((await readBody(req)) || '{}');
      const provider = String(body.provider || 'nvidia').trim();
      const model = String(body.model || '').trim();
      const apiKey = String(body.apiKey || '').trim();
      const clearKey = body.clearKey === true;
      const current = readSettings();
      const key = clearKey ? '' : apiKey || current.apiKey || '';
      let checked = 0;
      if (key) {
        try {
          checked = await testProviderKey(provider, key, model);
        } catch (err) {
          const status = (String(err.message).match(/HTTP (\d{3})/) || [])[1];
          const error = status === '401' || status === '403'
            ? 'API key ditolak. Periksa kembali key Anda.'
            : status
              ? 'Provider menolak permintaan. Coba lagi.'
              : 'Tidak dapat memverifikasi API key. Periksa koneksi lalu coba lagi.';
          json(res, 400, { ok: false, error });
          return;
        }
      }
      const next = { provider, model, ...(key ? { apiKey: key } : {}) };
      writeSettings(next);
      applySettingsToEnv(next, current);
      json(res, 200, { ok: true, provider, model, verified: checked > 0, cleared: clearKey });
      return;
    }
    if (route === '/api/config') { json(res, 200, { ...telemetry(), providers: providerKeys(), shell: path.basename(process.env.SHELL || 'bash'), tokenRequired: true }); return; }
    if (route === '/api/telemetry') { json(res, 200, telemetry()); return; }
    if (route === '/api/tools') { json(res, 200, { tools: toolRegistry() }); return; }
    if (route === '/api/commands') { json(res, 200, { commands: tuiBridge.list() }); return; }
    if (route === '/api/providers') {
      json(res, 200, {
        providers: providerCatalog(),
        active: { provider: process.env.AI_PROVIDER || 'nvidia', model: process.env.EXELYN_MODEL || 'auto' },
      });
      return;
    }
    if (route === '/api/providers/models') {
      try {
        const hub = require('../provider/hub');
        const models = await hub.models(url.searchParams.get('id') || process.env.AI_PROVIDER || 'nvidia', { refresh: true });
        json(res, 200, { models });
      } catch (error) {
        json(res, 502, { error: friendlyError(error.message) });
      }
      return;
    }
    if (route === '/api/status') {
      try {
        const features = require('../tui/features');
        json(res, 200, { ...features.getStatus({ workspace: ROOT }), ...telemetry() });
      } catch (error) {
        json(res, 500, { error: friendlyError(error.message) });
      }
      return;
    }
    if (route === '/api/ex-graph') {
      const engine = exGraph.get(ROOT);
      if (url.searchParams.get('sync') === '1') await engine.syncGraph();
      else engine.load();
      json(res, 200, engine.snapshot({ limit: Number(url.searchParams.get('limit')) || 450, level: url.searchParams.get('level') || 'symbol' }));
      return;
    }
    if (route === '/api/ex-graph/status') { json(res, 200, exGraph.get(ROOT).status()); return; }
    if (route === '/api/ex-graph/search') {
      const engine = exGraph.get(ROOT);
      engine.load();
      json(res, 200, { ok: true, results: engine.search(url.searchParams.get('q') || '', { limit: Number(url.searchParams.get('limit')) || 25, node_type: url.searchParams.get('type') || 'all' }) });
      return;
    }
    if (route === '/api/ex-graph/node') {
      const engine = exGraph.get(ROOT);
      engine.load();
      json(res, 200, engine.neighbors(url.searchParams.get('id') || '', { direction: url.searchParams.get('direction') || 'both', depth: Number(url.searchParams.get('depth')) || 1 }));
      return;
    }
    if (route === '/api/ex-graph/trace') {
      const engine = exGraph.get(ROOT);
      engine.load();
      json(res, 200, engine.tracePath(url.searchParams.get('a') || '', url.searchParams.get('b') || ''));
      return;
    }
    if (route === '/api/export' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const result = await exportArchive(body.scope || body.kind, body.name || '');
      json(res, result.ok ? 200 : 500, result);
      return;
    }
    if (route === '/api/models') { json(res, 200, { models: listModels() }); return; }
    if (route === '/api/sessions' && method === 'GET') { json(res, 200, { sessions: listSessions() }); return; }
    if (route === '/api/session') { json(res, 200, readSession(url.searchParams.get('id') || '')); return; }
    if (route === '/api/files') { const data = listDir(url.searchParams.get('path') || '.'); json(res, data ? 200 : 404, data || { error: 'not found' }); return; }
    if (route === '/api/file' && method === 'GET') {
      const file = safeJoin(ROOT, url.searchParams.get('path'));
      if (!file || isSecret(file) || !fs.existsSync(file)) { json(res, 404, { error: 'not found' }); return; }
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > MAX_FILE) { json(res, 400, { error: 'file tidak didukung' }); return; }
      json(res, 200, { path: path.relative(ROOT, file), content: fs.readFileSync(file, 'utf8'), size: stat.size });
      return;
    }


    if (route === '/api/events') {
      const send = sse(res);
      send('hello', { ok: true });
      clients.add(res);
      const keep = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clients.delete(res); clearInterval(keep); });
      return;
    }

    if (method === 'POST' && route !== '/api/tts' && !authorized(req, url)) {
      json(res, 401, { error: 'token diperlukan' });
      return;
    }

    if (route === '/api/sessions' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const created = sessions.createSession(String(body.title || 'New session').slice(0, 60) || 'New session');
      sessions.saveSession(created);
      json(res, 200, { id: created.id, title: created.title });
      return;
    }
    if (route === '/api/sessions' && method === 'PATCH') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const session = sessions.loadSession(String(body.id || ''));
      if (!session) { json(res, 404, { error: 'sesi tidak ditemukan' }); return; }
      session.title = String(body.title || session.title).slice(0, 60);
      sessions.saveSession(session);
      json(res, 200, { id: session.id, title: session.title });
      return;
    }
    if (route === '/api/sessions' && method === 'DELETE') {
      const ok = Boolean(sessions.deleteSession(url.searchParams.get('id') || ''));
      json(res, ok ? 200 : 404, { ok });
      return;
    }
    if (route === '/api/ex-graph/sync' && method === 'POST') {
      const engine = exGraph.get(ROOT);
      const result = await engine.syncGraph({ force: true });
      json(res, 200, { ok: result.ok !== false, ...engine.status() });
      return;
    }
    if (route === '/api/command' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const name = String(body.name || body.command || '').replace(/^\//, '').trim();
      const args = String(body.args || '').trim();
      const resolved = tuiBridge.list().find((item) => item.name === name || item.aliases.includes(name));
      if (!resolved) { json(res, 404, { error: `Perintah tidak dikenal: /${name}` }); return; }
      if (resolved.danger && body.confirm !== true) {
        json(res, 409, { error: `Konfirmasi diperlukan untuk /${resolved.name}.`, danger: true, command: resolved });
        return;
      }
      applySettingsToEnv(readSettings());
      const result = await tuiBridge.run(resolved.name, args);
      json(res, result.ok ? 200 : 500, result);
      return;
    }
    if (route === '/api/providers/connect' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        const hub = require('../provider/hub');
        const result = await hub.connect(String(body.id || ''), String(body.apiKey || ''));
        writeSettings({ provider: result.provider, model: result.model, apiKey: String(body.apiKey || '') });
        applySettingsToEnv(readSettings());
        json(res, 200, { ok: true, provider: result.provider, model: result.model, models: result.models });
      } catch (error) {
        json(res, 400, { error: friendlyError(error.message) });
      }
      return;
    }
    if (route === '/api/providers/activate' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        const hub = require('../provider/hub');
        const result = hub.activate(String(body.id || ''), String(body.model || ''));
        const current = readSettings();
        writeSettings({ ...current, provider: result.provider, model: result.model });
        applySettingsToEnv(readSettings());
        json(res, 200, result);
      } catch (error) {
        json(res, 400, { error: friendlyError(error.message) });
      }
      return;
    }
    if (route === '/api/providers/disconnect' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        const vault = require('../provider/vault');
        const removed = vault.removeKey(String(body.id || ''));
        const current = readSettings();
        if (current.provider === String(body.id || '')) writeSettings({ provider: current.provider, model: current.model });
        json(res, 200, { ok: true, removed });
      } catch (error) {
        json(res, 400, { error: friendlyError(error.message) });
      }
      return;
    }
    if (route === '/api/message' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const text = String(body.text || '').trim();
      if (!text) { json(res, 400, { error: 'text is required' }); return; }
      streamMessage(req, res, text, String(body.sessionId || ''), {
        intent: String(body.intent || '').trim(),
        model: String(body.model || '').trim(),
      });
      return;
    }
    if (route === '/api/exec' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const command = String(body.command || '').trim();
      if (!command) { json(res, 400, { error: 'command is required' }); return; }
      streamExec(req, res, command, String(body.cwd || '.'));
      return;
    }
    if (route === '/api/file' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const file = safeJoin(ROOT, body.path);
      if (!file || isSecret(file)) { json(res, 400, { error: 'path tidak diizinkan' }); return; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, String(body.content ?? ''));
      json(res, 200, { ok: true, path: path.relative(ROOT, file) });
      return;
    }
    if (route === '/api/file' && method === 'PATCH') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const from = safeJoin(ROOT, body.path);
      const to = safeJoin(ROOT, body.nextPath);
      if (!from || !to || isSecret(from) || isSecret(to)) { json(res, 400, { error: 'path tidak diizinkan' }); return; }
      if (!fs.existsSync(from) || !fs.statSync(from).isFile()) { json(res, 404, { error: 'not found' }); return; }
      if (fs.existsSync(to)) { json(res, 409, { error: 'target already exists' }); return; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      json(res, 200, { ok: true, path: path.relative(ROOT, to), previous: path.relative(ROOT, from) });
      return;
    }
    if (route === '/api/file' && method === 'DELETE') {
      const file = safeJoin(ROOT, url.searchParams.get('path'));
      if (!file || isSecret(file)) { json(res, 400, { error: 'path tidak diizinkan' }); return; }
      if (!fs.existsSync(file)) { json(res, 404, { error: 'not found' }); return; }
      if (!fs.statSync(file).isFile()) { json(res, 400, { error: 'only files can be deleted here' }); return; }
      fs.unlinkSync(file);
      json(res, 200, { ok: true, path: path.relative(ROOT, file) });
      return;
    }
    if (route === '/api/model/stream' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const script = String(body.script || '').trim();
      if (!script) { json(res, 400, { error: 'script is required' }); return; }
      await streamModel(req, res, script, String(body.name || 'model'));
      return;
    }
    if ((route === '/api/model' || route === '/api/sculta') && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const script = String(body.script || '').trim();
      if (!script) { json(res, 400, { error: 'script is required' }); return; }
      const result = await runSculta(script, body.name);
      broadcast('sculta', result);
      json(res, result.ok ? 200 : 502, result);
      return;
    }
    if (route === '/api/tts' && method === 'POST') { tts(req, res); return; }

    if (route === '/' || route === '/index.html') {
      const dist = path.join(ROOT, 'web', 'dist', 'index.html');
      if (fs.existsSync(dist)) {
        res.setHeader('Set-Cookie', `exelyn_web=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800`);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(dist));
        return;
      }
      json(res, 200, { ok: true, service: 'exelyn-web-api', ui: 'run npm run web:dev' });
      return;
    }
    if (route.startsWith('/assets/')) {
      const distFile = safeJoin(path.join(ROOT, 'web', 'dist'), route.slice(1));
      if (distFile && fs.existsSync(distFile)) { serveFile(req, res, distFile); return; }
    }
    if (route.startsWith('/assets/')) { serveFile(req, res, safeJoin(path.join(__dirname, 'assets'), route.slice(8))); return; }
    if (route === '/favicon.svg') {
      const icon = path.join(ROOT, 'web', 'dist', 'favicon.svg');
      if (fs.existsSync(icon)) { serveFile(req, res, icon, 'image/svg+xml'); return; }
    }
    if (route.startsWith('/models/')) { serveFile(req, res, safeJoin(MODELS, route.slice(8))); return; }
    if (route.startsWith('/exports/')) { serveFile(req, res, safeJoin(EXPORTS, route.slice(9))); return; }
    if (route.startsWith('/tts/')) { serveFile(req, res, safeJoin(TTS_DIR, route.slice(5)), 'audio/mpeg'); return; }

    const statics = {
      '/ui.css': ['ui.css', 'text/css; charset=utf-8'],
      '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
      '/workbench.js': ['workbench.js', 'text/javascript; charset=utf-8'],
      '/fileicons.js': ['fileicons.js', 'text/javascript; charset=utf-8'],
      '/pixel.js': ['pixel.js', 'text/javascript; charset=utf-8'],
      '/axo.js': ['axo.js', 'text/javascript; charset=utf-8'],
      '/icons.js': ['icons.js', 'text/javascript; charset=utf-8'],
      '/model_intent.js': ['model_intent.js', 'text/javascript; charset=utf-8'],
      '/model_live.js': ['model_live.js', 'text/javascript; charset=utf-8'],
      '/markdown.js': ['markdown.js', 'text/javascript; charset=utf-8'],
      '/vendor/model-viewer.min.js': ['vendor/model-viewer.min.js', 'text/javascript; charset=utf-8'],
      '/vendor/three.module.js': ['vendor/three.module.js', 'text/javascript; charset=utf-8'],
      '/vendor/prism.js': ['vendor/prism.js', 'text/javascript; charset=utf-8'],
      '/vendor/prism.css': ['vendor/prism.css', 'text/css; charset=utf-8'],
      '/exelyn-logo.png': ['exelyn-logo.png', 'image/png'],
      '/favicon.png': ['favicon.png', 'image/png'],
    };
    if (statics[route]) { serveFile(req, res, path.join(__dirname, statics[route][0]), statics[route][1]); return; }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

function listen(port, host) {
  const candidates = host === '::' ? ['::', '0.0.0.0'] : [host];
  return new Promise((resolve, reject) => {
    let index = 0;
    const attempt = () => {
      const candidate = candidates[index++];
      const onError = (err) => {
        server.removeListener('error', onError);
        const retryable = candidate === '::' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EINVAL', 'EPROTO'].includes(err.code);
        if (retryable && index < candidates.length) {
          attempt();
          return;
        }
        reject(err);
      };
      server.once('error', onError);
      server.listen({ port, host: candidate, ipv6Only: false }, () => {
        server.removeListener('error', onError);
        resolve(candidate);
      });
    };
    attempt();
  });
}

async function startWeb() {
  const host = await listen(PORT, HOST);
  writePid();
  process.once('exit', clearPid);
  process.once('SIGINT', () => stopServer());
  process.once('SIGTERM', () => stopServer());
  server.on('error', (err) => console.error('[web] server error:', err.message));
  console.log(`EXELYN web http://127.0.0.1:${PORT}/ (${host})`);
  return server;
}

if (require.main === module) {
  process.on('unhandledRejection', (err) => console.error('[web] unhandled rejection:', err?.message || err));
  process.on('uncaughtException', (err) => console.error('[web] uncaught exception:', err?.message || err));
  startWeb().catch((err) => {
    console.error(`EXELYN web failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { server, startWeb, resolveSessionId };
