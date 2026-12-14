"use strict";

const path = require("path");
const { readSnapshot } = require("./precomputer");
const { tokenize } = require("./knowledge_graph");

const CAP = 7200;
const RULE = "AMBIENT AWARENESS RULE: You already have full awareness of the latest project state in [AMBIENT_PROJECT_STATE]. If the answer is certainly available there, answer the user directly, accurately, and instantly WITHOUT calling list_files, find_by_name, or grep first. Use file-reading tools only when the user asks you to edit code or inspect line-level detail that is not covered by the snapshot.";

const FEATURE_INTENT = /(fitur|feature|kemampuan|capability|apa saja|sudah ada|terpasang|available)/i;
const ERROR_INTENT = /(error|todo|fixme|bug|gagal|belum selesai|open item)/i;
const ACTIVITY_INTENT = /(perubahan|commit|terakhir|recent|activity|baru saja|git)/i;
const MODULE_INTENT = /(modul|module|cara kerja|how.*work|arsitektur|architecture|struktur)/i;

function clip(value, max = 360) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function cacheFor(options) {
  if (!options.cache) options.cache = {};
  return options.cache;
}

function buildBlock(query, options = {}) {
  const started = process.hrtime.bigint();
  const workspace = path.resolve(options.workspace || process.cwd());
  const graph = options.graph;
  const snapshot = options.snapshot != null ? String(options.snapshot) : readSnapshot(workspace, { cache: cacheFor(options) });
  if (!graph && !snapshot) {
    return { text: "", latencyMs: Number(process.hrtime.bigint() - started) / 1e6, hits: 0, available: false };
  }
  const lines = [];
  lines.push("[AMBIENT_PROJECT_STATE]");
  lines.push(`workspace: ${workspace}`);
  lines.push(`snapshot: ${snapshot ? `${snapshot.length} chars` : "missing"}`);
  if (snapshot) {
    const compact = snapshot
      .replace(/^# Ambient Project State\s*/i, "")
      .replace(/\n{3,}/g, "\n\n")
      .slice(0, 4600);
    lines.push(compact.trim());
  }
  let hits = 0;
  if (graph) {
    const stats = graph.stats();
    lines.push(`live_index: files=${stats.files} symbols=${stats.symbols} features=${stats.features} endpoints=${stats.endpoints} commands=${stats.commands}`);
    const search = graph.search(query, 7);
    hits = search.length;
    if (search.length) {
      lines.push("QUERY HITS:");
      for (const hit of search) lines.push(`- ${hit.path} · ${clip(hit.snippet, 240)}`);
    }
    if (FEATURE_INTENT.test(String(query || ""))) {
      lines.push("CAPABILITY MATRIX:");
      for (const row of graph.featureKinds().slice(0, 10)) lines.push(`- ${row.kind}: ${row.count}`);
    }
    if (ERROR_INTENT.test(String(query || ""))) {
      const errors = graph.errors(12);
      lines.push(`OPEN ITEMS: ${errors.length ? "" : "none"}`);
      for (const error of errors) lines.push(`- ${error.file}:${error.line} [${error.kind}] ${clip(error.message, 220)}`);
    }
    if (ACTIVITY_INTENT.test(String(query || ""))) {
      const commits = graph.commits(5);
      if (commits.length) {
        lines.push("RECENT COMMITS:");
        for (const commit of commits) lines.push(`- ${commit.hash} ${commit.subject}`);
      }
    }
    if (MODULE_INTENT.test(String(query || ""))) {
      const modules = graph.features(24).filter((feature) => feature.kind === "module");
      if (modules.length) {
        lines.push("MODULES:");
        for (const module of modules) lines.push(`- ${module.name} → ${module.path}`);
      }
    }
  }
  lines.push(`RULE: ${RULE}`);
  lines.push("[/AMBIENT_PROJECT_STATE]");
  let text = lines.join("\n");
  if (text.length > CAP) text = `${text.slice(0, CAP)}\n… (ambient context clipped)`;
  return {
    text,
    latencyMs: Number(process.hrtime.bigint() - started) / 1e6,
    hits,
    available: true,
    snapshotChars: snapshot.length,
  };
}

function queryTerms(query) {
  return tokenize(query);
}

module.exports = { buildBlock, RULE, CAP, queryTerms };
