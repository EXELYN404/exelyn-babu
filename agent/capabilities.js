'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PROFILE_FILE = path.join(ROOT, 'memory', 'capability-profile.json');
const TARGET = 500;
const ENTRY_CACHE_TTL = Math.max(500, Number(process.env.EXELYN_CAPABILITY_CACHE_MS) || 2000);
let entryCache = null;
let entryCacheAt = 0;

const PROFILES = {
  full: {
    label: 'Full',
    description: 'all toolset and all skill.',
    toolsets: null,
    skills: null,
  },
  coder: {
    label: 'Coder',
    description: 'Coding, file, terminal, git, code intelligence, test, and browser.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'browser', 'vision', 'utility', 'mcp', 'a2a', 'cache', 'agent', 'memory'],
    skills: ['engineering', 'engineering-team', 'code-quality', 'testing', 'design', 'general', 'superpowers'],
  },
  reviewer: {
    label: 'Reviewer',
    description: 'review diff, PR, security, test, and kualitas.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'utility', 'mcp', 'a2a', 'agent', 'memory'],
    skills: ['code-quality', 'testing', 'security', 'engineering', 'general'],
  },
  researcher: {
    label: 'Researcher',
    description: 'Web research, browser, vision, memory, and document.',
    toolsets: ['core', 'file', 'search', 'web', 'browser', 'vision', 'memory', 'skills', 'todo', 'utility', 'mcp', 'a2a', 'agent'],
    skills: ['research', 'research-ops', 'writing', 'marketing-skill', 'general'],
  },
  data: {
    label: 'Data',
    description: 'Database, SQL, file data, analyze, and visualisasi.',
    toolsets: ['core', 'file', 'search', 'terminal', 'code', 'web', 'skills', 'todo', 'utility', 'mcp', 'a2a', 'agent', 'memory'],
    skills: ['data', 'analytics', 'finance', 'research', 'engineering', 'general'],
  },
  ops: {
    label: 'Ops',
    description: 'DevOps, cloud, container, monitoring, and automation.',
    toolsets: ['core', 'file', 'search', 'terminal', 'git', 'web', 'skills', 'todo', 'utility', 'mcp', 'a2a', 'cache', 'agent', 'memory'],
    skills: ['devops', 'security', 'compliance', 'engineering', 'business-operations', 'general'],
  },
  creator: {
    label: 'Creator',
    description: 'document, design, media, marketing, and publishing.',
    toolsets: ['core', 'file', 'search', 'web', 'vision', 'media', 'channel', 'skills', 'todo', 'utility', 'mcp', 'a2a', 'agent', 'memory'],
    skills: ['design', 'marketing-skill', 'marketing', 'video', 'writing', 'product-team', 'general'],
  },
  free: {
    label: 'Free',
    description: 'Toolset ringkas for model gratis: file, terminal, code, git, todo, and skill inti.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'utility', 'mcp', 'a2a', 'agent', 'memory'],
    skills: ['engineering', 'code-quality', 'testing', 'general'],
  },
  trading: {
    label: 'Trading',
    description: 'analyze pasar multi-timeframe and execute MetaTrader 5 with guardrail.',
    toolsets: ['core', 'file', 'search', 'terminal', 'todo', 'skills', 'trading', 'memory'],
    skills: ['finance', 'data', 'general'],
  },
};

function readProfile() {
  try {
    const data = JSON.parse(fs.readFileSync(PROFILE_FILE, 'utf8'));
    return PROFILES[data.profile] ? data.profile : 'full';
  } catch {
    return 'full';
  }
}

function writeProfile(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!PROFILES[key]) return { ok: false, error: `Profile unknown: ${key}` };
  fs.mkdirSync(path.dirname(PROFILE_FILE), { recursive: true });
  fs.writeFileSync(PROFILE_FILE, JSON.stringify({ profile: key }, null, 2));
  return { ok: true, profile: key };
}

function activeProfile(ctx = {}) {
  return String(ctx.profile || readProfile()).toLowerCase();
}

function profile(name = readProfile()) {
  const key = String(name || '').toLowerCase();
  const value = PROFILES[key] || PROFILES.full;
  return { id: PROFILES[key] ? key : 'full', ...value };
}

function profiles() {
  return Object.entries(PROFILES)
    .filter(([id]) => id !== 'trading')
    .map(([id, value]) => ({ id, ...value }));
}

