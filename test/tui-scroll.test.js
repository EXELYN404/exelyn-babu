'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { App, mouseScrollDelta } = require('../tui/app');
const { Editor } = require('../tui/input');

test('mouse wheel maps to transcript scroll direction', () => {
  assert.equal(mouseScrollDelta('\u001b[<64;10;5M'), 3);
  assert.equal(mouseScrollDelta('\u001b[<65;10;5M'), -3);
  assert.equal(mouseScrollDelta('\u001b[<64;10;5M\u001b[<64;10;5M'), 6);
  assert.equal(mouseScrollDelta('\u001b[<0;10;5M'), 0);
  assert.equal(mouseScrollDelta('biasa'), null);
});

test('keyboard scroll shortcuts are tokenized', () => {
  const editor = new Editor({ history: [] });
  assert.equal(editor.handle('\u001b[5;2~').type, 'page-up');
  assert.equal(editor.handle('\u001b[6;2~').type, 'page-down');
  assert.equal(editor.handle('\u001b[1;3A').type, 'scroll-up');
  assert.equal(editor.handle('\u001b[1;3B').type, 'scroll-down');
});

test('Termux disables mouse tracking while desktop can enable it', () => {
  const { Terminal } = require('../tui/terminal');
  const stream = () => ({
    isTTY: true,
    columns: 80,
    rows: 24,
    writes: [],
    write(chunk) { this.writes.push(chunk); },
    setRawMode() {},
    setEncoding() {},
    on() {},
    resume() {},
    pause() {},
    removeListener() {},
  });
  const run = (mouse) => {
    const stdin = stream();
    const stdout = stream();
    const terminal = new Terminal({ stdin, stdout, stderr: stdout, mouse });
    terminal.enter();
    const output = stdout.writes.join('');
    terminal.leave();
    return output;
  };
  const disabled = run(false);
  assert.ok(disabled.includes('\u001b[?1000l'));
  assert.ok(!disabled.includes('\u001b[?1000h'));
  const enabled = run(true);
  assert.ok(enabled.includes('\u001b[?1000h'));
});

test('Ctrl+O toggles the last tool card output', () => {
  const app = new App({ terminal: {} });
  const tool = { role: 'tool', name: 'list_files', expanded: false };
  app.session = { messages: [tool] };
  app.state.messages = [tool];
  app.saveSession = () => {};
  app.showToast = () => {};
  app.toggleLastTool();
  assert.equal(tool.expanded, true);
  app.toggleLastTool();
  assert.equal(tool.expanded, false);
});

test('arrow keys scroll the transcript after chat messages exist', () => {
  const app = new App({ terminal: {} });
  app.term.log = () => {};
  app.term.size = () => ({ cols: 80, rows: 24 });
  app.term.render = (lines) => { app.rendered = lines; };
  app.render = () => {};
  app.editor.text = '';
  app.editor.cursor = 0;
  app.state.messages = [
    { role: 'user', content: 'halo', ts: Date.now() },
    { role: 'assistant', name: 'Exelyn Babu', content: 'baris\n'.repeat(120), ts: Date.now() },
  ];
  app.state.scroll = 0;
  app.handleData('\u001b[A');
  assert.equal(app.state.scroll, 3);
  app.handleData('\u001b[A\u001b[A');
  assert.equal(app.state.scroll, 9);
  app.handleData('\u001b[B');
  assert.equal(app.state.scroll, 6);
});

test('thinking events create a visible transcript block before tool cards', () => {
  const app = new App({ terminal: {} });
  app.session = { messages: [] };
  app.state.messages = [];
  app.saveSession = () => {};
  app.busy = true;
  app.assistantMessage = app.addMessage({ role: 'assistant', content: '', streaming: true });
  app.handleAgentEvent({ type: 'thinking', text: 'Saya cek file dulu.' });
  const thinking = app.state.messages.find((message) => message.role === 'thinking');
  assert.ok(thinking);
  assert.equal(thinking.content, 'Saya cek file dulu.');
  app.handleAgentEvent({ type: 'tool_start', id: 't1', tool: 'read_file', args: { path: 'a' } });
  assert.equal(thinking.streaming, false);
  assert.ok(app.state.messages.some((message) => message.role === 'tool' && message.toolId === 't1'));
});

test('thinking is active by default without running /thinking', () => {
  const previous = process.env.EXELYN_THINKING;
  process.env.EXELYN_THINKING = '0';
  try {
    const app = new App({ terminal: {} });
    assert.equal(app.showThinking, true);
    assert.equal(app.state.showThinking, true);
  } finally {
    if (previous == null) delete process.env.EXELYN_THINKING;
    else process.env.EXELYN_THINKING = previous;
  }
});

test('/mode opens exactly three approval choices', () => {
  const app = new App({ terminal: {} });
  app.openApprovalMode();
  assert.equal(app.overlay.type, 'items');
  assert.deepEqual(app.overlay.items.map((item) => item.value), ['auto', 'full', 'manual']);
});

test('approval modes set auto approve and full access flags', () => {
  const app = new App({ terminal: {} });
  app.refreshStatus = () => {};
  app.showToast = () => {};
  app.setApprovalMode('auto');
  assert.equal(app.autoApprove, true);
  assert.equal(app.fullAccess, false);
  app.setApprovalMode('full');
  assert.equal(app.autoApprove, true);
  assert.equal(app.fullAccess, true);
  app.setApprovalMode('bebas');
  assert.equal(app.approvalMode, 'full');
  assert.equal(app.fullAccess, true);
  app.setApprovalMode('manual');
  assert.equal(app.autoApprove, false);
  assert.equal(app.fullAccess, false);
});
