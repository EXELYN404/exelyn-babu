'use strict';

// EX-Graph engine: zero-config codebase knowledge graph. It loads the saved
// index, re-parses only the files whose SHA-256 changed, and answers the four
// agent queries (search, neighbors, trace, overview).
const path = require('path');
const { spawn } = require('child_process');

const scanner = require('./scanner');
const storage = require('./storage');
const graphLib = require('./graph');
const parsers = require('./parsers');

const FRESH_MS = Number(process.env.EX_GRAPH_FRESH_MS) || 10000;

function disabled() {
  const value = String(process.env.EX_GRAPH || process.env.EXELYN_EX_GRAPH || '').toLowerCase();
  return value === '0' || value === 'off' || value === 'false';
}

class EXGraphEngine {
  constructor(options = {}) {
    this.root = path.resolve(options.root || process.cwd());
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    this.listeners = new Set();
    this.data = null;
    this.graph = null;
    this.syncing = null;
    this.lastError = '';
    this.state = 'idle';
    this.loaded = false;
  }

  emit(event) {
    if (this.onEvent) {
      try { this.onEvent(event); } catch {}
    }
    for (const listener of this.listeners) {
      try { listener(event); } catch {}
    }
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  log(message) {
    this.emit({ type: 'ex_graph:log', line: `[EX-Graph] ${message}` });
  }

  load() {
    if (this.loaded) return this;
    this.data = storage.load(this.root) || storage.emptyGraph(this.root);
    this.rebuild();
    this.loaded = true;
    return this;
  }

  // Cheap status without decoding the whole index.
  head() {
    if (this.loaded) return this.status();
    if (!this._head) this._head = storage.header(this.root) || { files: 0, nodes: 0, edges: 0, updated_at: '', last_sync_ms: 0 };
    return this._head;
  }

  rebuild() {
    this.graph = graphLib.build(this.data.files || {});
    return this.graph;
  }

  status() {
    const head = this.loaded ? null : this.head();
    if (!this.loaded) {
      const ageMs = head.updated_at ? Date.now() - Date.parse(head.updated_at) : Infinity;
      return {
        ok: true,
        workspace: this.root,
        state: this.state,
        files: head.files,
        nodes: head.nodes,
        edges: head.edges,
        updated_at: head.updated_at,
        age_ms: Number.isFinite(ageMs) ? ageMs : null,
        last_sync_ms: head.last_sync_ms,
        parser: '',
        stale: !Number.isFinite(ageMs) || ageMs > FRESH_MS,
        error: this.lastError,
        label: `⬡ EX-Graph: ${head.nodes} nodes | ${head.edges} edges`,
      };
    }
    const files = Object.keys(this.data.files || {}).length;
    const nodes = this.graph ? this.graph.nodes.length : 0;
    const edges = this.graph ? this.graph.edges.length : 0;
    const updatedAt = this.data ? this.data.updated_at : '';
    const ageMs = updatedAt ? Date.now() - Date.parse(updatedAt) : Infinity;
    return {
      ok: true,
      workspace: this.root,
      state: this.state,
      files,
      nodes,
      edges,
      updated_at: updatedAt,
      age_ms: Number.isFinite(ageMs) ? ageMs : null,
      last_sync_ms: this.data ? this.data.last_sync_ms || 0 : 0,
      parser: this.data && this.data.parser ? this.data.parser : '',
      stale: !Number.isFinite(ageMs) || ageMs > FRESH_MS,
      error: this.lastError,
      label: `⬡ EX-Graph: ${nodes} nodes | ${edges} edges`,
    };
  }

  // Hash-and-parse pass. Files whose SHA-256 matches the stored value are
  // skipped entirely, so a sync after one edit touches exactly one file.
  async syncGraph(options = {}) {
    if (disabled()) return { ok: false, skipped: true, reason: 'disabled' };
    if (this.syncing) return this.syncing;
    this.syncing = this._sync(options).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  async _sync(options = {}) {
    this.load();
    const started = Date.now();
    const root = this.root;
    const hasLock = storage.lock(root);
    if (!hasLock) {
      // Another process is indexing right now: use what we have.
      this.state = 'ready';
      return { ok: true, skipped: true, reason: 'locked', ...this.status() };
    }
    this.state = 'indexing';
    this.emit({ type: 'ex_graph:sync_start', workspace: root });
    const previous = this.data.files || {};
    const next = {};
    const files = scanner.walk(root, { maxFiles: options.maxFiles });
    let parsed = 0;
    let unchanged = 0;
    let removed = 0;
    const errors = [];
    try {
      for (const entry of files) {
        const info = scanner.hashFile(entry.abs);
        if (!info) continue;
        const prior = previous[entry.path];
        if (prior && prior.hash === info.hash && Array.isArray(prior.nodes)) {
          next[entry.path] = prior;
          unchanged += 1;
          continue;
        }
        try {
          const result = await parsers.parseFile(entry.language, info.content, entry.path);
          const seenRefs = new Set();
          const refs = [];
          for (const ref of result.refs || []) {
            const key = `${ref.kind}|${ref.from}|${ref.name}`;
            if (seenRefs.has(key)) continue;
            seenRefs.add(key);
            refs.push(ref);
          }
          next[entry.path] = {
            hash: info.hash,
            mtime: info.mtime,
            size: info.size,
            language: entry.language,
            parser: result.parser,
            lines: info.content.split('\n').length,
            nodes: result.nodes || [],
            imports: result.imports || [],
            refs,
          };
          parsed += 1;
        } catch (error) {
          errors.push(`${entry.path}: ${error.message}`);
          next[entry.path] = { ...(prior || {}), hash: info.hash, mtime: info.mtime, size: info.size, language: entry.language, nodes: prior ? prior.nodes : [], imports: prior ? prior.imports : [], refs: prior ? prior.refs : [] };
        }
      }
      for (const relPath of Object.keys(previous)) {
        if (!next[relPath]) removed += 1;
      }
      this.data = {
        ...storage.emptyGraph(root),
        created_at: this.data.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
        last_sync_ms: Date.now() - started,
        files: next,
      };
      this.rebuild();
      this.data.stats = { files: Object.keys(next).length, nodes: this.graph.nodes.length, edges: this.graph.edges.length };
      this._head = null;
      const saved = storage.save(root, this.data);
      storage.ensureGitignore(root);
      this.state = 'ready';
      this.lastError = '';
      const status = this.status();
      const message = `Mapped ${status.nodes} nodes & ${status.edges} edges`;
      this.log(`${message}${parsed ? ` · parsed ${parsed}` : ''}${removed ? ` · removed ${removed}` : ''} · ${Date.now() - started}ms`);
      this.emit({
        type: 'ex_graph:sync_done',
        ...status,
        parsed,
        unchanged,
        removed,
        bytes: saved.bytes,
        message,
        errors: errors.slice(0, 10),
      });
      return { ok: true, parsed, unchanged, removed, ...status, bytes: saved.bytes, errors };
    } finally {
      if (hasLock) storage.unlock(root);
      if (this.state === 'indexing') this.state = 'ready';
    }
  }

  // Tools call this before answering: it keeps the graph usable when the
  // background worker has not finished yet.
  async ensureReady(options = {}) {
    this.load();
    const maxWaitMs = Number(options.maxWaitMs) || 15000;
    const hasNodes = this.graph && this.graph.nodes.length > 0;
    if (hasNodes && !this.status().stale) return this;
    const run = this.syncGraph();
    await Promise.race([run, new Promise((resolve) => setTimeout(resolve, maxWaitMs))]);
    return this;
  }

  search(query, options = {}) {
    this.load();
    return graphLib.search(this.graph, query, options);
  }

  neighbors(nodeId, options = {}) {
    this.load();
    return graphLib.neighbors(this.graph, nodeId, options);
  }

  tracePath(source, target) {
    this.load();
    return graphLib.tracePath(this.graph, source, target);
  }

  overview(options = {}) {
    this.load();
    const result = graphLib.overview(this.graph, options);
    return { ...result, status: this.status() };
  }

  // Payload for the web canvas: cap the node count and keep the hubs.
  // File-level architecture view: symbols collapse into their files so the
  // canvas shows how modules depend on each other instead of a symbol hairball.
  fileSnapshot(options = {}) {
    const limit = Math.max(10, Math.min(2000, Number(options.limit) || 160));
    const weight = new Map();
    const bump = (a, b) => {
      const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
      weight.set(key, (weight.get(key) || 0) + 1);
    };
    const fileOf = (id) => String(id || '').split('#')[0];
    const totals = new Map();
    for (const edge of this.graph.edges) {
      if (edge.type === 'DEFINES') continue;
      const a = fileOf(edge.from);
      const b = fileOf(edge.to);
      if (!a || !b || a === b) continue;
      bump(a, b);
      totals.set(a, (totals.get(a) || 0) + 1);
      totals.set(b, (totals.get(b) || 0) + 1);
    }
    const keep = new Set(
      [...totals.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([file]) => file)
    );
    const nodes = [...keep].map((file) => {
      const record = this.data.files[file];
      const name = file.split('/').pop();
      return {
        id: file,
        name,
        label: file.split('/').slice(-2).join('/'),
        type: 'file',
        file_path: file,
        start_line: 1,
        end_line: record ? record.lines : 0,
        signature: `${file} · ${record ? (record.nodes || []).length : 0} symbols`,
        degree: totals.get(file) || 0,
      };
    });
    const edges = [];
    for (const [key, count] of weight) {
      const [a, b] = key.split('\u0000');
      if (!keep.has(a) || !keep.has(b)) continue;
      edges.push({ source: a, target: b, type: 'DEPENDS', weight: count });
    }
    return { ok: true, status: this.status(), level: 'file', nodes, edges, truncated: keep.size < totals.size, total: totals.size };
  }

  snapshot(options = {}) {
    this.load();
    if (options.level === 'file') return this.fileSnapshot(options);
    const limit = Math.max(20, Math.min(2000, Number(options.limit) || 400));
    const status = this.status();
    if (this.graph.nodes.length <= limit) {
      return {
        ok: true,
        status,
        level: 'symbol',
        nodes: this.graph.nodes.map((node) => ({ ...graphLib.compactNode(node), degree: 0 })),
        edges: this.graph.edges.map((edge) => ({ source: edge.from, target: edge.to, type: edge.type, line: edge.line })),
        truncated: false,
        total: this.graph.nodes.length,
      };
    }
    const degree = new Map();
    for (const edge of this.graph.edges) {
      degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
      degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
    }
    const keep = new Set(
      [...this.graph.nodes]
        .sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0))
        .slice(0, limit)
        .map((node) => node.id)
    );
    const nodes = this.graph.nodes
      .filter((node) => keep.has(node.id))
      .map((node) => ({ ...graphLib.compactNode(node), degree: degree.get(node.id) || 0 }));
    const edges = this.graph.edges
      .filter((edge) => keep.has(edge.from) && keep.has(edge.to))
      .map((edge) => ({ source: edge.from, target: edge.to, type: edge.type, line: edge.line }));
    return { ok: true, status, nodes, edges, truncated: true, total: this.graph.nodes.length };
  }
}

