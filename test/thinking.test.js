'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const thinking = require('../agent/thinking');
const evidence = require('../agent/evidence');
const frame = require('../agent/task_frame');
const condenser = require('../agent/condenser');
const loop = require('../agent/modern_loop');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-thinking-'));
}

function fakeModel(responses) {
  let index = 0;
  return async () => {
    const value = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return typeof value === 'function' ? value() : value;
  };
}

test('active plan is created from the task frame and starts with the first phase', () => {
  const state = { input: 'Perbaiki bug di agent/modern_loop.js', taskFrame: frame.analyze('Perbaiki bug di agent/modern_loop.js') };
  const plan = thinking.start(state, {});
  assert.equal(plan.kind, 'coding');
  assert.equal(plan.phases[0].status, 'active');
  assert.equal(plan.phases[1].status, 'pending');
  assert.match(thinking.promptBlock(state), /ACTIVE PLAN/);
});

test('dynamic plan derives concrete steps from the actual task instead of a template', async () => {
  const provider = require('../provider/router');
  const original = provider.call;
  provider.call = async (prompt) => {
    assert.match(prompt, /TASK:/);
    assert.match(prompt, /Do not use a canned template/i);
    return JSON.stringify({
      goal: 'Tambahkan login OAuth ke aplikasi catatan',
      steps: [
        { phase: 'understand', title: 'Audit auth routes and session storage', detail: 'read src/auth.js and src/session.js' },
        { phase: 'implement', title: 'Add OAuth callback and token exchange', detail: 'write src/oauth.js and wire /auth/callback' },
        { phase: 'verify', title: 'Run auth integration tests', detail: 'npm test -- auth' },
        { phase: 'report', title: 'Report changed files and test output', detail: 'cite the passing auth tests' },
      ],
      notes: ['Keep the existing password login working'],
    });
  };
  try {
    const state = { input: 'Tambahkan login OAuth ke aplikasi catatan', history: [] };
    const plan = await thinking.preparePlan(state, { dynamicPlan: true });
    assert.equal(plan.dynamic, true);
    assert.equal(plan.goal, 'Tambahkan login OAuth ke aplikasi catatan');
    assert.deepEqual(plan.phases.map((phase) => phase.label), [
      'Audit auth routes and session storage',
      'Add OAuth callback and token exchange',
      'Run auth integration tests',
      'Report changed files and test output',
    ]);
    assert.equal(plan.phases[0].label === 'Create the new project structure', false);

    thinking.start(state, { dynamicPlan: true });
    state.observations.push({ step: 1, tool: 'read_file', args: { path: 'src/auth.js' }, result: 'isi' });
    thinking.sync(state, { dynamicPlan: true });
    state.observations.push({ step: 2, tool: 'write_file', args: { path: 'src/oauth.js' }, result: 'written' });
    thinking.sync(state, { dynamicPlan: true });
    assert.equal(state.plan.phases[0].status, 'done');
    assert.equal(state.plan.phases[1].status, 'active');
  } finally {
    provider.call = original;
  }
});

test('the agent loop uses the dynamic plan generated for the task', async () => {
  const provider = require('../provider/router');
  const original = provider.call;
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'package.json'), '{"name":"demo"}\n');
  provider.call = async (prompt, options) => {
    assert.equal(options.role, 'planner');
    assert.match(prompt, /Baca package\.json/);
    return JSON.stringify({
      goal: 'Jelaskan isi package.json',
      steps: [
        { phase: 'understand', title: 'Read package.json and identify dependencies', detail: 'read package.json' },
        { phase: 'report', title: 'Explain the dependency list', detail: 'answer from the file contents' },
      ],
    });
  };
  const events = [];
  try {
    const result = await loop.run('Baca package.json lalu jelaskan dependensi', {
      workspace,
      dynamicPlan: true,
      maxSteps: 4,
      judge: false,
      codingGate: false,
      lsp: false,
      autoSkills: false,
      onEvent: (event) => events.push(event),
      callModel: fakeModel([
        '{"action":"read_file","args":{"path":"package.json"}}',
        '{"action":"final","answer":"Dependensi demo sudah dijelaskan."}',
      ]),
    });
    assert.equal(result.success, true);
    const planEvent = events.find((event) => event.type === 'plan');
    assert.ok(planEvent);
    assert.equal(planEvent.plan.phases[0].label, 'Read package.json and identify dependencies');
    assert.equal(planEvent.plan.phases[0].label === 'Create the new project structure', false);
  } finally {
    provider.call = original;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a question is planned as investigation, not as a new project build', () => {
  const plan = thinking.createPlan({ input: 'kita sedang membangun project apa?' }, { creationMode: true });
  assert.equal(plan.kind, 'general');
  assert.notEqual(plan.phases[0].label, 'Create the new project structure');
});

