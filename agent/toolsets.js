'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'memory', 'toolsets.json');

const TOOLSETS = {
  core: { label: 'Core', description: 'Tool inti: baca/tulis file, pencarian, shell, dan git.' },
  file: { label: 'File', description: 'Operasi file lanjutan: append, copy, move, delete, hash, diff.' },
  search: { label: 'Search', description: 'Cari file dan teks di project.' },
  code: { label: 'Code', description: 'Repo map, symbol search, references, dan impact analysis.' },
  browser: { label: 'Browser', description: 'Otomasi Chromium: buka, klik, input, screenshot, console, network, dan web_verify.' },
  vision: { label: 'Vision', description: 'Baca gambar, screenshot, OCR, dan analisis UI.' },
  channel: { label: 'Channel', description: 'Kirim hasil ke Discord/Slack/Telegram.' },
  schedule: { label: 'Schedule', description: 'Jadwal natural language dan job otomatis.' },
  terminal: { label: 'Terminal', description: 'Perintah shell, script, environment, dan proses.' },
  git: { label: 'Git', description: 'Status, diff, log, branch, commit, dan stash.' },
  web: { label: 'Web', description: 'Pencarian web, fetch, link, download, HTTP, dan audit kualitas web.' },
  memory: { label: 'Memory', description: 'Memory jangka panjang dan pencarian sesi.' },
  skills: { label: 'Skills', description: 'Skills Hub, skill procedural, dan bundle.' },
  todo: { label: 'Todo', description: 'Rencana dan todo list agent.' },
  project: { label: 'Project', description: 'Project multi-folder dan workspace.' },
  agent: { label: 'Agent', description: 'Agent khusus, delegasi, klarifikasi, dan utilitas agent.' },
  media: { label: 'Media', description: 'TTS, kamera, clipboard, notifikasi, dan info device (Termux).' },
  utility: { label: 'Utility', description: 'Hash, base64, JSON, regex, diff, dan token counter.' },
  mcp: { label: 'MCP', description: 'Tool dari MCP server via stdio (mcp.json).' },
  cache: { label: 'Cache', description: 'Statistik dan pembersihan cache.' },
  trading: { label: 'Trading', description: 'MetaTrader 5: portofolio, analisis multi-timeframe, eksekusi terkelola, dan manajemen posisi.' },
};

const DEFAULT_ENABLED = Object.keys(TOOLSETS).filter((name) => name !== 'trading');

function readSettings() {
  try {
    if (!fs.existsSync(FILE)) return { enabled: DEFAULT_ENABLED.slice() };
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const enabled = Array.isArray(data.enabled) ? data.enabled.filter((name) => TOOLSETS[name]) : DEFAULT_ENABLED.slice();
    if (!enabled.includes('mcp')) enabled.push('mcp');
    return { enabled: enabled.length ? enabled : DEFAULT_ENABLED.slice() };
  } catch {
    return { enabled: DEFAULT_ENABLED.slice() };
  }
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ enabled: settings.enabled }, null, 2));
}

function all() {
  return Object.entries(TOOLSETS)
    .filter(([id]) => id !== 'trading')
    .map(([id, meta]) => ({ id, ...meta, enabled: readSettings().enabled.includes(id) }));
}

function enabled(ctx = {}) {
  if (Array.isArray(ctx.toolsets)) {
    return ctx.toolsets.filter((name) => TOOLSETS[name]);
  }
  if (ctx.toolsets === 'all') return Object.keys(TOOLSETS);
  return readSettings().enabled;
}

function isEnabled(name, ctx = {}) {
  return enabled(ctx).includes(String(name || ''));
}

function setEnabled(names) {
  const next = Array.from(new Set((Array.isArray(names) ? names : []).filter((name) => TOOLSETS[name])));
  if (!next.length) return { ok: false, error: 'Minimal satu toolset harus aktif.' };
  writeSettings({ enabled: next });
  return { ok: true, enabled: next };
}

function enable(name) {
  const key = String(name || '').trim();
  if (!TOOLSETS[key]) return { ok: false, error: `Toolset tidak dikenal: ${key}` };
  const current = readSettings().enabled;
  if (!current.includes(key)) current.push(key);
  writeSettings({ enabled: current });
  return { ok: true, enabled: current };
}

function disable(name) {
  const key = String(name || '').trim();
  if (!TOOLSETS[key]) return { ok: false, error: `Toolset tidak dikenal: ${key}` };
  const current = readSettings().enabled.filter((item) => item !== key);
  if (!current.length) return { ok: false, error: 'Minimal satu toolset harus aktif.' };
  writeSettings({ enabled: current });
  return { ok: true, enabled: current };
}

function summary() {
  const current = readSettings().enabled;
  return all().map((item) => ({ ...item, enabled: current.includes(item.id) }));
}

module.exports = {
  ROOT,
  FILE,
  TOOLSETS,
  DEFAULT_ENABLED,
  all,
  enabled,
  isEnabled,
  setEnabled,
  enable,
  disable,
  summary,
};
