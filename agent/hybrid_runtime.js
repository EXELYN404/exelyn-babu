'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_HYBRID_DIR
  ? path.resolve(process.env.EXELYN_HYBRID_DIR)
  : path.join(ROOT, '.exelyn', 'runtime', 'mirror');

function enabled(ctx = {}) {
  return process.env.EXELYN_HYBRID_RUNTIME !== '0' && ctx.hybridRuntime !== false;
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function hashFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function mirror(runId, artifacts = {}, ctx = {}) {
  if (!enabled(ctx) || !runId) return { ok: true, skipped: true };
  ensure();
  const files = [];
  for (const [kind, value] of Object.entries(artifacts)) {
    const file = typeof value === 'string' ? value : value?.file;
    if (!file) continue;
    const absolute = path.resolve(file);
    const hash = hashFile(absolute);
    if (!hash) continue;
    files.push({ kind, file: absolute, hash, bytes: fs.statSync(absolute).size });
  }
  const manifest = {
    version: 1,
    runId,
    mode: 'local-first',
    createdAt: new Date().toISOString(),
    workspace: path.resolve(ctx.workspace || process.cwd()),
    files,
    remote: process.env.EXELYN_REMOTE_MIRROR || null,
  };
  manifest.root = crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex');
  const file = path.join(DIR, `${String(runId).replace(/[^A-Za-z0-9_.-]/g, '-')}.json`);
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { ok: true, file, root: manifest.root, files: files.length, mode: manifest.mode };
}

function status() {
  try {
    const files = fs.readdirSync(DIR).filter((name) => name.endsWith('.json'));
    const latest = files
      .map((name) => {
        const file = path.join(DIR, name);
        try { return { file, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
    return { enabled: enabled({}), dir: DIR, mirrors: files.length, latest };
  } catch {
    return { enabled: enabled({}), dir: DIR, mirrors: 0, latest: null };
  }
}

module.exports = { enabled, DIR, mirror, status };