const WEB_QUERY = /\b(website|web app|webapp|frontend|front-end|landing page|dashboard|antarmuka|tampilan|tailwind|react|next\.?js|vue|svelte|astro|html|css|scss|komponen|component|responsive|a11y|aksesibilitas|accessibility|anti.slop|hallmark|impeccable)\b/i;
const WEB_TOOLS = ['web_audit', 'web_verify'];
const TRADING_TOOL_NAMES = ['get_portfolio_state', 'analyze_market_structure', 'execute_managed_order', 'manage_open_position', 'trading_health', 'trading_mode_status'];

const CORE_SKILL_SLUGS = new Set([
  'verification-before-completion', 'systematic-debugging', 'test-driven-development',
  'writing-plans', 'executing-plans', 'code-review', 'requesting-code-review',
  'frontend-quality', 'frontend-design', 'focused-fix',
]);

function skillAllowed(skill, name) {
  if (CORE_SKILL_SLUGS.has(String(skill.slug || skill.name || '').toLowerCase())) return true;
  const value = profile(name);
  if (!value.skills) return true;
  const category = String(skill.category || '').toLowerCase();
  const pack = String(skill.pack || '').toLowerCase();
  if (!category && !pack) return true;
  return value.skills.some((domain) => category.includes(domain) || pack.includes(domain));
}

function nativeEntries() {
  const tools = require('./modern_tools').allTools();
  return tools.map((tool) => ({
    id: `tool:${tool.name}`,
    kind: tool.mcp ? 'mcp' : 'tool',
    name: tool.name,
    description: String(tool.description || ''),
    toolset: tool.toolset || 'core',
    risk: tool.risk || 'read',
    args: String(tool.args || ''),
    annotations: {
      readOnlyHint: (tool.risk || 'read') === 'read',
      destructiveHint: (tool.risk || 'read') !== 'read',
      idempotentHint: false,
      openWorldHint: ['web', 'browser', 'channel'].includes(tool.toolset),
    },
    source: tool.mcp ? `mcp:${tool.mcp.server}` : 'native',
    executable: true,
    tokens: estimateToolTokens(tool),
  }));
}

function skillEntries() {
  const includeAuto = process.env.EXELYN_USE_AUTO_SKILLS === '1';
  return require('./skills').list().filter((skill) => includeAuto || !skill.auto).map((skill) => ({
    id: `skill:${skill.slug}`,
    kind: 'skill',
    name: skill.name,
    slug: skill.slug,
    description: String(skill.description || ''),
    category: skill.category || '',
    pack: skill.pack || '',
    tags: skill.tags || [],
    triggers: skill.triggers || [],
    platforms: skill.platforms || [],
    requiresTools: skill.requiresTools || [],
    requiresToolsets: skill.requiresToolsets || [],
    fallbackForTools: skill.fallbackForTools || [],
    fallbackForToolsets: skill.fallbackForToolsets || [],
    disableModelInvocation: Boolean(skill.disableModelInvocation),
    toolset: 'skills',
    risk: 'read',
    source: skill.pack ? `skill-pack:${skill.pack}` : 'skill',
    executable: true,
    tokens: Math.ceil((String(skill.name).length + String(skill.description || '').length) / 4) + 8,
  }));
}

function estimateToolTokens(tool) {
  return Math.ceil((String(tool.name || '').length + String(tool.description || '').length + String(tool.args || '').length) / 4) + 12;
}

function allEntries() {
  if (entryCache && Date.now() - entryCacheAt < ENTRY_CACHE_TTL) return entryCache;
  entryCache = [...nativeEntries(), ...skillEntries()];
  entryCacheAt = Date.now();
  return entryCache;
}

function list(options = {}) {
  const includeTools = options.includeTools !== false;
  const includeSkills = options.includeSkills !== false;
  const includeMcp = options.includeMcp !== false;
  return allEntries().filter((entry) => {
    if (!includeTools && entry.kind !== 'skill') return false;
    if (!includeSkills && entry.kind === 'skill') return false;
    if (!includeMcp && entry.kind === 'mcp') return false;
    return true;
  });
}

function terms(query) {
  return [...new Set(String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length >= 2))];
}

function entryText(entry) {
  return [
    String(entry.name || '').repeat(3),
    String(entry.description || ''),
    Array.isArray(entry.tags) ? entry.tags.join(' ') : '',
    String(entry.category || ''),
    String(entry.toolset || ''),
    String(entry.source || ''),
    String(entry.args || ''),
  ].join(' ');
}

