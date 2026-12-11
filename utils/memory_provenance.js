'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MEMORY_DIR = process.env.EXELYN_MEMORY_DIR ? path.resolve(process.env.EXELYN_MEMORY_DIR) : path.join(ROOT, 'memory');
const FILE = process.env.EXELYN_MEMORY_PROVENANCE ? path.resolve(process.env.EXELYN_MEMORY_PROVENANCE) : path.join(MEMORY_DIR, 'provenance.json');
const TARGETS = {
  memory: path.join(MEMORY_DIR, 'MEMORY.md'),
  user: path.join(MEMORY_DIR, 'USER.md'),
};
const DEFAULT_MAX_AGE_DAYS = Math.max(1, Number(process.env.EXELYN_MEMORY_MAX_AGE_DAYS) || 90);
const DEFAULT_CONFIDENCE = 0.6;

function ensure() { fs.mkdirSync(path.dirname(FILE), { recursive: true }); }

function target(name = 'memory') {
  const key = String(name || 'memory').toLowerCase();
  if (!TARGETS[key]) throw new Error('target harus "memory" atau "user".');
  return { key, file: TARGETS[key] };
}

function normalize(text) {
  return String(text || '').replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim();
}

function keyOf(targetName, text) {
  return `${targetName}:${normalize(text).toLowerCase()}`;
}

