'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createAccumulator, mergeToolCalls } = require('../provider/chat_stream');

function sse(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

test('stream accumulator joins content deltas split across chunks', () => {
  const tokens = [];
  const acc = createAccumulator((delta) => tokens.push(delta));
  const body = sse({ choices: [{ delta: { content: 'Halo ' } }] })
    + sse({ choices: [{ delta: { content: 'dunia' } }] })
    + 'data: [DONE]\n\n';

  // Split mid-JSON and mid-line to exercise the buffering path.
  for (let index = 0; index < body.length; index += 7) acc.push(body.slice(index, index + 7));
  const result = acc.finish();

  assert.equal(result.content, 'Halo dunia');
  assert.deepEqual(tokens, ['Halo ', 'dunia']);
  assert.deepEqual(result.tool_calls, []);
});

test('stream accumulator merges fragmented native tool calls', () => {
  const acc = createAccumulator();
  acc.push(sse({
    choices: [{
      delta: {
        tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'read_file', arguments: '{"pa' } }],
      },
    }],
  }));
  acc.push(sse({
    choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] } }],
  }));
  const result = acc.finish();

  assert.equal(result.tool_calls.length, 1);
  assert.equal(result.tool_calls[0].id, 'call-1');
  assert.equal(result.tool_calls[0].function.name, 'read_file');
  assert.equal(result.tool_calls[0].function.arguments, '{"path":"a.txt"}');
});

test('stream accumulator ignores keep-alive and malformed frames', () => {
  const acc = createAccumulator();
  acc.push(': keep-alive\n\n');
  acc.push('data: not-json\n\n');
  acc.push(sse({ choices: [{ delta: { content: 'ok' } }] }));
  const result = acc.finish();
  assert.equal(result.content, 'ok');
});

test('mergeToolCalls keeps separate calls at their index', () => {
  const calls = [];
  mergeToolCalls(calls, [
    { index: 0, id: 'a', function: { name: 'read_file', arguments: '{"path":' } },
    { index: 1, id: 'b', function: { name: 'list_dir', arguments: '{"path":' } },
  ]);
  mergeToolCalls(calls, [{ index: 1, function: { arguments: '"."}' } }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].function.name, 'read_file');
  assert.equal(calls[1].function.arguments, '{"path":"."}');
});

test('stream accumulator forwards reasoning deltas to the live callback', () => {
  const reasoning = [];
  const acc = createAccumulator(undefined, undefined, (delta) => reasoning.push(delta));
  acc.push(sse({ choices: [{ delta: { reasoning_content: 'cek ' } }] }));
  acc.push(sse({ choices: [{ delta: { reasoning: 'dulu' } }] }));
  acc.push(sse({ choices: [{ delta: { content: 'jawaban' } }] }));
  const result = acc.finish();
  assert.deepEqual(reasoning, ['cek ', 'dulu']);
  assert.equal(result.reasoning_content, 'cek dulu');
  assert.equal(result.content, 'jawaban');
});

test('stream accumulator captures reasoning deltas and finish reason', () => {
  const acc = createAccumulator();
  acc.push(sse({ choices: [{ delta: { reasoning_content: 'cek dulu' }, finish_reason: null }] }));
  acc.push(sse({ choices: [{ delta: { content: 'jawaban' }, finish_reason: 'stop' }] }));
  const result = acc.finish();
  assert.equal(result.reasoning_content, 'cek dulu');
  assert.equal(result.content, 'jawaban');
  assert.equal(result.finish_reason, 'stop');
  assert.equal(result.message.reasoning_content, 'cek dulu');
});

test('stream accumulator captures NVIDIA reasoning-only chunks', () => {
  const acc = createAccumulator();
  acc.push(sse({ choices: [{ delta: { reasoning: 'langkah satu' } }] }));
  acc.push(sse({ choices: [{ delta: { reasoning_content: ' langkah dua' } }] }));
  const result = acc.finish();
  assert.equal(result.reasoning_content, 'langkah satu langkah dua');
  assert.equal(result.content, null);
});

test('stream accumulator flags a degenerate reasoning loop', () => {
  const sentence = 'The user is asking me to continue with the task. The todo list still has one item. ';
  const acc = createAccumulator();
  for (let index = 0; index < 12; index += 1) {
    acc.push(sse({ choices: [{ delta: { reasoning_content: sentence } }] }));
  }
  assert.equal(acc.looped, true);
});

test('stream accumulator does not flag varied reasoning', () => {
  const acc = createAccumulator();
  for (let index = 0; index < 12; index += 1) {
    acc.push(sse({ choices: [{ delta: { reasoning_content: `Step ${index}: inspect file ${index}, then run check ${index}. ` } }] }));
  }
  assert.equal(acc.looped, false);
});
