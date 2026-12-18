'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'skills');
const HUB_FILE = path.join(DIR, 'hub.json');
const BUNDLE_DIR = path.join(DIR, 'bundles');
const LEGACY_FILE = path.join(ROOT, 'memory', 'skills.json');
const CATALOG_DIR = path.join(DIR, 'catalog');
const STATE_DIR = process.env.EXELYN_STATE_DIR ? path.resolve(process.env.EXELYN_STATE_DIR) : path.join(ROOT, '.exelyn');
const INDEX_FILE = path.join(STATE_DIR, 'skills-index.json');
const INDEX_VERSION = 2;
const ALLOWED_SUBDIRS = new Set(['references', 'templates', 'scripts', 'assets']);
const EXTRA_DIRS = new Set();
const MAX_SKILL_CONTENT = 100000;

// Reading every SKILL.md on each prompt build is the dominant CPU cost of a
// turn. Cache the parsed index and invalidate it on writes or directory
// changes so the agent never works from a stale skill list.
let listCache = null;
let recommendCache = new Map();
let indexCache = new Map();
let promptCache = new Map();
let triggeredCache = new Map();
let listCacheFingerprint = null;
let listFingerprintAt = 0;
const LIST_FINGERPRINT_TTL = Math.max(500, Number(process.env.EXELYN_SKILL_SCAN_TTL_MS) || 2000);

function invalidateListCache() {
  listCache = null;
  recommendCache = new Map();
  indexCache = new Map();
  promptCache = new Map();
  triggeredCache = new Map();
  try { require('./capabilities').invalidate(); } catch {}
  listCacheFingerprint = null;
  listFingerprintAt = 0;
}

function statMtime(target) {
  try {
    return String(fs.statSync(target).mtimeMs);
  } catch {
    return '0';
  }
}

function registerRoot(dir) {
  if (!dir) return false;
  const resolved = path.resolve(String(dir));
  if (resolved === DIR) return false;
  EXTRA_DIRS.add(resolved);
  invalidateListCache();
  return true;
}

function unregisterRoot(dir) {
  if (!dir) return false;
  const removed = EXTRA_DIRS.delete(path.resolve(String(dir)));
  if (removed) invalidateListCache();
  return removed;
}

function now() {
  return new Date().toISOString();
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `skill-${Date.now().toString(36)}`;
}

function ensureDirs() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.mkdirSync(BUNDLE_DIR, { recursive: true });
}

function parseValue(raw) {
  const value = String(raw || '').trim();
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => item.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  return value.replace(/^["']|["']$/g, '');
}

function parseBlock(lines, start, indent) {
  const object = {};
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim() || line.trim().startsWith('#')) { index += 1; continue; }
    const match = line.match(/^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!match) { index += 1; continue; }
    const lineIndent = match[1].length;
    if (lineIndent < indent) break;
    if (lineIndent > indent) { index += 1; continue; }
    const key = match[2];
    const raw = match[3].trim();
    if (raw === '>' || raw === '>-' || raw === '>+' || raw === '|' || raw === '|-' || raw === '|+') {
      const folded = raw.startsWith('>');
      const collected = [];
      index += 1;
      while (index < lines.length && (/^\s+/.test(lines[index]) || !lines[index].trim())) {
        collected.push(lines[index].replace(/^\s+/, '').trimEnd());
        index += 1;
      }
      object[key] = folded ? collected.join(' ').trim() : collected.join('\n').trim();
      continue;
    }
    if (raw) { object[key] = parseValue(raw); index += 1; continue; }
    let next = index + 1;
    while (next < lines.length && !lines[next].trim()) next += 1;
    if (next >= lines.length) { object[key] = ''; index += 1; continue; }
    const nextIndent = (lines[next].match(/^\s*/) || [''])[0].length;
    if (lines[next].trim().startsWith('- ') && nextIndent >= lineIndent) {
      const list = [];
      index = next;
      while (index < lines.length) {
        const item = lines[index].match(/^(\s*)-\s+(.*)$/);
        if (!item || item[1].length < nextIndent) break;
        list.push(parseValue(item[2]));
        index += 1;
      }
      object[key] = list;
      continue;
    }
    if (nextIndent <= lineIndent) { object[key] = ''; index += 1; continue; }
    if (lines[next].trim().startsWith('- ')) {
      const list = [];
      index = next;
      while (index < lines.length) {
        const item = lines[index].match(/^(\s*)-\s+(.*)$/);
        if (!item || item[1].length < nextIndent) break;
        list.push(parseValue(item[2]));
        index += 1;
      }
      object[key] = list;
      continue;
    }
    const [child, nextIndex] = parseBlock(lines, next, nextIndent);
    object[key] = child;
    index = nextIndex;
  }
  return [object, index];
}

function parseFrontmatter(text) {
  const source = String(text || '');
  if (!source.startsWith('---')) return { meta: {}, body: source.trim() };
  const end = source.indexOf('\n---', 3);
  if (end === -1) return { meta: {}, body: source.trim() };
  const header = source.slice(3, end).replace(/^\n/, '');
  const body = source.slice(end + 4).replace(/^\n+/, '').trim();
  const [meta] = parseBlock(header.split('\n'), 0, 0);
  return { meta, body };
}

function formatScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const text = String(value == null ? '' : value);
  if (!text) return '""';
  if (/^[A-Za-z0-9_./@+-]+$/.test(text)) return text;
  return JSON.stringify(text);
}

function formatFrontmatter(meta) {
  const lines = ['---'];
  const write = (object, indent) => {
    for (const [key, value] of Object.entries(object)) {
      if (value == null || value === '') continue;
      if (Array.isArray(value) && !value.length) continue;
      if (value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) continue;
      const prefix = ' '.repeat(indent);
      if (Array.isArray(value)) {
        lines.push(`${prefix}${key}: [${value.map(formatScalar).join(', ')}]`);
      } else if (value && typeof value === 'object') {
        lines.push(`${prefix}${key}:`);
        write(value, indent + 2);
      } else {
        lines.push(`${prefix}${key}: ${formatScalar(value)}`);
      }
    }
  };
  write(meta, 0);
  lines.push('---', '');
  return lines.join('\n');
}

function normalizeList(value, separator = /[,]/) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (value == null || value === '') return [];
  return String(value).split(separator).map((item) => item.trim()).filter(Boolean);
}

function boolValue(value) {
  if (typeof value === 'boolean') return value;
  return /^(1|true|yes|on)$/i.test(String(value || '').trim());
}

function skillResources(dir) {
  const out = [];
  for (const name of ['references', 'templates', 'scripts', 'assets']) {
    const root = path.join(dir, name);
    try {
      const walk = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue;
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else out.push(path.relative(dir, full).replace(/\\/g, '/'));
        }
      };
      if (fs.statSync(root).isDirectory()) walk(root);
    } catch {}
  }
  return out;
}

