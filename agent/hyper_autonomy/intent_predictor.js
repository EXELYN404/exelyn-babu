'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const metrics = require('./metrics');

const timers = new Map();
const MAX_ENTRIES = 8;

function enabled() {
  return paths.enabled() && !/^(0|false|no|off)$/i.test(String(process.env.EXELYN_HYPER_STAGING || '1'));
}

function idleMs() {
  return Math.max(20, Number(process.env.EXELYN_HYPER_IDLE_MS) || 3000);
}

function readCache(workspace) {
  const value = paths.readJson(paths.files(workspace).staging, { entries: [] });
  return { entries: Array.isArray(value.entries) ? value.entries : [] };
}

function writeCache(workspace, value) {
  return paths.writeJson(paths.files(workspace).staging, { version: 1, entries: value.entries.slice(-MAX_ENTRIES), updatedAt: new Date().toISOString() });
}

function tokens(text) {
  return new Set(String(text || '').toLowerCase().match(/[a-z0-9_]{3,}/g) || []);
}

function testPath(file) {
  const ext = path.extname(file) || '.js';
  const base = path.basename(file, ext);
  const dir = path.dirname(file);
  return path.posix.join(dir, `${base}.test${ext}`).replace(/^\.\//, '');
}

function testDraft(file, content) {
  const target = testPath(file);
  const relative = path.posix.relative(path.posix.dirname(target), file) || file;
  const fn = (String(content || '').match(/(?:function\s+|const\s+|let\s+)([A-Za-z_$][\w$]*)\s*(?:=|\()/) || [])[1] || 'target';
  return `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert/strict');\nconst target = require('${relative.startsWith('.') ? relative : `./${relative}`}');\n\ntest('${fn} handles the expected path', () => {\n  assert.ok(target);\n});\n`;
}

function validationDraft(file) {
  return `// Suggested validation for ${file}\nfunction validateInput(value) {\n  if (value == null) throw new TypeError('input is required');\n  if (typeof value !== 'object') throw new TypeError('input must be an object');\n  return value;\n}\n`;
}

function docsDraft(file) {
  return `# API contract\n\nSource: \`${file}\`\n\n- Document request and response fields.\n- Document validation and error codes.\n- Add one example request and response.\n`;
}

function predictFromFiles(workspace, files, input = '') {
  const entries = [];
  for (const file of files.slice(0, 8)) {
    const full = path.resolve(workspace, file);
    let content;
    try { content = fs.readFileSync(full, 'utf8').slice(0, 120000); } catch { continue; }
    const lower = file.toLowerCase();
    if (/\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs)$/.test(lower) && !/\.(?:test|spec)\./.test(lower)) {
      if (/(?:function|const|let|class|export|module\.exports)/.test(content)) {
        entries.push({
          id: paths.id('stage'),
          kind: 'unit_test',
          task: `unit test for ${file}`,
          keywords: ['test', 'unit', 'spec', 'pengujian', 'coverage', 'node:test', 'regression'],
          source: file,
          target: testPath(file),
          draft: testDraft(file, content),
          confidence: 0.82,
        });
      }
      if (/(?:app\.(?:get|post|put|delete)|router\.|fastify|endpoint|handler|route\()/i.test(content)) {
        entries.push({
          id: paths.id('stage'),
          kind: 'validation',
          task: `input validation for ${file}`,
          keywords: ['validasi', 'validation', 'input', 'payload', 'endpoint', 'schema'],
          source: file,
          target: file,
          draft: validationDraft(file),
          confidence: 0.7,
        });
        entries.push({
          id: paths.id('stage'),
          kind: 'docs',
          task: `OpenAPI documentation for ${file}`,
          keywords: ['dokumentasi', 'documentation', 'openapi', 'swagger', 'docs', 'endpoint'],
          source: file,
          target: file,
          draft: docsDraft(file),
          confidence: 0.68,
        });
      }
    }
    if (/\.(?:test|spec)\./.test(lower)) {
      entries.push({
        id: paths.id('stage'),
        kind: 'run_tests',
        task: `run tests for ${file}`,
        keywords: ['test', 'jalankan', 'run', 'suite', 'verifikasi', 'verify'],
        source: file,
        target: '',
        draft: `node --test ${file}`,
        confidence: 0.75,
      });
    }
    if (/\.md$/i.test(lower) && /(?:readme|docs?|guide|architecture)/i.test(lower)) {
      entries.push({
        id: paths.id('stage'),
        kind: 'docs_update',
        task: `update documentation for ${file}`,
        keywords: ['dokumentasi', 'documentation', 'readme', 'guide', 'docs'],
        source: file,
        target: file,
        draft: `Review and update \`${file}\` for the latest behavior.`,
        confidence: 0.6,
      });
    }
  }
  if (input) {
    for (const entry of entries) entry.sourceInput = String(input).slice(0, 500);
  }
  return entries;
}

function stage(workspace, input, result = {}, ctx = {}) {
  if (!enabled()) return { ok: false, skipped: true };
  const root = paths.root(workspace);
  const files = [
    ...(Array.isArray(result?.savedFiles) ? result.savedFiles : []),
    ...(Array.isArray(ctx.savedFiles) ? ctx.savedFiles : []),
    ...(Array.isArray(ctx.state?.savedFiles) ? ctx.state.savedFiles : []),
    ...(Array.isArray(ctx.hyper?.savedFiles) ? ctx.hyper.savedFiles : []),
  ].filter(Boolean);
  const unique = [...new Set(files.map((file) => String(file).replace(/\\/g, '/')).filter((file) => !path.isAbsolute(file)))];
  if (!unique.length) return { ok: false, skipped: true, reason: 'no saved files to predict from' };
  const predicted = predictFromFiles(root, unique, input);
  if (!predicted.length) return { ok: false, skipped: true, reason: 'no useful prediction' };
  const current = readCache(root);
  const merged = [...current.entries, ...predicted].slice(-MAX_ENTRIES);
  writeCache(root, { entries: merged });
  metrics.bump(root, 'staged', predicted.length);
  return { ok: true, staged: predicted.length, entries: predicted.map((item) => ({ id: item.id, kind: item.kind, task: item.task, target: item.target })) };
}

function observeTurn(input, result = {}, ctx = {}) {
  if (!enabled()) return { ok: false, skipped: true };
  const root = paths.root(ctx.workspace);
  const key = String(ctx.sessionId || ctx.autonomic?.turnId || 'default');
  const previous = timers.get(key);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    timers.delete(key);
    try { stage(root, input, result, ctx); } catch {}
  }, idleMs());
  timer.unref?.();
  timers.set(key, timer);
  return { ok: true, scheduled: true, idleMs: idleMs(), key };
}

