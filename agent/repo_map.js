'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, '.exelyn');
const CACHE_FILE = path.join(CACHE_DIR, 'repo-map.json');
const crypto = require('crypto');
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 300 * 1024;
const summaryCache = new Map();
const ensureCache = new Map();
const SUMMARY_TTL_MS = 60000;
const ENSURE_TTL_MS = Math.max(60000, Number(process.env.EXELYN_REPO_MAP_TTL_MS) || 300000);

const EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cc', '.cpp', '.hpp',
  '.cs', '.php', '.rb', '.swift', '.lua', '.sh',
]);

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt',
  'vendor', 'target', 'memory', 'logs', 'tmp', '.cache', '.exelyn', '.exelyn-agent',
]);

const SYMBOL_PATTERNS = [
  { re: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, kind: 'function' },
  { re: /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/gm, kind: 'class' },
  { re: /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm, kind: 'type' },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/gm, kind: 'function' },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?[A-Za-z_$][\w$]*\s*=>/gm, kind: 'function' },
  { re: /^\s*def\s+([A-Za-z_]\w*)\s*\(/gm, kind: 'function' },
  { re: /^\s*class\s+([A-Za-z_]\w*)/gm, kind: 'class' },
  { re: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/gm, kind: 'function' },
  { re: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/gm, kind: 'function' },
  { re: /^\s*(?:pub\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/gm, kind: 'type' },
  { re: /^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:class|interface|enum)\s+([A-Za-z_]\w*)/gm, kind: 'type' },
];

const IMPORT_PATTERNS = [
  /^\s*import\s+(?:[^'"]+?\s+from\s+)?['"]([^'"]+)['"]/gm,
  /^\s*(?:const|let|var)\s+[^=]+=\s*require\(\s*['"]([^'"]+)['"]\s*\)/gm,
  /^\s*from\s+([A-Za-z0-9_.]+)\s+import/gm,
  /^\s*import\s+([A-Za-z0-9_.]+)/gm,
  /^\s*use\s+([A-Za-z0-9_:]+)/gm,
];

function projectRoot(ctx = {}) {
  if (ctx.workspace) return ctx.workspace;
  try {
    const projects = require('../utils/projects');
    const project = ctx.project || projects.active();
    return projects.primary(project) || ctx.workspace || process.cwd();
  } catch {
    return ctx.workspace || process.cwd();
  }
}

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function walk(dir, root, out, depth = 0) {
  if (depth > 12 || out.length >= MAX_FILES) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) return;
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, out, depth + 1);
    else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
}

function parseFile(file, root) {
  const stat = fs.statSync(file);
  if (stat.size > MAX_FILE_BYTES) return null;
  const text = fs.readFileSync(file, 'utf8');
  const symbols = [];
  const seen = new Set();
  for (const pattern of SYMBOL_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match;
    while ((match = pattern.re.exec(text))) {
      const name = match[1];
      if (!name || seen.has(`${pattern.kind}:${name}`)) continue;
      seen.add(`${pattern.kind}:${name}`);
      const line = text.slice(0, match.index).split('\n').length;
      symbols.push({ name, kind: pattern.kind, line });
    }
  }
  const imports = [];
  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text))) {
      if (match[1] && !imports.includes(match[1])) imports.push(match[1]);
    }
  }
  return {
    path: relative(root, file),
    mtime: stat.mtimeMs,
    size: stat.size,
    symbols: symbols.slice(0, 300),
    imports: imports.slice(0, 120),
  };
}

function emptyIndex() {
  return { version: 1, generatedAt: 0, root: '', files: {} };
}

function cacheFile(root) {
  if (!root || path.resolve(root) === ROOT) return CACHE_FILE;
  const hash = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12);
  return path.join(CACHE_DIR, `repo-map-${hash}.json`);
}

function load(root) {
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile(root), 'utf8'));
    if (data && data.version === 1 && data.files) return data;
  } catch {}
  return emptyIndex();
}

function save(index) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(cacheFile(index.root), JSON.stringify(index, null, 2));
}

let pendingSave = null;
let saveTimer = null;

function scheduleSave(index) {
  pendingSave = index;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    const current = pendingSave;
    pendingSave = null;
    saveTimer = null;
    if (current) {
      try { save(current); } catch {}
    }
  }, 250);
  saveTimer.unref?.();
}

process.once('exit', () => {
  if (!pendingSave) return;
  try { save(pendingSave); } catch {}
});

function ensure(ctx = {}) {
  const root = projectRoot(ctx);
  const cached = ensureCache.get(root);
  if (cached && Date.now() - cached.at < ENSURE_TTL_MS) return cached.index;
  const index = load(root);
  let changed = false;
  if (index.root !== root) {
    index.root = root;
    index.files = {};
    changed = true;
  }
  const files = [];
  walk(root, root, files);
  const seen = new Set();
  for (const file of files) {
    const rel = relative(root, file);
    seen.add(rel);
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    const current = index.files[rel];
    if (current && current.mtime === stat.mtimeMs && current.size === stat.size) continue;
    const parsed = parseFile(file, root);
    if (parsed) index.files[rel] = parsed;
    changed = true;
  }
  for (const rel of Object.keys(index.files)) {
    if (!seen.has(rel)) {
      delete index.files[rel];
      changed = true;
    }
  }
  if (changed) {
    index.generatedAt = Date.now();
    save(index);
    summaryCache.clear();
  }
  ensureCache.set(root, { at: Date.now(), index });
  return index;
}