// Skill bodies are large (the installed packs total ~13M characters) and only
// a handful are ever needed per turn. Keep the scan metadata in memory and read
// a body from disk the first time a prompt or test actually asks for it.
function attachLazyContent(skill, file, fallback = '') {
  let bodyCache;
  let contentCache;
  Object.defineProperty(skill, 'body', {
    enumerable: true,
    configurable: true,
    get() {
      if (bodyCache !== undefined) return bodyCache;
      if (!file) return fallback;
      try { bodyCache = parseFrontmatter(fs.readFileSync(file, 'utf8')).body; }
      catch { bodyCache = fallback; }
      return bodyCache;
    },
    set(value) { bodyCache = String(value == null ? '' : value); },
  });
  Object.defineProperty(skill, 'content', {
    enumerable: true,
    configurable: true,
    get() {
      if (contentCache !== undefined) return contentCache;
      if (!file) return fallback;
      try { contentCache = fs.readFileSync(file, 'utf8'); }
      catch { contentCache = fallback; }
      return contentCache;
    },
    set(value) { contentCache = String(value == null ? '' : value); },
  });
}

const INDEX_FIELDS = [
  'name', 'slug', 'category', 'pack', 'source', 'license', 'description', 'tags', 'triggers',
  'paths', 'platforms', 'requiresTools', 'requiresToolsets', 'fallbackForTools',
  'fallbackForToolsets', 'allowedTools', 'disableModelInvocation', 'resources', 'version',
  'author', 'created', 'updated', 'trigger', 'uses', 'successes', 'failures', 'quality',
  'lastUsed', 'createdBy', 'auto', 'metadata', 'file', 'legacy', 'searchText',
];

function compactSkill(skill) {
  const out = {};
  for (const key of INDEX_FIELDS) {
    if (skill[key] !== undefined) out[key] = skill[key];
  }
  if (skill.legacy) out.body = skill.body;
  return out;
}

function hydrateSkill(entry) {
  const skill = { ...entry };
  if (skill.legacy || !skill.file) {
    skill.body = entry.body || '';
    skill.content = entry.body || '';
    return skill;
  }
  attachLazyContent(skill, skill.file, String(skill.description || ''));
  return skill;
}

function readIndex(fingerprint) {
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (!raw || raw.version !== INDEX_VERSION || raw.fingerprint !== fingerprint || !Array.isArray(raw.skills)) return null;
    return raw.skills.map(hydrateSkill);
  } catch {
    return null;
  }
}

