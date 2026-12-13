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
    result: 'File written: mahjong.py',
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
  assert.match(workingMemory.render(state), /Do not create a new file/);
});

test('a new question does not continue an old artifact', () => {
  const previous = workingMemory.derive(history, 'buat program python kasino mahjong.py');
  const next = workingMemory.derive(history, 'bisa jelaskan apa itu closure?', previous);
  assert.equal(next.continuation, false);
  assert.equal(next.artifacts.length, 0);
  assert.match(next.goal, /closure/i);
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
  assert.match(seen, /WORKING MEMORY — ACTIVE TASK/);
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
  assert.match(prompt, /WORKING MEMORY — ACTIVE TASK/);
  assert.match(prompt, /mahjong\.py/);
  assert.match(prompt, /switch topics/);
  assert.ok(prompt.indexOf('## WORKING MEMORY — ACTIVE TASK') < prompt.indexOf('\nCONVERSATION HISTORY\n'));
});

test('new project request clears old artifacts and keeps verbatim user requests', () => {
  const state = workingMemory.derive(history, 'buat project baru bernama Notes App');
  assert.equal(state.newProject, true);
  assert.equal(state.artifacts.length, 0);
  const rendered = workingMemory.render(state);
  assert.match(rendered, /NEW PROJECT/);
  assert.match(rendered, /Recent user requests/);
  assert.match(rendered, /buat project baru bernama Notes App/);
});

test('a new task drops old questions and answers from working memory', () => {
  const mixed = [
    { role: 'user', content: 'kamu tahu hermes agent tidak?' },
    { role: 'assistant', content: 'Ya, saya tahu Hermes Agent dan fitur-fiturnya.' },
    { role: 'user', content: 'buatkan aplikasi fullstack manajemen proyek dengan auth dan dashboard' },
  ];
  const current = 'buatkan aplikasi fullstack manajemen proyek dengan auth dan dashboard';
  const state = workingMemory.derive(mixed, current);
  const rendered = workingMemory.render(state);

  assert.equal(state.continuation, false);
  assert.equal(state.goal, current);
  assert.deepEqual(state.requests, [current]);
  assert.deepEqual(state.decisions, []);
  assert.doesNotMatch(rendered, /hermes/i);
  assert.match(rendered, /aplikasi fullstack/);
});

test('prompt for a new task does not replay the previous chat topic', () => {
  const mixed = [
    { role: 'user', content: 'kamu tahu hermes agent tidak?' },
    { role: 'assistant', content: 'Ya, saya tahu Hermes Agent dan fitur-fiturnya.' },
    { role: 'user', content: 'buatkan aplikasi fullstack manajemen proyek dengan auth dan dashboard' },
  ];
  const current = 'buatkan aplikasi fullstack manajemen proyek dengan auth dan dashboard';
  const state = workingMemory.derive(mixed, current);
  const prompt = loop.buildPrompt({
    input: current,
    history: mixed,
    todos: [],
    observations: [],
    workingMemory: state,
  }, {
    fast: true,
    tools: [],
    workingMemory: state,
    memoryRelevant: [],
  });

  assert.deepEqual(loop.scopeHistory(mixed, current, state), []);
  assert.doesNotMatch(prompt, /hermes/i);
  assert.match(prompt, /aplikasi fullstack/);
});

test('a follow-up keeps the active task and drops an earlier unrelated topic', () => {
  const current = 'buatkan aplikasi fullstack manajemen proyek dengan auth dan dashboard';
  const followUp = 'tambahkan halaman login dan role admin';
  const mixed = [
    { role: 'user', content: 'kamu tahu hermes agent tidak?' },
    { role: 'assistant', content: 'Ya, saya tahu Hermes Agent dan fitur-fiturnya.' },
    { role: 'user', content: current },
    { role: 'assistant', content: 'Saya mulai membuat aplikasi fullstack.' },
    { role: 'user', content: followUp },
  ];
  const base = workingMemory.derive(mixed.slice(0, 4), current);
  const state = workingMemory.derive(mixed, followUp, base);
  const rendered = workingMemory.render(state);
  const scoped = loop.scopeHistory(mixed, followUp, state);

  assert.equal(state.continuation, true);
  assert.equal(state.goal, current);
  assert.doesNotMatch(rendered, /hermes/i);
  assert.ok(scoped.some((message) => String(message.content).includes(current)));
  assert.ok(!scoped.some((message) => /hermes/i.test(String(message.content))));
});
