'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const checkpoints = require('../agent/checkpoints');
const { compactMessages, contextInfo } = require('../utils/context');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-agent-'));
}

function fakeModel(responses) {
  let index = 0;
  return async () => {
    const value = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return typeof value === 'function' ? value() : value;
  };
}

test('modern loop answers a chat turn without tools', async () => {
  const result = await loop.run('halo', {
    callModel: fakeModel(['{"thought":"sapaan","action":"final","answer":"Halo, gue Exelyn."}']),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Halo, gue Exelyn.');
  assert.equal(result.steps.length, 0);
});

test('modern loop executes a read_file tool and uses the observation', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'catatan.txt'), 'isi rahasia 42\n');
  const result = await loop.run('Baca catatan.txt dan sebutkan angkanya.', {
    workspace,
    maxSteps: 3,
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"catatan.txt"}}',
      '{"action":"final","answer":"Angkanya 42."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Angkanya 42.');
  assert.equal(result.steps[0].role, 'read_file');
  assert.equal(result.steps[0].ok, true);
});

test('modern loop blocks a write without approval and leaves the file untouched', async () => {
  const workspace = tempWorkspace();
  const result = await loop.run('Buat file jangan.txt.', {
    workspace,
    maxSteps: 2,
    approve: async () => ({ approved: false, reason: 'ditolak test' }),
    callModel: fakeModel([
      '{"action":"write_file","args":{"path":"jangan.txt","content":"x"}}',
      '{"action":"final","answer":"Tidak jadi menulis."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(path.join(workspace, 'jangan.txt')), false);
  assert.equal(result.steps[0].ok, false);
});

test('modern loop writes with approval and records a checkpoint', async () => {
  const workspace = tempWorkspace();
  const result = await loop.run('Buat file hasil.txt.', {
    workspace,
    maxSteps: 2,
    autoApprove: true,
    callModel: fakeModel([
      '{"action":"write_file","args":{"path":"hasil.txt","content":"selesai\\n"}}',
      '{"action":"final","answer":"File dibuat."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(fs.readFileSync(path.join(workspace, 'hasil.txt'), 'utf8'), 'selesai\n');
  assert.equal(result.steps[0].ok, true);
  assert.deepEqual(result.savedFiles, ['hasil.txt']);
  const latest = checkpoints.latest();
  assert.ok(latest);
  assert.match(latest.label, /hasil\.txt/);
});

test('modern loop executes a repeated tool once and still accepts a later final', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'sama.txt'), 'satu\n');
  const events = [];
  const result = await loop.run('Baca sama.txt.', {
    workspace,
    maxSteps: 4,
    onEvent: (event) => events.push(event.type),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"final","answer":"Sudah dibaca."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Sudah dibaca.');
  assert.equal(events.filter((type) => type === 'tool_start').length, 1);
});

test('modern loop continues after repeated identical calls and reaches a final answer', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'sama.txt'), 'satu\n');
  const events = [];
  const result = await loop.run('Baca sama.txt.', {
    workspace,
    maxSteps: 6,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"read_file","args":{"path":"sama.txt"}}',
      '{"action":"final","answer":"Sudah dibaca tanpa mengulang tool."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.equal(result.output, 'Sudah dibaca tanpa mengulang tool.');
  assert.equal(events.filter((event) => event.type === 'tool_start').length, 1);
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'repeat'));
  assert.ok(events.some((event) => event.type === 'guardrail' && /blocked/.test(event.message)));
  assert.ok(!events.some((event) => event.type === 'guardrail' && event.kind === 'hard_stop'));
});

test('modern loop reuses a successful repeated write/run result instead of reporting a failure', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const result = await loop.run('Buat hello.js lalu jalankan dua kali.', {
    workspace,
    maxSteps: 5,
    autoApprove: true,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"write_file","args":{"path":"hello.js","content":"console.log(\\"halo\\")"}}',
      '{"action":"run_command","args":{"command":"node hello.js"}}',
      '{"action":"run_command","args":{"command":"node hello.js"}}',
      '{"action":"final","answer":"Program berhasil dijalankan dan mencetak halo."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.equal(fs.readFileSync(path.join(workspace, 'hello.js'), 'utf8'), 'console.log("halo")');
  assert.equal(result.steps.filter((step) => step.status === 'blocked').length, 0);
  assert.ok(result.steps.some((step) => step.role === 'run_command' && step.ok === true));
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'repeat'));
});

test('run_command accepts write arguments when a local model uses the wrong tool name', async () => {
  const workspace = tempWorkspace();
  const tools = require('../agent/modern_tools');
  const output = await tools.execute('run_command', {
    command: '',
    path: 'fallback.txt',
    content: 'halo',
  }, { workspace, autoApprove: true });
  assert.match(output, /File written: fallback\.txt/);
  assert.equal(fs.readFileSync(path.join(workspace, 'fallback.txt'), 'utf8'), 'halo');
});

test('modern loop reports different tool failures instead of returning an empty error', async () => {
  const workspace = tempWorkspace();
  const result = await loop.run('Baca tiga file yang tidak ada.', {
    workspace,
    maxSteps: 3,
    autoContinue: false,
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"tidak-ada-a.txt"}}',
      '{"action":"read_file","args":{"path":"tidak-ada-b.txt"}}',
      '{"action":"read_file","args":{"path":"tidak-ada-c.txt"}}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, true);
  assert.match(result.output, /3-step limit/);
  assert.equal(result.steps.filter((step) => step.ok === false).length, 3);
});

test('modern loop supports plan-only mode', async () => {
  const result = await loop.run('Rencanakan perbaikan login.', {
    planOnly: true,
    callModel: fakeModel(['{"action":"final","answer":"1. Reproduksi\\n2. Perbaiki\\n3. Uji"}']),
  });
  assert.equal(result.success, true);
  assert.match(result.output, /1\. Reproduksi/);
  assert.equal(result.steps.length, 0);
});

test('compactMessages keeps recent turns and a summary', () => {
  const messages = Array.from({ length: 20 }, (_, index) => ({
    id: index,
    role: index % 2 ? 'assistant' : 'user',
    content: `pesan ${index}`,
    ts: index,
  }));
  const compacted = compactMessages(messages, 4);
  assert.equal(compacted.length, 5);
  assert.equal(compacted[0].summary, true);
  assert.equal(compacted.at(-1).content, 'pesan 19');
});

test('contextInfo reports a bounded percentage', () => {
  const info = contextInfo([{ role: 'user', content: 'x'.repeat(4000) }]);
  assert.ok(info.used > 0);
  assert.ok(info.percent >= 0 && info.percent <= 100);
});

test('modern loop turns a model error into a blocker report instead of an empty failure', async () => {
  const result = await loop.run('Lakukan task.', {
    callModel: async () => { throw new Error('model down'); },
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, true);
  assert.match(result.output, /Model error: model down/);
  assert.match(result.output, /stopped the loop/);
});

test('modern loop refuses a final answer while todos are still pending', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'langkah.txt'), 'ok\n');
  const events = [];
  const result = await loop.run('Selesaikan dua langkah.', {
    workspace,
    maxSteps: 8,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"todo_write","args":{"todos":[{"content":"baca file","status":"pending"}]}}',
      '{"action":"final","answer":"Selesai."}',
      '{"action":"todo_write","args":{"todos":[{"content":"baca file","status":"done"}]}}',
      '{"action":"read_file","args":{"path":"langkah.txt"}}',
      '{"action":"final","answer":"Selesai dengan todo lengkap."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Selesai dengan todo lengkap.');
  assert.equal(result.todos[0].status, 'done');
  assert.ok(events.some((event) => event.type === 'todo_gate'));
});