function updateFile(file, ctx = {}) {
  const root = projectRoot(ctx);
  const cached = ensureCache.get(root);
  const index = cached ? cached.index : load(root);
  if (index.root !== root) {
    index.root = root;
    index.files = index.files || {};
  }
  const rel = relative(root, path.resolve(file));
  try {
    const parsed = parseFile(path.resolve(file), root);
    if (parsed) index.files[rel] = parsed;
    else delete index.files[rel];
  } catch {
    delete index.files[rel];
  }
  index.generatedAt = Date.now();
  scheduleSave(index);
  summaryCache.clear();
  // Keep the in-memory index current. Invalidating it here forced the next
  // prompt build to walk and parse the whole workspace on every edit.
  if (cached) cached.index = index;
  else ensureCache.set(root, { at: Date.now(), index });
  return index;
}

const ensurePending = new Map();

function ensureAsync(ctx = {}) {
  const workspace = projectRoot(ctx);
  const cached = ensureCache.get(workspace);
  if (cached && Date.now() - cached.at < ENSURE_TTL_MS) {
    return Promise.resolve({ ok: true, files: Object.keys(cached.index.files || {}).length });
  }
  const pending = ensurePending.get(workspace);
  if (pending) return pending;
  if (process.env.EXELYN_REPO_MAP_WORKER === '0') return Promise.resolve(ensure(ctx));
  const promise = new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    let worker;
    const timer = setTimeout(() => {
      try { worker?.terminate(); } catch {}
      finish(null);
    }, Math.max(2000, Number(process.env.EXELYN_REPO_MAP_TIMEOUT_MS) || 15000));
    timer.unref?.();
    try {
      const { Worker } = require('worker_threads');
      worker = new Worker(path.join(__dirname, 'repo_map_worker.js'), { workerData: { workspace } });
      worker.unref();
      worker.once('message', (message) => {
        try { worker.terminate(); } catch {}
        if (message?.ok) {
          try { ensureCache.set(workspace, { at: Date.now(), index: load(workspace) }); } catch {}
        }
        finish(message);
      });
      worker.once('error', () => finish(null));
      worker.once('exit', (code) => finish(code === 0 ? { ok: true } : null));
    } catch {
      finish(null);
    }
  });
  ensurePending.set(workspace, promise);
  promise.finally(() => ensurePending.delete(workspace));
  return promise;
}

function summary(ctx = {}, limit = 120) {
  const root = projectRoot(ctx);
  const key = `${root}::${limit}`;
  const hit = summaryCache.get(key);
  if (hit && Date.now() - hit.at < SUMMARY_TTL_MS) return hit.value;
  const index = ensure(ctx);
  const files = Object.values(index.files);
  const symbols = files.flatMap((file) => file.symbols.map((symbol) => ({ ...symbol, file: file.path })));
  const byFile = files
    .slice()
    .sort((a, b) => b.symbols.length - a.symbols.length)
    .slice(0, limit)
    .map((file) => `${file.path} · ${file.symbols.length} symbol · ${file.imports.length} import`);
  const value = {
    root: index.root,
    files: files.length,
    symbols: symbols.length,
    generatedAt: index.generatedAt,
    byFile,
    topSymbols: symbols.slice(0, 80),
  };
  summaryCache.set(key, { at: Date.now(), value });
  return value;
}

function searchSymbols(query, ctx = {}, limit = 20) {
  const q = String(query || '').toLowerCase();
  if (!q) return [];
  const index = ensure(ctx);
  return Object.values(index.files)
    .flatMap((file) => file.symbols.map((symbol) => ({ ...symbol, file: file.path })))
    .filter((symbol) => symbol.name.toLowerCase().includes(q))
    .slice(0, limit);
}

function findReferences(name, ctx = {}, limit = 40) {
  const needle = String(name || '').trim();
  if (!needle) return [];
  const root = projectRoot(ctx);
  const index = ensure(ctx);
  const result = [];
  for (const file of Object.values(index.files)) {
    let text;
    try { text = fs.readFileSync(path.join(root, file.path), 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(needle)) {
        result.push({ file: file.path, line: i + 1, text: lines[i].trim().slice(0, 240) });
        if (result.length >= limit) return result;
      }
    }
  }
  return result;
}

function stripModuleExtension(value) {
  return String(value || '').replace(/\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|rb|php)$/i, '');
}

function importCandidates(importingPath, entry) {
  const raw = String(entry || '').trim().replace(/\\/g, '/');
  if (!raw) return [];
  if (raw.startsWith('.')) {
    const base = stripModuleExtension(path.posix.normalize(path.posix.join(path.posix.dirname(importingPath), raw)));
    return [base, `${base}/index`, `${base}/__init__`];
  }
  const dotted = stripModuleExtension(raw.replace(/\./g, '/'));
  return [stripModuleExtension(raw), dotted, `${dotted}/index`, `${dotted}/__init__`];
}

function importsTarget(importingPath, entry, targetStem) {
  return importCandidates(importingPath, entry).some((candidate) => candidate && candidate === targetStem);
}

function impact(file, ctx = {}, limit = 40) {
  const index = ensure(ctx);
  const root = projectRoot(ctx);
  let target = String(file || '').replace(/\\/g, '/');
  if (path.isAbsolute(target)) target = path.relative(root, target).replace(/\\/g, '/');
  target = target.replace(/^\.?\//, '');
  const stem = target.replace(/\.[^.]+$/, '');
  const dependents = [];
  for (const item of Object.values(index.files)) {
    if (item.path === target) continue;
    if (item.imports.some((entry) => importsTarget(item.path, entry, stem))) {
      dependents.push(item.path);
    }
  }
  const symbols = index.files[target]?.symbols || [];
  return { file: target, dependents: dependents.slice(0, limit), symbols };
}

module.exports = { ensure, ensureAsync, updateFile, summary, searchSymbols, findReferences, impact, CACHE_FILE, projectRoot };
