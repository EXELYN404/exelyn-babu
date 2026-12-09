'use strict';

const babuSadar = require('../../core/babu_sadar');

function isSelfQuery(input) {
  const q = String(input || '').toLowerCase();
  const explicit =
    /(siapa kamu|siapa lu|kamu siapa|lu siapa|kamu ai apa|lu ai apa|ai apa|tentang (lu|kamu)|diri (lu|kamu)|fitur (lu|kamu)|fitur apa|apa fitur|bisa apa|apa kemampuan|kemampuan (lu|kamu)|kamu bisa apa|lu bisa apa|siapa (si )?babu|siapa exelyn)/i;
  if (explicit.test(q)) return true;
  return /\bexelyn\b/i.test(q) && /(siapa|apa itu|tentang|fitur|kemampuan|bisa apa)/i.test(q);
}

function answerSelfQuery(input) {
  const sadar = babuSadar.answer(input);
  if (sadar) return sadar;
  return null;
}

module.exports = {
  isSelfQuery,
  answerSelfQuery,
};
