'use strict';

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'skills');
const HUB_FILE = path.join(DIR, 'hub.json');
const BUNDLE_DIR = path.join(DIR, 'bundles');
const LEGACY_FILE = path.join(ROOT, 'memory', 'skills.json');
const CATALOG_DIR = path.join(DIR, 'catalog');
const ALLOWED_SUBDIRS = new Set(['references', 'templates', 'scripts', 'assets']);
const MAX_SKILL_CONTENT = 100000;

// Reading every SKILL.md on each prompt build is the dominant CPU cost of a
// turn. Cache the parsed index and invalidate it on writes or directory
// changes so the agent never works from a stale skill list.
let listCache = null;
let recommendCache = new Map();
let indexCache = new Map();
let listCacheFingerprint = null;
let listFingerprintAt = 0;
const LIST_FINGERPRINT_TTL = Math.max(500, Number(process.env.EXELYN_SKILL_SCAN_TTL_MS) || 2000);

function invalidateListCache() {
  listCache = null;
  recommendCache = new Map();
  indexCache = new Map();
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

function listFingerprint() {
  const parts = [statMtime(DIR), statMtime(HUB_FILE), statMtime(LEGACY_FILE)];
  try {
    for (const entry of fs.readdirSync(DIR, { withFileTypes: true })) {
      if (entry.isDirectory()) parts.push(`${entry.name}:${statMtime(path.join(DIR, entry.name))}`);
    }
  } catch {}
  return parts.join('|');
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
    return value
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  return value.replace(/^["']|["']$/g, '');
}

function parseFrontmatter(text) {
  const source = String(text || '');
  if (!source.startsWith('---')) return { meta: {}, body: source.trim() };
  const end = source.indexOf('\n---', 3);
  if (end === -1) return { meta: {}, body: source.trim() };
  const header = source.slice(3, end).trim();
  const body = source.slice(end + 4).replace(/^\n+/, '').trim();
  const meta = {};
  const lines = header.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (['>', '>-', '>+', '|', '|-', '|+'].includes(value)) {
      const folded = value.startsWith('>');
      const collected = [];
      while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) {
        index += 1;
        collected.push(lines[index].trim());
      }
      value = folded ? collected.join(' ') : collected.join('\n');
    }
    meta[key] = parseValue(value);
  }
  return { meta, body };
}

function formatFrontmatter(meta) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(meta)) {
    if (value == null || value === '') continue;
    lines.push(`${key}: ${Array.isArray(value) ? `[${value.join(', ')}]` : value}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

function readSkillFile(file) {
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
    const category = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    return {
      name,
      slug: slugify(meta.slug || name),
      category,
      pack,
      source: String(meta.source || ''),
      license: String(meta.license || ''),
      description: String(meta.description || body.split('\n').find(Boolean) || '').slice(0, 500),
      tags: Array.isArray(meta.tags) ? meta.tags : String(meta.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
      version: meta.version || '1.0.0',
      author: meta.author || '',
      created: meta.created || '',
      updated: meta.updated || '',
      trigger: meta.trigger || '',
      uses: Number(meta.uses) || 0,
      successes: Number(meta.successes) || 0,
      failures: Number(meta.failures) || 0,
      quality: meta.quality == null || meta.quality === '' ? null : Number(meta.quality),
      lastUsed: meta.last_used || '',
      createdBy: String(meta.created_by || ''),
      auto: String(meta.auto || '').toLowerCase() === 'true',
      body,
      content,
      file,
      legacy: false,
      searchText: `${name} ${meta.description || ''} ${parts.join(' ')} ${meta.tags || ''}`.toLowerCase(),
    };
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
  const fingerprint = listFingerprint();
  if (listCache && listCacheFingerprint === fingerprint) {
    listFingerprintAt = Date.now();
    return listCache.slice();
  }
  const items = [];
  const seen = new Set();
  for (const item of installedFiles().map(readSkillFile).filter(Boolean)) {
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
  if (body.length > MAX_SKILL_CONTENT) return { ok: false, error: `Skill terlalu besar (${body.length} > ${MAX_SKILL_CONTENT}).` };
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
    description: String(args.description || onDisk?.description || body.split('\n').find(Boolean) || '').slice(0, 500),
    tags,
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
  if (!skill) return { ok: false, error: `Skill tidak ditemukan: ${key}` };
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
    `${skill.name} ${skill.description} ${skill.tags.join(' ')} ${skill.body}`.toLowerCase().includes(needle)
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

function indexText(limit = 30) {
  const key = String(limit);
  const hit = indexCache.get(key);
  if (hit && Date.now() - hit.at < 30000) return hit.value;
  const items = list();
  if (!items.length) return '(belum ada skill)';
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

function terms(query) {
  return String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length >= 3);
}

function recommend(query, limit = 8) {
  const cacheKey = `${limit}\n${String(query || '').slice(0, 500)}`;
  const hit = recommendCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 30000) return hit.value.slice();
  const words = [...new Set(terms(query))];
  const items = list();
  if (!words.length) {
    return items
      .slice()
      .sort((a, b) => (b.quality || 0) - (a.quality || 0) || b.uses - a.uses || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
  const value = items
    .map((skill) => {
      const name = skill.name.toLowerCase();
      const desc = skill.description.toLowerCase();
      const tags = skill.tags.join(' ').toLowerCase();
      const body = skill.body.toLowerCase();
      let score = 0;
      for (const word of words) {
        if (name.includes(word)) score += 8;
        if (desc.includes(word)) score += 5;
        if (tags.includes(word)) score += 3;
        if (body.includes(word)) score += 1;
      }
      if (score > 0) score += (skill.quality ?? 0.5) * 3 + Math.min(3, Math.log10(skill.uses + 1));
      return { skill, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, limit)
    .map((item) => item.skill);
  recommendCache.set(cacheKey, { at: Date.now(), value });
  if (recommendCache.size > 80) recommendCache.delete(recommendCache.keys().next().value);
  return value.slice();
}

function recommendText(query, limit = 8) {
  const items = recommend(query, limit);
  if (!items.length) return '(tidak ada skill yang cocok)';
  return items.map((skill) => `- ${skill.slug}: ${skill.description || skill.name}`).join('\n');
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
    throw new Error('file_path tidak valid.');
  }
  if (!ALLOWED_SUBDIRS.has(parts[0])) {
    throw new Error('file_path harus di dalam references/, templates/, scripts/, atau assets/.');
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
    return { ok: false, error: `Skill ${existing.name} terkunci. Buka lock lewat /curator unlock ${existing.slug}.` };
  }
  if (existing && ['patch', 'edit'].includes(action) && ctx.readSkills && !ctx.readSkills.has(existing.slug) && !ctx.forceSkillWrite) {
    return { ok: false, error: `Read-before-write: panggil skill_view(${existing.slug}) sebelum ${action}.` };
  }
  if (action === 'create' || action === 'edit') {
    const content = String(op.content || '').trim();
    if (!content) return { ok: false, error: 'content wajib diisi.' };
    const parsed = parseFrontmatter(content);
    const finalName = String(parsed.meta.name || name).trim();
    if (action === 'edit' && !find(name)) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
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
  if (!skill) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
  if (action === 'patch') {
    const content = String(op.content || '').trim();
    if (content) {
      const parsed = parseFrontmatter(content);
      const result = save({ ...parsed.meta, name: skill.name, category: skill.category, content: parsed.body || content });
      return result.ok ? { ok: true, action, name: skill.name, slug: skill.slug, file: skill.file } : result;
    }
    const oldString = String(op.old_string || '');
    if (!oldString) return { ok: false, error: 'old_string wajib diisi untuk patch.' };
    const target = op.file_path ? safeSupportPath(skill, op.file_path) : skill.file;
    if (!fs.existsSync(target)) return { ok: false, error: `File skill tidak ditemukan: ${op.file_path || skill.file}` };
    const before = fs.readFileSync(target, 'utf8');
    if (!before.includes(oldString)) return { ok: false, error: 'old_string tidak ditemukan.' };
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
    if (!fs.existsSync(target)) return { ok: false, error: `File tidak ditemukan: ${op.file_path}` };
    fs.unlinkSync(target);
    return { ok: true, action, name: skill.name, slug: skill.slug, file: target };
  }
  return { ok: false, error: `Action tidak dikenal: ${action}. Gunakan create, edit, patch, delete, write_file, remove_file.` };
}

function manage(args = {}, ctx = {}) {
  const operations = Array.isArray(args.operations) ? args.operations : [args];
  const snapshots = [];
  const results = [];
  const scoped = { ...ctx, readSkills: ctx.readSkills || ctx.state?.loadedSkills };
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
  if (!skill || skill.legacy || !skill.file) return { ok: false, error: `Skill tidak ditemukan: ${key}` };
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
  if (!item) return { ok: false, error: `Bundle tidak ditemukan: ${name}` };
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
  if (!source) return { ok: false, error: 'Sumber skill wajib diisi (id katalog, URL, atau path).' };
  const catalog = hubCatalog().find((entry) => entry.id === source || entry.name === source);
  const target = catalog?.url || catalog?.source || source;
  let content;
  let origin = target;
  if (/^https?:\/\//i.test(target)) {
    const page = await require('../tools/fetch_url').fetch(target);
    if (!page || !page.content) return { ok: false, error: `Gagal mengambil skill dari ${target}` };
    content = page.content;
  } else {
    const file = path.isAbsolute(target) ? target : path.resolve(ROOT, target);
    if (!fs.existsSync(file)) return { ok: false, error: `File skill tidak ditemukan: ${target}` };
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
  if (!skill) return { ok: false, error: `Skill tidak ditemukan: ${key}` };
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
    .map(({ item }) => `- \`${item.tool}\` gagal: ${redactSecrets(String(item.result || 'tanpa detail')).replace(/\s+/g, ' ').slice(0, 350)}`);
}

