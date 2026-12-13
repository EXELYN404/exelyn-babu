'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const skills = require('./skills');

const USAGE_FILE = path.join(skills.DIR, '.usage.json');
const LEDGER_FILE = path.join(skills.DIR, '.curator_ledger.jsonl');
const BACKUP_DIR = path.join(skills.DIR, '.curator_backups');
const ARCHIVE_DIR = path.join(skills.DIR, '.archive');
const PENDING_DIR = path.join(skills.DIR, '.pending');
const LOCK_FILE = path.join(skills.DIR, '.locks');

function now() {
  return new Date().toISOString();
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

let usageCache = null;
let usageCacheAt = 0;
const USAGE_CACHE_MS = Math.max(250, Number(process.env.EXELYN_SKILL_USAGE_CACHE_MS) || 2000);

function usage() {
  if (usageCache && Date.now() - usageCacheAt < USAGE_CACHE_MS) return usageCache;
  const data = readJson(USAGE_FILE, {});
  usageCache = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  usageCacheAt = Date.now();
  return usageCache;
}

function saveUsage(data) {
  writeJson(USAGE_FILE, data);
  usageCache = data;
  usageCacheAt = Date.now();
}

function entry(slug) {
  return usage()[slug] || null;
}

function update(slug, patch = {}) {
  const data = usage();
  data[slug] = { ...(data[slug] || {}), ...patch };
  saveUsage(data);
  return data[slug];
}

function ensure(skill, actor = 'user') {
  if (!skill || skill.legacy) return null;
  const current = entry(skill.slug) || {};
  const relative = path.relative(skills.DIR, path.dirname(skill.file)).replace(/\\/g, '/');
  return update(skill.slug, {
    path: relative,
    created_at: current.created_at || now(),
    created_by: current.created_by || actor,
    state: current.state || 'active',
    pinned: current.pinned === true,
    locked: current.locked === true,
    use_count: Number(current.use_count) || 0,
    view_count: Number(current.view_count) || 0,
    patch_count: Number(current.patch_count) || 0,
    last_used_at: current.last_used_at || null,
    last_viewed_at: current.last_viewed_at || null,
    last_patched_at: current.last_patched_at || null,
    archived_at: current.archived_at || null,
  });
}

function bump(key, event = 'view') {
  const skill = skills.find(key);
  if (!skill || skill.legacy) return null;
  ensure(skill);
  const current = entry(skill.slug) || {};
  const patch = { last_used_at: now() };
  if (event === 'view') {
    patch.view_count = (Number(current.view_count) || 0) + 1;
    patch.last_viewed_at = patch.last_used_at;
  } else if (event === 'use') {
    patch.use_count = (Number(current.use_count) || 0) + 1;
  } else if (event === 'patch') {
    patch.patch_count = (Number(current.patch_count) || 0) + 1;
    patch.last_patched_at = patch.last_used_at;
  }
  return update(skill.slug, patch);
}

function setProvenance(key, actor) {
  const skill = skills.find(key);
  if (!skill || skill.legacy) return null;
  ensure(skill, actor);
  return update(skill.slug, { created_by: String(actor || 'user') });
}

function setFlag(key, flag, value) {
  const skill = skills.find(key);
  if (!skill || skill.legacy) return { ok: false, error: `Skill tidak ditemukan: ${key}` };
  ensure(skill);
  const allowed = ['pinned', 'locked', 'state'];
  if (!allowed.includes(flag)) return { ok: false, error: `Flag tidak dikenal: ${flag}` };
  return { ok: true, skill: skill.name, entry: update(skill.slug, { [flag]: value }) };
}

function lock(key) { return setFlag(key, 'locked', true); }
function unlock(key) { return setFlag(key, 'locked', false); }

function isLocked(key) {
  const skill = skills.find(key);
  if (!skill || skill.legacy) return false;
  const item = entry(skill.slug);
  return Boolean(item && item.locked);
}

function isLockedPath(target) {
  const absolute = path.resolve(String(target || ''));
  for (const skill of skills.list()) {
    if (skill.legacy) continue;
    const item = entry(skill.slug);
    if (!item || !item.locked) continue;
    const dir = path.dirname(skill.file);
    if (absolute === dir || absolute.startsWith(`${dir}${path.sep}`)) return skill;
  }
  return null;
}

function lockedDirs() {
  const dirs = [];
  for (const skill of skills.list()) {
    if (skill.legacy) continue;
    const item = entry(skill.slug);
    if (item && item.locked) dirs.push(path.dirname(skill.file));
  }
  return dirs;
}

function ledger(limit = 50) {
  try {
    return fs.readFileSync(LEDGER_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function appendLedger(item) {
  const entry = { id: `ledger-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), ...item };
  try {
    fs.mkdirSync(skills.DIR, { recursive: true });
    fs.appendFileSync(LEDGER_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {}
  return entry.id;
}

function backupRoot(id) {
  return path.join(BACKUP_DIR, 'entries', id);
}

function captureEntry(skill, existed = true) {
  const id = `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const dir = backupRoot(id);
  const relative = skill && skill.file ? path.relative(skills.DIR, path.dirname(skill.file)).replace(/\\/g, '/') : '';
  try {
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'manifest.json'), { id, skill: skill?.slug || '', path: relative, existed });
    if (existed && skill && skill.file) fs.cpSync(path.dirname(skill.file), path.join(dir, 'content'), { recursive: true });
    return id;
  } catch {
    return null;
  }
}

function rollbackEntry(id) {
  const dir = backupRoot(id);
  const meta = readJson(path.join(dir, 'manifest.json'), null);
  if (!meta || !meta.path) return { ok: false, error: 'Backup entry tidak ditemukan.' };
  const target = path.join(skills.DIR, ...String(meta.path).split('/').filter(Boolean));
  try {
    fs.rmSync(target, { recursive: true, force: true });
    if (meta.existed) fs.cpSync(path.join(dir, 'content'), target, { recursive: true });
    skills.invalidateListCache();
    appendLedger({ actor: 'user', action: 'rollback_entry', skill: meta.skill || '*', before: [], after: [], evidence: { backup: id } });
    return { ok: true, id, skill: meta.skill, path: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function hashFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function manifestFor(skill) {
  if (!skill || !skill.file) return [];
  const dir = path.dirname(skill.file);
  const out = [];
  function walk(current) {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const item of entries) {
      const full = path.join(current, item.name);
      if (item.isDirectory()) walk(full);
      else out.push({ path: path.relative(dir, full).replace(/\\/g, '/'), sha256: hashFile(full) });
    }
  }
  walk(dir);
  return out;
}

function archive(key, reason = 'manual') {
  const skill = skills.find(key);
  if (!skill || skill.legacy) return { ok: false, error: `Skill tidak ditemukan: ${key}` };
  const before = manifestFor(skill);
  const source = path.dirname(skill.file);
  const target = path.join(ARCHIVE_DIR, skill.slug);
  try {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(source, target);
    update(skill.slug, { state: 'archived', archived_at: now(), archived_path: path.relative(skills.DIR, source).replace(/\\/g, '/') });
    skills.invalidateListCache();
    appendLedger({ actor: 'user', action: 'archive', skill: skill.slug, before, after: [], evidence: { reason } });
    return { ok: true, archived: skill.name, slug: skill.slug, path: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function listArchived() {
  try {
    return fs.readdirSync(ARCHIVE_DIR, { withFileTypes: true })
      .filter((item) => item.isDirectory())
      .map((item) => item.name)
      .sort();
  } catch {
    return [];
  }
}

function restore(key) {
  const slug = skills.slugify(key);
  const source = path.join(ARCHIVE_DIR, slug);
  if (!fs.existsSync(source)) return { ok: false, error: `Skill arsip tidak ditemukan: ${key}` };
  const item = entry(slug);
  const relative = item && item.path ? item.path : slug;
  const target = path.join(skills.DIR, ...relative.split('/').filter(Boolean));
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(source, target);
    update(slug, { state: 'active', archived_at: null, archived_path: null, path: relative });
    skills.invalidateListCache();
    appendLedger({ actor: 'user', action: 'restore', skill: slug, before: [], after: [], evidence: {} });
    return { ok: true, restored: slug, path: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function snapshot(reason = 'manual') {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(BACKUP_DIR, stamp);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'skills.tar.gz');
    execFileSync('tar', [
      '-czf', file,
      '-C', skills.DIR,
      '--exclude=.curator_backups',
      '--exclude=.pending',
      '--exclude=.archive',
      '--exclude=.usage.json',
      '--exclude=.curator_ledger.jsonl',
      '--exclude=.locks',
      '.',
    ], { stdio: 'ignore' });
    writeJson(path.join(dir, 'manifest.json'), { reason, createdAt: now(), file });
    return { ok: true, id: stamp, file };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function listSnapshots() {
  try {
    return fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
      .filter((item) => item.isDirectory())
      .map((item) => {
        const manifest = readJson(path.join(BACKUP_DIR, item.name, 'manifest.json'), {});
        return { id: item.name, ...manifest };
      })
      .sort((a, b) => String(b.id).localeCompare(String(a.id)));
  } catch {
    return [];
  }
}

function rollback(id) {
  const snapshots = listSnapshots();
  const target = id ? snapshots.find((item) => item.id === id) : snapshots[0];
  if (!target || !fs.existsSync(target.file)) return { ok: false, error: 'Snapshot tidak ditemukan.' };
  try {
    execFileSync('tar', ['-xzf', target.file, '-C', skills.DIR], { stdio: 'ignore' });
    skills.invalidateListCache();
    appendLedger({ actor: 'user', action: 'rollback', skill: '*', before: [], after: [], evidence: { snapshot: target.id } });
    return { ok: true, id: target.id, file: target.file };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function stage(op, payload) {
  fs.mkdirSync(PENDING_DIR, { recursive: true });
  const id = `pending-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const file = path.join(PENDING_DIR, `${id}.json`);
  writeJson(file, { id, createdAt: now(), op, payload });
  return { ok: true, id, file };
}

function listPending() {
  try {
    return fs.readdirSync(PENDING_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readJson(path.join(PENDING_DIR, name), null))
      .filter(Boolean)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  } catch {
    return [];
  }
}

function dropPending(id) {
  const file = path.join(PENDING_DIR, `${id}.json`);
  try { fs.unlinkSync(file); return true; } catch { return false; }
}

function lockPath(skill) {
  if (!skill || skill.legacy) return null;
  return path.dirname(skill.file);
}

function save(args = {}, ctx = {}) {
  const actor = ctx.actor || args.createdBy || 'user';
  const existing = skills.find(args.name || args.slug);
  const backup = existing ? captureEntry(existing, true) : null;
  const result = skills.save({ ...args, createdBy: actor });
  if (result.ok) {
    ensure(result.skill, actor);
    appendLedger({ actor, action: 'save', skill: result.skill.slug, before: [], after: manifestFor(result.skill), evidence: { source: 'skill_save', backup: backup || captureEntry(result.skill, false) } });
  }
  return result;
}

function manage(args = {}, ctx = {}) {
  const operations = Array.isArray(args.operations) ? args.operations : [args];
  const actor = ctx.actor || 'agent';
  const readSkills = ctx.readSkills || ctx.state?.loadedSkills || (actor === 'agent' ? new Set() : undefined);
  const backups = operations.map((op) => {
    const skill = skills.find(op.name);
    return skill ? captureEntry(skill, true) : null;
  });
  for (let index = 0; index < operations.length; index += 1) {
    const op = operations[index];
    const action = String(op.action || '').toLowerCase();
    const skill = skills.find(op.name);
    if (skill && isLocked(skill.slug)) {
      return { ok: false, error: `Skill ${skill.name} terkunci.` };
    }
    if (skill && ['patch', 'edit'].includes(action) && !ctx.forceSkillWrite) {
      if (readSkills && !readSkills.has(skill.slug)) {
        return { ok: false, error: `Read-before-write: panggil skill_view(${skill.slug}) sebelum ${action}.` };
      }
    }
    if (action === 'delete' && !ctx.allowDelete) {
      const archived = archive(op.name, 'agent-delete');
      if (!archived.ok) return archived;
      appendLedger({ actor, action: 'archive', skill: archived.slug || op.name, before: [], after: [], evidence: { source: 'skill_manage', backup: backups[index] } });
      return { ok: true, results: [{ ok: true, action: 'delete', name: op.name, archived: true }] };
    }
  }
  const result = skills.manage(args, { ...ctx, readSkills });
  if (result.ok) {
    for (let index = 0; index < operations.length; index += 1) {
      const op = operations[index];
      const skill = skills.find(op.name);
      if (!skill) continue;
      if (String(op.action || '').toLowerCase() === 'create') setProvenance(skill.slug, actor);
      bump(skill.slug, 'patch');
      const backup = backups[index] || captureEntry(skill, false);
      appendLedger({ actor, action: String(op.action || '').toLowerCase(), skill: skill.slug, before: [], after: manifestFor(skill), evidence: { source: 'skill_manage', backup } });
    }
  }
  return result;
}

module.exports = {
  USAGE_FILE,
  LEDGER_FILE,
  BACKUP_DIR,
  ARCHIVE_DIR,
  PENDING_DIR,
  LOCK_FILE,
  usage,
  entry,
  ensure,
  bump,
  setProvenance,
  setFlag,
  lock,
  unlock,
  isLocked,
  isLockedPath,
  lockedDirs,
  ledger,
  appendLedger,
  manifestFor,
  archive,
  listArchived,
  restore,
  snapshot,
  listSnapshots,
  rollback,
  rollbackEntry,
  captureEntry,
  stage,
  listPending,
  dropPending,
  lockPath,
  save,
  manage,
};
