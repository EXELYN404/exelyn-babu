'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, '.exelyn', 'scratch');

function now() {
  return new Date().toISOString();
}

function turnKey(turnId) {
  return String(turnId || `turn-${Date.now().toString(36)}`).replace(/[^A-Za-z0-9_.-]+/g, '-');
}

function dirFor(turnId, workspace) {
  const root = workspace ? path.resolve(workspace) : ROOT;
  return path.join(root, '.exelyn', 'scratch', turnKey(turnId));
}

function manifestFile(dir) {
  return path.join(dir, '.manifest.json');
}

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(manifestFile(dir), 'utf8'));
  } catch {
    return { files: {}, createdAt: now(), keep: false };
  }
}

function writeManifest(dir, manifest) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(manifestFile(dir), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function safeRel(rel) {
  const value = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = value.split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) throw new Error('path scratch tidak valid.');
  return parts.join('/');
}

function begin(turnId, workspace) {
  return { turnId: turnKey(turnId), dir: dirFor(turnId, workspace), workspace: workspace ? path.resolve(workspace) : ROOT };
}

function write(turnId, workspace, rel, content) {
  const dir = dirFor(turnId, workspace);
  const relative = safeRel(rel);
  const target = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, String(content == null ? '' : content), 'utf8');
  const manifest = readManifest(dir);
  manifest.files[relative] = { sha256: crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex'), createdAt: now() };
  manifest.updatedAt = now();
  writeManifest(dir, manifest);
  return { ok: true, path: target, relative, dir };
}

function run(turnId, workspace, rel, args = [], options = {}) {
  const dir = dirFor(turnId, workspace);
  const relative = safeRel(rel);
  const script = path.join(dir, ...relative.split('/'));
  if (!fs.existsSync(script)) return Promise.reject(new Error(`Scratch script tidak ditemukan: ${relative}`));
  const ext = path.extname(script).toLowerCase();
  const command = options.command || (ext === '.js' ? process.execPath : ext === '.py' ? 'python3' : ext === '.sh' ? 'bash' : process.execPath);
  const argv = Array.isArray(args) ? args.map(String) : [];
  const workspaceRoot = workspace ? path.resolve(workspace) : ROOT;
  const cwd = options.cwd ? path.resolve(options.cwd) : dir;
  if (cwd !== workspaceRoot && !cwd.startsWith(`${workspaceRoot}${path.sep}`) && !cwd.startsWith(`${dir}${path.sep}`) && cwd !== dir) {
    return Promise.reject(new Error('cwd scratch harus di dalam workspace.'));
  }
  return new Promise((resolve) => {
    const child = spawn(command, [script, ...argv], {
      cwd,
      env: { ...require('./sandbox').safeEnv(options.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, Math.max(1000, Number(options.timeout) || 120000));
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: stdout.slice(0, 20000), stderr: stderr.slice(0, 8000), script, dir });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: err.message, script, dir });
    });
  });
}

function promote(turnId, workspace, paths = []) {
  const dir = dirFor(turnId, workspace);
  const manifest = readManifest(dir);
  const requested = (Array.isArray(paths) ? paths : []).map(safeRel);
  const files = requested.length ? requested.filter((item) => manifest.files[item]) : Object.keys(manifest.files || {});
  const artifactDir = path.join(workspace ? path.resolve(workspace) : ROOT, '.exelyn', 'artifacts', turnKey(turnId));
  const copied = [];
  for (const relative of files) {
    const source = path.join(dir, ...relative.split('/'));
    if (!fs.existsSync(source)) continue;
    const target = path.join(artifactDir, ...relative.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    copied.push(relative);
  }
  if (copied.length) writeJsonManifest(artifactDir, { turnId: turnKey(turnId), files: copied, createdAt: now() });
  return { ok: true, dir: artifactDir, files: copied };
}

function writeJsonManifest(dir, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.manifest.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function keep(turnId, workspace, options = {}) {
  const dir = dirFor(turnId, workspace);
  const manifest = readManifest(dir);
  manifest.keep = true;
  manifest.updatedAt = now();
  writeManifest(dir, manifest);
  const artifacts = Array.isArray(options.artifacts) && options.artifacts.length
    ? promote(turnId, workspace, options.artifacts)
    : null;
  return { ok: true, dir, artifacts };
}

function cleanup(turnId, workspace, options = {}) {
  const dir = dirFor(turnId, workspace);
  const manifest = readManifest(dir);
  if (!fs.existsSync(dir)) return { ok: true, removed: 0, skipped: true };
  if (manifest.keep && !options.force) return { ok: true, removed: 0, kept: true, dir };
  const removed = [];
  for (const relative of Object.keys(manifest.files || {})) {
    const target = path.join(dir, ...relative.split('/'));
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
      removed.push(relative);
    } catch {}
  }
  try {
    fs.unlinkSync(manifestFile(dir));
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {}
  return { ok: true, removed: removed.length, dir };
}

function status(turnId, workspace) {
  const dir = dirFor(turnId, workspace);
  const manifest = readManifest(dir);
  return { dir, exists: fs.existsSync(dir), keep: Boolean(manifest.keep), files: Object.keys(manifest.files || {}), createdAt: manifest.createdAt || null };
}

function list(workspace) {
  const root = path.join(workspace ? path.resolve(workspace) : ROOT, '.exelyn', 'scratch');
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((item) => item.isDirectory())
      .map((item) => ({ turnId: item.name, ...status(item.name, workspace) }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch {
    return [];
  }
}

function prune(workspace, maxAgeDays = 7) {
  const cutoff = Date.now() - Math.max(1, maxAgeDays) * 86400000;
  let removed = 0;
  for (const item of list(workspace)) {
    const created = Date.parse(item.createdAt || '');
    if (Number.isFinite(created) && created < cutoff) {
      const result = cleanup(item.turnId, workspace, { force: true });
      removed += result.removed || 0;
    }
  }
  return { ok: true, removed };
}

module.exports = { BASE, dirFor, safeRel, begin, write, run, keep, promote, cleanup, status, list, prune };
