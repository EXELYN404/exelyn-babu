'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const projects = require('../utils/projects');
const registry = require('../provider/registry');
const vault = require('../provider/vault');
const hub = require('../provider/hub');
const policy = require('../provider/policy');
const ENV_FILE = path.join(ROOT, '.env');
const VERSION_FILE = path.join(ROOT, '.version');
const PROVIDER_IDS = registry.ids();
const PROVIDER_KEYS = Object.fromEntries(registry.list().map((provider) => [provider.id, provider.keyEnv || null]));

function readVersion() {
  try {
    return fs.readFileSync(VERSION_FILE, 'utf8').trim();
  } catch {
    return 'dev';
  }
}

function currentProvider() {
  return process.env.AI_PROVIDER || 'nvidia';
}

function providerKeyName(id = currentProvider()) {
  return PROVIDER_KEYS[id] || null;
}

function hasProviderKey(id = currentProvider()) {
  const provider = registry.get(id);
  if (!provider || provider.retired) return false;
  if (provider.auth.includes('none')) return true;
  return Boolean(vault.getKey(id));
}

function hasConfiguredProvider() {
  return registry.list().some((provider) => {
    if (provider.local || provider.id === 'custom') return false;
    return hasProviderKey(provider.id);
  });
}

function saveProviderKey(id, key) {
  return vault.setKey(id, key);
}

function removeProviderKey(id) {
  return vault.removeKey(id);
}

function hydrateProviderKeys() {
  return vault.hydrate();
}

async function autoConfigureProviders() {
  return hub.autoConfigure();
}

async function providerModels(id, options = {}) {
  return hub.models(id, options);
}

async function allProviderModels(options = {}) {
  return hub.allModels(options);
}

function activateProvider(id, model) {
  return hub.activate(id, model);
}

function oauthProviders() {
  return registry.list().filter((provider) => !provider.retired
    && provider.auth.some((auth) => auth.startsWith('oauth')));
}

async function connectProvider(id, key, options = {}) {
  return hub.connect(id, key, options);
}

async function authorizeProvider(id, options = {}) {
  return hub.authorize(id, options);
}

function providerStatus() {
  return hub.status();
}

function providerRegistry() {
  return registry.list();
}

function providerPolicy() {
  return policy.describe();
}

function resolveModel(role = 'default') {
  const envKey = `MODEL_${String(role).toUpperCase()}`;
  const configured = process.env[envKey] || process.env.EXELYN_MODEL;
  if (configured && configured !== 'exelyn-auto/free') return configured;
  try {
    const router = require('../provider/router');
    return router.getModel(role);
  } catch {
    return 'default';
  }
}

function quotaInfo() {
  try {
    return require('../provider/quota').snapshot(PROVIDER_IDS);
  } catch {
    return [];
  }
}

function memoryInfo() {
  try {
    const memory = require('../utils/memory_engine').loadMemory();
    let skillCount = memory.skills.length;
    try {
      const stats = require('../agent/skills').stats();
      skillCount = stats.installed + stats.legacy;
    } catch {}
    return {
      short: memory.short.length,
      long: memory.long.length,
      skills: skillCount,
      profile: memory.profile,
    };
  } catch {
    return { short: 0, long: 0, skills: 0, profile: {} };
  }
}

function loadPluginsSilent() {
  const dir = path.join(ROOT, 'tools', 'plugins');
  const plugins = [];
  if (!fs.existsSync(dir)) return plugins;
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
    try {
      const plugin = require(path.join(dir, file));
      if (plugin && plugin.name && plugin.run) plugins.push(plugin);
    } catch {}
  }
  return plugins;
}

function termuxTools() {
  try {
    return require('../tools/termux_tool_caller').TOOLS || [];
  } catch {
    return [];
  }
}

function toolInfo() {
  const plugins = loadPluginsSilent();
  const termux = termuxTools();
  let modern = [];
  let toolsetCount = 0;
  let capabilityCount = 0;
  let skillCount = 0;
  try {
    modern = require('../agent/modern_tools').TOOLS || [];
    toolsetCount = require('../agent/toolsets').summary().length;
    const stats = require('../agent/capabilities').stats();
    capabilityCount = stats.total;
    skillCount = stats.byKind.skill || 0;
  } catch {}
  return { plugins, termux, modern, toolsetCount, capabilityCount, skillCount, count: plugins.length + termux.length + modern.length };
}

