/* global fetch, AbortController */
'use strict';

const fs = require('fs');
const path = require('path');
const oauth = require('./mcp_oauth');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG = path.join(ROOT, 'mcp.json');
const BUNDLED_CONFIG = path.join(ROOT, '.agents', 'mcp_config.json');
const clients = new Map();
const healthCache = new Map();
const EXTRA_SERVERS = new Map();
let revision = 0;

function configPath() {
  if (process.env.EXELYN_MCP_CONFIG) return process.env.EXELYN_MCP_CONFIG;
  if (fs.existsSync(DEFAULT_CONFIG)) return DEFAULT_CONFIG;
  if (fs.existsSync(BUNDLED_CONFIG)) return BUNDLED_CONFIG;
  return DEFAULT_CONFIG;
}

function registerServers(owner, servers = {}) {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return false;
  EXTRA_SERVERS.set(String(owner || 'plugin'), { ...servers });
  revision += 1;
  return true;
}

function closeServer(name) {
  const client = clients.get(String(name || ''));
  if (client) {
    try { client.close(); } catch {}
    clients.delete(String(name || ''));
  }
  healthCache.delete(String(name || ''));
}

function unregisterServers(owner) {
  const key = String(owner || 'plugin');
  const servers = EXTRA_SERVERS.get(key);
  if (servers) for (const name of Object.keys(servers)) closeServer(name);
  const removed = EXTRA_SERVERS.delete(key);
  if (removed) revision += 1;
  return removed;
}

function revisionNumber() {
  return revision;
}

function loadConfig() {
  const file = configPath();
  const exists = fs.existsSync(file);
  let servers = {};
  if (exists) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    servers = data.mcpServers || data.servers || data;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
      throw new Error('mcp.json must berisi objek "mcpServers" or "servers".');
    }
  }
  for (const extra of EXTRA_SERVERS.values()) servers = { ...servers, ...extra };
  const empty = Object.keys(servers).length === 0;
  return { servers, file, missing: !exists && empty, revision };
}

function expandEnv(value) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, key) => process.env[key] || '');
  }
  if (Array.isArray(value)) return value.map(expandEnv);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expandEnv(item)]));
  }
  return value;
}

function serverConfig(name) {
  const { servers } = loadConfig();
  const value = servers[name];
  if (!value) throw new Error(`MCP server unknown: ${name}`);
  if (value.enabled === false) throw new Error(`MCP server ${name} dinonaktifkan.`);
  return expandEnv(value);
}

function catalog() {
  const file = path.join(ROOT, 'mcp.catalog.json');
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data.servers) ? data.servers : [];
  } catch {
    return [];
  }
}

function transportOf(config) {
  if (config.url || config.transport === 'http' || config.transport === 'sse' || config.type === 'http') return 'http';
  return 'stdio';
}

function allowedTools(config) {
  if (!Array.isArray(config.allowTools) || !config.allowTools.length) return null;
  return new Set(config.allowTools.map(String));
}

function deniedTools(config) {
  if (!Array.isArray(config.denyTools) || !config.denyTools.length) return null;
  return new Set(config.denyTools.map(String));
}

function isReadOnlyName(name) {
  return /^(get|list|read|search|fetch|query|describe|inspect|status|whoami|me|resolve|lookup|check|find|view)(?:_|$)/i.test(String(name || ''));
}

function timeoutOf(config, fallback = 20000) {
  const value = Number(config.timeout || config.timeoutMs);
  return Number.isFinite(value) && value > 0 ? Math.max(1000, Math.min(300000, value)) : fallback;
}

function parseSse(text) {
  const messages = [];
  for (const block of String(text || '').split(/\n\n+/)) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data) continue;
    try { messages.push(JSON.parse(data)); } catch {}
  }
  return messages;
}

class HttpClient {
  constructor(name, config) {
    this.name = name;
    this.config = config;
    this.url = config.url;
    this.sessionId = '';
    this.nextId = 1;
    this.ready = null;
    this.lastError = '';
  }

