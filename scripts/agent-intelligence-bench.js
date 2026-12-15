#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const contextIntegrity = require('../agent/context_integrity');
const taskFrame = require('../agent/task_frame');
const toolCallArgs = require('../agent/tool_call_args');
const tools = require('../agent/modern_tools');
const loop = require('../agent/modern_loop');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-intel-bench-'));
  fs.writeFileSync(path.join(root, 'input.txt'), 'seed\n');
  return root;
}

function fakeModel(responses) {
  let index = 0;
  return async () => JSON.stringify(responses[Math.min(index++, responses.length - 1)]);
}

async function contextCase() {
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'keep this task' }];
  for (let index = 0; index < 50; index += 1) {
    const id = `call-${index}`;
    messages.push({
      role: 'assistant',
      content: null,
      tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{}' } }],
    });
    messages.push({ role: 'tool', tool_call_id: id, name: 'read_file', content: `${index}:${'x'.repeat(3000)}` });
  }
  const trimmed = contextIntegrity.trimNativeMessages(messages, 12000);
  const check = contextIntegrity.validateToolPairs(trimmed);
  const summary = trimmed.some((message) => message.role === 'system' && /PREVIOUS CONTEXT SUMMARY/.test(message.content));
  return {
    id: 'context-integrity',
    ok: check.ok && summary && trimmed.length < messages.length,
    issues: check.issues,
    before: messages.length,
    after: trimmed.length,
    chars: trimmed.reduce((sum, message) => sum + String(message.content || '').length, 0),
  };
}

function requirementCase() {
  const input = 'Buat API inventaris.\n- Gunakan TypeScript.\n- Jangan menambahkan database eksternal.\nPastikan npm test lulus.';
  const frame = taskFrame.analyze(input, { workspace: process.cwd() });
  return {
    id: 'requirement-extraction',
    ok: frame.acceptance.some((item) => /TypeScript/.test(item))
      && frame.acceptance.some((item) => /database eksternal/.test(item))
      && frame.acceptance.some((item) => /npm test/.test(item)),
    acceptance: frame.acceptance,
  };
}

function toolRepairCase() {
  const repaired = toolCallArgs.parseAndValidate('```json\n{"path":"a.txt","content":"ok",}\n```', 'write_file', tools);
  const missing = toolCallArgs.parseAndValidate('{"path":"a.txt"}', 'write_file', tools);
  const message = toolCallArgs.repairMessage('write_file', missing.error || '');
  return {
    id: 'tool-argument-repair',
    ok: repaired.ok && repaired.args.content === 'ok' && missing.ok === false && /content/i.test(message),
    repaired: repaired.repaired,
    missing: missing.ok === false,
  };
}

async function longLoopCase() {
  const root = fixture();
  try {
    const result = await loop.runJson('baca input.txt lalu tulis hasil.txt dan verifikasi', {
      workspace: root,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      callModel: fakeModel([
        { action: 'read_file', args: { path: 'input.txt' } },
        { action: 'write_file', args: { path: 'hasil.txt', content: 'done\n' } },
        { action: 'run_command', args: { command: 'node -e "process.stdout.write(\'ok\')"' } },
        { action: 'final', answer: 'Selesai: hasil.txt dibuat dan verifikasi berhasil.' },
      ]),
    });
    return {
      id: 'long-loop',
      ok: result.success === true && fs.existsSync(path.join(root, 'hasil.txt')),
      steps: result.steps?.length || 0,
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function stuckRecoveryCase() {
  const root = fixture();
  try {
    let calls = 0;
    const result = await loop.runJson('jalankan perintah sampai selesai', {
      workspace: root,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      callModel: async ({ prompt }) => {
        if (/RECOVERY automatically/.test(prompt)) return JSON.stringify({ action: 'final', answer: 'Pendekatan baru berhasil.' });
        calls += 1;
        return JSON.stringify({
          action: 'run_command',
          args: { command: `node -e "process.stdout.write('SAME')"${' '.repeat(calls)}` },
        });
      },
    });
    return { id: 'stuck-recovery', ok: result.success === true && /Pendekatan baru/.test(result.output || ''), calls };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  process.env.EXELYN_CONDENSER_LLM = '0';
  const cases = [contextCase, requirementCase, toolRepairCase, longLoopCase, stuckRecoveryCase];
  const results = [];
  for (const testCase of cases) {
    try {
      results.push(await testCase());
    } catch (error) {
      results.push({ id: testCase.name, ok: false, error: error.message });
    }
  }
  const passed = results.filter((item) => item.ok).length;
  const report = { at: new Date().toISOString(), total: results.length, passed, ok: passed === results.length, results };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
