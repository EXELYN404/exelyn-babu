'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderFrame, renderMarkdown, approvalActions } = require('../tui/render');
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
    session: { title: 'New session', updatedAt: new Date().toISOString(), messages: [] },
    sessions: [],
    input: { text: '', cursor: 0 },
    scroll: 0,
    toast: null,
    status: {
      agentName: 'Exelyn Babu',
      version: 'v1.1.0',
      provider: 'groq',
      model: 'llama-3.3-70b',
      online: true,
      memory: { short: 3, long: 10, skills: 2 },
      sessionMessages: 0,
      sessionTitle: 'New session',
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

test('empty frame is safe at mobile and desktop sizes without a welcome page', () => {
  for (const [cols, rows] of [[20, 10], [40, 20], [80, 24], [100, 32], [120, 40]]) {
    const frame = renderFrame(baseState(), { cols, rows });
    assertFrame(frame, cols, rows);
    const plain = stripAnsi(frame.lines.join('\n'));
    assert.match(plain, /EXELYN BABU/);
    assert.match(plain, /Write a messag/);
    assert.doesNotMatch(plain, /terminal intelligence|workspace.*ready|plan first/i);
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

test('banner stays fixed above the conversation', () => {
  const empty = renderFrame(baseState(), { cols: 100, rows: 24 });
  const chat = renderFrame(
    baseState({
      messages: [
        { role: 'user', content: 'halo', ts: Date.now() },
        { role: 'assistant', content: 'Hai, saya Exelyn Babu.', ts: Date.now() },
      ],
    }),
    { cols: 100, rows: 24 }
  );
  assert.deepEqual(chat.lines.slice(0, 3), empty.lines.slice(0, 3));
  assert.match(stripAnsi(chat.lines.slice(0, 3).join('\n')), /░█▀▀░█░█/);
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
    assert.match(plain, /Exelyn Babu/);
    assert.match(plain, /const x = 1/);
    if (cols >= 100) assert.match(plain, /You/);
  }
});

test('markdown renderer handles headings, lists, quotes, and fences', () => {
  const lines = renderMarkdown('# Judul\n\n> kutipan\n\n- satu\n\n```js\nconst a = 1;\n```', 40);
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /Judul/);
  assert.match(plain, /kutipan/);
  assert.match(plain, /satu/);
  assert.match(plain, /const a = 1/);
  assert.match(plain, /┌ js/);
  assert.match(plain, /└/);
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

test('tall multi-line input scrolls inside the composer and keeps the cursor in the box', () => {
  const text = Array.from({ length: 40 }, (_, index) => `baris ${index + 1}`).join('\n');
  for (const [cols, rows] of [[80, 24], [20, 10], [40, 20]]) {
    const frame = renderFrame(baseState({ input: { text, cursor: 0 } }), { cols, rows });
    assertFrame(frame, cols, rows);
    const top = frame.lines.findIndex((line) => stripAnsi(line).startsWith('╭'));
    const bottom = frame.lines.findIndex((line) => stripAnsi(line).startsWith('╰'));
    assert.ok(top >= 0 && bottom > top, 'composer borders stay visible');
    assert.ok(frame.cursor.row > top && frame.cursor.row < bottom, 'cursor stays inside the composer');
    const plain = stripAnsi(frame.lines.join('\n'));
    assert.match(plain, /baris 1/);
    assert.doesNotMatch(plain, /baris 40/);
  }

  const tail = renderFrame(baseState({ input: { text, cursor: text.length } }), { cols: 80, rows: 24 });
  assertFrame(tail, 80, 24);
  const tailTop = tail.lines.findIndex((line) => stripAnsi(line).startsWith('╭'));
  const tailBottom = tail.lines.findIndex((line) => stripAnsi(line).startsWith('╰'));
  assert.ok(tail.cursor.row > tailTop && tail.cursor.row < tailBottom, 'tail cursor stays inside the composer');
  const tailPlain = stripAnsi(tail.lines.join('\n'));
  assert.match(tailPlain, /baris 40/);
  assert.match(tailPlain, /40\/40/);
});

test('streaming thinking shows live elapsed time and the real working label', () => {
  const state = baseState({
    busy: false,
    busyLabel: 'Langkah 3 · Implement the minimal change · edit_file → ok',
    messages: [
      { role: 'user', content: 'perbaiki', ts: Date.now() },
      { role: 'thinking', content: '', streaming: true, startedAt: Date.now() - 4200, ts: Date.now() - 4200 },
    ],
  });
  const frame = renderFrame(state, { cols: 80, rows: 24 });
  assertFrame(frame, 80, 24);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /Thinking/);
  assert.match(plain, /4\.[0-9]s · live/);
  assert.match(plain, /Langkah 3 · Implement the minimal change/);
  assert.doesNotMatch(plain, /planning steps/);
});

test('narrow layout does not show the sidebar', () => {
  const frame = renderFrame(baseState(), { cols: 40, rows: 20 });
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.doesNotMatch(plain, /SHORTCUT/);
});

test('transcript overscroll is clamped to the available history', () => {
  const content = Array.from({ length: 120 }, (_, index) => `line ${index + 1}`).join('\n');
  const frame = renderFrame(baseState({
    scroll: 9999,
    messages: [{ role: 'assistant', name: 'Exelyn Babu', content, ts: Date.now() }],
  }), { cols: 80, rows: 24 });
  assertFrame(frame, 80, 24);
  assert.ok(frame.maxScroll > 0);
  assert.equal(frame.scroll, frame.maxScroll);
});

test('message blocks use the OpenCode surface palette and left accent', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'halo', ts: Date.now() },
      { role: 'assistant', name: 'Exelyn Babu', content: 'Hai. Saya Exelyn Babu.', ts: Date.now() },
    ],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const raw = frame.lines.join('\n');
  assert.match(raw, /48;5;232/);
  assert.match(raw, /48;5;233/);
  assert.match(raw, /┃/);
  const plain = stripAnsi(raw);
  assert.match(plain, /› You/);
  assert.match(plain, /◆ Exelyn Babu/);
  assert.match(plain, /^ {3}◆ Exelyn Babu$/m);
});

