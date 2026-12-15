'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const modelRouter = require('../agent/model_router');
const judge = require('../agent/judge');
const actionCritic = require('../agent/action_critic');

function withEnv(values, fn) {
  const previous = {};
  for (const key of Object.keys(values)) {
    previous[key] = process.env[key];
    if (values[key] == null) delete process.env[key];
    else process.env[key] = values[key];
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('model router sends planning and review to the strong configured model', () => {
  withEnv({
    MODEL_DEFAULT: 'strong/model',
    EXELYN_MODEL: null,
    EXELYN_REVIEW_MODEL: null,
    EXELYN_PLAN_MODEL: null,
    EXELYN_JUDGE_MODEL: null,
  }, () => {
    assert.equal(modelRouter.reviewModel(), 'strong/model');
    assert.equal(judge.judgeModel(), 'strong/model');
    assert.equal(modelRouter.planModel({ input: 'refactor arsitektur multi-file' }), 'strong/model');
  });
});

test('explicit review, plan, and build overrides win', () => {
  withEnv({ EXELYN_REVIEW_MODEL: 'review/only', EXELYN_PLAN_MODEL: 'plan/only', EXELYN_BUILD_MODEL: 'build/only' }, () => {
    assert.equal(modelRouter.reviewModel(), 'review/only');
    assert.equal(modelRouter.planModel({ input: 'apa saja' }), 'plan/only');
    assert.equal(modelRouter.buildModel(), 'build/only');
  });
});

test('model router classifies task complexity', () => {
  assert.equal(modelRouter.complexity('hello'), 'low');
  assert.equal(modelRouter.complexity('perbaiki file app.js dan jalankan test'), 'medium');
  assert.equal(modelRouter.complexity('refactor arsitektur multi-file dengan race condition'), 'high');
});

test('action critic blocks destructive commands and unsafe writes', () => {
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'rm -rf /' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'git reset --hard' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'rm -rf .' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'rm -r -f *' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'find . -name "*.js" -delete' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'node index.js' }).ok, true);
  assert.equal(actionCritic.heuristic({}, 'run_command', { command: 'rm -rf node_modules' }).ok, true);
  assert.equal(actionCritic.heuristic({}, 'write_file', { path: '../../etc/passwd', content: 'x' }).ok, false);
  assert.equal(actionCritic.heuristic({}, 'write_file', { path: 'app.js', content: 'module.exports = 1;' }).ok, true);
});

test('action critic can be disabled for an explicit trusted call', async () => {
  const result = await actionCritic.review({}, 'run_command', { command: 'rm -rf /' }, { actionCritic: false });
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});