function scoreEntry(entry, words, query, corpus = null) {
  const name = String(entry.name || '').toLowerCase();
  const description = String(entry.description || '').toLowerCase();
  const tags = Array.isArray(entry.tags) ? entry.tags.join(' ').toLowerCase() : '';
  const needle = String(query || '').toLowerCase().trim();
  let score = 0;
  if (needle && name === needle) score += 40;
  else if (needle && name.includes(needle)) score += 16;
  if (needle && description.includes(needle)) score += 6;
  for (const word of words) {
    if (name === word) score += 14;
    else if (name.includes(word)) score += 10;
    if (description.includes(word)) score += 3;
    if (tags.includes(word)) score += 2;
  }
  if (corpus) {
    const doc = corpus.docs.get(entry.id);
    if (doc) {
      const tf = doc.tf;
      for (const word of words) {
        let count = tf.get(word) || 0;
        if (!count && word.length >= 4) {
          for (const [token, value] of tf) {
            if (token.startsWith(word) || word.startsWith(token)) count += value;
          }
        }
        if (!count) continue;
        const idf = Math.log(1 + (corpus.total - (corpus.df.get(word) || 0) + 0.5) / ((corpus.df.get(word) || 0) + 0.5));
        score += 4 * idf * ((count * 2.2) / (count + 1.2 * (1 - 0.75 + 0.75 * (doc.length / corpus.avg))));
      }
    }
  }
  if (score > 0) score += (entry.kind === 'skill' ? Math.min(4, (entry.tokens || 0) / 60) : 0.5);
  return score;
}

function buildCorpus(entries) {
  const docs = new Map();
  const df = new Map();
  let totalLength = 0;
  for (const entry of entries) {
    const tokens = entryText(entry).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 2);
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
    docs.set(entry.id, { tf, length: tokens.length || 1 });
    totalLength += tokens.length || 1;
    for (const token of new Set(tokens)) df.set(token, (df.get(token) || 0) + 1);
  }
  return { docs, df, total: entries.length || 1, avg: totalLength / (entries.length || 1) || 1 };
}

function search(query, options = {}) {
  const words = terms(query);
  const kinds = Array.isArray(options.kinds) ? new Set(options.kinds) : null;
  const toolsets = Array.isArray(options.toolsets) ? new Set(options.toolsets) : null;
  const limit = Math.max(1, Math.min(500, Number(options.limit) || 20));
  const filtered = list({ includeTools: options.includeTools, includeSkills: options.includeSkills, includeMcp: options.includeMcp })
    .filter((entry) => !kinds || kinds.has(entry.kind))
    .filter((entry) => !toolsets || toolsets.has(entry.toolset));
  const corpus = buildCorpus(filtered);
  return filtered
    .map((entry) => ({ entry, score: scoreEntry(entry, words, query, corpus) }))
    .filter((item) => item.score > 0 && item.score >= (Number(options.minScore) || 0))
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((item) => item.entry);
}

const CODE_GRAPH_QUERY = /\b(kode|code|kodebase|codebase|repo|fungsi|function|metode|method|class|kelas|arsitektur|architecture|dependensi|dependency|dependencies|import|simbol|symbol|graph|trace|dipanggil|caller|callers|refactor|debug|bug)\b/i;

const ESSENTIAL_TOOLS = [
  'tool_search',
  'tool_describe',
  'tool_call',
  'ask_oracle',
  'capability_list',
  'read_file',
  'write_file',
  'edit_file',
  'list_files',
  'search_files',
  'run_command',
  'shell_session',
  'todo_write',
  'todo_read',
  'skill_view',
  'invoke_skill',
  'skill_list',
];

function toolBudget(ctx = {}) {
  const count = Number(ctx.toolBudget || process.env.EXELYN_TOOL_BUDGET) || 20;
  const tokens = Number(ctx.toolTokenBudget || process.env.EXELYN_TOOL_TOKEN_BUDGET) || 8000;
  return { count: Math.max(8, Math.min(80, count)), tokens: Math.max(2000, Math.min(60000, tokens)) };
}