test('tool cards show a short result preview and expand to the full output', () => {
  const tool = {
    role: 'tool',
    name: 'list_files',
    content: '{"path":".","depth":2}',
    toolStatus: 'done',
    durationMs: 42,
    result: 'src/\n  main.js\nSECRET OUTPUT',
  };
  const compact = stripAnsi(
    renderFrame(baseState({ messages: [tool] }), { cols: 100, rows: 32 }).lines.join('\n')
  );
  assert.match(compact, /list_files/);
  assert.match(compact, /Ctrl\+O/);
  assert.match(compact, /src\//);

  const expanded = stripAnsi(
    renderFrame(baseState({ messages: [{ ...tool, expanded: true }] }), { cols: 100, rows: 40 }).lines.join('\n')
  );
  assert.match(expanded, /SECRET OUTPUT/);
});

test('guardrail notices stay hidden from the user transcript', () => {
  const state = baseState({
    messages: [
      {
        role: 'system',
        content: 'Guardrail: Tool list_files sudah dipanggil 2 kali dengan argumen yang sama.',
        guardrailBase: 'Guardrail: Tool list_files sudah dipanggil 2 kali dengan argumen yang sama.',
        ts: Date.now(),
      },
    ],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  assert.doesNotMatch(stripAnsi(frame.lines.join('\n')), /GUARDRAIL|Guardrail/);
});

test('approval popup floats over the transcript and keeps chat visible', () => {
  const review = require('../agent/diff').unified('a\n', 'b\n', { file: 'x.txt', context: 0 });
  const state = baseState({
    busy: true,
    busyLabel: 'waiting for approval x.txt',
    messages: [
      {
        role: 'diff',
        name: 'x.txt',
        diff: review,
        summary: '+1 · -1',
        approval: { status: 'pending', selected: [0], index: 0 },
        ts: Date.now(),
      },
    ],
    approvalDock: {
      kind: 'diff',
      request: { display: 'x.txt', diff: review },
      message: {
        role: 'diff',
        name: 'x.txt',
        diff: review,
        approval: { status: 'pending', selected: [0], index: 0 },
      },
    },
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /hunk 1/);
  assert.match(plain, /waiting for approval/);
  assert.match(plain, /Review changes/);
  assert.match(plain, /Apply/);
  assert.match(plain, /Reject/);
  assert.match(plain, /select hunks in the popup/);
});

test('status bar keeps the original shortcut hints', () => {
  const plain = stripAnsi(renderFrame(baseState(), { cols: 100, rows: 32 }).lines.join('\n'));
  assert.match(plain, /\^K palette/);
  assert.match(plain, /\^O tool/);
  assert.match(plain, /\/help/);
});

test('block transcript stays within a 20-column terminal', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'halo dari layar sempit', ts: Date.now() },
      { role: 'assistant', name: 'Exelyn Babu', content: 'Siap. Saya akan cek file.', ts: Date.now() },
      { role: 'tool', name: 'list_files', content: '{"path":"."}', toolStatus: 'done', durationMs: 10, result: 'a\nb' },
      { role: 'system', content: 'Guardrail: ulangi.', guardrailBase: 'Guardrail: ulangi.' },
    ],
  });
  const frame = renderFrame(state, { cols: 20, rows: 24 });
  assertFrame(frame, 20, 24);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /EXELYN BABU/);
  assert.match(plain, /list_files/);
});

