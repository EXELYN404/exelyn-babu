'use strict';

const fs = require('fs');
const path = require('path');

const DIM = 512;
const MAX_FILES = Math.max(100, Number(process.env.EXELYN_SEMANTIC_MAX_FILES) || 2000);
const MAX_BYTES = Math.max(16 * 1024, Number(process.env.EXELYN_SEMANTIC_MAX_BYTES) || 200 * 1024);
const CHUNK_LINES = Math.max(10, Number(process.env.EXELYN_SEMANTIC_CHUNK_LINES) || 40);
const OVERLAP_LINES = Math.max(0, Number(process.env.EXELYN_SEMANTIC_OVERLAP_LINES) || 8);
const STALE_MS = Math.max(60000, Number(process.env.EXELYN_SEMANTIC_STALE_MS) || 15 * 60 * 1000);

const EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt',
  '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.php', '.rb', '.swift', '.lua', '.sh',
  '.md', '.mdx', '.txt', '.json', '.yml', '.yaml', '.toml', '.sql',
]);

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt',
  'vendor', 'target', 'memory', 'logs', 'tmp', '.cache', '.exelyn', '.exelyn-agent',
  '.venv', 'venv', '__pycache__',
]);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'will', 'would', 'should', 'could', 'about', 'there',
  'their', 'them', 'then', 'than', 'when', 'where', 'which', 'while', 'what', 'who', 'how', 'all',
  'any', 'each', 'more', 'most', 'some', 'such', 'only', 'also', 'just', 'very', 'over', 'under',
  'dari', 'yang', 'dan', 'untuk', 'dengan', 'itu', 'ini', 'adalah', 'saya', 'kamu', 'anda', 'tidak',
  'bisa', 'akan', 'sudah', 'juga', 'atau', 'pada', 'dalam', 'ke', 'di', 'sebagai', 'oleh', 'agar',
]);

function resolveRoot(ctx = {}) {
  if (ctx.workspace) return path.resolve(ctx.workspace);
  try {
    return path.resolve(require('./repo_map').projectRoot(ctx));
  } catch {
    return process.cwd();
  }
}

function indexPath(root) {
  if (process.env.EXELYN_SEMANTIC_INDEX) return path.resolve(process.env.EXELYN_SEMANTIC_INDEX);
  return path.join(root, '.exelyn', 'semantic-index.json');
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
}

function tokenize(text) {
  const source = String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return source
    .split(/[^a-z0-9_]+/)
    .map((term) => term.replace(/^_+|_+$/g, ''))
    .filter((term) => term.length >= 2 && term.length <= 48 && !STOPWORDS.has(term));
}

function hash(term) {
  let value = 2166136261;
  for (let i = 0; i < term.length; i += 1) {
    value ^= term.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0) % DIM;
}

function vectorFor(terms, df, total) {
  const vector = new Array(DIM).fill(0);
  for (const [term, count] of Object.entries(terms)) {
    const idf = Math.log((total + 1) / ((df[term] || 0) + 1)) + 1;
    vector[hash(term)] += (1 + Math.log(count)) * idf;
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < DIM; i += 1) vector[i] = Number((vector[i] / norm).toFixed(6));
  }
  return vector;
}

function walk(root) {
  const files = [];
  const visit = (dir, depth = 0) => {
    if (files.length >= MAX_FILES || depth > 14) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || !EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      if (path.resolve(full) === indexPath(root)) continue;
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.size > MAX_BYTES) continue;
      files.push({ file: full, relative: path.relative(root, full).split(path.sep).join('/'), mtimeMs: stat.mtimeMs, size: stat.size });
    }
  };
  visit(root);
  return files;
}

function chunksFor(file, relative) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const lines = text.split('\n');
  const chunks = [];
  for (let start = 0; start < lines.length; start += Math.max(1, CHUNK_LINES - OVERLAP_LINES)) {
    const end = Math.min(lines.length, start + CHUNK_LINES);
    const body = lines.slice(start, end).join('\n');
    if (!body.trim()) {
      if (end >= lines.length) break;
      continue;
    }
    const terms = {};
    for (const term of tokenize(body)) terms[term] = (terms[term] || 0) + 1;
    if (!Object.keys(terms).length) continue;
    chunks.push({
      file: relative,
      start: start + 1,
      end,
      text: body.slice(0, 2400),
      terms,
    });
    if (end >= lines.length) break;
  }
  return chunks;
}

function build(ctx = {}) {
  const root = resolveRoot(ctx);
  const files = walk(root);
  const chunks = [];
  const manifest = {};
  for (const item of files) {
    const parsed = chunksFor(item.file, item.relative);
    manifest[item.relative] = { mtimeMs: item.mtimeMs, size: item.size, chunks: parsed.length };
    chunks.push(...parsed);
  }
  return finish(root, manifest, chunks);
}

