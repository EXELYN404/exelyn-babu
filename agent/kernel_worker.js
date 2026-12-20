'use strict';

// Durable mission worker backed by the Exelyn Kernel queue.
// Claim a mission, run it, then complete or fail it. The kernel owns leases,
// retries, and dead letters, so the worker can crash without losing work.

const os = require('os');
const kernel = require('./kernel_bridge');

function defaultExecutor() {
  return async (mission) => {
    const orchestrator = require('../orchestrator');
    const result = await orchestrator.run(String(mission.goal || ''), {
      workspace: mission.workspace || process.cwd(),
      isSubagent: true,
      kernelTurnId: `mission-${mission.id}`,
    });
    return String((result && (result.output || result.answer || result.message)) || result || '').slice(0, 4000);
  };
}

async function runOnce(options = {}) {
  const worker = String(options.worker || `worker-${os.hostname()}-${process.pid}`);
  const timeoutMs = Math.max(1000, Number(options.missionTimeoutMs || process.env.EXELYN_KERNEL_MISSION_TIMEOUT_MS || 600000));
  const leaseMs = Math.max(Number(options.leaseMs || 120000), timeoutMs + 30000);
  const claimed = await kernel.claimMission(worker, leaseMs);
  if (!claimed || claimed.has_mission !== true) return { idle: true };
  const mission = claimed.mission;
  const execute = typeof options.execute === 'function' ? options.execute : defaultExecutor();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`mission timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    const output = await Promise.race([execute(mission), timeout]);
    const done = await kernel.completeMission(mission.id, 'completed', String(output || '').slice(0, 4000));
    return { id: mission.id, ok: true, state: done && done.state, output };
  } catch (error) {
    const done = await kernel.completeMission(mission.id, 'failed', '', String(error.message || error).slice(0, 4000));
    return { id: mission.id, ok: false, state: done && done.state, error: String(error.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

function start(options = {}) {
  const intervalMs = Math.max(500, Number(options.intervalMs || process.env.EXELYN_KERNEL_WORKER_INTERVAL_MS || 5000));
  let running = false;
  let stopped = false;
  let timer = null;
  const worker = String(options.worker || `worker-${os.hostname()}-${process.pid}`);

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(tick, intervalMs);
    if (timer.unref) timer.unref();
  };

  const tick = async () => {
    if (running || stopped) {
      schedule();
      return;
    }
    running = true;
    try {
      const result = await runOnce({ ...options, worker });
      if (options.onResult) options.onResult(result);
    } catch (error) {
      if (options.onError) options.onError(error);
    } finally {
      running = false;
      schedule();
    }
  };

  schedule();
  return {
    worker,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

module.exports = { runOnce, start, defaultExecutor };
