'use strict';

const fs = require('fs');
const path = require('path');

function extractPaths(text) {
  const found = new Set();
  const pattern = /`([^`\n]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|sh))`/g;
  let match;
  while ((match = pattern.exec(String(text || '')))) {
    const value = match[1].trim().replace(/^\.\//, '');
    if (!value || value.includes('://') || value.startsWith('/') || value.startsWith('~')) continue;
    found.add(value);
  }
  return [...found];
}

function audit(options = {}) {
  const root = path.resolve(options.root || options.workspace || process.cwd());
  const docs = Array.isArray(options.docs) && options.docs.length
    ? options.docs
    : ['README.md', 'docs/hyper-autonomy.md'];
  const missing = [];
  const checked = [];
  for (const doc of docs) {
    const file = path.resolve(root, doc);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const target of extractPaths(text)) {
      checked.push({ doc, target });
      const candidates = [
        path.resolve(root, target),
        path.resolve(root, path.dirname(doc), target),
        path.resolve(root, 'agent', 'hyper_autonomy', target),
      ];
      if (!candidates.some((candidate) => fs.existsSync(candidate))) missing.push({ doc, target });
    }
  }
  return { ok: missing.length === 0, docs: docs.length, checked: checked.length, missing };
}

function plan(options = {}) {
  const result = audit(options);
  return {
    ...result,
    steps: result.missing.length ? result.missing.map((item) => `Fix ${item.doc}: ${item.target}`) : [],
    note: result.missing.length ? 'Documentation references a missing path.' : 'Documentation paths resolve.',
  };
}

module.exports = { extractPaths, audit, plan };
