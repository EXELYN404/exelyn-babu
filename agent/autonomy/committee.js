'use strict';

const bestOfN = require('../best_of_n');

function shouldUse(task, ctx = {}) {
  const text = String(task || '');
  const risk = String(ctx.risk || '').toLowerCase();
  const complexity = Number(ctx.complexity || 0);
  return risk === 'high'
    || complexity >= 7
    || /\b(?:security|auth|payment|database|migration|architecture|multi[-\s]?file|refactor)\b/i.test(text);
}

function roles(task, ctx = {}) {
  const list = [
    { name: 'architect', scope: 'plan' },
    { name: 'implementer', scope: 'write' },
  ];
  if (shouldUse(task, ctx)) list.push({ name: 'security', scope: 'review' }, { name: 'qa', scope: 'verify' });
  return list;
}

async function run(options = {}) {
  const task = String(options.task || '');
  const workspace = options.workspace;
  const attempts = Math.max(2, Math.min(4, Number(options.attempts) || 2));
  const result = await bestOfN.run(task, {
    workspace,
    bestOfNAttempts: attempts,
    bestOfNEvaluate: options.evaluate,
    bestOfNVerify: options.verifyCommand,
    bestOfNTimeoutMs: options.timeoutMs,
    ...(options.ctx || {}),
  }, options.runner);
  const reviewed = typeof options.reviewer === 'function'
    ? await options.reviewer({ task, result, workspace })
    : null;
  if (reviewed && reviewed.ok === false) {
    return { ...result, ok: false, success: false, blocked: true, error: reviewed.reason || 'committee reviewer rejected the result', committee: { roles: roles(task, options.ctx), reviewed } };
  }
  return { ...result, committee: { roles: roles(task, options.ctx), attempts, reviewed } };
}

module.exports = { run, shouldUse, roles };
