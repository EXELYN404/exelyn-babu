'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { containsSystemPrompt, stripSystemPromptLeak, createStreamingLeakDetector } = require('../utils/prompt_leak');
const { buildSystemPrompt } = require('../agent/system_prompt');

test('detects and hides a leaked system prompt', () => {
  const prompt = buildSystemPrompt({ role: 'agent' });
  assert.equal(containsSystemPrompt(prompt), true);
  assert.equal(stripSystemPromptLeak(prompt), '[system prompt disembunyikan]');
  assert.equal(stripSystemPromptLeak('jawaban biasa tentang file'), 'jawaban biasa tentang file');
});

test('TUI hides a leaked prompt in an assistant transcript', () => {
  const { renderFrame } = require('../tui/render');
  const prompt = buildSystemPrompt({ role: 'agent' });
  const state = {
    screen: 'chat', mode: 'chat', busy: false, busyLabel: '', spinner: 0, scroll: 0, toast: null,
    messages: [{ role: 'assistant', content: prompt, ts: Date.now() }],
    session: { title: 'Sesi baru', updatedAt: new Date().toISOString(), messages: [] },
    sessions: [],
    input: { text: '', cursor: 0 },
    status: { agentName: 'Exelyn Agent', version: 'v1.3.7', provider: 'nvidia', model: 'test', online: true, memory: { short: 0, long: 0, skills: 0 }, gateways: {} },
  };
  const frame = renderFrame(state, { cols: 100, rows: 30 });
  const plain = frame.lines.join('\n');
  assert.doesNotMatch(plain, /Tool-use enforcement/);
  assert.match(plain, /system prompt disembunyikan/);
});

test('streaming leak detector catches markers split across chunks', () => {
  const detector = createStreamingLeakDetector();
  assert.equal(detector.push('x'.repeat(5000)), false);
  assert.equal(detector.push('You are Exelyn '), false);
  assert.equal(detector.push('Agent, built by EXELYN404'), true);
  detector.reset();
  assert.equal(detector.push('jawaban biasa'), false);
});