function pidRunning(pidFile) {
  try {
    if (!fs.existsSync(pidFile)) return { running: false, pid: null };
    const pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
    if (!pid) return { running: false, pid: null };
    process.kill(pid, 0);
    return { running: true, pid };
  } catch {
    return { running: false, pid: null };
  }
}

function daemonStatus() {
  return pidRunning(path.join(ROOT, 'daemon.pid'));
}

function crewDaemonStatus() {
  const status = pidRunning(path.join(ROOT, 'crew_daemon.pid'));
  const queue = loadJson(path.join(ROOT, 'memory', 'crew_queue.json'), []);
  const counts = { pending: 0, running: 0, done: 0, failed: 0 };
  for (const task of queue) if (counts[task.status] != null) counts[task.status] += 1;
  return { ...status, counts, tasks: queue };
}

function gatewayStatus() {
  const telegram = pidRunning(path.join(ROOT, 'logs', 'telegram.pid'));
  const whatsapp = pidRunning(path.join(ROOT, 'logs', 'whatsapp.pid'));
  return {
    telegram: { ...telegram, configured: Boolean(process.env.TELEGRAM_BOT_TOKEN), enabled: process.env.TELEGRAM_GATEWAY === 'true' },
    whatsapp: { ...whatsapp, configured: true, enabled: process.env.WA_GATEWAY === 'true' },
  };
}

let statusCache = null;
let statusCacheAt = 0;

function getStatus(extra = {}) {
  const now = Date.now();
  if (!statusCache || now - statusCacheAt > 2000) {
    statusCache = { memory: memoryInfo(), tools: toolInfo() };
    statusCacheAt = now;
  }
  const memory = statusCache.memory;
  const tools = statusCache.tools;
  const daemon = daemonStatus();
  const gateways = gatewayStatus();
  const ambient = (() => {
    try { return require('../core/ambient_engine').status(extra.workspace); } catch { return { active: false }; }
  })();
  const activeProvider = currentProvider();
  const providerHealth = (() => {
    try {
      return require('../provider/health').status(activeProvider);
    } catch {
      return { hasKey: hasProviderKey(activeProvider), connected: false, error: null };
    }
  })();
  return {
    agentName: process.env.AGENT_NAME || 'Exelyn Babu',
    version: readVersion(),
    provider: activeProvider,
    model: resolveModel('chatter'),
    providerHasKey: providerHealth.hasKey,
    providerConnected: providerHealth.connected,
    providerError: providerHealth.error,
    online: (() => {
      try {
        return require('../provider/router').hasAnyProvider();
      } catch {
        return hasProviderKey();
      }
    })(),
    memory,
    project: projects.summary(),
    toolCount: tools.count,
    toolsetCount: tools.toolsetCount,
    capabilityCount: tools.capabilityCount,
    skillCount: tools.skillCount,
    pluginCount: tools.plugins.length,
    termuxCount: tools.termux.length,
    daemon: daemon.running,
    ambient,
    crewDaemon: crewDaemonStatus(),
    gateways,
    ...extra,
  };
}

function readEnvFile() {
  const env = {};
  if (!fs.existsSync(ENV_FILE)) return env;
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
    if (match) env[match[1].trim()] = match[2].trim();
  }
  return env;
}

function writeEnv(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split('\n') : [];
  const remaining = { ...updates };
  const output = lines.map((line) => {
    const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
    if (!match) return line;
    const key = match[1].trim();
    if (Object.prototype.hasOwnProperty.call(remaining, key)) {
      const value = remaining[key];
      delete remaining[key];
      return `${key}=${value == null ? '' : value}`;
    }
    return line;
  });
  for (const [key, value] of Object.entries(remaining)) output.push(`${key}=${value == null ? '' : value}`);
  fs.writeFileSync(ENV_FILE, output.join('\n').replace(/\n+$/, '') + '\n');
  for (const [key, value] of Object.entries(updates)) process.env[key] = value == null ? '' : String(value);
}

const PROVIDER_DEFAULT_MODELS = registry.defaults();

