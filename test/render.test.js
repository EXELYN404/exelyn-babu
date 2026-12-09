'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderFrame, renderMarkdown } = require('../tui/render');
const commands = require('../tui/commands');
const { visibleWidth, stripAnsi } = require('../tui/text');

function baseState(overrides = {}) {
  return {
    screen: 'chat',
    mode: 'chat',
    busy: false,
    busyLabel: '',
    spinner: 0,
    messages: [],
    session: { title: 'Sesi baru', updatedAt: new Date().toISOString(), messages: [] },
    sessions: [],
    input: { text: '', cursor: 0 },
    scroll: 0,
    toast: null,
    status: {
      agentName: 'Exelyn Babu',
      workspace: '/workspace/exelyn-babu',
      version: 'v1.1.0',
      provider: 'groq',
      model: 'llama-3.3-70b',
      online: true,
      memory: { short: 3, long: 10, skills: 2 },
      sessionMessages: 0,
      sessionTitle: 'Sesi baru',
      toolCount: 11,
      daemon: false,
      crewDaemon: { running: false },
      gateways: { telegram: { running: false }, whatsapp: { running: false } },
    },
    commandList: commands.list(),
    overlay: null,
    activity: [],
    steps: [],
    ...overrides,
  };
}

function assertFrame(frame, cols, rows) {
  assert.equal(frame.lines.length, rows, `expected ${rows} lines`);
  for (const line of frame.lines) {
    assert.ok(visibleWidth(line) <= cols, `line overflows ${cols}: ${JSON.stringify(stripAnsi(line))}`);
  }
  if (frame.cursor.visible) {
    assert.ok(frame.cursor.row >= 0 && frame.cursor.row < rows, 'cursor row in range');
    assert.ok(frame.cursor.col >= 0 && frame.cursor.col < cols, 'cursor col in range');
  }
}

test('welcome frame is safe at mobile and desktop sizes', () => {
  for (const [cols, rows] of [[20, 10], [40, 20], [80, 24], [100, 32], [120, 40]]) {
    const frame = renderFrame(baseState(), { cols, rows });
    assertFrame(frame, cols, rows);
    const plain = stripAnsi(frame.lines.join('\n'));
    assert.match(plain, /EXELYN AGENT/);
    assert.match(plain, /Tulis pesan/);
  }
});

test('header reflects online and offline state', () => {
  const online = renderFrame(baseState(), { cols: 100, rows: 24 });
  assert.match(stripAnsi(online.lines.join('\n')), /online/);
  const offline = renderFrame(
    baseState({ status: { ...baseState().status, online: false } }),
    { cols: 100, rows: 24 }
  );
  assert.match(stripAnsi(offline.lines.join('\n')), /offline/);
});

test('fixed header stays above the conversation', () => {
  const welcome = renderFrame(baseState(), { cols: 100, rows: 24 });
  const chat = renderFrame(
    baseState({
      messages: [
        { role: 'user', content: 'halo', ts: Date.now() },
        { role: 'assistant', content: 'Hai, saya Exelyn Babu.', ts: Date.now() },
      ],
    }),
    { cols: 100, rows: 24 }
  );
  assert.deepEqual(chat.lines.slice(0, 1), welcome.lines.slice(0, 1));
  const header = stripAnsi(chat.lines[0]);
  assert.match(header, /EXELYN AGENT/);
  assert.match(header, /workspace/);
  assert.match(header, /groq/);
});

test('transcript renders user, assistant, and code blocks without overflow', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'tolong jelaskan TUI ini', ts: Date.now() },
      {
        role: 'assistant',
        name: 'Exelyn Babu',
        content: 'Ini penjelasan singkat.\n\n```js\nconst x = 1;\n```\n\n- satu\n- dua',
        ts: Date.now(),
      },
    ],
  });
  for (const [cols, rows] of [[40, 20], [100, 32]]) {
    const frame = renderFrame(state, { cols, rows });
    assertFrame(frame, cols, rows);
    const plain = stripAnsi(frame.lines.join('\n'));
    assert.match(plain, /YOU/);
    assert.match(plain, /EXELYN AGENT/);
    assert.match(plain, /const x = 1/);
  }
});

test('markdown renderer handles headings, lists, quotes, and fences', () => {
  const lines = renderMarkdown('# Judul\n\n> kutipan\n\n- satu\n\n```js\nconst a = 1;\n```', 40);
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /Judul/);
  assert.match(plain, /kutipan/);
  assert.match(plain, /satu/);
  assert.match(plain, /const a = 1/);
  assert.match(plain, /```js/);
  assert.match(plain, /```/);
});

