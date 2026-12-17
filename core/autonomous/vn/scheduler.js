'use strict';

const store = require('../store');

const KEY = 'vn:schedule';
const MAX_AHEAD = 7 * 24 * 60 * 60 * 1000;

function list() {
  const items = store.getState(KEY, []);
  return Array.isArray(items) ? items : [];
}

function save(items) {
  store.setState(KEY, items);
}

function schedule({ text, at, title, sessionId }) {
  const when = at instanceof Date ? at.getTime() : Number(at);
  if (!Number.isFinite(when)) throw new Error('waktu VN tidak valid');
  if (when <= Date.now() + 5_000) throw new Error('waktu VN harus di masa depan');
  if (when > Date.now() + MAX_AHEAD) throw new Error('waktu VN maksimal 7 hari');
  const entry = {
    id: store.newId('vnsch'),
    text: String(text || '').trim() || 'Pesan suara terjadwal dari EXELYN.',
    title: title || 'Voice note terjadwal',
    sessionId: sessionId || null,
    at: when,
    createdAt: Date.now(),
  };
  const items = list();
  items.push(entry);
  save(items);
  return entry;
}

function due(now = Date.now()) {
  return list().filter((entry) => entry.at <= now);
}

function remove(id) {
  save(list().filter((entry) => entry.id !== id));
}

function cancel(id) {
  const before = list().length;
  remove(id);
  return { ok: list().length < before, id };
}

module.exports = { list, schedule, due, remove, cancel, KEY };