function finish(root, manifest, chunks) {
  const df = {};
  for (const chunk of chunks) {
    for (const term of Object.keys(chunk.terms)) df[term] = (df[term] || 0) + 1;
  }
  const total = chunks.length;
  for (const chunk of chunks) {
    chunk.vector = vectorFor(chunk.terms, df, total);
  }
  const index = {
    version: 1,
    root,
    builtAt: new Date().toISOString(),
    totalChunks: chunks.length,
    df,
    files: manifest,
    chunks,
  };
  writeJson(indexPath(root), index);
  return index;
}

function load(ctx = {}) {
  const root = resolveRoot(ctx);
  const index = readJson(indexPath(root), null);
  if (!index || index.version !== 1 || index.root !== root || !Array.isArray(index.chunks)) return null;
  return index;
}

function ensure(ctx = {}) {
  const index = load(ctx);
  if (index) return index;
  return build(ctx);
}

function ensureFresh(ctx = {}) {
  const index = ensure(ctx);
  if (Date.now() - new Date(index.builtAt).getTime() <= STALE_MS) return index;
  try {
    return update(ctx);
  } catch {
    return index;
  }
}

function update(ctx = {}) {
  const root = resolveRoot(ctx);
  const previous = load(ctx);
  if (!previous) return build(ctx);
  const files = walk(root);
  const chunks = [];
  const manifest = {};
  let changed = 0;
  for (const item of files) {
    const old = previous.files[item.relative];
    manifest[item.relative] = { mtimeMs: item.mtimeMs, size: item.size, chunks: 0 };
    if (old && old.mtimeMs === item.mtimeMs && old.size === item.size) {
      const reusable = previous.chunks.filter((chunk) => chunk.file === item.relative);
      chunks.push(...reusable);
      manifest[item.relative].chunks = reusable.length;
      continue;
    }
    changed += 1;
    const parsed = chunksFor(item.file, item.relative);
    chunks.push(...parsed);
    manifest[item.relative].chunks = parsed.length;
  }
  const removed = Object.keys(previous.files).filter((file) => !manifest[file]).length;
  const index = finish(root, manifest, chunks);
  return { ...index, changed, removed };
}

function queryVector(query, df, total) {
  const terms = {};
  for (const term of tokenize(query)) terms[term] = (terms[term] || 0) + 1;
  return { terms, vector: vectorFor(terms, df, total) };
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < DIM; i += 1) sum += (a[i] || 0) * (b[i] || 0);
  return sum;
}

function snippet(text, terms) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (at === -1) return flat.slice(0, 260);
  const start = Math.max(0, at - 100);
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + 300)}${start + 300 < flat.length ? '…' : ''}`;
}

function search(query, options = {}) {
  const text = String(query || '').trim();
  if (!text) return { ok: true, total: 0, results: [], terms: [] };
  const index = options.refresh ? update({ workspace: options.workspace }) : ensureFresh({ workspace: options.workspace });
  const { terms, vector } = queryVector(text, index.df, index.totalChunks);
  if (!Object.keys(terms).length) return { ok: true, total: 0, results: [], terms: [] };
  const ranked = index.chunks
    .map((chunk) => ({ chunk, score: dot(vector, chunk.vector) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const limit = Math.max(1, Math.min(30, Number(options.limit) || 8));
  const results = ranked.slice(0, limit).map(({ chunk, score }) => ({
    file: chunk.file,
    start: chunk.start,
    end: chunk.end,
    score: Number(score.toFixed(4)),
    snippet: snippet(chunk.text, Object.keys(terms)),
  }));
  return { ok: true, total: ranked.length, results, terms: Object.keys(terms), builtAt: index.builtAt };
}

function stats(ctx = {}) {
  const index = ensure(ctx);
  return {
    root: index.root,
    files: Object.keys(index.files || {}).length,
    chunks: index.chunks.length,
    terms: Object.keys(index.df || {}).length,
    builtAt: index.builtAt,
    stale: Date.now() - new Date(index.builtAt).getTime() > STALE_MS,
  };
}

function format(result) {
  if (!result?.results?.length) return 'Tidak ada hasil semantic.';
  return result.results.map((item) => `${item.file}:${item.start}-${item.end} (${item.score})\n${item.snippet}`).join('\n\n');
}

module.exports = {
  DIM,
  indexPath,
  tokenize,
  hash,
  build,
  update,
  ensure,
  ensureFresh,
  load,
  search,
  stats,
  format,
  vectorFor,
};