function writeIndex(fingerprint, items) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const payload = { version: INDEX_VERSION, fingerprint, skills: items.map(compactSkill) };
    const tmp = `${INDEX_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, INDEX_FILE);
  } catch {}
}

function scanFingerprint(files) {
  const hash = crypto.createHash('sha1');
  hash.update(`v${INDEX_VERSION}|${statMtime(HUB_FILE)}|${statMtime(LEGACY_FILE)}`);
  for (const dir of EXTRA_DIRS) hash.update(`|${dir}:${statMtime(dir)}`);
  for (const file of files) {
    try {
      const stat = fs.statSync(file);
      hash.update(`|${file}:${stat.size}:${stat.mtimeMs}`);
    } catch {}
  }
  return hash.digest('hex');
}

function readSkillFile(file, options = {}) {
  try {
    const content = fs.readFileSync(file, 'utf8');
    const { meta, body } = parseFrontmatter(content);
    const fallback = path.basename(path.dirname(file)) === 'skills'
      ? path.basename(file, '.md')
      : path.basename(path.dirname(file));
    const name = String(meta.name || fallback || 'skill');
    const relativeDir = path.relative(DIR, path.dirname(file));
    let parts = relativeDir === '.' ? [] : relativeDir.split(path.sep);
    let pack = '';
    if (parts[0] === 'packs' && parts[1]) {
      pack = parts[1];
      parts = parts.slice(2);
    }
    const pathCategory = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const metadata = meta.metadata && typeof meta.metadata === 'object' ? meta.metadata : {};
    const nested = metadata.hermes && typeof metadata.hermes === 'object' ? metadata.hermes : metadata;
    const tags = [...new Set([
      ...normalizeList(meta.tags),
      ...normalizeList(nested.tags),
      ...normalizeList(metadata.tags),
    ])];
    const triggers = [...new Set([
      ...normalizeList(meta.triggers),
      ...normalizeList(nested.triggers),
      ...normalizeList(metadata.triggers),
    ])];
    const paths = [...new Set([
      ...normalizeList(meta.paths),
      ...normalizeList(nested.paths),
      ...normalizeList(metadata.paths),
    ])];
    const platforms = [...new Set([
      ...normalizeList(meta.platforms),
      ...normalizeList(nested.platforms),
    ])];
    const requiresTools = [...new Set([
      ...normalizeList(meta.requires_tools),
      ...normalizeList(nested.requires_tools),
    ])];
    const requiresToolsets = [...new Set([
      ...normalizeList(meta.requires_toolsets),
      ...normalizeList(nested.requires_toolsets),
    ])];
    const fallbackForTools = [...new Set([
      ...normalizeList(meta.fallback_for_tools),
      ...normalizeList(nested.fallback_for_tools),
    ])];
    const fallbackForToolsets = [...new Set([
      ...normalizeList(meta.fallback_for_toolsets),
      ...normalizeList(nested.fallback_for_toolsets),
    ])];
    const allowedTools = normalizeList(
      meta['allowed-tools'] ?? meta.allowed_tools ?? nested['allowed-tools'] ?? nested.allowed_tools,
      /\s+/
    );
    const disableModelInvocation = boolValue(
      meta['disable-model-invocation'] ?? meta.disable_model_invocation
      ?? nested['disable-model-invocation'] ?? nested.disable_model_invocation
    );
    const category = pathCategory || String(meta.category || nested.category || metadata.category || '');
    const skill = {
      name,
      slug: slugify(meta.slug || name),
      category,
      pack,
      source: String(meta.source || nested.source || ''),
      license: String(meta.license || nested.license || ''),
      description: String(meta.description || nested.description || body.split('\n').find(Boolean) || '').slice(0, 1000),
      tags,
      triggers,
      paths,
      platforms,
      requiresTools,
      requiresToolsets,
      fallbackForTools,
      fallbackForToolsets,
      allowedTools,
      disableModelInvocation,
      resources: skillResources(path.dirname(file)),
      version: meta.version || nested.version || '1.0.0',
      author: meta.author || nested.author || '',
      created: meta.created || '',
      updated: meta.updated || '',
      trigger: meta.trigger || nested.trigger || '',
      uses: Number(meta.uses) || 0,
      successes: Number(meta.successes) || 0,
      failures: Number(meta.failures) || 0,
      quality: meta.quality == null || meta.quality === '' ? null : Number(meta.quality),
      lastUsed: meta.last_used || '',
      createdBy: String(meta.created_by || ''),
      auto: String(meta.auto || '').toLowerCase() === 'true',
      metadata,
      file,
      legacy: false,
      searchText: `${name} ${meta.description || ''} ${category} ${tags.join(' ')} ${triggers.join(' ')} ${pack}`.toLowerCase(),
    };
    if (options.lazy) attachLazyContent(skill, file, String(skill.description || ''));
    else {
      skill.body = body;
      skill.content = content;
    }
    return skill;
  } catch {
    return null;
  }
}

function installedFiles() {
  ensureDirs();
  const files = [];
  const skip = new Set(['catalog', 'bundles', '.archive', '.locks', 'references', 'templates', 'scripts', 'assets']);
  function walk(dir, depth, root) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(entry.name) || depth <= 0) continue;
        const skillFile = path.join(full, 'SKILL.md');
        if (fs.existsSync(skillFile)) files.push(skillFile);
        walk(full, depth - 1, false);
      } else if (root && entry.name.endsWith('.md') && entry.name !== 'README.md') {
        files.push(full);
      }
    }
  }
  walk(DIR, 8, true);
  for (const dir of EXTRA_DIRS) walk(dir, 4, true);
  return files.sort((a, b) => {
    const packA = a.includes(`${path.sep}packs${path.sep}`) ? 1 : 0;
    const packB = b.includes(`${path.sep}packs${path.sep}`) ? 1 : 0;
    return packA - packB || a.length - b.length;
  });
}

function legacySkills() {
  try {
    const items = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const name = String(item.pattern || item.id || 'skill');
      return {
        name,
        slug: slugify(name),
        description: String(item.summary || '').slice(0, 300),
        tags: [],
        version: 'legacy',
        author: '',
        created: item.ts ? new Date(item.ts).toISOString() : '',
        updated: item.ts ? new Date(item.ts).toISOString() : '',
        body: String(item.summary || ''),
        content: String(item.summary || ''),
        file: null,
        legacy: true,
      };
    });
  } catch {
    return [];
  }
}

function list() {
  if (listCache && Date.now() - listFingerprintAt < LIST_FINGERPRINT_TTL) return listCache.slice();
  const files = installedFiles();
  const fingerprint = scanFingerprint(files);
  if (listCache && listCacheFingerprint === fingerprint) {
    listFingerprintAt = Date.now();
    return listCache.slice();
  }
  const indexed = readIndex(fingerprint);
  if (indexed) {
    listCache = indexed.sort((a, b) => a.name.localeCompare(b.name));
    listCacheFingerprint = fingerprint;
    listFingerprintAt = Date.now();
    return listCache.slice();
  }
  const items = [];
  const seen = new Set();
  for (const item of files.map((file) => readSkillFile(file, { lazy: true })).filter(Boolean)) {
    if (seen.has(item.slug)) continue;
    seen.add(item.slug);
    items.push(item);
  }
  for (const legacy of legacySkills()) {
    if (!seen.has(legacy.slug)) {
      items.push(legacy);
      seen.add(legacy.slug);
    }
  }
  listCache = items.sort((a, b) => a.name.localeCompare(b.name));
  listCacheFingerprint = fingerprint;
  listFingerprintAt = Date.now();
  writeIndex(fingerprint, listCache);
  return listCache.slice();
}

function find(key) {
  const needle = String(key || '').trim().toLowerCase();
  if (!needle) return null;
  return list().find((item) =>
    item.slug === needle ||
    item.name.toLowerCase() === needle ||
    item.slug.includes(needle) ||
    item.name.toLowerCase().includes(needle)
  ) || null;
}

function exact(key) {
  const needle = String(key || '').trim().toLowerCase();
  if (!needle) return null;
  return list().find((item) => item.slug === needle || item.name.toLowerCase() === needle) || null;
}

function cleanCategory(value) {
  return String(value || '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => slugify(part))
    .filter(Boolean)
    .join('/');
}

function save(args = {}) {
  ensureDirs();
  const name = String(args.name || args.title || '').trim();
  const body = String(args.content || args.body || '').trim();
  if (!name) return { ok: false, error: 'name wajib diisi.' };
  if (!body) return { ok: false, error: 'content wajib diisi.' };
  if (body.length > MAX_SKILL_CONTENT) return { ok: false, error: `skill terlalu large (${body.length} > ${MAX_SKILL_CONTENT}).` };
  const slug = slugify(args.slug || name);
  const category = cleanCategory(args.category);
  const existing = exact(slug) || exact(name);
  const targetCategory = category || existing?.category || '';
  const folder = path.join(DIR, ...(targetCategory ? targetCategory.split('/') : []), slug);
  const file = path.join(folder, 'SKILL.md');
  const onDisk = fs.existsSync(file) ? readSkillFile(file) : existing;
  const tags = Array.isArray(args.tags)
    ? args.tags
    : String(args.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean);
  const meta = {
    name,
    description: String(args.description || onDisk?.description || body.split('\n').find(Boolean) || '').slice(0, 1000),
    tags,
    triggers: normalizeList(args.triggers != null ? args.triggers : onDisk?.triggers),
    paths: normalizeList(args.paths != null ? args.paths : onDisk?.paths),
    platforms: normalizeList(args.platforms != null ? args.platforms : onDisk?.platforms),
    requires_tools: normalizeList(args.requires_tools != null ? args.requires_tools : onDisk?.requiresTools),
    requires_toolsets: normalizeList(args.requires_toolsets != null ? args.requires_toolsets : onDisk?.requiresToolsets),
    fallback_for_tools: normalizeList(args.fallback_for_tools != null ? args.fallback_for_tools : onDisk?.fallbackForTools),
    fallback_for_toolsets: normalizeList(args.fallback_for_toolsets != null ? args.fallback_for_toolsets : onDisk?.fallbackForToolsets),
    allowed_tools: normalizeList(args.allowed_tools != null ? args.allowed_tools : (args['allowed-tools'] != null ? args['allowed-tools'] : onDisk?.allowedTools)),
    disable_model_invocation: boolValue(
      args.disable_model_invocation != null ? args.disable_model_invocation
        : (args['disable-model-invocation'] != null ? args['disable-model-invocation'] : onDisk?.disableModelInvocation)
    ),
    metadata: args.metadata && typeof args.metadata === 'object' ? args.metadata : onDisk?.metadata,
    version: args.version || onDisk?.version || '1.0.0',
    author: args.author || onDisk?.author || 'Exelyn Babu',
    created: onDisk?.created || now(),
    updated: now(),
    trigger: args.trigger || onDisk?.trigger || '',
    uses: args.uses != null ? Number(args.uses) : (onDisk?.uses || 0),
    successes: args.successes != null ? Number(args.successes) : (onDisk?.successes || 0),
    failures: args.failures != null ? Number(args.failures) : (onDisk?.failures || 0),
    quality: args.quality != null ? Number(args.quality) : (onDisk?.quality ?? 1),
    last_used: args.lastUsed || onDisk?.lastUsed || '',
    created_by: args.createdBy || onDisk?.createdBy || 'user',
    auto: args.auto != null ? Boolean(args.auto) : Boolean(onDisk?.auto),
    category: targetCategory || '',
  };
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, formatFrontmatter(meta) + body + '\n', 'utf8');
  invalidateListCache();
  return { ok: true, skill: readSkillFile(file) };
}
function remove(key) {
  const skill = find(key);
  if (!skill) return { ok: false, error: `skill not found: ${key}` };
  if (skill.legacy) {
    try {
      const items = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
      fs.writeFileSync(LEGACY_FILE, JSON.stringify(items.filter((item) => slugify(item.pattern || item.id) !== skill.slug), null, 2));
    } catch {}
    invalidateListCache();
    return { ok: true, removed: skill.name, legacy: true };
  }
  try {
    fs.rmSync(path.dirname(skill.file), { recursive: true, force: true });
    invalidateListCache();
    return { ok: true, removed: skill.name };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function search(query, limit = 20) {
  const needle = String(query || '').toLowerCase().trim();
  if (!needle) return list().slice(0, limit);
  return list().filter((skill) =>
    `${skill.name} ${skill.description} ${skill.tags.join(' ')} ${skill.searchText || ''}`.toLowerCase().includes(needle)
  ).slice(0, limit);
}

const CORE_SKILLS = [
  'verification-before-completion',
  'systematic-debugging',
  'test-driven-development',
  'writing-plans',
  'executing-plans',
  'code-review',
  'requesting-code-review',
  'frontend-quality',
  'frontend-design',
];

const WEB_ROUTING = /\b(?:website|web app|webapp|frontend|front-end|landing|dashboard|ui|ux|antarmuka|tampilan|design system|tailwind|react|next\.?js|vue|svelte|astro|html|css|scss|component|komponen|responsive|a11y|aksesibilitas|accessibility|seo|anti.slop|hallmark|impeccable|taste|figma|wireframe|prototype|mockup)\b/i;
const SECURITY_ROUTING = /\b(?:security|keamanan|vulnerability|celah|xss|csrf|sqli|auth|authentication|authorization|pentest|secret|owasp)\b/i;
const WEB_DESIGN_PRIORITY = ['frontend-design'];
// Template-factory and copy-a-brand catalogs are not design direction. Keep them
// out of web routing so a SaaS build starts from the brief, not a stock layout.
const WEB_SLOP_SKILLS = new Set(['landing-page-generator', 'popular-web-designs']);
const WEB_PAUSED_SKILLS = new Set(['hallmark', 'anti-slop-design', 'design-taste-frontend']);

function webSkillAllowed(skill) {
  return !WEB_SLOP_SKILLS.has(skill.slug) && !WEB_PAUSED_SKILLS.has(skill.slug);
}
const WEB_BOOST = new Map([
  ['frontend-design', 40],
  ['claude-design', 8], ['design-qa', 20], ['impeccable', 18], ['frontend-quality', 18],
  ['web-artifacts-builder', 8], ['frontend-development', 10],
  ['webapp-testing', 16], ['dogfood', 14], ['playwright-pro', 12], ['pw', 10],
  ['accessibility-engineering', 16], ['a11y-audit', 14], ['web-pentest', 14],
  ['security-and-hardening', 14], ['security', 10], ['ui-ux-pro-max', 12], ['ui-design-system', 10],
  ['senior-frontend', 10], ['epic-design', 10],
]);
const SECURITY_BOOST = new Map([
  ['security-and-hardening', 20], ['security', 18], ['web-pentest', 18], ['security-guidance', 16],
  ['security-pen-testing', 14], ['ai-security', 12], ['senior-security', 12], ['vibe-shield', 16],
]);

function routingBoost(skill, query) {
  const slug = String(skill?.slug || skill?.name || '').toLowerCase();
  let boost = 0;
  if (WEB_ROUTING.test(String(query || ''))) boost += WEB_BOOST.get(slug) || 0;
  if (SECURITY_ROUTING.test(String(query || ''))) boost += SECURITY_BOOST.get(slug) || 0;
  return boost;
}

function webRouting(query) {
  return WEB_ROUTING.test(String(query || ''));
}

function indexText(limit = 30) {
  const key = String(limit);
  const hit = indexCache.get(key);
  if (hit && Date.now() - hit.at < 30000) return hit.value;
  const items = list();
  if (!items.length) return '(none yet skill)';
  const bySlug = new Map(items.map((skill) => [skill.slug, skill]));
  const ordered = [];
  for (const slug of CORE_SKILLS) {
    const skill = bySlug.get(slug);
    if (skill) {
      ordered.push(skill);
      bySlug.delete(slug);
    }
  }
  ordered.push(...bySlug.values());
  const value = ordered.slice(0, limit).map((skill) => `- ${skill.slug}: ${String(skill.description || skill.name).slice(0, 180)}`).join('\n');
  indexCache.set(key, { at: Date.now(), value });
  return value;
}

function skillSearchText(skill) {
  return [
    String(skill.name || '').repeat(3),
    String(skill.description || ''),
    (skill.tags || []).join(' '),
    (skill.triggers || []).join(' '),
    String(skill.category || ''),
    String(skill.pack || ''),
  ].join(' ');
}

const bm25Stats = new WeakMap();

function bm25StatsFor(item, textFor) {
  let stats = bm25Stats.get(item);
  if (!stats) {
    const tokens = String(textFor(item) || '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 2);
    const tf = new Map();
    for (const word of tokens) tf.set(word, (tf.get(word) || 0) + 1);
    stats = { tokens, tf, length: tokens.length };
    bm25Stats.set(item, stats);
  }
  return stats;
}

function bm25Rank(items, query, textFor, options = {}) {
  const words = [...new Set(String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 2))];
  if (!words.length) {
    return items.slice().sort((a, b) =>
      (b.quality || 0) - (a.quality || 0) || (b.uses || 0) - (a.uses || 0) || a.name.localeCompare(b.name)
    );
  }
  const docs = items.map((item) => ({ item, ...bm25StatsFor(item, textFor) }));
  const df = new Map();
  for (const doc of docs) {
    for (const word of new Set(doc.tokens)) df.set(word, (df.get(word) || 0) + 1);
  }
  const total = docs.length || 1;
  const avg = docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / total || 1;
  const k1 = 1.2;
  const b = 0.75;
  return docs
    .map((doc) => {
      const tf = doc.tf;
      let score = 0;
      for (const word of words) {
        let count = tf.get(word) || 0;
        if (!count && word.length >= 4) {
          for (const [token, value] of tf) {
            if (token.startsWith(word) || word.startsWith(token)) count += value;
          }
        }
        if (!count) continue;
        const idf = Math.log(1 + (total - (df.get(word) || 0) + 0.5) / ((df.get(word) || 0) + 0.5));
        score += idf * ((count * (k1 + 1)) / (count + k1 * (1 - b + b * (doc.tokens.length / avg))));
      }
      const name = String(doc.item.name || '').toLowerCase();
      const description = String(doc.item.description || '').toLowerCase();
      const needle = String(query || '').toLowerCase().trim();
      if (needle && name === needle) score += 40;
      else if (needle && name.includes(needle)) score += 16;
      if (needle && description.includes(needle)) score += 6;
      for (const word of words) {
        if (name.includes(word)) score += 5;
        if (description.includes(word)) score += 2;
      }
      score += (doc.item.quality ?? 0.5) * 2 + Math.min(2, Math.log10((doc.item.uses || 0) + 1));
      score += routingBoost(doc.item, query);
      return { item: doc.item, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, Math.max(1, Number(options.limit) || 20))
    .map((item) => item.item);
}

function warm() {
  try { bm25Rank(list(), 'warmup', skillSearchText, { limit: 1 }); } catch {}
}

function recommend(query, limit = 8) {
  const cacheKey = `${limit}\n${String(query || '').slice(0, 500)}`;
  const hit = recommendCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 30000) return hit.value.slice();
  const isWeb = webRouting(query);
  const pool = isWeb ? list().filter(webSkillAllowed) : list();
  const ranked = bm25Rank(pool, query, skillSearchText, { limit: Math.max(limit, 12) });
  let value = ranked;
  if (isWeb) {
    const preferred = WEB_DESIGN_PRIORITY
      .map((slug) => exact(slug) || find(slug))
      .filter((skill) => skill && visible(skill));
    const merged = [];
    for (const skill of [...preferred, ...ranked]) {
      if (skill && !merged.some((item) => item.slug === skill.slug)) merged.push(skill);
    }
    value = merged;
  }
  value = value.slice(0, limit);
  recommendCache.set(cacheKey, { at: Date.now(), value });
  if (recommendCache.size > 80) recommendCache.delete(recommendCache.keys().next().value);
  return value.slice();
}

function recommendText(query, limit = 8, maxDescription = 220) {
  const items = recommend(query, limit);
  if (!items.length) return '(none skill that cocok)';
  return items.map((skill) => `- ${skill.slug}: ${String(skill.description || skill.name).slice(0, maxDescription)}`).join('\n');
}

function currentPlatform() {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

function disabledSkills() {
  return new Set(String(process.env.EXELYN_DISABLED_SKILLS || '').split(',').map((item) => item.trim()).filter(Boolean));
}

function visible(skill, ctx = {}) {
  if (!skill || skill.legacy) return false;
  if (skill.auto && ctx.includeAutoSkills !== true && process.env.EXELYN_USE_AUTO_SKILLS !== '1') return false;
  if (disabledSkills().has(skill.slug) || disabledSkills().has(skill.name)) return false;
  if (Array.isArray(skill.platforms) && skill.platforms.length) {
    const platform = String(ctx.platform || currentPlatform()).toLowerCase();
    if (!skill.platforms.map((item) => String(item).toLowerCase()).includes(platform)) return false;
  }
  const availableTools = Array.isArray(ctx.availableTools) ? new Set(ctx.availableTools) : null;
  const availableToolsets = Array.isArray(ctx.availableToolsets) ? new Set(ctx.availableToolsets) : null;
  if (availableTools && skill.requiresTools.some((tool) => !availableTools.has(tool))) return false;
  if (availableToolsets && skill.requiresToolsets.some((toolset) => !availableToolsets.has(toolset))) return false;
  if (availableTools && skill.fallbackForTools.some((tool) => availableTools.has(tool))) return false;
  if (availableToolsets && skill.fallbackForToolsets.some((toolset) => availableToolsets.has(toolset))) return false;
  return true;
}

function promptVisible(skill, ctx = {}) {
  return visible(skill, ctx) && !skill.disableModelInvocation;
}

function tokenMatches(text, needle) {
  const word = String(needle || '').trim().toLowerCase();
  if (!word) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
  return pattern.test(String(text || ''));
}

function globToRegex(pattern) {
  const value = String(pattern || '').replace(/\\/g, '/').trim();
  if (!value) return null;
  let source = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '*') {
      if (value[index + 1] === '*') {
        source += '.*';
        index += 1;
        if (value[index + 1] === '/') index += 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

function pathMatches(file, pattern) {
  const target = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const raw = String(pattern || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!target || !raw) return false;
  const regex = globToRegex(raw.includes('/') ? raw : `**/${raw}`);
  if (regex && regex.test(target)) return true;
  if (raw.endsWith('/') && target.startsWith(raw)) return true;
  return target.includes(raw);
}

function triggeredByPaths(paths, ctx = {}) {
  const files = Array.isArray(paths) ? paths.filter(Boolean) : [paths].filter(Boolean);
  if (!files.length) return [];
  return list().filter((skill) => visible(skill, ctx) && skill.paths?.length)
    .filter((skill) => files.some((file) => skill.paths.some((pattern) => pathMatches(file, pattern))))
    .slice(0, Math.max(1, Number(ctx.limit) || 3));
}

function pathTriggeredBlock(paths, ctx = {}) {
  const items = triggeredByPaths(paths, ctx);
  if (!items.length) return '';
  return items.map((skill) => `### ${skill.slug}\nPath trigger: ${skill.paths.join(', ')}\n${String(skill.body || '').slice(0, Math.max(500, Number(ctx.maxChars) || 3500))}`).join('\n\n');
}

