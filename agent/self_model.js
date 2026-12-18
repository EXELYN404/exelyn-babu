'use strict';

// Runtime introspection: build a live model of this agent from the repository
// it is actually running from. Answers about identity, capabilities, and
// architecture must come from this snapshot, not from a stale template.

const fs = require('fs');
const path = require('path');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const CACHE_MS = Math.max(500, Number(process.env.EXELYN_SELF_MODEL_CACHE_MS) || 3000);
const MAX_SCAN_FILES = 2500;
const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.cache', 'dist', 'build', 'coverage', '__pycache__',
  '.exelyn', 'memory', 'logs', 'assets', 'public', 'templates', '.agents', 'skills',
]);
const SOURCE_DIRS = ['agent', 'core', 'gateway', 'provider', 'server', 'tui', 'ui', 'utils', 'tools', 'commands', 'config', 'extensions'];
const KEY_FILES = [
  'package.json', '.version', 'EXELYN.md', 'AGENTS.md', 'README.md', 'docs/architecture.md',
  'agent/modern_loop.js', 'agent/modern_tools.js', 'agent/self_model.js', 'agent/tool_router.js',
  'agent/toolsets.js', 'agent/capabilities.js', 'agent/task_frame.js',
  'agent/coding_guard.js', 'agent/evidence.js', 'agent/judge.js',
];
const cache = new Map();

function rootOf(options = {}) {
  return path.resolve(options.root || DEFAULT_ROOT);
}

