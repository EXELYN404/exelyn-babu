"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const STATE_REL = path.join(".agents", "ambient_state");

const IGNORE_DIRS = new Set([
  ".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "build",
  "coverage", ".next", ".nuxt", ".cache", ".exelyn", "memory", "logs",
  "output", "tmp", "temp", ".openhands", ".idea", ".vscode",
]);

const IGNORE_PREFIXES = [
  ".agents/ambient_state", ".agents/skills", ".agents/data", ".agents/skill-catalogs", ".agents/tools",
  "skills/packs", "skills/.archive", "skills/.curator_backups", "skills/.pending",
  "skills/bundles", "skills/catalog", "benchmarks/fixtures",
];

const INDEX_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts",
  ".py", ".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
  ".md", ".mdx", ".txt", ".sh", ".bash", ".zsh", ".css", ".scss", ".less",
  ".html", ".htm", ".sql", ".env.example",
]);

const CODE_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".py"]);

function stateDir(workspace = process.cwd()) {
  if (process.env.EXELYN_AMBIENT_STATE_DIR) return path.resolve(process.env.EXELYN_AMBIENT_STATE_DIR);
  return path.join(path.resolve(workspace), STATE_REL);
}

function statePath(workspace, name) {
  return path.join(stateDir(workspace), name);
}


function enabled() {
  return !/^(0|false|no|off)$/i.test(String(process.env.EXELYN_AMBIENT || ""));
}

function debounceMs() {
  const value = Number(process.env.EXELYN_AMBIENT_DEBOUNCE_MS);
  return Number.isFinite(value) && value >= 100 ? Math.min(5000, value) : 750;
}

function maxFiles() {
  const value = Number(process.env.EXELYN_AMBIENT_MAX_FILES);
  return Number.isFinite(value) && value > 0 ? Math.min(20000, value) : 2500;
}

function maxFileBytes() {
  const value = Number(process.env.EXELYN_AMBIENT_MAX_FILE_BYTES);
  return Number.isFinite(value) && value > 0 ? Math.min(4 * 1024 * 1024, value) : 512 * 1024;
}

function normalizeRel(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function isIgnored(relPath) {
  const rel = normalizeRel(relPath);
  if (!rel || rel === ".") return false;
  const parts = rel.split("/");
  if (parts.some((part) => IGNORE_DIRS.has(part))) return true;
  if (IGNORE_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) return true;
  if (rel.endsWith(".min.js") || rel.endsWith(".map")) return true;
  return false;
}

function languageOf(relPath) {
  const ext = path.extname(String(relPath || "")).toLowerCase();
  if ([".js", ".mjs", ".cjs", ".jsx"].includes(ext)) return "javascript";
  if ([".ts", ".tsx", ".mts", ".cts"].includes(ext)) return "typescript";
  if (ext === ".py") return "python";
  if ([".json"].includes(ext)) return "json";
  if ([".yaml", ".yml"].includes(ext)) return "yaml";
  if ([".md", ".mdx"].includes(ext)) return "markdown";
  if ([".sh", ".bash", ".zsh"].includes(ext)) return "shell";
  if ([".css", ".scss", ".less"].includes(ext)) return "css";
  if ([".html", ".htm"].includes(ext)) return "html";
  if ([".sql"].includes(ext)) return "sql";
  return "text";
}

function shouldIndex(relPath, stat) {
  if (isIgnored(relPath)) return false;
  if (!stat || !stat.isFile()) return false;
  if (stat.size > maxFileBytes()) return false;
  const base = path.basename(relPath).toLowerCase();
  if (base === "package-lock.json" || base === "yarn.lock" || base === "pnpm-lock.yaml") return false;
  if (base.endsWith(".log")) return false;
  const ext = path.extname(base);
  if (INDEX_EXTENSIONS.has(ext)) return true;
  return [".env.example", "dockerfile", "makefile"].includes(base) || base === "procfile";
}

function walkFiles(workspace, options = {}) {
  const root = path.resolve(workspace || process.cwd());
  const ambientState = stateDir(root);
  const limit = Number(options.maxFiles) > 0 ? Number(options.maxFiles) : maxFiles();
  const files = [];
  let truncated = false;
  const stack = [root];
  while (stack.length && files.length < limit) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= limit) { truncated = true; break; }
      const abs = path.join(dir, entry.name);
      const rel = normalizeRel(path.relative(root, abs));
      if (abs === ambientState || abs.startsWith(`${ambientState}${path.sep}`)) continue;
      if (isIgnored(rel)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { stack.push(abs); continue; }
      if (!entry.isFile()) continue;
      let stat;
      try { stat = fs.statSync(abs); } catch { continue; }
      if (!shouldIndex(rel, stat)) continue;
      files.push({ abs, rel, size: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
  return { files, truncated, root };
}

module.exports = {
  ROOT, STATE_REL, IGNORE_DIRS, IGNORE_PREFIXES, INDEX_EXTENSIONS, CODE_EXTENSIONS,
  stateDir, statePath, enabled, debounceMs, maxFiles, maxFileBytes, normalizeRel,
  isIgnored, languageOf, shouldIndex, walkFiles,
};
