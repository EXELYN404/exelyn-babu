'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cache = require('./cache');
const { isSensitivePath } = require('./context_refs');

const MAX_FILES = Math.max(1, Number(process.env.EXELYN_AUTO_CONTEXT_FILES) || 6);
const MAX_CHARS = Math.max(2000, Number(process.env.EXELYN_AUTO_CONTEXT_CHARS) || 8000);
const MAX_FILE_CHARS = Math.max(800, Number(process.env.EXELYN_AUTO_CONTEXT_FILE_CHARS) || 2000);
const MAX_CANDIDATES = Math.max(10, Number(process.env.EXELYN_AUTO_CONTEXT_CANDIDATES) || 32);
const MIN_SCORE = Math.max(1, Number(process.env.EXELYN_AUTO_CONTEXT_MIN_SCORE) || 3);
const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod'];
const HYBRID = process.env.EXELYN_HYBRID_CONTEXT !== '0';
// Semantic search loads and scans the full semantic index. Large workspaces can
// spend seconds there, so keep it opt-in and use repo-map symbols by default.
const SEMANTIC = /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_AUTO_CONTEXT_SEMANTIC || ''));

const STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'untuk', 'dengan', 'dari', 'pada', 'ini', 'itu', 'saya', 'kamu',
  'anda', 'kita', 'bisa', 'tidak', 'jangan', 'agar', 'supaya', 'dalam', 'ke', 'di', 'per',
  'the', 'and', 'or', 'for', 'with', 'from', 'this', 'that', 'you', 'your', 'please',
  'tolong', 'buat', 'buatkan', 'bikin', 'bikinkan', 'ubah', 'tambah', 'perbaiki', 'fix',
]);

