'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const benchmark = require('../agent/benchmark');

test('benchmark case evaluation reports tool accuracy and tokens/sec', () => {
  const result = benchmark.evaluateCase({
    id: 'case',
    category: 'coding',
    expectedTools: ['read_file', 'edit_file'],
    expect: 'ok',
    expectRegex: '',
  }, {
    success: true,
    output: 'ok',
    steps: [{ tool: 'read_file' }],
    usage: { total_tokens: 200 },
  }, 2000);
  assert.equal(result.pass, false);
  assert.equal(result.toolAccuracy, 0.5);
  assert.equal(result.tokens, 200);
  assert.equal(result.tokensPerSecond, 100);
});

test('benchmark summary separates coding pass rate and throughput', () => {
  const summary = benchmark.summarize([
    { pass: true, category: 'coding', durationMs: 1000, tokens: 100, toolAccuracy: 1 },
    { pass: false, category: 'coding', durationMs: 3000, tokens: 300, toolAccuracy: 0.5 },
    { pass: true, category: 'tool-calling', durationMs: 2000, tokens: 200, toolAccuracy: 1 },
  ], 6000);
  assert.equal(summary.total, 3);
  assert.equal(summary.passed, 2);
  assert.equal(summary.coding.total, 2);
  assert.equal(summary.coding.passed, 1);
  assert.equal(summary.toolAccuracy, 0.8333);
  assert.equal(summary.tokensPerSecond, 100);
});

test('benchmark suite file has coding and tool-calling coverage', () => {
  const suite = require('../benchmarks/nim-suite.json');
  assert.equal(suite.cases.some((item) => item.category === 'coding'), true);
  assert.equal(suite.cases.some((item) => item.category === 'tool-calling'), true);
});
