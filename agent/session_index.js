'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_SESSIONS_DIR
  ? path.resolve(process.env.EXELYN_SESSIONS_DIR)
  : path.join(ROOT, 'memory');
const SESSION_DIR = path.join(DIR, 'sessions');
const INDEX_FILE = path.join(SESSION_DIR, '.index.json');
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'dari', 'yang', 'dan', 'untuk', 'dengan', 'itu', 'ini', 'adalah', 'saya', 'kamu', 'anda', 'tidak', 'bisa', 'akan', 'sudah', 'juga', 'atau', 'pada', 'dalam', 'ke', 'di']);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((term) => term.length >= 2 && !STOPWORDS.has(term));
}

function fingerprint() {
  try {
    return fs.readdirSync(SESSION_DIR)
      .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
      .map((name) => {
        const stat = fs.statSync(path.join(SESSION_DIR, name));
        return `${name}:${stat.mtimeMs}:${stat.size}`;
      })
      .sort()
      .join('|');
  } catch {
    return '';
  }
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function loadIndexRaw() {
  const index = readJson(INDEX_FILE, null);
  if (!index || index.version !== 2 || !index.terms) return null;
  return index;
}

function loadIndex() {
  const index = loadIndexRaw();
  if (!index || index.fingerprint !== fingerprint()) return null;
  return index;
}

function buildIndex() {
  const docs = {};
  const terms = {};
  let files;
  try {
    files = fs.readdirSync(SESSION_DIR).filter((name) => name.endsWith('.json') && !name.startsWith('.'));
  } catch {
    files = [];
  }
  for (const file of files) {
    const session = readJson(path.join(SESSION_DIR, file), null);
    if (!session || !Array.isArray(session.messages)) continue;
    const id = String(session.id || path.basename(file, '.json'));
    docs[id] = { title: String(session.title || 'Sesi'), updatedAt: session.updatedAt || session.createdAt || '', messages: [], length: 0 };
    session.messages.forEach((message, messageIndex) => {
      const content = String(message.content || '');
      if (!content.trim()) return;
      const tokens = tokenize(`${session.title || ''} ${content}`);
      const unique = Array.from(new Set(tokens));
      docs[id].length += tokens.length;
      docs[id].messages.push({ index: messageIndex, role: String(message.role || ''), ts: message.ts || null, content: content.slice(0, 4000) });
      for (const term of unique) {
        if (!terms[term]) terms[term] = {};
        if (!terms[term][id]) terms[term][id] = [];
        terms[term][id].push(messageIndex);
      }
    });
  }
  const index = { version: 2, builtAt: new Date().toISOString(), fingerprint: fingerprint(), docs, terms };
  fs.mkdirSync(SESSION_DIR, { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index), 'utf8');
  return index;
}

function ensureIndex(force = false) {
  return (!force && loadIndex()) || buildIndex();
}

function snippet(content, terms) {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (at === -1) return text.slice(0, 240);
  const start = Math.max(0, at - 80);
  return `${start > 0 ? '…' : ''}${text.slice(start, start + 260)}${start + 260 < text.length ? '…' : ''}`;
}

function search(query, options = {}) {
  const terms = Array.from(new Set(tokenize(query)));
  if (!terms.length) return { ok: true, total: 0, results: [], terms };
  const index = ensureIndex();
  const scores = new Map();
  const docs = Object.values(index.docs);
  const total = docs.length || 1;
  const avgLength = docs.reduce((sum, doc) => sum + (Number(doc.length) || doc.messages.length || 1), 0) / total || 1;
  for (const term of terms) {
    const postings = index.terms[term];
    if (!postings) continue;
    const df = Object.keys(postings).length;
    const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
    for (const [sessionId, positions] of Object.entries(postings)) {
      const current = scores.get(sessionId) || { sessionId, score: 0, positions: new Set() };
      const docLength = Number(index.docs[sessionId]?.length) || index.docs[sessionId]?.messages.length || 1;
      const tf = positions.length;
      current.score += idf * ((tf * 2.2) / (tf + 1.2 * (1 - 0.75 + 0.75 * (docLength / avgLength))));
      for (const position of positions) current.positions.add(position);
      scores.set(sessionId, current);
    }
  }
  const sessionFilter = options.sessionId ? String(options.sessionId) : '';
  const ranked = Array.from(scores.values())
    .filter((item) => !sessionFilter || item.sessionId === sessionFilter)
    .sort((a, b) => b.score - a.score);
  const results = [];
  for (const item of ranked) {
    const doc = index.docs[item.sessionId];
    if (!doc) continue;
    for (const message of doc.messages) {
      if (!item.positions.has(message.index)) continue;
      results.push({
        sessionId: item.sessionId,
        title: doc.title,
        updatedAt: doc.updatedAt,
        role: message.role,
        messageIndex: message.index,
        ts: message.ts,
        snippet: snippet(message.content, terms),
        score: item.score,
      });
    }
  }
  const offset = Math.max(0, Number(options.offset) || 0);
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
  return { ok: true, total: results.length, terms, results: results.slice(offset, offset + limit), offset, limit };
}

function format(result) {
  if (!result || !result.results || !result.results.length) return 'Tidak ada sesi yang cocok.';
  return result.results.map((item, index) => `${offsetLabel(result, index)} ${item.title} · ${item.role}: ${item.snippet}`).join('\n');
}

function offsetLabel(result, index) {
  return `[${(result.offset || 0) + index + 1}/${result.total}]`;
}

function appendSession(session) {
  if (!session || !session.id) return;
  const index = loadIndexRaw() || buildIndex();
  const id = String(session.id);
  const doc = { title: String(session.title || 'Sesi'), updatedAt: session.updatedAt || '', messages: [], length: 0 };
  for (const term of Object.keys(index.terms)) {
    if (index.terms[term][id]) delete index.terms[term][id];
  }
  (session.messages || []).forEach((message, messageIndex) => {
    const content = String(message.content || '');
    if (!content.trim()) return;
    doc.messages.push({ index: messageIndex, role: String(message.role || ''), ts: message.ts || null, content: content.slice(0, 4000) });
    doc.length += tokenize(`${session.title || ''} ${content}`).length;
    for (const term of new Set(tokenize(`${session.title || ''} ${content}`))) {
      if (!index.terms[term]) index.terms[term] = {};
      if (!index.terms[term][id]) index.terms[term][id] = [];
      index.terms[term][id].push(messageIndex);
    }
  });
  index.docs[id] = doc;
  index.version = 2;
  index.fingerprint = fingerprint();
  index.builtAt = new Date().toISOString();
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index), 'utf8');
}

