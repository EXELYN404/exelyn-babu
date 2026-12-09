'use strict';

const logger = require('./utils/logger');
const memory = require('./utils/memory_engine');
const stop = require('./utils/stop');
const modernLoop = require('./agent/modern_loop');
const legacy = require('./agent/legacy_orchestrator');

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
    return await modernLoop.run(input, {
      ...ctx,
      history,
      memoryRelevant: relevant,
      tone: mem.profile?.tone || 'santai',
      workspace: ctx.workspace || process.env.EXELYN_WORKSPACE || process.cwd(),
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
