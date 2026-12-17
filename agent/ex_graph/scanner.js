'use strict';

// EX-Graph workspace scanner: walks the project, skips vendored/build trees,
// and fingerprints every source file so the index only re-parses what changed.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target', '__pycache__',
  '.venv', 'venv', 'env', '.next', '.nuxt', '.exelyn', '.exelyn-agent', '.cache', 'coverage',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.turbo', '.parcel-cache', 'vendor',
  '.agents', 'memory', 'models', 'tmp', '.tmp', '.idea', '.vscode', 'Pods', 'DerivedData',
]);

// Vendored trees keep the index focused on the project's own code.
const IGNORED_PREFIXES = ['skills/packs/', '.agents/', 'web/vendor/', 'public/vendor/'];

const IGNORED_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'go.sum', 'poetry.lock',
  'composer.lock', 'Gemfile.lock', 'bun.lockb', '.DS_Store',
]);

const LANGUAGES = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'tsx',
  '.py': 'python',
  '.pyi': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.json': 'json',
  '.jsonc': 'json',
  '.toml': 'toml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.sql': 'sql',
};

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = Number(process.env.EX_GRAPH_MAX_FILES) || 20000;

function languageOf(file) {
  return LANGUAGES[path.extname(file).toLowerCase()] || '';
}

function ignored(relPath, entry) {
  const name = entry.name;
  const normalized = `${relPath}/`;
  if (IGNORED_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  if (entry.isDirectory()) return IGNORED_DIRS.has(name) || name.startsWith('.git');
  if (IGNORED_FILES.has(name)) return true;
  if (name.endsWith('.min.js') || name.endsWith('.map')) return true;
  if (/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|7z|wasm|so|dylib|dll|exe|bin|glb|gltf|stl|step|mp3|mp4|wav|woff2?|ttf|otf|node)$/i.test(name)) return true;
  return false;
}

function walk(root, options = {}) {
  const out = [];
  const maxFiles = Number(options.maxFiles) || MAX_FILES;
  const stack = [{ dir: root, rel: '' }];
  while (stack.length && out.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      const rel = current.rel ? `${current.rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (ignored(rel, entry)) continue;
      const abs = path.join(current.dir, entry.name);
      if (entry.isDirectory()) {
        stack.push({ dir: abs, rel });
        continue;
      }
      if (!entry.isFile()) continue;
      const language = languageOf(entry.name);
      if (!language) continue;
      out.push({ path: rel, abs, language });
    }
  }
  return out;
}

function hashFile(abs) {
  try {
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buffer = fs.readFileSync(abs);
    return {
      hash: crypto.createHash('sha256').update(buffer).digest('hex'),
      size: stat.size,
      mtime: Math.round(stat.mtimeMs),
      content: buffer.toString('utf8'),
    };
  } catch {
    return null;
  }
}

module.exports = { walk, hashFile, languageOf, LANGUAGES, IGNORED_DIRS, IGNORED_PREFIXES, MAX_FILE_BYTES };
