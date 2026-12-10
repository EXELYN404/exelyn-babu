'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const loop = require('../agent/modern_loop');
const workingMemory = require('../utils/working_memory');

const history = [
  { role: 'user', content: 'buat program python kasino mahjong.py', ts: 1 },
  {
    role: 'tool',
    name: 'write_file',
    content: '{"path":"mahjong.py","content":"print(1)"}',
    result: 'File ditulis: mahjong.py',
    ts: 2,
  },
  { role: 'assistant', content: 'File mahjong.py sudah dibuat. Jalankan python mahjong.py', ts: 3 },
];

test('working memory keeps the active artifact and original goal on a follow-up', () => {
  const state = workingMemory.derive(
    history,
    'bisa tidak dibuat jadi beranimasi dan 3D tapi pixel dan bisa dijalankan langsung di terminal secara interaktif'
  );
  assert.equal(state.continuation, true);
  assert.equal(state.goal, 'buat program python kasino mahjong.py');
  assert.equal(state.artifacts[0].path, 'mahjong.py');
  assert.equal(state.artifacts[0].tool, 'write_file');
  assert.match(workingMemory.render(state), /Jangan membuat file\/proyek\/objek baru/);
});

test('working memory does not treat a new build request as a continuation', () => {
  const state = workingMemory.derive(history, 'buat program python kasino baru');
  assert.equal(state.continuation, false);
  assert.equal(state.goal, 'buat program python kasino baru');
});

test('follow-up resolution carries the previous task into the effective request', () => {
  const request = loop.effectiveRequest({
    input: 'bisa tidak dibuat jadi beranimasi dan 3D tapi pixel dan bisa dijalankan langsung di terminal secara interaktif',
    history,
  });
  assert.match(request, /^buat program python kasino mahjong\.py/);
  assert.match(request, /3D/);
});

test('agent loop passes the active artifact into a follow-up prompt', async () => {
  let seen = '';
  const result = await loop.run(
    'bisa tidak dibuat jadi beranimasi dan 3D tapi pixel dan bisa dijalankan langsung di terminal secara interaktif',
    {
      history,
      workspace: process.cwd(),
      callModel: async ({ prompt }) => {
        seen = prompt;
        return '{"action":"final","answer":"Saya lanjutkan mahjong.py."}';
      },
    }
  );
  assert.equal(result.success, true);
  assert.match(seen, /WORKING MEMORY — TASK AKTIF/);
  assert.match(seen, /mahjong\.py/);
  assert.equal(result.workingMemory.goal, 'buat program python kasino mahjong.py');
});

test('agent prompt injects working memory before the conversation history', () => {
  const state = workingMemory.derive(history, 'buat jadi 3D interaktif');
  const prompt = loop.buildPrompt({
    input: 'buat jadi 3D interaktif',
    history,
    todos: [],
    observations: [],
    workingMemory: state,
  }, {
    fast: true,
    tools: [],
    workingMemory: state,
    memoryRelevant: [],
  });
  assert.match(prompt, /WORKING MEMORY — TASK AKTIF/);
  assert.match(prompt, /mahjong\.py/);
  assert.match(prompt, /Jangan mengganti topik/);
  assert.ok(prompt.indexOf('## WORKING MEMORY — TASK AKTIF') < prompt.indexOf('\nRIWAYAT PERCAKAPAN\n'));
});
