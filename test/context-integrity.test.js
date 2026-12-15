'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const integrity = require('../agent/context_integrity');

let seq = 0;

function assistant(...names) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: names.map((name) => {
      const id = `call-${name}-${seq++}`;
      return {
        id,
        type: 'function',
        function: { name, arguments: '{}' },
      };
    }),
  };
}

function result(message, index = 0, content = 'ok') {
  const call = message.tool_calls[index];
  return { role: 'tool', tool_call_id: call.id, name: call.function.name, content };
}

test('orphan tool results are removed from native context', () => {
  const orphan = assistant('read_file');
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'task' },
    result(orphan, 0, 'orphan'),
    { role: 'assistant', content: 'answer' },
  ];
  const clean = integrity.sanitizeToolPairs(messages);
  assert.equal(clean.length, 3);
  assert.equal(clean.some((message) => message.role === 'tool'), false);
  assert.equal(integrity.validateToolPairs(clean).ok, true);
});

test('missing tool results get a synthetic result so the batch stays valid', () => {
  const batch = assistant('read_file', 'write_file');
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'task' },
    batch,
    result(batch, 0),
  ];
  const clean = integrity.sanitizeToolPairs(messages);
  assert.equal(clean.filter((message) => message.role === 'tool').length, 2);
  const synthetic = clean.find((message) => message.role === 'tool' && message.synthetic);
  assert.match(synthetic.content, /unavailable/);
  assert.equal(integrity.validateToolPairs(clean).ok, true);
});

test('duplicate tool results are reduced to one outcome per call', () => {
  const batch = assistant('run_command');
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'task' },
    batch,
    result(batch, 0, 'first'),
    result(batch, 0, 'second'),
  ];
  const clean = integrity.sanitizeToolPairs(messages);
  assert.equal(clean.filter((message) => message.role === 'tool').length, 1);
  assert.equal(clean.at(-1).content, 'first');
  assert.equal(integrity.validateToolPairs(clean).ok, true);
});

test('native trimming never starts the tail with an orphan tool result', () => {
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'original task' }];
  for (let index = 0; index < 20; index += 1) {
    const batch = assistant('read_file');
    messages.push(batch);
    messages.push(result(batch, 0, `${index}:${'x'.repeat(3000)}`));
  }
  const trimmed = integrity.trimNativeMessages(messages, 9000);
  assert.equal(trimmed[0].content, 'system');
  assert.ok(trimmed.some((message) => message.role === 'system' && /PREVIOUS CONTEXT SUMMARY/.test(message.content)));
  assert.ok(trimmed.some((message) => message.role === 'user' && message.content === 'original task'));
  assert.equal(integrity.validateToolPairs(trimmed).ok, true);
});

test('condenser keeps native tool pairs valid', async () => {
  const previous = process.env.EXELYN_CONDENSER_LLM;
  process.env.EXELYN_CONDENSER_LLM = '0';
  try {
    const condenser = require('../agent/condenser');
    const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'task' }];
    for (let index = 0; index < 18; index += 1) {
      const batch = assistant('read_file');
      messages.push(batch);
      messages.push(result(batch, 0, `${index}:${'x'.repeat(4000)}`));
    }
    const condensed = await condenser.condense(messages, { force: true });
    assert.equal(condensed.changed, true);
    assert.equal(integrity.validateToolPairs(condensed.messages).ok, true);
    assert.equal(condensed.messages[0].role, 'system');
  } finally {
    if (previous == null) delete process.env.EXELYN_CONDENSER_LLM;
    else process.env.EXELYN_CONDENSER_LLM = previous;
  }
});

test('modern loop exports the integrity-aware trimmer', () => {
  const loop = require('../agent/modern_loop');
  const orphan = assistant('read_file');
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'task' },
    result(orphan, 0, 'orphan'),
  ];
  const trimmed = loop.trimNativeMessages(messages, 1000);
  assert.equal(trimmed.some((message) => message.role === 'tool'), false);
});
