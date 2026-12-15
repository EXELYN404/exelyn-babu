'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-events-'));
process.env.EXELYN_TRACE_DIR = dir;
const trace = require('../agent/trace');
const replay = require('../agent/replay');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('trace events form a verifiable hash chain', () => {
  const id = `chain-${Date.now()}`;
  trace.append(id, { type: 'start', input: 'buat app.js' });
  trace.append(id, { type: 'tool', tool: 'write_file', args: { path: 'app.js' }, result: 'ok' });
  trace.append(id, { type: 'final', text: 'selesai' });
  trace.flush();
  const events = trace.read(id);
  assert.equal(events.length, 3);
  assert.deepEqual(events.map((event) => event.seq), [1, 2, 3]);
  assert.equal(events[0].prevHash, '');
  assert.equal(events[1].prevHash, events[0].hash);
  assert.equal(trace.verify(id).ok, true);
});

test('event digest summarizes a trace and replay exposes it', () => {
  const id = `digest-${Date.now()}`;
  trace.append(id, { type: 'start', input: 'buat app.js', step: 0 });
  trace.append(id, { type: 'tool', tool: 'write_file', args: { path: 'app.js' }, result: 'ok', step: 1 });
  trace.append(id, { type: 'final', text: 'selesai', step: 2 });
  trace.flush();
  const digest = trace.digest(id);
  assert.equal(digest.ok, true);
  assert.equal(digest.start, 'buat app.js');
  assert.equal(digest.final, 'selesai');
  assert.deepEqual(digest.tools, ['write_file']);
  assert.deepEqual(digest.files, ['app.js']);
  assert.equal(digest.verify.ok, true);
  assert.equal(replay.digest(id).id, id);
});

test('event fork copies a prefix and keeps a valid chain', () => {
  const id = `fork-source-${Date.now()}`;
  trace.append(id, { type: 'start', input: 'task' });
  trace.append(id, { type: 'tool', tool: 'read_file', args: { path: 'a.js' } });
  trace.append(id, { type: 'final', text: 'done' });
  trace.flush();
  const fork = trace.fork(id, 2, { id: `fork-target-${Date.now()}` });
  assert.equal(fork.ok, true);
  assert.equal(fork.count, 2);
  assert.equal(fork.events, 2);
  assert.equal(trace.verify(fork.id).ok, true);
  assert.equal(trace.digest(fork.id).start, 'task');
});

test('tampering is detected by verify', () => {
  const id = `tamper-${Date.now()}`;
  trace.append(id, { type: 'start', input: 'safe' });
  trace.append(id, { type: 'final', text: 'done' });
  trace.flush();
  const file = path.join(dir, `${id}.jsonl`);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const first = JSON.parse(lines[0]);
  first.input = 'tampered';
  lines[0] = JSON.stringify(first);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  assert.equal(trace.verify(id).ok, false);
});
