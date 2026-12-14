'use strict';

const crypto = require('crypto');

function id(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function event(type, fields = {}) {
  return { type, timestamp: Date.now(), ...fields };
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function messageText(message) {
  if (!message) return '';
  if (typeof message === 'string') return message.trim();
  if (typeof message.content === 'string') return message.content.trim();
  if (Array.isArray(message.content)) {
    return message.content.map((part) => {
      if (typeof part === 'string') return part;
      if (typeof part.text === 'string') return part.text;
      return '';
    }).filter(Boolean).join('\n').trim();
  }
  return '';
}

function lastUserText(input = {}) {
  const messages = Array.isArray(input.messages) ? input.messages : [];
  const user = messages.slice().reverse().find((message) => String(message.role || '').toLowerCase() === 'user');
  return messageText(user) || String(input.input || input.prompt || '').trim();
}

function runInput(input = {}) {
  const threadId = String(input.threadId || id('thread'));
  const runId = String(input.runId || id('run'));
  const text = lastUserText(input);
  return {
    threadId,
    runId,
    text,
    state: input.state && typeof input.state === 'object' ? input.state : {},
    messages: Array.isArray(input.messages) ? input.messages : [],
    tools: Array.isArray(input.tools) ? input.tools : [],
    context: Array.isArray(input.context) ? input.context : [],
    forwardedProps: input.forwardedProps && typeof input.forwardedProps === 'object' ? input.forwardedProps : {},
  };
}

function createMapper(input, send) {
  const state = {
    textMessageId: '',
    textOpen: false,
    toolCalls: new Map(),
    output: '',
    finished: false,
  };
  const ensureText = () => {
    if (state.textOpen) return;
    state.textMessageId = id('message');
    state.textOpen = true;
    send(event('TEXT_MESSAGE_START', { messageId: state.textMessageId, role: 'assistant' }));
  };
  const closeText = () => {
    if (!state.textOpen) return;
    state.textOpen = false;
    send(event('TEXT_MESSAGE_END', { messageId: state.textMessageId }));
  };
  const onEvent = (item = {}) => {
    const type = String(item.type || '');
    if (type === 'start') {
      send(event('STATE_SNAPSHOT', { snapshot: { ...input.state, status: 'running', threadId: input.threadId, runId: input.runId } }));
      return;
    }
    if (type === 'thinking') {
      if (item.text) send(event('CUSTOM', { name: 'thinking', value: { text: String(item.text), step: item.step || 0 } }));
      return;
    }
    if (type === 'tool_start') {
      const toolCallId = String(item.id || id('tool'));
      state.toolCalls.set(toolCallId, { name: item.tool || 'tool', args: item.args || {} });
      send(event('TOOL_CALL_START', { toolCallId, toolCallName: item.tool || 'tool' }));
      send(event('TOOL_CALL_ARGS', { toolCallId, delta: JSON.stringify(item.args || {}) }));
      return;
    }
    if (type === 'tool_result') {
      const toolCallId = String(item.id || id('tool'));
      const meta = state.toolCalls.get(toolCallId) || {};
      state.toolCalls.delete(toolCallId);
      send(event('TOOL_CALL_END', { toolCallId }));
      send(event('TOOL_CALL_RESULT', {
        messageId: id('tool-result'),
        toolCallId,
        content: String(item.result == null ? '' : item.result),
        role: 'tool',
        ...(meta.name ? { toolName: meta.name } : {}),
        ...(item.ok === false ? { isError: true } : {}),
      }));
      return;
    }
    if (type === 'final') {
      const output = String(item.output || item.text || '');
      state.output = output;
      if (output) {
        ensureText();
        send(event('TEXT_MESSAGE_CONTENT', { messageId: state.textMessageId, delta: output }));
      }
      closeText();
      send(event('STATE_DELTA', { delta: [{ op: 'replace', path: '/status', value: item.ok === false ? 'error' : 'done' }] }));
      send(event('RUN_FINISHED', {
        threadId: input.threadId,
        runId: input.runId,
        result: { ok: item.ok !== false, output },
      }));
      state.finished = true;
      return;
    }
    if (type === 'error') {
      send(event('RUN_ERROR', { message: String(item.message || item.error || 'Agent error'), code: 'AGENT_ERROR' }));
      state.finished = true;
    }
  };
  return { state, onEvent, closeText };
}

async function handle(req, res, options = {}) {
  let input;
  try {
    const body = await options.readBody(req);
    input = runInput(JSON.parse(body || '{}'));
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: `Invalid AG-UI input: ${err.message}` }));
  }
  if (!input.text) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: 'AG-UI messages must contain a user message.' }));
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(options.headers || {}),
  });
  const send = (payload) => {
    if (!res.writableEnded) writeSse(res, payload);
  };
  send(event('RUN_STARTED', { threadId: input.threadId, runId: input.runId }));
  if (input.messages.length) send(event('MESSAGES_SNAPSHOT', { messages: input.messages }));

  const mapper = createMapper(input, send);
  let result;
  try {
    const runner = options.runner || ((text, ctx) => require('../orchestrator').run(text, ctx));
    result = await runner(input.text, {
      stream: true,
      approvalMode: options.approvalMode || 'auto',
      autoApprove: options.approvalMode !== 'manual',
      fullAccess: options.approvalMode === 'full',
      workspace: options.workspace,
      model: options.model,
      responseSchema: input.forwardedProps.responseSchema || input.forwardedProps.response_schema,
      onEvent: (item) => mapper.onEvent(item),
    });
    if (!mapper.state.finished) {
      mapper.onEvent({ type: 'final', ok: result?.success !== false, output: result?.output || result?.error || '' });
    }
  } catch (err) {
    mapper.onEvent({ type: 'error', message: err.message });
  } finally {
    mapper.closeText();
    if (!res.writableEnded) res.end();
  }
  return result;
}

module.exports = {
  event,
  writeSse,
  messageText,
  lastUserText,
  runInput,
  createMapper,
  handle,
};
