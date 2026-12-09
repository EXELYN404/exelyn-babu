'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Capture } = require('../tui/capture');

test('capture starts a fresh buffer for every run', () => {
  const capture = new Capture();
  capture.start();
  console.log('baris pertama');
  assert.deepEqual(capture.stop(), ['baris pertama']);

  capture.start();
  console.log('baris kedua');
  assert.deepEqual(capture.stop(), ['baris kedua']);
});
