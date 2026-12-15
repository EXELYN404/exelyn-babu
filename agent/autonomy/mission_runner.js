'use strict';

const path = require('path');
const missions = require('./missions');
const guard = require('./guard');
const triggers = require('./triggers');
const reports = require('./reports');

function promptFor(mission, attempt, previous = '') {
  const lines = [
    `[AUTONOMY MISSION ${mission.id}]`,
    `Goal: ${mission.goal}`,
    mission.command ? `Verification command: ${mission.command}` : '',
    mission.context?.failure ? `Previous failure:\n${String(mission.context.failure).slice(0, 4000)}` : '',
    attempt > 1
      ? `Attempt ${attempt}/${mission.maxAttempts}. Do not repeat the previous approach. Change strategy: use different tools, decompose the task, inspect the failing code, and verify the result.`
      : 'Work autonomously until the goal is actually complete. Do not stop at a plan or a promise.',
    previous ? `Previous result:\n${String(previous).slice(0, 3000)}` : '',
    'Before finishing, run the relevant verification and report concrete evidence.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function verdict(result) {
  if (!result) return 'failed';
  if (result.blocked) return 'blocked';
  if (result.success === false) return 'failed';
  if (result.error && !result.output) return 'failed';
  return 'done';
}

async function run(missionInput, options = {}) {
  const mission = typeof missionInput === 'string' ? missions.create({ goal: missionInput, ...options }) : missionInput;
  if (!mission?.id) return { ok: false, error: 'mission is required' };
  const workspace = path.resolve(mission.workspace || options.workspace || process.cwd());
  const policy = guard.evaluate({ ...mission, workspace });
  if (!policy.allowed) {
    missions.update(mission.id, { status: 'parked', error: policy.reasons.join('; ') });
    return { ok: false, status: 'blocked', reason: policy.reasons.join('; '), mission };
  }
  const checkpoint = options.checkpoint === false ? null : guard.checkpoint(workspace, mission.id);
  let result = null;
  let lastError = '';
  const maxAttempts = Math.max(1, Number(options.maxAttempts || mission.maxAttempts) || 3);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    missions.update(mission.id, { status: 'running', attempts: attempt });
    triggers.emit('mission.attempt', { workspace, key: `${mission.id}:${attempt}`, mission: mission.id });
    const prompt = promptFor(mission, attempt, lastError);
    const maxMs = Math.max(30000, Number(options.maxMs) || (guard.settings().maxMinutes * 60 * 1000));
    const deadline = Date.now() + maxMs;
    const ctx = {
      ...(options.ctx || {}),
      workspace,
      autonomyMission: true,
      autonomyMissionId: mission.id,
      autoApprove: options.autoApprove !== false,
      approvalMode: 'auto',
      autoContinue: true,
      autoContinueRounds: Number(options.autoContinueRounds) || 4,
      maxSteps: Number(options.maxSteps) || 32,
      isCancelled: () => Date.now() > deadline,
      onEvent: options.onEvent,
    };
    try {
      const runner = options.run || require('../../orchestrator').run;
      const committee = require('./committee');
      const useCommittee = mission.committee ?? committee.shouldUse(mission.goal, { risk: mission.risk, complexity: mission.context?.complexity });
      const work = useCommittee
        ? committee.run({ task: prompt, workspace, runner, evaluate: options.evaluate, verifyCommand: mission.command, attempts: options.committeeAttempts || 2, ctx })
        : runner(prompt, ctx);
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ success: false, blocked: true, error: 'mission deadline exceeded', steps: [] }), maxMs);
        timer.unref?.();
      });
      try { result = await Promise.race([work, timeout]); } finally { clearTimeout(timer); }
    } catch (error) {
      result = { success: false, blocked: false, error: String(error.message || error), steps: [] };
    }
    const state = verdict(result);
    missions.update(mission.id, {
      lastResult: {
        success: result?.success !== false,
        blocked: Boolean(result?.blocked),
        output: String(result?.output || '').slice(0, 2000),
        error: String(result?.error || '').slice(0, 1200),
        savedFiles: Array.isArray(result?.savedFiles) ? result.savedFiles.slice(0, 50) : [],
      },
      status: state === 'done' ? 'verifying' : 'replanning',
    });
    if (state === 'done') {
      let verified = true;
      if (mission.command) {
        try {
          const sandbox = require('../sandbox');
          const check = await sandbox.run(mission.command, { cwd: workspace, timeout: Number(options.verifyTimeoutMs) || 120000, fullAccess: true });
          verified = check.code === 0;
          if (!verified) lastError = [check.stdout, check.stderr].filter(Boolean).join('\n').slice(-4000);
        } catch (error) {
          verified = false;
          lastError = String(error.message || error);
        }
      }
      if (verified) {
        missions.update(mission.id, { status: 'done', finishedAt: new Date().toISOString() });
        triggers.emit('mission.done', { workspace, key: mission.id, mission: mission.id });
        return { ...result, ok: true, status: 'done', mission: missions.get(mission.id), checkpoint };
      }
      missions.update(mission.id, { status: 'replanning', error: lastError.slice(0, 1200) });
    }
    lastError = String(result?.error || result?.output || lastError || 'mission did not complete').slice(0, 4000);
  }
  const rolled = checkpoint && options.rollback !== false ? guard.rollback(workspace, checkpoint) : null;
  missions.update(mission.id, { status: 'parked', error: lastError.slice(0, 2000), rollback: rolled });
  triggers.emit('mission.parked', { workspace, key: mission.id, mission: mission.id });
  return { ok: false, status: 'parked', error: lastError, mission: missions.get(mission.id), result, checkpoint, rollback: rolled };
}

function reportFor(mission, result) {
  return reports.make({
    feature: 'mission',
    status: result.ok ? 'success' : 'failed',
    summary: result.ok ? `Mission complete: ${String(mission.goal || '').slice(0, 180)}` : `Mission parked: ${String(mission.goal || '').slice(0, 180)}`,
    detail: String(result.error || result.output || '').slice(0, 3000),
    actions: result.ok ? ['mission verified'] : ['mission parked after retries'],
    files: result.savedFiles || [],
    risk: mission.risk || 'low',
    notify: true,
  });
}

module.exports = { run, promptFor, verdict, reportFor };