function triggered(query, ctx = {}) {
  const isWeb = webRouting(query);
  const direct = list()
    .filter((skill) => visible(skill, ctx) && skill.triggers.length)
    .filter((skill) => skill.slug !== 'web-quality')
    .filter((skill) => !isWeb || webSkillAllowed(skill))
    .filter((skill) => skill.triggers.some((trigger) => tokenMatches(query, trigger)));
  const limit = Math.max(1, Number(ctx.limit) || 3);
  if (!isWeb) return direct.slice(0, limit);
  const preferredSlugs = SECURITY_ROUTING.test(String(query || ''))
    ? ['web-pentest', 'security-and-hardening', 'security', 'webapp-testing', 'frontend-design', 'design-qa']
    : [...WEB_DESIGN_PRIORITY, 'claude-design', 'design-qa', 'webapp-testing'];
  const preferred = preferredSlugs
    .map((slug) => exact(slug) || find(slug))
    .filter((skill) => skill && visible(skill, ctx));
  const merged = [];
  for (const skill of [...preferred, ...direct]) {
    if (skill && !merged.some((item) => item.slug === skill.slug)) merged.push(skill);
    if (merged.length >= limit) break;
  }
  return merged;
}

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cachedBlock(cache, key, ttl, build) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < ttl) return hit.value;
  const value = build();
  if (cache.size > 80) cache.clear();
  cache.set(key, { at: now, value });
  return value;
}

