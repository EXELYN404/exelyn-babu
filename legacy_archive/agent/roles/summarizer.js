'use strict';

// The summarizer only passes through because the researcher already gave the final answer
async function run(ctx) {
  const prevOutput = ctx.prev?.output || '';

  if (!prevOutput || prevOutput.trim().length === 0) {
    return {
      ok: true,
      output: 'No results were found.',
      role: 'summarizer',
    };
  }

  // Return the researcher output directly (already formatted)
  return { ok: true, output: prevOutput, role: 'summarizer' };
}

module.exports = { run };
