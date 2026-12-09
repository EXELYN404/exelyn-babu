'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../provider/router');
const toolCaller = require('../agent/roles/tool_caller');
const chatter = require('../agent/roles/chatter');

test('chatter sends the Exelyn Agent persona to the provider', async () => {
  const originalDecide = toolCaller.decide;
  const originalCall = router.call;
  let captured = null;

  toolCaller.decide = async () => ({ tool: 'NONE' });
  router.call = async (prompt, options) => {
    captured = { prompt, options };
    return 'jawaban uji dari provider';
  };

  try {
    const result = await chatter.run({
      input: `berapa hasil delapan tambah lima ${Date.now()}`,
      tone: 'teknis',
      memoryRelevant: [],
      shouldBrowse: false,
    });
    assert.equal(result.ok, true);
    assert.ok(captured, 'provider should be called');
    assert.match(captured.options.systemPrompt, /EXELYN AGENT/);
    assert.match(captured.options.systemPrompt, /MODE CHAT/);
    assert.match(captured.options.systemPrompt, /tone=teknis/);
  } finally {
    toolCaller.decide = originalDecide;
    router.call = originalCall;
  }
});
