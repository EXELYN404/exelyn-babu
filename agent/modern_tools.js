'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');

const checkpoints = require('./checkpoints');
const memory = require('../utils/memory_engine');
const { redactSecrets } = require('../utils/redact');

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'coverage']);

function workspace(ctx = {}) {
  return path.resolve(ctx.workspace || process.env.EXELYN_WORKSPACE || process.cwd());
}

function safePath(input, ctx = {}) {
  const root = workspace(ctx);
  const raw = String(input || '.').replace(/^~(?=$|\/)/, process.env.HOME || root);
  const absolute = path.resolve(root, raw);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new Error(`Path di luar workspace: ${input}`);
  }
  return absolute;
}

function rel(file, ctx = {}) {
  return path.relative(workspace(ctx), file) || '.';
}

function cap(text, max = 8000) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} karakter dipotong)` : value;
}

function walk(dir, depth, visit, ctx) {
  if (depth < 0) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (visit(full, entry, depth) === false) continue;
    if (entry.isDirectory()) walk(full, depth - 1, visit, ctx);
  }
}

function readFile(args, ctx) {
  const file = safePath(args.path, ctx);
  const stat = fs.statSync(file);
  if (stat.isDirectory()) throw new Error('Path adalah folder. Gunakan list_files.');
  if (stat.size > 200 * 1024) throw new Error('File terlalu besar (>200 KB). Gunakan search_files atau rentang baris.');
  let content = fs.readFileSync(file, 'utf8');
  if (args.start || args.end) {
    const lines = content.split('\n');
    const start = Math.max(1, Number(args.start) || 1);
    const end = Math.min(lines.length, Number(args.end) || lines.length);
    content = lines.slice(start - 1, end).map((line, index) => `${start + index}: ${line}`).join('\n');
  }
  return cap(content, 12000);
}

function listFiles(args, ctx) {
  const dir = safePath(args.path || '.', ctx);
  const depth = Math.max(0, Math.min(4, Number(args.depth) || 2));
  const lines = [];
  walk(dir, depth, (full, entry, level) => {
    const indent = '  '.repeat(Math.max(0, depth - level));
    lines.push(`${indent}${entry.isDirectory() ? 'D' : 'F'} ${rel(full, ctx)}`);
    if (lines.length >= 200) return false;
  }, ctx);
  return lines.length ? cap(lines.join('\n')) : '(kosong)';
}

function searchFiles(args, ctx) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query wajib diisi.');
  const dir = safePath(args.path || '.', ctx);
  let regex;
  try {
    regex = new RegExp(query, args.case_sensitive ? 'g' : 'gi');
  } catch {
    regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), args.case_sensitive ? 'g' : 'gi');
  }
  const results = [];
  walk(dir, 8, (full, entry) => {
    if (!entry.isFile()) return;
    const ext = path.extname(full).toLowerCase();
    if (!ext || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.pdf', '.apk', '.ico', '.woff', '.woff2'].includes(ext)) return;
    let content;
    try {
      if (fs.statSync(full).size > 512 * 1024) return;
      content = fs.readFileSync(full, 'utf8');
    } catch {
      return;
    }
    content.split('\n').forEach((line, index) => {
      regex.lastIndex = 0;
      if (regex.test(line)) results.push(`${rel(full, ctx)}:${index + 1}: ${line.trim().slice(0, 240)}`);
    });
    if (results.length >= 100) return false;
  }, ctx);
  return results.length ? cap(results.join('\n')) : 'Tidak ada hasil.';
}

function writeFile(args, ctx) {
  const file = safePath(args.path, ctx);
  const content = String(args.content == null ? '' : args.content);
  const checkpoint = checkpoints.create(file, `write ${rel(file, ctx)}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return `File ditulis: ${rel(file, ctx)} (${content.length} karakter) · checkpoint ${checkpoint.id}`;
}

