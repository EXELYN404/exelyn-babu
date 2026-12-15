'use strict';
const { debugEnabled } = require('../utils/debug');

const logger = require('../utils/logger');
const classifier = require('../utils/classifier');
const state = require('../utils/state');
const validator = require('../utils/validator');
const stop = require('../utils/stop');
const continuation = require('../utils/continuation');
const memory = require('../utils/memory_engine');
const decider = require('./roles/decider');

const MAX_STEP = 10;
const MAX_RETRY = 2;
const DECIDER_CONFIDENCE_THRESHOLD = 0.75;

async function run(input, ctx = {}) {
  logger.track('requests');
  logger.info(`[request] "${input.slice(0, 60)}"`);

  stop.init();
  memory.updateUserProfile(input);
  const memData = memory.loadMemory();
  const relevant = memory.retrieveRelevant(input, 5, ctx.workspace);
  const profile = memData.profile;
  const skill = memory.findSkill(input);

  // ── STEP 1: Classifier ─────────────────────────────────
  const classifierResult = classifier.classify(input);
  log(`[classifier] ${classifierResult}`);

  // ── STEP 2: Decider ────────────────────────────────────
  const recentHistory = memory.shortTermFor(ctx.workspace, 3)
    .map((m) => `user: ${m.input}\nexelyn: ${m.output?.slice(0, 100)}`)
    .join('\n');

  let finalIntent = classifierResult;
  let shouldBrowse = false;
  const FORCED_INTENTS = ['chat', 'build', 'fix', 'research', 'automation'];
  const forcedIntent = FORCED_INTENTS.includes(ctx.forceIntent) ? ctx.forceIntent : null;

  if (forcedIntent) {
    finalIntent = forcedIntent;
    log(`[intent] forced=${forcedIntent}`);
  } else {
    try {
      const decision = await decider.decide(
        input,
        recentHistory,
        classifierResult
      );
      log(
        `[decider] intent=${decision.intent} browse=${decision.should_browse} conf=${decision.confidence}`
      );

      if (decision.confidence >= DECIDER_CONFIDENCE_THRESHOLD) {
        finalIntent = decision.intent;
        shouldBrowse = decision.should_browse;
      }
    } catch (err) {
      log(`[decider] error: ${err.message}, fallback to classifier`);
      finalIntent = classifierResult;
    }
  }

  log(`[intent] final=${finalIntent} | browse=${shouldBrowse}`);

  // ── STEP 3: Route ──────────────────────────────────────
  if (finalIntent === 'chat') {
    const chatter = require('./roles/chatter');
    let result;
    try {
      result = await chatter.run({
        input,
        tone: profile.tone,
        memoryRelevant: relevant,
        shouldBrowse,
        stream: ctx.stream,
        onToken: ctx.onToken,
        mode: ctx.mode || 'chat',
      });
    } catch {
      result = { ok: true, output: 'ada that can gue bantu? 😄' };
    }
    memory.saveShortTerm(input, result.output, ctx.workspace);
    return { success: true, output: result.output, steps: [], error: null };
  }

  // ── STEP 4: Pipeline (for non-chat tasks) ──────────────
  const task = state.init(input);
  task.type = finalIntent;
  state.save(task);

  let pipeline;
  try {
    pipeline = require(`./pipeline/${finalIntent}`);
  } catch {
    const chatter = require('./roles/chatter');
    const result = await chatter.run({
      input,
      tone: profile.tone,
      memoryRelevant: relevant,
    });
    memory.saveShortTerm(input, result.output, ctx.workspace);
    return { success: true, output: result.output, steps: [], error: null };
  }

  const roles = pipeline.getRoles().filter((roleName) => {
    try {
      return typeof require(`./roles/${roleName}`).run === 'function';
    } catch {
      return false;
    }
  });

  if (!roles.length) return fail(task, 'all role not available.');

  log(`Pipeline: ${roles.join(' → ')}`);

  const stepLog = [];
  let context = {
    input,
    history: ctx.history || [],
    memoryRelevant: relevant,
    skillMatch: skill,
    tone: profile.tone,
    profile,
    shouldBrowse,
  };
  let stepCount = 0;

  for (const roleName of roles) {
    if (stop.shouldStop(stepCount, MAX_STEP))
      return fail(task, 'Max step tercapai.', stepLog);

    let roleResult = null;
    let attempt = 0;

    while (attempt <= MAX_RETRY) {
      attempt++;
      stepCount++;
      log(`[${stepCount}] ${roleName} (attempt ${attempt})`);

      if (ctx.onStep) ctx.onStep({ role: roleName, phase: 'start', attempt });

      try {
        roleResult = await require(`./roles/${roleName}`).run(
          context,
          task
        );
      } catch (err) {
        roleResult = { ok: false, error: err.message };
      }

      const valid = validator.validate(roleResult, roleName);
      if (ctx.onStep)
        ctx.onStep({
          role: roleName,
          phase: 'done',
          attempt,
          ok: valid.ok,
          summary: valid.summary,
        });
      stepLog.push({
        role: roleName,
        ok: valid.ok,
        summary: valid.summary,
        attempt,
        savedFiles: roleResult?.savedFiles || [],
      });

      if (valid.ok) break;
      if (attempt > MAX_RETRY) {
        return {
          success: false,
          error: `Role "${roleName}" failed: ${valid.reason}`,
          steps: stepLog,
          output: null,
        };
      }
      log(`  retry ${attempt}/${MAX_RETRY}: ${valid.reason}`);
    }

    context.prev = roleResult;
    task.lastRole = roleName;
    task.lastOutput = roleResult.output || '';
    state.save(task);
  }

  const finalOutput = continuation.process(task.lastOutput || '');
  task.status = 'done';
  state.save(task);

  memory.saveShortTerm(input, finalOutput, ctx.workspace);
  memory.saveSkill(task, { steps: stepLog, output: finalOutput });
  memory.saveLongTerm({
    type: finalIntent,
    content: finalOutput.slice(0, 1000),
    tags: [finalIntent, ...input.split(' ').slice(0, 3)],
    source: 'agent',
  });

  const savedFiles = stepLog
    .filter((s) => s.role === 'builder')
    .flatMap((s) => s.savedFiles || []);
  return {
    success: true,
    output: finalOutput,
    steps: stepLog,
    savedFiles,
    error: null,
  };
}

function fail(task, error, steps = []) {
  if (task) {
    task.status = 'failed';
    state.save(task);
  }
  log(`FAIL: ${error}`);
  return { success: false, error, steps, output: null };
}

function log(msg) {
  if (debugEnabled() || process.env.VERBOSE)
    console.log(`[orchestrator] ${msg}`);
}

module.exports = { run };