function stats() {
  const index = ensureIndex();
  return {
    sessions: Object.keys(index.docs).length,
    messages: Object.values(index.docs).reduce((sum, doc) => sum + doc.messages.length, 0),
    terms: Object.keys(index.terms).length,
    builtAt: index.builtAt,
  };
}


function sessionFile(id) {
  return path.join(SESSION_DIR, `${String(id || '').replace(/[^A-Za-z0-9_.-]/g, '')}.json`);
}

function digest(id) {
  const session = readJson(sessionFile(id), null);
  if (!session || !Array.isArray(session.messages)) return { ok: false, error: `Sesi tidak ditemukan: ${id}` };
  const messages = session.messages;
  const user = messages.filter((message) => message.role === 'user').map((message) => String(message.content || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const assistant = messages.filter((message) => message.role === 'assistant' && !message.streaming).map((message) => String(message.content || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const tools = messages.filter((message) => message.role === 'tool').map((message) => String(message.name || message.tool || '')).filter(Boolean);
  const files = new Set();
  for (const message of messages) {
    for (const match of String(message.content || '').matchAll(/(?:^|\s)([\w./-]+\.(?:js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|json|md|yml|yaml|sh))/g)) {
      files.add(match[1].replace(/^[./]+/, ''));
    }
  }
  return {
    ok: true,
    id: String(session.id || id),
    title: String(session.title || 'Sesi'),
    createdAt: session.createdAt || '',
    updatedAt: session.updatedAt || '',
    messageCount: messages.length,
    goals: user.slice(-6),
    lastUser: user.at(-1) || '',
    lastAssistant: assistant.at(-1) || '',
    tools: Array.from(new Set(tools)).slice(-20),
    files: Array.from(files).slice(-20),
  };
}

function resumePrompt(id) {
  const item = digest(id);
  if (!item.ok) return item;
  const lines = [
    `Lanjutkan sesi "${item.title}" (${item.id}).`,
    item.lastUser ? `Permintaan terakhir: ${item.lastUser}` : '',
    item.lastAssistant ? `Jawaban terakhir: ${item.lastAssistant.slice(0, 1200)}` : '',
    item.goals.length ? `Tujuan sebelumnya:\n${item.goals.map((goal) => `- ${goal.slice(0, 300)}`).join('\n')}` : '',
    item.files.length ? `File terkait: ${item.files.join(', ')}` : '',
    'Jangan mengulang pekerjaan yang sudah selesai. Periksa status terbaru sebelum melanjutkan.',
  ].filter(Boolean);
  return { ok: true, ...item, prompt: lines.join('\n\n') };
}

function formatDigest(item) {
  if (!item || item.ok === false) return item?.error || 'Sesi tidak ditemukan.';
  return [
    `Sesi    ${item.title} (${item.id})`,
    `Update  ${item.updatedAt || item.createdAt || '-'}`,
    `Pesan   ${item.messageCount}`,
    item.lastUser ? `Terakhir user: ${item.lastUser.slice(0, 300)}` : '',
    item.lastAssistant ? `Terakhir agent: ${item.lastAssistant.slice(0, 500)}` : '',
    item.goals.length ? `Tujuan:\n${item.goals.map((goal) => `- ${goal.slice(0, 240)}`).join('\n')}` : '',
    item.files.length ? `File: ${item.files.join(', ')}` : '',
    item.tools.length ? `Tool: ${item.tools.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { DIR, SESSION_DIR, INDEX_FILE, tokenize, buildIndex, ensureIndex, search, format, appendSession, stats, sessionFile, digest, resumePrompt, formatDigest };