test('tool observations advance the plan and build an evidence ledger', () => {
  const state = { input: 'Perbaiki bug dan verifikasi', taskFrame: frame.analyze('Perbaiki bug dan verifikasi') };
  thinking.start(state, {});
  state.observations.push({ step: 1, tool: 'read_file', args: { path: 'a.js' }, result: 'isi' });
  state.observations.push({ step: 2, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js' });
  state.observations.push({ step: 3, tool: 'run_command', args: { command: 'npm test' }, result: 'tests pass' });
  const sync = thinking.sync(state, {});
  assert.equal(sync.changed, true);
  assert.equal(sync.boundary, true);
  assert.equal(state.plan.phases.find((phase) => phase.id === 'understand').status, 'done');
  assert.equal(state.plan.phases.find((phase) => phase.id === 'implement').status, 'done');
  assert.equal(state.plan.phases.find((phase) => phase.id === 'verify').status, 'active');
  assert.equal(state.evidenceLedger.lastMutation.path, 'a.js');
  assert.equal(state.evidenceLedger.lastVerification.ok, true);
});

test('reflection calls out a failed verification and asks for a different fix', () => {
  const state = { input: 'Perbaiki bug', taskFrame: frame.analyze('Perbaiki bug'), observations: [] };
  thinking.start(state, {});
  state.observations.push({ step: 1, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js' });
  state.observations.push({ step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: 1 test failed' });
  thinking.sync(state, {});
  const text = thinking.reflect(state, {}, 2, 'failure');
  assert.match(text, /Last failure/);
  assert.match(text, /Do not repeat the same arguments/);
  assert.match(text, /Verification failed/);
});

test('reflection does not keep an old failure after a later success', () => {
  const state = { input: 'Perbaiki bug', taskFrame: frame.analyze('Perbaiki bug'), observations: [] };
  thinking.start(state, {});
  state.observations.push({ step: 1, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js', ok: true });
  state.observations.push({ step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: 1 test failed', ok: false });
  state.observations.push({ step: 3, tool: 'run_command', args: { command: 'npm test' }, result: 'tests pass', ok: true });
  thinking.sync(state, {});
  const text = thinking.reflect(state, {}, 3, 'failure');
  assert.doesNotMatch(text, /Last failure/);
});

test('evidence gate rejects a success claim backed by a failed verification', () => {
  const taskFrame = frame.analyze('Perbaiki bug dan jalankan test');
  const state = {
    input: 'Perbaiki bug dan jalankan test',
    taskFrame,
    observations: [
      { step: 1, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js', ok: true },
      { step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: test failed', ok: false },
    ],
  };
  thinking.start(state, {});
  thinking.sync(state, {});
  const blocked = evidence.gate(state, { requireEvidence: true }, 'Sudah berhasil, semua test lulus.');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.kind, 'evidence');
  assert.ok(blocked.contradictions.some((item) => /latest verification failed/.test(item)));

  state.observations.push({ step: 3, tool: 'run_command', args: { command: 'npm test' }, result: 'tests pass', ok: true });
  thinking.sync(state, {});
  assert.equal(evidence.gate(state, { requireEvidence: true }, 'Sudah berhasil, semua test lulus.').ok, true);
});

test('evidence gate rejects a success claim when the last mutation came after verification', () => {
  const state = {
    input: 'Perbaiki bug',
    taskFrame: frame.analyze('Perbaiki bug'),
    observations: [
      { step: 1, tool: 'write_file', args: { path: 'a.js' }, result: 'File written: a.js', ok: true },
      { step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'tests pass', ok: true },
      { step: 3, tool: 'edit_file', args: { path: 'a.js' }, result: 'File diedit: a.js', ok: true },
    ],
  };
  thinking.start(state, {});
  thinking.sync(state, {});
  const blocked = evidence.gate(state, { requireEvidence: true }, 'Selesai dan sudah diverifikasi.');
  assert.equal(blocked.ok, false);
  assert.ok(blocked.contradictions.some((item) => /after verification/.test(item)));
});

test('hybrid auto context includes semantic and symbol candidates without support files', () => {
  const root = tempWorkspace();
  fs.mkdirSync(path.join(root, 'src', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'billing-fixture', version: '1.0.0' }));
  fs.writeFileSync(path.join(root, 'src', 'billing', 'ledger_reconciler.js'), [
    'function reconcileCustomerLedger(account) {',
    '  return account.balance + account.pending;',
    '}',
    'module.exports = { reconcileCustomerLedger };',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'src', 'billing', 'invoice.js'), 'module.exports = { invoice: true };\n');
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'noise.md'), 'ledger reconciler customer\n');
  const auto = require('../agent/auto_context');
  const result = auto.discover('reconcile customer ledger balance', { workspace: root });
  assert.equal(result.changed, true);
  assert.ok(result.files.includes('src/billing/ledger_reconciler.js'));
  assert.ok(result.files.every((file) => !file.startsWith('skills/')));
  assert.ok(result.hybrid.semantic > 0 || result.hybrid.symbols > 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('auto context survives a prompt full of tool output', () => {
  const state = {
    input: 'Perbaiki web quality gate',
    taskFrame: frame.analyze('Perbaiki web quality gate'),
    observations: Array.from({ length: 40 }, (_, index) => ({
      step: index + 1,
      tool: 'run_command',
      args: { command: 'echo noise' },
      result: `noise ${index} ${'x'.repeat(1200)}`,
    })),
    todos: [],
  };
  thinking.start(state, {});
  const prompt = loop.buildPrompt(state, {
    autoContext: 'AUTO_TARGET: agent/web_quality.js\nfunction gate() {}',
    autoContextFiles: ['agent/web_quality.js'],
    fast: false,
    tools: ['read_file'],
    workspace: process.cwd(),
  });
  assert.match(prompt, /AUTO CONTEXT/);
  assert.match(prompt, /AUTO_TARGET/);
  assert.ok(prompt.length <= 36000);
});

test('boundary compaction reduces messages and keeps the plan and evidence block', async () => {
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'task' }];
  for (let index = 0; index < 30; index += 1) {
    messages.push({ role: 'assistant', content: `step ${index}`, tool_calls: [{ function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] });
    messages.push({ role: 'tool', content: `result ${index} ${'y'.repeat(500)}` });
  }
  const old = process.env.EXELYN_CONDENSER_LLM;
  process.env.EXELYN_CONDENSER_LLM = '0';
  try {
    const result = await condenser.compactAtBoundary(messages, {
      taskFrame: frame.analyze('Perbaiki bug'),
      thinkingBlock: '## ACTIVE PLAN\n1. [>] verifikasi',
    });
    assert.equal(result.changed, true);
    assert.equal(result.boundary, true);
    assert.ok(result.messages.length < messages.length);
    assert.match(result.messages.map((item) => item.content).join('\n'), /TASK BOUNDARY/);
    assert.match(result.messages.map((item) => item.content).join('\n'), /ACTIVE PLAN/);
  } finally {
    if (old == null) delete process.env.EXELYN_CONDENSER_LLM;
    else process.env.EXELYN_CONDENSER_LLM = old;
  }
});

test('long-horizon loop keeps a plan, reflects, verifies, and reports evidence', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'input\n');
  const responses = [
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'write_file', args: { path: 'b.txt', content: 'done\n' } },
    { action: 'run_command', args: { command: "node -e \"console.log('tests pass')\"" } },
    { action: 'read_file', args: { path: 'b.txt' } },
    { action: 'final', answer: 'Selesai: b.txt dibuat dan test lulus.' },
  ];
  const events = [];
  const result = await loop.run('Perbaiki bug lalu verifikasi', {
    workspace,
    maxSteps: 10,
    judge: false,
    codingGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    onEvent: (event) => events.push(event),
    callModel: fakeModel(responses.map((response) => JSON.stringify(response))),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.ok(result.plan);
  assert.equal(result.plan.phases.every((phase) => phase.status === 'done'), true);
  assert.ok(result.evidence.entries.some((entry) => entry.kind === 'mutation' && entry.ok));
  assert.ok(result.evidence.entries.some((entry) => entry.kind === 'verify' && entry.ok));
  assert.ok(events.some((event) => event.type === 'reflection'));
  assert.ok(events.some((event) => event.type === 'final' && event.plan));
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('native loop exposes the active plan and evidence to the model', async () => {
  const provider = require('../provider/router');
  const original = { chat: provider.chat, currentProvider: provider.currentProvider };
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'input\n');
  const calls = [
    { name: 'read_file', args: { path: 'a.txt' } },
    { name: 'write_file', args: { path: 'b.txt', content: 'done\n' } },
    { name: 'run_command', args: { command: "node -e \"console.log('tests pass')\"" } },
  ];
  let index = 0;
  provider.currentProvider = () => 'nvidia';
  provider.chat = async (messages) => {
    assert.ok(messages.some((message) => /ACTIVE PLAN/.test(String(message.content || ''))));
    if (index < calls.length) {
      const call = calls[index];
      index += 1;
      return {
        content: null,
        tool_calls: [{ id: `call-${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }],
      };
    }
    return { content: 'Selesai: b.txt dibuat dan test lulus.', tool_calls: [] };
  };
  const events = [];
  try {
    const result = await loop.runNative('Perbaiki bug lalu verifikasi', {
      workspace,
      maxSteps: 10,
      judge: false,
      codingGate: false,
      lsp: false,
      autoSkills: false,
      autoApprove: true,
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    assert.equal(result.plan.phases.every((phase) => phase.status === 'done'), true);
    assert.ok(result.evidence.entries.some((entry) => entry.kind === 'verify' && entry.ok));
    assert.ok(events.some((event) => event.type === 'reflection'));
  } finally {
    provider.chat = original.chat;
    provider.currentProvider = original.currentProvider;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('native loop streams model reasoning as realtime thinking events', async () => {
  const provider = require('../provider/router');
  const original = { chatStream: provider.chatStream, chat: provider.chat, currentProvider: provider.currentProvider };
  const workspace = tempWorkspace();
  provider.currentProvider = () => 'nvidia';
  provider.chat = async () => ({ content: 'ok', tool_calls: [] });
  provider.chatStream = async (messages, options) => {
    if (typeof options.onReasoning === 'function') {
      options.onReasoning('Saya cek file ');
      await new Promise((resolve) => setTimeout(resolve, 110));
      options.onReasoning('target dulu.');
    }
    return { content: 'Selesai: file target sudah dicek.', tool_calls: [] };
  };
  const events = [];
  try {
    const result = await loop.runNative('Apa isi workspace ini?', {
      workspace,
      maxSteps: 3,
      judge: false,
      codingGate: false,
      lsp: false,
      autoSkills: false,
      autoApprove: true,
      stream: true,
      onToken: () => {},
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    const live = events.filter((event) => event.type === 'thinking' && event.kind === 'reasoning');
    assert.ok(live.length >= 2, 'reasoning is emitted as it arrives');
    assert.equal(live[0].text, 'Saya cek file ');
    assert.equal(live[live.length - 1].text, 'Saya cek file target dulu.');
    assert.doesNotMatch(live.map((event) => event.text).join(' '), /Menganalisis permintaan|Checking the|Reviewing context/);
    const status = events.find((event) => event.type === 'thinking' && event.kind === 'status');
    assert.match(status.text, /^Langkah 1/);
  } finally {
    provider.chatStream = original.chatStream;
    provider.chat = original.chat;
    provider.currentProvider = original.currentProvider;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('evidence ledger treats shell writes as mutations that need verification', () => {
  assert.equal(evidence.classify('run_command', { command: 'sed -i s/old/new/ app.js' }), 'mutation');
  assert.equal(evidence.mutates('run_command', { command: 'echo x > app.js' }), true);
  const state = {
    input: 'Perbaiki app.js',
    taskFrame: frame.analyze('Perbaiki app.js'),
    observations: [
      { step: 1, tool: 'run_command', args: { command: 'sed -i s/old/new/ app.js' }, result: 'exit=0', ok: true },
    ],
  };
  thinking.start(state, {});
  thinking.sync(state, {});
  assert.equal(state.evidenceLedger.lastMutation.tool, 'run_command');
  const gate = evidence.gate(state, { requireEvidence: true }, 'Selesai.');
  assert.equal(gate.ok, false);
  assert.ok(gate.missing.some((item) => /verifikasi/.test(item)));
});