function readText(file, max = 200000) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > max) return '';
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function statMtime(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

function exists(file) {
  try { return fs.existsSync(file); } catch { return false; }
}

function unique(list) {
  return [...new Set((list || []).filter(Boolean))];
}

function cap(text, max = 2400) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} chars truncated)` : value;
}

function relative(root, file) {
  return path.relative(root, file).replace(/\\/g, '/');
}

function fingerprint(root) {
  const parts = [];
  for (const name of KEY_FILES) parts.push(`${name}:${statMtime(path.join(root, name))}`);
  for (const dir of SOURCE_DIRS) parts.push(`${dir}:${statMtime(path.join(root, dir))}`);
  return parts.join('|');
}

function packageInfo(root) {
  try {
    const data = JSON.parse(readText(path.join(root, 'package.json'), 500000));
    return {
      name: String(data.name || ''),
      version: String(data.version || ''),
      description: String(data.description || ''),
      main: String(data.main || ''),
      engines: data.engines || {},
      scripts: Object.keys(data.scripts || {}),
      dependencies: Object.keys(data.dependencies || {}),
      devDependencies: Object.keys(data.devDependencies || []),
      bin: data.bin || {},
    };
  } catch {
    return { name: '', version: '', description: '', main: '', engines: {}, scripts: [], dependencies: [], devDependencies: [], bin: {} };
  }
}

function identityInfo(root, pkg = {}) {
  const persona = readText(path.join(root, 'EXELYN.md'), 12000);
  const title = (persona.match(/^#\s+(.+)$/m) || [])[1]?.trim();
  const creator = (persona.match(/(?:built by|dibuat oleh)\s+([A-Za-z0-9_-]+)/i) || [])[1] || 'EXELYN404';
  const agent = (persona.match(/internal agent name is\s+([^)\n.]+)/i) || [])[1]?.trim() || 'Exelyn Agent';
  return {
    name: title || 'Exelyn Babu',
    agent,
    creator,
    package: pkg.name || 'exelyn-babu',
    description: pkg.description || '',
  };
}

function versionInfo(root, pkg = {}) {
  const release = readText(path.join(root, '.version')).trim();
  return {
    package: pkg.version || 'unknown',
    release: release || (pkg.version ? `v${pkg.version}` : 'unknown'),
    display: release || (pkg.version ? `v${pkg.version}` : 'unknown'),
  };
}

function gitInfo(root) {
  try {
    const head = readText(path.join(root, '.git', 'HEAD')).trim();
    if (!head) return null;
    let branch = '';
    let commit = '';
    if (head.startsWith('ref: ')) {
      branch = head.slice(5).trim().replace(/^refs\/heads\//, '');
      commit = readText(path.join(root, '.git', branch ? `refs/heads/${branch}` : 'HEAD')).trim();
    } else {
      commit = head;
    }
    if (!commit) {
      const packed = readText(path.join(root, '.git', 'packed-refs'));
      const line = packed.split('\n').find((item) => branch && item.endsWith(` refs/heads/${branch}`));
      if (line) commit = line.split(/\s+/)[0];
    }
    return { branch: branch || '(detached)', commit: commit ? commit.slice(0, 12) : 'unknown' };
  } catch {
    return null;
  }
}

function providerInfo() {
  try {
    const router = require('../provider/router');
    return {
      provider: String(router.currentProvider() || 'unknown'),
      model: String(router.getModel('default') || 'unknown'),
      checker: String(router.getModel('checker') || 'unknown'),
      configured: typeof router.hasAnyProvider === 'function' ? Boolean(router.hasAnyProvider()) : null,
    };
  } catch {
    return { provider: process.env.AI_PROVIDER || 'unknown', model: process.env.AI_MODEL || 'unknown', checker: 'unknown', configured: null };
  }
}

function memoryInfo(root) {
  const files = [
    ['SQLite', 'memory/babu_mind.db'],
    ['JSON', 'memory/babu_mind.json'],
    ['filesystem', 'memory'],
  ];
  const found = files.find(([, name]) => exists(path.join(root, name)));
  return { type: found ? found[0] : 'unknown', path: found ? found[1] : '' };
}

function runtimeInfo(options = {}, root = DEFAULT_ROOT) {
  const provider = providerInfo();
  const usage = process.memoryUsage ? process.memoryUsage() : {};
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime ? process.uptime() : 0),
    rssMb: usage.rss ? Math.round(usage.rss / 1024 / 1024) : null,
    cwd: process.cwd(),
    workspace: path.resolve(options.workspace || process.cwd()),
    root,
    provider: provider.provider,
    model: provider.model,
    checker: provider.checker,
    providerConfigured: provider.configured,
    memory: memoryInfo(root),
  };
}

function scanSource(root) {
  const files = [];
  const byDir = {};
  let truncated = false;

  function walk(dir, depth) {
    if (depth < 0 || files.length >= MAX_SCAN_FILES) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) { truncated = true; return; }
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth - 1);
      else if (entry.isFile()) files.push(relative(root, full));
    }
  }

  for (const dir of SOURCE_DIRS) {
    const base = path.join(root, dir);
    if (!exists(base)) continue;
    const before = files.length;
    walk(base, 3);
    byDir[dir] = files.length - before;
  }
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isFile() && /\.(?:js|mjs|cjs|json|sh|py)$/.test(entry.name) && !entry.name.startsWith('.')) files.push(entry.name);
    }
  } catch {}
  return { files: unique(files), byDir, truncated };
}

function architectureInfo(root, scan) {
  const layers = [
    { name: 'entry', paths: ['main.js', 'index.js', 'orchestrator.js', 'setup.js'] },
    { name: 'agent runtime', paths: ['agent'] },
    { name: 'providers', paths: ['provider'] },
    { name: 'gateways', paths: ['gateway'] },
    { name: 'core', paths: ['core'] },
    { name: 'servers', paths: ['server'] },
    { name: 'interfaces', paths: ['tui', 'ui', 'public'] },
    { name: 'tools/skills', paths: ['tools', 'skills'] },
    { name: 'config/utils', paths: ['config', 'utils'] },
  ].map((layer) => {
    const files = layer.paths.flatMap((item) => {
      if (item.includes('.')) return exists(path.join(root, item)) ? [item] : [];
      return scan.files.filter((file) => file === item || file.startsWith(`${item}/`));
    });
    return { name: layer.name, files: files.length, paths: unique(files).slice(0, 8) };
  }).filter((layer) => layer.files > 0);

  const entrypoints = ['main.js', 'index.js', 'orchestrator.js', 'setup.js', 'server/remote.js']
    .filter((file) => exists(path.join(root, file)));
  const modules = scan.files
    .filter((file) => /^(?:agent|core|provider|gateway|server|utils|tools|tui|ui)\//.test(file))
    .map((file) => file.replace(/\.(?:js|mjs|cjs|ts|py)$/i, ''))
    .sort()
    .slice(0, 40);
  return { layers, entrypoints, modules };
}

function toolInfo() {
  try {
    const modern = require('./modern_tools');
    const tools = modern.allTools().map((item) => ({
      name: item.name,
      description: String(item.description || '').slice(0, 180),
      toolset: item.toolset || 'core',
      risk: item.risk || 'read',
      args: String(item.args || ''),
      source: item.mcp ? `mcp:${item.mcp.server || 'server'}` : (item.extension ? `extension:${item.extension}` : 'native'),
    }));
    const byToolset = {};
    for (const item of tools) byToolset[item.toolset] = (byToolset[item.toolset] || 0) + 1;
    return { count: tools.length, tools, byToolset };
  } catch {
    return { count: 0, tools: [], byToolset: {} };
  }
}

function toolsetInfo() {
  try {
    const toolsets = require('./toolsets');
    const items = toolsets.summary();
    return {
      count: items.length,
      enabled: items.filter((item) => item.enabled).map((item) => item.id),
      items: items.map((item) => ({ id: item.id, label: item.label, enabled: Boolean(item.enabled), description: item.description })),
    };
  } catch {
    return { count: 0, enabled: [], items: [] };
  }
}

function profileInfo() {
  try {
    const capabilities = require('./capabilities');
    return {
      active: capabilities.activeProfile ? capabilities.activeProfile() : 'unknown',
      items: capabilities.profiles ? capabilities.profiles().map((item) => item.id) : [],
    };
  } catch {
    return { active: 'unknown', items: [] };
  }
}

function skillInfo() {
  try {
    const items = require('./skills').list();
    const categories = {};
    const packs = {};
    for (const item of items) {
      const category = String(item.category || '').trim() || 'uncategorized';
      categories[category] = (categories[category] || 0) + 1;
      if (item.pack) packs[item.pack] = (packs[item.pack] || 0) + 1;
    }
    return {
      count: items.length,
      categories,
      packs,
      samples: items.slice(0, 12).map((item) => item.slug || item.name),
    };
  } catch {
    return { count: 0, categories: {}, packs: {}, samples: [] };
  }
}

function docsInfo(root) {
  const readme = readText(path.join(root, 'README.md'), 30000);
  const lines = readme.split('\n');
  const title = (lines.find((line) => /^#\s+/.test(line)) || '').replace(/^#\s+/, '').trim();
  const headings = lines.filter((line) => /^##\s+/.test(line)).map((line) => line.replace(/^##\s+/, '').trim()).slice(0, 10);
  const features = lines
    .filter((line) => /^-\s+\*\*/.test(line))
    .map((line) => line.replace(/^-\s+\*\*/, '').replace(/\*\*.*$/, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  const architectureFile = ['docs/architecture.md', 'ARCHITECTURE.md', 'architecture.md']
    .find((file) => exists(path.join(root, file))) || '';
  const architectureText = architectureFile ? readText(path.join(root, architectureFile), 30000) : '';
  const architectureHeadings = architectureText.split('\n')
    .filter((line) => /^#{1,3}\s+/.test(line))
    .map((line) => line.replace(/^#{1,3}\s+/, '').trim())
    .slice(0, 10);
  return {
    title,
    headings,
    features,
    identity: exists(path.join(root, 'EXELYN.md')),
    agentInstructions: exists(path.join(root, 'AGENTS.md')),
    architectureFile,
    architectureHeadings,
  };
}

function featureInfo(root) {
  const definitions = [
    ['agent-loop', 'Autonomous agent loop and recovery', ['agent/modern_loop.js']],
    ['tool-registry', 'Tool registry, routing, and execution', ['agent/modern_tools.js', 'agent/tool_router.js', 'agent/capabilities.js']],
    ['runtime-introspection', 'Live runtime introspection and self-model', ['agent/self_model.js']],
    ['task-framing', 'Task frame, contracts, and working memory', ['agent/task_frame.js', 'agent/task_contract.js', 'utils/working_memory.js']],
    ['evidence', 'Evidence, verification, judge, and coding guard', ['agent/evidence.js', 'agent/judge.js', 'agent/coding_guard.js']],
    ['autonomy', 'Jobs, Kanban, cron, batches, and delegation', ['agent/autonomy', 'agent/job_store.js', 'agent/kanban.js', 'agent/cron.js', 'agent/batch.js', 'agent/delegation.js']],
    ['memory', 'Durable, semantic, and session memory', ['agent/AgentMemory.js', 'agent/semantic_index.js', 'agent/session_index.js', 'core/babu_mind.js']],
    ['web-browser', 'Web research, browser automation, and quality audits', ['agent/browser.js', 'agent/web_quality.js']],
    ['channels', 'Telegram and WhatsApp gateways', ['gateway/telegram.js', 'gateway/whatsapp.js']],
    ['providers', 'Provider routing and fallback', ['provider/router.js', 'provider/registry.js']],
    ['mcp', 'MCP stdio/HTTP tools', ['agent/mcp.js']],
    ['lsp', 'Language-server diagnostics', ['agent/lsp.js']],
    ['replay', 'Replay, fork, checkpoints, and undo', ['agent/replay.js', 'agent/checkpoints.js']],
    ['acp', 'ACP agent and server integration', ['agent/acp.js', 'agent/acp_server.js']],
    ['security', 'Policy, sandbox, approvals, and security analysis', ['agent/policy_engine.js', 'agent/sandbox.js', 'agent/security_analyzer.js']],
  ];
  return definitions
    .filter(([, , paths]) => paths.some((item) => exists(path.join(root, item))))
    .map(([id, label, paths]) => ({ id, label, source: paths.find((item) => exists(path.join(root, item))) }));
}

function snapshot(options = {}) {
  const root = rootOf(options);
  const fingerprintValue = fingerprint(root);
  const key = `${root}|${fingerprintValue}|${path.resolve(options.workspace || process.cwd())}|${options.includeSkills !== false}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const pkg = packageInfo(root);
  const version = versionInfo(root, pkg);
  const scan = scanSource(root);
  const tools = toolInfo();
  const skills = options.includeSkills === false ? { count: 0, categories: {}, packs: {}, samples: [] } : skillInfo();
  const runtime = runtimeInfo(options, root);
  const toolsets = toolsetInfo();
  const profiles = profileInfo();
  const value = {
    generatedAt: new Date().toISOString(),
    root,
    identity: {
      ...identityInfo(root, pkg),
      version,
    },
    runtime,
    package: pkg,
    architecture: architectureInfo(root, scan),
    source: { files: scan.files.length, byDir: scan.byDir, truncated: scan.truncated },
    tools,
    toolsets,
    profiles,
    skills,
    docs: docsInfo(root),
    features: featureInfo(root),
    git: gitInfo(root),
    sources: KEY_FILES.map((file) => ({ path: file, exists: exists(path.join(root, file)), mtime: statMtime(path.join(root, file)) })),
    limits: {
      node: pkg.engines?.node || 'unknown',
      toolsets: toolsets.enabled,
      profile: profiles.active,
      approvals: 'write and exec tools may require approval',
      network: 'web, browser, and channel tools are the only network-capable paths',
    },
  };
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 20) cache.delete(cache.keys().next().value);
  return value;
}