/* --------------------------- process-wide registry --------------------------- */

const engines = new Map();
let backgroundSpawned = new Set();

function workerPath() {
  return path.join(__dirname, 'worker.js');
}

function spawnBackgroundSync(root) {
  if (disabled()) return false;
  const key = path.resolve(root);
  if (backgroundSpawned.has(key)) return false;
  backgroundSpawned.add(key);
  try {
    const child = spawn(process.execPath, [workerPath(), key], {
      cwd: key,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, EX_GRAPH_WORKER: '1' },
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function get(root, options = {}) {
  const key = path.resolve(root || process.cwd());
  if (!engines.has(key)) engines.set(key, new EXGraphEngine({ root: key, ...options }));
  const engine = engines.get(key);
  if (options.onEvent && !engine.onEvent) engine.onEvent = options.onEvent;
  return engine;
}

// Zero-config entry point: load whatever is saved, then make sure a fresh
// index exists in the background so the first turn is never blocked.
function bootstrap(root, options = {}) {
  if (disabled()) return null;
  const engine = get(root, options);
  const status = engine.status();
  const missing = !status.nodes;
  if (missing) {
    if (options.inline) engine.syncGraph().catch(() => {});
    else if (!spawnBackgroundSync(engine.root)) engine.syncGraph().catch(() => {});
  } else if (status.stale && options.background !== false) {
    spawnBackgroundSync(engine.root);
  }
  return engine;
}

function reset() {
  engines.clear();
  backgroundSpawned = new Set();
}

module.exports = { EXGraphEngine, get, bootstrap, spawnBackgroundSync, reset, disabled, FRESH_MS };
