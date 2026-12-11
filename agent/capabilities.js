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
    description: 'Semua toolset dan semua skill.',
    toolsets: null,
    skills: null,
  },
  coder: {
    label: 'Coder',
    description: 'Coding, file, terminal, git, code intelligence, test, dan browser.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'browser', 'vision', 'utility', 'mcp', 'cache', 'agent'],
    skills: ['engineering', 'engineering-team', 'code-quality', 'testing', 'design', 'general', 'superpowers'],
  },
  reviewer: {
    label: 'Reviewer',
    description: 'Review diff, PR, keamanan, test, dan kualitas.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'utility', 'mcp', 'agent'],
    skills: ['code-quality', 'testing', 'security', 'engineering', 'general'],
  },
  researcher: {
    label: 'Researcher',
    description: 'Web research, browser, vision, memory, dan dokumen.',
    toolsets: ['core', 'file', 'search', 'web', 'browser', 'vision', 'memory', 'skills', 'todo', 'utility', 'mcp', 'agent'],
    skills: ['research', 'research-ops', 'writing', 'marketing-skill', 'general'],
  },
  data: {
    label: 'Data',
    description: 'Database, SQL, file data, analisis, dan visualisasi.',
    toolsets: ['core', 'file', 'search', 'terminal', 'code', 'web', 'skills', 'todo', 'utility', 'mcp', 'agent'],
    skills: ['data', 'analytics', 'finance', 'research', 'engineering', 'general'],
  },
  ops: {
    label: 'Ops',
    description: 'DevOps, cloud, container, monitoring, dan automation.',
    toolsets: ['core', 'file', 'search', 'terminal', 'git', 'web', 'skills', 'todo', 'utility', 'mcp', 'cache', 'agent'],
    skills: ['devops', 'security', 'compliance', 'engineering', 'business-operations', 'general'],
  },
  creator: {
    label: 'Creator',
    description: 'Dokumen, desain, media, marketing, dan publishing.',
    toolsets: ['core', 'file', 'search', 'web', 'vision', 'media', 'channel', 'skills', 'todo', 'utility', 'mcp', 'agent'],
    skills: ['design', 'marketing-skill', 'marketing', 'video', 'writing', 'product-team', 'general'],
  },
  free: {
    label: 'Free',
    description: 'Toolset ringkas untuk model gratis: file, terminal, kode, git, todo, dan skill inti.',
    toolsets: ['core', 'file', 'search', 'code', 'terminal', 'git', 'todo', 'skills', 'web', 'utility', 'mcp', 'agent'],
    skills: ['engineering', 'code-quality', 'testing', 'general'],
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
  if (!PROFILES[key]) return { ok: false, error: `Profile tidak dikenal: ${key}` };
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
  return Object.entries(PROFILES).map(([id, value]) => ({ id, ...value }));
}

function skillAllowed(skill, name) {
  const value = profile(name);
  if (!value.skills) return true;
  const category = String(skill.category || '').toLowerCase();
  const pack = String(skill.pack || '').toLowerCase();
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
    source: tool.mcp ? `mcp:${tool.mcp.server}` : 'native',
    executable: true,
    tokens: estimateToolTokens(tool),
  }));
}

function skillEntries() {
  return require('./skills').list().map((skill) => ({
    id: `skill:${skill.slug}`,
    kind: 'skill',
    name: skill.name,
    slug: skill.slug,
    description: String(skill.description || ''),
    category: skill.category || '',
    pack: skill.pack || '',
    tags: skill.tags || [],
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
  return [...new Set(String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length >= 3))];
}

function scoreEntry(entry, words, query) {
  const name = String(entry.name || '').toLowerCase();
  const description = String(entry.description || '').toLowerCase();
  const tags = Array.isArray(entry.tags) ? entry.tags.join(' ').toLowerCase() : '';
  const category = String(entry.category || '').toLowerCase();
  const toolset = String(entry.toolset || '').toLowerCase();
  const source = String(entry.source || '').toLowerCase();
  const haystack = `${name} ${description} ${tags} ${category} ${toolset} ${source}`;
  const needle = String(query || '').toLowerCase().trim();
  let score = 0;
  if (needle && name === needle) score += 40;
  if (needle && name.includes(needle)) score += 18;
  if (needle && description.includes(needle)) score += 9;
  for (const word of words) {
    if (name === word) score += 16;
    else if (name.includes(word)) score += 10;
    if (description.includes(word)) score += 5;
    if (tags.includes(word)) score += 4;
    if (category.includes(word)) score += 3;
    if (toolset.includes(word)) score += 2;
    if (source.includes(word)) score += 1;
  }
  if (entry.kind === 'skill') score += Math.min(6, (entry.tokens || 0) / 40);
  if (entry.kind === 'tool') score += 1;
  if (entry.risk === 'read') score += 0.5;
  if (score > 0 && haystack.includes(needle) && needle) score += 2;
  return score;
}

function search(query, options = {}) {
  const words = terms(query);
  const kinds = Array.isArray(options.kinds) ? new Set(options.kinds) : null;
  const toolsets = Array.isArray(options.toolsets) ? new Set(options.toolsets) : null;
  const limit = Math.max(1, Math.min(500, Number(options.limit) || 20));
  return list({ includeTools: options.includeTools, includeSkills: options.includeSkills, includeMcp: options.includeMcp })
    .filter((entry) => !kinds || kinds.has(entry.kind))
    .filter((entry) => !toolsets || toolsets.has(entry.toolset))
    .map((entry) => ({ entry, score: scoreEntry(entry, words, query) }))
    .filter((item) => item.score > 0 && item.score >= (Number(options.minScore) || 0))
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((item) => item.entry);
}

const ESSENTIAL_TOOLS = [
  'tool_search',
  'capability_list',
  'read_file',
  'write_file',
  'edit_file',
  'list_files',
  'search_files',
  'run_command',
  'todo_write',
  'todo_read',
  'skill_view',
  'skill_list',
];

function toolBudget(ctx = {}) {
  const count = Number(ctx.toolBudget || process.env.EXELYN_TOOL_BUDGET) || 28;
  const tokens = Number(ctx.toolTokenBudget || process.env.EXELYN_TOOL_TOKEN_BUDGET) || 12000;
  return { count: Math.max(8, Math.min(80, count)), tokens: Math.max(2000, Math.min(60000, tokens)) };
}

function select(query, options = {}) {
  const budget = toolBudget(options);
  const profileName = String(options.profile || activeProfile(options)).toLowerCase();
  const toolsets = profile(profileName).toolsets;
  const allowedToolsets = toolsets ? new Set(toolsets) : null;
  const candidates = search(query, {
    limit: Math.max(budget.count * 3, 40),
    toolsets: allowedToolsets,
    includeSkills: false,
  });
  const picked = [];
  const seen = new Set();
  let tokens = 0;
  const push = (entry) => {
    if (!entry || seen.has(entry.id)) return;
    if (entry.kind === 'skill') return;
    if (tokens + entry.tokens > budget.tokens && picked.length >= 8) return;
    seen.add(entry.id);
    picked.push(entry);
    tokens += entry.tokens;
  };
  const all = list({ includeSkills: false });
  for (const name of ESSENTIAL_TOOLS) push(all.find((entry) => entry.name === name));
  for (const entry of candidates) {
    if (picked.length >= budget.count) break;
    push(entry);
  }
  const skills = search(query, {
    limit: Math.max(3, Number(options.skillLimit) || 5),
    kinds: ['skill'],
    includeTools: false,
    includeSkills: true,
    minScore: options.skillMinScore || 8,
  }).filter((entry) => skillAllowed(entry, profileName));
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
