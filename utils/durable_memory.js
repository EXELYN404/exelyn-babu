'use strict';

const fs = require('fs');
const path = require('path');
const provenance = require('./memory_provenance');

const ROOT = path.resolve(__dirname, '..');
const MEMORY_DIR = process.env.EXELYN_MEMORY_DIR
  ? path.resolve(process.env.EXELYN_MEMORY_DIR)
  : path.join(ROOT, 'memory');

const TARGETS = {
  memory: { file: path.join(MEMORY_DIR, 'MEMORY.md'), limit: 4000, title: 'MEMORY', hint: 'catatan agent: lingkungan, konvensi project, pitfall, keputusan' },
  user: { file: path.join(MEMORY_DIR, 'USER.md'), limit: 2000, title: 'USER', hint: 'profil user: nama, peran, preferensi, tujuan' },
};

function target(name) {
  const key = String(name || 'memory').toLowerCase();
  if (!TARGETS[key]) throw new Error('target harus "memory" atau "user".');
  return { key, ...TARGETS[key] };
}

function ensure(item) {
  fs.mkdirSync(path.dirname(item.file), { recursive: true });
  if (!fs.existsSync(item.file)) {
    fs.writeFileSync(item.file, `# ${item.title}\n\n<!-- ${item.hint} -->\n`, 'utf8');
  }
}

function read(name = 'memory') {
  const item = target(name);
  ensure(item);
  return fs.readFileSync(item.file, 'utf8').trim();
}

function write(name, content, meta = {}) {
  const item = target(name);
  const text = String(content == null ? '' : content).trim();
  if (!text) throw new Error('content wajib diisi.');
  if (text.length > item.limit) {
    throw new Error(`${item.title}.md terlalu panjang: ${text.length}/${item.limit} karakter. Ringkas dulu sebelum menyimpan.`);
  }
  ensure(item);
  fs.writeFileSync(item.file, `${text}\n`, 'utf8');
  if (meta.resetProvenance === true) provenance.backfill();
  else {
    provenance.reconcile(item.key);
    provenance.backfill();
  }
  return { target: item.key, length: text.length, limit: item.limit, duplicate: false };
}

function append(name, content, meta = {}) {
  const item = target(name);
  const value = String(content == null ? '' : content).replace(/\s+/g, ' ').trim();
  if (!value) throw new Error('content wajib diisi.');
  const entry = value.startsWith('- ') ? value : `- ${value}`;
  const current = read(item.key);
  if (current.toLowerCase().includes(value.toLowerCase())) {
    provenance.record(item.key, value, meta);
    return { target: item.key, length: current.length, limit: item.limit, duplicate: true };
  }
  const next = `${current}\n${entry}`;
  const result = write(item.key, next);
  provenance.record(item.key, value, meta);
  return result;
}

function patch(name, oldText, newText, meta = {}) {
  const item = target(name);
  const needle = String(oldText || '').trim();
  if (!needle) throw new Error('old_text wajib diisi.');
  const current = read(item.key);
  if (!current.includes(needle)) throw new Error(`old_text tidak ditemukan di ${item.title}.md.`);
  const next = current.replace(needle, String(newText || '').trim());
  const result = write(item.key, next);
  provenance.forget(item.key, needle);
  provenance.record(item.key, String(newText || '').trim(), meta);
  return result;
}

function remove(name, oldText) {
  const item = target(name);
  const needle = String(oldText || '').trim();
  if (!needle) throw new Error('old_text wajib diisi.');
  const current = read(item.key);
  const lines = current.split('\n');
  const kept = lines.filter((line) => !line.toLowerCase().includes(needle.toLowerCase()));
  if (kept.length === lines.length) throw new Error(`old_text tidak ditemukan di ${item.title}.md.`);
  const result = write(item.key, kept.join('\n'));
  provenance.forget(item.key, needle);
  return result;
}

function entries(name = 'memory') {
  return read(name)
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
    .map((line) => line.replace(/^\s*-\s*/, '').trim());
}

function status(name = 'memory') {
  const item = target(name);
  const content = read(item.key);
  return { target: item.key, file: item.file, length: content.length, limit: item.limit, percent: Math.round((content.length / item.limit) * 100) };
}

function promptBlock() {
  const parts = [];
  for (const key of ['memory', 'user']) {
    try {
      const content = read(key);
      if (!content) continue;
      const active = new Set(provenance.activeLines(key).map((line) => line.toLowerCase()));
      const filtered = content.split('\n').filter((line) => {
        if (!line.trim().startsWith('- ')) return true;
        return active.has(line.replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase());
      }).join('\n');
      if (filtered) parts.push(`## ${TARGETS[key].title}.md\n${filtered}`);
    } catch {}
  }
  return parts.join('\n\n');
}

module.exports = { TARGETS, read, write, append, patch, remove, entries, status, promptBlock };
