'use strict';

function isGibberish(input) {
  const pattern = /(.)\1{15,}|[^a-z0-9\s\-_,.!?]{8,}/i;

  return (
    pattern.test(input) ||
    (input.length > 100 &&
      input.replace(/[a-z0-9\s]/gi, '').length > input.length * 0.5)
  );
}

function randomResponse() {
  const responses = [
    'waduh, keyboard lo more nari-nari ya? 😂',
    'gue bingung bacanya, try ulangin deh',
    'that earlier kucing lo that injek keyboard ya?',
    'maaf, gue ga ngerti language alien 🙃',
    'keyboard stroke detected, try more bos!',
  ];

  return responses[Math.floor(Math.random() * responses.length)];
}

module.exports = {
  isGibberish,
  randomResponse,
};