test('thinking blocks and fenced code render as a muted, readable transcript', () => {
  const state = baseState({
    busy: true,
    showThinking: true,
    messages: [
      { role: 'user', content: 'cek package.json', ts: Date.now() },
      {
        role: 'thinking',
        content: 'Saya perlu membaca **package.json** lalu menjalankan test.',
        streaming: true,
        ts: Date.now(),
      },
      {
        role: 'assistant',
        name: 'Exelyn Babu',
        content: 'Selesai.\n\n```js\nconst x = 1;\n```',
        streaming: false,
        ts: Date.now(),
      },
    ],
  });
  const frame = renderFrame(state, { cols: 80, rows: 32 });
  assertFrame(frame, 80, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /Thinking/);
  assert.match(plain, /package\.json/);
  assert.match(plain, /┌ js/);
  assert.match(plain, /const x = 1/);
});

test('finished thoughts render as a compact card with duration', () => {
  const state = baseState({
    messages: [
      { role: 'user', content: 'lanjutkan file mahjong.py', ts: Date.now() },
      {
        role: 'thinking',
        content: 'Membaca mahjong.py, lalu menambahkan render 3D pixel tanpa menghapus aturan kasino.',
        streaming: false,
        durationMs: 2400,
        ts: Date.now() - 2400,
      },
    ],
  });
  const frame = renderFrame(state, { cols: 80, rows: 24 });
  assertFrame(frame, 80, 24);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /Thought/);
  assert.match(plain, /2\.4s/);
  assert.match(plain, /mahjong\.py/);
  assert.match(plain, /3D pixel/);
});

test('markdown tables and task lists stay inside the transcript width', () => {
  const lines = renderMarkdown('| Tool | Status |\n|---|---|\n| read_file | ok |\n\n- [x] selesai\n- [ ] lanjut', 40);
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /┌/);
  assert.match(plain, /read_file/);
  assert.match(plain, /☑ selesai/);
  assert.match(plain, /☐ lanjut/);
  for (const line of lines) assert.ok(visibleWidth(line) <= 40);
});

test('choice sections are visually distinct from agent prose', () => {
  const lines = renderMarkdown('Pilihan:\n1. Perbaiki bug\n2. Tambah tes', 40);
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /◇ PILIHAN/);
  assert.match(plain, /1\. Perbaiki bug/);
  assert.match(plain, /2\. Tambah tes/);
});

test('blocked task renders as a dedicated card, not an agent answer', () => {
  const state = baseState({
    messages: [
      {
        role: 'blocked',
        content: 'Saya menghentikan loop karena batas langkah tercapai.\nTask belum selesai.',
        ts: Date.now(),
      },
    ],
  });
  const frame = renderFrame(state, { cols: 80, rows: 24 });
  assertFrame(frame, 80, 24);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /TASK not yet completed/);
  assert.match(plain, /batas langkah/);
});

test('failed tool cards expose the error output by default', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'run_command',
      content: '{"command":"python mahjong.py"}',
      toolStatus: 'failed',
      result: 'Traceback (most recent call last):\nEOFError: EOF when reading a line',
      durationMs: 420,
    },
    72,
    { spinner: 0 }
  );
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /run_command/);
  assert.match(plain, /Traceback/);
  assert.match(plain, /EOFError/);
});

test('write_file cards show the written code without expanding', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'write_file',
      content: '{"path":"warung.py","content":"print(42)\\n"}',
      toolArgs: { path: 'warung.py', content: 'print(42)\n' },
      toolStatus: 'done',
      result: 'File written: warung.py',
      durationMs: 8,
    },
    80,
    { spinner: 0 }
  );
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /warung\.py/);
  assert.match(plain, /print\(42\)/);
  assert.match(plain, /Ctrl\+O full/);
});

test('run_command cards show the command and output without expanding', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'run_command',
      content: '{"command":"python3 warung.py --help"}',
      toolArgs: { command: 'python3 warung.py --help' },
      toolStatus: 'done',
      result: 'exit=0 [local]\nusage: warung.py [-h]',
      durationMs: 120,
    },
    80,
    { spinner: 0 }
  );
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /\$ python3 warung\.py --help/);
  assert.match(plain, /usage: warung\.py/);
});

test('edit_file cards show a compact diff without expanding', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'edit_file',
      content: '{"path":"warung.py","old":"return 1","new":"return 2"}',
      toolArgs: { path: 'warung.py', old: 'return 1', new: 'return 2' },
      toolStatus: 'done',
      result: 'File diedit: warung.py',
      durationMs: 5,
    },
    80,
    { spinner: 0 }
  );
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /- return 1/);
  assert.match(plain, /\+ return 2/);
});

test('outside-workspace approval does not offer always-allow', () => {
  const actions = approvalActions({
    kind: 'approval',
    request: { tool: 'read_file', risk: 'outside' },
  });
  assert.deepEqual(actions.map((action) => action.id), ['approve', 'reject']);
});

