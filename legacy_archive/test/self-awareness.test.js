'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isSelfQuery, answerSelfQuery } = require('../agent/chatter/self_awareness');

test('detects identity questions without hijacking normal tasks', () => {
  assert.equal(isSelfQuery('siapa kamu?'), true);
  assert.equal(isSelfQuery('exelyn bisa apa?'), true);
  assert.equal(isSelfQuery('exelyn bikin script scraping'), false);
  assert.equal(isSelfQuery('ingat memory tadi'), false);
  assert.equal(isSelfQuery('crew'), false);
  assert.equal(isSelfQuery('agent'), false);
  assert.equal(isSelfQuery('siapa exelyn agent'), true);
  assert.equal(isSelfQuery('caritahu di browser fitur agent pada umumnya lalu terapkan ke axo agent'), false);
  assert.equal(isSelfQuery('terapkan fitur dan kemampuan agent ke axo agent'), false);
});

test('answers identity with Exelyn Agent persona', () => {
  assert.match(answerSelfQuery('siapa kamu'), /Exelyn Agent/);
  assert.match(answerSelfQuery('kamu ai apa'), /Exelyn Agent/);
  assert.match(answerSelfQuery('siapa kamu'), /EXELYN404/);
});
