/**
 * utils/continuation.js — Anti output kepotong
 * Check whether output looks truncated and add a marker if so
 */

'use strict';

// Signals that output is complete
const COMPLETE_ENDINGS = ['.', '!', '?', '```', '---', 'none', 'n/a', ']', ')'];

const INCOMPLETE_SIGNALS = [
  // Kalimat terpotong di tengah
  /\w{3,}$/, // ends with a word and no punctuation
  /,$/, // diakhiri koma
  /\band\s*$/i, // diakhiri "and"
  /\bdan\s*$/i, // diakhiri "and"
  /\bthe\s*$/i,
  /\byaitu\s*$/i,
];

function isComplete(text) {
  const trimmed = text.trimEnd();
  const tail = trimmed.slice(-20).toLowerCase();

  // Check for a valid ending
  for (const ending of COMPLETE_ENDINGS) {
    if (tail.endsWith(ending)) return true;
  }

  // Check for incomplete signals
  for (const signal of INCOMPLETE_SIGNALS) {
    if (signal.test(trimmed)) return false;
  }

  return true;
}

function process(text) {
  if (!text || text.trim().length === 0) return text;

  const trimmed = text.trimEnd();

  if (!isComplete(trimmed)) {
    return (
      trimmed +
      '\n\n[⚠️ output may terpotong. Ketik "continue" for melanjutkan.]'
    );
  }

  return trimmed;
}

module.exports = { process, isComplete };
