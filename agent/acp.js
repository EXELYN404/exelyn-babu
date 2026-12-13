'use strict';

const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const { redactSecrets } = require('../utils/redact');

const PROTOCOL_VERSION = 1;

function parseArgs(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value == null || value === '') return [];
  if (typeof value === 'object') return [];
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return String(value).split(/\s+/).filter(Boolean);
  }
}

function textOf(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(textOf).join('');
  if (content.type === 'text') return String(content.text || '');
  if (content.type === 'resource_link') return String(content.uri || content.name || '');
  return '';
}

class AcpClient {
  constructor(options = {}) {
    this.options = options;
    this.nextId = 1;
    this.pending = new Map();
    this.child = null;
    this.closed = false;
    this.stderr = '';
    this.timers = new Set();
  }

  send(message) {
    if (this.closed || !this.child?.stdin?.writable) throw new Error('ACP process sudah ditutup.');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params = {}, timeoutMs = 30000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP ${method} timeout setelah ${timeoutMs}ms`));
      }, Math.max(500, timeoutMs));
      this.timers.add(timer);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.timers.delete(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  respond(id, result) {
    this.send({ jsonrpc: '2.0', id, result });
  }

  respondError(id, code, message) {
    this.send({ jsonrpc: '2.0', id, error: { code, message } });
  }

  settle(message) {
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.timers.delete(pending.timer);
    this.pending.delete(message.id);
    if (message.error) {
      const error = new Error(`${pending.method}: ${message.error.message || 'ACP error'}`);
      error.code = message.error.code;
      error.data = message.error.data;
      pending.reject(error);
    } else {
      pending.resolve(message.result);
    }
  }

  fail(error) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.timers.delete(pending.timer);
      this.pending.delete(id);
      pending.reject(error);
    }
  }

  async close() {
    this.closed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.fail(new Error('ACP process ditutup.'));
    if (this.child) {
      try { this.child.stdin.end(); } catch {}
      try { this.child.kill('SIGTERM'); } catch {}
      await new Promise((resolve) => {
        if (this.child.exitCode != null) return resolve();
        const timer = setTimeout(() => {
          try { this.child.kill('SIGKILL'); } catch {}
          resolve();
        }, 1500);
        this.child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

async function run(options = {}) {
  const command = String(options.command || process.env.EXELYN_ACP_COMMAND || '').trim();
  if (!command) throw new Error('ACP command belum di-set. Isi EXELYN_ACP_COMMAND atau kirim command.');
  const args = parseArgs(options.args != null ? options.args : process.env.EXELYN_ACP_ARGS);
  const cwd = path.resolve(options.cwd || process.cwd());
  const timeoutMs = Math.max(1000, Number(options.timeoutMs || process.env.EXELYN_ACP_TIMEOUT_MS) || 120000);
  const autoApprove = options.autoApprove !== false;
  const client = new AcpClient(options);
  const text = [];
  const thoughts = [];
  const toolCalls = new Map();
  let plan = null;
  let sessionId = '';
  let stopReason;

  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...(options.env || {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  client.child = child;
  child.stderr.on('data', (chunk) => {
    client.stderr = `${client.stderr}${chunk}`.slice(-12000);
  });
  child.on('error', (err) => client.fail(new Error(`ACP spawn gagal: ${err.message}`)));
  child.on('exit', (code, signal) => {
    client.closed = true;
    if (client.pending.size) client.fail(new Error(`ACP process berhenti (${code ?? signal ?? 'unknown'}). ${redactSecrets(client.stderr).slice(-800)}`));
  });

  const handleServerRequest = async (message) => {
    const { id, method, params } = message;
    if (method === 'session/request_permission') {
      const option = (params?.options || []).find((item) => item.kind === 'allow_once')
        || (params?.options || []).find((item) => item.kind === 'allow_always');
      if (autoApprove && option?.optionId) {
        client.respond(id, { outcome: { outcome: 'selected', optionId: option.optionId } });
      } else {
        client.respond(id, { outcome: { outcome: 'cancelled' } });
      }
      return;
    }
    if (method === 'fs/read_text_file' || method === 'fs/write_text_file' || method?.startsWith?.('terminal/')) {
      client.respondError(id, -32601, `Client tidak menyediakan ${method}.`);
      return;
    }
    client.respondError(id, -32601, `Method client tidak didukung: ${method}`);
  };

  const handleNotification = (message) => {
    if (message.method !== 'session/update') return;
    const update = message.params?.update || {};
    if (update.sessionUpdate === 'agent_message_chunk') {
      const chunk = textOf(update.content);
      if (chunk) text.push(chunk);
    } else if (update.sessionUpdate === 'agent_thought_chunk') {
      const chunk = textOf(update.content);
      if (chunk) thoughts.push(chunk);
    } else if (update.sessionUpdate === 'tool_call') {
      if (update.toolCallId) toolCalls.set(update.toolCallId, { ...update });
    } else if (update.sessionUpdate === 'tool_call_update') {
      const current = toolCalls.get(update.toolCallId) || {};
      toolCalls.set(update.toolCallId, { ...current, ...update });
    } else if (update.sessionUpdate === 'plan') {
      plan = update;
    }
    if (typeof options.onUpdate === 'function') {
      try { options.onUpdate(update); } catch {}
    }
  };

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let message;
    try { message = JSON.parse(trimmed); } catch { return; }
    if (!message || message.jsonrpc !== '2.0') return;
    if (message.method && message.id != null) {
      handleServerRequest(message).catch(() => {});
      return;
    }
    if (message.method) {
      handleNotification(message);
      return;
    }
    if (message.id != null) client.settle(message);
  });

  const timer = setTimeout(async () => {
    try {
      if (sessionId) client.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
    } catch {}
    client.fail(new Error(`ACP prompt timeout setelah ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    const initialized = await client.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'exelyn-babu', version: process.env.npm_package_version || '2.19.0' },
    }, Math.min(timeoutMs, 30000));
    const session = await client.request('session/new', {
      cwd,
      mcpServers: [],
    }, Math.min(timeoutMs, 30000));
    sessionId = session?.sessionId || '';
    if (!sessionId) throw new Error('ACP session/new tidak mengembalikan sessionId.');
    const response = await client.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: String(options.prompt || '') }],
    }, timeoutMs);
    stopReason = response?.stopReason || null;
    if (initialized?.protocolVersion && Number(initialized.protocolVersion) !== PROTOCOL_VERSION) {
      thoughts.push(`ACP protocolVersion=${initialized.protocolVersion}`);
    }
    return {
      text: text.join('').trim(),
      thoughts: thoughts.join('').trim(),
      stopReason,
      sessionId,
      toolCalls: [...toolCalls.values()],
      plan,
      stderr: redactSecrets(client.stderr).slice(-4000),
    };
  } finally {
    clearTimeout(timer);
    rl.close();
    await client.close();
  }
}

module.exports = { PROTOCOL_VERSION, parseArgs, run, AcpClient };
