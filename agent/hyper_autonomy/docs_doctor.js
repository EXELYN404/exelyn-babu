'use strict';

const fs = require('fs');
const path = require('path');

function extractCodeBlocks(text, language = '') {
  const blocks = [];
  const pattern = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;
  let match;
  while ((match = pattern.exec(String(text || '')))) {
    const lang = match[1].toLowerCase();
    if (language && lang !== String(language).toLowerCase()) continue;
    blocks.push({ language: lang, code: match[2].trim() });
  }
  return blocks;
}

async function run(options = {}) {
  const root = path.resolve(options.root || options.workspace || process.cwd());
  const docs = Array.isArray(options.docs) && options.docs.length ? options.docs : ['README.md'];
  if (typeof options.execute !== 'function') return { ok: false, skipped: true, reason: 'execute callback is required' };
  const results = [];
  for (const doc of docs) {
    const file = path.resolve(root, doc);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const block of extractCodeBlocks(text, options.language)) {
      try {
        const value = await options.execute({ doc, block, root });
        results.push({ doc, language: block.language, ok: value?.ok !== false, value });
      } catch (error) {
        results.push({ doc, language: block.language, ok: false, error: String(error.message || error) });
      }
    }
  }
  const failed = results.filter((item) => !item.ok);
  return { ok: failed.length === 0, status: failed.length ? 'broken-examples' : 'examples-ok', docs: docs.length, blocks: results.length, failed, results, dryRun: true };
}

module.exports = { extractCodeBlocks, run };
