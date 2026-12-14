'use strict';

const path = require('path');
const ciDefault = require('../ci_autofix');
const reproDefault = require('../repro');

function enabled() {
  return !/^(0|false|no|off)$/i.test(String(process.env.EXELYN_HYPER_DELIVERY || '1'));
}

function plan(options = {}) {
  const command = String(options.command || options.testCommand || '').trim();
  return {
    version: 1,
    mode: options.apply === true ? 'apply' : 'dry-run',
    command,
    branch: options.branch || '',
    steps: ['detect-ci', 'collect-logs', 'fix', 'verify', 'push', 'wait-ci', 'open-pr'],
    approvals: { push: options.allowPush === true, pr: options.allowPr === true },
    note: 'Push and PR creation require explicit allowPush/allowPr approval.',
  };
}

async function run(options = {}) {
  if (!enabled()) return { ok: false, skipped: true, reason: 'delivery autopilot disabled' };
  const cwd = path.resolve(options.cwd || options.workspace || process.cwd());
  const ci = options.ci || ciDefault;
  if (!ci || typeof ci.status !== 'function' || typeof ci.failedLogs !== 'function') {
    return { ok: false, skipped: true, reason: 'CI adapter with status/failedLogs is required' };
  }
  const basePlan = plan(options);
  let status;
  try {
    status = await ci.status(cwd, { branch: options.branch });
  } catch (error) {
    return { ok: false, status: 'unavailable', error: String(error.message || error), plan: basePlan };
  }
  if (!status?.ok) return { ok: false, status: 'unavailable', error: status?.error || 'CI is unavailable', plan: basePlan };
  if (status.green) return { ok: true, status: 'green', dryRun: true, run: status.run || null, plan: basePlan };

  if (typeof options.fix !== 'function') {
    return { ok: false, skipped: true, status: 'fix-required', reason: 'fix callback is required', run: status.run || null, plan: basePlan };
  }

  let logs;
  try {
    logs = await ci.failedLogs(cwd, status.run);
  } catch (error) {
    return { ok: false, status: 'logs-failed', error: String(error.message || error), run: status.run || null, plan: basePlan };
  }
  const runInfo = logs?.run || status.run || null;
  const prompt = typeof ci.fixPrompt === 'function' ? ci.fixPrompt(runInfo, logs?.text || '') : String(logs?.text || '');
  let fix;
  try {
    fix = await options.fix({ run: runInfo, logs: logs?.text || '', prompt, attempt: 1, repo: status.repo || null, branch: options.branch || '' });
  } catch (error) {
    return { ok: false, status: 'fix-failed', error: String(error.message || error), run: runInfo, plan: basePlan };
  }
  if (fix?.ok === false) {
    return { ok: false, status: 'fix-failed', error: fix.error || 'fix callback failed', run: runInfo, plan: basePlan };
  }

  const apply = options.apply === true;
  if (!apply) {
    return {
      ok: true,
      status: 'planned',
      dryRun: true,
      run: runInfo,
      logs: logs?.text || '',
      fix,
      commit: { ok: true, changed: false, dryRun: true },
      plan: basePlan,
    };
  }
  if (options.allowPush !== true) {
    return { ok: false, status: 'approval-required', reason: 'push requires allowPush=true', run: runInfo, fix, plan: basePlan };
  }
  if (typeof ci.commitAndPush !== 'function') {
    return { ok: false, status: 'push-unavailable', reason: 'CI adapter has no commitAndPush', run: runInfo, fix, plan: basePlan };
  }
  let commit;
  try {
    commit = ci.commitAndPush(cwd, { branch: options.branch, message: options.message });
  } catch (error) {
    return { ok: false, status: 'push-failed', error: String(error.message || error), run: runInfo, fix, plan: basePlan };
  }
  if (commit?.ok === false) return { ok: false, status: 'push-failed', error: commit.error || 'push failed', commit, run: runInfo, fix, plan: basePlan };

  let next = null;
  if (options.wait !== false && typeof ci.waitForRun === 'function') {
    try {
      next = await ci.waitForRun(cwd, {
        branch: options.branch,
        afterRunId: runInfo?.id,
        timeoutMs: options.waitTimeoutMs,
        pollMs: options.pollMs,
      });
    } catch (error) {
      return { ok: false, status: 'wait-failed', error: String(error.message || error), commit, run: runInfo, fix, plan: basePlan };
    }
  }
  const green = next?.conclusion === 'success';
  let pr = null;
  if (green && options.createPr === true) {
    if (options.allowPr !== true) pr = { ok: false, skipped: true, reason: 'PR requires allowPr=true' };
    else if (typeof options.pr?.create !== 'function') pr = { ok: false, skipped: true, reason: 'no PR adapter configured' };
    else {
      try {
        pr = await options.pr.create({
          repo: status.repo || null,
          branch: options.branch,
          base: options.base,
          title: options.title || 'fix: restore green CI',
          body: options.body || 'Automated CI repair verified by the Hyper delivery autopilot.',
        });
      } catch (error) {
        pr = { ok: false, error: String(error.message || error) };
      }
    }
  }
  return {
    ok: green,
    status: green ? 'green' : 'pending',
    dryRun: false,
    run: runInfo,
    fix,
    commit,
    next,
    pr,
    plan: basePlan,
  };
}

