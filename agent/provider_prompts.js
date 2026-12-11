'use strict';

function isNvidia(ctx = {}) {
  const configured = String(process.env.AI_PROVIDER || '').toLowerCase();
  const model = String(ctx.model || process.env.EXELYN_MODEL || process.env.NIM_MODEL || '').toLowerCase();
  return configured === 'nvidia' || model.includes('nemotron') || model.startsWith('nvidia/');
}

function nvidiaToolProtocol(ctx = {}) {
  if (!isNvidia(ctx)) return '';
  return [
    '# NVIDIA NIM / NEMOTRON TOOL PROTOCOL',
    'Use native tool calls. Do not write JSON actions, markdown, or explanations inside tool arguments.',
    'Every argument MUST be one valid JSON object that matches the tool schema. Send every required field; do not empty a field whose value is known.',
    'If a tool returns an argument error, read the schema with tool_describe, fix the JSON, then call the same tool again once.',
    'For independent work, batch several read-only tools in one turn. For writes and commands, respect approval and do not repeat the same action.',
    'Brief reasoning is allowed, but the result must be a tool action or a final answer supported by tool output.',
  ].join('\n');
}

module.exports = { isNvidia, nvidiaToolProtocol };