function promptBlock(query, ctx = {}) {
  const limit = Math.max(1, Math.min(120, Number(ctx.limit) || 50));
  const descriptionLimit = Math.max(60, Math.min(500, Number(ctx.descriptionLimit) || 220));
  const key = `${String(query || '')}|${limit}|${descriptionLimit}|${[...(ctx.availableTools || [])].join(',')}|${[...(ctx.availableToolsets || [])].join(',')}|${ctx.platform || ''}`;
  return cachedBlock(promptCache, key, 30000, () => {
  const isWeb = webRouting(query);
  const candidates = list()
    .filter((skill) => promptVisible(skill, ctx))
    .filter((skill) => !isWeb || webSkillAllowed(skill));
  const bySlug = new Map(candidates.map((skill) => [skill.slug, skill]));
  const ordered = [];
  const leading = isWeb ? [...WEB_DESIGN_PRIORITY, ...CORE_SKILLS] : CORE_SKILLS;
  for (const slug of leading) {
    const skill = bySlug.get(slug);
    if (skill) { ordered.push(skill); bySlug.delete(slug); }
  }
  ordered.push(...bm25Rank([...bySlug.values()], query, skillSearchText, { limit }));
  const selected = [];
  const seen = new Set();
  for (const skill of ordered) {
    if (seen.has(skill.slug)) continue;
    seen.add(skill.slug);
    selected.push(skill);
    if (selected.length >= limit) break;
  }
  const grouped = new Map();
  for (const skill of selected) {
    const category = String(skill.category || 'general');
    if (!grouped.has(category)) grouped.set(category, []);
    grouped.get(category).push(skill);
  }
  const lines = ['<available_skills>'];
  for (const category of [...grouped.keys()].sort()) {
    lines.push(`  <category name="${xmlEscape(category)}">`);
    for (const skill of grouped.get(category).sort((a, b) => a.slug.localeCompare(b.slug))) {
      lines.push(`    <skill>`);
      lines.push(`      <name>${xmlEscape(skill.slug)}</name>`);
      lines.push(`      <description>${xmlEscape(String(skill.description || skill.name).slice(0, descriptionLimit))}</description>`);
      lines.push(`    </skill>`);
    }
    lines.push('  </category>');
  }
  lines.push('</available_skills>');
  return lines.join('\n');
  });
}

