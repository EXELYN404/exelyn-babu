'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../tools/termux_tool_caller');

test('calculator plugin executes through the tool router', async () => {
  assert.equal(await tools.execute('calculator', '2+2*3'), '2+2*3 = 8');
});

test('datetime plugin accepts a params object', async () => {
  const output = await tools.execute('datetime', { format: 'date' });
  assert.match(output, /\d{4}/);
});

test('unknown tools return null instead of throwing', async () => {
  assert.equal(await tools.execute('tool_tidak_ada', {}), null);
});
