'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { stripReasoning, friendlyError } = require('../web/sanitize');

test('strips a pasted thinking preamble and keeps the answer', () => {
  const raw = `Here's a thinking process: 1. **Analyze User Input:** The user says buatkan model 3D roda gigi. 2. **Identify the Relevant Tool:** call sculta_model. Matches ask length.

Hasil:
- GLB: /models/x.glb
- STL: /models/x.stl`;
  const out = stripReasoning(raw);
  assert.equal(out.startsWith('Hasil:'), true);
  assert.equal(out.includes('Analyze User Input'), false);
});

test('keeps clean answers untouched', () => {
  const clean = 'Model siap. Roda gigi 20 gigi, watertight 544 vertex.';
  assert.equal(stripReasoning(clean), clean);
});

test('removes reasoning tags', () => {
  const raw = '<reasoning>hitung dulu</reasoning>Model selesai dibuat.';
  assert.equal(stripReasoning(raw), 'Model selesai dibuat.');
});

test('drops scratchpad lines inside a single block', () => {
  const raw = `I need to call sculta_model first.
- Determine the gear module
Hasil akhir: gear 20 gigi siap cetak.`;
  const out = stripReasoning(raw);
  assert.equal(out.includes('sculta_model'), false);
  assert.match(out, /gear 20 gigi/);
});

test('friendlyError maps auth and network failures', () => {
  assert.match(friendlyError('401 Unauthorized'), /Pengaturan/);
  assert.match(friendlyError('fetch failed'), /jaringan/);
  assert.equal(friendlyError(''), '');
});
