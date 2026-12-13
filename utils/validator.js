'use strict';

const HALLUCINATION_SIGNALS = [
  'as an ai',
  'as a language model',
  'i cannot',
  'i am not able',
  'i am unable',
  'i do not have access',
  'sorry, i cannot',
];

const MIN_LENGTH = {
  planner: 50,
  builder: 100,
  requirement: 30,
  architect: 50,
  checker: 30,
  researcher: 50,
  verifier: 30,
  summarizer: 30,
  chatter: 1, // chat may be short
  default: 20,
};

function validate(result, roleName) {
  if (!result) {
    return {
      ok: false,
      reason: 'Role returned no result',
      summary: 'null result',
    };
  }

  if (result.ok === false) {
    return {
      ok: false,
      reason: result.error || 'Role returned ok:false',
      clarification: result.clarification || null,
      summary: result.error || 'failed',
    };
  }

  if (!result.output || typeof result.output !== 'string') {
    return {
      ok: false,
      reason: 'output none or bukan string',
      summary: 'no output',
    };
  }

  // Bypass strict validation for chatter
  if (roleName === 'chatter') {
    return { ok: true, summary: 'chat response' };
  }

  const text = result.output.trim();

  const minLen = MIN_LENGTH[roleName] || MIN_LENGTH.default;
  if (text.length < minLen) {
    return {
      ok: false,
      reason: `output terlalu short (${text.length} < ${minLen} karakter)`,
      summary: 'too short',
    };
  }

  const lower = text.toLowerCase();
  for (const signal of HALLUCINATION_SIGNALS) {
    if (lower.includes(signal)) {
      return {
        ok: false,
        reason: `Terdeteksi sinyal halusinasi: "${signal}"`,
        summary: 'hallucination',
      };
    }
  }

  if (
    roleName === 'planner' &&
    (!text.includes('goal:') || !text.includes('STEPS:'))
  ) {
    return {
      ok: false,
      reason: 'Planner missing goal/STEPS',
      summary: 'invalid format',
    };
  }

  if (
    roleName === 'builder' &&
    !text.includes('=== FILE:') &&
    !text.includes('```')
  ) {
    return {
      ok: false,
      reason: 'Builder output none code',
      summary: 'no code',
    };
  }

  return { ok: true, summary: text.slice(0, 60).replace(/\n/g, ' ') + '...' };
}

module.exports = { validate };
