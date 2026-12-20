'use strict';

function getRoles(ctx) {
  // If code or a file is provided → full pipeline
  const hasCode =
    ctx &&
    (ctx.input.includes('```') ||
      ctx.input.includes('function ') ||
      ctx.input.includes('const ') ||
      ctx.input.includes('def ') ||
      /\.(js|py|ts|java|php)\b/.test(ctx.input));

  if (hasCode) return ['researcher', 'builder'];

  // If it is only an error message with no code → chatter explains the fix
  return ['chatter'];
}

module.exports = { getRoles };
