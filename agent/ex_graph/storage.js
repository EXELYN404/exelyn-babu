'use strict';

// On-disk state for EX-Graph: one JSON file inside .exelyn/, an atomic write,
// and a lock so a detached sync and an in-process sync never race.
//
// Records are stored in a compact column form (ids are rebuilt from the file
// key) because the readable shape costs ~3x more bytes to parse on every
// session start.
const fs = require('fs');
const path = require('path');

const STATE_DIR = '.exelyn';
const GRAPH_FILE = 'ex-graph.json';
const LOCK_FILE = 'ex-graph.lock';
const VERSION = 2;

function stateDir(root) {
  return path.join(root, STATE_DIR);
}

function graphPath(root) {
  return path.join(stateDir(root), GRAPH_FILE);
}

function lockPath(root) {
  return path.join(stateDir(root), LOCK_FILE);
}

function ensureDir(root) {
  const dir = stateDir(root);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function ensureGitignore(root) {
  const file = path.join(root, '.gitignore');
  if (!fs.existsSync(file)) return false;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  const lines = text.split(/\r?\n/);
  if (lines.some((line) => line.trim() === '.exelyn/' || line.trim() === '.exelyn')) return false;
  const next = `${text.replace(/\s*$/, '')}\n.exelyn/\n`;
  try {
    fs.writeFileSync(file, next);
    return true;
  } catch {
    return false;
  }
}

function emptyGraph(root) {
  return {
    version: VERSION,
    workspace: root,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_sync_ms: 0,
    files: {},
  };
}

const suffixOf = (id) => String(id || '').split('#').slice(1).join('#');

function encode(data) {
  const files = {};
  for (const [rel, record] of Object.entries(data.files || {})) {
    files[rel] = {
      h: record.hash,
      m: record.mtime,
      s: record.size,
      l: record.language,
      p: record.parser,
      n: record.lines || 0,
      o: (record.nodes || []).map((node) => [
        suffixOf(node.id),
        node.type,
        node.name,
        node.start_line,
        node.end_line,
        node.signature || '',
        node.docstring || '',
        node.container ? suffixOf(node.container) : '',
      ]),
      i: (record.imports || []).map((item) => [item.module, (item.names || []).join(','), item.line]),
      r: (record.refs || []).map((ref) => [ref.kind === 'inherits' ? 'h' : 'c', ref.name, suffixOf(ref.from), ref.line]),
    };
  }
  return {
    version: VERSION,
    workspace: data.workspace,
    created_at: data.created_at,
    updated_at: data.updated_at,
    last_sync_ms: data.last_sync_ms || 0,
    stats: data.stats || { files: Object.keys(files).length, nodes: 0, edges: 0 },
    files,
  };
}

// Header-only read: lets a CLI turn show graph status without decoding 10k
// nodes on every start.
function header(root) {
  const file = graphPath(root);
  if (!fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || raw.version !== VERSION || !raw.files) return null;
    const stats = raw.stats || {};
    return {
      files: stats.files || Object.keys(raw.files).length,
      nodes: stats.nodes || 0,
      edges: stats.edges || 0,
      updated_at: raw.updated_at || '',
      last_sync_ms: raw.last_sync_ms || 0,
    };
  } catch {
    return null;
  }
}

function decode(raw) {
  const files = {};
  for (const [rel, record] of Object.entries(raw.files || {})) {
    files[rel] = {
      hash: record.h,
      mtime: record.m,
      size: record.s,
      language: record.l,
      parser: record.p,
      lines: record.n || 0,
      nodes: (record.o || []).map((row) => {
        const node = {
          id: `${rel}#${row[0]}`,
          type: row[1],
          name: row[2],
          file_path: rel,
          start_line: row[3],
          end_line: row[4],
          signature: row[5],
          docstring: row[6],
        };
        if (row[7]) node.container = `${rel}#${row[7]}`;
        return node;
      }),
      imports: (record.i || []).map((row) => ({ module: row[0], names: row[1] ? row[1].split(',') : [], line: row[2] })),
      refs: (record.r || []).map((row) => ({ kind: row[0] === 'h' ? 'inherits' : 'calls', name: row[1], from: `${rel}#${row[2]}`, line: row[3] })),
    };
  }
  return {
    version: VERSION,
    workspace: raw.workspace,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    last_sync_ms: raw.last_sync_ms || 0,
    files,
  };
}

function load(root) {
  const file = graphPath(root);
  if (!fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.files) return null;
    if (raw.version !== VERSION) return null;
    return decode(raw);
  } catch {
    return null;
  }
}

function save(root, data) {
  ensureDir(root);
  const file = graphPath(root);
  const tmp = `${file}.${process.pid}.tmp`;
  const payload = JSON.stringify(encode(data));
  fs.writeFileSync(tmp, payload);
  fs.renameSync(tmp, file);
  return { file, bytes: payload.length };
}

function locked(root) {
  const file = lockPath(root);
  if (!fs.existsSync(file)) return false;
  try {
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > 120000) {
      fs.unlinkSync(file);
      return false;
    }
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    if (!pid) return true;
    if (pid === process.pid) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      fs.unlinkSync(file);
      return false;
    }
  } catch {
    return false;
  }
}

function lock(root) {
  ensureDir(root);
  const file = lockPath(root);
  if (locked(root)) return false;
  try {
    fs.writeFileSync(file, String(process.pid));
    return true;
  } catch {
    return false;
  }
}

function unlock(root) {
  try {
    const file = lockPath(root);
    if (fs.existsSync(file)) {
      const pid = Number(fs.readFileSync(file, 'utf8').trim());
      if (!pid || pid === process.pid) fs.unlinkSync(file);
    }
  } catch {}
}

module.exports = {
  STATE_DIR,
  GRAPH_FILE,
  VERSION,
  stateDir,
  graphPath,
  lockPath,
  ensureDir,
  ensureGitignore,
  emptyGraph,
  header,
  encode,
  decode,
  load,
  save,
  lock,
  unlock,
  locked,
};