function triggeredBlock(query, ctx = {}) {
  const limit = Math.max(1, Math.min(10, Number(ctx.limit) || 3));
  const maxChars = Math.max(500, Math.min(12000, Number(ctx.maxChars) || 3500));
  const key = `${String(query || '')}|${limit}|${maxChars}|${[...(ctx.availableTools || [])].join(',')}|${[...(ctx.availableToolsets || [])].join(',')}|${ctx.platform || ''}`;
  return cachedBlock(triggeredCache, key, 30000, () => {
    const items = triggered(query, ctx).slice(0, limit);
    if (!items.length) return '';
    return items.map((skill) => `### ${skill.slug}\nTrigger: ${skill.triggers.length ? skill.triggers.join(', ') : 'routing web task'}\n${String(skill.body || '').slice(0, maxChars)}`).join('\n\n');
  });
}

function locationFooter(skill) {
  if (!skill || !skill.file) return '';
  return `\n\n---\nSkill location: ${path.dirname(skill.file)}\nFiles under references/, templates/, scripts/, and assets/ are relative to that directory.`;
}

function bumpVersion(version) {
  const match = String(version || '1.0.0').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return '1.0.1';
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

function safeSupportPath(skill, filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) {
    throw new Error('file_path invalid.');
  }
  if (!ALLOWED_SUBDIRS.has(parts[0])) {
    throw new Error('file_path must inside references/, templates/, scripts/, or assets/.');
  }
  return path.join(path.dirname(skill.file), ...parts);
}

function manageOne(op = {}, ctx = {}) {
  const action = String(op.action || '').trim().toLowerCase();
  const name = String(op.name || '').trim();
  if (!action) return { ok: false, error: 'action wajib diisi.' };
  if (!name) return { ok: false, error: 'name wajib diisi.' };
  const existing = find(name);
  const store = require('./skill_store');
  if (existing && store.isLocked(existing.slug)) {
    return { ok: false, error: `skill ${existing.name} terkunci. Open lock lewat /curator unlock ${existing.slug}.` };
  }
  if (existing && ['patch', 'edit'].includes(action) && ctx.readSkills && !ctx.readSkills.has(existing.slug) && !ctx.forceSkillWrite) {
    return { ok: false, error: `Read-before-write: panggil skill_view(${existing.slug}) before ${action}.` };
  }
  if (existing && ['patch', 'write_file', 'remove_file'].includes(action) && op.file_path && ctx.readFiles && !ctx.forceSkillWrite) {
    const relative = String(op.file_path).replace(/\\/g, '/').replace(/^\/+/, '');
    let target;
    try { target = safeSupportPath(existing, relative); } catch { target = null; }
    const key = `${existing.slug}:${relative}`;
    if (target && fs.existsSync(target) && !ctx.readFiles.has(key)) {
      return { ok: false, error: `Read-before-write: panggil skill_view(${existing.slug}, file_path="${relative}") before ${action}.` };
    }
  }
  if (action === 'create' || action === 'edit') {
    const content = String(op.content || '').trim();
    if (!content) return { ok: false, error: 'content wajib diisi.' };
    const parsed = parseFrontmatter(content);
    const finalName = String(parsed.meta.name || name).trim();
    if (action === 'edit' && !find(name)) return { ok: false, error: `skill not found: ${name}` };
    const result = save({
      ...parsed.meta,
      name: finalName,
      category: op.category || parsed.meta.category,
      content: parsed.body || content,
    });
    return result.ok
      ? { ok: true, action, name: result.skill.name, slug: result.skill.slug, file: result.skill.file }
      : result;
  }
  const skill = find(name);
  if (!skill) return { ok: false, error: `skill not found: ${name}` };
  if (action === 'patch') {
    const content = String(op.content || '').trim();
    if (content) {
      const parsed = parseFrontmatter(content);
      const result = save({ ...parsed.meta, name: skill.name, category: skill.category, content: parsed.body || content });
      return result.ok ? { ok: true, action, name: skill.name, slug: skill.slug, file: skill.file } : result;
    }
    const oldString = String(op.old_string || '');
    if (!oldString) return { ok: false, error: 'old_string wajib diisi for patch.' };
    const target = op.file_path ? safeSupportPath(skill, op.file_path) : skill.file;
    if (!fs.existsSync(target)) return { ok: false, error: `File skill not found: ${op.file_path || skill.file}` };
    const before = fs.readFileSync(target, 'utf8');
    if (!before.includes(oldString)) return { ok: false, error: 'old_string not found.' };
    const next = op.replace_all
      ? before.split(oldString).join(String(op.new_string || ''))
      : before.replace(oldString, String(op.new_string || ''));
    fs.writeFileSync(target, next, 'utf8');
    invalidateListCache();
    return { ok: true, action, name: skill.name, slug: skill.slug, file: target };
  }
  if (action === 'delete') return remove(name);
  if (action === 'write_file') {
    const target = safeSupportPath(skill, op.file_path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(op.file_content || ''), 'utf8');
    return { ok: true, action, name: skill.name, slug: skill.slug, file: target };
  }
  if (action === 'remove_file') {
    const target = safeSupportPath(skill, op.file_path);
    if (!fs.existsSync(target)) return { ok: false, error: `File not found: ${op.file_path}` };
    fs.unlinkSync(target);
    return { ok: true, action, name: skill.name, slug: skill.slug, file: target };
  }
  return { ok: false, error: `action unknown: ${action}. Use create, edit, patch, delete, write_file, or remove_file.` };
}

