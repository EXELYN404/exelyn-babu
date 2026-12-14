"use strict";

const fs = require("fs");
const path = require("path");
const config = require("./config");
const { hashText } = require("./hasher");
const { KnowledgeGraph } = require("./knowledge_graph");
const { AmbientWatcher } = require("./watcher");
const { installGitHooks } = require("./git_hooks");
const { precompute } = require("./precomputer");
const { buildBlock } = require("./context_injector");

class AmbientEngine {
  constructor(options = {}) {
    this.workspace = path.resolve(options.workspace || process.cwd());
    this.stateDir = config.stateDir(this.workspace);
    this.debounceMs = Number(options.debounceMs) || config.debounceMs();
    this.graph = new KnowledgeGraph(path.join(this.stateDir, "living_graph.db"));
    this.watcher = null;
    this.active = false;
    this.scanning = null;
    this.lastIndexMs = 0;
    this.lastReason = "boot";
    this.startedAt = Date.now();
    this.snapshotCache = {};
    this.hookResults = [];
  }

  init(options = {}) {
    fs.mkdirSync(this.stateDir, { recursive: true });
    this.graph.open();
    this.hookResults = installGitHooks(this.workspace);
    this.active = true;
    if (options.cold !== false) this.scan("cold-start");
    this.watcher = new AmbientWatcher(this.workspace, { debounceMs: this.debounceMs });
    this.watcher.on("change", (event) => this.schedule(event.reason || "file-change"));
    this.watcher.on("git", () => this.schedule("git-hook"));
    this.watcher.on("warning", (error) => this.log(`watcher warning: ${error.message}`));
    this.watcher.start();
    this.writeStatus();
    return this;
  }

  log(message) {
    try {
      fs.appendFileSync(path.join(this.stateDir, "ambient.log"), `${new Date().toISOString()} ${message}\n`);
    } catch {}
  }

  schedule(reason) {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      try { this.scan(reason); } catch (error) { this.log(`scan failed: ${error.stack || error.message}`); }
    }, 60);
    if (this.scanTimer.unref) this.scanTimer.unref();
  }

  scan(reason = "manual") {
    if (this.scanning) return this.scanning;
    const started = Date.now();
    this.lastReason = reason;
    const seen = new Set();
    let indexed = 0;
    let unchanged = 0;
    let removed = 0;
    let skipped = 0;
    let truncated = false;
    try {
      const walked = config.walkFiles(this.workspace);
      truncated = walked.truncated;
      for (const entry of walked.files) {
        seen.add(entry.rel);
        let text;
        try { text = fs.readFileSync(entry.abs, "utf8"); } catch { skipped += 1; continue; }
        const hash = hashText(text);
        const previous = this.graph.getFile(entry.rel);
        if (previous && previous.hash === hash) { unchanged += 1; continue; }
        this.graph.indexFile(entry.rel, text, entry, hash);
        indexed += 1;
      }
      for (const row of this.graph.files()) {
        if (!seen.has(row.path)) { this.graph.removeFile(row.path); removed += 1; }
      }
      this.lastIndexMs = Date.now() - started;
      this.graph.setMeta("last_index_ms", this.lastIndexMs);
      this.graph.setMeta("last_index_reason", reason);
      this.graph.setMeta("truncated", truncated ? "1" : "0");
      const computed = precompute(this.graph, { workspace: this.workspace });
      this.snapshotCache = {};
      this.writeStatus({ indexed, unchanged, removed, skipped, truncated, precomputeMs: computed.indexMs });
      return { ok: true, indexed, unchanged, removed, skipped, truncated, indexMs: this.lastIndexMs, files: this.graph.stats().files };
    } catch (error) {
      this.log(`scan error: ${error.stack || error.message}`);
      this.writeStatus({ error: error.message });
      return { ok: false, error: error.message, indexed, unchanged, removed, skipped, truncated };
    } finally {
      this.scanning = null;
    }
  }

  context(query, options = {}) {
    return buildBlock(query, {
      workspace: this.workspace,
      graph: this.graph,
      cache: this.snapshotCache,
      ...options,
    });
  }

  status() {
    const stats = this.graph.stats();
    return {
      active: this.active,
      workspace: this.workspace,
      stateDir: this.stateDir,
      files: stats.files,
      symbols: stats.symbols,
      features: stats.features,
      endpoints: stats.endpoints,
      commands: stats.commands,
      errors: stats.errors,
      dbBytes: stats.dbBytes,
      walBytes: stats.walBytes,
      lastIndexMs: this.lastIndexMs,
      lastReason: this.lastReason,
      uptimeMs: Date.now() - this.startedAt,
      truncated: this.graph.getMeta("truncated") === "1",
      ready: fs.existsSync(path.join(this.stateDir, "ambient_snapshot.md")),
      hooks: this.hookResults,
    };
  }

  writeStatus(extra = {}) {
    const payload = { ...this.status(), ...extra, updatedAt: new Date().toISOString() };
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      const temp = path.join(this.stateDir, `status.${process.pid}.tmp`);
      fs.writeFileSync(temp, JSON.stringify(payload, null, 2));
      fs.renameSync(temp, path.join(this.stateDir, "status.json"));
    } catch {}
    return payload;
  }

  close() {
    this.active = false;
    if (this.watcher) this.watcher.stop();
    this.watcher = null;
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.writeStatus({ active: false });
    try { this.graph.close(); } catch {}
  }
}

