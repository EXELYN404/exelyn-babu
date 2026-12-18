'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomy-kernel-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.EXELYN_AUTONOMY_TEST = '1';
process.env.EXELYN_AUTONOMY_TICK_MS = '600000';

const triggers = require('../agent/autonomy/triggers');
const missions = require('../agent/autonomy/missions');
const runner = require('../agent/autonomy/mission_runner');
const kernel = require('../agent/autonomy/kernel');

test.after(() => {
  kernel._reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('trigger bus deduplicates repeated events', () => {
  triggers.clear();
  let calls = 0;
  triggers.on('test.event', () => { calls += 1; });
  const first = triggers.emit('test.event', { workspace: dir, key: 'same' });
  const second = triggers.emit('test.event', { workspace: dir, key: 'same' });
  assert.equal(first.duplicate, undefined);
  assert.equal(second.duplicate, true);
  assert.equal(calls, 1);
});

test('missions dedupe active work and recover interrupted work', () => {
  missions.clear();
  const first = missions.create({ goal: 'fix parser', workspace: dir, kind: 'repair' });
  const second = missions.create({ goal: 'fix parser', workspace: dir, kind: 'repair' });
  assert.equal(first.id, second.id);
  assert.equal(second.duplicate, true);
  missions.update(first.id, { status: 'running' });
  const recovered = missions.recover();
  assert.equal(recovered.recovered, 1);
  assert.equal(missions.get(first.id).status, 'queued');
  missions.update(first.id, { status: 'parked' });
  const cooled = missions.create({ goal: 'fix parser', workspace: dir, kind: 'repair', source: 'maintenance-scout' });
  assert.equal(cooled.id, first.id);
  assert.equal(cooled.duplicate, true);
});

test('mission runner retries with a different strategy', async () => {
  missions.clear();
  const mission = missions.create({ goal: 'make it pass', workspace: dir, maxAttempts: 2 });
  let calls = 0;
  const result = await runner.run(mission, {
    run: async () => {
      calls += 1;
      if (calls === 1) return { success: false, blocked: true, error: 'first attempt blocked', steps: [] };
      return { success: true, blocked: false, output: 'fixed', savedFiles: [], steps: [] };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.equal(missions.get(mission.id).status, 'done');
});

test('kernel starts automatically and processes a queued mission', async () => {
  missions.clear();
  const started = kernel.start({
    test: true,
    subsystems: false,
    maintenance: false,
    selfHealing: false,
    learning: false,
    run: async () => ({ success: true, blocked: false, output: 'done', savedFiles: [], steps: [] }),
  });
  assert.equal(started.ok, true);
  const mission = missions.create({ goal: 'kernel mission', workspace: dir });
  const result = await kernel.tick();
  assert.equal(result.ok, true);
  assert.equal(missions.get(mission.id).status, 'done');
  assert.match(kernel.formatStatus(), /Autonomy kernel : ACTIVE/);
});

test('a failed turn queues an autonomous mission', () => {
  missions.clear();
  const event = kernel.observeTurn('repair the failing build', { success: false, blocked: true, error: 'tests failed', steps: [] }, { workspace: dir });
  assert.equal(event.type, 'turn.failed');
  const queued = missions.next();
  assert.ok(queued);
  assert.equal(queued.source, 'turn-failure');
  assert.match(queued.goal, /repair the failing build/);
});

test('a failed verification command queues a repair mission', () => {
  missions.clear();
  kernel.observeTurn('fix the suite', {
    success: false,
    blocked: true,
    error: 'tests failed',
    observations: [{ args: { command: 'npm test' }, result: 'exit=1' }],
    steps: [],
  }, { workspace: dir });
  const queued = missions.next();
  assert.ok(queued);
  assert.equal(queued.kind, 'repair');
  assert.equal(queued.command, 'npm test');
});


test('provider authentication failures do not queue autonomous retries', () => {
  missions.clear();
  const event = kernel.observeTurn('halo', {
    success: false,
    blocked: true,
    error: 'Model error: All native providers failed. nvidia: HTTP 401 Unauthorized',
    steps: [],
  }, { workspace: dir });
  assert.equal(event.type, 'turn.failed');
  assert.equal(missions.next(), null);
});
