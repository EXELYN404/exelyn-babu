'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_CHECKPOINTS_DIR
  ? path.resolve(process.env.EXELYN_CHECKPOINTS_DIR)
  : path.join(ROOT, 'memory', 'checkpoints');
const INDEX = path.join(DIR, 'index.json');
const REDO = path.join(DIR, 'redo.json');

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

function undoPath(filePath, options = {}) {
  const absolute = path.resolve(filePath);
  const items = readIndex().filter((item) => item.path === absolute && !item.undoneAt && !String(item.label || '').startsWith('redo '));
  if (!items.length) return { ok: false, error: `Tidak ada checkpoint untuk ${absolute}.` };
  const target = items[items.length - 1];
  const redo = create(absolute, `redo undo ${path.basename(absolute)}`, { turnId: options.turnId });
  const result = restore(target.id);
  if (!result.ok) {
    writeIndex(readIndex().filter((item) => item.id !== redo.id));
    try { if (redo.backup) fs.unlinkSync(redo.backup); } catch {}
    return result;
  }
  const all = readIndex();
  const marked = all.find((item) => item.id === target.id);
  if (marked) marked.undoneAt = Date.now();
  writeIndex(all);
  return { ...result, checkpoint: target, redoId: redo.id };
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

function readRedo() {
  try {
    if (!fs.existsSync(REDO)) return [];
    const data = JSON.parse(fs.readFileSync(REDO, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeRedo(items) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(REDO, JSON.stringify(items.slice(-100), null, 2));
}

function undoTurn(turnId) {
  const items = listTurn(turnId);
  if (!items.length) return { ok: false, error: `Turn ${turnId} tidak punya checkpoint.` };
  const redoId = `redo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const redoItems = [];
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.path)) continue;
    seen.add(item.path);
    redoItems.push(create(item.path, `redo ${item.label}`, { turnId: redoId }));
  }
  const result = restoreTurn(turnId);
  if (!result.ok) return result;
  const batches = readRedo();
  batches.push({ id: redoId, turnId, items: redoItems.map((item) => item.id), ts: Date.now() });
  writeRedo(batches);
  return { ...result, redoId };
}

function redoBatch(id) {
  const batches = readRedo();
  const batch = id
    ? batches.find((item) => item.id === id)
    : batches[batches.length - 1];
  if (!batch) return { ok: false, error: 'Tidak ada redo yang tersedia.' };
  const restored = [];
  const errors = [];
  for (const checkpointId of (batch.items || []).slice().reverse()) {
    const result = restore(checkpointId);
    if (result.ok) restored.push(result.path);
    else errors.push(result.error);
  }
  if (!restored.length) {
    return { ok: false, error: errors[0] || 'Redo gagal.' };
  }
  writeRedo(batches.filter((item) => item.id !== batch.id));
  return { ok: true, redoId: batch.id, turnId: batch.turnId, restored: Array.from(new Set(restored)) };
}

function lastRedo() {
  return readRedo().slice(-1)[0] || null;
}

module.exports = {
  create, list, restore, latest, undoPath, listTurn, lastTurn, restoreTurn,
  undoTurn, redoBatch, lastRedo, DIR,
};
