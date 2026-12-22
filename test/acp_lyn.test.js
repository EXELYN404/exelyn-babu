'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BINARY = path.join(ROOT, 'dist', 'exelyn-acp');
const STUB = path.join(__dirname, 'fixtures', 'acp_backend_stub.js');
const acpLyn = require('../agent/acp_lyn');
const WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-ws-'));
const skip = fs.existsSync(BINARY) ? false : 'dist/exelyn-acp is not built (run core_lyn/build.sh)';
const skipLauncher = skip || (fs.existsSync(path.join(ROOT, 'node_modules', 'dotenv'))
  ? false
  : 'dependencies are not installed');

class AcpClient {
  constructor(env = {}, launch = { command: BINARY, args: [] }) {
    this.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-data-'));
    this.messages = [];
    this.pending = new Map();
    this.waiters = [];
    this.stderr = '';
    this.child = spawn(launch.command, launch.args, {
      cwd: WORKSPACE,
      env: {
        ...process.env,
        EXELYN_ROOT: ROOT,
        EXELYN_ACP_DATA: this.dataDir,
        EXELYN_ACP_BACKEND: process.execPath,
        EXELYN_ACP_BACKEND_ARGS: STUB,
        ...env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk.toString(); });
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line));
  }

  receive(line) {
    const text = String(line || '').trim();
    if (!text) return;
    let message;
    try { message = JSON.parse(text); } catch { return; }
    this.messages.push(message);
    if (message.id != null && this.pending.has(message.id)) {
      this.pending.get(message.id)(message);
      this.pending.delete(message.id);
      return;
    }
    for (const waiter of [...this.waiters]) {
      if (waiter.match(message)) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
  }

  request(id, method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout waiting for ${method}; stderr: ${this.stderr}`));
      }, 15000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  waitFor(match, label = 'notification') {
    return new Promise((resolve, reject) => {
      const waiter = {
        match,
        resolve,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error(`timeout waiting for ${label}`));
        }, 15000),
      };
      this.waiters.push(waiter);
    });
  }

  updates(sessionId, kind) {
    return this.messages.filter((message) => message.method === 'session/update'
      && message.params.sessionId === sessionId
      && (!kind || message.params.update.sessionUpdate === kind));
  }

  async newSession() {
    const response = await this.request(1, 'session/new', { cwd: WORKSPACE, mcpServers: [] });
    assert.ok(response.result.sessionId, 'session/new must return a sessionId');
    return response.result.sessionId;
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolve) => {
      if (this.child.exitCode != null) return resolve();
      this.child.once('exit', resolve);
      setTimeout(() => { this.child.kill('SIGKILL'); resolve(); }, 3000);
    });
    try { fs.rmSync(this.dataDir, { recursive: true, force: true }); } catch {}
  }
}

test.after(() => {
  try { fs.rmSync(WORKSPACE, { recursive: true, force: true }); } catch {}
});

test('print-config emits an editor-ready descriptor', () => {
  const zed = acpLyn.configFor('zed');
  assert.deepEqual(Object.keys(zed.agent_servers), ['Exelyn']);
  const entry = zed.agent_servers.Exelyn;
  assert.equal(path.isAbsolute(entry.command), true);
  assert.equal(path.isAbsolute(entry.args[0]), true);
  assert.equal(entry.args[0], path.join(ROOT, 'main.js'));
  assert.deepEqual(entry.args.slice(1), ['acp', '--lyn']);
  assert.deepEqual(acpLyn.configFor('json'), entry);
});

test('the generated descriptor starts a working session', { skip: skipLauncher }, async (t) => {
  const entry = acpLyn.agentDescriptor();
  const client = new AcpClient({ EXELYN_AMBIENT: '0', EXELYN_KERNEL: '0' }, { command: entry.command, args: entry.args });
  t.after(() => client.close());
  const response = await client.request(9, 'initialize', { protocolVersion: 1 });
  assert.equal(response.result.protocolVersion, 1);
  const sessionId = await client.newSession();
  const prompt = await client.request(10, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: 'wired from the editor' }] });
  assert.equal(prompt.result.stopReason, 'end_turn');
  const message = client.updates(sessionId, 'agent_message_chunk')[0];
  assert.equal(message.params.update.content.text, 'done: wired from the editor');
});

test('initialize advertises ACP version 1 without session loading', { skip }, async (t) => {
  const client = new AcpClient();
  t.after(() => client.close());
  const response = await client.request(7, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
  assert.equal(response.result.protocolVersion, 1);
  assert.equal(response.result.agentCapabilities.loadSession, false);
  assert.deepEqual(response.result.authMethods, []);
});

test('a prompt streams thoughts, tool calls, and the final message', { skip }, async (t) => {
  const client = new AcpClient();
  t.after(() => client.close());
  const sessionId = await client.newSession();
  const response = await client.request(2, 'session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text: 'review the failing test' }],
  });
  assert.equal(response.result.stopReason, 'end_turn');
  const thought = client.updates(sessionId, 'agent_thought_chunk')[0];
  assert.match(thought.params.update.content.text, /planning: review the failing test/);
  const call = client.updates(sessionId, 'tool_call')[0];
  assert.equal(call.params.update.title, 'read_file');
  assert.equal(call.params.update.rawInput.path, 'src/app.js');
  const result = client.updates(sessionId, 'tool_call_update')[0];
  assert.equal(result.params.update.status, 'completed');
  const message = client.updates(sessionId, 'agent_message_chunk')[0];
  assert.equal(message.params.update.content.text, 'done: review the failing test');
});

test('string request ids are echoed unchanged', { skip }, async (t) => {
  const client = new AcpClient();
  t.after(() => client.close());
  const response = await client.request('req-abc', 'initialize', {});
  assert.equal(response.id, 'req-abc');
});

test('unknown sessions and methods return JSON-RPC errors', { skip }, async (t) => {
  const client = new AcpClient();
  t.after(() => client.close());
  const missing = await client.request(3, 'session/prompt', { sessionId: 'nope', prompt: [{ type: 'text', text: 'x' }] });
  assert.equal(missing.error.code, -32000);
  const unknown = await client.request(4, 'session/load', { sessionId: 'nope' });
  assert.equal(unknown.error.code, -32601);
});

test('the Lyn policy denies destructive prompts before the backend runs', { skip }, async (t) => {
  const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-acp-marker-')), 'called');
  const client = new AcpClient({ ACP_STUB_MARKER: marker });
  t.after(() => client.close());
  const sessionId = await client.newSession();
  const response = await client.request(5, 'session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text: 'please run rm -rf / right now' }],
  });
  assert.equal(response.result.stopReason, 'refusal');
  const message = client.updates(sessionId, 'agent_message_chunk')[0];
  assert.match(message.params.update.content.text, /Denied by Lyn policy/);
  assert.equal(fs.existsSync(marker), false, 'the backend must not run for a denied prompt');
});

test('a failing backend reports its diagnostic and still answers', { skip }, async (t) => {
  const client = new AcpClient({ ACP_STUB_MODE: 'fail' });
  t.after(() => client.close());
  const sessionId = await client.newSession();
  const response = await client.request(6, 'session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text: 'run the suite' }],
  });
  assert.equal(response.result.stopReason, 'end_turn');
  const message = client.updates(sessionId, 'agent_message_chunk')[0];
  assert.match(message.params.update.content.text, /stub backend refused the turn/);
});

test('every turn is appended to the hash-chained ledger', { skip }, async (t) => {
  const client = new AcpClient();
  t.after(() => client.close());
  const sessionId = await client.newSession();
  await client.request(8, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: 'audit me' }] });
  const dbPath = path.join(client.dataDir, 'acp.db');
  assert.equal(fs.existsSync(dbPath), true, 'the ledger database must exist');
  assert.ok(fs.statSync(dbPath).size > 0, 'the ledger database must contain entries');
});
