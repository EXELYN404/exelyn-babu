'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILES = ['EXELYN.md', 'SOUL.md'];
const cache = new Map();

function fileFor(root = ROOT) {
  const base = path.resolve(root || ROOT);
  for (const name of FILES) {
    const file = path.join(base, name);
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {}
  }
  return null;
}

function load(root = ROOT) {
  const file = fileFor(root);
  if (!file) return '';
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch {}
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.text;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8').trim(); } catch {}
  cache.set(file, { mtime, text });
  return text;
}

function text(root = ROOT) {
  return load(root);
}

function source(root = ROOT) {
  return fileFor(root);
}

module.exports = { ROOT, FILES, fileFor, load, text, source };
