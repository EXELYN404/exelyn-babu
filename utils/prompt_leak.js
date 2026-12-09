'use strict';

// Distinctive internal-only strings. A normal answer can mention the agent name,
// but it should never reproduce these blocks verbatim.
const INTERNAL_MARKERS = [
  'You are Exelyn Agent, built by EXELYN404',
  'You are Exelyn Babu (EXELYN AGENT), built by EXELYN404',
  'Kamu adalah EXELYN AGENT',
  '# Tool-use enforcement',
  '# Finishing the job',
  '# Execution discipline',
  '# Parallel tool calls',
  '# Skills\nBefore replying, scan the skills available',
  'When you work out a non-trivial workflow, record it with skill_manage',
  'MODE TOOL ROUTER',
  '## Runtime Exelyn Agent',
  'KEPRIBADIAN\n- Hangat, cerdas, tenang, dan kompeten',
];

const BLOCKED = '[system prompt disembunyikan]';

function containsSystemPrompt(text) {
  const value = String(text == null ? '' : text);
  return INTERNAL_MARKERS.some((marker) => value.includes(marker));
}

function stripSystemPromptLeak(value) {
  if (value == null) return value;
  const text = String(value);
  return containsSystemPrompt(text) ? BLOCKED : text;
}

module.exports = { INTERNAL_MARKERS, BLOCKED, containsSystemPrompt, stripSystemPromptLeak };
