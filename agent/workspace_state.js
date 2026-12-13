'use strict';

const fs = require('fs');
const path = require('path');

const IGNORED = new Set([
  '.git', '.exelyn', '.openhands', 'node_modules', '.cache', 'dist', 'build',
  'coverage', '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.pytest_cache',
]);

const QUESTION_START = /^(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|siapa|mana|kapan|berapa|jelaskan|ceritakan|what|how|why|who|when|where|which|explain|tell me)\b/i;
const QUESTION_ANY = /\b(?:apa|apakah|siapa|mana|kapan|kenapa|mengapa|bagaimana|gimana|berapa)\b[^.?!]*\?\s*$/i;
const QUESTION_EMBEDDED = /^(?:kita|kami|saya|aku|we|i)\b[^.!?]*\b(?:apa|apakah|siapa|mana|kapan|kenapa|mengapa|bagaimana|gimana|berapa)\b/i;
const QUESTION_TAIL = /\b(?:apa|apakah|siapa|mana|kapan|kenapa|mengapa|bagaimana|gimana|berapa)\b\s*\??$/i;
const QUESTION_POLITE = /^(?:bisa|bisakah|dapat|boleh|tolong|mohon)\b[^?]*\b(?:jelaskan|jelasin|terangkan|uraikan|explain|describe|tell me|contoh|contohnya|arti|maksud|perbedaan|bedanya)\b[^?]*\??/i;
const IMPERATIVE = /^(?:buat|buatkan|bikin|bikinin|bangun|membangun|scaffold|inisialisasi|init|generate|create|develop|build|start|tulis|tuliskan|perbaiki|fix|ubah|tambahkan|hapus|jalankan|run|write|add|remove|refactor|migrate)\b/i;

function isQuestionRequest(input) {
  const text = String(input || '').trim();
  if (!text) return false;
  if (QUESTION_START.test(text) || QUESTION_ANY.test(text) || QUESTION_EMBEDDED.test(text) || QUESTION_TAIL.test(text) || QUESTION_POLITE.test(text)) return true;
  return false;
}

const PROJECT_MARKERS = [
  'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'Gemfile',
  'index.html', 'README.md', 'AGENTS.md', 'Makefile', 'Dockerfile',
];

