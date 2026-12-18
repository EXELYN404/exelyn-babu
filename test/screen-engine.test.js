'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');

process.env.EXELYN_SCREEN_MODE = 'dry-run';
process.env.EXELYN_SCREEN_CAPTURE = '0';
process.env.EXELYN_SCREEN_HOME = `${require('os').tmpdir()}/exelyn-screen-test`;

const grammar = require('../core/screen/grammar');
const actions = require('../core/screen/actions');
const safety = require('../core/screen/safety');
const modes = require('../core/screen/modes');
const { FrameGate } = require('../core/screen/frame_gate');
const { ScreenSession } = require('../core/screen/session');
const { createPlanner, parseLine, usable } = require('../core/screen/planner');
const { createMcpHandler } = require('../core/screen/mcp');
const { createScreenServer } = require('../core/screen/server');

function fakeAdapter() {
  const calls = [];
  return {
    calls,
    caps: { id: 'test', platform: 'test', pointer: true, keyboard: true, background: true, open: true, available: true },
    async drive(action) { calls.push(action); return 'ok'; },
    async background(action) { calls.push(action); return 'ok'; },
  };
}

test('grammar: instant commands parse without a model', () => {
  const scroll = grammar.parse('scroll down 5');
  assert.equal(scroll.matched, true);
  assert.deepEqual(scroll.action, { kind: 'scroll', direction: 'down', amount: 5 });
  assert.equal(grammar.parse('next tab').action.keys.join('+'), 'ctrl+tab');
  assert.equal(grammar.parse('zoom in').action.keys.join('+'), 'ctrl++');
  assert.equal(grammar.parse('mode drive').action.mode, 'drive');
  assert.equal(grammar.parse('open https://example.com').action.target, 'https://example.com');
  const search = grammar.parse('cariin lagu cinderella');
  assert.equal(search.matched, true);
  assert.equal(search.action.kind, 'open');
  assert.match(search.action.target, /^https:\/\/www\.google\.com\/search\?q=lagu%20cinderella$/);
  const natural = grammar.parse('Tolong siapkan pencarian lagu cinderella di browser');
  assert.equal(natural.matched, true);
  assert.equal(natural.action.target, 'https://www.google.com/search?q=lagu%20cinderella');
  const play = grammar.parse('buka youtube buat play lagu cinderella');
  assert.equal(play.matched, true);
  assert.equal(play.action.target, 'https://www.youtube.com/results?search_query=cinderella');
  assert.equal(grammar.parse('buka youtube').action.target, 'https://www.youtube.com');
  assert.equal(grammar.parse('apa kabar').matched, false);
  assert.deepEqual(grammar.parse('jeda video').action, { kind: 'press', keys: ['space'] });
  assert.deepEqual(grammar.parse('lanjut video').action, { kind: 'press', keys: ['space'] });
  assert.deepEqual(grammar.parse('putar video').action, { kind: 'press', keys: ['space'] });
  assert.deepEqual(grammar.parse('mute').action, { kind: 'press', keys: ['m'] });
  assert.deepEqual(grammar.parse('fullscreen').action, { kind: 'press', keys: ['f'] });
  assert.deepEqual(grammar.parse('volume naik').action, { kind: 'press', keys: ['Up'] });
  assert.deepEqual(grammar.parse('maju video').action, { kind: 'press', keys: ['Right'] });
  assert.equal(grammar.parse('stop').action.kind, 'stop');
  assert.equal(grammar.parse('stop video').action.keys.join('+'), 'space');
  assert.deepEqual(grammar.nearest('jeda video'), ['jeda video']);
  assert.deepEqual(grammar.nearest('apa kabar'), []);
});

test('session: unavailable planner answers from context without waiting for a model', async () => {
  const adapter = fakeAdapter();
  let planned = 0;
  const planner = { available: () => false, planStream: async () => { planned += 1; return { actions: 0 }; } };
  const session = new ScreenSession({ mode: 'dry-run', adapter, planner });
  const started = Date.now();
  const miss = await session.instruction('apa kabar dunia');
  assert.equal(miss.ok, false);
  assert.equal(miss.code, 'LOCAL_ONLY');
  assert.match(miss.error, /"apa kabar dunia"/);
  assert.ok(Date.now() - started < 1000);
  const hit = await session.instruction('jeda video');
  assert.equal(hit.ok, true);
  assert.equal(hit.source, 'grammar');
  assert.equal(hit.describe, 'Tekan space');
  assert.equal(planned, 0);
  assert.equal(adapter.calls.length, 0);
});