function list(values, max = 10) {
  const items = unique(values).filter(Boolean);
  return items.slice(0, max).join(', ') + (items.length > max ? ` (+${items.length - max} more)` : '');
}

function render(options = {}) {
  let snap;
  try {
    snap = snapshot(options);
  } catch (err) {
    return `## SELF MODEL\nLive introspection failed: ${String(err.message || err).slice(0, 200)}. Do not invent capabilities.`;
  }
  const compact = options.compact !== false;
  const identity = snap.identity;
  const featureLabels = snap.features.map((item) => item.label);
  const lines = [
    '## SELF MODEL (live runtime introspection)',
    `Identity: ${identity.name} (${identity.agent}) by ${identity.creator}; package ${identity.package} ${identity.version.package}; release ${identity.version.display}.`,
    `Runtime: Node ${snap.runtime.node} on ${snap.runtime.platform}/${snap.runtime.arch}; provider ${snap.runtime.provider}; model ${snap.runtime.model}; workspace ${snap.runtime.workspace}.`,
    `Architecture: ${snap.architecture.layers.map((item) => `${item.name} (${item.files})`).join(', ') || 'not detected'}.`,
    `Live capabilities: ${snap.tools.count} tools across ${Object.keys(snap.tools.byToolset).length} toolsets; ${snap.skills.count} skills; profiles ${list(snap.profiles.items, 12)}; active profile ${snap.profiles.active}.`,
    `Feature areas: ${list(featureLabels, compact ? 10 : 20) || 'not detected'}.`,
    `Grounding sources: ${list(snap.sources.filter((item) => item.exists).map((item) => item.path), compact ? 8 : 16)}.`,
    'Rule: use this snapshot only when the user asks about the agent itself (identity, capability, architecture, version, or runtime). For task, research, browser, coding, or implementation requests, follow the user request and use the available tools; do not substitute this snapshot for the task.',
  ];
  if (!compact) {
    lines.push(`Entrypoints: ${list(snap.architecture.entrypoints, 10) || 'not detected'}.`);
    lines.push(`Enabled toolsets: ${list(snap.toolsets.enabled, 20) || 'none'}.`);
    lines.push(`Docs: ${snap.docs.title || '(no README title)'}; headings: ${list(snap.docs.headings, 10) || 'none'}.`);
    if (snap.docs.architectureFile) lines.push(`Architecture doc: ${snap.docs.architectureFile} (${list(snap.docs.architectureHeadings, 8) || 'no headings'}).`);
    lines.push(`Limits: Node ${snap.limits.node}; profile ${snap.limits.profile}; ${snap.limits.approvals}; ${snap.limits.network}.`);
  }
  return cap(lines.join('\n'), compact ? 1800 : 5000);
}

