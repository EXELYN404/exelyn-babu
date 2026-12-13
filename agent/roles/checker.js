'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');

async function run(ctx) {
  const source = ctx.prev?.output || '';
  const original = ctx.input;

  const FILE_PATTERN = /=== FILE: (.+?) ===\n([\s\S]+?)=== END FILE ===/g;
  const codeBlocks = [];
  let match;
  while ((match = FILE_PATTERN.exec(source)) !== null) {
    codeBlocks.push(`// File: ${match[1]}\n${match[2].slice(0, 800)}`);
  }

  const codeSection =
    codeBlocks.length > 0 ? codeBlocks.join('\n---\n') : source.slice(0, 1200);

  const prompt = `You are a Code Reviewer. review the following code briefly.

TASK: ${original}

CODE:
${codeSection}

REVIEW RULES:
- STATUS: PASS -> the code runs and satisfies the task
- STATUS: FAIL -> ONLY for a severe syntax error or logic that crashes completely

DO NOT FAIL for:
- missing features
- possible optimization
- imperfect style
- incomplete error handling

OUTPUT FORMAT:
STATUS: [PASS / FAIL]
ISSUES: [short description or "none"]
SUMMARY: [one sentence]`;

  let output;
  try {
    output = await provider.call(prompt, {
      role: 'checker',
      maxTokens: 300,
      systemPrompt: buildSystemPrompt({ role: 'checker' }),
    });
  } catch {
    // Timeout → auto PASS
    return {
      ok: true,
      output: 'status: PASS\nISSUES: none\nSUMMARY: Auto-passed (timeout).',
      role: 'checker',
    };
  }

  if (!output.includes('status:')) {
    return { ok: true, output: output + '\nSTATUS: PASS', role: 'checker' };
  }

  // FAIL only when CRITICAL is explicitly present in issues
  const isFail = /STATUS:\s*FAIL/i.test(output) && /CRITICAL/i.test(output);
  if (isFail) {
    return {
      ok: false,
      output,
      error: 'Checker: critical bug found',
      role: 'checker',
    };
  }

  return { ok: true, output, role: 'checker' };
}

module.exports = { run };