function manage(args = {}, ctx = {}) {
  const operations = Array.isArray(args.operations) ? args.operations : [args];
  const snapshots = [];
  const results = [];
  const scoped = { ...ctx, readSkills: ctx.readSkills || ctx.state?.loadedSkills, readFiles: ctx.readFiles || ctx.state?.readFiles };
  for (const op of operations) {
    const skill = find(op.name);
    snapshots.push({
      name: op.name,
      file: skill?.file || null,
      content: skill?.file ? fs.readFileSync(skill.file, 'utf8') : null,
    });
    try {
      results.push(manageOne(op, scoped));
    } catch (err) {
      results.push({ ok: false, error: err.message });
    }
  }
  const failedIndex = results.findIndex((result) => !result.ok);
  if (failedIndex !== -1) {
    for (let index = snapshots.length - 1; index >= 0; index -= 1) {
      const snapshot = snapshots[index];
      if (snapshot.content != null && snapshot.file) {
        fs.mkdirSync(path.dirname(snapshot.file), { recursive: true });
        fs.writeFileSync(snapshot.file, snapshot.content, 'utf8');
      } else if (snapshot.content == null) {
        const created = find(snapshot.name);
        if (created?.file) fs.rmSync(path.dirname(created.file), { recursive: true, force: true });
      }
    }
    invalidateListCache();
    return { ok: false, error: results[failedIndex].error, results, rolledBack: true };
  }
  return { ok: true, results };
}

