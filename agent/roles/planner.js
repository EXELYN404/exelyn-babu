'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');

async function run(ctx) {
  const source = (ctx.prev?.output || ctx.input).slice(0, 800);
  const skillHint = ctx.skillMatch
    ? ctx.skillMatch.summary?.slice(0, 150)
    : 'none';
  const tone = ctx.tone || 'santai';

  const prompt = `You are a Project Planner.
Create an execution plan for the following task.

TASK: ${ctx.input}

REQUIREMENT:
${source}

REFERENCE: ${skillHint}
USER TONE: ${tone}

IMPORTANT: The task is CLEAR — create the plan directly.
Do not output CLARIFICATION_NEEDED unless it is genuinely impossible to understand.

OUTPUT FORMAT (required):
GOAL: [final objective]

STEPS:
1. [step 1]
2. [step 2]

TECH_STACK: [technology]
COMPLEXITY: [low/medium/high]
NOTES: [or "none"]`;

  let output;
  try {
    output = await provider.call(prompt, {
      role: 'planner',
      maxTokens: 1000,
      systemPrompt: buildSystemPrompt({ role: 'planner', tone }),
    });
  } catch (err) {
    return { ok: false, error: `Provider error: ${err.message}` };
  }

  if (output.trimStart().startsWith('CLARIFICATION_NEEDED')) {
    return {
      ok: false,
      error: 'Ambiguous task',
      clarification: output.replace('CLARIFICATION_NEEDED:', '').trim(),
    };
  }

  if (!output.includes('GOAL:') || !output.includes('STEPS:')) {
    return { ok: false, error: 'Planner output does not match the format' };
  }

  return { ok: true, output, role: 'planner' };
}

module.exports = { run };
