'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-proof-'));
process.env.EXELYN_ATTEST_DIR = path.join(root, 'attest');
process.env.EXELYN_A2A_DIR = path.join(root, 'tasks');
process.env.EXELYN_A2A_PROOF_DIR = path.join(root, 'proofs');

const a2a = require('../agent/a2a');
const proof = require('../agent/proof_bundle');
const tools = require('../agent/modern_tools');

function fakeService() {
  const listeners = new Map();
  const states = new Map();
  const emit = (id, event) => {
    const state = states.get(id);
    if (state) state.events.push(event);
    for (const listener of listeners.get(id) || []) listener(event);
  };
  return {
    start(options) {
      const id = `session-${states.size + 1}`;
      states.set(id, { id, status: 'running', events: [] });
      setTimeout(() => {
        emit(id, { type: 'start', input: options.input });
        emit(id, { type: 'tool_start', id: 'call-1', tool: 'read_file', args: { path: 'README.md' } });
        emit(id, { type: 'tool_result', id: 'call-1', tool: 'read_file', ok: true, result: 'ok' });
        emit(id, { type: 'final', ok: true, output: `done: ${options.input}` });
        states.get(id).status = 'done';
        emit(id, { type: 'session_end', status: 'done' });
      }, 0);
      return { ok: true, session: { id } };
    },
    subscribe(id, listener) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(listener);
      return () => listeners.get(id).delete(listener);
    },
    get(id) {
      const state = states.get(id);
      return state ? { ...state, events: state.events.slice() } : null;
    },
    cancel(id) {
      const state = states.get(id);
      if (state) state.status = 'cancelled';
      emit(id, { type: 'cancel' });
      return { ok: true };
    },
    steer(id, input) {
      emit(id, { type: 'steer', input });
      return { ok: true };
    },
  };
}

async function completedTask(text = 'verify the build') {
  const response = await a2a.handleRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'SendMessage',
    params: { message: a2a.userMessage(text) },
  }, { sessionService: fakeService(), timeoutMs: 5000 });
  return response.result.task;
}

test('A2A completion attaches a signed proof artifact', async () => {
  const task = await completedTask();
  const artifact = task.artifacts.find((item) => item.metadata?.mediaType === proof.MEDIA_TYPE);
  assert.ok(artifact, 'proof artifact is missing');
  assert.equal(task.metadata.proof.ok, true);
  assert.ok(task.metadata.proof.entries >= 4);

  const bundle = proof.bundleFromTask(task);
  const verified = proof.verify(bundle);
  assert.equal(verified.ok, true);
  assert.equal(verified.signatureOk, true);
  assert.equal(verified.manifestOk, true);
  assert.equal(verified.entries, bundle.entries.length);
});

test('tampering with entries, result, or signature is detected', async () => {
  const task = await completedTask('tamper check');
  const bundle = proof.bundleFromTask(task);

  const entryTamper = JSON.parse(JSON.stringify(bundle));
  entryTamper.entries[0].data.resultPreview = 'forged';
  const entryResult = proof.verify(entryTamper);
  assert.equal(entryResult.ok, false);
  assert.ok(entryResult.errors.some((error) => /Invalid data hash|Invalid hash|Hash chain/.test(error)));

  const resultTamper = JSON.parse(JSON.stringify(bundle));
  resultTamper.result.outputHash = '0'.repeat(64);
  const resultCheck = proof.verify(resultTamper);
  assert.equal(resultCheck.ok, false);
  assert.ok(resultCheck.errors.some((error) => /output hash/.test(error)));

  const signatureTamper = JSON.parse(JSON.stringify(bundle));
  signatureTamper.manifest.signature = Buffer.from('forged').toString('base64');
  const signatureCheck = proof.verify(signatureTamper);
  assert.equal(signatureCheck.ok, false);
  assert.ok(signatureCheck.errors.some((error) => /signature/.test(error)));

  const bundleTamper = JSON.parse(JSON.stringify(bundle));
  bundleTamper.bundleSignature = Buffer.from('forged').toString('base64');
  const bundleCheck = proof.verify(bundleTamper);
  assert.equal(bundleCheck.ok, false);
  assert.ok(bundleCheck.errors.some((error) => /bundle signature/.test(error)));
});

test('A2A client verifies the remote proof automatically', async () => {
  const remote = require('../server/remote');
  const { server, port } = await remote.createServer({ port: 0, sessionService: fakeService() });
  const base = `http://127.0.0.1:${port}`;
  try {
    const response = await a2a.send(`${base}/a2a`, 'client proof');
    assert.equal(response.result.task.status.state, 'TASK_STATE_COMPLETED');
    assert.equal(response.proof.ok, true);
    assert.equal(response.proof.present, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a2a_verify_proof verifies a bundle and reports missing proof', async () => {
  const task = await completedTask('tool proof');
  const bundle = proof.bundleFromTask(task);
  const result = await tools.execute('a2a_verify_proof', { proof: bundle }, {});
  const parsed = JSON.parse(result);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.signatureOk, true);

  const missing = proof.verifyTask({ artifacts: [] });
  assert.equal(missing.present, false);
  assert.equal(missing.ok, false);
});

test.after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