function languageOf(input) {
  const text = String(input || '');
  const id = /\b(?:saya|kamu|apa|apakah|bagaimana|gimana|fitur|kemampuan|arsitektur|versi|dibuat|bisa|tidak|dan|yang|dengan|untuk|punya|milik)\b/i.test(text);
  const en = /\b(?:what|who|how|your|you|features|capabilities|architecture|version|built|can|does|do|about|explain)\b/i.test(text);
  return id && !en ? 'id' : en && !id ? 'en' : 'id';
}

function isSelfQuery(input) {
  const text = String(input || '').trim();
  if (!text) return false;
  const q = text.toLowerCase();
  const strongSelf = /\b(?:kamu|lu|kau|anda|dirimu|exelyn(?: agent| babu)?|agent ini|sistem ini|this agent|you|yourself|your)\b/i.test(q)
    || /(?:ku|mu|nya)\b/i.test(q);
  const namedSelf = /\b(?:kamu|lu|kau|anda|dirimu|exelyn|agent ini|sistem ini|this agent|you|your|yourself)\b/i.test(q);
  const genericAgent = /\b(?:agent|agents)\b/i.test(q) && !namedSelf;
  const thirdParty = /\b(?:hermes|openhands|open hands|autogpt|langchain|crewai|agent pada umumnya|agent lain|other agents?|general agents?|bandingkan|compare)\b/i.test(q);
  if (thirdParty || genericAgent) return false;
  const taskObject = /\b(?:project|proyek|file|aplikasi|app|script|kode|repo|package|paket|database|server|website)\b/i.test(q);
  const canAsk = /^(?:(?:kamu|lu|kau|anda|exelyn)\b.*)?(?:bisa|bisakah|dapat|boleh)\b/i.test(q);
  const capabilityAction = /\b(?:deploy|install|browser|telegram|kamera|camera|memory|model|provider|tool|skill)\b/i.test(q);
  const action = /\b(?:buat|buatkan|bikin|tulis|tuliskan|perbaiki|fix|ubah|ganti|tambah|tambahkan|hapus|jalankan|run|build|test|uji|install|pasang|deploy|commit|push|refactor|migrate|debug|audit|analisa|analisis|cari|caritahu|cari tahu|research|riset|telusuri|browse|browsing|terapkan|implementasikan|implement|integrasikan|kembangkan|lanjutkan|lanjut|kerjakan|selesaikan|eksekusi|download|upload|kirim|ambil|simpan)\b/i.test(q);
  if (action && !(canAsk && capabilityAction && /\?\s*$/.test(q) && !taskObject)) return false;
  if (/^(?:bisa apa|kamu bisa apa|bisa bantu apa|apa yang bisa)\b/.test(q)) return true;
  const identity = /\b(?:siapa|nama(?:mu|nya)?|identitas(?:mu|nya)?|tentang|diri(?:mu|nya)?|kamu ai|lu ai|exelyn(?: agent| babu)?|who|what are you|about yourself|yourself|identity)\b/i.test(q);
  const capability = /\b(?:fitur(?:mu|nya)?|features?|kemampuan(?:mu|nya)?|kapabilitas(?:mu|nya)?|capabilit(?:y|ies)?|bisa apa|bisa bantu apa|apa yang bisa|what can you do|what do you do|can you do|tool(?:s|mu|nya)?|skill(?:s|mu|nya)?|profile(?:mu|nya)?|arsitektur(?:mu|nya)?|architecture|struktur(?:mu|nya)?|module|runtime|versi(?:mu|nya)?|version|model(?:mu|nya)?|provider(?:mu|nya)?|memory|ingatan(?:mu|nya)?|status(?:mu|nya)?|dokumentasi(?:mu|nya)?|documentation|readme|docs|deploy|install|browser|telegram|kamera|camera)\b/i.test(q);
  const exact = /^(?:fitur|kemampuan|kapabilitas|capabilities|tool|tools|skills|arsitektur|architecture|versi|version|status|runtime|memory|ingatan|provider|model|dokumentasi|documentation|readme|docs)(?:mu|nya)?\s*\??$/i.test(q);
  const topicStart = /^(?:(?:apa|what|jelaskan|explain|tell me about)\s+)?(?:fitur|features?|kemampuan|kapabilitas|capabilities|tool|tools|skills|arsitektur|architecture|struktur|versi|version|status|runtime|model|provider|memory|ingatan|dokumentasi|documentation|readme|docs)(?:mu|nya)?\b/i.test(q);
  if (taskObject && /^(?:jelaskan|explain|tell me about|apa|what)\b/i.test(q)) return false;
  if (exact || topicStart) return true;
  if (identity && (strongSelf || /^(?:siapa|who|nama|namamu|identitas|dirimu|what is your name)\b/i.test(q))) return true;
  if (capability && strongSelf) return true;
  if (/^(?:how do you|how does this agent|how are you built|tell me about yourself)\b/i.test(q)) return true;
  if (/^(?:bisa|bisakah|dapat|boleh)\b/i.test(q) && (capability || strongSelf)) return true;
  return false;
}

