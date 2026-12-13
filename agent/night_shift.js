'use strict';

const fs = require('fs');
const path = require('path');
const sandbox = require('./sandbox');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_NIGHT_SHIFT_DIR ? path.resolve(process.env.EXELYN_NIGHT_SHIFT_DIR) : path.join(ROOT, 'memory', 'night-shift');
let timer = null;

function enabled() {
  return process.env.EXELYN_NIGHT_SHIFT !== '0';
}

function walk(root, out = [], limit = 5000) {
  if (out.length >= limit) return out;
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (out.length >= limit) break;
    if (/^(?:node_modules|\.git|dist|build|coverage|memory)$/.test(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) walk(full, out, limit);
    else if (/\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|php|rb|md|json|ya?ml)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

async function tick(options = {}) {
  if (!enabled()) return { ok: false, error: 'Night shift is disabled.' };
  const cwd = path.resolve(options.cwd || options.workspace || process.cwd());
  const files = walk(cwd);
  const opportunities = [];
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!/\b(?:TODO|FIXME|HACK|XXX)\b/.test(line)) continue;
      opportunities.push({
        type: 'todo',
        file: path.relative(cwd, file),
        line: index + 1,
        text: line.trim().slice(0, 240),
      });
      if (opportunities.length >= 100) break;
    }
    if (opportunities.length >= 100) break;
  }
  let tests = null;
  if (options.testCommand) {
    const result = await sandbox.run(String(options.testCommand), {
      cwd,
      timeout: Math.max(1000, Number(options.timeout) || 120000),
      fullAccess: options.fullAccess === true,
    });
    tests = { code: result.code, ok: result.code === 0, stdout: String(result.stdout || '').slice(-6000), stderr: String(result.stderr || '').slice(-6000) };
  }
  const report = {
    id: `night-${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    cwd,
    files: files.length,
    opportunities,
    tests,
    suggestions: opportunities.slice(0, 20).map((item) => `review ${item.file}:${item.line} — ${item.text}`),
  };
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${report.id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return { ok: true, file, report };
}

function start(options = {}) {
  if (!enabled() || timer) return timer;
  const intervalMs = Math.max(60000, Number(options.intervalMs) || 3600000);
  timer = setInterval(() => { tick(options).catch(() => {}); }, intervalMs);
  timer.unref?.();
  return timer;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  return { ok: true };
}

function list(limit = 20) {
  try {
    return fs.readdirSync(DIR).filter((name) => name.endsWith('.json')).sort().slice(-limit).map((name) => {
      try { return JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

module.exports = { enabled, DIR, tick, start, stop, list };
