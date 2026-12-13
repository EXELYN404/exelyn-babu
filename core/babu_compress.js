'use strict';

// ─── Prompt Compressor ───────────────────────────────────────
// Reduce tokens by:
// 1. Auto-summarizing long history
// 2. Removing non-essential words
// 3. Limiting context to the most relevant parts

const STOPWORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'dengan',
  'adalah',
  'ini',
  'itu',
  'ada',
  'pada',
  'tidak',
  'bisa',
  'akan',
  'sudah',
  'the',
  'is',
  'are',
  'was',
  'a',
  'an',
  'of',
  'to',
  'in',
  'it',
]);

function compress(input, maxChars = 200) {
  if (input.length <= maxChars) return input;

  // 1. Drop non-essential sentences
  const sentences = input.split(/[.!?]+/).filter((s) => s.trim().length > 5);

  // 2. Keep the most informative sentences (those with keywords)
  const keywords = [
    'error',
    'bug',
    'fix',
    'buat',
    'bikin',
    'script',
    'kode',
    'memory',
    'sqlite',
    'upgrade',
    'test',
  ];
  const scored = sentences.map((s) => ({
    text: s.trim(),
    score:
      keywords.filter((k) => s.toLowerCase().includes(k)).length * 2 +
      s.length / 50,
  }));

  // 3. Sort and take the top sentences
  const top = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => s.text)
    .join('. ');

  // 4. Trim again if it is still too long
  if (top.length > maxChars) {
    // Remove stopwords
    const words = top
      .split(/\s+/)
      .filter((w) => !STOPWORDS.has(w.toLowerCase()));
    return words.slice(0, Math.floor(maxChars / 5)).join(' ') + '...';
  }

  return top;
}

function compressHistory(history, maxChars = 150) {
  if (!history || !history.length) return '';
  if (history.length <= 3) return history.join('\n').slice(0, maxChars);

  // Keep the last message plus the most relevant older message
  const last = history[history.length - 1];
  const rest = history.slice(0, -1);

  let mostRelevant = rest[rest.length - 1]; // default: newest
  const keywords = [
    'error',
    'bug',
    'test',
    'buat',
    'bikin',
    'tanya',
    'tadi',
    'sebelum',
  ];
  for (const msg of rest) {
    if (keywords.some((k) => msg.toLowerCase().includes(k))) {
      mostRelevant = msg;
      break;
    }
  }

  return compress(`${mostRelevant}. ${last}`, maxChars);
}

module.exports = { compress, compressHistory };
