"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("./config");
const { merkleRoot } = require("./hasher");

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, String(text));
  fs.renameSync(temp, file);
}

function gitInfo(workspace) {
  const cwd = path.resolve(workspace || process.cwd());
  const run = (args) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 2500, stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  const commits = run(["log", "-8", "--pretty=%h%x09%ad%x09%s", "--date=short"])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, date, ...rest] = line.split("\t");
      return { hash, date, subject: rest.join("\t") };
    });
  const status = run(["status", "--short"]).split("\n").filter(Boolean).slice(0, 20);
  const diff = run(["diff", "--stat"]).split("\n").filter(Boolean).slice(-8);
  return { commits, status, diff };
}

function topGroups(files, depth = 1) {
  const groups = new Map();
  for (const file of files) {
    const rel = String(file.path || file.rel || "");
    const parts = rel.split("/");
    const key = parts.length > depth ? parts.slice(0, depth).join("/") : "(root)";
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([name, files]) => ({ name, files }));
}

function compactFeature(feature) {
  return { name: feature.name, kind: feature.kind, path: feature.path, line: feature.line, detail: String(feature.detail || "").slice(0, 180) };
}

function buildWorldModel(graph, options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const files = graph.files();
  const features = graph.features(140).map(compactFeature);
  const modules = graph.modules(24).map(compactFeature);
  const symbols = graph.symbols(24).map(compactFeature);
  const endpoints = graph.endpoints(40);
  const commands = graph.commands(40);
  const errors = graph.errors(40);
  const commits = graph.commits(8);
  const recent = graph.recent(12).map((item) => ({ path: item.path, mtime: item.mtime, size: item.size }));
  const recentFeatures = graph.recentFeatures(24).map(compactFeature);
  const stats = graph.stats();
  const capabilityMatrix = graph.featureKinds().map((row) => ({ kind: row.kind, count: row.count }));
  const faq = [
    { q: "fitur apa saja yang sudah ada?", a: `${stats.features || features.length} fitur terindeks (${capabilityMatrix.slice(0, 6).map((item) => `${item.kind}=${item.count}`).join(", ")}).` },
    { q: "bagaimana cara kerja modul X?", a: "Buka snapshot bagian MODULES/SYMBOLS, lalu gunakan symbol path untuk membaca file terkait. Gunakan grep hanya untuk detail baris yang tidak tercakup." },
    { q: "apa perubahan terakhir?", a: commits.length ? commits.slice(0, 3).map((item) => `${item.hash} ${item.subject}`).join(" | ") : "Belum ada commit yang terdeteksi." },
    { q: "apakah ada error atau TODO yang belum selesai?", a: errors.length ? `${errors.length} item: ${errors.slice(0, 4).map((item) => `${item.file}:${item.line} ${item.kind}`).join(", ")}` : "Tidak ada TODO/error terindeks." },
  ];
  return {
    version: 1,
    status: "up-to-date",
    generatedAt: new Date().toISOString(),
    workspace,
    stats,
    merkleRoot: merkleRoot(files.map((item) => ({ rel: item.path, hash: item.hash }))),
    architecture: { groups: topGroups(files), modules },
    features,
    symbols,
    recentFeatures,
    endpoints,
    commands,
    errors,
    recent,
    commits,
    git: options.git || gitInfo(workspace),
    capabilityMatrix,
    faq,
    snapshot: path.join(config.stateDir(workspace), "ambient_snapshot.md"),
  };
}

function snapshotText(world) {
  const lines = [];
  const stats = world.stats || {};
  lines.push("# Ambient Project State");
  lines.push("");
  lines.push(`Generated: ${world.generatedAt}`);
  lines.push(`Workspace: ${world.workspace}`);
  lines.push(`Index: ${stats.files || 0} files · ${stats.symbols || 0} symbols · ${stats.features || 0} features · ${stats.endpoints || 0} endpoints · ${stats.commands || 0} commands`);
  lines.push(`Merkle: ${world.merkleRoot}`);
  lines.push("");
  lines.push("## Architecture");
  for (const group of (world.architecture?.groups || []).slice(0, 10)) lines.push(`- ${group.name}: ${group.files} files`);
  lines.push("");
  lines.push("## Modules");
  for (const module of (world.architecture?.modules || []).slice(0, 24)) lines.push(`- ${module.name} → ${module.path}`);
  lines.push("");
  lines.push("## Symbols");
  for (const symbol of (world.symbols || []).slice(0, 24)) lines.push(`- [${symbol.kind}] ${symbol.name} · ${symbol.path}:${symbol.line}`);
  lines.push("");
  lines.push("## Feature Registry");
  for (const row of (world.capabilityMatrix || []).slice(0, 10)) lines.push(`- ${row.kind}: ${row.count}`);
  lines.push("");
  lines.push("## Recently Changed Features");
  for (const feature of (world.recentFeatures || []).slice(0, 16)) lines.push(`- [${feature.kind}] ${feature.name} · ${feature.path}:${feature.line}`);
  lines.push("");
  lines.push("## API Endpoints");
  if (!(world.endpoints || []).length) lines.push("- (none detected)");
  for (const endpoint of (world.endpoints || []).slice(0, 24)) lines.push(`- ${endpoint.method} ${endpoint.path} · ${endpoint.file}:${endpoint.line}`);
  lines.push("");
  lines.push("## CLI Commands");
  if (!(world.commands || []).length) lines.push("- (none detected)");
  for (const command of (world.commands || []).slice(0, 16)) lines.push(`- ${command.name} · ${command.file}:${command.line}`);
  lines.push("");
  lines.push("## Recent Activity");
  for (const commit of (world.commits || []).slice(0, 5)) lines.push(`- ${commit.hash} ${commit.subject}`);
  for (const file of (world.recent || []).slice(0, 8)) lines.push(`- recent file: ${file.path}`);
  lines.push("");
  lines.push("## Open Items");
  if (!(world.errors || []).length) lines.push("- No indexed TODO/FIXME/error.");
  for (const error of (world.errors || []).slice(0, 16)) lines.push(`- ${error.file}:${error.line} [${error.kind}] ${error.message}`);
  lines.push("");
  lines.push("## FAQ");
  for (const item of (world.faq || [])) lines.push(`- Q: ${item.q} A: ${item.a}`);
  lines.push("");
  return lines.join("\n");
}

function precompute(graph, options = {}) {
  const started = Date.now();
  const world = buildWorldModel(graph, options);
  world.indexMs = Date.now() - started;
  const stateDir = config.stateDir(world.workspace);
  fs.mkdirSync(stateDir, { recursive: true });
  atomicWrite(path.join(stateDir, "world_model.json"), JSON.stringify(world, null, 2));
  atomicWrite(path.join(stateDir, "ambient_snapshot.md"), snapshotText(world));
  graph.setMeta("world_model_at", world.generatedAt);
  graph.setMeta("merkle_root", world.merkleRoot);
  return { world, indexMs: world.indexMs, snapshotBytes: Buffer.byteLength(snapshotText(world)) };
}

function readSnapshot(workspace, options = {}) {
  const file = path.join(config.stateDir(workspace), "ambient_snapshot.md");
  try {
    const stat = fs.statSync(file);
    if (options.cache && options.cache.file === file && options.cache.mtime === stat.mtimeMs) return options.cache.value;
    const value = fs.readFileSync(file, "utf8");
    if (options.cache) { options.cache.file = file; options.cache.mtime = stat.mtimeMs; options.cache.value = value; }
    return value;
  } catch {
    return "";
  }
}

module.exports = { atomicWrite, gitInfo, buildWorldModel, snapshotText, precompute, readSnapshot };