const EXPLICIT_FILE = /(?:^|[\s(`'"])((?:[\w.-]+\/)*[\w.-]+\.(?:js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|c|h|cc|cpp|hpp|cs|php|rb|swift|lua|sh|md|json|ya?ml|toml|ini|cfg|conf|txt|html|css|scss|vue|svelte))\b/gi;

function enabled(ctx = {}) {
  return ctx.autoContext !== false && process.env.EXELYN_AUTO_CONTEXT !== '0';
}

function tokens(input) {
  const raw = String(input || '')
    .replace(/@(?:file|folder|url|diff|staged):?\S*/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .toLowerCase();
  const found = [];
  const seen = new Set();
  for (const item of raw.split(/[^a-z0-9_$.-]+/)) {
    for (const part of item.split(/[._/-]+/)) {
      if (part.length < 3 || STOPWORDS.has(part) || seen.has(part)) continue;
      seen.add(part);
      found.push(part);
    }
  }
  return found.slice(0, 24);
}

function explicitFiles(input) {
  const files = [];
  const seen = new Set();
  EXPLICIT_FILE.lastIndex = 0;
  let match;
  while ((match = EXPLICIT_FILE.exec(String(input || '')))) {
    const value = match[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (seen.has(value)) continue;
    seen.add(value);
    files.push(value);
  }
  return files;
}

function pathTokens(value) {
  return String(value || '').toLowerCase().split(/[^a-z0-9]+/).filter((item) => item.length >= 2);
}

function pathScore(file, query) {
  const parts = new Set(pathTokens(file.path));
  let score = 0;
  for (const token of query) {
    if (parts.has(token)) score += 6;
    else if ([...parts].some((part) => part.startsWith(token) || token.startsWith(part))) score += 3;
  }
  return score;
}

function symbolScore(file, query) {
  let score = 0;
  for (const symbol of file.symbols || []) {
    const name = String(symbol.name || '').toLowerCase();
    for (const token of query) {
      if (name === token) score += 5;
      else if (name.includes(token)) score += 2;
    }
  }
  return score;
}

function contentScore(text, query) {
  const lower = String(text || '').toLowerCase();
  let score = 0;
  for (const token of query) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const count = (lower.match(new RegExp(`(^|[^a-z0-9_$])${escaped}([^a-z0-9_$]|$)`, 'g')) || []).length;
    if (count) score += Math.min(8, count * 1.5);
  }
  return score;
}

function supportPath(file) {
  const value = String(file || '').replace(/\\/g, '/');
  return value.startsWith('skills/') || value.startsWith('.openhands/') || value.startsWith('.exelyn/');
}

function readText(file, root, maxBytes = 300 * 1024) {
  const absolute = path.resolve(root, file);
  if (isSensitivePath(file) || isSensitivePath(absolute)) return null;
  try {
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const real = fs.realpathSync(absolute);
    const base = path.resolve(root);
    if (real !== base && !real.startsWith(base + path.sep)) return null;
    const text = fs.readFileSync(absolute, 'utf8');
    if (text.includes('\u0000')) return null;
    return text;
  } catch {
    return null;
  }
}

function fenceFor(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  return {
    '.js': 'javascript', '.jsx': 'jsx', '.ts': 'typescript', '.tsx': 'tsx', '.json': 'json',
    '.py': 'python', '.sh': 'bash', '.md': 'markdown', '.yml': 'yaml', '.yaml': 'yaml',
    '.html': 'html', '.css': 'css', '.go': 'go', '.rs': 'rust', '.java': 'java',
  }[ext] || '';
}

function snippet(text, query, maxChars) {
  const lines = String(text || '').split('\n');
  let best = 0;
  let bestScore = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].toLowerCase();
    let score = 0;
    for (const token of query) if (line.includes(token)) score += 1;
    if (score > bestScore) { bestScore = score; best = index; }
  }
  const start = Math.max(0, best - 12);
  const end = Math.min(lines.length, start + 90);
  const body = lines.slice(start, end).join('\n').slice(0, maxChars);
  return { body, start: start + 1, end: Math.min(lines.length, end) };
}

function contentMatches(index, root, query, limit = 240) {
  const matches = [];
  for (const file of Object.values(index.files || {})) {
    if (supportPath(file.path) || !file.size || file.size > 300 * 1024) continue;
    const text = readText(file.path, root);
    if (!text) continue;
    const score = contentScore(text, query);
    if (score > 0) matches.push({ path: file.path, score });
    if (matches.length >= limit) break;
  }
  return matches;
}

function buildBlock(entries, root, query, limits = {}) {
  const blocks = [];
  const maxChars = limits.maxChars || MAX_CHARS;
  const maxFileChars = limits.maxFileChars || MAX_FILE_CHARS;
  let used = 0;
  for (const entry of entries) {
    if (used >= maxChars) break;
    const text = readText(entry.path, root);
    if (!text) continue;
    const piece = snippet(text, query, Math.min(maxFileChars, maxChars - used));
    if (!piece.body.trim()) continue;
    const block = `### ${entry.path} (lines ${piece.start}-${piece.end})\n\`\`\`${fenceFor(entry.path)}\n${piece.body}\n\`\`\``;
    blocks.push(block);
    used += block.length;
  }
  if (!blocks.length) return '';
  return [
    '## AUTO context (selected automatically from workspace)',
    'The following files are relevant to the request. Use them as a starting point; read again with a tool if you need other sections or the latest verification.',
    ...blocks,
  ].join('\n\n');
}

const CODE_HINT = /\b(?:file|fungsi|function|class|module|api|route|endpoint|login|auth|token|database|db|test|error|bug|dependency|package|script|command|terminal|repo|workspace|kode|code)\b/i;
const CREATE_INTENT = /\b(?:buat|buatkan|bikin|bikinkan|create|write|tulis|tuliskan)\b/i;
const GREETING = /^(?:halo|hai|hi|hello|hey|pagi|siang|sore|malam|apa kabar|terima kasih|thanks|makasih|ok|siap)\b/i;

function empty() {
  return { changed: false, text: '', files: [], chars: 0 };
}

// Cheap gate shared by discover() and discoverAsync(): greetings and vague
// prompts must not spawn the 30 MB worker thread or build a repo map.
function precheck(input, ctx = {}) {
  if (!enabled(ctx)) return { skip: empty() };
  const text = String(input || '').trim();
  if (!text || text.length < 8) return { skip: empty() };
  const query = tokens(text);
  const explicit = explicitFiles(text);
  if (!query.length && !explicit.length) return { skip: empty() };
  const root = path.resolve(ctx.workspace || process.cwd());
  let webTask = false;
  try { webTask = require('./web_quality').isWebTask(text); } catch {}
  const codeHint = webTask || CODE_HINT.test(text);
  if (explicit.length && !explicit.some((file) => fs.existsSync(path.resolve(root, file))) && CREATE_INTENT.test(text)) return { skip: empty() };
  if (!explicit.length && query.length < 2 && !codeHint) return { skip: empty() };
  if (!explicit.length && !codeHint && text.length < 40 && GREETING.test(text)) return { skip: empty() };
  return { text, query, explicit, root, webTask };
}

function discover(input, ctx = {}) {
  const pre = precheck(input, ctx);
  if (pre.skip) return pre.skip;
  const { text, query, explicit, root, webTask } = pre;
  const compact = Boolean(ctx.autoContextCompact);
  const limits = {
    files: compact ? (webTask ? 3 : 2) : (webTask ? Math.max(MAX_FILES, 6) : MAX_FILES),
    maxChars: compact ? 3000 : MAX_CHARS,
    maxFileChars: compact ? 1400 : MAX_FILE_CHARS,
  };

  let index;
  try {
    index = require('./repo_map').ensure({ ...ctx, workspace: root });
  } catch {
    return { changed: false, text: '', files: [], chars: 0 };
  }
  const cacheKey = `auto-context:${crypto.createHash('sha1').update(`${root}\n${index.generatedAt}\n${text}\n${HYBRID ? 'hybrid' : 'lexical'}`).digest('hex')}`;
  return cache.memo(cacheKey, 30000, () => {
    const explicitSet = new Set(explicit);
    const testIntent = query.some((token) => /^(?:test|tests|testing|spec|specs|coverage)$/.test(token));
    const hybrid = { semantic: 0, symbols: 0, builtAt: 0 };
    const semanticResults = [];
    const symbolResults = [];
    if (HYBRID) {
      if (SEMANTIC) {
        try {
          const semantic = require('./semantic_index');
          const result = semantic.search(text, { workspace: root, limit: 10 });
          semanticResults.push(...(result.results || []));
          hybrid.semantic = semanticResults.length;
          hybrid.builtAt = Date.parse(result.builtAt || '') || 0;
        } catch {}
      }
      try {
        const repo = require('./repo_map');
        const seen = new Set();
        for (const token of query.slice(0, 8)) {
          for (const symbol of repo.searchSymbols(token, { workspace: root }, 8)) {
            const key = `${symbol.file}:${symbol.name}:${symbol.line}`;
            if (seen.has(key)) continue;
            seen.add(key);
            symbolResults.push(symbol);
          }
        }
        hybrid.symbols = symbolResults.length;
      } catch {}
    }
    const byPath = new Map();
    for (const file of Object.values(index.files || {})) {
      if (supportPath(file.path)) continue;
      if (!testIntent && !explicitSet.has(file.path) && /^(?:test|tests|__tests__|fixtures)\//.test(file.path)) continue;
      const score = pathScore(file, query) + symbolScore(file, query) + (explicitSet.has(file.path) ? 30 : 0);
      if (score > 0 || explicitSet.has(file.path)) byPath.set(file.path, { path: file.path, score });
    }
    const structural = [...byPath.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
    const content = contentMatches(index, root, query).filter((item) => testIntent || explicitSet.has(item.path) || !/^(?:test|tests|__tests__|fixtures)\//.test(item.path));
    const merged = new Map();
    for (const item of [...structural, ...content]) {
      const penalty = /^(?:test|tests|__tests__|fixtures)\//.test(item.path) ? 4 : 0;
      const score = item.score - penalty;
      const current = merged.get(item.path);
      if (!current || score > current.score) merged.set(item.path, { path: item.path, score });
    }
    for (const item of semanticResults) {
      if (supportPath(item.file)) continue;
      if (!testIntent && /^(?:test|tests|__tests__|fixtures)\//.test(item.file)) continue;
      const current = merged.get(item.file);
      const score = 4 + Math.min(10, Math.round((Number(item.score) || 0) * 2));
      if (!current || score > current.score) merged.set(item.file, { path: item.file, score });
    }
    for (const symbol of symbolResults) {
      if (supportPath(symbol.file)) continue;
      if (!testIntent && /^(?:test|tests|__tests__|fixtures)\//.test(symbol.file)) continue;
      const current = merged.get(symbol.file);
      const score = 8 + (String(symbol.name || '').toLowerCase() === query[0] ? 4 : 0);
      if (!current || score > current.score) merged.set(symbol.file, { path: symbol.file, score });
    }
    const candidates = [...merged.values()];
    const manifestIntent = query.some((token) => /^(?:dependency|dependencies|install|package|npm|pip|requirements|script|scripts|build|test|testing)$/.test(token));
    const docIntent = query.some((token) => /^(?:readme|docs|documentation|dokumentasi)$/.test(token));
    const extras = [...MANIFESTS, ...(docIntent ? ['README.md'] : []), ...explicit];
    for (const file of extras) {
      if (candidates.some((item) => item.path === file) || !fs.existsSync(path.resolve(root, file))) continue;
      const content = readText(file, root) || '';
      const score = (explicit.includes(file) ? 30 : 0) + (manifestIntent && MANIFESTS.includes(file) ? 8 : 0) + pathScore({ path: file }, query) + contentScore(content, query);
      if (score >= MIN_SCORE) candidates.push({ path: file, score });
    }
    const selected = candidates
      .filter((item) => item.score >= MIN_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, limits.files);
    const block = buildBlock(selected, root, query, limits);
    let web = null;
    if (webTask) {
      try { web = require('./web_quality').contextBlock(root, text); } catch {}
    }
    const textBlock = [block, web?.text || ''].filter(Boolean).join('\n\n');
    const files = [...new Set([...selected.map((item) => item.path), ...((web && web.files) || [])])];
    return {
      changed: Boolean(textBlock),
      text: textBlock,
      files,
      chars: textBlock.length,
      hybrid,
    };
  });
}

let worker = null;
let workerSeq = 0;
const workerPending = new Map();

function workerContext(ctx = {}) {
  return {
    workspace: ctx.workspace,
    project: ctx.project,
    autoContext: ctx.autoContext,
    autoContextCompact: ctx.autoContextCompact,
    fast: ctx.fast,
  };
}

function failWorker(error) {
  const failure = error instanceof Error ? error : new Error(String(error || 'auto context worker failed'));
  for (const pending of workerPending.values()) {
    clearTimeout(pending.timer);
    pending.reject(failure);
  }
  workerPending.clear();
  if (worker) worker.unref();
}

function ensureWorker() {
  if (worker) return worker;
  const { Worker } = require('worker_threads');
  worker = new Worker(path.join(__dirname, 'auto_context_worker.js'));
  worker.unref();
  worker.on('message', (message) => {
    const pending = workerPending.get(message?.id);
    if (!pending) return;
    workerPending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error || 'auto context worker failed'));
    if (worker && !workerPending.size) worker.unref();
  });
  worker.on('error', (err) => {
    worker = null;
    failWorker(err);
  });
  worker.on('exit', (code) => {
    if (worker) worker = null;
    if (code !== 0) failWorker(new Error(`auto context worker stop (${code})`));
  });
  return worker;
}

function stopWorker() {
  if (!worker) return;
  const current = worker;
  worker = null;
  current.removeAllListeners();
  current.terminate().catch(() => {});
  failWorker(new Error('auto context worker dihentikan.'));
}

function discoverAsync(input, ctx = {}) {
  const pre = precheck(input, ctx);
  if (pre.skip) return Promise.resolve(pre.skip);
  if (process.env.EXELYN_AUTO_CONTEXT_WORKER === '0') return Promise.resolve(discover(input, ctx));
  const id = ++workerSeq;
  const timeoutMs = Math.max(1000, Number(process.env.EXELYN_AUTO_CONTEXT_TIMEOUT_MS) || 8000);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      workerPending.delete(id);
      stopWorker();
      resolve({ changed: false, text: '', files: [], chars: 0, hybrid: { semantic: 0, symbols: 0, builtAt: 0 }, timeout: true });
    }, timeoutMs);
    workerPending.set(id, { resolve, reject, timer });
    try {
      const active = ensureWorker();
      active.ref();
      active.postMessage({ id, input, ctx: workerContext(ctx) });
    } catch (err) {
      workerPending.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

module.exports = { discover, discoverAsync, stopWorker, enabled, tokens, explicitFiles, readText };