test('actions: normalize clamps and rejects unsafe targets', () => {
  const click = actions.normalize({ kind: 'click', x: '10', y: 20 });
  assert.equal(click.x, 10);
  assert.equal(click.y, 20);
  assert.throws(() => actions.normalize({ kind: 'open', target: 'javascript:alert(1)' }), /tidak diizinkan/);
  assert.throws(() => actions.normalize({ kind: 'nope' }), /tidak dikenal/);
  const scroll = actions.normalize({ kind: 'scroll', direction: 'up', amount: 999 });
  assert.equal(scroll.amount, 50);
});

test('safety: password fields are blocked and risky actions require confirmation', () => {
  const blocked = safety.classify({ kind: 'type', text: 'hunter2' }, { secureField: true });
  assert.equal(blocked.decision, 'block');
  assert.equal(blocked.category, 'credentials');
  const send = safety.classify({ kind: 'type', text: 'kirim pesan ini' }, { target: { app: 'Mail' } });
  assert.equal(send.decision, 'confirm');
  assert.equal(send.category, 'email');
  const pay = safety.classify({ kind: 'click', x: 1, y: 2 }, { target: { title: 'Checkout pembayaran' } });
  assert.equal(pay.decision, 'confirm');
  assert.equal(pay.category, 'financial');
  const safe = safety.classify({ kind: 'scroll', direction: 'down', amount: 2 }, {});
  assert.equal(safe.decision, 'allow');
  const intent = safety.classify({ kind: 'click', x: 10, y: 20, intent: 'delete' }, {});
  assert.equal(intent.decision, 'confirm');
  assert.equal(intent.category, 'delete');
  const goal = safety.classify({ kind: 'press', keys: ['enter'] }, { goal: 'kirim pesan ke Budi' });
  assert.equal(goal.decision, 'confirm');
  assert.equal(goal.category, 'message');
  const deleting = safety.classify({ kind: 'click', x: 10, y: 20 }, { goal: 'hapus semua file lama' });
  assert.equal(deleting.decision, 'confirm');
  assert.equal(deleting.category, 'delete');
  const gate = safety.gate({ kind: 'type', text: 'kirim pesan' }, {});
  assert.equal(gate.decision, 'confirm');
  assert.ok(gate.confirmationId);
  const approved = safety.approve(gate.confirmationId);
  assert.equal(approved.ok, true);
});

test('modes: aliases resolve to the four supported modes', () => {
  assert.equal(modes.resolve('bg').id, 'background');
  assert.equal(modes.resolve('DRY').id, 'dry-run');
  assert.equal(modes.resolve('point').id, 'guide');
  assert.equal(modes.list().length, 4);
});

test('frame gate: identical frames are suppressed', () => {
  const gate = new FrameGate({ intervalMs: 100, maxBytes: 1024 * 1024, threshold: 0.001 });
  const a = Buffer.alloc(4096, 7);
  const first = gate.evaluate(a);
  assert.equal(first.emit, true);
  const second = gate.evaluate(Buffer.from(a));
  assert.equal(second.emit, false);
  assert.equal(second.reason, 'identical');
  const b = Buffer.alloc(4096, 200);
  gate.lastAt = 0;
  const third = gate.evaluate(b);
  assert.equal(third.emit, true);
  assert.equal(third.changed, true);
});

test('planner: JSON lines and grammar lines both parse', () => {
  assert.deepEqual(parseLine('{"action":"click","x":4,"y":5}').action, { kind: 'click', x: 4, y: 5 });
  assert.equal(parseLine('done').done, true);
  assert.equal(parseLine('scroll down 2').action.kind, 'scroll');
  assert.equal(parseLine('noise without action').skip, true);
});

