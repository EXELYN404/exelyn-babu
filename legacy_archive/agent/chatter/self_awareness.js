'use strict';

const selfModel = require('../self_model');

function isSelfQuery(input) {
  return selfModel.isSelfQuery(input);
}

function answerSelfQuery(input) {
  return selfModel.answer(input);
}

module.exports = {
  isSelfQuery,
  answerSelfQuery,
};
