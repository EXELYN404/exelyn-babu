'use strict';

const fs = require('fs');
const path = require('path');
const { state } = require('./config');

const FILE = path.join(state.dir, 'audit.jsonl');
const MAX_BYTES = 4 * 1024 * 1024;
let size = 0;
try { size = fs.statSync(FILE).size; } catch {}

function rotate() {
  try {
    if (size < MAX_BYTES) return;
    const backup = path.join(state.dir, 'audit.1.jsonl');
    fs.rmSync(backup, { force: true });
    fs.renameSync(FILE, backup);
    size = 0;
  } catch {}
}

function write(record) {
  try {
    fs.mkdirSync(state.dir, { recursive: true });
    rotate();
    const line = `${JSON.stringify({ at: Date.now(), ...record })}\n`;
    fs.appendFileSync(FILE, line, { mode: 0o600 });
    size += Buffer.byteLength(line);
  } catch {}
}

function tail(limit = 40) {
  try {
    const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n');
    return lines.slice(-Math.max(1, Math.min(400, limit))).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

module.exports = { write, tail, FILE };
