'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const frame = require('../agent/task_frame');

test('explicit user requirements become acceptance criteria', () => {
  const input = [
    'Buat REST API untuk inventaris.',
    '- Gunakan TypeScript dan Express.',
    '- Jangan menambahkan database eksternal.',
    'Pastikan npm test lulus.',
  ].join('\n');
  const requirements = frame.extractRequirements(input);
  assert.ok(requirements.some((item) => /TypeScript/.test(item)));
  assert.ok(requirements.some((item) => /Jangan menambahkan database/.test(item)));
  assert.ok(requirements.some((item) => /npm test lulus/.test(item)));
  const result = frame.analyze(input, { workspace: process.cwd() });
  assert.equal(result.acceptance[0], requirements[0]);
  assert.doesNotMatch(result.acceptance[0], /^Buat API/);
  assert.ok(result.acceptance.length >= requirements.length);
});

test('generic acceptance still appears when the user gives no explicit requirement', () => {
  const result = frame.analyze('Perbaiki bug login di src/auth.js', { workspace: process.cwd() });
  assert.ok(result.acceptance.some((item) => /Real verification/.test(item)));
});

test('the judge prompt includes acceptance criteria and asks for unmet items', () => {
  const judge = require('../agent/judge');
  const prompt = judge.buildPrompt({
    input: 'Buat API',
    taskFrame: { acceptance: ['Gunakan TypeScript.', 'Jalankan npm test.'] },
    observations: [],
    steps: [],
  }, 'Selesai.');
  assert.match(prompt, /ACCEPTANCE CRITERIA/);
  assert.match(prompt, /Gunakan TypeScript/);
  assert.match(prompt, /Check every acceptance criterion/);
});
