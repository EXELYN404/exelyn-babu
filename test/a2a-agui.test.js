'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const a2a = require('../agent/a2a');
const agui = require('../agent/agui');

function fakeService() {
  const listeners = new Map();
  const states = new Map();
  const emit = (id, event) => {
    const state = states.get(id);
    if (state) state.events.push(event);
    for (const listener of listeners.get(id) || []) listener(event);
  };
  return {
    start(options) {
      const id = `session-${states.size + 1}`;
      states.set(id, { id, status: 'running', events: [] });
      setTimeout(() => {
        emit(id, { type: 'start', input: options.input });
        emit(id, { type: 'tool_start', id: 'call-1', tool: 'read_file', args: { path: 'README.md' } });
        emit(id, { type: 'tool_result', id: 'call-1', tool: 'read_file', ok: true, result: 'ok' });
        emit(id, { type: 'final', ok: true, output: `done: ${options.input}` });
        states.get(id).status = 'done';
        emit(id, { type: 'session_end', status: 'done' });
      }, 0);
      return { ok: true, session: { id } };
    },
    subscribe(id, listener) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(listener);
      return () => listeners.get(id).delete(listener);
    },
    get(id) {
      const state = states.get(id);
      return state ? { ...state, events: state.events.slice() } : null;
    },
    cancel(id) {
      const state = states.get(id);
      if (state) state.status = 'cancelled';
      emit(id, { type: 'cancel' });
      return { ok: true };
    },
    steer(id, input) {
      emit(id, { type: 'steer', input });
      return { ok: true };
    },
  };
}

test('A2A agent card advertises discovery, streaming, and skills', () => {
  const card = a2a.agentCard('https://agent.example.com');
  assert.equal(card.protocolVersion, '1.0.0');
  assert.equal(card.url, 'https://agent.example.com/a2a');
  assert.equal(card.capabilities.streaming, true);
  assert.ok(card.skills.some((skill) => skill.id === 'software-engineering'));
  assert.ok(card.extensions.some((extension) => extension.uri.includes('/proof/')));
  assert.ok(card.defaultInputModes.includes('text/plain'));
});

test('A2A SendMessage creates a task, streams session events, and returns a completed task', async () => {
  const service = fakeService();
  const response = await a2a.handleRpc({
    jsonrpc: '2.0',
    id: 'rpc-1',
    method: 'SendMessage',
    params: { message: a2a.userMessage('verify the build') },
  }, { sessionService: service, timeoutMs: 5000 });

  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.id, 'rpc-1');
  assert.equal(response.result.task.status.state, 'TASK_STATE_COMPLETED');
  assert.equal(response.result.task.artifacts[0].parts[0].text, 'done: verify the build');
  assert.ok(response.result.task.history.some((message) => message.role === 'ROLE_USER'));
  assert.ok(response.result.task.history.some((message) => message.role === 'ROLE_AGENT'));
});

test('A2A GetTask, ListTasks, and CancelTask use the task store', async () => {
  const service = fakeService();
  const sent = await a2a.handleRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'SendMessage',
    params: { message: a2a.userMessage('list tasks') },
  }, { sessionService: service, timeoutMs: 5000 });
  const id = sent.result.task.id;

  const got = await a2a.handleRpc({ jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id } });
  assert.equal(got.result.id, id);

  const listed = await a2a.handleRpc({ jsonrpc: '2.0', id: 3, method: 'ListTasks', params: { pageSize: 10 } });
  assert.ok(listed.result.tasks.some((task) => task.id === id));

  const pending = await a2a.handleRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'SendMessage',
    params: { message: a2a.userMessage('cancel me'), configuration: { returnImmediately: true } },
  }, { sessionService: service, timeoutMs: 5000 });
  const pendingId = pending.result.task.id;
  const canceled = await a2a.handleRpc({ jsonrpc: '2.0', id: 5, method: 'CancelTask', params: { id: pendingId } }, { sessionService: service });
  assert.equal(canceled.result.status.state, 'TASK_STATE_CANCELED');
});