function recordOutcome(key, outcome = 'view', note = '') {
  const skill = find(key);
  if (!skill || skill.legacy || !skill.file) return { ok: false, error: `skill not found: ${key}` };
  const raw = fs.readFileSync(skill.file, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const uses = (Number(meta.uses) || 0) + (outcome === 'view' ? 1 : 0);
  const successes = (Number(meta.successes) || 0) + (outcome === 'success' ? 1 : 0);
  const failures = (Number(meta.failures) || 0) + (outcome === 'failure' ? 1 : 0);
  const total = successes + failures;
  let nextBody = body;
  if (note) {
    const line = `- ${String(note).replace(/\s+/g, ' ').trim().slice(0, 500)}`;
    if (!nextBody.includes(line)) nextBody = `${nextBody}\n\n## Lessons\n${line}`;
  }
  const nextMeta = {
    ...meta,
    uses,
    successes,
    failures,
    quality: total ? Number((successes / total).toFixed(2)) : (meta.quality ?? 1),
    last_used: now(),
    updated: now(),
  };
  fs.writeFileSync(skill.file, formatFrontmatter(nextMeta) + nextBody + '\n', 'utf8');
  invalidateListCache();
  try {
    require('./skill_store').bump(skill.slug, outcome === 'view' ? 'view' : 'use');
  } catch {}
  return { ok: true, skill: readSkillFile(skill.file) };
}

function parseBundleFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    const parsed = JSON.parse(text);
    return {
      name: parsed.name || path.basename(file, '.json'),
      description: parsed.description || '',
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      file,
    };
  }
  const meta = { name: path.basename(file, path.extname(file)), description: '', skills: [] };
  let inSkills = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const key = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (key && !trimmed.startsWith('-')) {
      inSkills = key[1] === 'skills';
      if (key[1] === 'name') meta.name = parseValue(key[2]);
      if (key[1] === 'description') meta.description = parseValue(key[2]);
      continue;
    }
    if (inSkills && trimmed.startsWith('-')) meta.skills.push(trimmed.slice(1).trim().replace(/^["']|["']$/g, ''));
  }
  return { ...meta, file };
}

function bundles() {
  ensureDirs();
  const result = [];
  for (const file of fs.readdirSync(BUNDLE_DIR)) {
    if (!/\.(ya?ml|json)$/i.test(file)) continue;
    try {
      result.push(parseBundleFile(path.join(BUNDLE_DIR, file)));
    } catch {}
  }
  return result;
}

function bundle(name) {
  const key = String(name || '').toLowerCase();
  return bundles().find((item) => item.name.toLowerCase() === key || path.basename(item.file, path.extname(item.file)).toLowerCase() === key) || null;
}

function bundleSkills(name) {
  const item = bundle(name);
  if (!item) return { ok: false, error: `Bundle not found: ${name}` };
  const loaded = item.skills.map((skillName) => find(skillName)).filter(Boolean);
  return { ok: true, bundle: item, skills: loaded };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function hubCatalog() {
  const data = readJson(HUB_FILE, null);
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.entries) ? data.entries : [];
}

function hubList() {
  return hubCatalog();
}

function hubSearch(query) {
  const needle = String(query || '').toLowerCase().trim();
  return hubCatalog().filter((entry) => !needle || `${entry.name} ${entry.description} ${(entry.tags || []).join(' ')}`.toLowerCase().includes(needle));
}

async function install(input, ctx = {}) {
  const source = String(input || '').trim();
  if (!source) return { ok: false, error: 'A skill source is required (catalog id, URL, or path).' };
  const catalog = hubCatalog().find((entry) => entry.id === source || entry.name === source);
  const target = catalog?.url || catalog?.source || source;
  let content;
  let origin = target;
  if (/^https?:\/\//i.test(target)) {
    const page = await require('../tools/fetch_url').fetch(target);
    if (!page || !page.content) return { ok: false, error: `failed mengambil skill from ${target}` };
    content = page.content;
  } else {
    const file = path.isAbsolute(target) ? target : path.resolve(ROOT, target);
    if (!fs.existsSync(file)) return { ok: false, error: `File skill not found: ${target}` };
    content = fs.readFileSync(file, 'utf8');
    origin = file;
  }
  try {
    require('./skills_guard').assertSafe(content, { force: ctx.force === true });
  } catch (err) {
    return { ok: false, error: err.message, findings: err.findings || [] };
  }
  const parsed = parseFrontmatter(content);
  const name = String(parsed.meta.name || catalog?.name || path.basename(origin, path.extname(origin))).trim();
  const body = parsed.body || content;
  const result = save({
    name,
    description: parsed.meta.description || catalog?.description || '',
    tags: parsed.meta.tags || catalog?.tags || [],
    version: parsed.meta.version || '1.0.0',
    author: parsed.meta.author || catalog?.author || 'Skills Hub',
    content: body,
  });
  if (!result.ok) return result;
  if (ctx.onEvent) ctx.onEvent({ type: 'skill_installed', name, origin });
  return { ...result, origin };
}

function exportSkill(key) {
  const skill = find(key);
  if (!skill) return { ok: false, error: `skill not found: ${key}` };
  return { ok: true, name: skill.name, content: skill.content };
}

function observationStatus(item, index, steps) {
  const step = Array.isArray(steps) ? steps[index] : null;
  if (step?.status === 'failed') return 'failed';
  if (/^ERROR:/i.test(String(item?.result || ''))) return 'failed';
  return 'done';
}

function failureLines(observations, steps) {
  return (observations || [])
    .map((item, index) => ({ item, status: observationStatus(item, index, steps) }))
    .filter(({ status }) => status === 'failed')
    .map(({ item }) => `- \`${item.tool}\` failed: ${redactSecrets(String(item.result || 'no details')).replace(/\s+/g, ' ').slice(0, 350)}`);
}

function buildAutoBody({ title, observations, steps, project }) {
  const failures = failureLines(observations, steps);
  const procedure = (observations || []).map((item, index) => {
    const status = observationStatus(item, index, steps);
    const args = redactSecrets(JSON.stringify(item.args || {}));
    const result = redactSecrets(String(item.result || '')).replace(/\s+/g, ' ').slice(0, 350);
    return `${index + 1}. ${status === 'failed' ? 'FAILED' : 'OK'} \`${item.tool}\` ${args.slice(0, 300)}\n   result: ${result || '(empty)'}`;
  }).join('\n');
  return `# ${title}

Use when the user asks for a task similar to: **${title}**. Load this skill before acting.

## When to Use
- The task contains the same pattern, files, commands, or goal as: ${title}
- This workflow needs more than one tool or real verification

## Procedure
${procedure || '(no observations yet)'}

## Verification
- Check tool results before answering.
- Do not invent results that are not in the observations.
- If a tool fails, read the error and try another argument or approach.
- Make sure the final output is verified, not just a plan.

## Pitfalls
${failures.length ? failures.join('\n') : '- No failures recorded in this run.'}

## Notes
Created automatically by Exelyn Babu from a successful task${project?.name ? ` in project ${project.name}` : ''}. Update this skill with \`skill_manage(action='patch')\` when you find new steps, commands, or pitfalls.
`;
}

function autoCreate({ input, output, observations, steps, project, enabled = true } = {}) {
  if (!enabled) return { created: false, reason: 'disabled' };
  if (!Array.isArray(observations) || observations.length < 2) return { created: false, reason: 'needs at least 2 tool calls' };
  if (!output || String(output).trim().length < 40) return { created: false, reason: 'output terlalu pendek' };
  const title = redactSecrets(String(input || '')).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (title.length < 8) return { created: false, reason: 'task terlalu pendek' };
  const name = `task-${slugify(title).slice(0, 48)}`;
  const existing = exact(name);
  const failures = failureLines(observations, steps);
  if (existing) {
    const missing = failures.filter((line) => !existing.body.includes(line));
    if (!missing.length) {
      const outcome = recordOutcome(existing.slug, 'success');
      return { created: false, existing: true, updated: false, name: existing.name, slug: existing.slug, quality: outcome.skill?.quality };
    }
    const successes = existing.successes + 1;
    const failureCount = existing.failures + missing.length;
    const addition = `\n\n## Pitfalls (learned ${new Date().toISOString().slice(0, 10)})\n${missing.join('\n')}`;
    const result = save({
      name: existing.name,
      description: existing.description,
      tags: existing.tags,
      version: bumpVersion(existing.version),
      author: existing.author || 'Exelyn Babu',
      trigger: existing.trigger,
      createdBy: 'agent',
      auto: true,
      quality: Number((successes / (successes + failureCount)).toFixed(2)),
      uses: existing.uses,
      successes,
      failures: failureCount,
      content: `${existing.body}${addition}`,
    });
    if (result.ok) {
      try { require('./skill_store').setProvenance(result.skill.slug, 'agent'); } catch {}
    }
    return result.ok
      ? { created: false, updated: true, existing: true, name: result.skill.name, slug: result.skill.slug, file: result.skill.file }
      : { created: false, error: result.error };
  }
  const body = buildAutoBody({ title, observations, steps, project });
  const result = save({
    name,
    description: `Use when: ${title}.`,
    tags: ['auto', 'procedural', project?.id || 'default'],
    trigger: title,
    author: 'Exelyn Babu',
    createdBy: 'agent',
    auto: true,
    quality: failures.length ? Number((1 / (1 + failures.length)).toFixed(2)) : 1,
    successes: 1,
    failures: failures.length,
    content: body,
  });
  if (result.ok) {
    try { require('./skill_store').setProvenance(result.skill.slug, 'agent'); } catch {}
  }
  return result.ok
    ? { created: true, name: result.skill.name, slug: result.skill.slug, file: result.skill.file }
    : { created: false, error: result.error };
}
function stats() {
  const items = list();
  return {
    installed: items.filter((item) => !item.legacy).length,
    legacy: items.filter((item) => item.legacy).length,
    bundles: bundles().length,
    hub: hubCatalog().length,
    auto: items.filter((item) => item.auto).length,
    uses: items.reduce((sum, item) => sum + (item.uses || 0), 0),
    successes: items.reduce((sum, item) => sum + (item.successes || 0), 0),
    failures: items.reduce((sum, item) => sum + (item.failures || 0), 0),
  };
}

module.exports = {
  ROOT,
  DIR,
  HUB_FILE,
  BUNDLE_DIR,
  CATALOG_DIR,
  registerRoot,
  unregisterRoot,
  invalidateListCache,
  slugify,
  parseFrontmatter,
  formatFrontmatter,
  list,
  find,
  save,
  remove,
  search,
  indexText,
  recommend,
  recommendText,
  bm25Rank,
  warm,
  visible,
  promptVisible,
  triggered,
  triggeredByPaths,
  pathTriggeredBlock,
  pathMatches,
  globToRegex,
  promptBlock,
  triggeredBlock,
  locationFooter,
  tokenMatches,
  manage,
  recordOutcome,
  bundles,
  bundle,
  bundleSkills,
  hubCatalog,
  hubList,
  hubSearch,
  install,
  exportSkill,
  autoCreate,
  stats,
};
