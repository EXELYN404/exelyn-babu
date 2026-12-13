'use strict';

const crypto = require('crypto');
const readline = require('readline');
const { redactSecrets } = require('../utils/redact');

const PROTOCOL_VERSION = 1;

function textOf(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(textOf).join('');
  if (content.type === 'text') return String(content.text || '');
  if (content.type === 'resource_link') return String(content.uri || content.name || '');
  return '';
}

class AcpServer {
  constructor(options = {}) {
    this.input = options.input || process.stdin;
    this.output = options.output || process.stdout;
    this.run = options.run || ((text, ctx) => require('./modern_loop').run(text, ctx));
    this.sessions = new Map();
    this.pending = new Map();
    this.active = new Set();
    this.nextRequestId = 1;
    this.rl = null;
    this.closed = false;
  }

  send(message) {
    if (this.closed) return;
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  respond(id, result) {
    this.send({ jsonrpc: '2.0', id, result });
  }

  respondError(id, code, message) {
    this.send({ jsonrpc: '2.0', id, error: { code, message } });
  }

  request(method, params, timeoutMs = 120000) {
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timeout`));
      }, Math.max(1000, timeoutMs));
      this.pending.set(id, { resolve, reject, timer, method });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  settle(message) {
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message || `${pending.method} gagal`));
    else pending.resolve(message.result);
  }

  update(sessionId, update) {
    this.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
  }

  permission(session, toolCall, options = {}) {
    return this.request('session/request_permission', {
      sessionId: session.id,
      toolCall: {
        toolCallId: options.toolCallId || `tool-${crypto.randomBytes(4).toString('hex')}`,
        title: options.title || 'Approval',
        kind: options.kind || 'other',
        status: 'pending',
        rawInput: options.rawInput || {},
      },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
      ],
    }).then((response) => {
      const optionId = response?.outcome?.optionId || '';
      const selected = response?.outcome?.outcome === 'selected';
      return {
        approved: selected && (optionId === 'allow-once' || optionId === 'allow-always'),
        always: selected && optionId === 'allow-always',
        source: 'acp',
      };
    }).catch(() => ({ approved: false, source: 'acp' }));
  }

  async prompt(session, request) {
    const text = (request.prompt || request.params?.prompt || []).map(textOf).join('\n').trim();
    if (!text) {
      this.respond(request.id, { stopReason: 'end_turn' });
      return;
    }
    const result = await this.run(text, {
      workspace: session.cwd,
      sessionId: session.id,
      onEvent: (event) => {
        if (!event || typeof event !== 'object') return;
        if (event.type === 'thinking' && event.text) {
          this.update(session.id, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: String(event.text).slice(0, 4000) } });
        } else if (event.type === 'tool_start') {
          this.update(session.id, {
            sessionUpdate: 'tool_call',
            toolCallId: String(event.id || `tool-${crypto.randomBytes(4).toString('hex')}`),
            title: String(event.tool || 'tool'),
            kind: 'other',
            status: 'in_progress',
            rawInput: event.args || {},
          });
        } else if (event.type === 'tool_result') {
          this.update(session.id, {
            sessionUpdate: 'tool_call_update',
            toolCallId: String(event.id || ''),
            status: event.ok === false ? 'failed' : 'completed',
            content: [{ type: 'content', content: { type: 'text', text: String(event.result || '').slice(0, 4000) } }],
          });
        } else if (event.type === 'plan' && Array.isArray(event.plan?.phases)) {
          this.update(session.id, {
            sessionUpdate: 'plan',
            entries: event.plan.phases.map((phase) => ({
              content: String(phase.label || phase.id || 'step'),
              priority: 'medium',
              status: phase.status === 'done' ? 'completed' : phase.status === 'active' ? 'in_progress' : 'pending',
            })),
          });
        }
      },
      approve: (requestInfo) => this.permission(session, requestInfo?.tool, {
        toolCallId: requestInfo?.tool ? `approve-${requestInfo.tool}` : undefined,
        title: requestInfo?.description || `Approve ${requestInfo?.tool || 'tool'}`,
        kind: 'other',
        rawInput: requestInfo?.args || {},
      }),
    });
    const output = String(result?.output || result?.error || '').trim();
    if (output) this.update(session.id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: output.slice(0, 12000) } });
    this.respond(request.id, { stopReason: result?.blocked ? 'refusal' : 'end_turn' });
    if (result && result.success === false && result.error) {
      try { this.update(session.id, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: redactSecrets(String(result.error)).slice(0, 2000) } }); } catch {}
    }
  }

  async handle(message) {
    if (!message || message.jsonrpc !== '2.0') return;
    if (message.id != null && !message.method) {
      this.settle(message);
      return;
    }
    if (message.method === 'session/cancel') {
      if (message.id != null) this.respond(message.id, { cancelled: true });
      return;
    }
    if (message.method === 'initialize') {
      this.respond(message.id, {
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: false } },
        authMethods: [],
      });
      return;
    }
    if (message.method === 'session/new') {
      const cwd = String(message.params?.cwd || process.cwd());
      const id = `session-${crypto.randomBytes(8).toString('hex')}`;
      this.sessions.set(id, { id, cwd });
      this.respond(message.id, { sessionId: id });
      return;
    }
    if (message.method === 'session/prompt') {
      const session = this.sessions.get(message.params?.sessionId);
      if (!session) {
        this.respondError(message.id, -32000, 'Session tidak ditemukan.');
        return;
      }
      const job = this.prompt(session, message).catch((err) => {
        this.respondError(message.id, -32603, redactSecrets(err.message || String(err)));
      }).finally(() => this.active.delete(job));
      this.active.add(job);
      return;
    }
    if (message.id != null) this.respondError(message.id, -32601, `Method tidak didukung: ${message.method}`);
  }

  async start() {
    this.rl = readline.createInterface({ input: this.input });
    this.rl.on('line', (line) => {
      const trimmed = String(line || '').trim();
      if (!trimmed) return;
      let message;
      try { message = JSON.parse(trimmed); } catch { return; }
      this.handle(message).catch(() => {});
    });
    await new Promise((resolve) => this.rl.once('close', resolve));
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('ACP server ditutup.'));
    }
    this.pending.clear();
    await Promise.allSettled([...this.active]);
  }
}

function serve(options = {}) {
  return new AcpServer(options).start();
}

module.exports = { PROTOCOL_VERSION, AcpServer, serve, textOf };