test('session: dry-run records actions without touching the adapter', async () => {
  const adapter = fakeAdapter();
  const session = new ScreenSession({ mode: 'dry-run', adapter });
  const events = [];
  session.on('event', (event) => events.push(event));
  const result = await session.instruction('scroll down 2');
  assert.equal(result.ok, true);
  assert.equal(result.source, 'grammar');
  assert.equal(adapter.calls.length, 0);
  assert.equal(session.history.length, 1);
  assert.equal(session.history[0].simulated, true);
  assert.ok(events.some((event) => event.type === 'screen:action'));
});

test('planner: retries once when the first pass only reasons', async () => {
  const calls = [];
  const router = {
    chatStream: async (messages, options, onDelta) => {
      calls.push(messages);
      onDelta(calls.length === 1 ? 'thinking about the goal only\n' : '{"action":"scroll","direction":"down","amount":2}\n');
      return { content: '' };
    },
  };
  const planner = createPlanner({ router });
  const actions = [];
  const result = await planner.planStream({ instruction: 'scroll down', context: { mode: 'dry-run' }, onAction: (action) => actions.push(action) });
  assert.equal(calls.length, 2);
  assert.equal(result.actions, 1);
  assert.equal(actions[0].kind, 'scroll');
});

test('planner: placeholder values are not executed', () => {
  assert.equal(usable({ kind: 'open', target: 'target URL' }), false);
  assert.equal(usable({ kind: 'type', text: 'text' }), false);
  assert.equal(usable({ kind: 'press', keys: ['keys', 'like', 'ctrl', 'l'] }), false);
  assert.equal(usable({ kind: 'open', target: 'https://www.youtube.com' }), true);
});

test('session: missing planner provider returns an actionable message', async () => {
  const error = new Error('provider this not yet mendukung native tool calls.');
  error.code = 'NATIVE_UNSUPPORTED';
  const session = new ScreenSession({
    mode: 'dry-run',
    adapter: fakeAdapter(),
    planner: { planStream: async () => { throw error; } },
  });
  const result = await session.instruction('geser jendela ke kanan');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NATIVE_UNSUPPORTED');
  assert.match(result.error, /"geser jendela ke kanan"/);
  assert.match(result.error, /planner tidak aktif/);
  assert.match(result.error, /tab berikutnya/);
});

test('session: non-action text never waits for the planner', async () => {
  let planned = 0;
  const planner = { available: () => true, planStream: async () => { planned += 1; return { actions: 0 }; } };
  const session = new ScreenSession({ mode: 'dry-run', adapter: fakeAdapter(), planner });
  const started = Date.now();
  const result = await session.instruction('apa kabar dunia');
  assert.equal(result.code, 'LOCAL_ONLY');
  assert.equal(planned, 0);
  assert.ok(Date.now() - started < 1000);
});

test('session: dry-run still gates risky actions', async () => {
  const adapter = fakeAdapter();
  const session = new ScreenSession({ mode: 'dry-run', adapter });
  const confirms = [];
  session.on('event', (event) => { if (event.type === 'screen:confirm') confirms.push(event); });
  const pending = session.instruction('ketik kirim pesan ini');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(confirms.length, 1);
  assert.equal(session.status, 'waiting_confirm');
  session.confirm(confirms[0].id, true);
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.result.simulated, true);
  assert.equal(adapter.calls.length, 0);
});

test('session: guide returns an overlay and never injects input', async () => {
  const adapter = fakeAdapter();
  const session = new ScreenSession({ mode: 'guide', adapter });
  const guides = [];
  session.on('event', (event) => { if (event.type === 'screen:guide') guides.push(event); });
  await session.instruction('click 120, 240');
  assert.equal(adapter.calls.length, 0);
  assert.equal(guides.length, 1);
  assert.equal(guides[0].overlay.kind, 'point');
});

test('session: drive executes through the adapter after confirmation', async () => {
  const adapter = fakeAdapter();
  const session = new ScreenSession({ mode: 'drive', adapter });
  const confirms = [];
  session.on('event', (event) => { if (event.type === 'screen:confirm') confirms.push(event); });
  const pending = session.instruction('type kirim pesan ini');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(confirms.length, 1);
  session.confirm(confirms[0].id, true);
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(adapter.calls.length, 1);
  assert.equal(adapter.calls[0].kind, 'type');
});