function setProvider(id) {
  const provider = String(id || '').toLowerCase();
  if (!registry.isKnown(provider)) {
    return { ok: false, error: `unknown provider. Choose: ${PROVIDER_IDS.join(', ')}` };
  }
  const activated = hub.activate(provider, PROVIDER_DEFAULT_MODELS[provider]);
  const key = providerKeyName(provider);
  return {
    ok: true,
    provider,
    model: activated.model,
    warning: key && !vault.getKey(provider) ? `${key} is not set. Use /setup or /provider add` : null,
  };
}

function setModel(role, model) {
  const targetRole = String(role || 'chatter').toLowerCase();
  if (!model) return { ok: false, error: 'model cannot be empty' };
  const envKey = `MODEL_${targetRole.toUpperCase()}`;
  writeEnv({ [envKey]: model });
  return { ok: true, role: targetRole, model };
}

function listModels() {
  try {
    const router = require('../provider/router');
    return router.ROLE_MODELS[currentProvider()] || {};
  } catch {
    return {};
  }
}

function listModelChoices() {
  try {
    const router = require('../provider/router');
    return router.MODEL_CHOICES[currentProvider()] || [];
  } catch {
    return [];
  }
}

function setGlobalModel(model) {
  if (!model) return { ok: false, error: 'model cannot be empty' };
  const provider = currentProvider();
  writeEnv({ EXELYN_MODEL: model, MODEL_DEFAULT: model });
  return { ok: true, provider, model };
}

function providerConnection(id) {
  try {
    return require('../provider/health').status(id);
  } catch {
    return { provider: id, hasKey: hasProviderKey(id), connected: false, checkedAt: null, error: null };
  }
}

async function checkProvider(id, apiKey) {
  try {
    return await require('../provider/health').check(id, apiKey);
  } catch (err) {
    return { ok: false, connected: false, models: [], error: err.message };
  }
}

async function fetchProviderModels(provider, apiKey) {
  const result = await checkProvider(provider, apiKey);
  return result.models || [];
}

async function ingestDocument(filePath, options = {}) {
  const rag = require('../tools/rag');
  return rag.ingestDocument(resolvePath(filePath, options));
}

function listDocuments() {
  try {
    const chunks = require('../tools/rag').loadKnowledge();
    const docs = new Map();
    for (const chunk of chunks) {
      if (!docs.has(chunk.source)) docs.set(chunk.source, { source: chunk.source, chunks: 0, ts: chunk.ts });
      const doc = docs.get(chunk.source);
      doc.chunks += 1;
      doc.ts = Math.max(doc.ts || 0, chunk.ts || 0);
    }
    return Array.from(docs.values());
  } catch {
    return [];
  }
}

function resolvePath(input, options = {}) {
  let target = String(input || '').trim();
  if (!target) return options.workspace ? path.resolve(options.workspace) : ROOT;
  if (target === '~') target = process.env.HOME || ROOT;
  if (target.startsWith('~/')) target = path.join(process.env.HOME || ROOT, target.slice(2));
  if (target.startsWith('@')) return projects.resolvePath(target, options.project || projects.active());
  if (path.isAbsolute(target)) return target;
  if (options.workspace) return path.resolve(options.workspace, target);
  const fromRoot = path.resolve(ROOT, target);
  if (fs.existsSync(fromRoot)) return fromRoot;
  return path.resolve(process.cwd(), target);
}

function readFile(input, options = {}) {
  const target = resolvePath(input, options);
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) return { ok: false, error: 'That is a directory. Use /ls to view its contents.' };
    if (stat.size > 512 * 1024) return { ok: false, error: 'File terlalu large (>512KB).' };
    return { ok: true, path: target, content: fs.readFileSync(target, 'utf8') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function listDir(input, options = {}) {
  const target = resolvePath(input || '.', options);
  try {
    const items = fs.readdirSync(target, { withFileTypes: true }).map((entry) => {
      let size = 0;
      try {
        if (entry.isFile()) size = fs.statSync(path.join(target, entry.name)).size;
      } catch {}
      return { name: entry.name, type: entry.isDirectory() ? 'dir' : 'file', size };
    });
    items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return { ok: true, path: target, items };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function stats() {
  const logger = require('../utils/logger');
  const s = logger.getStats();
  return { ...s, uptime: process.uptime(), memory: process.memoryUsage() };
}

function tasks() {
  return require('../utils/task_queue').load();
}

function addTask(input) {
  return require('../utils/task_queue').addTask({ input });
}

function clearDoneTasks() {
  const queue = require('../utils/task_queue');
  const before = queue.load().length;
  queue.clearDone();
  const after = queue.load().length;
  return { removed: before - after, remaining: after };
}

function spawnDetached(script, logFile) {
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, script)], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env,
  });
  child.unref();
  return child;
}