function editFile(args, ctx) {
  const file = safePath(args.path, ctx);
  if (!fs.existsSync(file)) throw new Error(`File tidak ada: ${args.path}`);
  const oldText = String(args.old == null ? args.old_string : args.old);
  const newText = String(args.new == null ? args.new_string : args.new);
  if (!oldText) throw new Error('old/old_string wajib diisi.');
  const before = fs.readFileSync(file, 'utf8');
  const count = before.split(oldText).length - 1;
  if (count === 0) throw new Error('Teks lama tidak ditemukan.');
  const checkpoint = checkpoints.create(file, `edit ${rel(file, ctx)}`);
  const after = args.replace_all ? before.split(oldText).join(newText) : before.replace(oldText, newText);
  fs.writeFileSync(file, after, 'utf8');
  return `File diedit: ${rel(file, ctx)} (${count} kecocokan) · checkpoint ${checkpoint.id}`;
}

function runCommand(args, ctx) {
  const command = String(args.command || '').trim();
  if (!command) throw new Error('command wajib diisi.');
  const cwd = safePath(args.cwd || '.', ctx);
  const timeout = Math.max(1000, Math.min(120000, Number(args.timeout) || 60000));
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.SHELL || '/bin/bash', ['-lc', command], {
      cwd,
      env: { ...process.env, EXELYN_AGENT: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let killed = false;
    const append = (current, chunk) => (current.length < 20000 ? current + chunk.toString() : current);
    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 1500).unref();
    }, timeout);
    const cancelTimer = setInterval(() => {
      if (ctx.isCancelled && ctx.isCancelled()) {
        killed = true;
        child.kill('SIGTERM');
      }
    }, 250);
    child.on('error', (err) => {
      clearTimeout(timer);
      clearInterval(cancelTimer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      clearInterval(cancelTimer);
      const body = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      resolve(`exit=${code == null ? 'signal' : code}${signal ? ` signal=${signal}` : ''}${killed ? ' (timeout/cancel)' : ''}\n${cap(body || '(tidak ada output)', 10000)}`);
    });
  });
}

async function gitCommand(args, ctx, extra = []) {
  const cwd = safePath(args.path || '.', ctx);
  try {
    const { stdout, stderr } = await execFileAsync('git', [...extra], { cwd, timeout: 30000, maxBuffer: 1024 * 1024 });
    return cap([stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || '(bersih)', 10000);
  } catch (err) {
    return `git gagal: ${err.message}`;
  }
}

async function webSearch(args) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query wajib diisi.');
  const search = require('../tools/search_web');
  return search.format(await search.search(query, Math.min(10, Number(args.limit) || 6)));
}

async function fetchUrl(args) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL harus http/https.');
  const page = await require('../tools/fetch_url').fetch(url);
  return cap(`# ${page.title || url}\n${page.content || '(kosong)'}`, 12000);
}

function memorySave(args) {
  const content = String(args.content || '').trim();
  if (!content) throw new Error('content wajib diisi.');
  memory.saveLongTerm({
    type: args.type || 'fact',
    content,
    tags: Array.isArray(args.tags) ? args.tags : String(args.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
    source: 'agent',
  });
  return `Disimpan ke memory: ${content.slice(0, 160)}`;
}

function memorySearch(args) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query wajib diisi.');
  const items = memory.retrieveRelevant(query, Math.min(10, Number(args.limit) || 5));
  if (!items.length) return 'Tidak ada memory yang cocok.';
  return items.map((item, index) => `[${index + 1}] ${item.type} · ${item.content}`).join('\n');
}

function sessionSearch(args) {
  const query = String(args.query || '').trim().toLowerCase();
  if (!query) throw new Error('query wajib diisi.');
  const dir = path.join(ROOT, 'memory', 'sessions');
  if (!fs.existsSync(dir)) return 'Belum ada sesi tersimpan.';
  const results = [];
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    let session;
    try {
      session = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    for (const message of session.messages || []) {
      const content = String(message.content || '');
      if (content.toLowerCase().includes(query)) {
        results.push(`${session.title || session.id} · ${message.role}: ${content.replace(/\s+/g, ' ').slice(0, 300)}`);
        if (results.length >= 10) break;
      }
    }
    if (results.length >= 10) break;
  }
  return results.length ? results.join('\n') : 'Tidak ada sesi yang cocok.';
}