function match(input, workspace) {
  const started = process.hrtime.bigint();
  const root = paths.root(workspace);
  const cache = readCache(root);
  const wanted = tokens(input);
  let best = null;
  for (const entry of cache.entries) {
    const words = tokens(`${entry.task || ''} ${(entry.keywords || []).join(' ')} ${entry.kind || ''}`);
    let overlap = 0;
    for (const token of wanted) if (words.has(token)) overlap += 1;
    const score = wanted.size ? overlap / Math.sqrt(wanted.size * Math.max(1, words.size)) : 0;
    if (!best || score > best.score) best = { entry, score };
  }
  const latencyMs = Number(process.hrtime.bigint() - started) / 1e6;
  const hit = Boolean(best && best.score >= 0.2);
  if (hit) metrics.bump(root, 'cacheHits');
  return {
    hit,
    score: best ? Math.round(best.score * 1000) / 1000 : 0,
    entry: hit ? best.entry : null,
    latencyMs: Math.round(latencyMs * 1000) / 1000,
    withinBudget: latencyMs < 500,
  };
}

function consume(id, workspace) {
  const root = paths.root(workspace);
  const cache = readCache(root);
  const next = cache.entries.filter((entry) => entry.id !== id);
  writeCache(root, { entries: next });
  return { ok: true, removed: cache.entries.length - next.length };
}

function clear(workspace) {
  const root = paths.root(workspace);
  writeCache(root, { entries: [] });
  return { ok: true };
}

function status(workspace) {
  const cache = readCache(paths.root(workspace));
  return {
    enabled: enabled(),
    idleMs: idleMs(),
    entries: cache.entries.length,
    pending: timers.size,
    kinds: cache.entries.reduce((acc, entry) => {
      acc[entry.kind] = (acc[entry.kind] || 0) + 1;
      return acc;
    }, {}),
  };
}

function stop(sessionId) {
  const key = String(sessionId || 'default');
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
  return { ok: true };
}

function stopAll() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  return { ok: true };
}

module.exports = { observeTurn, stage, match, consume, clear, status, stop, stopAll, predictFromFiles, testDraft, tokens, idleMs };
