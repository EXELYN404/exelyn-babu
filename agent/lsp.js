'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const sessions = new Map();
const commandCache = new Map();

const SERVERS = {
  typescript: [
    { command: 'typescript-language-server', args: ['--stdio'], languageId: 'typescript' },
    { command: 'vscode-typescript-language-server', args: ['--stdio'], languageId: 'typescript' },
  ],
  typescriptreact: [
    { command: 'typescript-language-server', args: ['--stdio'], languageId: 'typescriptreact' },
  ],
  javascript: [
    { command: 'typescript-language-server', args: ['--stdio'], languageId: 'javascript' },
  ],
  javascriptreact: [
    { command: 'typescript-language-server', args: ['--stdio'], languageId: 'javascriptreact' },
  ],
  python: [
    { command: 'pyright-langserver', args: ['--stdio'], languageId: 'python' },
    { command: 'pylsp', args: [], languageId: 'python' },
  ],
  go: [{ command: 'gopls', args: ['serve'], languageId: 'go' }],
  rust: [{ command: 'rust-analyzer', args: [], languageId: 'rust' }],
  c: [{ command: 'clangd', args: [], languageId: 'c' }],
  cpp: [{ command: 'clangd', args: [], languageId: 'cpp' }],
  lua: [{ command: 'lua-language-server', args: [], languageId: 'lua' }],
};

const EXTENSIONS = {
  '.ts': 'typescript',
  '.tsx': 'typescriptreact',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascriptreact',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.c': 'c',
  '.h': 'c',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.lua': 'lua',
};

function enabled(ctx = {}) {
  return ctx.lsp !== false && process.env.EXELYN_LSP !== '0';
}

function commandExists(command) {
  if (commandCache.has(command)) return commandCache.get(command);
  let exists = false;
  try {
    execFileSync('which', [command], { stdio: 'ignore' });
    exists = true;
  } catch {}
  commandCache.set(command, exists);
  return exists;
}

function languageFor(file) {
  return EXTENSIONS[path.extname(String(file || '')).toLowerCase()] || '';
}

function serverFor(language) {
  const candidates = SERVERS[language] || [];
  for (const candidate of candidates) {
    const envCommand = process.env[`EXELYN_LSP_${language.toUpperCase()}_COMMAND`];
    if (envCommand) {
      const envArgs = process.env[`EXELYN_LSP_${language.toUpperCase()}_ARGS`];
      return { ...candidate, command: envCommand, args: envArgs ? envArgs.split(/\s+/).filter(Boolean) : candidate.args };
    }
    if (commandExists(candidate.command)) return candidate;
  }
  return null;
}

class Session {
  constructor(command, args, root) {
    this.command = command;
    this.args = args;
    this.root = root;
    this.child = null;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
    this.diagnostics = new Map();
    this.waiters = new Map();
    this.versions = new Map();
    this.ready = null;
  }

  start() {
    if (this.ready) return this.ready;
    this.child = spawn(this.command, this.args, {
      cwd: this.root,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', () => {});
    this.child.on('error', (err) => this.fail(err));
    this.child.on('exit', () => this.fail(new Error('LSP server exited')));
    this.ready = this.request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(this.root).href,
      capabilities: { textDocument: { publishDiagnostics: { relatedInformation: true } } },
      workspaceFolders: [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }],
    }, 6000).then(() => {
      this.notify('initialized', {});
      return this;
    });
    return this.ready;
  }

  send(message) {
    if (!this.child || !this.child.stdin.writable) throw new Error('LSP server tidak berjalan.');
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    this.child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  notify(method, params) {
    this.send({ method, params });
  }

  request(method, params, timeoutMs = 6000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LSP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = this.buffer.slice(0, headerEnd).toString('utf8');
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + length) return;
      const body = this.buffer.slice(bodyStart, bodyStart + length).toString('utf8');
      this.buffer = this.buffer.slice(bodyStart + length);
      this.handle(body);
    }
  }

  handle(raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (message.id != null) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
      else pending.resolve(message.result || {});
      return;
    }
    if (message.method === 'textDocument/publishDiagnostics') {
      const uri = message.params?.uri;
      if (!uri) return;
      this.diagnostics.set(uri, Array.isArray(message.params.diagnostics) ? message.params.diagnostics : []);
      const waiter = this.waiters.get(uri);
      if (waiter) {
        this.waiters.delete(uri);
        clearTimeout(waiter.timer);
        waiter.resolve(this.diagnostics.get(uri));
      }
    }
  }

  fail(err) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.waiters.clear();
  }

  async diagnose(file, text) {
    await this.start();
    const uri = pathToFileURL(file).href;
    const version = (this.versions.get(uri) || 0) + 1;
    this.versions.set(uri, version);
    if (version === 1) {
      this.notify('textDocument/didOpen', {
        textDocument: { uri, languageId: languageFor(file), version, text },
      });
    } else {
      this.notify('textDocument/didChange', {
        textDocument: { uri, version },
        contentChanges: [{ text }],
      });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(uri);
        resolve(this.diagnostics.get(uri) || []);
      }, 4500);
      this.waiters.set(uri, { resolve, timer });
    });
  }

  close() {
    try { this.notify('shutdown', {}); } catch {}
    try { this.notify('exit', {}); } catch {}
    if (this.child) {
      try { this.child.kill('SIGTERM'); } catch {}
    }
    this.fail(new Error('LSP session closed'));
    this.child = null;
    this.ready = null;
  }
}

function rootFor(file, ctx = {}) {
  const workspace = ctx.workspace || process.cwd();
  return path.resolve(workspace || path.dirname(file) || ROOT);
}

async function diagnoseFile(file, ctx = {}) {
  if (!enabled(ctx)) return { skipped: true, diagnostics: [], file };
  const resolved = path.resolve(file);
  const language = languageFor(resolved);
  if (!language) return { skipped: true, diagnostics: [], file: resolved };
  const server = serverFor(language);
  if (!server) return { skipped: true, diagnostics: [], file: resolved, reason: `LSP ${language} tidak terpasang` };
  const root = rootFor(resolved, ctx);
  const key = `${server.command}:${root}`;
  let session = sessions.get(key);
  if (!session) {
    session = new Session(server.command, server.args, root);
    sessions.set(key, session);
  }
  let text;
  try { text = fs.readFileSync(resolved, 'utf8'); } catch { return { skipped: true, diagnostics: [], file: resolved }; }
  try {
    const diagnostics = await session.diagnose(resolved, text);
    return {
      skipped: false,
      file: resolved,
      server: server.command,
      diagnostics: diagnostics
        .filter((item) => item && (item.severity === 1 || item.severity === 2))
        .map((item) => ({
          severity: item.severity === 1 ? 'error' : 'warning',
          message: item.message || '',
          line: (item.range?.start?.line || 0) + 1,
          column: (item.range?.start?.character || 0) + 1,
          source: item.source || server.command,
        })),
    };
  } catch (err) {
    sessions.delete(key);
    session.close();
    return { skipped: true, diagnostics: [], file: resolved, reason: err.message };
  }
}

async function diagnoseFiles(files, ctx = {}) {
  const result = [];
  for (const file of Array.from(new Set(files || []))) {
    const item = await diagnoseFile(file, ctx);
    if (!item.skipped) result.push(item);
  }
  return result;
}

function closeAll() {
  for (const session of sessions.values()) session.close();
  sessions.clear();
}

module.exports = { enabled, languageFor, serverFor, diagnoseFile, diagnoseFiles, closeAll, Session, SERVERS, EXTENSIONS };