function select(query, options = {}) {
  const budget = toolBudget(options);
  const profileName = String(options.profile || activeProfile(options)).toLowerCase();
  const profileToolsets = profile(profileName).toolsets;
  const allowedToolsets = profileToolsets ? new Set(profileToolsets) : null;
  const candidates = search(query, {
    limit: Math.max(budget.count * 3, 40),
    toolsets: allowedToolsets,
    includeSkills: false,
  }).filter((entry) => options.tradingMode || entry.toolset !== 'trading');
  const picked = [];
  const seen = new Set();
  let tokens = 0;
  const push = (entry, required = false) => {
    if (!entry || seen.has(entry.id)) return;
    if (entry.kind === 'skill') return;
    if (!required && tokens + entry.tokens > budget.tokens && picked.length >= 8) return;
    seen.add(entry.id);
    picked.push(entry);
    tokens += entry.tokens;
  };
  const all = list({ includeSkills: false });
  const essential = profileName === 'free'
    ? ESSENTIAL_TOOLS.filter((name) => !['tool_call', 'tool_describe', 'invoke_skill'].includes(name))
    : ESSENTIAL_TOOLS;
  for (const name of essential) push(all.find((entry) => entry.name === name));
  if (WEB_QUERY.test(String(query || ''))) {
    for (const name of WEB_TOOLS) push(all.find((entry) => entry.name === name));
  }
  const intent = String(query || '');
  if (/\b(memory|memori|ingat|remember|recall|preferensi)\b/i.test(intent)) {
    for (const name of ['memory_save', 'memory_search', 'memory_read']) push(all.find((entry) => entry.name === name));
  }
  if (/\b(3d|glb|stl|mesh|printable|cetak 3d|cad|roda gigi|spur gear|gear|enclosure|casing)\b|\bmodel\s+3d\b/i.test(intent)) {
    // a 3D turn is impossible without these tools, so they survive the token budget
    for (const name of ['sculta_model', 'model_reference']) push(all.find((entry) => entry.name === name), true);
  }
  if (/\b(git|branch|commit|diff|status|repo)\b/i.test(intent)) {
    for (const name of ['git_status', 'git_diff', 'git_branch']) push(all.find((entry) => entry.name === name));
  }
  if (/\b(background|lama|long|build|server|watch)\b/i.test(intent)) {
    for (const name of ['command_status', 'command_output']) push(all.find((entry) => entry.name === name));
  }
  if (profileName !== 'free' && CODE_GRAPH_QUERY.test(intent)) {
    // Code navigation turns are cheaper on the graph than on repeated file reads.
    for (const name of ['ex_graph_search', 'ex_graph_neighbors', 'ex_graph_architecture_overview']) {
      push(all.find((entry) => entry.name === name));
    }
  }
  if (options.tradingMode) {
    for (const name of TRADING_TOOL_NAMES) push(all.find((entry) => entry.name === name));
  }
  for (const entry of candidates) {
    if (picked.length >= budget.count) break;
    push(entry);
  }
  const skillStore = require('./skills');
  const skillContext = {
    availableTools: picked.map((entry) => entry.name),
    availableToolsets: require('./toolsets').enabled(options),
  };
  const skills = search(query, {
    limit: Math.max(3, Number(options.skillLimit) || 5),
    kinds: ['skill'],
    includeTools: false,
    includeSkills: true,
    minScore: options.skillMinScore || 8,
  }).filter((entry) => skillAllowed(entry, profileName))
    .filter((entry) => !entry.disableModelInvocation && skillStore.visible(entry, skillContext));
  return {
    profile: profileName,
    tools: picked.map((entry) => entry.name),
    skills: skills.map((entry) => entry.slug),
    entries: picked,
    skillEntries: skills,
    tokens,
    budget,
  };
}

function stats() {
  const entries = list();
  const byKind = entries.reduce((result, entry) => {
    result[entry.kind] = (result[entry.kind] || 0) + 1;
    return result;
  }, {});
  return {
    total: entries.length,
    target: TARGET,
    remaining: Math.max(0, TARGET - entries.length),
    byKind,
    profiles: profiles().length,
    toolsets: require('./toolsets').summary().length,
  };
}

function invalidate() {
  entryCache = null;
  entryCacheAt = 0;
}

module.exports = {
  ROOT,
  PROFILE_FILE,
  TARGET,
  PROFILES,
  profiles,
  profile,
  activeProfile,
  setProfile: writeProfile,
  list,
  invalidate,
  search,
  select,
  stats,
  toolBudget,
  estimateToolTokens,
  ESSENTIAL_TOOLS,
};