function buildAutoBody({ title, observations, steps, project }) {
  const failures = failureLines(observations, steps);
  const procedure = (observations || []).map((item, index) => {
    const status = observationStatus(item, index, steps);
    const args = redactSecrets(JSON.stringify(item.args || {}));
    const result = redactSecrets(String(item.result || '')).replace(/\s+/g, ' ').slice(0, 350);
    return `${index + 1}. ${status === 'failed' ? 'GAGAL' : 'OK'} \`${item.tool}\` ${args.slice(0, 300)}\n   Hasil: ${result || '(kosong)'}`;
  }).join('\n');
  return `# ${title}

Use when the user asks for a task similar to: **${title}**. Load this skill before acting.

## When to Use
- Task mengandung pola, file, command, atau tujuan yang sama dengan: ${title}
- Workflow ini butuh lebih dari satu tool atau verifikasi nyata

## Procedure
${procedure || '(belum ada observasi)'}

## Verification
- Cek hasil tool sebelum menjawab.
- Jangan mengarang hasil yang tidak ada di observasi.
- Kalau tool gagal, baca error dan coba argumen atau pendekatan lain.
- Pastikan output akhir sudah diverifikasi, bukan hanya rencana.

## Pitfalls
${failures.length ? failures.join('\n') : '- Tidak ada kegagalan tercatat pada run ini.'}

## Notes
Dibuat otomatis oleh Exelyn Babu dari task yang berhasil${project?.name ? ` di project ${project.name}` : ''}. Perbarui skill ini dengan \`skill_manage(action='patch')\` saat menemukan langkah, command, atau pitfall baru.
`;
}

function autoCreate({ input, output, observations, steps, project, enabled = true } = {}) {
  if (!enabled) return { created: false, reason: 'disabled' };
  if (!Array.isArray(observations) || observations.length < 2) return { created: false, reason: 'butuh minimal 2 tool call' };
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