test('A2A returns JSON-RPC errors for missing tasks and unsupported push notifications', async () => {
  const missing = await a2a.handleRpc({ jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: 'missing' } });
  assert.equal(missing.error.code, -32001);

  const push = await a2a.handleRpc({ jsonrpc: '2.0', id: 2, method: 'CreateTaskPushNotificationConfig', params: {} });
  assert.equal(push.error.code, -32003);
});

test('AG-UI input maps messages and mapper emits standard events', () => {
  const input = agui.runInput({
    threadId: 'thread-1',
    runId: 'run-1',
    messages: [{ role: 'user', content: 'check the page' }],
  });
  assert.equal(input.text, 'check the page');
  assert.equal(input.threadId, 'thread-1');

  const events = [];
  const mapper = agui.createMapper(input, (event) => events.push(event));
  mapper.onEvent({ type: 'start' });
  mapper.onEvent({ type: 'thinking', text: 'plan' });
  mapper.onEvent({ type: 'tool_start', id: 'tool-1', tool: 'browser_open', args: { url: 'http://localhost' } });
  mapper.onEvent({ type: 'tool_result', id: 'tool-1', tool: 'browser_open', ok: true, result: 'opened' });
  mapper.onEvent({ type: 'final', ok: true, output: 'verified' });

  const types = events.map((event) => event.type);
  assert.ok(types.includes('STATE_SNAPSHOT'));
  assert.ok(types.includes('CUSTOM'));
  assert.ok(types.includes('TOOL_CALL_START'));
  assert.ok(types.includes('TOOL_CALL_ARGS'));
  assert.ok(types.includes('TOOL_CALL_END'));
  assert.ok(types.includes('TOOL_CALL_RESULT'));
  assert.ok(types.includes('TEXT_MESSAGE_START'));
  assert.ok(types.includes('TEXT_MESSAGE_CONTENT'));
  assert.ok(types.includes('RUN_FINISHED'));
});

test('AG-UI handle streams a run with a fake runner', async () => {
  const chunks = [];
  const res = {
    writableEnded: false,
    writeHead() {},
    write(chunk) { chunks.push(String(chunk)); },
    end() { this.writableEnded = true; },
  };
  const req = {};
  const result = await agui.handle(req, res, {
    readBody: async () => JSON.stringify({
      threadId: 'thread-2',
      runId: 'run-2',
      messages: [{ role: 'user', content: 'run it' }],
    }),
    runner: async (text, ctx) => {
      ctx.onEvent({ type: 'thinking', text: 'working' });
      return { success: true, output: `ok: ${text}` };
    },
  });
  assert.equal(result.success, true);
  const body = chunks.join('');
  assert.match(body, /RUN_STARTED/);
  assert.match(body, /TEXT_MESSAGE_CONTENT/);
  assert.match(body, /RUN_FINISHED/);
  assert.equal(res.writableEnded, true);
});


test('remote server exposes agent card, A2A JSON-RPC, and AG-UI SSE', async () => {
  const remote = require('../server/remote');
  const service = fakeService();
  const { server, port } = await remote.createServer({
    port: 0,
    sessionService: service,
    runner: async (text, ctx) => {
      ctx.onEvent({ type: 'thinking', text: 'working' });
      return { success: true, output: `ok: ${text}` };
    },
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    const cardResponse = await fetch(`${base}/.well-known/agent-card.json`);
    assert.equal(cardResponse.status, 200);
    const card = await cardResponse.json();
    assert.equal(card.protocolVersion, '1.0.0');
    assert.equal(card.url, `${base}/a2a`);

    const a2aResponse = await fetch(`${base}/a2a`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'SendMessage',
        params: { message: a2a.userMessage('http task') },
      }),
    });
    assert.equal(a2aResponse.status, 200);
    const a2aBody = await a2aResponse.json();
    assert.equal(a2aBody.result.task.status.state, 'TASK_STATE_COMPLETED');

    const aguiResponse = await fetch(`${base}/agui`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({
        threadId: 'thread-http',
        runId: 'run-http',
        messages: [{ role: 'user', content: 'http agui' }],
      }),
    });
    assert.equal(aguiResponse.status, 200);
    assert.match(aguiResponse.headers.get('content-type') || '', /text\/event-stream/);
    const stream = await aguiResponse.text();
    assert.match(stream, /RUN_STARTED/);
    assert.match(stream, /RUN_FINISHED/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
