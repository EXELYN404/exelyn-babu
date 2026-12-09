'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'memory', 'projects.json');
const DEFAULT_ID = 'default';

function now() {
  return new Date().toISOString();
}

function slugify(value) {
  const slug = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || `project-${Date.now().toString(36)}`;
}

function readStore() {
  try {
    if (!fs.existsSync(FILE)) return { active: null, projects: [] };
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      active: raw.active || null,
      projects: Array.isArray(raw.projects) ? raw.projects : [],
    };
  } catch {
    return { active: null, projects: [] };
  }
}

function writeStore(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ active: store.active, projects: store.projects }, null, 2));
}

function defaultRoot() {
  return path.resolve(process.env.EXELYN_WORKSPACE || process.cwd());
}

function normalizeFolder(folder, fallbackName = 'root') {
  if (typeof folder === 'string') {
    return { name: fallbackName, path: path.resolve(folder) };
  }
  const name = String(folder?.name || fallbackName).trim() || fallbackName;
  return { name, path: path.resolve(String(folder?.path || '.')) };
}

function ensureDefault() {
  const store = readStore();
  if (!store.projects.length) {
    const project = {
      id: DEFAULT_ID,
      name: 'Default',
      description: 'Workspace utama Exelyn Babu',
      folders: [{ name: 'root', path: defaultRoot() }],
      createdAt: now(),
      updatedAt: now(),
    };
    store.projects.push(project);
    store.active = project.id;
    writeStore(store);
  }
  if (!store.active || !store.projects.some((project) => project.id === store.active)) {
    store.active = store.projects[0].id;
    writeStore(store);
  }
  return store;
}

function list() {
  return ensureDefault().projects.slice();
}

function get(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const store = ensureDefault();
  return store.projects.find((project) => project.id === key) || null;
}

function active() {
  const store = ensureDefault();
  return store.projects.find((project) => project.id === store.active) || store.projects[0] || null;
}

function primary(project = active()) {
  return project?.folders?.[0]?.path || defaultRoot();
}

function use(id) {
  const project = get(id);
  if (!project) return { ok: false, error: `Project tidak ditemukan: ${id}` };
  const store = readStore();
  store.active = project.id;
  writeStore(store);
  return { ok: true, project };
}

function create(args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { ok: false, error: 'Nama project wajib diisi.' };
  const store = ensureDefault();
  let id = slugify(args.id || name);
  let suffix = 2;
  while (store.projects.some((project) => project.id === id)) {
    id = `${slugify(name)}-${suffix++}`;
  }
  const folders = Array.isArray(args.folders) && args.folders.length
    ? args.folders.map((folder, index) => normalizeFolder(folder, index === 0 ? 'root' : `folder-${index + 1}`))
    : [{ name: 'root', path: path.resolve(String(args.path || defaultRoot())) }];
  const project = {
    id,
    name,
    description: String(args.description || '').trim(),
    folders,
    createdAt: now(),
    updatedAt: now(),
  };
  store.projects.push(project);
  if (!store.active || args.activate !== false) store.active = id;
  writeStore(store);
  return { ok: true, project };
}

function addFolder(projectId, name, folderPath) {
  const store = ensureDefault();
  const project = store.projects.find((item) => item.id === (projectId || store.active));
  if (!project) return { ok: false, error: `Project tidak ditemukan: ${projectId}` };
  const folderName = String(name || '').trim();
  if (!folderName) return { ok: false, error: 'Nama folder wajib diisi.' };
  if (project.folders.some((folder) => folder.name === folderName)) {
    return { ok: false, error: `Folder "${folderName}" sudah ada di project ini.` };
  }
  const folder = normalizeFolder({ name: folderName, path: folderPath });
  project.folders.push(folder);
  project.updatedAt = now();
  writeStore(store);
  return { ok: true, project, folder };
}

function removeFolder(projectId, name) {
  const store = ensureDefault();
  const project = store.projects.find((item) => item.id === (projectId || store.active));
  if (!project) return { ok: false, error: `Project tidak ditemukan: ${projectId}` };
  if (project.folders.length <= 1) return { ok: false, error: 'Project harus punya minimal satu folder.' };
  const before = project.folders.length;
  project.folders = project.folders.filter((folder) => folder.name !== String(name || '').trim());
  if (project.folders.length === before) return { ok: false, error: `Folder tidak ditemukan: ${name}` };
  project.updatedAt = now();
  writeStore(store);
  return { ok: true, project };
}

function update(id, updates = {}) {
  const store = ensureDefault();
  const project = store.projects.find((item) => item.id === id);
  if (!project) return { ok: false, error: `Project tidak ditemukan: ${id}` };
  if (updates.name) project.name = String(updates.name).trim();
  if (updates.description != null) project.description = String(updates.description).trim();
  project.updatedAt = now();
  writeStore(store);
  return { ok: true, project };
}

function remove(id) {
  const store = ensureDefault();
  const project = store.projects.find((item) => item.id === id);
  if (!project) return { ok: false, error: `Project tidak ditemukan: ${id}` };
  if (store.projects.length <= 1) return { ok: false, error: 'Tidak bisa menghapus project terakhir.' };
  store.projects = store.projects.filter((item) => item.id !== id);
  if (store.active === id) store.active = store.projects[0].id;
  writeStore(store);
  return { ok: true, project, active: store.active };
}

function findFolder(project, name) {
  if (!project) return null;
  return project.folders.find((folder) => folder.name === name) || null;
}

function resolvePath(input, project = active()) {
  const root = primary(project);
  const raw = String(input || '.').trim() || '.';
  let target;
  if (raw.startsWith('@')) {
    const match = raw.match(/^@([^/]+)(?:\/(.*))?$/);
    if (!match) throw new Error(`Path project tidak valid: ${raw}`);
    const folder = findFolder(project, match[1]);
    if (!folder) throw new Error(`Folder project tidak ditemukan: @${match[1]}`);
    target = path.resolve(folder.path, match[2] || '.');
    if (target !== folder.path && !target.startsWith(folder.path + path.sep)) {
      throw new Error(`Path keluar dari folder project: ${raw}`);
    }
    return target;
  }
  if (path.isAbsolute(raw)) {
    const allowed = (project?.folders || []).some((folder) => raw === folder.path || raw.startsWith(folder.path + path.sep));
    if (!allowed) throw new Error(`Path di luar project: ${raw}`);
    return path.resolve(raw);
  }
  target = path.resolve(root, raw);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`Path di luar workspace: ${raw}`);
  }
  return target;
}

function displayPath(file, project = active()) {
  const absolute = path.resolve(file);
  for (const folder of project?.folders || []) {
    if (absolute === folder.path) return '@' + folder.name;
    if (absolute.startsWith(folder.path + path.sep)) {
      return `@${folder.name}/${path.relative(folder.path, absolute)}`;
    }
  }
  return absolute;
}

function summary(project = active()) {
  if (!project) return null;
  return {
    id: project.id,
    name: project.name,
    description: project.description || '',
    folders: project.folders.map((folder) => ({ ...folder })),
    primary: primary(project),
    active: true,
  };
}

module.exports = {
  ROOT,
  FILE,
  DEFAULT_ID,
  slugify,
  list,
  get,
  active,
  use,
  create,
  update,
  remove,
  addFolder,
  removeFolder,
  resolvePath,
  displayPath,
  primary,
  summary,
  ensureDefault,
};
