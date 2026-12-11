'use strict';

const path = require('path');
const logger = require('./utils/logger');
const memory = require('./utils/memory_engine');
const stop = require('./utils/stop');
const modernLoop = require('./agent/modern_loop');
const legacy = require('./agent/legacy_orchestrator');
const projects = require('./utils/projects');
const workingMemory = require('./utils/working_memory');

async function run(input, ctx = {}) {
  logger.track('requests');
  logger.info(`[request] "${String(input).slice(0, 60)}"`);
  stop.init();
  memory.updateUserProfile(input);

  const mem = memory.loadMemory();
  const relevant = memory.retrieveRelevant(input);
  const history = Array.isArray(ctx.history) && ctx.history.length
    ? ctx.history
    : mem.short
        .slice(-8)
        .flatMap((item) => [
          { role: 'user', content: item.input || '' },
          { role: 'assistant', content: item.output || '' },
        ]);

  try {
    const requestedProject = ctx.project || (process.env.EXELYN_PROJECT ? projects.get(process.env.EXELYN_PROJECT) : null);
    const workspace = ctx.workspace ? path.resolve(ctx.workspace) : projects.primary(requestedProject || projects.active());
    const project = requestedProject || (ctx.workspace
      ? { id: 'session', name: 'Session', folders: [{ name: 'root', path: workspace }] }
      : projects.active());
    const costRoute = require('./agent/cost_router').choose(input, {
      provider: process.env.AI_PROVIDER,
      role: ctx.role || 'default',
      model: ctx.model,
    });
    if (costRoute.enabled && !ctx.model) ctx.model = costRoute.model;
    const priorWorking = ctx.workingMemory || workingMemory.load(workspace);
    const working = workingMemory.derive(ctx.sessionMessages || history, input, priorWorking);
    let result = await modernLoop.run(input, {
      ...ctx,
      history,
      memoryRelevant: relevant,
      tone: mem.profile?.tone || 'santai',
      project,
      workspace,
      workingMemory: working,
      autoSkills: ctx.autoSkills !== false,
      costRoute,
    });

    const configuredAutoRounds = ctx.autoContinueRounds ?? process.env.EXELYN_AUTO_CONTINUE_ROUNDS;
    const autoRounds = Number.isFinite(Number(configuredAutoRounds)) ? Math.max(0, Number(configuredAutoRounds)) : 2;
    for (let round = 1; result?.blocked && result.retryable !== false && round <= autoRounds; round++) {
      if (ctx.autoContinue === false || (typeof ctx.isCancelled === 'function' && ctx.isCancelled())) break;
      if (ctx.onEvent) {
        ctx.onEvent({
          type: 'guardrail',
          kind: 'auto_continue',
          message: `Task belum final; melanjutkan otomatis (ronde ${round}/${autoRounds}).`,
        });
      }
      const previous = {
        role: 'assistant',
        content: `[STATUS TURN SEBELUMNYA — LANJUTKAN, JANGAN ULANG]\n${String(result.output || result.error || '').slice(0, 4000)}`,
      };
      const nextHistory = [...history, previous];
      result = await modernLoop.run(input, {
        ...ctx,
        history: nextHistory,
        sessionMessages: [...(Array.isArray(ctx.sessionMessages) ? ctx.sessionMessages : []), previous],
        memoryRelevant: relevant,
        tone: mem.profile?.tone || 'santai',
        project,
        workspace,
        workingMemory: result.workingMemory || working,
        autoSkills: ctx.autoSkills !== false,
        costRoute,
      });
    }

    if (result?.workingMemory) workingMemory.save(result.workingMemory, workspace);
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

module.exports = { run, runLegacy: legacy.run };
