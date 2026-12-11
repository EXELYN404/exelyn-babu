'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const diff = require('../agent/diff');
const checkpoints = require('../agent/checkpoints');

test('unified diff builds hunks and applies selected hunks', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';
  const after = 'a\nB\nc\nd\ne\nf\ng\nH\ni\nj\n';
  const result = diff.unified(before, after, { file: 'x.txt', context: 1 });
  assert.equal(result.added, 2);
  assert.equal(result.removed, 2);
  assert.ok(result.hunks.length >= 2);
  assert.equal(diff.applyHunks(before, result.hunks), after);
  const firstOnly = diff.applyHunks(before, result.hunks, [0]);
  assert.match(firstOnly, /B/);
  assert.doesNotMatch(firstOnly, /H/);
});

test('turn checkpoints restore every file touched in the turn', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-turn-'));
  const one = path.join(dir, 'one.txt');
  const two = path.join(dir, 'two.txt');
  fs.writeFileSync(one, 'old-one');
  fs.writeFileSync(two, 'old-two');
  const turnId = `turn-test-${Date.now()}`;
  checkpoints.create(one, 'one', { turnId });
  fs.writeFileSync(one, 'new-one');
  checkpoints.create(two, 'two', { turnId });
  fs.writeFileSync(two, 'new-two');
  const result = checkpoints.restoreTurn(turnId);
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(one, 'utf8'), 'old-one');
  assert.equal(fs.readFileSync(two, 'utf8'), 'old-two');
});

test('TUI diff review applies only selected hunks inline', async () => {
  const { App } = require('../tui/app');
  const app = new App({ terminal: {} });
  app.session = { id: 'diff-test', title: 'Sesi baru', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.status = { agentName: 'Exelyn Babu' };
  app.render = () => {};
  app.saveSession = () => {};
  app.autoApprove = false;
  const before = 'a\nb\nc\nd\ne\nf\n';
  const after = 'A\nb\nc\nd\ne\nF\n';
  const review = require('../agent/diff').unified(before, after, { file: 'x.txt', context: 0 });
  const pending = app.reviewDiff({ display: 'x.txt', label: 'edit', before, after, diff: review });
  assert.equal(app.overlay, null);
  assert.equal(app.pendingApproval.kind, 'diff');
  const card = app.state.messages.at(-1);
  assert.equal(card.role, 'diff');
  assert.equal(card.approval.status, 'pending');
  card.approval.selected = [0];
  app.handlePendingApprovalData('\r');
  const result = await pending;
  assert.equal(card.approval.status, 'approved');
  assert.equal(result.approved, true);
  assert.deepEqual(result.hunks, [0]);
  const applied = require('../agent/diff').applyHunks(before, review.hunks, result.hunks);
  assert.match(applied, /A/);
  assert.doesNotMatch(applied, /F/);
});

test('large sparse diffs stay fast and apply cleanly', () => {
  const { performance } = require('perf_hooks');
  const beforeLines = Array.from({ length: 10000 }, (_, index) => `line ${index} ${'x'.repeat(40)}`);
  const afterLines = beforeLines.map((line, index) => (index % 100 === 0 ? `line ${index} CHANGED` : line));
  const before = beforeLines.join('\n');
  const after = afterLines.join('\n');
  const started = performance.now();
  const result = diff.unified(before, after, { file: 'big.txt' });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 2000, `diff took ${elapsed.toFixed(0)}ms`);
  assert.ok(result.hunks.length < 200);
  assert.equal(diff.applyHunks(before, result.hunks), after);
});

test('large full rewrites fall back without a quadratic matrix', () => {
  const { performance } = require('perf_hooks');
  const before = Array.from({ length: 20000 }, (_, index) => `old ${index}`).join('\n');
  const after = Array.from({ length: 20000 }, (_, index) => `new ${index}`).join('\n');
  const started = performance.now();
  const result = diff.unified(before, after, { file: 'rewrite.txt' });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 2000, `diff took ${elapsed.toFixed(0)}ms`);
  assert.equal(diff.applyHunks(before, result.hunks), after);
});

test('very large rewrites do not overflow the call stack', () => {
  const before = Array.from({ length: 100000 }, (_, index) => `old ${index}`).join('\n');
  const after = Array.from({ length: 100000 }, (_, index) => `new ${index}`).join('\n');
  const result = diff.unified(before, after, { file: 'huge.txt' });
  assert.equal(diff.applyHunks(before, result.hunks), after);
});