function normalizeTodos(value) {
  const list = Array.isArray(value) ? value : [];
  return list.slice(0, 30).map((item, index) => {
    if (typeof item === 'string') return { id: index + 1, content: item, status: 'pending' };
    return {
      id: item.id || index + 1,
      content: String(item.content || item.task || item.title || '').slice(0, 240),
      status: ['pending', 'in_progress', 'done', 'blocked'].includes(item.status) ? item.status : 'pending',
    };
  }).filter((item) => item.content);
}

function todoWrite(args, ctx) {
  const todos = normalizeTodos(args.todos || args.items);
  if (ctx.state) ctx.state.todos = todos;
  if (ctx.onEvent) ctx.onEvent({ type: 'todo', todos });
  if (!todos.length) return 'Todo list kosong.';
  return todos.map((todo) => `[${todo.status === 'done' ? 'x' : todo.status === 'in_progress' ? '>' : ' '}] ${todo.id}. ${todo.content}`).join('\n');
}

function todoRead(args, ctx) {
  const todos = ctx.state?.todos || [];
  if (!todos.length) return 'Todo list kosong.';
  return todos.map((todo) => `[${todo.status === 'done' ? 'x' : todo.status === 'in_progress' ? '>' : ' '}] ${todo.id}. ${todo.content}`).join('\n');
}

function skills() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'memory', 'skills.json'), 'utf8'));
  } catch {
    return [];
  }
}

function skillList() {
  const items = skills();
  if (!items.length) return 'Belum ada skill tersimpan.';
  return items.map((skill) => `- ${skill.pattern || skill.id}: ${String(skill.summary || '').slice(0, 160)}`).join('\n');
}

function skillView(args) {
  const key = String(args.name || args.id || '').toLowerCase();
  const skill = skills().find((item) => String(item.id).toLowerCase() === key || String(item.pattern || '').toLowerCase().includes(key));
  if (!skill) return `Skill tidak ditemukan: ${key}`;
  return `# ${skill.pattern}\n${skill.summary}\n\ntaskType=${skill.taskType || 'general'} · id=${skill.id}`;
}

function skillSave(args) {
  const name = String(args.name || args.pattern || '').trim();
  const content = String(args.content || args.summary || '').trim();
  if (!name || !content) throw new Error('name dan content wajib diisi.');
  const file = path.join(ROOT, 'memory', 'skills.json');
  const items = skills();
  const existing = items.find((item) => String(item.pattern || '').toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.summary = content;
    existing.ts = Date.now();
  } else {
    items.push({ id: Date.now().toString(), taskType: 'manual', pattern: name, roles: [], summary: content, ts: Date.now() });
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(items.slice(-100), null, 2));
  return `Skill disimpan: ${name}`;
}

async function delegateTask(args, ctx) {
  const task = String(args.task || args.prompt || '').trim();
  if (!task) throw new Error('task wajib diisi.');
  const loop = require('./modern_loop');
  const result = await loop.run(task, {
    ...ctx,
    history: [],
    maxSteps: Math.max(1, Math.min(5, Number(args.max_steps) || 3)),
    isSubagent: true,
    tools: Array.isArray(args.tools) ? args.tools : undefined,
    onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true }),
  });
  return result.output || result.error || 'Subagent tidak menghasilkan output.';
}

function calculator(args) {
  const expression = String(args.expression || args.input || '').trim();
  if (!expression) throw new Error('expression wajib diisi.');
  const plugins = require('../tools/plugin_loader').loadPlugins();
  if (plugins.calculator) return String(plugins.calculator.run(expression));
  if (!/^[\d\s+\-*/().%^]+$/.test(expression)) throw new Error('Ekspresi tidak aman.');
  return String(Function(`"use strict"; return (${expression.replace(/\^/g, '**')});`)());
}

