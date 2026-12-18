'use strict';

const path = require('path');
const logger = require('./utils/logger');
const memory = require('./utils/memory_engine');
const stop = require('./utils/stop');
const modernLoop = require('./agent/modern_loop');
const legacy = require('./agent/legacy_orchestrator');
const projects = require('./utils/projects');
const workingMemory = require('./utils/working_memory');

const TRANSIENT_AGENT_ERROR = /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|overloaded|rate.?limit|429|50[234]|respons stream kosong|response kosong|empty response/i;

function isTransientAgentError(error) {
  return TRANSIENT_AGENT_ERROR.test(String(error?.message || error || ''));
}

const HEAVY_DESIGN = /\b(redesign|desain\s+ulang|anti[.\s-]?slop|distinctive|editorial|restyle|polish\s+(?:ui|tampilan)|rombak\s+(?:ui|tampilan))\b/i;

function heavyModelFor(input, ctx = {}) {
  if (ctx.model || typeof ctx.callModel === 'function') return null;
  // An explicitly pinned model (EXELYN_MODEL / MODEL_AGENT) outranks the
  // heavy-design override, otherwise the pin never reaches the agent loop.
  if (String(process.env.EXELYN_MODEL || '').trim()) return null;
  if (/^(off|0|false|no)$/i.test(String(process.env.EXELYN_HEAVY_MODEL || '').trim())) return null;
  if (!HEAVY_DESIGN.test(String(input || ''))) return null;
  if (String(process.env.AI_PROVIDER || '').toLowerCase() !== 'nvidia') return null;
  return process.env.EXELYN_HEAVY_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
}

function nextRecoveryModel(ctx = {}) {
  if (typeof ctx.callModel === 'function') return ctx.model;
  try {
    const router = require('./provider/router');
    return router.nextModel(ctx.model || router.getModel('default'), {
      provider: router.currentProvider(),
    }) || ctx.model;
  } catch {
    return ctx.model;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runLoop(input, ctx = {}, label = 'initial') {
  const bestOfN = Math.max(1, Math.min(4, Number(process.env.EXELYN_BEST_OF_N) || 1));
  if (!ctx.isSubagent && !ctx._bestOfN && !ctx.callModel && bestOfN > 1) {
    return require('./agent/best_of_n').run(input, ctx, modernLoop.run);
  }
  const attempts = ctx.autoContinue === false ? 1 : Math.max(1, Math.min(4, Number(ctx.loopRetries) || 3));
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await modernLoop.run(input, ctx);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientAgentError(error)) throw error;
      if (ctx.onEvent) {
        ctx.onEvent({
          type: 'guardrail',
          kind: 'transient_error',
          message: `Temporary error in ${label}; retrying (${attempt}/${attempts}).`,
          error: String(error.message || error).slice(0, 500),
        });
      }
      await delay(250 * attempt);
      ctx = { ...ctx, model: nextRecoveryModel(ctx) };
    }
  }
  throw lastError;
}

