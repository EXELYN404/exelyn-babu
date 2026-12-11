'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const nvidia = require('../provider/nvidia');
const chatStreamModule = require('../provider/chat_stream');

test('NVIDIA falls back to the default model when the selected model streams empty', async () => {
  const previousKey = process.env.NVIDIA_API_KEY;
  const original = chatStreamModule.chatStream;
  const originalChat = nvidia.chat;
  process.env.NVIDIA_API_KEY = 'test-key';
  nvidia.chat = async () => { throw new Error('HTTP 401: unauthorized'); };
  const models = [];
  let resets = 0;
  chatStreamModule.chatStream = async (options) => {
    models.push(options.payload.model);
    if (models.length === 1) {
      assert.equal(options.payload.max_tokens, 4096);
      throw new Error('Respons stream kosong');
    }
    return { content: 'ok', tool_calls: [], message: { content: 'ok' } };
  };
  try {
    const result = await nvidia.chatStream(
      [{ role: 'user', content: 'halo' }],
      { model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', maxTokens: 1800 },
      () => {},
      () => { resets += 1; }
    );
    assert.deepEqual(models, [
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
    ]);
    assert.equal(resets, 1);
    assert.equal(result.model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal(result.content, 'ok');
  } finally {
    chatStreamModule.chatStream = original;
    nvidia.chat = originalChat;
    if (previousKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previousKey;
  }
});

test('NVIDIA uses a non-stream completion when streaming returns empty', async () => {
  const previousKey = process.env.NVIDIA_API_KEY;
  const original = chatStreamModule.chatStream;
  const originalChat = nvidia.chat;
  process.env.NVIDIA_API_KEY = 'test-key';
  const tokens = [];
  chatStreamModule.chatStream = async () => { throw new Error('Respons stream kosong'); };
  nvidia.chat = async () => ({ content: 'jawaban lengkap', tool_calls: [], message: { content: 'jawaban lengkap' } });
  try {
    const result = await nvidia.chatStream(
      [{ role: 'user', content: 'halo' }],
      { model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', maxTokens: 1800 },
      (delta) => tokens.push(delta),
      () => {}
    );
    assert.equal(result.content, 'jawaban lengkap');
    assert.deepEqual(tokens, ['jawaban lengkap']);
  } finally {
    chatStreamModule.chatStream = original;
    nvidia.chat = originalChat;
    if (previousKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previousKey;
  }
});