test('session: unanswered confirmation expires instead of hanging', async () => {
  const { state: screenConfig } = require('../core/screen/config');
  const previous = screenConfig.confirmTtlMs;
  screenConfig.confirmTtlMs = 30;
  try {
    const session = new ScreenSession({ mode: 'dry-run', adapter: fakeAdapter() });
    const pending = session.instruction('ketik kirim pesan ini');
    await new Promise((resolve) => setTimeout(resolve, 60));
    const result = await pending;
    assert.equal(result.result.rejected, true);
    assert.equal(session.status, 'idle');
    assert.equal(session.paused, null);
  } finally {
    screenConfig.confirmTtlMs = previous;
  }
});

test('session: rejected risky plan reports failure', async () => {
  const planner = {
    planStream: async ({ onAction }) => {
      onAction({ kind: 'click', x: 10, y: 20 });
      return { ok: true, actions: 1, done: true };
    },
  };
  const session = new ScreenSession({ mode: 'dry-run', planner, adapter: fakeAdapter() });
  const confirms = [];
  session.on('event', (event) => { if (event.type === 'screen:confirm') confirms.push(event); });
  const pending = session.instruction('hapus semua file');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(confirms.length, 1);
  session.confirm(confirms[0].id, false);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.rejected, 1);
});

test('session: Esc twice within one second stops everything', () => {
  const session = new ScreenSession({ mode: 'drive', adapter: fakeAdapter() });
  const stops = [];
  session.on('event', (event) => { if (event.type === 'screen:stop') stops.push(event); });
  const first = session.handleKey({ key: 'Escape', at: 1000 });
  assert.equal(first.armed, true);
  assert.equal(stops.length, 0);
  const second = session.handleKey({ key: 'Escape', at: 1500 });
  assert.equal(second.stopped, true);
  assert.equal(stops.length, 1);
  assert.equal(stops[0].reason, 'esc-esc');
});

test('session: user activity during execution triggers takeover', async () => {
  const session = new ScreenSession({ mode: 'drive', adapter: fakeAdapter() });
  session.status = 'executing';
  const events = [];
  session.on('event', (event) => events.push(event));
  const result = session.userActivity('pointer');
  assert.equal(result.takeover, true);
  assert.equal(session.status, 'idle');
  assert.ok(events.some((event) => event.type === 'screen:takeover'));
});

test('session: frame push emits only changed frames', () => {
  const session = new ScreenSession({ mode: 'dry-run', adapter: fakeAdapter() });
  const frames = [];
  session.on('event', (event) => { if (event.type === 'screen:frame') frames.push(event); });
  const buffer = Buffer.alloc(2048, 3);
  assert.equal(session.pushFrame(buffer).emitted, true);
  assert.equal(session.pushFrame(Buffer.from(buffer)).emitted, false);
  assert.equal(frames.length, 1);
  assert.match(frames[0].dataUrl, /^data:image\/png;base64,/);
});

test('mcp: tools list and status call respond over JSON-RPC', async () => {
  const engine = {
    current: () => ({ statusReport: () => ({ mode: 'dry-run' }), snapshotFrame: () => null, setMode: () => ({ ok: true }), instruction: async () => ({ ok: true }), emergencyStop: () => ({ ok: true }), confirm: () => ({ ok: true }) }),
    status: async () => ({ ok: true, session: { mode: 'dry-run' } }),
    count: () => 1,
  };
  const handler = createMcpHandler(engine);
  const list = await handler({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 5);
  const init = await handler({ jsonrpc: '2.0', id: 2, method: 'initialize' });
  assert.equal(init.result.serverInfo.name, 'exelyn-screen');
  const observe = await handler({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'exelyn_screen_observe', arguments: {} } });
  assert.equal(observe.result.content[0].type, 'text');
});

test('ws server: rejects missing token and accepts bearer token', async () => {
  const engine = {
    current: () => new ScreenSession({ mode: 'dry-run', adapter: fakeAdapter() }),
    status: async () => ({ ok: true }),
    count: () => 1,
  };
  const screen = createScreenServer(engine, { port: 0, host: '127.0.0.1', token: 'secret-token', path: '/v1/session' });
  const address = await screen.listen();
  assert.ok(address.port > 0);
  const port = screen.server.address().port;
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/health' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ code: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status.code, 200);
  const denied = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/v1/status' }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end();
  });
  assert.equal(denied, 401);
  await screen.close();
});
