'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'memory', 'toolsets.json');

const TOOLSETS = {
  core: { label: 'Core', description: 'tool inti: read/write file, pencarian, shell, and git.' },
  file: { label: 'File', description: 'advanced file operations: append, copy, move, delete, hash, diff.' },
  search: { label: 'Search', description: 'Search file and text in project.' },
  code: { label: 'Code', description: 'repo map, symbol search, references, and impact analysis.' },
  browser: { label: 'Browser', description: 'lightweight DOM browser: open, numbered links, form fill/submit, history, and web_verify.' },
  vision: { label: 'Vision', description: 'Read images, screenshots, OCR, and UI analysis.' },
  channel: { label: 'Channel', description: 'Send results to Discord/Slack/Telegram.' },
  schedule: { label: 'Schedule', description: 'schedule natural language and job automatically.' },
  terminal: { label: 'Terminal', description: 'command shell, script, environment, and process.' },
  git: { label: 'Git', description: 'status, diff, log, branch, commit, and stash.' },
  web: { label: 'Web', description: 'Pencarian web, fetch, link, download, HTTP, and audit kualitas web.' },
  memory: { label: 'Memory', description: 'Memory jangka panjang dan pencarian sesi.' },
  skills: { label: 'Skills', description: 'Skills Hub, skill procedural, and bundle.' },
  todo: { label: 'Todo', description: 'Rencana dan todo list agent.' },
  project: { label: 'Project', description: 'Project multi-folder and workspace.' },
  agent: { label: 'Agent', description: 'Agent khusus, delegasi, klarifikasi, dan utilitas agent.' },
  media: { label: 'Media', description: 'TTS, speech-to-text, camera, clipboard, notification, and info device (Termux).' },
  utility: { label: 'Utility', description: 'Hash, base64, JSON, regex, diff, and token counter.' },
  mcp: { label: 'MCP', description: 'tool from MCP server via stdio (mcp.json).' },
  a2a: { label: 'A2A', description: 'Agent2Agent 1.0 discovery, messaging, task polling, and cancellation.' },
  cache: { label: 'Cache', description: 'Statistik dan pembersihan cache.' },
  trading: { label: 'Trading', description: 'MetaTrader 5: portofolio, analyze multi-timeframe, execute terkelola, and manajemen position.' },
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
  if (!next.length) return { ok: false, error: 'Minimal satu toolset must active.' };
  writeSettings({ enabled: next });
  return { ok: true, enabled: next };
}

function enable(name) {
  const key = String(name || '').trim();
  if (!TOOLSETS[key]) return { ok: false, error: `Toolset unknown: ${key}` };
  const current = readSettings().enabled;
  if (!current.includes(key)) current.push(key);
  writeSettings({ enabled: current });
  return { ok: true, enabled: current };
}

function disable(name) {
  const key = String(name || '').trim();
  if (!TOOLSETS[key]) return { ok: false, error: `Toolset unknown: ${key}` };
  const current = readSettings().enabled.filter((item) => item !== key);
  if (!current.length) return { ok: false, error: 'Minimal satu toolset must active.' };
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
