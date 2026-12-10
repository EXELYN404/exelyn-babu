'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG = path.join(ROOT, 'mcp.json');
const clients = new Map();

function configPath() {
  return process.env.EXELYN_MCP_CONFIG || DEFAULT_CONFIG;
}

function loadConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) return { servers: {}, file, missing: true };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const servers = data.mcpServers || data.servers || data;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    throw new Error('mcp.json harus berisi objek "mcpServers" atau "servers".');
  }
  return { servers, file, missing: false };
}

function serverConfig(name) {
  const { servers } = loadConfig();
  const value = servers[name];
  if (!value) throw new Error(`MCP server tidak dikenal: ${name}`);
  return value;
}

class Client {
  constructor(name, config) {
    this.name = name;
    this.config = config;
    this.child = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();
    this.ready = null;
  }

  start() {
    if (this.ready) return this.ready;
    const command = this.config.command || this.config.cmd;
    if (!command) return Promise.reject(new Error(`MCP server ${this.name} tidak punya command.`));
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
      if (code !== 0) this.rejectAll(new Error(`MCP ${this.name} keluar dengan kode ${code}${this.lastError ? `: ${this.lastError}` : ''}`));
      this.child = null;
    });
    this.ready = this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'exelyn-babu', version: '1.0.0' },
    }).then(() => {
      this.notify('notifications/initialized', {});
      return this;
    });
    return this.ready;
  }

  write(message) {
    if (!this.child || !this.child.stdin.writable) throw new Error(`MCP ${this.name} tidak berjalan.`);
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  notify(method, params) {
    this.write({ jsonrpc: '2.0', method, params });
  }

  request(method, params, timeoutMs = 20000) {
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
    if (message.id == null) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
    else pending.resolve(message.result || {});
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
    const parts = Array.isArray(result.content) ? result.content : [];
    const text = parts
      .map((part) => (part && part.type === 'text' ? part.text : part && part.type === 'image' ? '[image]' : ''))
      .filter(Boolean)
      .join('\n');
    return text || JSON.stringify(result);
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

function clientFor(name) {
  if (!clients.has(name)) clients.set(name, new Client(name, serverConfig(name)));
  return clients.get(name);
}

async function listTools() {
  const { servers, file, missing } = loadConfig();
  if (missing) return { file, servers: [], tools: [], missing: true };
  const result = [];
  for (const name of Object.keys(servers)) {
    try {
      const tools = await clientFor(name).listTools();
      for (const tool of tools) {
        result.push({
          server: name,
          name: tool.name,
          description: tool.description || '',
          inputSchema: tool.inputSchema || null,
        });
      }
    } catch (err) {
      result.push({ server: name, name: '', error: err.message });
    }
  }
  return { file, servers: Object.keys(servers), tools: result, missing: false };
}

async function callTool(server, tool, args = {}) {
  if (!server || !tool) throw new Error('server dan tool wajib diisi.');
  return clientFor(server).callTool(tool, args);
}

function closeAll() {
  for (const client of clients.values()) client.close();
  clients.clear();
}

module.exports = { ROOT, DEFAULT_CONFIG, configPath, loadConfig, listTools, callTool, closeAll, Client };