  async start() {
    if (this.ready) return this.ready;
    if (!this.url) throw new Error(`MCP ${this.name} has no URL.`);
    this.ready = this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'exelyn-babu', version: '1.0.0' },
    }, timeoutOf(this.config)).then(async () => {
      await this.notify('notifications/initialized', {});
      return this;
    });
    return this.ready;
  }

  async headers() {
    let auth = {};
    try { auth = await oauth.headers(this.config); } catch (err) { this.lastError = err.message; }
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...auth,
      ...(this.config.headers && typeof this.config.headers === 'object' ? this.config.headers : {}),
      ...(this.sessionId ? { 'Mcp-session-Id': this.sessionId } : {}),
    };
  }

  async post(message, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || timeoutOf(this.config));
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: await this.headers(),
        body: JSON.stringify(message),
        signal: controller.signal,
      });
      const sessionId = response.headers.get('mcp-session-id');
      if (sessionId) this.sessionId = sessionId;
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
      if (!text.trim()) return null;
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') || /^\s*(event|data):/m.test(text)) return parseSse(text);
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (err) {
      if (err.name === 'AbortError') throw new Error(`MCP ${this.name} timeout: ${message.method || 'request'}`, { cause: err });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async notify(method, params) {
    try {
      await this.post({ jsonrpc: '2.0', method, params }, timeoutOf(this.config));
    } catch (err) {
      this.lastError = err.message;
    }
  }

  async request(method, params, timeoutMs = timeoutOf(this.config)) {
    const id = this.nextId++;
    const messages = await this.post({ jsonrpc: '2.0', id, method, params }, timeoutMs);
    const message = (messages || []).find((item) => item && item.id === id) || (messages || [])[0];
    if (!message) throw new Error(`MCP ${this.name} returned no response for ${method}.`);
    if (message.error) throw new Error(message.error.message || JSON.stringify(message.error));
    return message.result || {};
  }

  async listTools() {
    await this.start();
    const result = await this.request('tools/list', {});
    return Array.isArray(result.tools) ? result.tools : [];
  }

  async callTool(tool, args = {}) {
    await this.start();
    const result = await this.request('tools/call', { name: tool, arguments: args }, 60000);
    return contentText(result);
  }

  close() {
    this.ready = null;
  }
}

class StdioClient {
  constructor(name, config) {
    this.name = name;
    this.config = config;
    this.child = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();
    this.ready = null;
    this.lastError = '';
  }