function daemonStart() {
  const current = daemonStatus();
  if (current.running) return { ok: true, already: true, ...current };
  try {
    fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
    const child = spawnDetached('daemon.js', path.join(ROOT, 'logs', 'daemon.log'));
    return { ok: true, pid: child.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function daemonStop() {
  const current = daemonStatus();
  if (!current.running) return { ok: false, error: 'Daemon is not running' };
  try {
    process.kill(current.pid, 'SIGTERM');
    try {
      fs.unlinkSync(path.join(ROOT, 'daemon.pid'));
    } catch {}
    return { ok: true, pid: current.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function crewDaemonStart() {
  const current = crewDaemonStatus();
  if (current.running) return { ok: true, already: true, pid: current.pid };
  try {
    fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
    const child = spawnDetached('crew_daemon.js', path.join(ROOT, 'logs', 'crew_daemon.log'));
    return { ok: true, pid: child.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function crewDaemonStop() {
  const current = crewDaemonStatus();
  if (!current.running) return { ok: false, error: 'Crew daemon is not running' };
  try {
    process.kill(current.pid, 'SIGTERM');
    try {
      fs.unlinkSync(path.join(ROOT, 'crew_daemon.pid'));
    } catch {}
    return { ok: true, pid: current.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function crewDaemonAdd(description) {
  const file = path.join(ROOT, 'memory', 'crew_queue.json');
  const queue = loadJson(file, []);
  const task = {
    id: Date.now().toString(),
    desc: description,
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  queue.push(task);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(queue, null, 2));
  return task;
}

function crewDaemonLog(limit = 40) {
  const file = path.join(ROOT, 'logs', 'crew_daemon.log');
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit);
  } catch {
    return [];
  }
}

function checkUpdate() {
  return require('../core/babu_update').checkForUpdates();
}

function applyUpdate() {
  return require('../core/babu_update').applyUpdate();
}

function changelog() {
  return require('../core/babu_update').getChangelog();
}

function gatewayStart(name) {
  const target = String(name || '').toLowerCase();
  const map = {
    telegram: { script: 'gateway/telegram.js', pid: path.join(ROOT, 'logs', 'telegram.pid'), env: 'TELEGRAM_BOT_TOKEN' },
    whatsapp: { script: 'gateway/whatsapp.js', pid: path.join(ROOT, 'logs', 'whatsapp.pid'), env: null },
  };
  const config = map[target];
  if (!config) return { ok: false, error: 'gateway must be Telegram or WhatsApp' };
  if (config.env && !process.env[config.env]) {
    return { ok: false, error: `${config.env} is not set. Run /setup or fill .env` };
  }
  const current = pidRunning(config.pid);
  if (current.running) return { ok: true, already: true, pid: current.pid };
  try {
    fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
    const child = spawnDetached(config.script, path.join(ROOT, 'logs', `${target}.log`));
    fs.writeFileSync(config.pid, String(child.pid));
    return { ok: true, pid: child.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function gatewayStop(name) {
  const target = String(name || '').toLowerCase();
  const pidFile = path.join(ROOT, 'logs', `${target}.pid`);
  const current = pidRunning(pidFile);
  if (!current.running) return { ok: false, error: 'gateway is not running' };
  try {
    process.kill(current.pid, 'SIGTERM');
    try {
      fs.unlinkSync(pidFile);
    } catch {}
    return { ok: true, pid: current.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function autoStartGateways() {
  const started = [];
  if (process.env.TELEGRAM_GATEWAY === 'true' && process.env.TELEGRAM_BOT_TOKEN) {
    const result = gatewayStart('telegram');
    if (result.ok) started.push('telegram');
  }
  if (process.env.WA_GATEWAY === 'true') {
    const result = gatewayStart('whatsapp');
    if (result.ok) started.push('whatsapp');
  }
  return started;
}

function doctor() {
  const checks = [];
  const add = (label, ok, detail) => checks.push({ label, ok, detail: detail || '' });
  add('Node.js', parseInt(process.version.slice(1), 10) >= 16, process.version);
  try {
    execSync('sqlite3 --version', { stdio: 'ignore', timeout: 2000 });
    add('SQLite', true, 'tersedia');
  } catch {
    add('SQLite', false, 'not found (memory uses JSON)');
  }
  add('Termux:API', Boolean(process.env.PREFIX && String(process.env.PREFIX).includes('com.termux')), process.env.PREFIX || 'bukan Termux');
  const key = providerKeyName();
  const providerReady = key ? Boolean(process.env[key]) : true;
  add(
    `provider ${currentProvider()}`,
    providerReady,
    key ? (providerReady ? `${key} ready` : `${key} is not set`) : 'lokal'
  );
  add('node_modules', fs.existsSync(path.join(ROOT, 'node_modules')), 'dependency agent');
  add('memory dir', fs.existsSync(path.join(ROOT, 'memory')), path.join(ROOT, 'memory'));
  add('Logs dir', fs.existsSync(path.join(ROOT, 'logs')), path.join(ROOT, 'logs'));
  try {
    execSync('git rev-parse --is-inside-work-tree', { stdio: 'ignore', timeout: 2000 });
    add('Git', true, 'repo terdeteksi');
  } catch {
    add('Git', false, 'not available');
  }
  return checks;
}

async function runTool(name, input) {
  const toolName = String(name || '').trim();
  if (!toolName) return { ok: false, error: 'tool name is empty' };
  const plugins = loadPluginsSilent();
  const plugin = plugins.find((item) => item.name === toolName);
  if (plugin) {
    const output = await plugin.run(input || '');
    return { ok: true, output: String(output) };
  }
  const termux = termuxTools().find((item) => item.name === toolName);
  if (!termux) return { ok: false, error: `tool "${toolName}" not found` };

  const params = {};
  const raw = String(input || '').trim();
  if (raw) {
    if (toolName === 'tts') params.teks = raw;
    else if (toolName === 'baca_sms') params.jumlah = parseInt(raw, 10) || 5;
    else if (toolName === 'kirim_notifikasi') {
      const [judul, ...rest] = raw.split('|');
      params.judul = (judul || 'Exelyn Babu').trim();
      params.isi = rest.join('|').trim();
    } else if (toolName === 'ambil_foto') params.kamera = raw;
    else params.input = raw;
  }
  const caller = require('../tools/termux_tool_caller');
  const output = await caller.execute(toolName, params);
  if (output == null) return { ok: false, error: `tool "${toolName}" returned no result` };
  return { ok: true, output: String(output) };
}

function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

module.exports = {
  ROOT,
  ENV_FILE,
  PROVIDER_IDS,
  PROVIDER_KEYS,
  PROVIDER_DEFAULT_MODELS,
  readVersion,
  currentProvider,
  providerKeyName,
  hasProviderKey,
  hasConfiguredProvider,
  saveProviderKey,
  removeProviderKey,
  hydrateProviderKeys,
  autoConfigureProviders,
  providerModels,
  allProviderModels,
  activateProvider,
  oauthProviders,
  connectProvider,
  authorizeProvider,
  providerStatus,
  providerRegistry,
  providerPolicy,
  resolveModel,
  memoryInfo,
  quotaInfo,
  loadPluginsSilent,
  termuxTools,
  toolInfo,
  daemonStatus,
  crewDaemonStatus,
  gatewayStatus,
  getStatus,
  readEnvFile,
  writeEnv,
  setProvider,
  setModel,
  listModels,
  listModelChoices,
  setGlobalModel,
  fetchProviderModels,
  providerConnection,
  checkProvider,
  ingestDocument,
  listDocuments,
  resolvePath,
  readFile,
  listDir,
  stats,
  tasks,
  addTask,
  clearDoneTasks,
  daemonStart,
  daemonStop,
  crewDaemonStart,
  crewDaemonStop,
  crewDaemonAdd,
  crewDaemonLog,
  checkUpdate,
  applyUpdate,
  changelog,
  gatewayStart,
  gatewayStop,
  autoStartGateways,
  doctor,
  runTool,
};