async function run(input, ctx = {}) {
  const tradingRequested = ctx.tradingMode === true
    || (ctx.tradingMode == null && /^(1|true|yes|on)$/i.test(String(process.env.ENABLE_TRADING_AGENT || '')));
  if (tradingRequested) {
    const extension = require('./extensions/trading_agent');
    extension.load();
    const trading = extension.mode;
    ctx = {
      ...ctx,
      tradingMode: true,
      profile: ctx.profile || 'trading',
      toolsets: Array.isArray(ctx.toolsets) ? ctx.toolsets : trading.toolsetsFor({ ...ctx, tradingMode: true }),
    };
  } else {
    ctx = {
      ...ctx,
      tradingMode: false,
      toolsets: Array.isArray(ctx.toolsets)
        ? ctx.toolsets.filter((name) => name !== 'trading')
        : require('./agent/toolsets').enabled(ctx).filter((name) => name !== 'trading'),
    };
  }
  logger.track('requests');
  logger.info(`[request] "${String(input).slice(0, 60)}"`);
  stop.init();
  memory.updateUserProfile(input);

  const mem = memory.loadMemory();
  const requestedProject = ctx.project || (process.env.EXELYN_PROJECT ? projects.get(process.env.EXELYN_PROJECT) : null);
  const workspace = ctx.workspace ? path.resolve(ctx.workspace) : projects.primary(requestedProject || projects.active());
  // EX-Graph: load the saved index now and refresh it in a detached worker, so
  // the turn never waits for indexing and the graph tools stay instant.
  try {
    const exGraph = require('./agent/ex_graph').bootstrap(workspace);
    if (exGraph) ctx.exGraph = exGraph;
  } catch {}
  const relevant = memory.retrieveRelevant(input, 5, workspace);
  const history = Array.isArray(ctx.history)
    ? ctx.history
    : memory.shortTermFor(workspace, 8)
        .flatMap((item) => [
          { role: 'user', content: item.input || '' },
          { role: 'assistant', content: item.output || '' },
        ]);

  try {
    const project = requestedProject || (ctx.workspace
      ? { id: 'session', name: 'Session', folders: [{ name: 'root', path: workspace }] }
      : projects.active());
    const costRoute = require('./agent/cost_router').choose(input, {
      provider: process.env.AI_PROVIDER,
      role: ctx.role || 'default',
      model: ctx.model,
    });
    // A model pinned through provider settings (EXELYN_MODEL) must win over cost routing.
    const pinnedModel = String(process.env.EXELYN_MODEL || '').trim();
    if (costRoute.enabled && !ctx.model && !pinnedModel) ctx.model = costRoute.model;
    const heavyModel = heavyModelFor(input, ctx);
    if (heavyModel) {
      ctx.model = heavyModel;
      if (ctx.onEvent) ctx.onEvent({ type: 'model_route', message: `Heavy design task routed to ${heavyModel}.`, model: heavyModel });
    }
    let ambientContext = '';
    let ambientStatus = null;
    if (ctx.ambient !== false && !process.env.NODE_TEST_CONTEXT) {
      try {
        const ambient = require('./core/ambient_engine');
        if (ambient.enabled()) {
          ambientStatus = await ambient.ensure({ workspace, waitMs: Number(process.env.EXELYN_AMBIENT_WAIT_MS) || 1200 });
          const injected = ambient.context(input, { workspace });
          if (injected && injected.available) ambientContext = injected.text;
        }
      } catch (error) {
        logger.info(`[ambient] ${String(error.message || error).slice(0, 200)}`);
      }
    }
    const priorWorking = ctx.workingMemory || workingMemory.load(workspace);
    const working = workingMemory.derive(ctx.sessionMessages || history, input, priorWorking);
    const dynamicPlan = ctx.dynamicPlan === true || (ctx.dynamicPlan !== false && typeof ctx.callModel !== 'function');
    let responseSchema = ctx.responseSchema ?? ctx.response_schema ?? null;
    if (typeof responseSchema === 'string') {
      try { responseSchema = JSON.parse(responseSchema); } catch { responseSchema = null; }
    }
    const validateStructured = (value) => {
      if (!responseSchema || !value || value.success === false || value.blocked) return value;
      const structured = require('./agent/structured_output');
      const checked = structured.coerce(value.output, responseSchema);
      if (checked.ok) {
        value.structured = { ok: true, value: checked.value };
        value.output = JSON.stringify(checked.value);
        return value;
      }
      value.structured = { ok: false, errors: checked.errors };
      value.success = false;
      value.blocked = true;
      value.retryable = true;
      value.error = `Structured output does not match the response schema: ${structured.formatErrors(checked.errors)}`;
      return value;
    };
    const quick = require('./agent/quick_mesh');
    if (quick.handles(input, ctx)) {
      try {
        const fast = await quick.run(input, { ...ctx, workspace });
        if (fast && fast.handled) {
          return {
            success: fast.ok !== false,
            output: fast.output,
            steps: [],
            observations: [],
            savedFiles: fast.files || [],
            usage: { modelCalls: fast.modelCalls },
          };
        }
      } catch (error) {
        if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'quick_mesh', message: `Fast 3D path failed, falling back to the agent loop: ${error.message}` });
      }
    }

    let result = validateStructured(await runLoop(input, {
      ...ctx,
      history,
      memoryRelevant: relevant,
      tone: mem.profile?.tone || 'santai',
      project,
      workspace,
      workingMemory: working,
      ambientContext,
      ambientStatus,
      autoSkills: ctx.autoSkills === true || process.env.EXELYN_AUTO_SKILLS === '1',
      dynamicPlan,
      costRoute,
    }, 'turn utama'));

    const configuredAutoRounds = ctx.autoContinueRounds ?? process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
    const autoRounds = Number.isFinite(Number(configuredAutoRounds)) ? Math.max(0, Number(configuredAutoRounds)) : Infinity;
    let lastProgressKey = '';
    let stagnantRounds = 0;
    const progressKey = (value) => JSON.stringify({
      // Do not use the cumulative step count: it grows on every recovery round
      // even when the agent repeats the same blocked work.
      steps: Array.isArray(value?.steps)
        ? value.steps.slice(-1).map((item) => [item?.role, item?.status, String(item?.summary || '').slice(0, 160)])
        : [],
      observations: Array.isArray(value?.observations) ? value.observations.slice(-3).map((item) => [item?.tool, String(item?.result || '').slice(0, 240)]) : [],
      files: Array.isArray(value?.savedFiles) ? value.savedFiles : [],
      output: String(value?.output || '').slice(0, 300),
    });
    for (let round = 1; result?.blocked && result.retryable !== false && round <= autoRounds; round++) {
      if (ctx.autoContinue === false || (typeof ctx.isCancelled === 'function' && ctx.isCancelled())) break;
      const key = progressKey(result);
      if (key === lastProgressKey) stagnantRounds += 1;
      else {
        stagnantRounds = 0;
        lastProgressKey = key;
      }
      if (stagnantRounds >= 2) {
        if (ctx.onEvent) {
          ctx.onEvent({
            type: 'guardrail',
            kind: 'stagnation',
            message: 'No new progress for several rounds; stopping to avoid repeating the same blocker.',
          });
        }
        break;
      }
      if (ctx.onEvent) {
        const roundLabel = Number.isFinite(autoRounds) ? autoRounds : '∞';
        ctx.onEvent({
          type: 'guardrail',
          kind: 'auto_continue',
          message: `Task is not final; continuing automatically (round ${round}/${roundLabel}).`,
        });
      }
      const previous = {
        role: 'assistant',
        content: [
          `[RECOVERY ROUND ${round}/${Number.isFinite(autoRounds) ? autoRounds : '∞'}] [STATUS TURN SEBELUMNYA — LANJUTKAN, JANGAN ULANG]`,
          `The previous approach did not complete the task: ${String(result.error || 'blocker').slice(0, 1200)}`,
          'Do not repeat the same tool or arguments. Choose another approach or model, then continue until the task is truly complete.',
          String(result.output || '').slice(0, 4000),
        ].join('\n'),
      };
      const nextHistory = [...history, previous];
      const recoveryModel = typeof ctx.callModel === 'function'
        ? ctx.model
        : require('./provider/router').nextModel(ctx.model || require('./provider/router').getModel('default'), {
          provider: require('./provider/router').currentProvider(),
        });
      result = validateStructured(await runLoop(input, {
        ...ctx,
        model: recoveryModel || ctx.model,
        recoveryRound: round,
        history: nextHistory,
        sessionMessages: [...(Array.isArray(ctx.sessionMessages) ? ctx.sessionMessages : []), previous],
        memoryRelevant: relevant,
        tone: mem.profile?.tone || 'santai',
        project,
        workspace,
        workingMemory: result.workingMemory || working,
        ambientContext: result.ambientContext || ambientContext,
        ambientStatus: result.ambientStatus || ambientStatus,
        dynamicPlan,
        taskContract: result.taskContract || ctx.taskContract,
        createdFiles: result.createdFiles || ctx.createdFiles,
        creationMode: result.creationMode ?? ctx.creationMode,
        creationTarget: result.creationTarget || ctx.creationTarget,
        autoSkills: ctx.autoSkills === true || process.env.EXELYN_AUTO_SKILLS === '1',
        costRoute,
      }, `recovery ${round}`));
    }

    if (ctx.goalActive && result?.success) {
      const goals = require('./agent/goals');
      const goal = goals.load(ctx.sessionId);
      if (goal && goal.status === 'active') {
        goal.turnsUsed += 1;
        goals.save(goal);
        const gates = await goals.runGates(goal, ctx);
        const verdict = gates.ok
          ? await goals.judge(goal, result, ctx)
          : { verdict: 'continue', reason: 'quality gate failed', next: gates.results.map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.command}\n${item.output || item.error || ''}`).join('\n\n') };
        goal.lastVerdict = verdict;
        goals.save(goal);
        if (verdict.verdict === 'done' && gates.ok) {
          goal.status = 'done';
          goals.save(goal);
        } else if (verdict.verdict === 'blocked') {
          goal.status = 'blocked';
          goals.save(goal);
        } else if (verdict.verdict === 'wait') {
          goal.status = 'waiting';
          goals.save(goal);
        } else if (goal.turnsUsed < goal.maxTurns && (Number(ctx.goalRound) || 0) < 20) {
          if (ctx.onEvent) ctx.onEvent({ type: 'goal_continue', round: goal.turnsUsed, reason: verdict.reason, next: verdict.next });
          const previous = { role: 'assistant', content: `[PREVIOUS GOAL TURN — DO NOT REPEAT]\n${String(result.output || '').slice(0, 4000)}` };
          result = await run(
            `Continue toward the standing goal. Do not repeat completed work.\n\nGoal: ${goal.text}\n\nJudge feedback: ${verdict.reason}\nNext: ${verdict.next || 'Take the next concrete step and verify it.'}`,
            {
              ...ctx,
              goalActive: true,
              goalRound: (Number(ctx.goalRound) || 0) + 1,
              autoContinue: false,
              history: [...history, previous],
              sessionMessages: [...(Array.isArray(ctx.sessionMessages) ? ctx.sessionMessages : []), previous],
            }
          );
        } else {
          goal.status = 'paused';
          goals.save(goal);
        }
      }
    }

    if (result?.workingMemory) workingMemory.save(result.workingMemory, workspace);
    if (!ctx.isSubagent) {
      try { require('./agent/curator').touch(); } catch {}
      try { require('./agent/background_review').schedule({ input, result, ctx }); } catch {}
      try { require('./agent/autonomy/kernel').observeTurn(input, result, { ...ctx, workspace }); } catch {}
    }
    return result;
  } catch (err) {
    logger.error?.(`[agent] ${err.message}`);
    return {
      success: false,
      output: null,
      steps: [],
      error: `Agent error: ${err.message}`,
    };
  }
}

module.exports = { run, runLoop, runLegacy: legacy.run, heavyModelFor };