  start() {
    if (this.ready) return this.ready;
    const command = this.config.command || this.config.cmd;
    if (!command) return Promise.reject(new Error(`MCP server ${this.name} has no command.`));
    const args = Array.isArray(this.config.args) ? this.config.args.map(String) : [];
    const cwd = this.config.cwd ? path.resolve(ROOT, this.config.cwd) : ROOT;
    this.child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...(this.config.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', (chunk) => {
      this.lastError = String(chunk || '').slice(-2000);
    });
    this.child.on('error', (err) => this.rejectAll(err));
    this.child.on('exit', (code) => {
      if (code !== 0) this.rejectAll(new Error(`MCP ${this.name} exited with code ${code}${this.lastError ? `: ${this.lastError}` : ''}`));
      this.child = null;
    });
    this.ready = this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'exelyn-babu', version: '1.0.0' },
    }, timeoutOf(this.config)).then(() => {
      this.notify('notifications/initialized', {});
      return this;
    });
    return this.ready;
  }

  write(message) {
    if (!this.child || !this.child.stdin.writable) throw new Error(`MCP ${this.name} is not running.`);
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  notify(method, params) {
    this.write({ jsonrpc: '2.0', method, params });
  }

  request(method, params, timeoutMs = timeoutOf(this.config)) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP ${this.name} timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  onData(chunk) {
    this.buffer += chunk.toString();
    while (this.buffer.length) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (this.buffer.startsWith('Content-Length:')) {
        if (headerEnd === -1) return;
        const header = this.buffer.slice(0, headerEnd);
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          this.buffer = this.buffer.slice(headerEnd + 4);
          continue;
        }
        const length = Number(match[1]);
        const bodyStart = headerEnd + 4;
        if (this.buffer.length < bodyStart + length) return;
        const body = this.buffer.slice(bodyStart, bodyStart + length);
        this.buffer = this.buffer.slice(bodyStart + length);
        this.handleMessage(body);
        continue;
      }
      const newline = this.buffer.indexOf('\n');
      if (newline === -1) return;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.handleMessage(line);
    }
  }

  handleMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.id != null && message.method) {
      this.handleServerRequest(message);
      return;
    }
    if (message.id == null) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
    else pending.resolve(message.result || {});
  }

  async handleServerRequest(message) {
    if (message.method !== 'sampling/createMessage') {
      try {
        this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Unsupported server method: ${message.method}` } });
      } catch {}
      return;
    }
    const sampling = require('./mcp_sampling');
    const result = await sampling.handle(message, this.config, { server: this.name });
    try {
      this.write(result.ok
        ? { jsonrpc: '2.0', id: message.id, result: result.result }
        : { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: result.error } });
    } catch {}
  }

  rejectAll(err) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
  }

  async listTools() {
    await this.start();
    const result = await this.request('tools/list', {});
    return Array.isArray(result.tools) ? result.tools : [];
  }

  async callTool(tool, args = {}) {
    await this.start();
    const result = await this.request('tools/call', { name: tool, arguments: args }, 60000);
    return contentText(result);
  }

  close() {
    if (this.child) {
      try { this.child.kill('SIGTERM'); } catch {}
      this.child = null;
    }
    this.rejectAll(new Error('MCP client ditutup.'));
    this.ready = null;
  }
}

function contentText(result) {
  const parts = Array.isArray(result && result.content) ? result.content : [];
  const text = parts
    .map((part) => (part && part.type === 'text' ? part.text : part && part.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n');
  return text || JSON.stringify(result);
}

function clientFor(name) {
  if (!clients.has(name)) {
    const config = serverConfig(name);
    clients.set(name, transportOf(config) === 'http' ? new HttpClient(name, config) : new StdioClient(name, config));
  }
  return clients.get(name);
}

async function listTools() {
  const { servers, file, missing } = loadConfig();
  if (missing) return { file, servers: [], tools: [], missing: true };
  const result = [];
  for (const name of Object.keys(servers)) {
    const config = servers[name];
    if (config && config.enabled === false) {
      result.push({ server: name, name: '', disabled: true, error: 'disabled' });
      continue;
    }
    try {
      const tools = await clientFor(name).listTools();
      const allow = allowedTools(config || {});
      for (const tool of tools) {
        if (allow && !allow.has(tool.name)) continue;
        const deny = deniedTools(config || {});
        if (deny && deny.has(tool.name)) continue;
        result.push({
          server: name,
          name: tool.name,
          description: tool.description || '',
          inputSchema: tool.inputSchema || null,
          annotations: tool.annotations || null,
          readOnly: Boolean(tool.annotations && tool.annotations.readOnlyHint),
        });
      }
    } catch (err) {
      result.push({ server: name, name: '', error: err.message });
    }
  }
  return { file, servers: Object.keys(servers), tools: result, missing: false };
}

async function callTool(server, tool, args = {}) {
  if (!server || !tool) throw new Error('server and tool wajib diisi.');
  const config = serverConfig(server);
  const allow = allowedTools(config);
  if (allow && !allow.has(tool)) throw new Error(`tool ${server}/${tool} none in allowTools.`);
  const deny = deniedTools(config);
  if (deny && deny.has(tool)) throw new Error(`tool ${server}/${tool} diblokir by denyTools.`);
  if (config.readOnly === true) {
    const explicit = Array.isArray(config.readOnlyTools) ? config.readOnlyTools : [];
    let readOnlyHint = false;
    if (!explicit.includes(tool) && !isReadOnlyName(tool)) {
      try {
        const tools = await clientFor(server).listTools();
        const meta = tools.find((item) => item.name === tool);
        readOnlyHint = Boolean(meta && meta.annotations && meta.annotations.readOnlyHint);
      } catch {}
    }
    if (!explicit.includes(tool) && !readOnlyHint && !isReadOnlyName(tool)) {
      throw new Error(`MCP ${server} mode read-only; tool ${tool} bukan read-only.`);
    }
  }
  return clientFor(server).callTool(tool, args);
}

async function health(options = {}) {
  const { servers, file, missing } = loadConfig();
  if (missing) return { file, missing: true, servers: [] };
  const result = [];
  for (const [name, config] of Object.entries(servers)) {
    const started = Date.now();
    if (config && config.enabled === false) {
      result.push({ server: name, transport: transportOf(config || {}), enabled: false, ok: false, error: 'disabled', tools: 0, latencyMs: 0 });
      continue;
    }
    try {
      const tools = await clientFor(name).listTools();
      const allow = allowedTools(config || {});
      const visible = allow ? tools.filter((tool) => allow.has(tool.name)) : tools;
      result.push({
        server: name,
        transport: transportOf(config || {}),
        enabled: true,
        ok: true,
        tools: visible.length,
        totalTools: tools.length,
        latencyMs: Date.now() - started,
        readOnly: config.readOnly === true,
      });
    } catch (err) {
      result.push({
        server: name,
        transport: transportOf(config || {}),
        enabled: true,
        ok: false,
        tools: 0,
        latencyMs: Date.now() - started,
        error: err.message,
      });
    }
  }
  if (options.cache !== false) healthCache.set('last', { at: Date.now(), result });
  return { file, missing: false, servers: result, at: Date.now() };
}

function closeAll() {
  for (const client of clients.values()) client.close();
  clients.clear();
  healthCache.clear();
}

module.exports = {
  ROOT,
  DEFAULT_CONFIG,
  configPath,
  loadConfig,
  registerServers,
  unregisterServers,
  closeServer,
  revisionNumber,
  transportOf,
  listTools,
  callTool,
  health,
  catalog,
  closeAll,
  Client: StdioClient,
  StdioClient,
  HttpClient,
};