test('busy frame shows spinner label and step progress', () => {
  const state = baseState({
    busy: true,
    busyLabel: 'menghubungi groq',
    steps: [
      { role: 'planner', status: 'done' },
      { role: 'builder', status: 'running' },
    ],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /menghubungi groq/);
  assert.match(plain, /planner/);
  assert.match(plain, /builder/);
});

test('palette overlay renders and stays inside the frame', () => {
  const overlay = {
    type: 'palette',
    title: 'Command palette',
    query: 'stat',
    items: [
      { name: 'status', description: 'Status provider, memory, daemon, dan sesi' },
      { name: 'stats', description: 'Statistik request, build, research, dan uptime' },
    ],
    index: 0,
    footer: '↑↓ pilih · ⏎ jalankan · esc tutup',
  };
  const frame = renderFrame(baseState({ overlay }), { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /Command palette/);
  assert.match(plain, /status/);
  assert.match(plain, /stats/);
});

test('item overlay and body overlay render without overflow', () => {
  const itemOverlay = {
    type: 'items',
    title: 'Sesi',
    items: [
      { label: 'refactor API', description: '12 pesan · 2m lalu', active: true },
      { label: 'debug worker', description: '4 pesan · 1j lalu' },
    ],
    index: 1,
    footer: '↑↓ pilih · ⏎ buka',
  };
  const bodyOverlay = {
    type: 'body',
    title: 'Status',
    body: ['provider groq', 'memory 3 short', 'daemon mati'],
    footer: 'esc tutup',
  };
  for (const overlay of [itemOverlay, bodyOverlay]) {
    const frame = renderFrame(baseState({ overlay }), { cols: 80, rows: 24 });
    assertFrame(frame, 80, 24);
  }
});

test('long overlay body lines wrap instead of being cut at narrow widths', () => {
  const overlay = {
    type: 'body',
    title: 'Detail',
    body: ['Arsitektur modular multi-agent dengan orchestrator, RAG, memory, crew, dan gateway.'],
    footer: 'esc tutup',
  };
  const frame = renderFrame(baseState({ overlay }), { cols: 40, rows: 20 });
  assertFrame(frame, 40, 20);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /gateway/);
});

test('input box grows for multi-line input and keeps the cursor inside', () => {
  const state = baseState({ input: { text: 'baris satu\nbaris dua', cursor: 20 } });
  const frame = renderFrame(state, { cols: 80, rows: 24 });
  assertFrame(frame, 80, 24);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /baris satu/);
  assert.match(plain, /baris dua/);
});

test('narrow layout does not show the sidebar', () => {
  const frame = renderFrame(baseState(), { cols: 40, rows: 20 });
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.doesNotMatch(plain, /SHORTCUT/);
});

test('message blocks use background shading and a left accent instead of chat boxes', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'halo', ts: Date.now() },
      { role: 'assistant', name: 'Exelyn Babu', content: 'Hai.', ts: Date.now() },
    ],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  const raw = frame.lines.join('\n');
  const plain = stripAnsi(raw);
  assert.match(raw, /48;5;236/);
  assert.match(raw, /48;5;234/);
  assert.match(plain, /┃/);
  assert.doesNotMatch(plain, /╭/);
  assert.match(plain, /YOU/);
  assert.match(plain, /EXELYN AGENT/);
  assert.match(plain, /groq · llama-3.3-70b/);
});

test('tool cards stay compact until Ctrl+O expands the output', () => {
  const message = {
    role: 'tool',
    name: 'list_files',
    content: '{"path":"."}',
    toolStatus: 'done',
    durationMs: 42,
    result: 'SECRET_TOOL_OUTPUT',
  };
  const collapsed = renderFrame(baseState({ messages: [message] }), { cols: 100, rows: 32 });
  const collapsedPlain = stripAnsi(collapsed.lines.join('\n'));
  assert.match(collapsedPlain, /list_files/);
  assert.match(collapsedPlain, /path="\."/);
  assert.match(collapsedPlain, /0\.0s/);
  assert.match(collapsedPlain, /Ctrl\+O/);
  assert.doesNotMatch(collapsedPlain, /SECRET_TOOL_OUTPUT/);

  const expanded = renderFrame(baseState({ messages: [{ ...message, expanded: true }] }), { cols: 100, rows: 32 });
  assert.match(stripAnsi(expanded.lines.join('\n')), /SECRET_TOOL_OUTPUT/);
});

test('guardrail notices use a distinct warning block', () => {
  const frame = renderFrame(
    baseState({
      messages: [
        { role: 'system', content: 'Guardrail: jangan ulangi tool yang sama.', guardrailBase: 'Guardrail: jangan ulangi tool yang sama.' },
      ],
    }),
    { cols: 100, rows: 24 }
  );
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /GUARDRAIL/);
  assert.match(plain, /jangan ulangi tool/);
});

test('sticky input footer carries the requested shortcut hint', () => {
  const frame = renderFrame(baseState({ input: { text: 'halo', cursor: 4 } }), { cols: 100, rows: 24 });
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /Enter kirim/);
  assert.match(plain, /Ctrl\+O buka detail tool/);
  assert.match(plain, /Ctrl\+K menu/);
  assert.match(plain, /\/help/);
  assert.match(plain, /┃/);
});

test('block layout stays within a 20-column terminal', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'halo dari layar sempit', ts: Date.now() },
      { role: 'assistant', name: 'Exelyn Babu', content: 'Siap. Saya akan cek file.', ts: Date.now() },
      { role: 'tool', name: 'list_files', content: '{"path":"."}', toolStatus: 'done', durationMs: 10, result: 'a\nb' },
      { role: 'system', content: 'Guardrail: ulangi.', guardrailBase: 'Guardrail: ulangi.' },
    ],
  });
  const frame = renderFrame(state, { cols: 20, rows: 16 });
  assertFrame(frame, 20, 16);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /EXELYN/);
  assert.match(plain, /list_files/);
});