const CREATE_WORDS = /\b(?:buat|buatkan|bikin|bikinin|tulis|tuliskan|generate|scaffold|inisialisasi|init|new|baru|dari nol|from scratch|aplikasi|app|website|web app|game|cli|bot|api|library|package|project|proyek|sistem|platform|tool|script)\b/i;
const INSPECT_WORDS = /^(?:apa|apakah|bagaimana|gimana|jelaskan|baca|lihat|list|tampilkan|cek|periksa|analisis|review|audit)\b/i;
const NEW_PROJECT_WORDS = /\b(?:buat|buatkan|bikin|bikinin|bangun|membangun|scaffold|inisialisasi|init|generate|create|develop|build|start)\s+(?:(?:saya|aku|kami|kita|me|us)\s+)?(?:(?:a|an|the|sebuah|satu|new|baru|fresh)\s+)*(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\b/i;
const PROJECT_NAME_STOP = new Set(['baru', 'new', 'di', 'dalam', 'dengan', 'untuk', 'yang', 'sederhana', 'simple', 'pakai', 'menggunakan', 'buat', 'bikin', 'manajemen', 'management', 'web', 'fullstack', 'full-stack', 'tim', 'team', 'dari', 'nol', 'with']);
const PATH_TOKEN = '(?:\\.{0,2}\\/|\\/)?[A-Za-z0-9._~@-]+(?:\\/[A-Za-z0-9._~@-]+)+';
const EXPLICIT_PATH_PATTERNS = [
  new RegExp(`\\b(?:di|dalam|pada|ke|under|inside|into|in|at)\\s+(?:folder|direktori|directory|dir|path|workspace)?\\s*["'\`]?(${PATH_TOKEN})["'\`]?`, 'i'),
  new RegExp(`\\b(?:folder|direktori|directory|dir|path)\\s*["'\`]?(${PATH_TOKEN})["'\`]?`, 'i'),
];
const PROJECT_NAME_PATTERNS = [
  /\b(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\s+(?:baru\s+)?(?:bernama|named|dengan nama|berjudul|judul)\s*["'`]([^"'`]{2,60})["'`]/i,
  /\b(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\s+(?:baru\s+)?(?:bernama|named|dengan nama|berjudul)\s+([A-Za-z0-9][\w .-]{1,50})/i,
  /\b(?:buat|buatkan|bikin)\s+(?:sebuah\s+)?(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\s+([A-Za-z0-9][\w.-]{1,40})/i,
];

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
  if (!text || INSPECT_WORDS.test(text) || isQuestionRequest(text)) return false;
  return CREATE_WORDS.test(text);
}

function isNewProjectRequest(input) {
  const text = String(input || '').trim();
  if (!text || INSPECT_WORDS.test(text) || isQuestionRequest(text)) return false;
  if (/\b(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\s+(?:ini|itu|tersebut)\b/i.test(text)) return false;
  return NEW_PROJECT_WORDS.test(text);
}

function projectName(input) {
  const text = String(input || '').trim();
  for (const pattern of PROJECT_NAME_PATTERNS) {
    const match = text.match(pattern);
    const value = String(match?.[1] || '').trim().replace(/\s+/g, ' ');
    if (value && !PROJECT_NAME_STOP.has(value.toLowerCase())) return value;
  }
  return '';
}

function explicitProjectPath(input, ctx = {}) {
  const root = rootFor(ctx);
  const text = String(input || '');
  for (const pattern of EXPLICIT_PATH_PATTERNS) {
    const match = text.match(pattern);
    const value = String(match?.[1] || '').trim().replace(/[),.;:]+$/, '');
    if (!value || /^https?:/i.test(value)) continue;
    const absolute = path.resolve(root, value);
    if (absolute !== root && absolute.startsWith(root + path.sep)) return absolute;
  }
  return '';
}

function slugifyProject(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'new-project';
}

function uniqueTarget(root, name) {
  const base = path.join(root, slugifyProject(name));
  if (!fs.existsSync(base)) return base;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

function creationTarget(input, ctx = {}) {
  const state = ctx.workspaceState || inspect(ctx);
  if (!isNewProjectRequest(input)) return state.empty ? state.root : null;
  const explicit = explicitProjectPath(input, ctx);
  if (explicit) return explicit;
  if (state.empty) return state.root;
  return uniqueTarget(state.root, projectName(input) || 'new-project');
}

function creationMode(input, ctx = {}) {
  const state = ctx.workspaceState || inspect(ctx);
  if (isNewProjectRequest(input)) return true;
  if (!state.empty) return false;
  return isCreationRequest(input);
}

function render(state, options = {}) {
  if (!state) return '';
  const compact = options.compact === true;
  const lines = ['## WORKSPACE STATE'];
  lines.push(`Root: ${state.root}`);
  if (state.empty) {
    lines.push('status: empty — no project files or folders exist in this root.');
    lines.push('This is not a tool error and not a reason to scan parent or global folders.');
    if (options.creationMode) {
      lines.push('Mode: NEW PROJECT.');
      lines.push('Rules:');
      lines.push('- Do not scan the workspace root or parent folders. You may list the target once to confirm it is empty; then write_file immediately.');
      lines.push('- Start with write_file for the first file (for example package.json, README.md, or the entrypoint), then continue with the next file. This is a required action, not a suggestion.');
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
  if (options.creationMode) {
    lines.push(`Mode: NEW PROJECT — create a fresh project at ${options.target || '(choose a new subfolder)'}.`);
    lines.push('Rules:');
    lines.push('- Existing files and folders in this root are NOT the requested project. Do not treat them as the deliverable.');
    lines.push('- Do not read or search unrelated existing projects to copy their result; only read a file if the user explicitly names it as a reference.');
    lines.push(`- Create every file under ${options.target || 'the target folder'}, starting with package.json, README.md, or the entrypoint.`);
    lines.push('- Do not read or search unrelated existing projects. You may list the target once to confirm it is empty, then write_file immediately.');
    lines.push('- The final answer may only claim completion after new files exist under the target and verification passes.');
    return lines.join('\n');
  }
  if (compact) {
    lines.push('Rules: read only relevant files; do not audit the whole repository; do not read outside the root.');
    return lines.join('\n');
  }
  lines.push('Rules:');
  lines.push('- Read only files relevant to the task; do not audit the whole repository.');
  lines.push('- Once 2-3 relevant files provide enough evidence, start editing; do not read more files without a reason.');
  lines.push('- Do not list the root repeatedly. Use the inventory above or search_files with a specific query.');
  lines.push('- Do not read or write absolute paths outside the workspace root.');
  return lines.join('\n');
}

function liveEmpty(ctx = {}) {
  return inspect(ctx).empty;
}

function renderCurrent(ctx = {}, options = {}) {
  return render(inspect(ctx), {
    creationMode: Boolean(ctx.creationMode),
    target: ctx.creationTarget || null,
    ...options,
  });
}

module.exports = {
  inspect,
  render,
  renderCurrent,
  isCreationRequest,
  isNewProjectRequest,
  isQuestionRequest,
  creationMode,
  creationTarget,
  explicitProjectPath,
  projectName,
  slugifyProject,
  liveEmpty,
  rootFor,
  visibleEntries,
};
