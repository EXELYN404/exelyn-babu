#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const autoContext = require('../agent/auto_context');
const condenser = require('../agent/condenser');
const evidence = require('../agent/evidence');
const frame = require('../agent/task_frame');
const loop = require('../agent/modern_loop');
const thinking = require('../agent/thinking');

function fixture(fileCount = 120) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-long-bench-'));
  fs.mkdirSync(path.join(root, 'src', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'long-bench', version: '1.0.0' }));
  fs.writeFileSync(path.join(root, 'src', 'billing', 'ledger_reconciler.js'), [
    'function reconcileCustomerLedger(account) {',
    '  return account.balance + account.pending;',
    '}',
    'module.exports = { reconcileCustomerLedger };',
  ].join('\n'));
  for (let index = 0; index < fileCount; index += 1) {
    const dir = path.join(root, 'src', 'noise');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `module_${index}.js`), `module.exports = { value: ${index} };\n`);
  }
  return root;
}

function fakeModel(responses) {
  let index = 0;
  return async () => {
    const value = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return JSON.stringify(value);
  };
}

async function contextCase() {
  const root = fixture();
  const started = Date.now();
  const result = autoContext.discover('reconcile customer ledger balance', { workspace: root });
  const elapsedMs = Date.now() - started;
  const target = result.files.includes('src/billing/ledger_reconciler.js');
  fs.rmSync(root, { recursive: true, force: true });
  return {
    id: 'hybrid-context',
    ok: target && elapsedMs < 5000,
    elapsedMs,
    target,
    files: result.files.length,
    hybrid: result.hybrid,
  };
}

async function compactionCase() {
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'task' }];
  for (let index = 0; index < 60; index += 1) {
    messages.push({ role: 'assistant', content: `step ${index}`, tool_calls: [{ function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] });
    messages.push({ role: 'tool', content: `result ${index} ${'x'.repeat(400)}` });
  }
  const before = condenser.totalChars(messages);
  const started = Date.now();
  const result = await condenser.compactAtBoundary(messages, {
    taskFrame: frame.analyze('Perbaiki bug'),
    thinkingBlock: '## ACTIVE PLAN\n1. [>] verifikasi\n\n## EVIDENCE LEDGER\n- [ok] run_command test',
  });
  const elapsedMs = Date.now() - started;
  const text = result.messages.map((message) => message.content).join('\n');
  return {
    id: 'boundary-compaction',
    ok: result.changed && result.messages.length < messages.length && /BATAS TASK/.test(text) && /ACTIVE PLAN/.test(text),
    elapsedMs,
    beforeMessages: messages.length,
    afterMessages: result.messages.length,
    beforeChars: before,
    afterChars: condenser.totalChars(result.messages),
  };
}

async function contradictionCase() {
  const state = {
    input: 'Perbaiki bug',
    taskFrame: frame.analyze('Perbaiki bug'),
    observations: [
      { step: 1, tool: 'write_file', args: { path: 'a.js' }, result: 'File ditulis: a.js', ok: true },
      { step: 2, tool: 'run_command', args: { command: 'npm test' }, result: 'ERROR: failed', ok: false },
    ],
  };
  thinking.start(state, {});
  thinking.sync(state, {});
  const gate = evidence.gate(state, { requireEvidence: true }, 'Completed successfully, tests passed.');
  return {
    id: 'contradiction-gate',
    ok: gate.ok === false && /verifikasi terakhir gagal/.test(gate.message),
    issues: gate.contradictions || [],
  };
}

async function longLoopCase() {
  const root = fixture(20);
  fs.writeFileSync(path.join(root, 'a.txt'), 'input\n');
  const responses = [
    { action: 'read_file', args: { path: 'a.txt' } },
    { action: 'write_file', args: { path: 'b.txt', content: 'done\n' } },
    { action: 'run_command', args: { command: "node -e \"console.log('tests pass')\"" } },
    { action: 'read_file', args: { path: 'b.txt' } },
    { action: 'final', answer: 'Done: b.txt was created and tests passed.' },
  ];
  const events = [];
  const started = Date.now();
  const result = await loop.run('Perbaiki bug lalu verifikasi', {
    workspace: root,
    maxSteps: 10,
    judge: false,
    codingGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    onEvent: (event) => events.push(event),
    callModel: fakeModel(responses),
  });
  const elapsedMs = Date.now() - started;
  const planComplete = Boolean(result.plan && result.plan.phases.every((phase) => phase.status === 'done'));
  const verified = Boolean(result.evidence?.entries?.some((entry) => entry.kind === 'verify' && entry.ok));
  const reflected = events.some((event) => event.type === 'reflection');
  fs.rmSync(root, { recursive: true, force: true });
  return {
    id: 'long-horizon-loop',
    ok: result.success === true && !result.blocked && planComplete && verified && reflected && elapsedMs < 12000,
    elapsedMs,
    steps: result.steps?.length || 0,
    planComplete,
    verified,
    reflected,
  };
}

async function main() {
  process.env.EXELYN_CONDENSER_LLM = '0';
  const results = [];
  for (const testCase of [contextCase, compactionCase, contradictionCase, longLoopCase]) {
    try {
      results.push(await testCase());
    } catch (err) {
      results.push({ id: testCase.name, ok: false, error: err.message });
    }
  }
  const passed = results.filter((item) => item.ok).length;
  const report = {
    at: new Date().toISOString(),
    total: results.length,
    passed,
    ok: passed === results.length,
    results,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
