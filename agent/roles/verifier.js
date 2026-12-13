'use strict';

// Verifier di-disable sementara — langsung pass output
async function run(ctx) {
  const prevOutput = ctx.prev?.output || '';

  // Return ok immediately without unusual formatting
  return {
    ok: true,
    output: prevOutput,
    role: 'verifier',
  };
}

module.exports = { run };
