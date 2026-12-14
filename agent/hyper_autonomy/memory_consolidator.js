'use strict';

const path = require('path');
const paths = require('./paths');

function tokens(text) {
  return new Set(String(text || '').toLowerCase().match(/[a-z0-9_]{3,}/g) || []);
}

function similarity(left, right) {
  const a = tokens(left);
  const b = tokens(right);
  if (!a.size && !b.size) return 1;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap += 1;
  return overlap / Math.max(1, a.size + b.size - overlap);
}

function normalize(entry = {}) {
  return {
    ...entry,
    text: String(entry.content || entry.text || '').replace(/\s+/g, ' ').trim(),
    ts: Number(entry.ts || entry.timestamp || 0),
    tags: Array.isArray(entry.tags) ? [...new Set(entry.tags.map(String))] : [],
  };
}

function consolidate(entries = [], options = {}) {
  const max = Math.max(1, Number(options.max) || 50);
  const threshold = Math.max(0.5, Math.min(1, Number(options.threshold) || 0.9));
  const sorted = entries.map(normalize).filter((entry) => entry.text).sort((a, b) => a.ts - b.ts);
  const kept = [];
  let removed = 0;
  for (const entry of sorted) {
    const duplicate = kept.find((item) => similarity(item.text, entry.text) >= threshold);
    if (duplicate) {
      duplicate.ts = Math.max(duplicate.ts, entry.ts);
      duplicate.tags = [...new Set([...duplicate.tags, ...entry.tags])];
      removed += 1;
      continue;
    }
    kept.push(entry);
  }
  const trimmed = kept.slice(-max);
  removed += kept.length - trimmed.length;
  return { ok: true, total: entries.length, kept: trimmed.length, removed, entries: trimmed };
}

function defaultFile(workspace) {
  return path.join(paths.files(workspace).base, 'memory_consolidated.json');
}

function run(options = {}) {
  const workspace = paths.root(options.workspace);
  const file = path.resolve(options.file || defaultFile(workspace));
  const load = options.load || (() => paths.readJson(file, []));
  const save = options.save || ((items) => paths.writeJson(file, items));
  const entries = load();
  const result = consolidate(Array.isArray(entries) ? entries : [], options);
  if (options.apply === true) save(result.entries);
  return { ...result, dryRun: options.apply !== true, file };
}

module.exports = { tokens, similarity, normalize, consolidate, run, defaultFile };
