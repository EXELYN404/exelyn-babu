#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { AmbientEngine } = require("../core/ambient_engine");

const args = process.argv.slice(2);
const wsIndex = args.indexOf("--workspace");
const workspace = path.resolve(wsIndex >= 0 ? args[wsIndex + 1] : path.join(__dirname, ".."));
const stateDir = process.env.EXELYN_AMBIENT_STATE_DIR || path.join(workspace, ".agents", "ambient_state");

function removeState() {
  for (const name of ["living_graph.db", "living_graph.db-wal", "living_graph.db-shm", "world_model.json", "ambient_snapshot.md", "status.json"]) {
    try { fs.rmSync(path.join(stateDir, name), { force: true }); } catch {}
  }
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))] || 0;
  return { min: sorted[0] || 0, p50: pick(0.5), p95: pick(0.95), max: sorted[sorted.length - 1] || 0 };
}

async function run() {
  removeState();
  const before = process.memoryUsage();
  const started = Date.now();
  const engine = new AmbientEngine({ workspace, debounceMs: 750 });
  engine.init({ cold: true });
  const coldMs = Date.now() - started;
  const after = process.memoryUsage();

  const queries = [
    "fitur apa saja yang sudah ada?",
    "bagaimana cara kerja ambient engine?",
    "apa perubahan terakhir?",
    "apakah ada TODO atau error?",
    "cara kerja memory engine",
    "api endpoint",
  ];
  const latencies = [];
  let contextChars = 0;
  let hits = 0;
  for (let round = 0; round < 5; round += 1) {
    for (const query of queries) {
      const t = process.hrtime.bigint();
      const result = engine.context(query);
      latencies.push(Number(process.hrtime.bigint() - t) / 1e6);
      contextChars = Math.max(contextChars, result.text.length);
      hits = Math.max(hits, result.hits);
    }
  }

  const dummy = path.join(workspace, "core", "ambient_engine", "feature_benchmark_dummy.js");
  const dummyRel = path.relative(workspace, dummy).replace(/\\/g, "/");
  fs.writeFileSync(dummy, '"use strict";\nfunction ambientBenchmarkDummyFeature() { return process.env.AMBIENT_BENCHMARK_DUMMY; }\nmodule.exports = { ambientBenchmarkDummyFeature };\n');
  const mutationStart = Date.now();
  let mutationVisible = false;
  let snapshotVisible = false;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const text = fs.existsSync(path.join(stateDir, "ambient_snapshot.md"))
      ? fs.readFileSync(path.join(stateDir, "ambient_snapshot.md"), "utf8")
      : "";
    mutationVisible = engine.graph.features(100000).some((item) => item.name === "ambientBenchmarkDummyFeature" && item.path === dummyRel);
    snapshotVisible = text.includes(dummyRel);
    if (mutationVisible && snapshotVisible) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const mutationMs = Date.now() - mutationStart;
  fs.unlinkSync(dummy);
  const removalStart = Date.now();
  let removalVisible = true;
  const removalDeadline = Date.now() + 4000;
  while (Date.now() < removalDeadline) {
    removalVisible = engine.graph.features(100000).some((item) => item.name === "ambientBenchmarkDummyFeature" && item.path === dummyRel);
    if (!removalVisible) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const removalMs = Date.now() - removalStart;
  const finalStatus = engine.status();
  const latency = stats(latencies);
  const report = {
    generatedAt: new Date().toISOString(),
    workspace,
    stateDir,
    coldStartMs: coldMs,
    indexMs: finalStatus.lastIndexMs,
    files: finalStatus.files,
    symbols: finalStatus.symbols,
    features: finalStatus.features,
    endpoints: finalStatus.endpoints,
    commands: finalStatus.commands,
    errors: finalStatus.errors,
    dbBytes: finalStatus.dbBytes,
    walBytes: finalStatus.walBytes,
    heapBeforeMB: Number((before.heapUsed / 1048576).toFixed(1)),
    heapAfterMB: Number((after.heapUsed / 1048576).toFixed(1)),
    rssAfterMB: Number((after.rss / 1048576).toFixed(1)),
    queryLatencyMs: latency,
    queryRuns: latencies.length,
    maxContextChars: contextChars,
    maxHits: hits,
    mutationMs,
    mutationVisible,
    snapshotVisible,
    removalMs,
    removalVisible,
    hooks: finalStatus.hooks,
  };
  engine.close();
  return report;
}

run().then((report) => {
  const outputDir = path.join(workspace, "memory", "benchmarks");
  try {
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, "ambient-benchmark.json"), JSON.stringify(report, null, 2));
  } catch {}
  console.log(JSON.stringify(report, null, 2));
  if (!report.mutationVisible || !report.snapshotVisible || report.removalVisible) process.exitCode = 1;
}).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