function readAll() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeAll(data) {
  ensure();
  const tmp = `${FILE}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, FILE);
}

function record(targetName, content, meta = {}) {
  const text = normalize(content);
  if (!text) return null;
  const key = keyOf(targetName, text);
  const all = readAll();
  const previous = all[key] || {};
  const now = new Date().toISOString();
  const confidence = Number(meta.confidence);
  all[key] = {
    target: String(targetName),
    text,
    source: String(meta.source || previous.source || 'agent'),
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : (previous.confidence ?? DEFAULT_CONFIDENCE),
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : (previous.tags || []),
    createdAt: previous.createdAt || meta.createdAt || now,
    verifiedAt: meta.verifiedAt || now,
    expiresAt: meta.expiresAt || previous.expiresAt || null,
    ...(meta.extra && typeof meta.extra === 'object' ? { extra: meta.extra } : {}),
  };
  writeAll(all);
  return all[key];
}

function forget(targetName, content) {
  const all = readAll();
  const key = keyOf(targetName, content);
  const existed = Boolean(all[key]);
  delete all[key];
  writeAll(all);
  return existed;
}

function get(targetName, content) {
  return readAll()[keyOf(targetName, content)] || null;
}

function list(options = {}) {
  const all = readAll();
  return Object.values(all)
    .filter((entry) => !options.target || entry.target === options.target)
    .sort((a, b) => String(b.verifiedAt).localeCompare(String(a.verifiedAt)));
}

function entriesFor(targetName) {
  const item = target(targetName);
  try {
    return fs.readFileSync(item.file, 'utf8').split('\n')
      .filter((line) => line.trim().startsWith('- '))
      .map((line) => normalize(line))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function backfill() {
  const all = readAll();
  let added = 0;
  for (const [targetName, file] of Object.entries(TARGETS)) {
    const stat = (() => { try { return fs.statSync(file); } catch { return null; } })();
    const createdAt = stat ? stat.mtime.toISOString() : new Date().toISOString();
    for (const text of entriesFor(targetName)) {
      const key = keyOf(targetName, text);
      if (all[key]) continue;
      all[key] = {
        target: targetName,
        text,
        source: 'legacy',
        confidence: 0.5,
        tags: ['legacy'],
        createdAt,
        verifiedAt: createdAt,
        expiresAt: null,
      };
      added += 1;
    }
  }
  if (added) writeAll(all);
  return { ok: true, added, total: Object.keys(all).length };
}

function daysBetween(a, b) {
  const left = new Date(a).getTime();
  const right = new Date(b).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
  return Math.abs(right - left) / 86400000;
}

function reconcile(targetName) {
  const item = target(targetName);
  const current = new Set(entriesFor(item.key).map((line) => keyOf(item.key, line)));
  const all = readAll();
  let removed = 0;
  for (const [key, entry] of Object.entries(all)) {
    if (entry.target !== item.key || current.has(key)) continue;
    delete all[key];
    removed += 1;
  }
  if (removed) writeAll(all);
  return { ok: true, removed };
}

function doctor(options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const maxAgeDays = Math.max(1, Number(options.maxAgeDays) || DEFAULT_MAX_AGE_DAYS);
  const minConfidence = Number.isFinite(Number(options.minConfidence)) ? Number(options.minConfidence) : 0.5;
  backfill();
  const all = readAll();
  const issues = [];
  const seen = new Map();
  for (const entry of Object.values(all)) {
    const age = daysBetween(entry.verifiedAt || entry.createdAt, now);
    if (entry.expiresAt && new Date(entry.expiresAt).getTime() <= now.getTime()) {
      issues.push({ type: 'expired', target: entry.target, text: entry.text, expiresAt: entry.expiresAt });
    } else if (age > maxAgeDays) {
      issues.push({ type: 'stale', target: entry.target, text: entry.text, ageDays: Math.round(age), maxAgeDays });
    }
    if (Number(entry.confidence) < minConfidence) {
      issues.push({ type: 'low-confidence', target: entry.target, text: entry.text, confidence: entry.confidence, minConfidence });
    }
    const normalized = normalize(entry.text).toLowerCase();
    if (seen.has(normalized)) {
      issues.push({ type: 'duplicate', target: entry.target, text: entry.text, duplicateOf: seen.get(normalized) });
    } else {
      seen.set(normalized, `${entry.target}: ${entry.text}`);
    }
  }
  return {
    ok: issues.length === 0,
    file: FILE,
    total: Object.keys(all).length,
    issues,
    summary: {
      expired: issues.filter((item) => item.type === 'expired').length,
      stale: issues.filter((item) => item.type === 'stale').length,
      lowConfidence: issues.filter((item) => item.type === 'low-confidence').length,
      duplicate: issues.filter((item) => item.type === 'duplicate').length,
    },
  };
}

function prune(options = {}) {
  const report = doctor(options);
  const remove = new Set(report.issues.filter((item) => {
    if (item.type === 'expired') return options.expired !== false;
    if (item.type === 'low-confidence') return options.lowConfidence === true;
    return false;
  }).map((item) => normalize(item.text).toLowerCase()));
  if (!remove.size) return { ok: true, removed: 0, report };
  const all = readAll();
  let removed = 0;
  for (const [key, entry] of Object.entries(all)) {
    if (!remove.has(normalize(entry.text).toLowerCase())) continue;
    delete all[key];
    removed += 1;
  }
  writeAll(all);
  for (const file of Object.values(TARGETS)) {
    try {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      const kept = lines.filter((line) => !remove.has(normalize(line).toLowerCase()));
      if (kept.length !== lines.length) fs.writeFileSync(file, kept.join('\n'), 'utf8');
    } catch {}
  }
  return { ok: true, removed, report };
}

function activeLines(targetName) {
  const all = readAll();
  const now = Date.now();
  const expired = new Set(Object.values(all)
    .filter((entry) => entry.expiresAt && new Date(entry.expiresAt).getTime() <= now)
    .map((entry) => normalize(entry.text).toLowerCase()));
  return entriesFor(targetName).filter((line) => !expired.has(normalize(line).toLowerCase()));
}

function format(report) {
  if (!report) return 'Belum ada data provenance.';
  const lines = [
    `Memory provenance: ${report.total} entri · ${report.issues.length} issue`,
    `file: ${report.file}`,
    `expired=${report.summary.expired} stale=${report.summary.stale} low-confidence=${report.summary.lowConfidence} duplicate=${report.summary.duplicate}`,
  ];
  for (const issue of report.issues.slice(0, 50)) {
    lines.push(`- ${issue.type}: [${issue.target}] ${issue.text.slice(0, 180)}`);
  }
  return lines.join('\n');
}

module.exports = { FILE, TARGETS, normalize, keyOf, record, forget, get, list, entriesFor, backfill, reconcile, doctor, prune, activeLines, format };
