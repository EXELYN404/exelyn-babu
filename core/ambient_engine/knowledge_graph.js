"use strict";

const fs = require("fs");
const path = require("path");
let DatabaseSync = null;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {}
const config = require("./config");

const STOP_WORDS = new Set([
  "apa", "saja", "yang", "dan", "atau", "untuk", "dengan", "dari", "pada", "ini",
  "itu", "adalah", "ada", "sudah", "belum", "bagaimana", "cara", "kerja", "the",
  "and", "or", "for", "with", "from", "this", "that", "is", "are", "was", "were",
  "how", "what", "which", "does", "do", "can", "you", "me", "my", "our", "please",
]);

function tokenize(value) {
  return [...new Set(String(value || "").toLowerCase().match(/[a-z0-9_]{2,}/g) || [])]
    .filter((word) => !STOP_WORDS.has(word))
    .slice(0, 12);
}

function sanitizeQuery(value) {
  const words = tokenize(value);
  if (!words.length) return null;
  return words.map((word) => `"${word}"*`).join(" OR ");
}

function lineOf(text, index) {
  return String(text || "").slice(0, index).split("\n").length;
}

function signatureOf(line) {
  return String(line || "").trim().replace(/\s+/g, " ").slice(0, 240);
}

function parseJavaScript(rel, text) {
  const symbols = [];
  const edges = [];
  const endpoints = [];
  const commands = [];
  const envvars = [];
  const features = [];
  const errors = [];
  const addSymbol = (name, kind, index, line, exported = true) => {
    if (!name || name.length > 120) return;
    symbols.push({ name, kind, line: lineOf(text, index), signature: signatureOf(line), exported });
  };
  for (const match of text.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) addSymbol(match[1], "function", match.index, match[0]);
  for (const match of text.matchAll(/(?:^|\n)\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/g)) addSymbol(match[1], "class", match.index, match[0]);
  for (const match of text.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g)) addSymbol(match[1], "function", match.index, match[0]);
  for (const match of text.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?function\b/g)) addSymbol(match[1], "function", match.index, match[0]);
  for (const match of text.matchAll(/(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) addSymbol(match[1], "export", match.index, match[0]);
  for (const match of text.matchAll(/\bimport\s+(?:[^'"]+?\s+from\s+)?['"]([^'"]+)['"]/g)) edges.push({ to: match[1], kind: "import" });
  for (const match of text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) edges.push({ to: match[1], kind: "require" });
  for (const match of text.matchAll(/\b(?:app|router|server|route)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/gi)) {
    endpoints.push({ method: match[1].toUpperCase(), path: match[2], line: lineOf(text, match.index), handler: signatureOf(match[0]) });
  }
  for (const match of text.matchAll(/\b(?:program|commander)\.command\(\s*['"`]([^'"`]+)['"`]/gi)) {
    commands.push({ name: match[1], line: lineOf(text, match.index), description: signatureOf(match[0]) });
  }
  for (const match of text.matchAll(/args\[0\]\s*===\s*['"]([A-Za-z0-9:_-]+)['"]/g)) {
    commands.push({ name: match[1], line: lineOf(text, match.index), description: "CLI command branch" });
  }
  for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) envvars.push({ name: match[1], line: lineOf(text, match.index) });
  for (const match of text.matchAll(/process\.env\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g)) envvars.push({ name: match[1], line: lineOf(text, match.index) });
  for (const match of text.matchAll(/(?:\/\/|#)\s*(TODO|FIXME|HACK|XXX)\b[^\n]*/gi)) errors.push({ kind: "todo", message: match[0].trim().slice(0, 300), line: lineOf(text, match.index) });
  for (const symbol of symbols) features.push({ name: symbol.name, kind: `symbol:${symbol.kind}`, line: symbol.line, detail: symbol.signature });
  for (const endpoint of endpoints) features.push({ name: `${endpoint.method} ${endpoint.path}`, kind: "endpoint", line: endpoint.line, detail: endpoint.handler });
  for (const command of commands) features.push({ name: command.name, kind: "command", line: command.line, detail: command.description });
  for (const env of envvars) features.push({ name: env.name, kind: "config", line: env.line, detail: "environment variable" });
  return { symbols, edges, endpoints, commands, envvars, features, errors };
}

function parsePython(rel, text) {
  const symbols = [];
  const edges = [];
  const endpoints = [];
  const commands = [];
  const envvars = [];
  const features = [];
  const errors = [];
  for (const match of text.matchAll(/(?:^|\n)\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/g)) {
    symbols.push({ name: match[1], kind: "function", line: lineOf(text, match.index), signature: signatureOf(match[0]), exported: !match[1].startsWith("_") });
  }
  for (const match of text.matchAll(/(?:^|\n)\s*class\s+([A-Za-z_]\w*)/g)) {
    symbols.push({ name: match[1], kind: "class", line: lineOf(text, match.index), signature: signatureOf(match[0]), exported: true });
  }
  for (const match of text.matchAll(/(?:^|\n)\s*(?:from\s+([.\w]+)\s+import|import\s+([.\w]+))/g)) edges.push({ to: match[1] || match[2], kind: "import" });
  for (const match of text.matchAll(/@(?:app|router|bp|blueprint)\.(?:route|get|post|put|patch|delete)\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]+)\])?/g)) {
    const routeMethod = (match[0].match(/\.(route|get|post|put|patch|delete)\(/i) || [])[1] || "GET";
    const methods = match[2]
      ? (match[2].match(/['"]([A-Z]+)['"]/g) || []).map((item) => item.replace(/['"]/g, ""))
      : [routeMethod.toUpperCase()];
    for (const method of methods) endpoints.push({ method, path: match[1], line: lineOf(text, match.index), handler: signatureOf(match[0]) });
  }
  for (const match of text.matchAll(/add_parser\(\s*['"]([^'"]+)['"]/g)) commands.push({ name: match[1], line: lineOf(text, match.index), description: "argparse command" });
  for (const match of text.matchAll(/os\.environ(?:\.get)?\(\s*['"]([A-Z][A-Z0-9_]+)['"]/g)) envvars.push({ name: match[1], line: lineOf(text, match.index) });
  for (const match of text.matchAll(/(?:#)\s*(TODO|FIXME|HACK|XXX)\b[^\n]*/gi)) errors.push({ kind: "todo", message: match[0].trim().slice(0, 300), line: lineOf(text, match.index) });
  for (const symbol of symbols) features.push({ name: symbol.name, kind: `symbol:${symbol.kind}`, line: symbol.line, detail: symbol.signature });
  for (const endpoint of endpoints) features.push({ name: `${endpoint.method} ${endpoint.path}`, kind: "endpoint", line: endpoint.line, detail: endpoint.handler });
  for (const env of envvars) features.push({ name: env.name, kind: "config", line: env.line, detail: "environment variable" });
  return { symbols, edges, endpoints, commands, envvars, features, errors };
}

function parseGeneric(rel, text) {
  const envvars = [];
  const features = [];
  const errors = [];
  if (/\.env(?:\.example)?$/i.test(rel) || /(?:^|\n)[A-Z][A-Z0-9_]+=/m.test(text)) {
    for (const match of text.matchAll(/^([A-Z][A-Z0-9_]{1,80})=(.*)$/gm)) envvars.push({ name: match[1], line: lineOf(text, match.index) });
  }
  for (const match of text.matchAll(/(?:\/\/|#|<!--)\s*(TODO|FIXME|HACK|XXX)\b[^\n]*/gi)) errors.push({ kind: "todo", message: match[0].trim().slice(0, 300), line: lineOf(text, match.index) });
  for (const env of envvars) features.push({ name: env.name, kind: "config", line: env.line, detail: "environment variable" });
  return { symbols: [], edges: [], endpoints: [], commands: [], envvars, features, errors };
}

function parseFile(rel, text) {
  const language = config.languageOf(rel);
  let parsed;
  if (language === "javascript" || language === "typescript") parsed = parseJavaScript(rel, text);
  else if (language === "python") parsed = parsePython(rel, text);
  else parsed = parseGeneric(rel, text);
  if (/(^|\/)package\.json$/i.test(rel)) {
    try {
      const pkg = JSON.parse(text);
      for (const [name, script] of Object.entries(pkg.scripts || {})) {
        const line = lineOf(text, Math.max(0, text.indexOf(`"${name}"`)));
        parsed.commands.push({ name: `npm run ${name}`, line, description: String(script).slice(0, 200) });
        parsed.features.push({ name: `npm run ${name}`, kind: "command", line, detail: String(script).slice(0, 200) });
      }
    } catch {}
  }
  const moduleName = rel.replace(/^\.\//, "").replace(/\.[^.]+$/, "").replace(/\//g, ".");
  if (moduleName) parsed.features.push({ name: moduleName, kind: "module", line: 1, detail: rel });
  return parsed;
}

class KnowledgeGraph {
  constructor(file) {
    this.file = file;
    this.db = null;
    this.statements = new Map();
  }

  open() {
    if (this.db) return this;
    if (!DatabaseSync) throw new Error("The ambient engine requires node:sqlite (Node 22+).");
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, language TEXT NOT NULL, lines INTEGER NOT NULL, indexed_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS symbols (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL, signature TEXT, exported INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS symbols_path ON symbols(path);
      CREATE INDEX IF NOT EXISTS symbols_name ON symbols(name);
      CREATE TABLE IF NOT EXISTS edges (id INTEGER PRIMARY KEY AUTOINCREMENT, from_path TEXT NOT NULL, to_path TEXT NOT NULL, kind TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS edges_from ON edges(from_path);
      CREATE TABLE IF NOT EXISTS features (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL, line INTEGER NOT NULL, detail TEXT, UNIQUE(name, kind, path));
      CREATE INDEX IF NOT EXISTS features_name ON features(name);
      CREATE INDEX IF NOT EXISTS features_kind ON features(kind);
      CREATE TABLE IF NOT EXISTS endpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, path TEXT NOT NULL, file TEXT NOT NULL, line INTEGER NOT NULL, handler TEXT);
      CREATE TABLE IF NOT EXISTS commands (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, file TEXT NOT NULL, line INTEGER NOT NULL, description TEXT);
      CREATE TABLE IF NOT EXISTS envvars (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, file TEXT NOT NULL, line INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS errors (id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, line INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT);
      CREATE TABLE IF NOT EXISTS commits (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, date TEXT, subject TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(path UNINDEXED, kind UNINDEXED, name, body, tokenize='porter unicode61');
    `);
    return this;
  }

  prepare(sql) {
    if (!this.db) this.open();
    if (!this.statements.has(sql)) this.statements.set(sql, this.db.prepare(sql));
    return this.statements.get(sql);
  }

  tx(fn) {
    this.db.exec("BEGIN");
    try { const result = fn(); this.db.exec("COMMIT"); return result; }
    catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
  }

  indexFile(rel, text, stat, hash) {
    const parsed = parseFile(rel, text);
    const lines = String(text || "").split("\n").length;
    const safe = (value) => String(value == null ? "" : value);
    const safeLine = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    this.tx(() => {
      for (const [table, column] of [["files", "path"], ["symbols", "path"], ["edges", "from_path"], ["features", "path"], ["endpoints", "file"], ["commands", "file"], ["envvars", "file"], ["errors", "file"], ["search", "path"]]) {
        this.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(rel);
      }
      this.prepare("INSERT INTO files(path,hash,size,mtime,language,lines,indexed_at) VALUES (?,?,?,?,?,?,?)")
        .run(rel, safe(hash), Number(stat.size) || Buffer.byteLength(text || ""), Math.floor(Number(stat.mtimeMs) || Date.now()), config.languageOf(rel), lines, Date.now());
      for (const symbol of parsed.symbols) this.prepare("INSERT INTO symbols(path,name,kind,line,signature,exported) VALUES (?,?,?,?,?,?)").run(rel, safe(symbol.name), safe(symbol.kind), safeLine(symbol.line), safe(symbol.signature), symbol.exported ? 1 : 0);
      for (const edge of parsed.edges) this.prepare("INSERT INTO edges(from_path,to_path,kind) VALUES (?,?,?)").run(rel, safe(edge.to), safe(edge.kind));
      for (const feature of parsed.features) this.prepare("INSERT OR IGNORE INTO features(name,kind,path,line,detail) VALUES (?,?,?,?,?)").run(safe(feature.name), safe(feature.kind), rel, safeLine(feature.line), safe(feature.detail));
      for (const endpoint of parsed.endpoints) this.prepare("INSERT INTO endpoints(method,path,file,line,handler) VALUES (?,?,?,?,?)").run(safe(endpoint.method), safe(endpoint.path), rel, safeLine(endpoint.line), safe(endpoint.handler));
      for (const command of parsed.commands) this.prepare("INSERT INTO commands(name,file,line,description) VALUES (?,?,?,?)").run(safe(command.name), rel, safeLine(command.line), safe(command.description));
      for (const env of parsed.envvars) this.prepare("INSERT INTO envvars(name,file,line) VALUES (?,?,?)").run(safe(env.name), rel, safeLine(env.line));
      for (const error of parsed.errors) this.prepare("INSERT INTO errors(file,line,kind,message) VALUES (?,?,?,?)").run(rel, safeLine(error.line), safe(error.kind), safe(error.message));
      const body = [rel, parsed.symbols.map((item) => `${item.kind} ${item.name}`).join(" "), text.slice(0, 24000)].join("\n");
      this.prepare("INSERT INTO search(path,kind,name,body) VALUES (?,?,?,?)").run(rel, config.languageOf(rel), rel, safe(body));
    });
    return parsed;
  }

  removeFile(rel) {
    this.tx(() => {
      for (const [table, column] of [["files", "path"], ["symbols", "path"], ["edges", "from_path"], ["features", "path"], ["endpoints", "file"], ["commands", "file"], ["envvars", "file"], ["errors", "file"], ["search", "path"]]) {
        this.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(rel);
      }
    });
  }

  getFile(rel) { return this.prepare("SELECT * FROM files WHERE path = ?").get(rel) || null; }
  files() { return this.prepare("SELECT path, hash, size, mtime, language, lines FROM files ORDER BY path").all(); }
  features(limit = 80) { return this.prepare("SELECT name,kind,path,line,detail FROM features ORDER BY CASE kind WHEN 'module' THEN 0 WHEN 'endpoint' THEN 1 WHEN 'command' THEN 2 WHEN 'config' THEN 3 ELSE 4 END, name LIMIT ?").all(Number(limit) || 80); }
  modules(limit = 40) { return this.prepare("SELECT name,kind,path,line,detail FROM features WHERE kind = 'module' ORDER BY name LIMIT ?").all(Number(limit) || 40); }
  symbols(limit = 40) { return this.prepare("SELECT name,kind,path,line,signature AS detail FROM symbols ORDER BY name LIMIT ?").all(Number(limit) || 40); }
  featureKinds() { return this.prepare("SELECT kind, COUNT(*) AS count FROM features GROUP BY kind ORDER BY count DESC").all(); }
  endpoints(limit = 40) { return this.prepare("SELECT method,path,file,line,handler FROM endpoints ORDER BY path LIMIT ?").all(Number(limit) || 40); }
  commands(limit = 40) { return this.prepare("SELECT name,file,line,description FROM commands ORDER BY name LIMIT ?").all(Number(limit) || 40); }
  errors(limit = 40) { return this.prepare("SELECT file,line,kind,message FROM errors ORDER BY file, line LIMIT ?").all(Number(limit) || 40); }
  recent(limit = 12) { return this.prepare("SELECT path,mtime,size FROM files ORDER BY mtime DESC LIMIT ?").all(Number(limit) || 12); }
  recentFeatures(limit = 20) { return this.prepare("SELECT f.name,f.kind,f.path,f.line,f.detail FROM features f JOIN files fi ON fi.path = f.path ORDER BY fi.mtime DESC, f.name LIMIT ?").all(Number(limit) || 20); }

  stats() {
    const count = (table) => Number(this.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
    const dbBytes = (() => { try { return fs.statSync(this.file).size; } catch { return 0; } })();
    const walBytes = (() => { try { return fs.statSync(`${this.file}-wal`).size; } catch { return 0; } })();
    return { files: count("files"), symbols: count("symbols"), features: count("features"), endpoints: count("endpoints"), commands: count("commands"), envvars: count("envvars"), errors: count("errors"), dbBytes, walBytes };
  }

  search(query, limit = 8) {
    const match = sanitizeQuery(query);
    if (!match) return [];
    try {
      return this.prepare("SELECT path, kind, name, snippet(search, 3, '[', ']', '…', 12) AS snippet, bm25(search) AS score FROM search WHERE search MATCH ? ORDER BY score LIMIT ?").all(match, Number(limit) || 8);
    } catch {
      const like = `%${String(query || "").replace(/[%_]/g, "")}%`;
      return this.prepare("SELECT path, kind, name, substr(body,1,240) AS snippet, 0 AS score FROM search WHERE body LIKE ? LIMIT ?").all(like, Number(limit) || 8);
    }
  }

  setMeta(key, value) { this.prepare("INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value)); }
  getMeta(key) { const row = this.prepare("SELECT value FROM meta WHERE key = ?").get(key); return row ? row.value : null; }
  setCommits(commits) {
    this.tx(() => {
      this.prepare("DELETE FROM commits").run();
      for (const commit of commits || []) this.prepare("INSERT INTO commits(hash,date,subject) VALUES (?,?,?)").run(commit.hash, commit.date || "", commit.subject || "");
    });
  }
  commits(limit = 5) { return this.prepare("SELECT hash,date,subject FROM commits ORDER BY id DESC LIMIT ?").all(Number(limit) || 5); }

  close() {
    if (this.db) {
      try { this.db.close(); } catch {}
      this.db = null;
      this.statements.clear();
    }
  }
}

module.exports = { KnowledgeGraph, parseFile, tokenize, sanitizeQuery, STOP_WORDS };
