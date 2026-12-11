'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MEMORY_DIR = process.env.EXELYN_SESSIONS_DIR
  ? path.resolve(process.env.EXELYN_SESSIONS_DIR)
  : path.join(ROOT, 'memory');
const SESSION_DIR = path.join(MEMORY_DIR, 'sessions');
const INDEX_FILE = path.join(MEMORY_DIR, 'tui_sessions.json');
const MAX_SESSIONS = 40;
const MAX_MESSAGES = 300;

function ensureDirs() {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  ensureDirs();
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function loadIndex() {
  const index = readJson(INDEX_FILE, []);
  return Array.isArray(index) ? index : [];
}

function saveIndex(index) {
  writeJson(INDEX_FILE, index.slice(0, MAX_SESSIONS));
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createSession(title = 'Sesi baru') {
  const now = new Date().toISOString();
  const session = {
    id: newId(),
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  writeJson(path.join(SESSION_DIR, `${session.id}.json`), session);
  const index = loadIndex();
  index.unshift({ id: session.id, title, createdAt: now, updatedAt: now, count: 0 });
  saveIndex(index);
  return session;
}

function isLegacyAutonomyBoot(message) {
  if (!message || message.role !== 'assistant') return false;
  if (message.name !== 'Exelyn Autonomy' && !message.autonomyReport) return false;
  const text = String(message.content || '');
  return /^EXELYN BABU · SUKSES\s*\nautonomy · /m.test(text)
    && /Autonomy aktif: watchdog, supervisor, janitor, routines, incidents\./.test(text);
}

function stripLegacyAutonomyBoots(messages) {
  return (Array.isArray(messages) ? messages : []).filter((message) => !isLegacyAutonomyBoot(message));
}

function loadSession(id) {
  if (!id) return null;
  const session = readJson(path.join(SESSION_DIR, `${id}.json`), null);
  if (!session || !Array.isArray(session.messages)) return null;
  const messages = stripLegacyAutonomyBoots(session.messages);
  if (messages.length !== session.messages.length) {
    session.messages = messages;
    saveSession(session);
  }
  return session;
}

function saveSession(session) {
  if (!session || !session.id) return;
  session.updatedAt = new Date().toISOString();
  if (session.messages.length > MAX_MESSAGES) {
    session.messages = session.messages.slice(-MAX_MESSAGES);
  }
  writeJson(path.join(SESSION_DIR, `${session.id}.json`), session);
  try { require('../agent/session_index').appendSession(session); } catch {}
  const index = loadIndex();
  const entry = index.find((item) => item.id === session.id);
  const meta = {
    id: session.id,
    title: session.title || 'Sesi baru',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    count: session.messages.length,
  };
  if (entry) Object.assign(entry, meta);
  else index.unshift(meta);
  index.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  saveIndex(index);
}

function listSessions() {
  return loadIndex().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

function latestSession() {
  const index = listSessions();
  if (index.length === 0) return null;
  return loadSession(index[0].id);
}

function startupSession(resume = false) {
  return (resume ? latestSession() : null) || createSession('Sesi baru');
}

function forkSession(id, messageIndex) {
  const source = loadSession(id);
  if (!source) return null;
  const total = source.messages.length;
  const index = messageIndex == null || messageIndex === ''
    ? total
    : Math.max(0, Math.min(total, Number(messageIndex) || 0));
  const session = createSession(`Fork · ${source.title}`);
  session.messages = source.messages.slice(0, index);
  session.forkedFrom = { id: source.id, title: source.title, messageIndex: index };
  saveSession(session);
  return session;
}

function deleteSession(id) {
  try {
    fs.unlinkSync(path.join(SESSION_DIR, `${id}.json`));
  } catch {}
  saveIndex(loadIndex().filter((item) => item.id !== id));
}

function deriveTitle(text) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^\/(\w+)\s*/, '')
    .trim();
  if (!cleaned) return 'Sesi baru';
  return cleaned.length > 44 ? `${cleaned.slice(0, 43)}…` : cleaned;
}

module.exports = {
  SESSION_DIR,
  INDEX_FILE,
  createSession,
  loadSession,
  saveSession,
  listSessions,
  latestSession,
  startupSession,
  forkSession,
  deleteSession,
  deriveTitle,
  isLegacyAutonomyBoot,
  stripLegacyAutonomyBoots,
};
