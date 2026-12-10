'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'memory', 'checkpoints');
const INDEX = path.join(DIR, 'index.json');

function readIndex() {
  try {
    if (!fs.existsSync(INDEX)) return [];
    const data = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeIndex(items) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(items.slice(-200), null, 2));
}

function create(filePath, label = '', options = {}) {
  const absolute = path.resolve(filePath);
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const exists = fs.existsSync(absolute);
  const backup = path.join(DIR, `${id}${path.extname(absolute) || '.bak'}`);
  fs.mkdirSync(DIR, { recursive: true });
  if (exists) fs.copyFileSync(absolute, backup);
  const entry = {
    id,
    path: absolute,
    backup: exists ? backup : null,
    existed: exists,
    label: String(label || path.basename(absolute)).slice(0, 160),
    turnId: options.turnId || null,
    ts: Date.now(),
  };
  const items = readIndex();
  items.push(entry);
  writeIndex(items);
  return entry;
}

function list(limit = 20) {
  return readIndex().slice(-limit).reverse();
}

function restore(id) {
  const entry = readIndex().find((item) => item.id === id);
  if (!entry) return { ok: false, error: `Checkpoint ${id} tidak ditemukan.` };
  if (entry.existed) {
    if (!entry.backup || !fs.existsSync(entry.backup)) {
      return { ok: false, error: 'File backup checkpoint hilang.' };
    }
    fs.mkdirSync(path.dirname(entry.path), { recursive: true });
    fs.copyFileSync(entry.backup, entry.path);
    return { ok: true, path: entry.path, restored: true };
  }
  try {
    fs.unlinkSync(entry.path);
  } catch {}
  return { ok: true, path: entry.path, restored: false, removed: true };
}

function latest() {
  return list(1)[0] || null;
}

function listTurn(turnId) {
  return readIndex().filter((item) => item.turnId === turnId);
}

function lastTurn() {
  const items = readIndex();
  for (let index = items.length - 1; index >= 0; index--) {
    if (items[index].turnId) return items[index].turnId;
  }
  return null;
}

function restoreTurn(turnId) {
  const items = listTurn(turnId);
  if (!items.length) return { ok: false, error: `Turn ${turnId} tidak punya checkpoint.` };
  const restored = [];
  for (const item of items.slice().reverse()) {
    const result = restore(item.id);
    if (result.ok) restored.push(result.path);
  }
  return { ok: true, turnId, restored: Array.from(new Set(restored)) };
}

module.exports = { create, list, restore, latest, listTurn, lastTurn, restoreTurn, DIR };
