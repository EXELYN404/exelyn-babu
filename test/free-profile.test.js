'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const loop = require('../agent/modern_loop');
const toolRouter = require('../agent/tool_router');

test('free models are detected from model id and provider', () => {
  assert.equal(loop.freeProfileEnabled({ model: 'nvidia/nemotron-3-ultra-550b-a55b:free' }), true);
  assert.equal(loop.freeProfileEnabled({ model: 'gpt-4o-mini' }), false);
  assert.equal(loop.freeProfileEnabled({ model: 'gpt-4o-mini', freeProfile: true }), true);
  assert.equal(loop.freeProfileEnabled({ model: 'nvidia/nemotron-3-ultra-550b-a55b:free', freeProfile: false }), false);
});

test('free context reduces tool, token, and step budgets', () => {
  const ctx = loop.freeContext('buat file python dan jalankan test', { model: 'nvidia/nemotron-3-ultra-550b-a55b:free' });
  assert.equal(ctx.freeProfile, true);
  assert.equal(ctx.toolBudget, 14);
  assert.equal(ctx.toolTokenBudget, 6000);
  assert.equal(ctx.skillLimit, 2);
  assert.equal(ctx.maxSteps, 16);
});

test('free profile routes to a compact coding tool surface', () => {
  const routed = toolRouter.route('buat file python dan jalankan test', {
    freeProfile: true,
    toolBudget: 14,
    toolTokenBudget: 6000,
  });
  assert.equal(routed.profile, 'free');
  assert.ok(routed.tools.length <= 14);
  assert.ok(routed.tools.includes('write_file'));
  assert.ok(routed.tools.includes('run_command'));
  assert.ok(!routed.tools.includes('take_photo'));
});

test('media requests keep their action tools even on free profile', () => {
  const ctx = loop.freeContext('ambil foto kamera lalu kirim ke telegram', { model: 'nvidia/nemotron-3-ultra-550b-a55b:free' });
  const routed = toolRouter.route('ambil foto kamera lalu kirim ke telegram', ctx);
  assert.equal(routed.profile, 'full');
  assert.ok(routed.tools.includes('take_photo'));
  assert.ok(routed.tools.includes('photo_to_telegram'));
});

test('free profile skips the extra judge call unless explicitly requested', () => {
  const ctx = loop.freeContext('buat file python dan jalankan test', { model: 'nvidia/nemotron-3-ultra-550b-a55b:free' });
  assert.equal(ctx.judge, false);
  const forced = loop.freeContext('buat file python dan jalankan test', { model: 'nvidia/nemotron-3-ultra-550b-a55b:free', judge: true });
  assert.equal(forced.judge, true);
});
