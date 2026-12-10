'use strict';

const logger = require('./utils/logger');
const memory = require('./utils/memory_engine');
const stop = require('./utils/stop');
const modernLoop = require('./agent/modern_loop');
const legacy = require('./agent/legacy_orchestrator');
const projects = require('./utils/projects');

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
    const project = requestedProject || projects.active();
    const costRoute = require('./agent/cost_router').choose(input, {
      provider: process.env.AI_PROVIDER,
      role: ctx.role || 'default',
      model: ctx.model,
    });
    if (costRoute.enabled && !ctx.model) ctx.model = costRoute.model;
    return await modernLoop.run(input, {
      ...ctx,
      history,
      memoryRelevant: relevant,
      tone: mem.profile?.tone || 'santai',
      project,
      workspace: ctx.workspace || projects.primary(project),
      autoSkills: ctx.autoSkills !== false,
      costRoute,
    });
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