function answer(input, options = {}) {
  if (!isSelfQuery(input)) return null;
  const q = String(input || '').toLowerCase();
  const needsSkills = /\b(?:fitur|features?|kemampuan|kapabilitas|capabilit|bisa apa|bisa bantu apa|what can you do|what do you do|can you do|tool(?:s|mu|nya)?|skill(?:s|mu|nya)?|profile|deploy|install|browser|telegram|kamera|camera)\b/i.test(q);
  let snap;
  try { snap = snapshot({ ...options, includeSkills: needsSkills && options.includeSkills !== false }); } catch { return null; }
  const lang = languageOf(input);
  const id = lang === 'id';
  const identity = snap.identity;
  const versionLine = id
    ? `${identity.name} (${identity.agent}) versi ${identity.version.display} — package ${identity.version.package}, dibuat oleh ${identity.creator}.`
    : `${identity.name} (${identity.agent}) version ${identity.version.display} — package ${identity.version.package}, built by ${identity.creator}.`;
  const runtimeLine = id
    ? `Berjalan di Node ${snap.runtime.node} (${snap.runtime.platform}/${snap.runtime.arch}), provider ${snap.runtime.provider}, model ${snap.runtime.model}.`
    : `Running on Node ${snap.runtime.node} (${snap.runtime.platform}/${snap.runtime.arch}), provider ${snap.runtime.provider}, model ${snap.runtime.model}.`;
  const sourceLine = id
    ? `Sumber live: ${list(snap.sources.filter((item) => item.exists).map((item) => item.path), 8)}.`
    : `Live sources: ${list(snap.sources.filter((item) => item.exists).map((item) => item.path), 8)}.`;

  if (/\b(?:versi(?:mu|nya)?|version)\b/i.test(q) && !/\b(?:arsitektur(?:mu|nya)?|architecture|fitur(?:mu|nya)?|kemampuan(?:mu|nya)?|capabilit(?:y|ies)?|tool(?:s|mu|nya)?|model(?:mu|nya)?|provider(?:mu|nya)?)\b/i.test(q)) {
    return [versionLine, runtimeLine, sourceLine].join('\n');
  }
  if (/\b(?:arsitektur(?:mu|nya)?|architecture|struktur(?:mu|nya)?|module|lapisan|layer)\b/i.test(q)) {
    const layers = snap.architecture.layers.map((item) => `${item.name} (${item.files})`).join(', ');
    return [
      id ? `Arsitektur ${identity.agent} dibaca dari struktur repo live:` : `${identity.agent} architecture from the live repository:`,
      `- ${layers}`,
      id ? `- Entrypoints: ${list(snap.architecture.entrypoints, 8) || 'tidak terdeteksi'}.` : `- Entrypoints: ${list(snap.architecture.entrypoints, 8) || 'not detected'}.`,
      id ? `- Modul utama: ${list(snap.architecture.modules, 12)}.` : `- Main modules: ${list(snap.architecture.modules, 12)}.`,
      sourceLine,
    ].join('\n');
  }
  if (/\b(?:tool(?:s|mu|nya)?|skill(?:s|mu|nya)?|fitur(?:mu|nya)?|features?|kemampuan(?:mu|nya)?|kapabilitas(?:mu|nya)?|capabilit(?:y|ies)?|bisa apa|bisa bantu apa|what can you do|what do you do|can you do|deploy|install|browser|telegram|kamera|camera)\b/i.test(q)) {
    const toolsets = snap.toolsets.items.filter((item) => item.enabled).map((item) => item.id);
    const features = snap.features.map((item) => item.label);
    return [
      id ? `Kemampuan live ${identity.agent}:` : `${identity.agent} live capabilities:`,
      `- ${snap.tools.count} tools across ${toolsets.length} enabled toolsets: ${list(toolsets, 18)}.`,
      `- ${snap.skills.count} skills; profiles: ${list(snap.profiles.items, 12)}; active: ${snap.profiles.active}.`,
      `- ${id ? 'Area fitur' : 'Feature areas'}: ${list(features, 16)}.`,
      id ? '- Tool yang tersedia bergantung pada profile, toolset yang aktif, dan approval untuk write/exec.' : '- Available tools depend on the active profile, enabled toolsets, and approval for write/exec.',
      sourceLine,
    ].join('\n');
  }
  if (/\b(?:model(?:mu|nya)?|provider(?:mu|nya)?)\b/i.test(q)) {
    return [
      id ? `Provider aktif: ${snap.runtime.provider}. Model: ${snap.runtime.model}. Checker: ${snap.runtime.checker}.` : `Active provider: ${snap.runtime.provider}. Model: ${snap.runtime.model}. Checker: ${snap.runtime.checker}.`,
      id ? 'Key tidak pernah dimasukkan ke jawaban ini. Konfigurasi live dibaca dari router provider.' : 'Keys are never included in this answer. Live configuration is read from the provider router.',
      runtimeLine,
    ].join('\n');
  }
  if (/\b(?:memory|ingatan(?:mu|nya)?)\b/i.test(q)) {
    return [
      id ? `Memory: ${snap.runtime.memory.type}${snap.runtime.memory.path ? ` (${snap.runtime.memory.path})` : ''}.` : `Memory: ${snap.runtime.memory.type}${snap.runtime.memory.path ? ` (${snap.runtime.memory.path})` : ''}.`,
      id ? 'Tool memory tersedia lewat memory_save, memory_read, memory_search, session_search, recall, dan semantic_search.' : 'Memory tools include memory_save, memory_read, memory_search, session_search, recall, and semantic_search.',
    ].join('\n');
  }
  if (/\b(?:runtime|status|platform|node|uptime|workspace|commit|git)\b/i.test(q)) {
    return [
      runtimeLine,
      id ? `Workspace: ${snap.runtime.workspace}. Root aplikasi: ${snap.root}.` : `Workspace: ${snap.runtime.workspace}. App root: ${snap.root}.`,
      snap.git ? `Git: ${snap.git.branch} @ ${snap.git.commit}.` : '',
      sourceLine,
    ].filter(Boolean).join('\n');
  }
  if (/\b(?:dokumentasi(?:mu|nya)?|documentation|readme|docs|fitur utama)\b/i.test(q)) {
    return [
      id ? `Dokumentasi live: ${snap.docs.title || 'README'}.` : `Live documentation: ${snap.docs.title || 'README'}.`,
      `- ${id ? 'Heading' : 'Headings'}: ${list(snap.docs.headings, 10)}.`,
      `- ${id ? 'Fitur utama' : 'Main features'}: ${list(snap.docs.features, 10)}.`,
      snap.docs.architectureFile ? `- ${id ? 'Dokumen arsitektur' : 'Architecture doc'}: ${snap.docs.architectureFile}.` : '',
      sourceLine,
    ].join('\n');
  }
  if (identity && (/\b(?:siapa|nama(?:mu|nya)?|identitas(?:mu|nya)?|tentang|diri(?:mu|nya)?|kamu ai|lu ai|who|what are you|about yourself|yourself|identity)\b/i.test(q) || /\bexelyn\b/i.test(q))) {
    return [
      id ? `Saya ${identity.name} (${identity.agent}), dibuat oleh ${identity.creator}.` : `I am ${identity.name} (${identity.agent}), built by ${identity.creator}.`,
      versionLine,
      runtimeLine,
      id ? 'Saya membaca identitas dan kemampuan saya dari package.json, .version, EXELYN.md, registry tool, toolsets, dan struktur source yang sedang berjalan.' : 'I read my identity and capabilities from package.json, .version, EXELYN.md, the live tool registry, toolsets, and the running source tree.',
      sourceLine,
    ].join('\n');
  }
  return render({ ...options, compact: false, includeSkills: true });
}