test('activity messages show internal agent events live', () => {
  const activity = {
    role: 'activity',
    content: '· judge lolos\n✓ verifikasi lulus',
    lines: ['· judge lolos', '✓ verifikasi lulus'],
    streaming: true,
    ts: Date.now(),
  };
  const frame = renderFrame(baseState({ messages: [activity] }), { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /activity/);
  assert.match(plain, /judge lolos/);
  assert.match(plain, /verifikasi lulus/);
});

test('running tool cards show elapsed time and a live placeholder', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'list_files',
      content: '{"path":"."}',
      toolArgs: { path: '.' },
      toolStatus: 'running',
      startedAt: Date.now() - 2400,
      result: '',
    },
    80,
    { spinner: 0 }
  );
  const plain = stripAnsi(lines.join('\n'));
  assert.match(plain, /live/);
  assert.match(plain, /running/);
});

test('transcript renders the viewport instead of every historical message', () => {
  const messages = Array.from({ length: 120 }, (_, index) => ({
    role: 'assistant',
    content: `${'x'.repeat(20000)}\nMARKER-${index}`,
    ts: Date.now(),
  }));
  const frame = renderFrame(baseState({ messages, busy: true }), { cols: 100, rows: 24 });
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /MARKER-119/);
  assert.doesNotMatch(plain, /MARKER-0\b/);
});

test('very long streaming output is bounded to its latest content', () => {
  const content = `AWAL-${'y'.repeat(100000)}-AKHIR`;
  const messages = [{ role: 'assistant', streaming: true, content, ts: Date.now() }];
  const bottom = stripAnsi(renderFrame(baseState({ busy: true, messages }), { cols: 100, rows: 24 }).lines.join('\n'));
  assert.match(bottom, /AKHIR/);
  assert.doesNotMatch(bottom, /AWAL-/);
  const top = stripAnsi(renderFrame(baseState({ busy: true, scroll: 100000, messages }), { cols: 100, rows: 24 }).lines.join('\n'));
  assert.match(top, /initial characters hidden/);
  assert.doesNotMatch(top, /AWAL-/);
});

test('read_file cards highlight source code with syntax colors', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const lines = TuiRenderer.renderToolCard(
    {
      role: 'tool',
      name: 'read_file',
      content: '{"path":"contoh.py"}',
      toolArgs: { path: 'contoh.py' },
      toolStatus: 'done',
      result: 'def halo():\n    return "hai"',
      durationMs: 5,
    },
    80,
    { spinner: 0 }
  );
  const raw = lines.join('\n');
  const plain = stripAnsi(raw);
  assert.match(plain, /def halo/);
  assert.notEqual(raw, plain);
});

test('long streaming answers render only a bounded tail', () => {
  const lines = Array.from({ length: 4000 }, (_, index) => `line-${index} = ${index};`);
  const state = baseState({
    busy: true,
    messages: [{
      role: 'assistant',
      name: 'Exelyn Babu',
      content: `\`\`\`js\n${lines.join('\n')}\n\`\`\``,
      streaming: true,
    }],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  const plain = stripAnsi(frame.lines.join('\n'));
  assert.match(plain, /line-3999/);
  assert.doesNotMatch(plain, /line-0 = 0/);
});

test('very large diff cards render a bounded preview', () => {
  const review = require('../agent/diff').unified(
    Array.from({ length: 10000 }, (_, index) => `line ${index} ${'x'.repeat(40)}`).join('\n'),
    Array.from({ length: 10000 }, (_, index) => `line ${index} ${index % 100 === 0 ? 'CHANGED' : 'x'.repeat(40)}`).join('\n'),
    { file: 'big.txt' }
  );
  const state = baseState({
    messages: [{
      role: 'diff',
      name: 'big.txt',
      diff: review,
      summary: `+${review.added} · -${review.removed}`,
      approval: { status: 'pending', selected: review.hunks.map((hunk) => hunk.index), index: 0 },
      ts: Date.now(),
    }],
  });
  const frame = renderFrame(state, { cols: 100, rows: 32 });
  assertFrame(frame, 100, 32);
  assert.match(stripAnsi(frame.lines.join('\n')), /diff lines hidden/);
});

test('large git_diff tool output is bounded', () => {
  const TuiRenderer = require('../ui/TuiRenderer');
  const output = Array.from({ length: 20000 }, (_, index) => `${index % 2 ? '+' : '-'} line ${index} ${'y'.repeat(80)}`).join('\n');
  const lines = TuiRenderer.renderToolCard(
    { name: 'git_diff', toolStatus: 'done', result: output, content: '{}', expanded: true },
    100,
    { spinner: 0 }
  );
  assert.ok(lines.length < 300, `expected bounded lines, got ${lines.length}`);
  assert.match(stripAnsi(lines.join('\n')), /diff truncated/);
});
