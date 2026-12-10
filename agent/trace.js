'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_TRACE_DIR
  ? path.resolve(process.env.EXELYN_TRACE_DIR)
  : path.join(ROOT, 'memory', 'traces');

function newSessionId(prefix = 'run') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function safeId(sessionId) {
  return /^[A-Za-z0-9_.-]+$/.test(String(sessionId || ''));
}

function append(sessionId, event) {
  if (!safeId(sessionId)) throw new Error('Session id tidak valid.');
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${sessionId}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), ...event })}\n`, 'utf8');
  return file;
}

function read(sessionId, limit = 2000) {
  if (!safeId(sessionId)) return [];
  const file = path.join(DIR, `${sessionId}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function list(limit = 30) {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => {
      const file = path.join(DIR, name);
      const stat = fs.statSync(file);
      return { id: name.replace(/\.jsonl$/, ''), file, size: stat.size, updatedAt: stat.mtimeMs };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

module.exports = { DIR, newSessionId, append, read, list, safeId };