test('modern loop runs the verification command before accepting a final answer', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'cek.txt'), 'ok\n');
  const events = [];
  const result = await loop.run('Selesaikan task ini.', {
    workspace,
    maxSteps: 2,
    verifyCommand: 'test -f belum-ada.txt',
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"cek.txt"}}',
      '{"action":"final","answer":"Selesai."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, true);
  assert.match(result.error, /Verification failed/);
  assert.ok(events.some((event) => event.type === 'verification' && event.ok === false));
});

test('agent preloads relevant imported skills into the planning prompt', async () => {
  let prompt = '';
  const result = await loop.run('Perbaiki bug tool call yang berulang dan berhenti sebelum selesai', {
    maxSteps: 1,
    callModel: async (request) => {
      if (!prompt) prompt = request.prompt;
      return '{"action":"final","answer":"ok"}';
    },
  });
  assert.equal(result.success, true);
  assert.match(prompt, /SKILL PRELOAD/);
  assert.match(prompt, /systematic-debugging/);
  assert.match(prompt, /verification-before-completion/);
});

test('simple greetings bypass tools, todos, and the agent loop', async () => {
  let prompt = '';
  const result = await loop.run('halo exel', {
    callModel: async (request) => {
      prompt = request.prompt;
      return '{"action":"final","answer":"Halo! Ada yang bisa saya bantu?"}';
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Halo! Ada yang bisa saya bantu?');
  assert.equal(result.steps.length, 0);
  assert.match(prompt, /without tools/);
  assert.doesNotMatch(prompt, /TODO BELUM SELESAI/);
  assert.equal(loop.isSimpleChat('halo exel'), true);
  assert.equal(loop.isSimpleChat('perbaiki bug di agent loop'), false);
});

test('native loop surfaces provider reasoning as thinking events', async () => {
  const provider = require('../provider/router');
  const original = provider.chat;
  const events = [];
  provider.chat = async () => ({
    content: 'Halo, saya Exelyn.',
    message: { reasoning_content: 'Saya perlu menjawab dengan singkat.' },
    tool_calls: [],
  });
  try {
    const result = await loop.runNative('halo exel', {
      maxSteps: 1,
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Halo, saya Exelyn.');
    assert.ok(events.some((event) => event.type === 'thinking' && /menjawab/.test(event.text)));
  } finally {
    provider.chat = original;
  }
});

test('reasoningText handles native and array reasoning payloads', () => {
  assert.equal(loop.reasoningText({ message: { reasoning_content: 'cek file' } }), 'cek file');
  assert.equal(loop.reasoningText({ message: { reasoning: [{ text: 'a' }, { text: 'b' }] } }), 'a\nb');
  assert.equal(loop.reasoningText({ message: { reasoning_content: '[REDACTED]' } }), '');
});

test('native tool loop is automatic when the provider supports it', async () => {
  const provider = require('../provider/router');
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const events = [];
  let turn = 0;
  provider.supportsNativeTools = () => true;
  provider.chat = async () => {
    turn += 1;
    if (turn === 1) {
      return {
        content: null,
        message: {},
        tool_calls: [{ id: 'pkg', type: 'function', function: { name: 'read_file', arguments: '{"path":"package.json"}' } }],
      };
    }
    return { content: 'Sudah dicek.', tool_calls: [], message: {} };
  };
  try {
    const result = await loop.run('cek file package.json', { onEvent: (event) => events.push(event) });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Sudah dicek.');
    assert.ok(events.some((event) => event.type === 'start' && event.native === true));
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('provider router advertises native chat for every keyed provider adapter', () => {
  const provider = require('../provider/router');
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-key';
  try {
    assert.equal(provider.supportsNativeTools('openai'), true);
    assert.equal(provider.supportsNativeTools('gemini'), false);
  } finally {
    if (previous == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test('a command timeout blocks the hanging call without ending the turn', () => {
  const guardrails = require('../agent/guardrails');
  const guard = guardrails.create({});
  const args = { command: 'python3 hitung.py' };
  const first = guardrails.recordResult(guard, 'run_command', args, false, 'ERROR: timeout setelah 8000 ms');
  assert.equal(first.hardStop, false);
  assert.equal(first.timeout, true);
  assert.equal(first.blocked, true);
  assert.match(first.message, /inspect input\/stdin\/loops/i);
  assert.equal(guardrails.checkRepeat(guard, 'run_command', args).blocked, true);

  guardrails.clearAfterEdit(guard);
  assert.equal(Boolean(guardrails.checkRepeat(guard, 'run_command', args).blocked), false);
});

test('native loop runs real tools before finish when both arrive in one response', async () => {
  const provider = require('../provider/router');
  const original = {
    chat: provider.chat,
    currentProvider: provider.currentProvider,
  };
  const workspace = tempWorkspace();
  let calls = 0;
  provider.currentProvider = () => 'nvidia';
  provider.chat = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        content: null,
        tool_calls: [
          { id: 'w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'a.txt', content: 'hello' }) } },
          { id: 'f1', type: 'function', function: { name: 'finish', arguments: JSON.stringify({ message: 'Selesai, a.txt dibuat.' }) } },
        ],
      };
    }
    return { content: 'Selesai, a.txt dibuat.', tool_calls: [] };
  };
  try {
    const result = await loop.runNative('buat a.txt', {
      workspace,
      maxSteps: 3,
      autoApprove: true,
      judge: false,
      codingGate: false,
      webGate: false,
      lsp: false,
      autoSkills: false,
    });
    assert.equal(result.success, true);
    assert.equal(fs.readFileSync(path.join(workspace, 'a.txt'), 'utf8'), 'hello');
  } finally {
    provider.chat = original.chat;
    provider.currentProvider = original.currentProvider;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a project question is answered without forcing a build action', async () => {
  const events = [];
  let calls = 0;
  const result = await loop.run('kita sedang membangun project apa?', {
    workspace: process.cwd(),
    maxSteps: 2,
    judge: false,
    autoSkills: false,
    lsp: false,
    onEvent: (event) => events.push(event.type),
    callModel: async () => {
      calls += 1;
      return JSON.stringify({ action: 'final', answer: 'Kita sedang membangun Exelyn Agent, asisten coding berbasis terminal.' });
    },
  });
  assert.equal(result.success, true);
  assert.equal(calls, 1);
  assert.ok(!events.includes('tool_start'));
});

test('a new question after a coding task does not inherit the old task', async () => {
  const events = [];
  const result = await loop.run('gimana cara pakai git?', {
    workspace: process.cwd(),
    history: [
      { role: 'user', content: 'perbaiki bug hitung.py' },
      { role: 'assistant', content: 'Bug sudah diperbaiki.' },
    ],
    maxSteps: 2,
    judge: false,
    autoSkills: false,
    lsp: false,
    onEvent: (event) => events.push(event.type),
    callModel: async () => JSON.stringify({ action: 'final', answer: 'Jalankan git status, lalu git add dan git commit.' }),
  });
  assert.equal(result.success, true);
  assert.ok(!events.includes('tool_start'));
});

test('a polite question does not inherit the old coding task either', async () => {
  const events = [];
  const result = await loop.run('bisa jelaskan apa itu closure?', {
    workspace: process.cwd(),
    history: [{ role: 'user', content: 'perbaiki bug hitung.py' }],
    maxSteps: 2,
    judge: false,
    autoSkills: false,
    lsp: false,
    onEvent: (event) => events.push(event.type),
    callModel: async () => JSON.stringify({ action: 'final', answer: 'Closure adalah fungsi yang mengingat scope tempat ia dibuat.' }),
  });
  assert.equal(result.success, true);
  assert.ok(!events.includes('tool_start'));
});

test('json protocol accepts tool arguments encoded as a JSON string', async () => {
  const workspace = tempWorkspace();
  const result = await loop.run('buat hasil.txt', {
    workspace,
    maxSteps: 3,
    autoApprove: true,
    judge: false,
    actionGate: false,
    failureGate: false,
    evidenceGate: false,
    todoGate: false,
    callModel: fakeModel([
      JSON.stringify({ action: 'write_file', args: JSON.stringify({ path: 'hasil.txt', content: 'ok' }) }),
      '{"action":"final","answer":"File hasil.txt dibuat."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(fs.readFileSync(path.join(workspace, 'hasil.txt'), 'utf8'), 'ok');
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('apply_patch refreshes the mutation list so a later read is not stale', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'old\n');
  const patch = '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n';
  const result = await loop.run('baca a.txt lalu patch', {
    workspace,
    maxSteps: 6,
    autoApprove: true,
    judge: false,
    actionGate: false,
    failureGate: false,
    evidenceGate: false,
    todoGate: false,
    tools: ['read_file', 'apply_patch', 'write_file', 'run_command', 'finish'],
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"a.txt"}}',
      JSON.stringify({ action: 'apply_patch', args: { patch } }),
      '{"action":"read_file","args":{"path":"a.txt"}}',
      '{"action":"final","answer":"File a.txt sudah diperbarui."}',
    ]),
  });
  assert.equal(result.success, true);
  const reads = result.observations.filter((item) => item.tool === 'read_file');
  assert.equal(reads.length, 2);
  assert.match(String(reads[1].result), /new/);
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('native loop executes independent read tool calls in parallel', async () => {
  const provider = require('../provider/router');
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-native-parallel-'));
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'alpha');
  fs.writeFileSync(path.join(workspace, 'b.txt'), 'beta');
  let turn = 0;
  provider.supportsNativeTools = () => true;
  provider.chat = async () => {
    turn += 1;
    if (turn === 1) {
      return {
        content: null,
        message: {},
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
          { id: 'b', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.txt"}' } },
        ],
      };
    }
    return { content: 'alpha beta', tool_calls: [], message: {} };
  };
  try {
    const result = await loop.run('Baca a.txt dan b.txt.', { workspace, maxSteps: 3 });
    assert.equal(result.success, true);
    assert.equal(result.steps.length, 2);
    assert.match(result.observations.map((item) => item.result).join(' '), /alpha/);
    assert.match(result.observations.map((item) => item.result).join(' '), /beta/);
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('small tasks use a compact prompt and a reduced tool list', async () => {
  let prompt = '';
  let systemPrompt = '';
  const result = await loop.run('buat file otomiklab.py yaitu program pengecekan project otomatis berbasis termux-api', {
    maxSteps: 1,
    autoResume: false,
    codingGate: false,
    callModel: async (request) => {
      if (!prompt) prompt = request.prompt;
      if (!systemPrompt) systemPrompt = request.systemPrompt;
      return '{"action":"final","answer":"ok"}';
    },
  });
  assert.equal(result.success, true);
  assert.ok(prompt.length < 10000, `prompt too large: ${prompt.length}`);
  assert.ok(systemPrompt.length < 4000, `system prompt too large: ${systemPrompt.length}`);
  assert.doesNotMatch(prompt, /delegate_parallel/);
});

test('native loop emits a visible thinking event even when the provider has no reasoning field', async () => {
  const provider = require('../provider/router');
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const events = [];
  provider.supportsNativeTools = () => true;
  provider.chat = async () => ({ content: 'Saya cek dulu.', tool_calls: [], message: {} });
  try {
    await loop.run('jelaskan status project', { onEvent: (event) => events.push(event) });
    assert.ok(events.some((event) => event.type === 'thinking' && event.kind === 'status' && /^Langkah \d+/.test(event.text)));
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
  }
});

test('native tools stay enabled even when EXELYN_NATIVE_TOOLS=0 is set', async () => {
  const provider = require('../provider/router');
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const previous = process.env.EXELYN_NATIVE_TOOLS;
  const events = [];
  process.env.EXELYN_NATIVE_TOOLS = '0';
  provider.supportsNativeTools = () => true;
  provider.chat = async () => ({ content: 'ok', tool_calls: [], message: {} });
  try {
    await loop.run('buat file otomiklab.py yaitu program pengecekan project otomatis', { onEvent: (event) => events.push(event) });
    assert.ok(events.some((event) => event.type === 'start' && event.native === true));
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
    if (previous == null) delete process.env.EXELYN_NATIVE_TOOLS;
    else process.env.EXELYN_NATIVE_TOOLS = previous;
  }
});

test('action requests keep media and channel tools available in fast context', () => {
  const camera = loop.fastContext('jalankan kamera belakang lalu potret kirim hasilnya ke telegram', {});
  assert.equal(Array.isArray(camera.tools), false);
  assert.equal(loop.needsActionTools('jalankan kamera belakang lalu potret kirim hasilnya ke telegram'), true);
  const tools = require('../agent/modern_tools');
  assert.ok(tools.get('take_photo'));
  assert.ok(tools.get('photo_to_telegram'));
  assert.ok(tools.get('telegram_photo'));
});

test('tool args normalize common model aliases before execution', async () => {
  const tools = require('../agent/modern_tools');
  assert.equal(tools.normalizeToolArgs('run_command', { cmd: 'npm test' }).command, 'npm test');
  assert.equal(tools.normalizeToolArgs('run_command', { input: 'python3 main.py' }).command, 'python3 main.py');
  assert.equal(tools.normalizeToolArgs('write_file', { file: 'a.py', code: 'print(1)' }).path, 'a.py');
  assert.equal(tools.normalizeToolArgs('write_file', { file: 'a.py', code: 'print(1)' }).content, 'print(1)');
  assert.equal(tools.normalizeToolArgs('edit_file', { file: 'a.py', search: 'x', replacement: 'y' }).old, 'x');
  assert.equal(tools.normalizeToolArgs('read_file', { filename: 'a.py' }).path, 'a.py');

  const reference = tools.normalizeToolArgs('object_reference', { action: 'save', name: 'helm', spec: { size: [1, 2, 3], parts: [{ name: 'shell' }] } });
  assert.equal(reference.object, 'helm');
  assert.deepEqual(reference.parts, [{ name: 'shell' }]);
  assert.equal(tools.normalizeToolArgs('model_tool', { object: 'helm' }).reference, 'helm');

  const workspace = tempWorkspace();
  try {
    const result = await tools.execute('run_command', { cmd: 'printf ok' }, { workspace, fullAccess: true });
    assert.match(result, /exit=0/);
    assert.match(result, /ok/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('action request cannot be finalized with a promise and no tool call', async () => {
  const events = [];
  const result = await loop.runJson('jalankan kamera belakang lalu potret kirim hasilnya ke telegram', {
    maxSteps: 2,
    onEvent: (event) => events.push(event),
    callModel: async () => '{"action":"final","answer":"Tool akan mengambil foto dan mengirim ke Telegram. Proses berjalan."}',
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, true);
  assert.match(result.error, /did not execute it/);
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'action'));
});

test('camera plus telegram task requires both tool families before final', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'catatan.txt'), 'ok\n');
  const result = await loop.runJson('ambil foto kamera lalu kirim ke telegram', {
    workspace,
    maxSteps: 3,
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"catatan.txt"}}',
      '{"action":"final","answer":"Foto sudah dikirim ke Telegram."}',
      '{"action":"final","answer":"Foto sudah dikirim ke Telegram."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, true);
  assert.match(result.error, /ambil foto|Telegram/);
});

test('follow-up after an action task stays in the agent loop', () => {
  const history = [{ role: 'user', content: 'jalankan kamera belakang lalu kirim ke telegram' }];
  assert.equal(loop.isSimpleChat('ya', { history }), false);
  assert.equal(loop.isSimpleChat('iya mana', { history }), false);
  assert.equal(loop.isSimpleChat('halo', { history: [] }), true);
});

test('action gate forces a real tool call after a promise-only reply', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'catatan.txt'), 'isi 42\n');
  const events = [];
  const result = await loop.runJson('baca catatan.txt lalu sebutkan angkanya', {
    workspace,
    maxSteps: 4,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"final","answer":"Saya akan membaca catatan.txt sekarang."}',
      '{"action":"read_file","args":{"path":"catatan.txt"}}',
      '{"action":"final","answer":"Angkanya 42."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Angkanya 42.');
  assert.equal(result.steps[0].role, 'read_file');
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'action'));
});

test('action gate rejects a final that only promises ongoing work', async () => {
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'catatan.txt'), 'isi 42\n');
  const events = [];
  const result = await loop.runJson('baca catatan.txt lalu sebutkan angkanya', {
    workspace,
    maxSteps: 4,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"catatan.txt"}}',
      '{"action":"final","answer":"Saya akan membaca catatan.txt sekarang."}',
      '{"action":"final","answer":"Angkanya 42."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Angkanya 42.');
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'action' && /plan or a process/.test(event.message)));
});

test('failed tool blocks the final answer until the agent repairs it', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const result = await loop.run('Perbaiki file hilang.txt sampai ada', {
    workspace,
    maxSteps: 6,
    judge: false,
    autoApprove: true,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"hilang.txt"}}',
      '{"action":"final","answer":"File tidak ada."}',
      '{"action":"write_file","args":{"path":"hilang.txt","content":"ok"}}',
      '{"action":"final","answer":"File hilang.txt sudah dibuat."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.equal(result.output, 'File hilang.txt sudah dibuat.');
  assert.equal(result.steps[0].ok, false);
  assert.equal(result.steps[1].ok, true);
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'failure'));
});

test('native loop streams tokens and clears preamble before tool calls', async () => {
  const provider = require('../provider/router');
  const workspace = tempWorkspace();
  fs.writeFileSync(path.join(workspace, 'catatan.txt'), 'isi rahasia 42\n');

  const original = {
    supportsNativeTools: provider.supportsNativeTools,
    chatStream: provider.chatStream,
    currentProvider: provider.currentProvider,
  };
  let call = 0;
  provider.supportsNativeTools = () => true;
  provider.currentProvider = () => 'nvidia';
  provider.chatStream = async (messages, options, onDelta) => {
    call += 1;
    if (call === 1) {
      onDelta('Saya baca dulu. ');
      return {
        content: 'Saya baca dulu.',
        tool_calls: [{
          id: 'call-1',
          type: 'function',
          function: { name: 'read_file', arguments: JSON.stringify({ path: 'catatan.txt' }) },
        }],
      };
    }
    onDelta('Angkanya 42.');
    return { content: 'Angkanya 42.', tool_calls: [] };
  };

  const tokens = [];
  const events = [];
  try {
    const result = await loop.runNative('Baca catatan.txt dan sebutkan angkanya.', {
      workspace,
      stream: true,
      judge: false,
      autoSkills: false,
      maxSteps: 3,
      onToken: (token) => tokens.push(token),
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    assert.match(result.output, /42/);
    assert.ok(events.some((event) => event.type === 'assistant_reset'));
    assert.deepEqual(tokens, ['Saya baca dulu. ', 'Angkanya 42.']);
  } finally {
    provider.supportsNativeTools = original.supportsNativeTools;
    provider.chatStream = original.chatStream;
    provider.currentProvider = original.currentProvider;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('simple chat streams its answer without duplicating the final text', async () => {
  const provider = require('../provider/router');
  const original = {
    supportsNativeTools: provider.supportsNativeTools,
    chatStream: provider.chatStream,
  };
  provider.supportsNativeTools = () => true;
  provider.chatStream = async (messages, options, onDelta) => {
    onDelta('Halo ');
    onDelta('dunia');
    return { content: 'Halo dunia', tool_calls: [] };
  };
  const tokens = [];
  try {
    const result = await loop.runSimpleChat('halo', {
      stream: true,
      judge: false,
      autoSkills: false,
      onToken: (token) => tokens.push(token),
    });
    assert.equal(result.success, true);
    assert.equal(result.output, 'Halo dunia');
    assert.deepEqual(tokens, ['Halo ', 'dunia']);
  } finally {
    provider.supportsNativeTools = original.supportsNativeTools;
    provider.chatStream = original.chatStream;
  }
});

test('simple chat does not replay an unrelated earlier topic', async () => {
  const provider = require('../provider/router');
  const original = {
    supportsNativeTools: provider.supportsNativeTools,
    chat: provider.chat,
  };
  let prompt = '';
  provider.supportsNativeTools = () => true;
  provider.chat = async (messages) => {
    prompt = messages.map((message) => String(message.content || '')).join('\n');
    return { content: 'Halo! Ada yang bisa saya bantu?', tool_calls: [] };
  };
  try {
    const result = await loop.runSimpleChat('halo', {
      judge: false,
      autoSkills: false,
      history: [
        { role: 'user', content: 'anda tahu hermes agent dan open code?' },
        { role: 'assistant', content: 'Ya, saya tahu Hermes Agent.' },
      ],
    });
    assert.equal(result.success, true);
    assert.match(prompt, /halo/i);
    assert.doesNotMatch(prompt, /hermes/i);
  } finally {
    provider.supportsNativeTools = original.supportsNativeTools;
    provider.chat = original.chat;
  }
});

test('modern loop recovers after a blocked repeated write and finishes with a new approach', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const repeated = '{"action":"write_file","args":{"path":"landing.html","content":"<html></html>"}}';
  const result = await loop.run('Buat landing page.', {
    workspace,
    maxSteps: 20,
    judge: false,
    codingGate: false,
    webGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      repeated,
      repeated,
      repeated,
      repeated,
      repeated,
      repeated,
      '{"action":"write_file","args":{"path":"landing.html","content":"<html><body>baru</body></html>"}}',
      '{"action":"run_command","args":{"command":"test -s landing.html"}}',
      '{"action":"final","answer":"Landing page selesai dibuat dengan pendekatan baru."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.match(result.output, /pendekatan baru/);
  assert.ok(events.some((event) => event.type === 'recovery'));
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'hard_stop'));
  assert.match(fs.readFileSync(path.join(workspace, 'landing.html'), 'utf8'), /baru/);
});

test('modern loop reports a blocker only after recovery attempts are exhausted', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const repeated = '{"action":"write_file","args":{"path":"landing.html","content":"<html></html>"}}';
  const result = await loop.run('Buat landing page.', {
    workspace,
    maxSteps: 20,
    judge: false,
    codingGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    autoContinue: false,
    recoveryAttempts: 2,
    onEvent: (event) => events.push(event),
    callModel: fakeModel(Array.from({ length: 20 }, () => repeated)),
  });
  assert.equal(result.blocked, true);
  assert.equal(result.retryable, false);
  assert.ok(events.filter((event) => event.type === 'recovery' && event.kind === 'repeat').length >= 2);
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'hard_stop'));
});

test('native loop recovers from a repeated tool and completes the task', async () => {
  const provider = require('../provider/router');
  const workspace = tempWorkspace();
  const original = {
    chat: provider.chat,
    currentProvider: provider.currentProvider,
  };
  let call = 0;
  provider.currentProvider = () => 'nvidia';
  provider.chat = async () => {
    call += 1;
    if (call <= 6) {
      return {
        content: null,
        tool_calls: [{
          id: `call-${call}`,
          type: 'function',
          function: { name: 'write_file', arguments: JSON.stringify({ path: 'landing.html', content: '<html></html>' }) },
        }],
      };
    }
    if (call === 7) {
      return {
        content: null,
        tool_calls: [{
          id: 'call-7',
          type: 'function',
          function: { name: 'write_file', arguments: JSON.stringify({ path: 'landing.html', content: '<html><body>native baru</body></html>' }) },
        }],
      };
    }
    return { content: 'Landing page native selesai.', tool_calls: [] };
  };
  const events = [];
  try {
    const result = await loop.runNative('Buat landing page.', {
      workspace,
      maxSteps: 20,
      judge: false,
      codingGate: false,
      webGate: false,
      lsp: false,
      autoSkills: false,
      autoApprove: true,
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.match(result.output, /native selesai/);
    assert.ok(events.some((event) => event.type === 'recovery'));
    assert.match(fs.readFileSync(path.join(workspace, 'landing.html'), 'utf8'), /native baru/);
  } finally {
    provider.chat = original.chat;
    provider.currentProvider = original.currentProvider;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('modern loop recovers from a failure hard stop by switching strategy', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const result = await loop.run('Perbaiki dua file yang hilang.', {
    workspace,
    maxSteps: 20,
    judge: false,
    codingGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    failureHardStop: true,
    failureHardStopAfter: 2,
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"read_file","args":{"path":"hilang-a.txt"}}',
      '{"action":"read_file","args":{"path":"hilang-b.txt"}}',
      '{"action":"write_file","args":{"path":"hasil.txt","content":"berhasil"}}',
      '{"action":"final","answer":"File hasil.txt sudah dibuat setelah recovery."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.match(result.output, /setelah recovery/);
  assert.ok(events.some((event) => event.type === 'recovery' && event.kind === 'failure'));
  assert.match(fs.readFileSync(path.join(workspace, 'hasil.txt'), 'utf8'), /berhasil/);
});

test('modern loop retries a transient model error instead of stopping', async () => {
  let calls = 0;
  const result = await loop.runJson('Jawab task ini.', {
    maxSteps: 10,
    judge: false,
    callModel: async () => {
      calls += 1;
      if (calls === 1) throw new Error('timeout sementara');
      return '{"action":"final","answer":"Selesai setelah model pulih."}';
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.blocked, undefined);
  assert.match(result.output, /model pulih/);
  assert.equal(calls, 2);
});

test('a write allows one fresh re-read but blocks an unchanged read loop', async () => {
  const workspace = tempWorkspace();
  const events = [];
  const result = await loop.run('Tulis lalu baca berulang.', {
    workspace,
    maxSteps: 8,
    autoApprove: true,
    judge: false,
    actionGate: false,
    failureGate: false,
    evidenceGate: false,
    todoGate: false,
    tools: ['write_file', 'read_file', 'finish'],
    onEvent: (event) => events.push(event),
    callModel: fakeModel([
      '{"action":"write_file","args":{"path":"loop.txt","content":"isi\\n"}}',
      '{"action":"read_file","args":{"path":"loop.txt"}}',
      '{"action":"read_file","args":{"path":"loop.txt"}}',
      '{"action":"read_file","args":{"path":"loop.txt"}}',
      '{"action":"read_file","args":{"path":"loop.txt"}}',
      '{"action":"final","answer":"Selesai."}',
    ]),
  });
  assert.equal(result.success, true);
  assert.equal(result.output, 'Selesai.');
  const reads = events.filter((event) => event.type === 'tool_start' && event.tool === 'read_file');
  assert.equal(reads.length, 2, 'only the first read and one fresh re-read may run');
  assert.ok(events.some((event) => event.type === 'guardrail' && event.kind === 'repeat'));
  fs.rmSync(workspace, { recursive: true, force: true });
});