function currentTime() {
  return new Date().toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'long' });
}

const TOOLS = [
  {
    name: 'read_file',
    description: 'Baca file di workspace. Bisa pakai start/end untuk rentang baris.',
    args: '{"path":"relatif","start":1,"end":200}',
    risk: 'read',
    run: readFile,
  },
  {
    name: 'list_files',
    description: 'Lihat struktur folder workspace.',
    args: '{"path":".","depth":2}',
    risk: 'read',
    run: listFiles,
  },
  {
    name: 'search_files',
    description: 'Cari teks/regex di file workspace.',
    args: '{"query":"regex","path":".","case_sensitive":false}',
    risk: 'read',
    run: searchFiles,
  },
  {
    name: 'write_file',
    description: 'Tulis file baru atau timpa file. Butuh approval dan membuat checkpoint.',
    args: '{"path":"relatif","content":"isi lengkap"}',
    risk: 'write',
    approval: true,
    run: writeFile,
  },
  {
    name: 'edit_file',
    description: 'Ganti teks di file. Butuh approval dan membuat checkpoint.',
    args: '{"path":"relatif","old":"teks lama","new":"teks baru","replace_all":false}',
    risk: 'write',
    approval: true,
    run: editFile,
  },
  {
    name: 'run_command',
    description: 'Jalankan perintah shell di workspace. Butuh approval.',
    args: '{"command":"npm test","cwd":".","timeout":60000}',
    risk: 'exec',
    approval: true,
    run: runCommand,
  },
  {
    name: 'git_status',
    description: 'Status git workspace.',
    args: '{"path":"."}',
    risk: 'read',
    run: (args, ctx) => gitCommand(args, ctx, ['status', '--short', '--branch']),
  },
  {
    name: 'git_diff',
    description: 'Diff git workspace.',
    args: '{"path":".","staged":false}',
    risk: 'read',
    run: (args, ctx) => gitCommand(args, ctx, args.staged ? ['diff', '--staged'] : ['diff']),
  },
  {
    name: 'web_search',
    description: 'Cari informasi di web.',
    args: '{"query":"topik","limit":6}',
    risk: 'read',
    run: webSearch,
  },
  {
    name: 'fetch_url',
    description: 'Ambil dan baca isi halaman web.',
    args: '{"url":"https://..."}',
    risk: 'read',
    run: fetchUrl,
  },
  {
    name: 'memory_save',
    description: 'Simpan fakta/preferensi penting ke memory jangka panjang.',
    args: '{"content":"...","type":"fact","tags":["..."]}',
    risk: 'read',
    run: memorySave,
  },
  {
    name: 'memory_search',
    description: 'Cari memory yang relevan.',
    args: '{"query":"...","limit":5}',
    risk: 'read',
    run: memorySearch,
  },
  {
    name: 'session_search',
    description: 'Cari percakapan lama di sesi tersimpan.',
    args: '{"query":"..."}',
    risk: 'read',
    run: sessionSearch,
  },
  {
    name: 'todo_write',
    description: 'Buat/ganti todo list untuk task multi-langkah.',
    args: '{"todos":[{"content":"...","status":"pending"}]}',
    risk: 'read',
    run: todoWrite,
  },
  {
    name: 'todo_read',
    description: 'Baca todo list saat ini.',
    args: '{}',
    risk: 'read',
    run: todoRead,
  },
  {
    name: 'skill_list',
    description: 'Lihat skill/prosedur yang tersimpan.',
    args: '{}',
    risk: 'read',
    run: skillList,
  },
  {
    name: 'skill_view',
    description: 'Baca isi skill.',
    args: '{"name":"..."}',
    risk: 'read',
    run: skillView,
  },
  {
    name: 'skill_save',
    description: 'Simpan prosedur/skill baru.',
    args: '{"name":"...","content":"..."}',
    risk: 'read',
    run: skillSave,
  },
  {
    name: 'delegate_task',
    description: 'Serahkan subtask ke subagent dengan konteks terisolasi.',
    args: '{"task":"...","max_steps":3,"tools":["read_file","search_files"]}',
    risk: 'read',
    run: delegateTask,
  },
  {
    name: 'calculator',
    description: 'Hitung ekspresi matematika.',
    args: '{"expression":"2+2*3"}',
    risk: 'read',
    run: calculator,
  },
  {
    name: 'time',
    description: 'Waktu dan tanggal sekarang.',
    args: '{}',
    risk: 'read',
    run: currentTime,
  },
];

const MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

function get(name) {
  return MAP.get(String(name || '')) || null;
}

function describe(allowed) {
  const names = Array.isArray(allowed) ? new Set(allowed) : null;
  return TOOLS.filter((tool) => !names || names.has(tool.name))
    .map((tool) => `- ${tool.name} ${tool.args} — ${tool.description}`)
    .join('\n');
}

const NATIVE_PROPERTIES = {
  path: { type: 'string', description: 'Path relatif di dalam workspace.' },
  content: { type: 'string', description: 'Isi file atau isi memory/skill.' },
  query: { type: 'string', description: 'Query pencarian.' },
  command: { type: 'string', description: 'Perintah shell.' },
  cwd: { type: 'string', description: 'Direktori kerja relatif.' },
  url: { type: 'string', description: 'URL http/https.' },
  old: { type: 'string', description: 'Teks lama yang diganti.' },
  new: { type: 'string', description: 'Teks pengganti.' },
  name: { type: 'string', description: 'Nama tool/skill.' },
  task: { type: 'string', description: 'Subtask untuk subagent.' },
  expression: { type: 'string', description: 'Ekspresi matematika.' },
  type: { type: 'string', description: 'Jenis memory.' },
  start: { type: 'number', description: 'Baris awal.' },
  end: { type: 'number', description: 'Baris akhir.' },
  depth: { type: 'number', description: 'Kedalaman folder.' },
  limit: { type: 'number', description: 'Batas hasil.' },
  timeout: { type: 'number', description: 'Timeout perintah dalam ms.' },
  max_steps: { type: 'number', description: 'Batas langkah subagent.' },
  replace_all: { type: 'boolean', description: 'Ganti semua kecocokan.' },
  case_sensitive: { type: 'boolean', description: 'Pencarian peka huruf besar/kecil.' },
  staged: { type: 'boolean', description: 'Diff staged git.' },
  tags: { type: 'array', items: { type: 'string' }, description: 'Tag memory.' },
  tools: { type: 'array', items: { type: 'string' }, description: 'Tool yang diizinkan untuk subagent.' },
  todos: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'blocked'] },
      },
    },
    description: 'Todo list.',
  },
};

function nativeSchemas(allowed) {
  const names = Array.isArray(allowed) ? new Set(allowed) : null;
  return TOOLS.filter((tool) => !names || names.has(tool.name)).map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: `${tool.description} Argumen: ${tool.args}`,
      parameters: {
        type: 'object',
        properties: NATIVE_PROPERTIES,
        additionalProperties: true,
      },
    },
  }));
}

async function execute(name, args, ctx = {}) {
  const tool = get(name);
  if (!tool) throw new Error(`Tool tidak dikenal: ${name}`);
  if (Array.isArray(ctx.tools) && !ctx.tools.includes(name)) throw new Error(`Tool ${name} tidak diizinkan untuk subagent ini.`);
  const parsed = typeof args === 'string' ? (args.trim().startsWith('{') ? JSON.parse(args) : { input: args }) : (args || {});
  const result = await tool.run(parsed, ctx);
  return cap(redactSecrets(result == null ? '' : String(result)), 12000);
}

module.exports = { TOOLS, get, describe, nativeSchemas, execute, normalizeTodos };
