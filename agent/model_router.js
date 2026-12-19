'use strict';

const provider = require('../provider/router');

const COMPLEX = /\b(arsitektur|architecture|refactor|migrasi|migration|multi[- ]file|debug|root cause|security|keamanan|benchmark|plan|rencana|desain sistem|distributed|concurrency|race condition|performance|optimasi)\b/i;

function configured(...names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return value;
  }
  return '';
}

function strongDefault() {
  return configured('MODEL_DEFAULT', 'EXELYN_MODEL') || provider.getModel('default');
}

function complexity(input = '') {
  const text = String(input || '');
  if (COMPLEX.test(text) || text.length > 1200) return 'high';
  if (text.length > 320 || /\b(file|repo|test|api|function|fungsi|komponen|endpoint)\b/i.test(text)) return 'medium';
  return 'low';
}

function planModel(ctx = {}) {
  return ctx.planModel
    || configured('EXELYN_PLAN_MODEL', 'EXELYN_PLANNER_MODEL', 'MODEL_PLANNER')
    || (complexity(ctx.input || ctx.task || '') === 'high' ? strongDefault() : provider.getModel('planner'));
}

function buildModel(ctx = {}) {
  return ctx.buildModel
    || configured('EXELYN_BUILD_MODEL', 'EXELYN_BUILDER_MODEL', 'MODEL_BUILDER')
    || configured('EXELYN_MODEL')
    || provider.getModel('builder');
}

function reviewModel(ctx = {}) {
  return ctx.reviewModel
    || configured('EXELYN_REVIEW_MODEL', 'EXELYN_JUDGE_MODEL', 'EXELYN_CRITIC_MODEL', 'MODEL_CHECKER')
    || strongDefault();
}

function route(input, ctx = {}) {
  return {
    complexity: complexity(input),
    plan: planModel({ ...ctx, input }),
    build: buildModel(ctx),
    review: reviewModel(ctx),
  };
}

module.exports = { complexity, planModel, buildModel, reviewModel, route, strongDefault };
