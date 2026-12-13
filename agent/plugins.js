'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const STATE_FILE = process.env.EXELYN_PLUGIN_STATE
  ? path.resolve(process.env.EXELYN_PLUGIN_STATE)
  : path.join(ROOT, '.exelyn', 'plugins.json');
const loaded = new Map();
const commandCache = new Map();

const EVENT_MAP = {
  PreToolUse: 'pre_tool_use',
  PostToolUse: 'post_tool_use',
  UserPromptSubmit: 'pre_turn',
  Stop: 'stop',
  SessionStart: 'session_start',
  SessionEnd: 'session_end',
  PreCompact: 'pre_compact',
  PostCompact: 'post_compact',
};

function dirs() {
  const configured = String(process.env.EXELYN_PLUGIN_DIRS || '')
    .split(path.delimiter)
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set([
    ...configured,
    path.join(ROOT, '.exelyn', 'plugins'),
    path.join(ROOT, '.agents', 'plugins'),
    path.join(os.homedir(), '.config', 'exelyn', 'plugins'),
    path.join(os.homedir(), '.agents', 'plugins'),
  ].map((item) => path.resolve(item)))];
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function readState() {
  const data = readJson(STATE_FILE, {});
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function manifestFile(dir) {
  for (const candidate of [path.join(dir, '.plugin', 'plugin.json'), path.join(dir, 'plugin.json')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function manifest(dir) {
  const file = manifestFile(dir);
  if (!file) return null;
  const data = readJson(file, null);
  if (!data || typeof data !== 'object' || !data.name) return null;
  return {
    name: String(data.name).replace(/[^\w.-]/g, ''),
    version: String(data.version || '0.0.0'),
    description: String(data.description || ''),
    author: String(data.author || ''),
    license: String(data.license || ''),
    repository: String(data.repository || ''),
    dir,
    file,
  };
}

function commandFiles(dir) {
  const root = path.join(dir, 'commands');
  try {
    return fs.readdirSync(root)
      .filter((name) => name.endsWith('.md'))
      .map((name) => {
        const file = path.join(root, name);
        const text = fs.readFileSync(file, 'utf8');
        const meta = {};
        const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (match) {
          for (const line of match[1].split(/\r?\n/)) {
            const pair = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
            if (pair) meta[pair[1].toLowerCase()] = pair[2].trim().replace(/^['"]|['"]$/g, '');
          }
        }
        return {
          name: String(meta.name || path.basename(name, '.md')),
          description: String(meta.description || ''),
          file,
        };
      });
  } catch {
    return [];
  }
}

function components(dir) {
  const has = (target) => fs.existsSync(path.join(dir, target));
  return {
    skills: has('skills'),
    hooks: has(path.join('hooks', 'hooks.json')),
    mcp: has('.mcp.json') || has('mcp.json'),
    agents: has('agents'),
    commands: has('commands'),
    tools: has('tools'),
  };
}

function list() {
  const state = readState();
  const out = [];
  const seen = new Set();
  for (const root of dirs()) {
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(root, entry.name);
      const meta = manifest(dir);
      if (!meta || seen.has(meta.name)) continue;
      seen.add(meta.name);
      const saved = state[meta.name] || {};
      out.push({
        ...meta,
        enabled: saved.enabled === true || /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_PLUGINS_AUTOLOAD || '')),
        loaded: loaded.has(meta.name),
        components: components(dir),
        commands: commandFiles(dir).map((item) => item.name),
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function find(name) {
  const needle = String(name || '').toLowerCase();
  return list().find((item) => item.name.toLowerCase() === needle) || null;
}

function pluginHooks(plugin) {
  const file = path.join(plugin.dir, 'hooks', 'hooks.json');
  const data = readJson(file, null);
  const hooks = data?.hooks && typeof data.hooks === 'object' ? data.hooks : data;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return [];
  const out = [];
  for (const [eventName, entries] of Object.entries(hooks)) {
    const event = EVENT_MAP[eventName] || String(eventName || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    for (const entry of Array.isArray(entries) ? entries : []) {
      const commands = Array.isArray(entry?.hooks) ? entry.hooks : [entry];
      for (const command of commands) {
        if (!command || command.type === 'function' || !command.command) continue;
        out.push({
          name: `${plugin.name}:${event}:${out.length}`,
          events: [event],
          matcher: entry?.matcher || command.matcher || '',
          timeout: Math.max(200, Math.min(30000, Number(command.timeout || entry?.timeout) * 1000 || 5000)),
          command: String(command.command),
        });
      }
    }
  }
  return out;
}

function load(name) {
  const plugin = find(name);
  if (!plugin) throw new Error(`plugin not found: ${name}`);
  if (loaded.has(plugin.name)) return loaded.get(plugin.name);

  const skills = require('./skills');
  const hooks = require('./hooks');
  const mcp = require('./mcp');
  const agents = require('./agents');
  const registered = { skills: null, hooks: [], mcp: false, agents: null };

  const skillDir = path.join(plugin.dir, 'skills');
  if (fs.existsSync(skillDir)) {
    skills.registerRoot(skillDir);
    registered.skills = skillDir;
  }
  const agentDir = path.join(plugin.dir, 'agents');
  if (fs.existsSync(agentDir)) {
    agents.registerDir(agentDir);
    registered.agents = agentDir;
  }
  for (const hook of pluginHooks(plugin)) {
    if (hooks.register(hook)) registered.hooks.push(hook.name);
  }
  const mcpFile = [path.join(plugin.dir, '.mcp.json'), path.join(plugin.dir, 'mcp.json')].find((file) => fs.existsSync(file));
  if (mcpFile) {
    const data = readJson(mcpFile, null);
    const servers = data?.mcpServers || data?.servers || data;
    if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
      mcp.registerServers(plugin.name, servers);
      registered.mcp = true;
    }
  }
  const toolDir = path.join(plugin.dir, 'tools');
  if (fs.existsSync(toolDir)) {
    const modernTools = require('./modern_tools');
    for (const file of fs.readdirSync(toolDir).filter((name) => name.endsWith('.js'))) {
      try {
        const mod = require(path.join(toolDir, file));
        const value = mod.default || mod;
        const definitions = Array.isArray(value) ? value : [value];
        modernTools.registerExtension(plugin.name, definitions.filter((item) => item && item.name));
        registered.tools.push(...definitions.filter((item) => item && item.name).map((item) => item.name));
      } catch (err) {
        if (process.env.EXELYN_DEBUG) console.error(`[plugins] ${file}: ${err.message}`);
      }
    }
  }
  commandCache.set(plugin.name, commandFiles(plugin.dir));
  loaded.set(plugin.name, { plugin, registered });
  try { require('./modern_tools').refreshMcp({ force: true }).catch(() => {}); } catch {}
  return loaded.get(plugin.name);
}

function unload(name) {
  const key = String(name || '');
  const current = loaded.get(key);
  if (!current) return false;
  const skills = require('./skills');
  const hooks = require('./hooks');
  const mcp = require('./mcp');
  const agents = require('./agents');
  if (current.registered.skills) skills.unregisterRoot(current.registered.skills);
  if (current.registered.agents) agents.unregisterDir(current.registered.agents);
  for (const hook of current.registered.hooks) hooks.unregister(hook);
  if (current.registered.mcp) mcp.unregisterServers(key);
  if (current.registered.tools?.length) require('./modern_tools').unregisterExtension(key);
  loaded.delete(key);
  commandCache.delete(key);
  return true;
}

function setEnabled(name, value) {
  const plugin = find(name);
  if (!plugin) throw new Error(`plugin not found: ${name}`);
  const state = readState();
  state[plugin.name] = { ...(state[plugin.name] || {}), enabled: Boolean(value) };
  writeState(state);
  if (value) load(plugin.name);
  else unload(plugin.name);
  return find(plugin.name);
}

function enable(name) { return setEnabled(name, true); }
function disable(name) { return setEnabled(name, false); }

function reload(name) {
  unload(name);
  return load(name);
}

function loadEnabled() {
  const state = readState();
  const auto = /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_PLUGINS_AUTOLOAD || ''));
  const result = [];
  for (const plugin of list()) {
    if (auto || state[plugin.name]?.enabled === true) {
      try { load(plugin.name); result.push(plugin.name); } catch {}
    }
  }
  return result;
}

function info(name) {
  const plugin = find(name);
  if (!plugin) return null;
  const current = loaded.get(plugin.name);
  return {
    ...plugin,
    loaded: Boolean(current),
    hooks: current?.registered.hooks || pluginHooks(plugin).map((hook) => hook.name),
    tools: current?.registered.tools || [],
    commands: (commandCache.get(plugin.name) || commandFiles(plugin.dir)).map((item) => ({ name: item.name, description: item.description })),
  };
}

function status() {
  return {
    dirs: dirs(),
    stateFile: STATE_FILE,
    loaded: [...loaded.keys()],
    plugins: list(),
  };
}

module.exports = {
  ROOT, STATE_FILE, dirs, manifest, list, find, load, unload, enable, disable, reload,
  loadEnabled, info, status, pluginHooks, components,
};
