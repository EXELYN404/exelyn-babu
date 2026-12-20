/**
 * roles/architect.js — Design technical architecture (no coding)
 */
'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');

async function run(ctx) {
  // Trim context — keep only the most important parts
  const source = (ctx.prev?.output || ctx.input).slice(0, 800);
  const skillHint = ctx.skillMatch
    ? ctx.skillMatch.summary?.slice(0, 150)
    : 'none';

  const prompt = `You are a senior Software Architect.
Design the technical architecture. Do NOT write code.

TASK: ${ctx.input}

PLAN:
${source}

REFERENCE: ${skillHint}

OUTPUT FORMAT (required):
TECH_STACK:
- Runtime: [...]
- Language: [...]
- Libraries: [...]

FILE_STRUCTURE:
[folder/file structure]

MODULES:
- [module]: [responsibility]

DATA_FLOW:
[short data flow]

RISKS:
- [potential issue or "none"]`;

  let output;
  try {
    output = await provider.call(prompt, {
      maxTokens: 1500,
      systemPrompt: buildSystemPrompt({ role: 'architect' }),
    });
  } catch (err) {
    return { ok: false, error: `provider error: ${err.message}` };
  }

  if (!output.includes('TECH_STACK:') || !output.includes('FILE_STRUCTURE:')) {
    return {
      ok: false,
      error: 'Architect output does not match the format',
      role: 'architect',
    };
  }

  return { ok: true, output, role: 'architect' };
}

module.exports = { run };
