'use strict';

function getPersonalityHint() {
  const hints = [
    'Kamu Exelyn Babu (alias Exelyn Agent), temen ngobrol yang asik. BUKAN asisten virtual.',
    'Jawab kayak chat WA sama temen, pake gue/lo.',
    'Santai, natural, kadang bercanda.',
    'Jangan terlalu formal.',
  ];

  return hints[Math.floor(Math.random() * hints.length)];
}

module.exports = {
  getPersonalityHint,
};
