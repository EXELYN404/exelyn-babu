'use strict';

// Parser dispatch: tree-sitter WASM when the grammars are present, the
// structural fallback otherwise. The choice is recorded per file so a sync
// that switches engines re-parses cleanly.
const treesitter = require('./treesitter');
const fallback = require('./fallback');

async function parseFile(language, source, relPath) {
  if (treesitter.available()) {
    try {
      const result = await treesitter.parse(language, source, relPath);
      if (result) return { ...result, parser: 'tree-sitter' };
    } catch {
      // One malformed file must not downgrade the whole workspace.
    }
  }
  return { ...fallback.parse(language, source, relPath), parser: 'fallback' };
}

module.exports = { parseFile };