let current = null;
let readGraph = null;
let readGraphWorkspace = null;

function enabled() {
  return config.enabled();
}

function status(workspace) {
  if (current && (!workspace || path.resolve(workspace) === current.workspace)) return current.status();
  try {
    const file = path.join(config.stateDir(workspace || process.cwd()), "status.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const snapshot = path.join(config.stateDir(workspace || process.cwd()), "ambient_snapshot.md");
    return { ...parsed, active: Boolean(parsed.active), ready: Boolean(parsed.ready || fs.existsSync(snapshot)), cached: true };
  } catch {
    return { active: false, files: 0, symbols: 0, features: 0, lastIndexMs: 0 };
  }
}

function statusLine(workspace) {
  let s = status(workspace);
  if (!s.active) {
    try {
      const managed = require("./daemon_manager").status({ workspace: workspace || process.cwd() });
      if (managed.active) s = managed;
    } catch {}
  }
  if (!s.active) return "[Ambient Engine: Inactive]";
  const index = s.files ? `Indexed ${s.files} files in ${Math.round(s.lastIndexMs || 0)}ms` : "Indexing";
  const world = !s.files ? "Starting" : (s.lastReason === "cold-start" ? "Ready" : "Up-to-date");
  return `[Ambient Engine: Active | ${index} | World Model: ${world}]`;
}

async function start(options = {}) {
  if (!enabled()) return status(options.workspace);
  const workspace = path.resolve(options.workspace || process.cwd());
  if (current && current.workspace === workspace) return current.status();
  if (options.daemon && process.env.EXELYN_AMBIENT_DAEMON !== "0") {
    const manager = require("./daemon_manager");
    const started = manager.start({ workspace, debounceMs: options.debounceMs });
    if (started && started.ok && started.active !== false) return started;
  }
  current = new AmbientEngine({ workspace, debounceMs: options.debounceMs });
  current.init({ cold: options.cold !== false });
  return current.status();
}

async function ensure(options = {}) {
  if (!enabled()) return status(options.workspace);
  const workspace = path.resolve(options.workspace || process.cwd());
  if (current && current.workspace === workspace) return current.status();
  if (process.env.EXELYN_AMBIENT_DAEMON !== "0") {
    const manager = require("./daemon_manager");
    const existing = manager.status({ workspace });
    if (!existing.active) {
      const started = manager.start({ workspace, debounceMs: options.debounceMs });
      if (!started || started.ok === false || started.active === false) {
        return start({ ...options, daemon: false });
      }
    }
    const deadline = Date.now() + Math.max(1000, Number(options.waitMs) || 5000);
    while (Date.now() < deadline) {
      const now = manager.status({ workspace });
      if (now.active && now.ready) return now;
      if (!now.active) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const now = manager.status({ workspace });
    if (now.active) return now;
    return start({ ...options, daemon: false });
  }
  return start({ ...options, daemon: false });
}

function context(query, options = {}) {
  const workspace = path.resolve(options.workspace || (current && current.workspace) || process.cwd());
  if (current && current.workspace === workspace) return current.context(query, options);
  if (!readGraph || readGraphWorkspace !== workspace) {
    readGraph = new KnowledgeGraph(path.join(config.stateDir(workspace), "living_graph.db"));
    try { readGraph.open(); readGraphWorkspace = workspace; } catch { readGraph = null; readGraphWorkspace = null; }
  }
  return buildBlock(query, { workspace, graph: readGraph, cache: options.cache || {} });
}

function close() {
  if (current) { current.close(); current = null; }
  if (readGraph) { try { readGraph.close(); } catch {} readGraph = null; }
}

module.exports = {
  AmbientEngine, start, ensure, context, status, statusLine, close, enabled,
  config,
};
