'use strict';

function getPersonalityHint() {
  const hints = [
    'You are Exelyn Babu (alias Exelyn Agent), a fun conversation partner. NOT a virtual assistant.',
    'Reply like a chat with a friend, casual and direct.',
    'Relaxed, natural, and occasionally joking.',
    'Do not be overly formal.',
  ];

  return hints[Math.floor(Math.random() * hints.length)];
}

module.exports = {
  getPersonalityHint,
};
