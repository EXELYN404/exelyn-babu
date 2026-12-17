'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const moduleUrl = pathToFileURL(path.join(__dirname, '..', 'web', 'model_intent.js')).href;

test('3D prompts are detected before the model replies', async () => {
  const { isModelIntent } = await import(moduleUrl);
  const positives = [
    'Buatkan model 3D roda gigi mekanik 20 gigi',
    'bikin gear 24 gigi dong',
    'tolong desain casing esp32',
    'export stl buat 3d print',
    'render mesh jadi glb',
    'buat bracket aluminium',
    'modelkan housing pompa',
  ];
  for (const prompt of positives) assert.equal(isModelIntent(prompt), true, prompt);
});

test('model configuration and data modelling are not 3D requests', async () => {
  const { isModelIntent } = await import(moduleUrl);
  const negatives = [
    'ganti model ke groq',
    'model ai apa yang dipakai?',
    'buatkan model data tabel user',
    'jelaskan arsitektur repo ini',
    'ringkas percakapan tadi',
  ];
  for (const prompt of negatives) assert.equal(isModelIntent(prompt), false, prompt);
});

test('the 3D chip arms intent detection for the next prompt', async () => {
  const { isModelIntent } = await import(moduleUrl);
  assert.equal(isModelIntent('halo', { chip: true }), true);
  assert.equal(isModelIntent('', { chip: true }), true);
});