async function regression(options = {}) {
  if (!enabled()) return { ok: false, skipped: true, reason: 'delivery autopilot disabled' };
  const command = String(options.command || options.testCommand || '').trim();
  if (!command) return { ok: false, skipped: true, reason: 'command is required' };
  const cwd = path.resolve(options.cwd || options.workspace || process.cwd());
  const repro = options.repro || reproDefault;
  if (!repro || typeof repro.capture !== 'function') return { ok: false, skipped: true, reason: 'repro adapter is required' };
  let bundle;
  try {
    bundle = await repro.capture({ command, cwd, timeout: options.timeout });
  } catch (error) {
    return { ok: false, status: 'capture-failed', error: String(error.message || error) };
  }
  if (!bundle?.failed) return { ok: false, skipped: true, status: 'not-failing', reason: 'command passed; no regression to capture', bundle };
  const testPath = options.testPath || path.join('test', `regression-${Date.now().toString(36)}.test.js`);
  const source = typeof repro.testSource === 'function' ? repro.testSource(bundle, options.label) : '';
  if (options.apply !== true) {
    return { ok: true, dryRun: true, status: 'planned', bundle, testPath, source };
  }
  if (typeof repro.forge !== 'function' || typeof repro.runTest !== 'function') {
    return { ok: false, skipped: true, reason: 'repro adapter needs forge/runTest for apply', bundle };
  }
  const forged = repro.forge(bundle, { cwd, testPath, label: options.label });
  const verification = await repro.runTest(forged.relative, { cwd, timeout: options.timeout });
  return {
    ok: Boolean(bundle.failed && !verification.ok),
    dryRun: false,
    status: verification.ok ? 'not-causal' : 'reproduced',
    bundle,
    test: { file: forged.file, relative: forged.relative },
    verification,
  };
}

function format(result) {
  if (!result) return 'Delivery autopilot unavailable.';
  const lines = [`status  ${result.status || (result.ok ? 'ok' : 'failed')}`];
  if (result.dryRun) lines.push('mode    dry-run');
  if (result.run) lines.push(`run     #${result.run.id || '-'} ${result.run.conclusion || result.run.status || ''}`);
  if (result.commit?.commit) lines.push(`commit  ${String(result.commit.commit).slice(0, 12)}`);
  if (result.pr) lines.push(`pr      ${result.pr.ok ? 'created' : result.pr.reason || result.pr.error || 'skipped'}`);
  if (result.error) lines.push(`error   ${result.error}`);
  return lines.join('\n');
}

module.exports = { enabled, plan, run, regression, format };
