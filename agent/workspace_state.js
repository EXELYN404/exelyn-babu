'use strict';

const fs = require('fs');
const path = require('path');

const IGNORED = new Set([
  '.git', '.exelyn', '.openhands', 'node_modules', '.cache', 'dist', 'build',
  'coverage', '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.pytest_cache',
]);

const PROJECT_MARKERS = [
  'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'Gemfile',
  'index.html', 'README.md', 'AGENTS.md', 'Makefile', 'Dockerfile',
];

const CREATE_WORDS = /\b(?:buat|buatkan|bikin|bikinin|tulis|tuliskan|generate|scaffold|inisialisasi|init|new|baru|dari nol|from scratch|aplikasi|app|website|web app|game|cli|bot|api|library|package|project|proyek|sistem|platform|tool|script)\b/i;
const INSPECT_WORDS = /^(?:apa|apakah|bagaimana|gimana|jelaskan|baca|lihat|list|tampilkan|cek|periksa|analisis|review|audit)\b/i;

function rootFor(ctx = {}) {
  const raw = ctx.workspace || ctx.root || process.cwd();
  return path.resolve(String(raw));
}

function visibleEntries(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => !IGNORED.has(entry.name))
      .filter((entry) => !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function inspect(ctx = {}) {
  const root = rootFor(ctx);
  const entries = visibleEntries(root);
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const markers = PROJECT_MARKERS.filter((name) => {
    try { return fs.existsSync(path.join(root, name)); } catch { return false; }
  });
  return {
    root,
    empty: entries.length === 0,
    count: entries.length,
    files: files.slice(0, 40),
    dirs: dirs.slice(0, 40),
    markers,
  };
}

function isCreationRequest(input) {
  const text = String(input || '').trim();
  if (!text || INSPECT_WORDS.test(text)) return false;
  return CREATE_WORDS.test(text);
}

function creationMode(input, ctx = {}) {
  const state = ctx.workspaceState || inspect(ctx);
  if (!state.empty) return false;
  return isCreationRequest(input);
}

function render(state, options = {}) {
  if (!state) return '';
  const compact = options.compact === true;
  const lines = ['## WORKSPACE STATE'];
  lines.push(`Root: ${state.root}`);
  if (state.empty) {
    lines.push('Status: EMPTY — no project files or folders exist in this root.');
    lines.push('This is not a tool error and not a reason to scan parent or global folders.');
    if (options.creationMode) {
      lines.push('Mode: NEW PROJECT.');
      lines.push('Rules:');
      lines.push('- Do not call list_files/read_file/search_files to look for files that do not exist yet.');
      lines.push('- Start with write_file for the first file (for example package.json, README.md, or the entrypoint), then continue with the next file.');
      lines.push('- Write every file inside the workspace root. Do not use absolute paths outside the root.');
      lines.push('- Ignore artifacts or files from earlier sessions that are not present in this root; start from the real workspace state.');
      lines.push('- If the stack is unclear, choose the simplest stack that fits the request and proceed; do not ask about things you can reasonably assume.');
    } else {
      lines.push('Rules:');
      lines.push('- Do not list again or scan outside the workspace; this workspace is genuinely empty.');
      lines.push('- If the task needs a file that does not exist, report a clear blocker or create a new file only when the user asks for it.');
    }
    return lines.join('\n');
  }
  lines.push(`Status: POPULATED — ${state.count} visible entries in the root.`);
  if (!compact && state.files.length) lines.push(`Root files: ${state.files.join(', ')}`);
  if (!compact && state.dirs.length) lines.push(`Root folders: ${state.dirs.join(', ')}`);
  if (!compact && state.markers.length) lines.push(`Project markers: ${state.markers.join(', ')}`);
  lines.push('Rules:');
  lines.push('- Read only files relevant to the task; do not audit the whole repository.');
  lines.push('- Once 2-3 relevant files provide enough evidence, start editing; do not read more files without a reason.');
  if (!compact) lines.push('- Do not list the root repeatedly. Use the inventory above or search_files with a specific query.');
  lines.push('- Do not read or write absolute paths outside the workspace root.');
  return lines.join('\n');
}

function liveEmpty(ctx = {}) {
  return inspect(ctx).empty;
}

function renderCurrent(ctx = {}, options = {}) {
  return render(inspect(ctx), { creationMode: Boolean(ctx.creationMode), ...options });
}

module.exports = { inspect, render, renderCurrent, isCreationRequest, creationMode, liveEmpty, rootFor, visibleEntries };
