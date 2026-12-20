'use strict';

const searchWeb     = require('../../tools/search_web');
const browserService = require('../../tools/browser_service');

async function run(ctx) {
  const input = ctx.input || '';

  console.log('[researcher] Searching web...');
  const searchResults = await searchWeb.search(input, 5);

  if (!searchResults || searchResults.length === 0) {
    return {
      ok    : true,
      output: `I searched for "${input}" but found no relevant results.`,
      role  : 'researcher',
    };
  }

  const result = await browserService.browse(input, searchResults);
  return { ok: true, output: result.output, role: 'researcher' };
}

module.exports = { run };