function tool(args = {}) {
  const action = String(args.action || args.mode || 'snapshot').trim().toLowerCase();
  if (action === 'refresh') {
    cache.clear();
    return render({ ...args, compact: false });
  }
  if (action === 'identity' || action === 'who') return answer('siapa kamu', { ...args, root: args.root, workspace: args.workspace });
  if (action === 'capabilities' || action === 'features') return answer('fitur apa saja yang kamu punya?', { ...args, root: args.root, workspace: args.workspace });
  if (action === 'architecture') return answer('arsitektur kamu bagaimana?', { ...args, root: args.root, workspace: args.workspace });
  if (action === 'tools') {
    const snap = snapshot({ ...args, includeSkills: true });
    return [
      `SELF MODEL TOOLS — ${snap.tools.count} tools`,
      ...snap.tools.tools.slice(0, 80).map((item) => `- ${item.name} [${item.toolset}/${item.risk}] ${item.description}`),
      snap.tools.count > 80 ? `… (+${snap.tools.count - 80} more)` : '',
    ].filter(Boolean).join('\n');
  }
  if (action === 'skills') {
    const snap = snapshot({ ...args, includeSkills: true });
    return [
      `SELF MODEL SKILLS — ${snap.skills.count} skills`,
      `- categories: ${list(Object.keys(snap.skills.categories), 30) || 'none'}`,
      `- packs: ${list(Object.keys(snap.skills.packs), 20) || 'none'}`,
      `- samples: ${list(snap.skills.samples, 12) || 'none'}`,
    ].join('\n');
  }
  if (action === 'toolsets') {
    const snap = snapshot({ ...args, includeSkills: false });
    return [
      `SELF MODEL TOOLSETS — ${snap.toolsets.count} total, ${snap.toolsets.enabled.length} enabled`,
      ...snap.toolsets.items.map((item) => `- ${item.id}${item.enabled ? '' : ' (disabled)'}: ${item.description}`),
    ].join('\n');
  }
  if (action === 'profile' || action === 'profiles') {
    const snap = snapshot({ ...args, includeSkills: false });
    return `SELF MODEL PROFILE — active ${snap.profiles.active}; available ${list(snap.profiles.items, 20)}`;
  }
  if (action === 'sources') {
    const snap = snapshot({ ...args, includeSkills: false });
    return [
      'SELF MODEL SOURCES',
      ...snap.sources.map((item) => `- ${item.path}${item.exists ? '' : ' (missing)'}`),
    ].join('\n');
  }
  if (action === 'runtime') return answer('runtime status kamu?', { ...args, root: args.root, workspace: args.workspace });
  if (action === 'docs') return answer('dokumentasi kamu apa?', { ...args, root: args.root, workspace: args.workspace });
  if (args.query || args.question) {
    return answer(String(args.query || args.question), { ...args, root: args.root, workspace: args.workspace }) || render({ ...args, compact: false });
  }
  return render({ ...args, compact: false });
}

function clearCache() {
  cache.clear();
}

module.exports = {
  DEFAULT_ROOT,
  isSelfQuery,
  answer,
  render,
  snapshot,
  tool,
  clearCache,
};



