'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');

// Keywords that indicate the intent is clear — skip clarification
const CLEAR_INTENT_PATTERNS = [
  /\b(bot\s+telegram|telegram\s+bot)\b/i,
  /\b(web\s+scraper|scraping)\b/i,
  /\b(rename\s+file|batch\s+rename)\b/i,
  /\b(todo\s+app|todo\s+list)\b/i,
  /\b(rest\s+api|graphql\s+api)\b/i,
  /\b(discord\s+bot)\b/i,
  /\b(chat\s+bot|chatbot)\b/i,
  /\b(cli\s+tool|command.line)\b/i,
  /\b(crud\s+app)\b/i,
  /\b(login\s+system|auth\s+system)\b/i,
];

function isIntentClear(input) {
  return CLEAR_INTENT_PATTERNS.some((r) => r.test(input));
}

async function run(ctx) {
  const tone = ctx.tone || 'santai';
  const clear = isIntentClear(ctx.input);

  const prompt = `You are a Requirements Analyst for a software project.
Analyze the user input and produce clear requirements.

INPUT: ${ctx.input}
USER TONE: ${tone}

${
  clear
    ? `IMPORTANT: The user intent is CLEAR.
Create requirements directly without asking for clarification.
Use reasonable default assumptions.`
    : `If the input is CLEAR -> create requirements directly.
If AMBIGUOUS -> output: CLARIFICATION_NEEDED: [short question]
Ambiguous means it cannot be built at all without additional information.
Do not be a perfectionist — if you can assume it, assume it.`
}

FORMAT (when clear):
GOAL:
[primary objective]

FUNCTIONAL_REQUIREMENTS:
- FR1: [requirement 1]
- FR2: [requirement 2]

ASSUMPTIONS:
- [default assumptions used]

OUT_OF_SCOPE:
- [not being built, or "none"]`;

  let output;
  try {
    output = await provider.call(prompt, {
      maxTokens: 600,
      systemPrompt: buildSystemPrompt({ role: 'requirement', tone }),
    });
  } catch (err) {
    return { ok: false, error: `provider error: ${err.message}` };
  }

  if (output.trimStart().startsWith('CLARIFICATION_NEEDED')) {
    return {
      ok: false,
      error: 'Task needs clarification',
      clarification: output.replace('CLARIFICATION_NEEDED:', '').trim(),
      role: 'requirement',
    };
  }

  if (
    !output.includes('goal:') ||
    !output.includes('FUNCTIONAL_REQUIREMENTS:')
  ) {
    return {
      ok: false,
      error: 'Requirement output does not match the format',
      role: 'requirement',
    };
  }

  return { ok: true, output, role: 'requirement' };
}

module.exports = { run };
