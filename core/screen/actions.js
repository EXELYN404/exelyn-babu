'use strict';

const KINDS = new Set(['click', 'double_click', 'right_click', 'drag', 'scroll', 'press', 'type', 'open', 'focus', 'move', 'wait', 'mode', 'stop', 'read', 'send', 'share', 'shell']);

const MODIFIERS = new Set(['ctrl', 'control', 'shift', 'alt', 'meta', 'cmd', 'super', 'win']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value)));
}

function coord(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 20000) throw new Error(`Koordinat ${name} tidak valid.`);
  return Math.round(parsed);
}

function safeOpen(target) {
  const value = String(target || '').trim();
  if (!value) throw new Error('Target open kosong.');
  if (/^(javascript|data|vbscript):/i.test(value)) throw new Error('Target open tidak diizinkan.');
  return value.slice(0, 2048);
}

function normalize(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const action = {};
  for (const key of ['kind', 'type', 'intent', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'fromX', 'fromY', 'toX', 'toY', 'direction', 'amount', 'keys', 'key', 'text', 'target', 'value', 'ms', 'mode', 'command']) {
    if (source[key] !== undefined) action[key] = source[key];
  }
  const kind = String(action.kind || action.type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!KINDS.has(kind)) throw new Error(`Aksi tidak dikenal: ${kind || '(kosong)'}`);
  action.kind = kind;
  if (['click', 'double_click', 'right_click', 'move'].includes(kind)) {
    action.x = coord(action.x, 'x');
    action.y = coord(action.y, 'y');
  }
  if (kind === 'drag') {
    action.fromX = coord(action.fromX ?? action.x1, 'x1');
    action.fromY = coord(action.fromY ?? action.y1, 'y1');
    action.toX = coord(action.toX ?? action.x2, 'x2');
    action.toY = coord(action.toY ?? action.y2, 'y2');
  }
  if (kind === 'scroll') {
    action.direction = /up|atas/i.test(String(action.direction || 'down')) ? 'up' : 'down';
    action.amount = Math.round(clamp(Number(action.amount) || 3, 1, 50));
    if (action.x !== undefined) action.x = coord(action.x, 'x');
    if (action.y !== undefined) action.y = coord(action.y, 'y');
  }
  if (kind === 'press') {
    const keys = Array.isArray(action.keys) ? action.keys : String(action.keys || action.key || '').split(/[\s+]+/);
    action.keys = keys.map((key) => String(key).trim()).filter(Boolean).slice(0, 6);
    if (!action.keys.length) throw new Error('Aksi press butuh tombol.');
    for (const key of action.keys) {
      if (!/^[a-z0-9+._-]{1,24}$/i.test(key) && !MODIFIERS.has(key.toLowerCase())) throw new Error(`Tombol tidak valid: ${key}`);
    }
  }
  if (kind === 'type') {
    action.text = String(action.text || '').slice(0, 4000);
    if (!action.text) throw new Error('Aksi type butuh teks.');
  }
  if (kind === 'open') action.target = safeOpen(action.target || action.value);
  if (kind === 'focus') {
    action.target = String(action.target || '').trim().slice(0, 200);
    if (!action.target) throw new Error('Aksi focus butuh target.');
  }
  if (kind === 'wait') action.ms = Math.round(clamp(Number(action.ms) || 400, 50, 5000));
  if (kind === 'mode') action.mode = String(action.mode || 'dry-run').toLowerCase();
  if (kind === 'shell') action.command = String(action.command || '').slice(0, 1000);
  if (kind === 'share') action.target = safeOpen(action.target);
  return action;
}

function describe(action) {
  switch (action.kind) {
    case 'click': return `Klik (${action.x}, ${action.y})`;
    case 'double_click': return `Klik ganda (${action.x}, ${action.y})`;
    case 'right_click': return `Klik kanan (${action.x}, ${action.y})`;
    case 'drag': return `Geser (${action.fromX}, ${action.fromY}) → (${action.toX}, ${action.toY})`;
    case 'scroll': return `Gulir ${action.direction} ${action.amount}`;
    case 'press': return `Tekan ${action.keys.join('+')}`;
    case 'type': return `Ketik "${action.text.length > 48 ? `${action.text.slice(0, 48)}…` : action.text}"`;
    case 'open': return `Buka ${action.target}`;
    case 'focus': return `Fokus ${action.target}`;
    case 'move': return `Pindah kursor (${action.x}, ${action.y})`;
    case 'wait': return `Tunggu ${action.ms} ms`;
    case 'mode': return `Mode ${action.mode}`;
    case 'stop': return 'Berhenti';
    case 'read': return 'Baca layar';
    case 'send': return 'Kirim';
    case 'share': return `Bagikan ${action.target}`;
    case 'shell': return `Jalankan ${action.command}`;
    default: return action.kind;
  }
}

module.exports = { normalize, describe, KINDS };
