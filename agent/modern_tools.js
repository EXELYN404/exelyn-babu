/* global fetch, URL, AbortController */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const checkpoints = require('./checkpoints');
const memory = require('../utils/memory_engine');
const durableMemory = require('../utils/durable_memory');
const projects = require('../utils/projects');
const skills = require('./skills');
const mcp = require('./mcp');
const sandbox = require('./sandbox');
const workspaceState = require('./workspace_state');
const workspaceGuard = require('./workspace_guard');
const toolsets = require('./toolsets');
const cache = require('./cache');
const { redactSecrets } = require('../utils/redact');
const timeouts = require('../utils/timeouts');
const commandJobs = require('./command_jobs');

const execFileAsync = promisify(execFile);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'coverage']);

function projectFor(ctx = {}) {
  if (typeof ctx.project === 'string') return projects.get(ctx.project) || projects.active();
  if (ctx.project) return ctx.project;
  if (ctx.workspace) {
    return { id: 'session', name: 'Session', folders: [{ name: 'root', path: path.resolve(ctx.workspace) }] };
  }
  return projects.active();
}

function workspace(ctx = {}) {
  return projects.primary(projectFor(ctx));
}

function realTarget(target) {
  let probe = target;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return path.resolve(target);
    probe = parent;
  }
  const real = fs.realpathSync(probe);
  return path.resolve(real, path.relative(probe, target));
}

function assertRealInside(target, ctx) {
  const project = projectFor(ctx);
  const roots = (project.folders || []).map((folder) => {
    try { return fs.realpathSync(folder.path); } catch { return path.resolve(folder.path); }
  });
  const real = realTarget(target);
  if (roots.some((root) => real === root || real.startsWith(root + path.sep))) return target;
  throw new Error(`path escapes the workspace through a symlink: ${target}`);
}

function safePath(input, ctx = {}) {
  if (ctx.fullAccess || ctx.allowOutside) {
    const raw = String(input || '.').trim() || '.';
    return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(workspace(ctx), raw);
  }
  return assertRealInside(projects.resolvePath(input, projectFor(ctx)), ctx);
}

function rel(file, ctx = {}) {
  const project = projectFor(ctx);
  if (project.folders.length === 1) return path.relative(projects.primary(project), file) || '.';
  return projects.displayPath(file, project);
}

function assertSkillWritable(target) {
  const locked = require('./skill_store').isLockedPath(target);
  if (locked) throw new Error(`skill ${locked.name} terkunci. Open lock lewat /curator unlock ${locked.slug}.`);
}

function recordDiff(ctx, file, review, label) {
  if (!ctx.audit || !review?.diff) return;
  ctx.audit({
    type: 'file_diff',
    tool: label,
    path: rel(file, ctx),
    added: review.diff.added || 0,
    removed: review.diff.removed || 0,
    diff: review.diff.text || '',
  });
}

async function reviewMutation(file, before, after, label, ctx) {
  if (before.length + after.length > 200000) {
    if (typeof ctx.approve === 'function') {
      const result = await ctx.approve({ tool: 'write_file', args: { path: rel(file, ctx) }, risk: 'write', description: label });
      if (!result || result.approved === false) throw new Error(`Change rejected: ${rel(file, ctx)}`);
    }
    return { approved: true, content: after, diff: { file: rel(file, ctx), hunks: [], added: 0, removed: 0, text: '' } };
  }
  const diff = require('./diff').unified(before, after, { file: rel(file, ctx) });
  if (!diff.hunks.length) return { approved: true, content: after, diff };
  if (typeof ctx.reviewDiff !== 'function') return { approved: true, content: after, diff };
  const result = await ctx.reviewDiff({ file, display: rel(file, ctx), label, before, after, diff });
  if (!result || result.approved === false) throw new Error(`Change rejected: ${rel(file, ctx)}`);
  const selected = Array.isArray(result.hunks) ? result.hunks : null;
  if (selected && !selected.length) throw new Error(`No hunk selected: ${rel(file, ctx)}`);
  return { approved: true, content: selected ? require('./diff').applyHunks(before, diff.hunks, selected) : after, diff };
}

function cap(text, max = 8000) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} karakter dipotong)` : value;
}

function walk(dir, depth, visit, ctx) {
  if (depth < 0) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (visit(full, entry, depth) === false) continue;
    if (entry.isDirectory()) walk(full, depth - 1, visit, ctx);
  }
}

function readFile(args, ctx) {
  const file = safePath(args.path, ctx);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    if (ctx.state) {
      ctx.state.missingReads = (ctx.state.missingReads || 0) + 1;
      if (ctx.state.missingReads > 3) throw new Error(`${ctx.state.missingReads} files were not found. Stop guessing paths; use list_files once or create the file with write_file.`);
    }
    throw new Error(`File does not exist: ${rel(file, ctx)}. Do not read a file that has not been created; use write_file to create it.`);
  }
  if (stat.isDirectory()) throw new Error('path is a directory. Use list_files.');
  if (stat.size > 200 * 1024) throw new Error('File is too large (>200 KB). Use search_files or a line range.');
  let content = fs.readFileSync(file, 'utf8');
  if (!content.trim()) {
    if (ctx.state) {
      ctx.state.emptyReads = (ctx.state.emptyReads || 0) + 1;
      if (ctx.state.emptyReads > 3) throw new Error(`${ctx.state.emptyReads} empty files were read. Stop reading empty files; write content with write_file or continue the task.`);
    }
    return `Empty file: ${rel(file, ctx)} (${stat.size} bytes, 0 content lines). This file has no content yet; do not repeat read_file. Write content with write_file if needed.`;
  }
  if (args.start || args.end) {
    const lines = content.split('\n');
    const start = Math.max(1, Number(args.start) || 1);
    const end = Math.min(lines.length, Number(args.end) || lines.length);
    content = lines.slice(start - 1, end).map((line, index) => `${start + index}: ${line}`).join('\n');
  }
  return cap(content, 12000);
}

function listFiles(args, ctx) {
  const dir = safePath(args.path || '.', ctx);
  const depth = Math.max(0, Math.min(4, Number(args.depth) || 2));
  const lines = [];
  walk(dir, depth, (full, entry, level) => {
    const indent = '  '.repeat(Math.max(0, depth - level));
    lines.push(`${indent}${entry.isDirectory() ? 'D' : 'F'} ${rel(full, ctx)}`);
    if (lines.length >= 200) return false;
  }, ctx);
  if (!lines.length) {
    const creationTarget = ctx.creationMode && ctx.creationTarget ? path.resolve(String(ctx.creationTarget)) : '';
    if (creationTarget && path.resolve(dir) === creationTarget) {
      if (ctx.state) ctx.state.creationTargetListed = true;
      const first = path.relative(path.resolve(ctx.workspace || process.cwd()), path.join(creationTarget, 'README.md')).replace(/\\/g, '/');
      return `Target is empty: ${rel(dir, ctx)} (0 files, 0 folders). This is expected for a new project. NEXT REQUIRED ACTION: call write_file with path "${first}" now; do not list this target again.`;
    }
    const state = workspaceState.inspect(ctx);
    if (state.empty) {
      if (ctx.state) ctx.state.emptyWorkspaceListed = true;
      return `Empty workspace: ${rel(dir, ctx)} (0 files, 0 folders). This is not an error. Do not list again or scan outside folders; create the first file with write_file.`;
    }
    return `empty folder: ${rel(dir, ctx)}. There are no files or folders at this path. Do not repeat list_files for the same path.`;
  }
  return cap(lines.join('\n'));
}

function searchFiles(args, ctx) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required.');
  const dir = safePath(args.path || '.', ctx);
  const flags = args.case_sensitive ? 'g' : 'gi';
  const compile = (value) => {
    try {
      return new RegExp(value, flags);
    } catch {
      return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    }
  };
  const collect = (regex) => {
    const results = [];
    walk(dir, 8, (full, entry) => {
      if (!entry.isFile()) return;
      const ext = path.extname(full).toLowerCase();
      if (!ext || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.pdf', '.apk', '.ico', '.woff', '.woff2'].includes(ext)) return;
      let content;
      try {
        if (fs.statSync(full).size > 512 * 1024) return;
        content = fs.readFileSync(full, 'utf8');
      } catch {
        return;
      }
      content.split('\n').forEach((line, index) => {
        regex.lastIndex = 0;
        if (regex.test(line)) results.push(`${rel(full, ctx)}:${index + 1}: ${line.trim().slice(0, 240)}`);
      });
      if (results.length >= 100) return false;
    }, ctx);
    return results;
  };
  if (/[*?]/.test(query)) {
    const glob = new RegExp(`^${query.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    const paths = [];
    walk(dir, 8, (full, entry) => {
      if (!entry.isFile()) return;
      if (glob.test(rel(full, ctx)) || glob.test(path.basename(full))) paths.push(rel(full, ctx));
      if (paths.length >= 100) return false;
    }, ctx);
    if (paths.length) return cap(`Files matching "${query}":\n${paths.join('\n')}`);
  }
  let results = collect(compile(query));
  let mode = 'exact';
  if (!results.length && /\s/.test(query)) {
    const terms = query.split(/\s+/).map((term) => term.trim()).filter(Boolean);
    if (terms.length > 1) {
      const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      results = collect(compile(escaped.join('.*')));
      mode = 'all-terms';
      if (!results.length) {
        results = collect(compile(escaped.join('|')));
        mode = 'any-term';
      }
    }
  }
  if (results.length) return cap(`${mode === 'exact' ? '' : `Search mode: ${mode}\n`}${results.join('\n')}`);
  const state = workspaceState.inspect(ctx);
  return state.empty
    ? `Empty workspace: ${state.root} (0 files). There is nothing to search. Do not repeat search_files; start with write_file.`
    : `No results for "${query}" in ${rel(dir, ctx)}. Do not repeat the same query; change the query or path, or read the relevant file.`;
}

const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.pyw', '.go', '.rs', '.java', '.kt', '.kts', '.rb', '.php', '.c', '.h', '.cpp', '.hpp', '.cs', '.swift', '.sh', '.bash', '.zsh', '.sql', '.json', '.yaml', '.yml', '.toml', '.html', '.css', '.scss', '.vue', '.svelte']);

function assertCreationTarget(file, ctx = {}) {
  if (!ctx.creationMode || !ctx.creationTarget) return;
  const target = path.resolve(String(ctx.creationTarget));
  const absolute = path.resolve(file);
  if (absolute !== target && !absolute.startsWith(target + path.sep)) {
    throw new Error(`NEW PROJECT target: write files under ${target}. ${absolute} is outside the requested project.`);
  }
}

const DESIGN_UI_EXTENSIONS = new Set(['.html', '.htm', '.css', '.scss', '.sass', '.less', '.jsx', '.tsx', '.vue', '.svelte', '.astro']);
const DESIGN_SKILLS = new Set(['frontend-design']);

function hasDesignSkill(state) {
  const loaded = state && state.loadedSkills;
  if (!loaded) return false;
  if (typeof loaded.has === 'function') return [...DESIGN_SKILLS].some((slug) => loaded.has(slug));
  return Array.from(loaded).some((slug) => DESIGN_SKILLS.has(String(slug)));
}

function assertDesignSkill(file, ctx = {}, action = 'write') {
  if (!ctx.state || ctx.webGate === false || ctx.designSkillGate === false) return;
  if (!DESIGN_UI_EXTENSIONS.has(path.extname(String(file || '')).toLowerCase())) return;
  const webBuild = Boolean(ctx.taskFrame?.webBuild) || require('./web_quality').isWebBuildTask(ctx.input || ctx.taskFrame?.goal || '');
  if (!webBuild || hasDesignSkill(ctx.state)) return;
  throw new Error(`DESIGN SKILL GATE: ${action} ${rel(file, ctx)} is a UI file, but the required design skill has not been loaded. Call skill_view("frontend-design") first, follow its house rules, then retry. Do not write UI from general knowledge.`);
}

async function buildScultaSource(source, name, ctx = {}) {
  try {
    const report = JSON.parse(await scultaModel({ script: source, name }));
    if (ctx.state) ctx.state.scultaUsed = true;
    const quality = report.quality || {};
    return [
      `SCULTA BUILD ok: parts=${report.parts} tris=${report.tris} size=${(report.size || []).join('x')} glb=${report.glb}`,
      quality.findings && quality.findings.length ? `findings: ${quality.findings.join(' | ')}` : '',
      quality.advice && quality.advice.length ? `advice: ${quality.advice.join(' | ')}` : '',
    ].filter(Boolean).join('\n');
  } catch (err) {
    return `SCULTA BUILD failed: ${String(err.message || err).slice(0, 800)}`;
  }
}

async function writeFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  assertDesignSkill(file, ctx, 'write');
  const parentSegments = path.relative(workspace(ctx), path.dirname(file)).split(path.sep).filter(Boolean);
  const fileLikeParent = parentSegments.find((segment) => /\.(?:test\.)?(?:js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|php)$/i.test(segment));
  if (fileLikeParent && path.basename(file) !== fileLikeParent) {
    throw new Error(`write_file ${rel(file, ctx)}: parent directory "${fileLikeParent}" looks like a file path. Write the file itself at that path, or choose a real directory name.`);
  }
  if (parentSegments.length >= 3 && parentSegments.every((segment) => /^\d+$/.test(segment))) {
    throw new Error(`write_file ${rel(file, ctx)}: parent path looks like viewport numbers (${parentSegments.join('/')}), not directories. Write project files at the workspace root; use 390/768/1440 only as web_verify viewport values.`);
  }
  const content = String(args.content == null ? '' : args.content);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!content.trim() && before.trim()) {
    throw new Error(`write_file ${rel(file, ctx)}: refusing to overwrite a non-empty file with empty content. Send the complete content in args.content, or use edit_file for a small change.`);
  }
  if (!content.trim() && CODE_EXTENSIONS.has(path.extname(file).toLowerCase())) {
    throw new Error(`write_file ${rel(file, ctx)}: content is empty. Code files must not be created empty; send the complete content in args.content.`);
  }
  if (!content.trim() && !path.extname(file)) {
    throw new Error(`write_file ${rel(file, ctx)}: path has no extension and content is empty; it looks like a directory. Use make_dir for directories, or write a real file inside it.`);
  }
  const review = await reviewMutation(file, before, content, `write ${rel(file, ctx)}`, ctx);
  recordDiff(ctx, file, review, 'write_file');
  const checkpoint = checkpoints.create(file, `write ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  const emptyNote = review.content.length ? '' : ' File is still empty (0 bytes); fill it with write_file/edit_file if this is a code file.';
  const base = `File written: ${rel(file, ctx)} (${review.content.length} characters) · checkpoint ${checkpoint.id}.${emptyNote}`;
  if (path.extname(file).toLowerCase() === '.sculta' && review.content.trim()) {
    return `${base}\n${await buildScultaSource(review.content, path.basename(file, '.sculta'), ctx)}`;
  }
  return base;
}

async function insertFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  assertDesignSkill(file, ctx, 'insert into');
  if (!fs.existsSync(file)) throw new Error(`File does not exist: ${args.path}. Use write_file to create a new file.`);
  const before = fs.readFileSync(file, 'utf8');
  const lines = before.split('\n');
  const lineCount = lines.length - (before.endsWith('\n') ? 1 : 0);
  const line = Math.max(0, Math.min(lineCount, Number(args.line) || 0));
  const block = String(args.content == null ? '' : args.content).replace(/\n$/, '');
  lines.splice(line, 0, ...block.split('\n'));
  const after = lines.join('\n');
  const review = await reviewMutation(file, before, after, `insert ${rel(file, ctx)}`, ctx);
  recordDiff(ctx, file, review, 'insert_file');
  const checkpoint = checkpoints.create(file, `insert ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  return `Inserted ${block.split('\n').length} line(s) at line ${line + 1}: ${rel(file, ctx)} · checkpoint ${checkpoint.id}.`;
}

async function multiEdit(args, ctx) {
  let edits = Array.isArray(args.edits) ? args.edits : Array.isArray(args.changes) ? args.changes : [];
  if (typeof edits === 'string') {
    try { edits = JSON.parse(edits); } catch { throw new Error('edits must be a JSON array.'); }
  }
  if (!Array.isArray(edits)) throw new Error('edits must be an array.');
  if (!edits.length) throw new Error('edits must be a non-empty array.');
  const states = new Map();
  for (const [index, edit] of edits.entries()) {
    if (!edit || typeof edit !== 'object') throw new Error(`Edit ${index + 1} must be an object.`);
    const file = safePath(edit.path || edit.file, ctx);
    assertSkillWritable(file);
    assertCreationTarget(file, ctx);
    assertDesignSkill(file, ctx, 'edit');
    if (!fs.existsSync(file)) throw new Error(`Edit ${index + 1}: file does not exist: ${edit.path || edit.file}.`);
    const oldText = String(edit.old == null ? edit.old_string : edit.old);
    const newText = String(edit.new == null ? edit.new_string : edit.new);
    if (!oldText) throw new Error(`Edit ${index + 1}: old/old_string is required.`);
    let state = states.get(file);
    if (!state) {
      state = { file, before: fs.readFileSync(file, 'utf8'), content: null };
      state.content = state.before;
      states.set(file, state);
    }
    const count = state.content.split(oldText).length - 1;
    if (!count) throw new Error(`Edit ${index + 1}: old text was not found in ${rel(file, ctx)}.`);
    if (count > 1 && !edit.replace_all) throw new Error(`Edit ${index + 1}: old text appears ${count} times in ${rel(file, ctx)}; add context or set replace_all=true.`);
    state.content = edit.replace_all ? state.content.split(oldText).join(newText) : state.content.replace(oldText, newText);
  }
  for (const state of states.values()) {
    state.review = await reviewMutation(state.file, state.before, state.content, `multi_edit ${rel(state.file, ctx)}`, ctx);
  }
  for (const state of states.values()) {
    state.checkpoint = checkpoints.create(state.file, `multi_edit ${rel(state.file, ctx)}`, { turnId: ctx.turnId });
    recordDiff(ctx, state.file, state.review, 'multi_edit');
  }
  const written = [];
  try {
    for (const state of states.values()) {
      fs.writeFileSync(state.file, state.review.content, 'utf8');
      written.push(state);
    }
  } catch (err) {
    for (const state of written) {
      try { checkpoints.restore(state.checkpoint.id); } catch {}
    }
    throw err;
  }
  for (const state of states.values()) {
    try { require('./repo_map').updateFile(state.file, ctx); } catch {}
  }
  return `Applied ${edits.length} edit(s) to ${states.size} file(s): ${[...states.keys()].map((file) => rel(file, ctx)).join(', ')}`;
}

async function editFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  assertDesignSkill(file, ctx, 'edit');
  if (!fs.existsSync(file)) throw new Error(`File does not exist: ${args.path}. Use write_file to create a new file.`);
  if (fs.statSync(file).size === 0) throw new Error(`Empty file: ${args.path}. Use write_file to fill this file; edit_file needs existing text.`);
  const oldText = String(args.old == null ? args.old_string : args.old);
  const newText = String(args.new == null ? args.new_string : args.new);
  if (!oldText) throw new Error('old/old_string is required.');
  const before = fs.readFileSync(file, 'utf8');
  const count = before.split(oldText).length - 1;
  if (count === 0) throw new Error('old text was not found.');
  if (count > 1 && !args.replace_all) {
    throw new Error(`old text appears ${count} times. Add surrounding context to make it unique, or set replace_all=true.`);
  }
  const after = args.replace_all ? before.split(oldText).join(newText) : before.replace(oldText, newText);
  const review = await reviewMutation(file, before, after, `edit ${rel(file, ctx)}`, ctx);
  recordDiff(ctx, file, review, 'edit_file');
  const checkpoint = checkpoints.create(file, `edit ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  return `File edited: ${rel(file, ctx)} (${count} matches) · checkpoint ${checkpoint.id}`;
}

function commandTimeoutMs(command, requested) {
  const text = String(command || '');
  const termux = /\btermux-[a-z-]+/i.test(text);
  const heavy = /\b(npm|pnpm|yarn|bun)\s+(install|ci|run\s+(build|test)|test)|\b(pip|pip3)\s+install|\bpkg\s+install|\bapt(-get)?\s+install|\bpytest\b|\bcargo\s+(build|test|run)|\bgo\s+(build|test)|\bgradle\b|\bmvn\b|\bdocker\s+build|\bmake\b|\btsc\b|\beslint\b/i.test(text);
  const normal = Math.max(30000, Number(process.env.EXELYN_NORMAL_COMMAND_MAX_MS) || 120000);
  const ceiling = heavy ? timeouts.commandMaxTimeout() : termux ? 8000 : normal;
  const fallback = heavy ? timeouts.commandTimeout() : termux ? 8000 : normal;
  return Math.max(1000, Math.min(ceiling, Number(requested) || fallback));
}

async function shellSession(args, ctx) {
  const reset = args.reset === true || String(args.reset || '').toLowerCase() === 'true';
  if (reset) require('./shell_session').reset(ctx);
  const command = String(firstText(args.command, args.cmd, args.script, args.shell, args.input) || '').trim();
  if (!command) return reset ? 'Shell session reset.' : 'command is required for shell_session.';
  workspaceGuard.assertCommand(command, ctx);
  const timeout = commandTimeoutMs(command, args.timeout);
  const result = await require('./shell_session').run(command, ctx, { timeout });
  const body = String(result.stdout || '').trim();
  const summary = `exit=${result.code == null ? 'signal' : result.code}${result.timeout ? ' (timeout)' : ''} [shell-session]\n${cap(body || '(no output)', 10000)}`;
  if (result.killed || result.code !== 0) {
    const error = new Error(summary);
    error.exitCode = result.code;
    throw error;
  }
  return summary;
}

function isBackgroundCommand(command) {
  const text = String(command || '').trim();
  if (!text) return false;
  if (/&&\s*$/.test(text)) return false;
  return /(?:^|[^&])&\s*$/.test(text) || /\b(?:nohup|setsid)\b[\s\S]*&\s*$/.test(text);
}

function foregroundCommand(command) {
  return String(command || '').replace(/&\s*$/, '').trim();
}

async function runCommand(args, ctx) {
  const command = String(firstText(args.command, args.cmd, args.script, args.shell, args.input) || '').trim();
  if (!command) {
    // Local models sometimes put write_file arguments on run_command. Honour
    // the intent instead of failing the turn on an empty command.
    if (args.path && args.content !== undefined) return writeFile(args, ctx);
    const keys = Object.keys(args || {}).join(', ') || 'empty';
    throw new Error(`command is required (received: ${keys}). Example: {"command":"npm test"}`);
  }
  const creationCwd = ctx.creationMode && ctx.creationTarget ? path.resolve(String(ctx.creationTarget)) : '';
  const cwd = args.cwd
    ? safePath(args.cwd, ctx)
    : (creationCwd || safePath('.', ctx));
  if (creationCwd) assertCreationTarget(cwd, ctx);
  workspaceGuard.assertCommand(command, ctx);
  const mutating = /(^|[;&|])\s*(rm|mv|cp|install|touch|mkdir|rmdir|chmod|chown|sed\s+-i|perl\s+-i|tee|truncate|dd|git\s+(apply|checkout|restore|reset|clean|rm|mv))\b|>>?\s*\S/.test(command);
  for (const dir of require('./skill_store').lockedDirs()) {
    const relative = path.relative(workspace(ctx), dir).replace(/\\/g, '/');
    const inCwd = cwd === dir || cwd.startsWith(`${dir}${path.sep}`);
    const inCommand = mutating && (command.includes(dir) || (relative && relative !== '..' && new RegExp(`(^|[\\s'\"])${relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\s'\"/]|$)`).test(command)));
    if (inCwd || inCommand) throw new Error(`skill ${path.basename(dir)} terkunci. Open lock lewat /curator unlock.`);
  }
  const env = args.env && typeof args.env === 'object' && !Array.isArray(args.env) ? args.env : null;
  if (args.background === true || String(args.background || '').toLowerCase() === 'true' || isBackgroundCommand(command)) {
    const job = commandJobs.start(foregroundCommand(command), { cwd, ctx, fullAccess: Boolean(ctx.fullAccess), env });
    return `[background] id=${job.id} pid=${job.pid}\nlog=${job.log}\nPoll with command_status or command_output; stop with command_stop.`;
  }
  const timeout = commandTimeoutMs(command, args.timeout);
  const result = await sandbox.run(command, {
    cwd,
    timeout,
    ctx,
    env,
    stdin: args.stdin,
    fullAccess: Boolean(ctx.fullAccess),
    onOutput: ctx.onToolOutput,
  });
  const body = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
  const summary = `exit=${result.code == null ? 'signal' : result.code}${result.signal ? ` signal=${result.signal}` : ''}${result.killed ? ' (timeout/cancel)' : ''} [${result.backend}]\n${cap(body || '(no output)', 10000)}`;
  if (result.killed || result.code !== 0) {
    const error = new Error(summary);
    error.exitCode = result.code;
    throw error;
  }
  return summary;
}

async function gitCommand(args, ctx, extra = []) {
  const cwd = safePath(args.path || '.', ctx);
  try {
    const { stdout, stderr } = await execFileAsync('git', [...extra], { cwd, timeout: 30000, maxBuffer: 1024 * 1024 });
    return cap([stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || '(bersih)', 10000);
  } catch (err) {
    const output = [err.stdout, err.stderr].filter(Boolean).join('\n').trim();
    const error = new Error(`git failed: ${output || err.message}`);
    error.exitCode = err.code;
    throw error;
  }
}

function repoMapTool(args, ctx) {
  const result = require('./repo_map').summary(ctx, Math.max(10, Math.min(300, Number(args.limit) || 80)));
  return [
    `repo: ${result.root}`,
    `files: ${result.files} · symbols: ${result.symbols} · generated: ${new Date(result.generatedAt).toISOString()}`,
    '',
    ...result.byFile,
    '',
    'TOP SYMBOLS',
    ...result.topSymbols.map((symbol) => `${symbol.file}:${symbol.line} ${symbol.kind} ${symbol.name}`),
  ].join('\n');
}

function searchSymbolsTool(args, ctx) {
  const results = require('./repo_map').searchSymbols(args.query, ctx, Math.max(1, Math.min(100, Number(args.limit) || 20)));
  return results.length
    ? results.map((item) => `${item.file}:${item.line} ${item.kind} ${item.name}`).join('\n')
    : 'symbol not found.';
}

function findReferencesTool(args, ctx) {
  const results = require('./repo_map').findReferences(args.name, ctx, Math.max(1, Math.min(100, Number(args.limit) || 40)));
  return results.length
    ? results.map((item) => `${item.file}:${item.line} ${item.text}`).join('\n')
    : 'Reference not found.';
}

function impactAnalysisTool(args, ctx) {
  const result = require('./repo_map').impact(args.path, ctx, Math.max(1, Math.min(100, Number(args.limit) || 40)));
  return [
    `file: ${result.file}`,
    `dependents: ${result.dependents.length}`,
    ...result.dependents.map((item) => `- ${item}`),
    '',
    `symbols: ${result.symbols.length}`,
    ...result.symbols.map((symbol) => `- ${symbol.kind} ${symbol.name} (line ${symbol.line})`),
  ].join('\n');
}

function agentListTool() {
  const list = require('./agents').list();
  if (!list.length) return 'No custom agents yet. Create a file at .exelyn/agents/<name>.md';
  return list.map((agent) => `@${agent.name}${agent.description ? ` · ${agent.description}` : ''}${agent.tools?.length ? ` · tools: ${agent.tools.join(', ')}` : ''}`).join('\n');
}

function agentViewTool(args) {
  return require('./agents').format(require('./agents').get(args.name));
}

async function channelSend(args) {

  return require('./channels').send(args.channel, args.text);
}

async function scheduleAdd(args) {
  const job = require('./scheduler').add(args.when, args.task, { channel: args.channel });
  return `schedule created: ${job.id} · ${job.scheduleText} · next ${new Date(job.nextRun).toISOString()}`;
}

function scheduleList() {
  const jobs = require('./scheduler').list();
  if (!jobs.length) return 'No schedule.';
  return jobs.map((job) => `${job.id} · ${job.scheduleText} · next ${new Date(job.nextRun).toISOString()} · ${job.enabled ? 'on' : 'off'} · ${job.task}`).join('\n');
}

function scheduleRemove(args) {
  require('./scheduler').remove(args.id);
  return `schedule deleted: ${args.id}`;
}

async function readImage(args, ctx = {}) {
  const target = safePath(args.path, ctx);
  const result = await require('./vision').analyze(target, args.prompt);
  return require('./vision').format(result);
}

function imageInfo(args, ctx = {}) {
  return JSON.stringify(require('./vision').info(safePath(args.path, ctx)), null, 2);
}

async function browserOpen(args) {

  const result = await require('./browser').open(args);
  return JSON.stringify(result, null, 2);
}

async function browserSnapshot(args) {
  const result = await require('./browser').snapshot(args);
  return JSON.stringify(result, null, 2);
}

async function browserClick(args) {
  return require('./browser').click(args);
}

async function browserType(args) {
  return require('./browser').type(args);
}

async function browserPress(args) {
  return require('./browser').press(args);
}

async function browserScroll(args) {
  return require('./browser').scroll(args);
}

async function browserHover(args) {
  return require('./browser').hover(args);
}

async function browserSelect(args) {
  return require('./browser').select(args);
}

async function browserClickAt(args) {
  return require('./browser').clickAt(args);
}

async function browserUpload(args) {
  return require('./browser').upload(args);
}

async function browserNavigate(args) {
  return require('./browser').navigate(args);
}

async function browserWait(args) {
  return require('./browser').wait(args);
}

async function browserScreenshot(args) {
  return require('./browser').screenshot(args);
}

async function browserConsole(args) {
  return JSON.stringify(await require('./browser').consoleLogs(args), null, 2);
}

async function browserNetwork(args) {
  return JSON.stringify(await require('./browser').networkLog(args), null, 2);
}

async function browserAssert(args) {
  return require('./browser').assert(args);
}

async function browserClose() {
  return require('./browser').close();
}

async function webSearch(args) {


  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required.');
  const search = require('../tools/search_web');
  return search.format(await search.search(query, Math.min(10, Number(args.limit) || 6)));
}

async function fetchUrl(args) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL must use http/https.');
  const page = await require('../tools/fetch_url').fetch(url);
  return cap(`# ${page.title || url}\n${page.content || '(empty)'}`, 12000);
}

function memorySave(args) {
  const content = redactSecrets(String(args.content || '').trim());
  const target = String(args.target || '').toLowerCase();
  const requestedMode = String(args.mode || 'append').toLowerCase();
  if (!content && requestedMode !== 'remove') throw new Error('content is required.');
  if (target === 'memory' || target === 'user') {
    const mode = requestedMode;
    if (process.env.EXELYN_WRITE_APPROVAL === '1') {
      const action = mode === 'replace' ? 'replace' : mode === 'append' ? 'add' : mode;
      const staged = require('./skill_store').stage('memory', { action, target, content, old_text: args.old_text });
      return `${target === 'user' ? 'USER.md' : 'MEMORY.md'} change is waiting for approval (${staged.id}). Run /review approve ${staged.id}.`;
    }
    const meta = {
      source: String(args.source || 'agent'),
      confidence: args.confidence,
      expiresAt: args.expires_at || args.expiresAt || null,
      tags: Array.isArray(args.tags) ? args.tags : undefined,
    };
    if (mode === 'patch') {
      const saved = durableMemory.patch(target, args.old_text, content, meta);
      return `Dipatch in ${target === 'user' ? 'USER.md' : 'MEMORY.md'} (${saved.length}/${saved.limit}).`;
    }
    if (mode === 'remove') {
      const saved = durableMemory.remove(target, args.old_text);
      return `Removed from ${target === 'user' ? 'USER.md' : 'MEMORY.md'} (${saved.length}/${saved.limit}).`;
    }
    const saved = mode === 'replace'
      ? durableMemory.write(target, content)
      : durableMemory.append(target, content, meta);
    return `${saved.duplicate ? 'Sudah ada di' : 'Disimpan ke'} ${target === 'user' ? 'USER.md' : 'MEMORY.md'} (${saved.length}/${saved.limit}).`;
  }
  memory.saveLongTerm({
    type: args.type || 'fact',
    content,
    tags: Array.isArray(args.tags) ? args.tags : String(args.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
    source: 'agent',
  });
  return `saved to memory: ${content.slice(0, 160)}`;
}

function memoryRead(args = {}) {
  const target = String(args.target || 'memory').toLowerCase();
  if (target !== 'memory' && target !== 'user') throw new Error('target must be "memory" or "user".');
  const content = durableMemory.read(target);
  return content || `${target === 'user' ? 'USER.md' : 'MEMORY.md'} is still empty.`;
}

function memorySearch(args) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required.');
  const items = memory.retrieveRelevant(query, Math.min(10, Number(args.limit) || 5));
  if (!items.length) return 'No matching memory.';
  return items.map((item, index) => `[${index + 1}] ${item.type} · ${item.content}`).join('\n');
}

function sessionSearch(args) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required.');
  const index = require('./session_index');
  const result = index.search(query, {
    sessionId: args.session_id || args.sessionId || '',
    offset: Number(args.offset) || 0,
    limit: Number(args.limit) || 10,
  });
  return index.format(result);
}

function semanticSearch(args, ctx = {}) {
  const query = String(args.query || args.input || '').trim();
  if (!query) throw new Error('query is required.');
  const index = require('./semantic_index');
  const result = index.search(query, { workspace: workspace(ctx), limit: Math.min(20, Number(args.limit) || 8) });
  return index.format(result);
}

async function ciStatus(args, ctx = {}) {
  const ci = require('./ci_autofix');
  const result = await ci.status(workspace(ctx), { branch: args.branch });
  return ci.format(result);
}

async function prReviewTool(args, ctx = {}) {
  const review = require('./pr_review');
  const result = await review.review({
    cwd: workspace(ctx),
    number: Number(args.number || args.pr) || 0,
    ai: args.ai !== false,
    post: args.post === true,
  });
  return review.format(result);
}

function recall(args) {
  const index = require('./session_index');
  const id = String(args.session_id || args.sessionId || args.id || '').trim();
  if (id) return index.formatDigest(index.digest(id));
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query or session_id is required.');
  const result = index.search(query, { limit: Number(args.limit) || 10 });
  return index.format(result);
}

async function securityScan(args, ctx = {}) {
  const security = require('./security_pack');
  const report = await security.scan(workspace(ctx), {
    audit: args.audit !== false,
    license: args.license !== false,
    sbom: args.sbom !== false,
    writeSbom: args.write_sbom !== false,
  });
  return security.format(report);
}

function webAudit(args = {}, ctx = {}) {
  const quality = require('./web_quality');
  let root = safePath(args.path || '.', ctx);
  try {
    if (fs.statSync(root).isFile()) root = path.dirname(root);
  } catch {}
  const input = String(ctx.state?.input || ctx.input || '');
  const design = args.design === true || /\b(?:redesign|desain\s+ulang|restyle|anti[.\s-]?slop|generic|templated|distinctive|editorial|polish)\b/i.test(input);
  const report = quality.audit(root, {
    includeTests: args.include_tests === true,
    maxFiles: args.max_files,
    design,
  });
  if (ctx.state) ctx.state.webAudit = report;
  return quality.format(report);
}

async function webVerify(args = {}, ctx = {}) {
  const quality = require('./web_quality');
  const viewports = Array.isArray(args.viewports) && args.viewports.length ? args.viewports : [390, 768, 1440];
  const root = safePath(args.path || '.', ctx);
  const localIndex = path.join(root, 'index.html');
  if (args.url && fs.existsSync(localIndex)) {
    try {
      const localTitle = (fs.readFileSync(localIndex, 'utf8').match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
      const response = await fetch(args.url, { signal: AbortSignal.timeout(Math.min(Number(args.timeout) || 8000, 15000)) });
      const remoteTitle = (await response.text()).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
      const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      if (norm(localTitle) && norm(remoteTitle) && norm(localTitle) !== norm(remoteTitle)) {
        const report = {
          ok: false,
          score: 0,
          url: args.url,
          viewports,
          summary: `URL serves "${norm(remoteTitle)}", not the workspace page "${norm(localTitle)}".`,
          findings: [{
            severity: 'high',
            category: 'verification',
            rule: 'wrong-server',
            message: `Start a server in ${root} on a free port, then verify that URL. The current port is serving another build.`,
          }],
          screenshots: [],
        };
        if (ctx.state) ctx.state.webVerify = report;
        return quality.formatBrowser(report);
      }
    } catch {}
  }
  const report = await quality.browserAudit(args.url, {
    viewports,
    timeout: args.timeout,
    output: args.output,
  });
  if (ctx.state) ctx.state.webVerify = report;
  return quality.formatBrowser(report);
}

function normalizeTodos(value) {
  const list = Array.isArray(value) ? value : [];
  return list.slice(0, 30).map((item, index) => {
    if (typeof item === 'string') return { id: index + 1, content: item, status: 'pending' };
    return {
      id: item.id || index + 1,
      content: String(item.content || item.task || item.title || '').slice(0, 240),
      status: ['pending', 'in_progress', 'done', 'blocked'].includes(item.status) ? item.status : 'pending',
    };
  }).filter((item) => item.content);
}

function todoWrite(args, ctx) {
  const todos = normalizeTodos(args.todos || args.items);
  if (ctx.state) ctx.state.todos = todos;
  if (ctx.onEvent) ctx.onEvent({ type: 'todo', todos });
  if (!todos.length) return 'todo list is empty.';
  return todos.map((todo) => `[${todo.status === 'done' ? 'x' : todo.status === 'in_progress' ? '>' : ' '}] ${todo.id}. ${todo.content}`).join('\n');
}

function todoRead(args, ctx) {
  const todos = ctx.state?.todos || [];
  if (!todos.length) return 'todo list is empty.';
  return todos.map((todo) => `[${todo.status === 'done' ? 'x' : todo.status === 'in_progress' ? '>' : ' '}] ${todo.id}. ${todo.content}`).join('\n');
}

function skillList(args = {}) {
  const category = String(args.category || '').toLowerCase();
  const items = skills.list().filter((skill) => !category || String(skill.category || '').toLowerCase().startsWith(category));
  if (!items.length) return category ? `No skill in kategori ${category}.` : 'No skill saved.';
  return items.map((skill) => `- ${skill.slug}${skill.category ? ` [${skill.category}]` : ''}: ${String(skill.description || skill.name).slice(0, 180)}`).join('\n');
}

function skillView(args, ctx = {}) {
  const key = args.name || args.id || args.slug;
  const skill = skills.find(key);
  if (!skill) {
    const tool = get(String(key || '').trim());
    if (tool) {
      return [
        `${key} is a tool, not a skill: call it directly instead of loading it as a skill.`,
        `Call: ${tool.name} with args ${tool.args}`,
        tool.name === 'sculta_model' ? 'Decompose the object into 6-12 named parts first (units("mm"), bevel, shell, ports), then send the whole script in one call.' : '',
      ].filter(Boolean).join('\n');
    }
    return `skill not found: ${key}`;
  }
  if (ctx.state) {
    if (!ctx.state.loadedSkills) ctx.state.loadedSkills = new Set();
    if (!ctx.state.readFiles) ctx.state.readFiles = new Set();
    ctx.state.loadedSkills.add(skill.slug);
  }
  try { require('./skill_store').bump(skill.slug, 'view'); } catch {}
  if (args.file_path) {
    const relative = String(args.file_path).replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = relative.split('/').filter(Boolean);
    if (!parts.length || parts.some((part) => part === '.' || part === '..') || !['references', 'templates', 'scripts', 'assets'].includes(parts[0])) {
      return 'file_path must be inside references/, templates/, scripts/, or assets/.';
    }
    const file = path.join(path.dirname(skill.file), ...parts);
    if (!fs.existsSync(file)) return `skill file not found: ${args.file_path}`;
    if (ctx.state?.readFiles) ctx.state.readFiles.add(`${skill.slug}:${relative}`);
    return cap(fs.readFileSync(file, 'utf8'), 12000);
  }
  return `${cap(`# ${skill.name}\n${skill.description}\n\n${skill.body}`, 11800)}${skills.locationFooter(skill)}`;
}

function invokeSkill(args, ctx = {}) {
  return skillView(args, ctx);
}

function skillManage(args, ctx = {}) {
  if (ctx.state && !ctx.state.readFiles) ctx.state.readFiles = new Set();
  const result = require('./skill_store').manage(args, { ...ctx, actor: ctx.actor || 'agent' });
  if (!result.ok) throw new Error(result.error || 'skill manage failed.');
  if (!ctx.backgroundReview) {
    try { require('./background_review').noteSkillManage(); } catch {}
  }
  const lines = (result.results || []).map((item) => `${item.action} ${item.name || item.slug || ''}${item.file ? ` -> ${item.file}` : ''}`);
  return lines.join('\n');
}

async function skillRun(args, ctx = {}) {
  const skills = require('./skills');
  const skill = skills.find(args.name);
  if (!skill || !skill.file) throw new Error(`skill not found: ${args.name}`);
  const relative = String(args.script || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relative.startsWith('scripts/')) throw new Error('script must be inside the skill scripts/ directory.');
  const root = path.resolve(path.dirname(skill.file));
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) throw new Error('script escapes the skill folder.');
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Script not found: ${relative}`);
  const sandbox = require('./sandbox');
  const ext = path.extname(file).toLowerCase();
  const interpreter = ext === '.py' ? 'python3' : ['.js', '.mjs', '.cjs'].includes(ext) ? process.execPath : ['.sh', '.bash'].includes(ext) ? 'sh' : '';
  const argv = Array.isArray(args.argv) ? args.argv.map(String) : [];
  const command = [interpreter, file, ...argv].filter(Boolean).map(sandbox.quote).join(' ');
  const result = await sandbox.run(command, {
    cwd: ctx.workspace || process.cwd(),
    timeout: Math.max(1000, Math.min(300000, Number(args.timeout) || 60000)),
    fullAccess: Boolean(ctx.fullAccess),
    ctx,
    env: { EXELYN_SKILL_DIR: root, SKILL_DIR: root, ...(args.env && typeof args.env === 'object' ? args.env : {}) },
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  if (result.code !== 0) throw new Error(`skill script ${relative} failed (exit=${result.code}${result.killed ? ', timeout' : ''}):\n${cap(redactSecrets(output), 4000)}`);
  return `Skill script ${skill.slug}/${relative} completed (exit=0).\n${cap(redactSecrets(output), 8000) || '(no output)'}`;
}

function skillSave(args, ctx = {}) {
  const result = require('./skill_store').save({
    name: args.name,
    description: args.description,
    tags: args.tags,
    content: args.content || args.body,
    version: args.version,
    author: args.author,
  }, { ...ctx, actor: 'user' });
  if (!result.ok) throw new Error(result.error);
  return `skill saved: ${result.skill.name} (${result.skill.slug})`;
}

function parseJsonOutput(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1].trim() : raw;
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch {
    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start === -1 || end <= start) return { ok: false, error: 'no JSON' };
    try { return { ok: true, value: JSON.parse(source.slice(start, end + 1)) }; } catch (err) { return { ok: false, error: err.message }; }
  }
}

function validateSchema(value, schema, at = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  const type = String(schema.type || '').toLowerCase();
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (type) {
    const match = type === 'integer' ? Number.isInteger(value) : type === 'number' ? typeof value === 'number' : type === actual;
    if (!match) errors.push(`${at}: expected ${type}, got ${actual}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
    errors.push(`${at}: value is not in the enum`);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!(key in value)) errors.push(`${at}.${key}: required`);
    }
    if (schema.properties && typeof schema.properties === 'object') {
      for (const [key, child] of Object.entries(schema.properties)) {
        if (key in value) errors.push(...validateSchema(value[key], child, `${at}.${key}`));
      }
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => errors.push(...validateSchema(item, schema.items, `${at}[${index}]`)));
  }
  return errors;
}

function schemaFor(args = {}) {
  const raw = args.schema || args.output_schema || args.outputSchema;
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return null; }
  }
  return typeof raw === 'object' ? raw : null;
}

async function delegateWithSchema(task, base, schema) {
  let result = await require('./modern_loop').run(task, base);
  let output = String(result?.output || result?.error || '');
  let parsed = parseJsonOutput(output);
  let errors = schema ? (parsed.ok ? validateSchema(parsed.value, schema) : [parsed.error || 'invalid JSON']) : [];
  if (schema && errors.length) {
    const correction = `${task}\n\nThe previous output did not match the schema. reply with valid JSON only, no markdown, matching this schema:\n${JSON.stringify(schema)}\n\nValidation errors:\n${errors.slice(0, 8).join('\n')}\n\nPrevious output:\n${output.slice(0, 4000)}`;
    result = await require('./modern_loop').run(correction, {
      ...base,
      maxSteps: Math.min(4, Math.max(2, Number(base.maxSteps) || 4)),
      history: [{ role: 'assistant', content: `[output SEBELUMNYA]\n${output.slice(0, 4000)}` }],
    });
    output = String(result?.output || result?.error || '');
    parsed = parseJsonOutput(output);
    errors = parsed.ok ? validateSchema(parsed.value, schema) : [parsed.error || 'invalid JSON'];
  }
  return { result, output, parsed, errors, schema };
}

async function askOracle(args, ctx = {}) {
  const question = String(args.question || args.prompt || '').trim();
  if (!question) throw new Error('question is required.');
  const context = String(args.context || '').trim();
  const model = String(process.env.EXELYN_ORACLE_MODEL || process.env.MODEL_ORACLE || '').trim();
  const providerName = String(process.env.EXELYN_ORACLE_PROVIDER || '').trim();
  const configured = Boolean(model || providerName);
  const prompt = [
    'You are the Oracle: a second opinion for another agent. You cannot use tools and you do not see the conversation.',
    'answer the question directly, name the main risk or trade-off, and give one concrete recommendation.',
    '',
    `question:\n${question.slice(0, 12000)}`,
    context ? `\nCONTEXT:\n${context.slice(0, 12000)}` : '',
  ].filter(Boolean).join('\n');
  let raw;
  try {
    raw = await require('../provider/router').call(prompt, {
      systemPrompt: 'You are a precise, skeptical second-opinion engineer. No tools. Be concise and decisive.',
      role: 'oracle',
      model: model || undefined,
      provider: providerName || undefined,
      maxTokens: 800,
      temperature: 0.2,
    });
  } catch (err) {
    throw new Error(`Oracle unavailable: ${require('../utils/redact').redactSecrets(err.message)}`, { cause: err });
  }
  const text = String(raw || '').trim();
  if (!text) throw new Error('Oracle returned an empty answer.');
  if (ctx.audit) ctx.audit({ type: 'oracle', tool: 'ask_oracle', question: question.slice(0, 500), chars: text.length, configured });
  if (ctx.onEvent) ctx.onEvent({ type: 'oracle', question: question.slice(0, 200), chars: text.length, configured });
  return `[ORACLE${configured ? '' : ' · same model'}] ${text}`;
}

function structuredOutput(args = {}) {
  return require('./structured_output').tool(args);
}

function agentMetrics(args = {}) {
  const metrics = require('./metrics');
  if (args.reset) metrics.reset();
  return JSON.stringify(metrics.snapshot({ limit: args.limit || 10 }), null, 2);
}

function pluginManage(args = {}) {
  const plugins = require('./plugins');
  const action = String(args.action || 'list').toLowerCase();
  const name = String(args.name || args.plugin || '').trim();
  let value;
  if (action === 'list') value = plugins.list();
  else if (action === 'status') value = plugins.status();
  else if (action === 'info') value = plugins.info(name);
  else if (action === 'enable') value = plugins.enable(name);
  else if (action === 'disable') value = plugins.disable(name);
  else if (action === 'load') value = plugins.load(name);
  else if (action === 'unload') value = { unloaded: plugins.unload(name) };
  else if (action === 'reload') value = plugins.reload(name);
  else throw new Error(`unknown plugin action: ${action}`);
  return JSON.stringify(value, null, 2);
}

async function acpAgent(args = {}, ctx = {}) {
  const prompt = String(args.prompt || args.task || '').trim();
  if (!prompt) throw new Error('prompt is required.');
  const acp = require('./acp');
  const cwd = args.cwd ? safePath(args.cwd, ctx) : (ctx.workspace || process.cwd());
  const result = await acp.run({
    command: args.command,
    args: args.acp_args ?? args.args,
    cwd,
    prompt,
    timeoutMs: args.timeout,
    autoApprove: args.auto_approve !== false,
    onUpdate: (update) => {
      if (ctx.onEvent) ctx.onEvent({ type: 'acp_update', update });
    },
  });
  if (ctx.audit) ctx.audit({ type: 'acp', tool: 'acp_agent', sessionId: result.sessionId, stopReason: result.stopReason, chars: result.text.length });
  const details = [
    `[ACP ${result.stopReason || 'unknown'} · session ${result.sessionId}]`,
    result.text || '(ACP produced no text.)',
  ];
  if (result.toolCalls?.length) details.push(`tool calls: ${result.toolCalls.length}`);
  if (result.stderr) details.push(`stderr: ${result.stderr.slice(-1000)}`);
  return details.join('\n');
}

function observabilityStatus() {
  return JSON.stringify(require('./telemetry').status(), null, 2);
}

function a2aOptions(args = {}) {
  return {
    token: args.token || args.auth_token || process.env.EXELYN_A2A_TOKEN || '',
    timeoutMs: args.timeout || args.timeout_ms,
    metadata: args.metadata,
  };
}

async function a2aCard(args = {}) {
  const url = String(args.url || args.base_url || '').trim();
  if (!url) throw new Error('url is required.');
  const result = await require('./a2a').discover(url, a2aOptions(args));
  return JSON.stringify(result, null, 2);
}

async function a2aSend(args = {}, ctx = {}) {
  const url = String(args.url || args.endpoint || '').trim();
  const text = String(args.message || args.task || args.text || '').trim();
  if (!url || !text) throw new Error('url and message are required.');
  const a2a = require('./a2a');
  const options = a2aOptions(args);
  if (ctx.onEvent) ctx.onEvent({ type: 'a2a_send', url, chars: text.length, stream: Boolean(args.stream) });
  if (args.stream) {
    const result = await a2a.stream(url, text, options, (event) => {
      if (ctx.onEvent) ctx.onEvent({ type: 'a2a_event', event });
    });
    if (result?.proof?.present && !result.proof.ok) {
      throw new Error(`A2A proof verification failed: ${(result.proof.errors || []).join('; ')}`);
    }
    return JSON.stringify(result, null, 2);
  }
  const result = await a2a.send(url, text, { ...options, returnImmediately: Boolean(args.return_immediately) });
  if (result?.proof?.present && !result.proof.ok) {
    throw new Error(`A2A proof verification failed: ${(result.proof.errors || []).join('; ')}`);
  }
  return JSON.stringify(result, null, 2);
}

async function a2aGet(args = {}) {
  const url = String(args.url || args.endpoint || '').trim();
  const taskId = String(args.task_id || args.id || '').trim();
  if (!url || !taskId) throw new Error('url and task_id are required.');
  const response = await require('./a2a').getRemoteTask(url, taskId, a2aOptions(args));
  const task = response?.result?.task || response?.result;
  if (task && typeof task === 'object') {
    try { response.proof = require('./proof_bundle').verifyTask(task); } catch (err) {
      response.proof = { ok: false, present: false, errors: [String(err.message || err)] };
    }
  }
  return JSON.stringify(response, null, 2);
}

async function a2aList(args = {}) {
  const url = String(args.url || args.endpoint || '').trim();
  if (!url) throw new Error('url is required.');
  return JSON.stringify(await require('./a2a').listRemoteTasks(url, {
    contextId: args.context_id || undefined,
    status: args.status || undefined,
    pageSize: args.page_size || args.limit || undefined,
    pageToken: args.page_token || undefined,
  }, a2aOptions(args)), null, 2);
}

async function a2aVerifyProof(args = {}) {
  const proof = require('./proof_bundle');
  let bundle = args.proof || args.bundle || args.artifact;
  if (typeof bundle === 'string') bundle = JSON.parse(bundle);
  if (!bundle) {
    const url = String(args.url || args.endpoint || '').trim();
    const taskId = String(args.task_id || args.id || '').trim();
    if (!url || !taskId) throw new Error('proof, or url and task_id, are required.');
    const response = await require('./a2a').getRemoteTask(url, taskId, a2aOptions(args));
    const task = response?.result?.task || response?.result;
    bundle = proof.bundleFromTask(task);
    if (!bundle) throw new Error('The remote task has no proof artifact.');
  }
  return JSON.stringify(proof.verify(bundle), null, 2);
}

async function a2aCancel(args = {}) {
  const url = String(args.url || args.endpoint || '').trim();
  const taskId = String(args.task_id || args.id || '').trim();
  if (!url || !taskId) throw new Error('url and task_id are required.');
  return JSON.stringify(await require('./a2a').cancelRemoteTask(url, taskId, a2aOptions(args)), null, 2);
}


async function speculateTool(args = {}, ctx = {}) {
  const candidates = typeof args.candidates === 'string' ? JSON.parse(args.candidates) : args.candidates;
  const result = await require('./speculation').run({
    candidates,
    cwd: ctx.workspace || process.cwd(),
    testCommand: args.test_command || args.testCommand,
    timeout: args.timeout,
    maxCandidates: args.max_candidates,
  });
  return JSON.stringify(result, null, 2);
}

async function reproForge(args = {}, ctx = {}) {
  const repro = require('./repro');
  const action = String(args.action || 'compile').toLowerCase();
  const cwd = ctx.workspace || process.cwd();
  if (action === 'capture') return JSON.stringify(await repro.capture({ command: args.command, cwd, timeout: args.timeout }), null, 2);
  if (action === 'forge') {
    const bundle = args.bundle || repro.get(args.id);
    if (!bundle) throw new Error('A reproduction bundle or id is required.');
    return JSON.stringify(repro.forge(bundle, { cwd, testPath: args.path }), null, 2);
  }
  if (action === 'list') return JSON.stringify(repro.list(args.limit), null, 2);
  if (action === 'compile') return JSON.stringify(await repro.compile({ command: args.command, cwd, timeout: args.timeout }), null, 2);
  throw new Error(`unknown repro action: ${action}`);
}

async function behaviorDiff(args = {}, ctx = {}) {
  const behavior = require('./behavior_diff');
  const action = String(args.action || 'capture').toLowerCase();
  const label = String(args.label || 'baseline');
  const cwd = ctx.workspace || process.cwd();
  if (action === 'capture') return JSON.stringify(await behavior.capture(label, { command: args.command, cwd, timeout: args.timeout }), null, 2);
  if (action === 'compare') {
    const baseline = behavior.load(label, { cwd });
    if (!baseline) throw new Error(`No behavior baseline for ${label}.`);
    return JSON.stringify(await behavior.compare(label, baseline, { command: args.command, cwd, timeout: args.timeout }), null, 2);
  }
  if (action === 'status') return JSON.stringify(behavior.status(), null, 2);
  throw new Error(`unknown behavior action: ${action}`);
}

function runtimeOSTool(args = {}, ctx = {}) {
  const runtime = require('./runtime_os');
  const action = String(args.action || 'status').toLowerCase();
  const runId = String(args.run_id || args.runId || args.id || '');
  const result = runtime.command(`${action}${runId ? ` ${runId}` : ''}`, ctx);
  return JSON.stringify(result, null, 2);
}

async function hyperAutonomyTool(args = {}, ctx = {}) {
  const core = require('./hyper_autonomy/core');
  const action = String(args.action || 'status').toLowerCase();
  const workspace = args.workspace || ctx.workspace || process.cwd();
  if (action === 'status') return JSON.stringify(core.status(workspace), null, 2);
  if (action === 'route') return JSON.stringify(core.route(args.input || args.task || args.query || '', { workspace }), null, 2);
  if (action === 'staged') return JSON.stringify(core.staged(args.query || args.input || '', workspace), null, 2);
  if (action === 'metrics') return JSON.stringify(require('./hyper_autonomy/metrics').status(workspace), null, 2);
  if (action === 'learning') return JSON.stringify(require('./hyper_autonomy/router_learning').status(workspace), null, 2);
  if (action === 'discover') return JSON.stringify(core.discover({ workspace, need: args.query || args.need || '', limit: args.limit }), null, 2);
  if (action === 'delivery-plan') {
    return JSON.stringify(require('./hyper_autonomy/delivery_autopilot').plan({
      command: args.command || args.input || '',
      branch: args.branch || '',
      apply: args.apply === true,
      allowPush: args.allow_push === true,
      allowPr: args.allow_pr === true,
    }), null, 2);
  }
  if (action === 'canary') {
    return JSON.stringify(require('./hyper_autonomy/canary').compare(args.baseline || {}, args.current || {}, args), null, 2);
  }
  if (action === 'dependency') {
    const audit = require('./hyper_autonomy/dependency_audit');
    return JSON.stringify(audit.plan(audit.parse(args.payload || {}), args), null, 2);
  }
  if (action === 'memory-consolidate') {
    return JSON.stringify(require('./hyper_autonomy/memory_consolidator').run({
      workspace,
      max: args.max,
      threshold: args.threshold,
      apply: args.apply === true,
    }), null, 2);
  }
  if (action === 'docs-audit') {
    return JSON.stringify(require('./hyper_autonomy/docs_sync').audit({
      root: workspace,
      docs: Array.isArray(args.docs) ? args.docs : undefined,
    }), null, 2);
  }
  if (action === 'ops') {
    return JSON.stringify(await require('./hyper_autonomy/ops').dispatch(args.op || args.operation || args.input, args), null, 2);
  }
  throw new Error(`unknown hyper autonomy action: ${action}`);
}

function causalMemoryTool(args = {}, ctx = {}) {
  const memory = require('./causal_memory');
  const action = String(args.action || 'query').toLowerCase();
  if (action === 'record') return JSON.stringify(memory.record(args.kind || 'decision', { text: args.query || args.text, files: args.files, confidence: args.confidence }, ctx), null, 2);
  if (action === 'impact') return JSON.stringify(memory.impact(args.target || args.query, { ctx }), null, 2);
  if (action === 'status') return JSON.stringify(memory.status(ctx), null, 2);
  return JSON.stringify(memory.query(args.query || args.text || '', { ctx, limit: args.limit, kind: args.kind, file: args.file || args.path }), null, 2);
}

async function redteamScan(args = {}, ctx = {}) {
  const result = await require('./redteam').run(args.target || args.path || '.', { cwd: ctx.workspace || process.cwd() });
  return JSON.stringify(result, null, 2);
}

async function nightShiftTool(args = {}, ctx = {}) {
  const night = require('./night_shift');
  const action = String(args.action || 'tick').toLowerCase();
  if (action === 'list') return JSON.stringify(night.list(args.limit), null, 2);
  if (action === 'status') return JSON.stringify({ enabled: night.enabled(), reports: night.list(5).length }, null, 2);
  return JSON.stringify(await night.tick({ cwd: ctx.workspace || process.cwd(), testCommand: args.command, timeout: args.timeout }), null, 2);
}

async function toolForgeTool(args = {}, ctx = {}) {
  const forge = require('./tool_forge');
  const action = String(args.action || 'list').toLowerCase();
  if (action === 'detect') return JSON.stringify(forge.detect({ threshold: args.threshold }), null, 2);
  if (action === 'list') return JSON.stringify(forge.list(), null, 2);
  if (action === 'build') return JSON.stringify(await forge.build({
    name: args.name,
    description: args.description,
    args: args.schema || args.args_schema,
    risk: args.risk,
    implementation: args.implementation,
    testArgs: args.test_args,
  }, { cwd: ctx.workspace || process.cwd(), activate: args.activate !== false }), null, 2);
  throw new Error(`unknown tool forge action: ${action}`);
}

function proofAttest(args = {}, ctx = {}) {
  const attest = require('./attest');
  const action = String(args.action || 'list').toLowerCase();
  if (action === 'verify') return JSON.stringify(attest.verify(args.id || ctx.sessionId), null, 2);
  if (action === 'finalize') return JSON.stringify(attest.finalize(ctx, { success: true }), null, 2);
  return JSON.stringify(attest.list(args.limit), null, 2);
}

function intentGuard(args = {}, ctx = {}) {
  const firewall = require('./intent_firewall');
  const action = String(args.action || 'status').toLowerCase();
  if (action === 'compile') return JSON.stringify(firewall.compile(args.query || args.text || '', ctx), null, 2);
  if (action === 'check') return JSON.stringify(firewall.check(args.tool, args.args || {}, ctx), null, 2);
  return JSON.stringify({ enabled: firewall.enabled(), contract: ctx.intentContract || null, summary: firewall.summary(ctx.intentContract) }, null, 2);
}

async function delegateTask(args, ctx) {
  if (Array.isArray(args.tasks) && args.tasks.length > 1) {
    return delegateParallel(args, ctx);
  }
  const task = String(args.task || args.prompt || '').trim();
  if (!task) throw new Error('task is required.');
  const custom = args.agent ? require('./agents').get(args.agent, ctx) : null;
  if (args.agent && !custom) throw new Error(`agent not found: ${args.agent}`);
  const parentContext = String(args.context || '').trim();
  const schema = schemaFor(args);
  const base = {
    ...ctx,
    history: parentContext
      ? [{ role: 'assistant', content: `[PARENT context — do not repeat this work]\n${parentContext.slice(0, 6000)}` }]
      : [],
    maxSteps: Math.max(1, Math.min(20, Number(args.max_steps) || custom?.maxSteps || (custom ? 10 : 8))),
    isSubagent: true,
    tools: Array.isArray(args.tools) ? args.tools : custom?.tools || undefined,
    model: args.model || custom?.model || ctx.model,
    agentPrompt: custom?.body || ctx.agentPrompt,
    onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true, agent: custom?.name || null }),
  };
  const delegated = await delegateWithSchema(task, base, schema);
  const result = delegated.result;
  const output = delegated.output || 'Subagent produced no output.';
  const meta = [
    result.steps?.length ? `steps=${result.steps.length}` : '',
    result.savedFiles?.length ? `files=${result.savedFiles.slice(0, 12).join(', ')}` : '',
    result.diagnostics?.length ? `diagnostics=${result.diagnostics.length}` : '',
    schema ? `schema_valid=${delegated.errors.length === 0}` : '',
  ].filter(Boolean).join(' · ');
  const schemaNote = schema && delegated.errors.length
    ? `\n\n[SCHEMA ERRORS]\n${delegated.errors.slice(0, 12).join('\n')}`
    : '';
  return meta ? `${output}${schemaNote}\n\n[SUBAGENT RESULT] ${meta}` : `${output}${schemaNote}`;
}

async function delegateParallel(args, ctx) {
  const tasks = Array.isArray(args.tasks)
    ? args.tasks
    : String(args.task || '').split(/\n+/).map((line) => line.replace(/^[-*\d.\s]+/, '').trim()).filter(Boolean);
  if (tasks.length < 2) throw new Error('At least two tasks are required for parallel delegation.');
  const parallel = require('./parallel');
  const result = await parallel.runTasks(tasks, {
    ...ctx,
    maxSteps: Math.max(1, Math.min(12, Number(args.max_steps) || 6)),
    tools: Array.isArray(args.tools) ? args.tools : undefined,
  });
  return `${result.mode === 'worktree' ? 'Parallel worktree' : 'Parallel fallback'}: ${result.results.length} task\n\n${result.summary || ''}`;
}

async function jobCreate(args, ctx) {
  const delegation = require('./delegation');
  const prompt = String(args.prompt || args.task || '').trim();
  if (!prompt) throw new Error('prompt is required.');
  const result = delegation.enqueue(prompt, {
    workspace: ctx.workspace,
    model: args.model || ctx.model,
    maxSteps: args.max_steps,
    context: args.context || '',
    title: args.title || prompt.slice(0, 120),
    priority: args.priority,
    maxAttempts: args.max_attempts,
  });
  if (!result.ok) throw new Error(result.error);
  if (args.wait === true || args.wait === 'true') {
    const done = await delegation.runJob(result.job.id, ctx);
    return `${done.ok ? 'Job complete' : 'Job failed'}: ${result.job.id}\n${String(done.result?.output || done.error || '').slice(0, 4000)}`;
  }
  return `job created: ${result.job.id} (${result.job.state})`;
}

function engineStatus() {
  const engine = require('./autonomy/engine');
  return engine.format(engine.status());
}

function engineRecover() {
  const result = require('./autonomy/engine').recover();
  return `Recovery: ${result.jobs.length} job, ${result.cards.length} card`;
}

function jobList(args = {}) {
  const jobs = require('./job_store');
  const items = jobs.list({ limit: Number(args.limit) || 20, state: args.state });
  if (!items.length) return 'No jobs.';
  return items.map((job) => `${job.id} · ${job.state} · ${job.type} · ${job.title}`).join('\n');
}

function jobSteer(args) {
  const result = require('./delegation').steer(args.job_id || args.id, args.message || args.text);
  if (!result.ok) throw new Error(result.error);
  return `Steering sent to ${args.job_id || args.id}.`;
}

function jobCancel(args) {
  const id = args.job_id || args.id;
  const result = require('./delegation').cancel(id, args.reason);
  if (!result.ok) throw new Error(result.error);
  return `job cancelled: ${id}`;
}

function jobResult(args = {}) {
  const jobs = require('./job_store');
  const id = String(args.job_id || args.id || '').trim();
  if (!id) throw new Error('job_id is required.');
  const job = jobs.get(id);
  if (!job) throw new Error(`job not found: ${id}`);
  return JSON.stringify({
    id: job.id,
    state: job.state,
    title: job.title,
    attempts: job.attempts || 0,
    result: job.result || '',
    artifacts: job.artifacts || [],
    error: job.error || '',
    updatedAt: job.updatedAt,
  }, null, 2);
}

function jobTranscript(args) {
  const items = require('./delegation').transcript(args.job_id || args.id, Number(args.limit) || 50);
  if (!items.length) return 'Transcript is empty.';
  return items.map((item) => `${item.type || ''} ${item.tool || ''} ${String(item.result || item.output || item.error || '').slice(0, 300)}`).join('\n');
}

function kanbanAdd(args, ctx = {}) {
  const result = require('./kanban').create({
    title: args.title || args.prompt,
    prompt: args.prompt || args.task,
    deps: args.deps,
    priority: args.priority,
    baseWorkspace: args.workspace || ctx.workspace,
  });
  if (!result.ok) throw new Error(result.error);
  return `card created: ${result.card.id}`;
}

function kanbanList(args = {}) {
  const board = require('./kanban').board();
  const cards = board.cards.filter((card) => !args.column || card.column === args.column);
  if (!cards.length) return 'Kanban is empty.';
  return cards.map((card) => `${card.id} · ${card.column} · ${card.title}`).join('\n');
}

function kanbanReview(args) {
  const result = require('./kanban').review(args.card_id || args.id, args.decision || args.action, args.note);
  if (!result.ok) throw new Error(result.error);
  return `card ${args.card_id || args.id}: ${result.card.column}`;
}

async function batchRun(args, ctx = {}) {
  const tasks = Array.isArray(args.tasks) ? args.tasks : String(args.prompt || args.task || '').split(/\n+/).filter(Boolean);
  if (!tasks.length) throw new Error('tasks is required.');
  const result = await require('./batch').run(tasks, {
    concurrency: Number(args.concurrency) || 2,
    workspace: args.workspace || ctx.workspace,
    maxSteps: Number(args.max_steps) || 5,
  });
  if (!result.ok) throw new Error(result.error || 'Batch failed.');
  return `batch ${result.runId}: ${result.passed}/${result.total} lulus\n${result.results.map((item) => `${item.ok ? 'OK' : 'FAIL'} ${String(item.output || item.error || '').slice(0, 500)}`).join('\n')}`;
}

function replayTool(args = {}) {
  const replay = require('./replay');
  const id = String(args.id || args.trace_id || args.job_id || '').trim();
  if (!id) return replay.list(Number(args.limit) || 20).map((item) => `${item.kind.padEnd(9)} ${item.id}${item.state ? ` · ${item.state}` : ''}${item.title ? ` · ${item.title}` : ''}`).join('\n') || 'No replay.';
  const data = args.step == null ? replay.inspect(id) : replay.at(id, args.step);
  return replay.format(data);
}

function replayForkTool(args = {}) {
  const id = String(args.id || args.job_id || '').trim();
  if (!id) throw new Error('job id is required.');
  const result = require('./replay').fork(id, { step: args.step, prompt: args.prompt, title: args.title });
  if (!result.ok) throw new Error(result.error);
  return `fork job: ${result.job.id} · from ${result.from} step ${result.step ?? '-'}${result.warning ? `\n${result.warning}` : ''}`;
}

async function impactTestsTool(args = {}, ctx = {}) {
  const impact = require('./impact_tests');
  const action = String(args.action || 'plan').toLowerCase();
  const root = args.workspace || workspace(ctx);
  if (action === 'run') return impact.format(await impact.runAsync({ workspace: root, timeout: args.timeout }));
  if (action === 'last') return impact.format(impact.last());
  const plan = impact.plan({ workspace: root, changedFiles: args.changed_files });
  return [`changed: ${(plan.changed || []).join(', ') || '-'}`, `tests: ${(plan.tests || []).join(', ') || '-'}`, `command: ${plan.command || '-'}`, `reason: ${plan.reason}`].join('\n');
}

function memoryDoctorTool(args = {}) {
  const provenance = require('../utils/memory_provenance');
  const action = String(args.action || 'doctor').toLowerCase();
  if (action === 'backfill') {
    const result = provenance.backfill();
    return `Provenance backfill: ${result.added} entri new, total ${result.total}.`;
  }
  if (action === 'prune') {
    const result = provenance.prune({ expired: true, lowConfidence: Boolean(args.low_confidence) });
    return `memory prune: ${result.removed} entri deleted.`;
  }
  return provenance.format(provenance.doctor({ maxAgeDays: args.max_age_days, minConfidence: args.min_confidence }));
}

function blackboardTool(args = {}, ctx = {}) {
  const board = require('./blackboard');
  const action = String(args.action || 'list').toLowerCase();
  if (action === 'add') {
    const result = board.create({
      title: args.title || args.prompt,
      prompt: args.prompt || args.title,
      priority: args.priority,
      contract: {
        goal: args.goal || args.prompt,
        input: args.input,
        output: args.output,
        acceptance: args.acceptance || args.required,
      },
    });
    return `Task blackboard created: ${result.task.id}`;
  }
  if (action === 'summary') {
    const summary = board.summary();
    return `total=${summary.total} ${Object.entries(summary.counts).map(([key, value]) => `${key}=${value}`).join(' ')}`;
  }
  if (action === 'show') return board.format(board.get(args.id));
  if (action === 'review') {
    const result = board.review(args.id, args.decision || 'approve', args.note);
    if (!result.ok) throw new Error(result.error);
    return `Task ${args.id}: ${result.task.status}`;
  }
  if (action === 'submit') {
    const result = board.submit(args.id, { output: args.output, evidence: args.evidence, artifacts: args.artifacts }, args.owner);
    if (!result.ok) throw new Error(result.error);
    return board.format(result.task);
  }
  if (action === 'run') return board.run(args.id, { ...ctx, workspace: args.workspace || workspace(ctx) }).then((result) => result.ok ? board.format(result.task) : (result.error || 'Blackboard run failed.'));
  const tasks = board.list({ status: args.status, limit: Number(args.limit) || 50 });
  return board.formatList(tasks);
}

async function blackboardRunTool(args = {}, ctx = {}) {
  const result = await require('./blackboard').run(args.id, { ...ctx, workspace: args.workspace || workspace(ctx), maxSteps: args.max_steps });
  if (!result.ok) throw new Error(result.error || 'Blackboard run failed.');
  return require('./blackboard').format(result.task || require('./blackboard').get(args.id));
}

async function benchmarkTool(args = {}, ctx = {}) {
  const benchmark = require('./benchmark');
  const action = String(args.action || 'latest').toLowerCase();
  if (action === 'run') return benchmark.format(await benchmark.run({ workspace: args.workspace || workspace(ctx), model: args.model, cases: args.cases }));
  if (action === 'gate') {
    const result = benchmark.gate({ current: args.id, baseline: args.baseline });
    return [`gate: ${result.ok ? 'PASS' : 'FAIL'}`, ...(result.reasons || []).map((reason) => `- ${reason}`)].join('\n');
  }
  if (action === 'compare') return JSON.stringify(benchmark.compare(benchmark.load(args.baseline), benchmark.load(args.id)), null, 2);
  if (action === 'baseline') {
    const saved = benchmark.saveBaseline(args.id);
    if (!saved.ok) throw new Error(saved.error || 'failed to save the baseline.');
    return `baseline: ${saved.id}`;
  }
  return benchmark.format(benchmark.load(args.id));
}

function policyCheckTool(args = {}, ctx = {}) {
  const result = require('./access_policy').evaluate(args.tool || 'run_command', {
    path: args.path,
    command: args.command,
  }, { ...ctx, workspace: args.workspace || workspace(ctx), risk: args.risk });
  return `decision=${result.decision}${result.reason ? `\nreason=${result.reason}` : ''}${result.rule ? `\nrule=${result.rule}` : ''}`;
}

function calculator(args) {
  const expression = String(args.expression || args.input || '').trim();
  if (!expression) throw new Error('expression is required.');
  const plugins = require('../tools/plugin_loader').loadPlugins();
  if (plugins.calculator) return String(plugins.calculator.run(expression));
  if (!/^[\d\s+\-*/().%^]+$/.test(expression)) throw new Error('unsafe expression.');
  return String(Function(`"use strict"; return (${expression.replace(/\^/g, '**')});`)());
}

function currentTime() {
  return new Date().toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'long' });
}

async function appendFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  assertDesignSkill(file, ctx, 'append to');
  const content = String(args.content == null ? '' : args.content);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const review = await reviewMutation(file, before, before + content, `append ${rel(file, ctx)}`, ctx);
  const saved = checkpoints.create(file, `append ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  return `File appended: ${rel(file, ctx)} (+${content.length} characters) · checkpoint ${saved.id}`;
}

async function prependFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  assertDesignSkill(file, ctx, 'prepend to');
  const content = String(args.content == null ? '' : args.content);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const review = await reviewMutation(file, before, content + before, `prepend ${rel(file, ctx)}`, ctx);
  const saved = checkpoints.create(file, `prepend ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  return `File prepended: ${rel(file, ctx)} (+${content.length} characters) · checkpoint ${saved.id}`;
}

function parseStructuredPatch(patch) {
  const ops = [];
  let current = null;
  const finish = () => { if (current) ops.push(current); current = null; };
  for (const line of String(patch || '').split('\n')) {
    if (/^\*\*\* (?:Begin|End) Patch\s*$/.test(line)) continue;
    const header = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (header) {
      finish();
      current = { kind: header[1].toLowerCase(), path: header[2].trim(), lines: [], hunks: [], moveTo: null };
      continue;
    }
    const move = line.match(/^\*\*\* Move to: (.+)$/);
    if (move) {
      if (!current) throw new Error('Move target without a file section.');
      current.moveTo = move[1].trim();
      continue;
    }
    if (!current) continue;
    if (line.startsWith('@@')) {
      current.hunks.push({ header: line, lines: [] });
      continue;
    }
    if (current.hunks.length) current.hunks[current.hunks.length - 1].lines.push(line);
    else current.lines.push(line);
  }
  finish();
  return ops;
}

function hunkAnchor(header) {
  const text = String(header || '').replace(/^@@\s*/, '').replace(/\s*@@.*$/, '').trim();
  return /^[\-\d]/.test(text) ? '' : text;
}

function applyHunksToContent(content, hunks, label) {
  let text = content;
  for (const hunk of hunks) {
    const oldLines = [];
    const newLines = [];
    for (const raw of hunk.lines) {
      if (raw.startsWith('\\ No newline')) continue;
      if (!raw) { oldLines.push(''); newLines.push(''); continue; }
      const marker = raw[0];
      if (marker === ' ') { oldLines.push(raw.slice(1)); newLines.push(raw.slice(1)); }
      else if (marker === '-') oldLines.push(raw.slice(1));
      else if (marker === '+') newLines.push(raw.slice(1));
      else throw new Error(`${label}: invalid hunk line: ${raw}`);
    }
    const lines = text.split('\n');
    if (!oldLines.length) {
      const anchor = hunkAnchor(hunk.header);
      if (!anchor) throw new Error(`${label}: cannot locate an insertion without a context anchor.`);
      const at = lines.findIndex((line) => line.includes(anchor));
      if (at < 0) throw new Error(`${label}: insertion anchor not found: ${anchor}`);
      lines.splice(at + 1, 0, ...newLines);
      text = lines.join('\n');
      continue;
    }
    const matches = [];
    for (let i = 0; i + oldLines.length <= lines.length; i += 1) {
      if (oldLines.every((line, offset) => lines[i + offset] === line)) matches.push(i);
    }
    if (!matches.length) throw new Error(`${label}: hunk context was not found.`);
    let at = matches[0];
    if (matches.length > 1) {
      const anchor = hunkAnchor(hunk.header);
      const anchored = anchor
        ? matches.filter((index) => lines.slice(Math.max(0, index - 4), index + oldLines.length + 4).some((line) => line.includes(anchor)))
        : [];
      if (anchored.length !== 1) throw new Error(`${label}: hunk context is ambiguous; add a context anchor.`);
      at = anchored[0];
    }
    lines.splice(at, oldLines.length, ...newLines);
    text = lines.join('\n');
  }
  return text;
}

async function applyStructuredPatch(patch, args, ctx) {
  const ops = parseStructuredPatch(patch);
  if (!ops.length) throw new Error('Patch has no file sections.');
  const states = new Map();
  const targets = new Set();
  for (const op of ops) {
    if (op.moveTo && op.kind !== 'update') throw new Error('*** Move to is only valid for update File.');
    const file = safePath(op.path, ctx);
    assertSkillWritable(file);
    assertCreationTarget(file, ctx);
    if (states.has(file)) throw new Error(`Duplicate file section: ${rel(file, ctx)}.`);
    if (op.kind === 'add') {
      if (fs.existsSync(file)) throw new Error(`Add File target already exists: ${rel(file, ctx)}.`);
      const joined = op.lines.filter((line) => line.startsWith('+')).map((line) => line.slice(1)).join('\n');
      const content = joined && !joined.endsWith('\n') ? `${joined}\n` : joined;
      states.set(file, { kind: 'add', file, before: '', content });
    } else if (op.kind === 'delete') {
      if (!fs.existsSync(file)) throw new Error(`Delete File target does not exist: ${rel(file, ctx)}.`);
      states.set(file, { kind: 'delete', file, before: fs.readFileSync(file, 'utf8'), content: null });
    } else if (op.kind === 'update') {
      if (!fs.existsSync(file)) throw new Error(`update File target does not exist: ${rel(file, ctx)}.`);
      const before = fs.readFileSync(file, 'utf8');
      const content = applyHunksToContent(before, op.hunks, rel(file, ctx));
      if (content === before) throw new Error(`update File made no changes: ${rel(file, ctx)}.`);
      const state = { kind: op.moveTo ? 'move' : 'update', file, before, content };
      if (op.moveTo) {
        state.target = safePath(op.moveTo, ctx);
        assertSkillWritable(state.target);
        assertCreationTarget(state.target, ctx);
        if (fs.existsSync(state.target)) throw new Error(`Move target already exists: ${rel(state.target, ctx)}.`);
        if (states.has(state.target) || targets.has(state.target)) throw new Error(`Duplicate move target: ${rel(state.target, ctx)}.`);
        targets.add(state.target);
      }
      states.set(file, state);
    } else {
      throw new Error(`unknown patch operation: ${op.kind}`);
    }
  }
  for (const state of states.values()) {
    if (state.kind !== 'delete') state.review = await reviewMutation(state.file, state.before, state.content, `apply_patch ${rel(state.file, ctx)}`, ctx);
    state.checkpoint = checkpoints.create(state.file, `apply_patch ${rel(state.file, ctx)}`, { turnId: ctx.turnId });
    if (state.target) state.targetCheckpoint = checkpoints.create(state.target, `apply_patch move ${rel(state.target, ctx)}`, { turnId: ctx.turnId });
    if (state.kind !== 'delete') recordDiff(ctx, state.file, state.review, 'apply_patch');
  }
  const written = [];
  try {
    for (const state of states.values()) {
      if (state.kind === 'delete') fs.unlinkSync(state.file);
      else if (state.kind === 'move') {
        fs.mkdirSync(path.dirname(state.target), { recursive: true });
        fs.writeFileSync(state.target, state.review.content, 'utf8');
        try { fs.unlinkSync(state.file); } catch (err) { checkpoints.restore(state.targetCheckpoint.id); throw err; }
      } else {
        fs.mkdirSync(path.dirname(state.file), { recursive: true });
        fs.writeFileSync(state.file, state.review.content, 'utf8');
      }
      written.push(state);
    }
  } catch (err) {
    for (const state of written) {
      try { checkpoints.restore(state.checkpoint.id); } catch {}
      if (state.targetCheckpoint) try { checkpoints.restore(state.targetCheckpoint.id); } catch {}
    }
    throw err;
  }
  for (const state of states.values()) {
    if (state.kind === 'delete') continue;
    try { require('./repo_map').updateFile(state.target || state.file, ctx); } catch {}
  }
  const files = [];
  for (const state of states.values()) {
    files.push(rel(state.file, ctx));
    if (state.target) files.push(rel(state.target, ctx));
  }
  if (ctx.audit) ctx.audit({ type: 'file_patch', tool: 'apply_patch', files, backend: 'structured' });
  return `Patch applied (structured): ${files.join(', ')}`;
}

function patchTargets(patch) {
  const targets = new Set();
  const add = (value) => {
    let target = String(value || '').trim().replace(/^["']|["']$/g, '');
    target = target.replace(/^(?:a|b)\//, '');
    if (!target || target === '/dev/null') return;
    targets.add(target);
  };
  for (const line of String(patch || '').split('\n')) {
    let match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (match) { add(match[1]); add(match[2]); continue; }
    match = line.match(/^--- (?:a\/)?(.+?)(?:\t.*)?$/);
    if (match) { add(match[1]); continue; }
    match = line.match(/^\+\+\+ (?:b\/)?(.+?)(?:\t.*)?$/);
    if (match) { add(match[1]); continue; }
    match = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/);
    if (match) add(match[1]);
  }
  return [...targets];
}

async function applyPatch(args, ctx) {
  const patch = String(args.patch || args.diff || '');
  if (!patch.trim()) throw new Error('patch is required.');
  if (/^\*\*\* Begin Patch\s*$/m.test(patch)) return applyStructuredPatch(patch, args, ctx);
  if (patch.length > 250000) throw new Error('Patch is too large (max 250000 characters).');
  const targets = patchTargets(patch);
  if (!targets.length) throw new Error('Patch has no file targets.');
  const files = targets.map((target) => safePath(target, ctx));
  for (const file of files) {
    assertSkillWritable(file);
    assertCreationTarget(file, ctx);
    assertDesignSkill(file, ctx, 'patch');
  }
  const cwd = workspace(ctx);
  const timeout = commandTimeoutMs('git apply', args.timeout);
  const dry = await sandbox.run('git apply --check --whitespace=nowarn -', { cwd, timeout, ctx, stdin: patch, fullAccess: Boolean(ctx.fullAccess) });
  let backend = 'git';
  if (dry.code !== 0) {
    const fallback = await sandbox.run('patch -p1 --batch --forward --dry-run', { cwd, timeout, ctx, stdin: patch, fullAccess: Boolean(ctx.fullAccess) });
    if (fallback.code !== 0) {
      throw new Error(`Patch check failed:\n${(dry.stderr || fallback.stderr || dry.stdout || fallback.stdout || 'unknown patch error').trim()}`);
    }
    backend = 'patch';
  }
  for (const file of files) checkpoints.create(file, `apply_patch ${rel(file, ctx)}`, { turnId: ctx.turnId });
  const command = backend === 'git' ? 'git apply --whitespace=nowarn -' : 'patch -p1 --batch --forward';
  const result = await sandbox.run(command, { cwd, timeout, ctx, stdin: patch, fullAccess: Boolean(ctx.fullAccess) });
  if (result.code !== 0) throw new Error(`Patch apply failed:\n${(result.stderr || result.stdout || 'unknown patch error').trim()}`);
  for (const file of files) {
    try { require('./repo_map').updateFile(file, ctx); } catch {}
  }
  if (ctx.audit) ctx.audit({ type: 'file_patch', tool: 'apply_patch', files: files.map((file) => rel(file, ctx)), backend });
  return `Patch applied (${backend}): ${files.map((file) => rel(file, ctx)).join(', ')}`;
}

function undoEdit(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  const result = checkpoints.undoPath(file, { turnId: ctx.turnId });
  if (!result.ok) throw new Error(result.error || 'Undo failed.');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  if (ctx.audit) ctx.audit({ type: 'file_undo', tool: 'undo_edit', path: rel(file, ctx), checkpoint: result.checkpoint.id, redo: result.redoId });
  return `Undo: ${rel(file, ctx)} restored from checkpoint ${result.checkpoint.id} · redo ${result.redoId}`;
}

async function deleteFile(args, ctx) {
  const file = safePath(args.path, ctx);
  assertSkillWritable(file);
  assertCreationTarget(file, ctx);
  if (!fs.existsSync(file)) throw new Error(`File does not exist: ${args.path}`);
  if (fs.statSync(file).isDirectory()) throw new Error('Use remove_dir for folders.');
  const before = fs.readFileSync(file, 'utf8');
  const review = await reviewMutation(file, before, '', `delete ${rel(file, ctx)}`, ctx);
  const saved = checkpoints.create(file, `delete ${rel(file, ctx)}`, { turnId: ctx.turnId });
  if (!review.content) fs.unlinkSync(file);
  else fs.writeFileSync(file, review.content, 'utf8');
  try { require('./repo_map').updateFile(file, ctx); } catch {}
  return `${review.content ? 'File partially changed' : 'File deleted'}: ${rel(file, ctx)} · checkpoint ${saved.id}`;
}

function moveFile(args, ctx) {
  const from = safePath(args.from || args.source || args.path, ctx);
  const to = safePath(args.to || args.destination, ctx);
  assertSkillWritable(from);
  assertSkillWritable(to);
  assertCreationTarget(from, ctx);
  assertCreationTarget(to, ctx);
  if (!fs.existsSync(from)) throw new Error(`Source does not exist: ${args.from || args.source || args.path}`);
  checkpoints.create(from, `move ${rel(from, ctx)}`, { turnId: ctx.turnId });
  checkpoints.create(to, `move ${fs.existsSync(to) ? 'overwrite ' : ''}${rel(to, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  return `Dipindah: ${rel(from, ctx)} → ${rel(to, ctx)}`;
}

function copyFile(args, ctx) {
  const from = safePath(args.from || args.source || args.path, ctx);
  const to = safePath(args.to || args.destination, ctx);
  assertSkillWritable(to);
  assertCreationTarget(to, ctx);
  if (!fs.existsSync(from)) throw new Error(`Source does not exist: ${args.from || args.source || args.path}`);
  checkpoints.create(to, `copy ${fs.existsSync(to) ? 'overwrite ' : ''}${rel(to, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return `Disalin: ${rel(from, ctx)} → ${rel(to, ctx)}`;
}

function makeDir(args, ctx) {
  const dir = safePath(args.path, ctx);
  assertSkillWritable(dir);
  assertCreationTarget(dir, ctx);
  fs.mkdirSync(dir, { recursive: true });
  return `folder created: ${rel(dir, ctx)}`;
}

function checkpointTree(dir, ctx) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) checkpointTree(full, ctx);
    else if (entry.isFile()) checkpoints.create(full, `delete ${rel(full, ctx)}`, { turnId: ctx.turnId });
  }
}

function removeDir(args, ctx) {
  const dir = safePath(args.path, ctx);
  assertSkillWritable(dir);
  assertCreationTarget(dir, ctx);
  if (!fs.existsSync(dir)) throw new Error(`Folder does not exist: ${args.path}`);
  if (!fs.statSync(dir).isDirectory()) throw new Error(`Bukan folder: ${args.path}`);
  if (!args.recursive) {
    fs.rmdirSync(dir);
    return `folder deleted: ${rel(dir, ctx)}`;
  }
  checkpointTree(dir, ctx);
  fs.rmSync(dir, { recursive: true, force: true });
  return `folder deleted rekursif: ${rel(dir, ctx)}`;
}

function fileInfo(args, ctx) {
  const file = safePath(args.path, ctx);
  const stat = fs.statSync(file);
  const lines = stat.isFile() ? fs.readFileSync(file, 'utf8').split('\n').length : 0;
  const hash = stat.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
  return [
    `path: ${rel(file, ctx)}`,
    `tipe: ${stat.isDirectory() ? 'folder' : 'file'}`,
    `size: ${stat.size} byte`,
    `row: ${lines}`,
    `mode: ${(stat.mode & 0o777).toString(8)}`,
    `changed: ${stat.mtime.toISOString()}`,
    hash ? `sha256: ${hash}` : '',
  ].filter(Boolean).join('\n');
}

function readJson(args, ctx) {
  const file = safePath(args.path, ctx);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return cap(JSON.stringify(data, null, 2), 12000);
}

function writeJson(args, ctx) {
  const data = args.data == null ? args.content : args.data;
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  JSON.parse(text);
  return writeFile({ path: args.path, content: `${text}\n` }, ctx);
}

function headFile(args, ctx) {
  const file = safePath(args.path, ctx);
  const count = Math.max(1, Math.min(500, Number(args.lines) || 20));
  return cap(fs.readFileSync(file, 'utf8').split('\n').slice(0, count).join('\n'), 12000);
}

function tailFile(args, ctx) {
  const file = safePath(args.path, ctx);
  const count = Math.max(1, Math.min(500, Number(args.lines) || 20));
  return cap(fs.readFileSync(file, 'utf8').split('\n').slice(-count).join('\n'), 12000);
}

function hashFile(args, ctx) {
  const file = safePath(args.path, ctx);
  const algorithm = String(args.algorithm || 'sha256');
  return crypto.createHash(algorithm).update(fs.readFileSync(file)).digest('hex');
}

function replaceInFiles(args, ctx) {
  const query = String(args.query || '');
  const replacement = String(args.replacement == null ? '' : args.replacement);
  if (!query) throw new Error('query is required.');
  const dir = safePath(args.path || '.', ctx);
  const changed = [];
  walk(dir, 8, (full, entry) => {
    if (!entry.isFile()) return;
    if (!/\.(js|ts|tsx|jsx|json|md|txt|css|html|yml|yaml|sh|py)$/i.test(full)) return;
    let content;
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      return;
    }
    if (!content.includes(query)) return;
    assertSkillWritable(full);
    assertCreationTarget(full, ctx);
    checkpoints.create(full, `replace ${rel(full, ctx)}`, { turnId: ctx.turnId });
    fs.writeFileSync(full, content.split(query).join(replacement), 'utf8');
    changed.push(rel(full, ctx));
  }, ctx);
  return changed.length ? `Changed (${changed.length}):\n${changed.join('\n')}` : 'No matching files.';
}


async function runScript(args, ctx) {
  const file = safePath(args.path, ctx);
  if (!fs.existsSync(file)) throw new Error(`Script does not exist: ${args.path}`);
  const ext = path.extname(file).toLowerCase();
  const docker = !ctx.fullAccess && await sandbox.backendAsync() === 'docker';
  const shell = docker ? 'sh' : (process.env.SHELL || (fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh'));
  const commands = {
    '.js': [process.execPath, [file]],
    '.mjs': [process.execPath, [file]],
    '.sh': [shell, [file]],
    '.py': ['python3', [file]],
  };
  const command = commands[ext];
  if (!command) throw new Error(`Unsupported script extension: ${ext}`);
  const scriptPath = docker ? path.basename(file) : file;
  const executable = docker && command[0] === process.execPath ? 'node' : command[0];
  const scriptArgs = command[1].map((item) => (item === file ? scriptPath : item));
  const shellCommand = [executable, ...scriptArgs].map(sandbox.quote).join(' ');
  workspaceGuard.assertCommand(shellCommand, ctx);
  const timeout = commandTimeoutMs(shellCommand, args.timeout);
  const result = await sandbox.run(shellCommand, {
    cwd: path.dirname(file),
    timeout,
    ctx,
    env: args.env && typeof args.env === 'object' && !Array.isArray(args.env) ? args.env : null,
    stdin: args.stdin,
    fullAccess: Boolean(ctx.fullAccess),
    onOutput: ctx.onToolOutput,
  });
  const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
  const summary = `exit=${result.code == null ? 'signal' : result.code}${result.killed ? ' (timeout/cancel)' : ''} [${result.backend}]\n${cap(output || '(no output)', 12000)}`;
  if (result.killed || result.code !== 0) {
    const error = new Error(summary);
    error.exitCode = result.code;
    throw error;
  }
  return summary;
}

async function which(args) {
  const name = String(args.name || args.command || '').trim();
  if (!name) throw new Error('name is required.');
  try {
    const { stdout } = await execFileAsync('which', [name], { timeout: 5000 });
    return stdout.trim() || `${name} not found`;
  } catch {
    return `${name} not found`;
  }
}

function envGet(args) {
  const names = Array.isArray(args.names) ? args.names : [args.name].filter(Boolean);
  if (!names.length) throw new Error('name/names is required.');
  return names.map((name) => {
    const key = String(name);
    const value = process.env[key];
    if (value == null) return `${key}=<missing>`;
    if (/key|token|secret|password|passwd/i.test(key)) return `${key}=<redacted>`;
    return `${key}=${value}`;
  }).join('\n');
}

function systemInfo() {
  return [
    `platform: ${process.platform} ${process.arch}`,
    `node: ${process.version}`,
    `os: ${os.type()} ${os.release()}`,
    `cpu: ${os.cpus().length} core`,
    `memory: ${Math.round(os.totalmem() / 1024 / 1024)} MB`,
    `uptime: ${Math.round(os.uptime() / 60)} minute`,
    `cwd: ${process.cwd()}`,
  ].join('\n');
}

async function diskUsage() {
  try {
    const { stdout } = await execFileAsync('df', ['-h'], { timeout: 5000 });
    return cap(stdout, 12000);
  } catch (err) {
    return `df failed: ${err.message}`;
  }
}

async function processList(args) {
  const limit = Math.max(5, Math.min(100, Number(args.limit) || 30));
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid,comm,args', '--sort=-%cpu'], { timeout: 5000 });
    return cap(stdout.split('\n').slice(0, limit + 1).join('\n'), 12000);
  } catch (err) {
    return `ps failed: ${err.message}`;
  }
}

function killProcess(args) {
  const pid = Number(args.pid);
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('invalid pid.');
  process.kill(pid, args.signal || 'SIGTERM');
  return `Sinyal ${args.signal || 'SIGTERM'} sent to PID ${pid}.`;
}

async function portCheck(args) {
  const port = Number(args.port);
  if (!port) throw new Error('port is required.');
  try {
    const { stdout } = await execFileAsync('ss', ['-ltn'], { timeout: 5000 });
    const lines = stdout.split('\n').filter((line) => line.includes(`:${port}`));
    return lines.length ? lines.join('\n') : `No listener on port ${port}.`;
  } catch (err) {
    return `port check failed: ${err.message}`;
  }
}

function gitLog(args, ctx) {
  return gitCommand(args, ctx, ['log', '--oneline', '-n', String(Math.min(100, Number(args.limit) || 15))]);
}

function gitShow(args, ctx) {
  return gitCommand(args, ctx, ['show', '--stat', String(args.ref || 'HEAD')]);
}

function gitDiff(args, ctx) {
  const extra = ['diff', '--no-ext-diff', '--no-color'];
  if (args.staged || args.cached) extra.push('--cached');
  if (args.stat) extra.push('--stat');
  const ref = String(args.ref || '').trim();
  if (ref) {
    if (ref.startsWith('-')) throw new Error('ref must not start with a dash.');
    extra.push(ref);
  }
  const cwd = safePath(args.cwd || '.', ctx);
  if (args.path) {
    const target = safePath(args.path, ctx);
    const relative = path.relative(cwd, target) || '.';
    extra.push('--', relative);
  }
  return gitCommand({ ...args, path: cwd }, ctx, extra);
}

function gitBranch(args, ctx) {
  return gitCommand(args, ctx, ['branch', '-a', '--no-color']);
}

function gitRemote(args, ctx) {
  return gitCommand(args, ctx, ['remote', '-v']);
}

function gitAdd(args, ctx) {
  const paths = Array.isArray(args.paths) ? args.paths : [args.path || '.'];
  return gitCommand(args, ctx, ['add', '--', ...paths.map(String)]);
}

function gitCommit(args, ctx) {
  const message = String(args.message || '').trim();
  if (!message) throw new Error('message is required.');
  return gitCommand(args, ctx, ['commit', '-m', message]);
}

function gitCheckout(args, ctx) {
  const ref = String(args.ref || args.branch || '').trim();
  if (!ref) throw new Error('ref/branch is required.');
  return gitCommand(args, ctx, ['checkout', ref]);
}

function gitStash(args, ctx) {
  const action = String(args.action || 'list');
  const allowed = ['list', 'push', 'pop', 'apply', 'drop'];
  if (!allowed.includes(action)) throw new Error(`action must be: ${allowed.join(', ')}`);
  return gitCommand(args, ctx, action === 'list' ? ['stash', 'list'] : ['stash', action]);
}

async function extractLinks(args) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL must use http/https.');
  const html = await require('../tools/browser_service').fetchRaw(url);
  const links = [];
  const regex = /href=["']([^"'#]+)["']/gi;
  let match;
  while ((match = regex.exec(html)) && links.length < 80) {
    try {
      links.push(new URL(match[1], url).href);
    } catch {}
  }
  return links.length ? Array.from(new Set(links)).join('\n') : 'No links.';
}

async function downloadFile(args, ctx) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL must use http/https.');
  const file = safePath(args.path, ctx);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 20 * 1024 * 1024) throw new Error('File is too large (>20 MB).');
  checkpoints.create(file, `download ${rel(file, ctx)}`, { turnId: ctx.turnId });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buffer);
  return `Diunduh: ${rel(file, ctx)} (${buffer.length} byte)`;
}

async function httpRequest(args) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL must use http/https.');
  const method = String(args.method || 'GET').toUpperCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(args.timeout) || 15000));
  try {
    const response = await fetch(url, {
      method,
      headers: args.headers && typeof args.headers === 'object' ? args.headers : undefined,
      body: method === 'GET' || method === 'HEAD' ? undefined : String(args.body || ''),
      signal: controller.signal,
    });
    const text = await response.text();
    return `status=${response.status}\n${cap(text, 12000)}`;
  } finally {
    clearTimeout(timer);
  }
}


function memoryList(args) {
  const items = memory.loadMemory().long;
  if (!items.length) return 'Long-term memory is empty.';
  return items.slice(-Math.min(100, Number(args.limit) || 30)).map((item) =>
    `${item.id || '-'} · ${item.type || 'fact'} · ${String(item.content || '').slice(0, 300)}`
  ).join('\n');
}

function memoryDelete(args) {
  const id = String(args.id || '').trim();
  if (!id) throw new Error('id is required.');
  const result = memory.deleteLongTerm(id);
  return `memory deleted: ${result.id} (${result.remaining} remaining)`;
}

function todoUpdate(args, ctx) {
  const todos = ctx.state?.todos || [];
  const id = String(args.id);
  const target = todos.find((todo) => String(todo.id) === id);
  if (!target) throw new Error(`Todo not found: ${id}`);
  if (args.status) target.status = args.status;
  if (args.content) target.content = String(args.content);
  if (ctx.state) ctx.state.todos = todos;
  if (ctx.onEvent) ctx.onEvent({ type: 'todo', todos });
  return `todo ${id} diperbarui: [${target.status}] ${target.content}`;
}

function todoClear(args, ctx) {
  if (ctx.state) ctx.state.todos = [];
  if (ctx.onEvent) ctx.onEvent({ type: 'todo', todos: [] });
  return 'Todo list dibersihkan.';
}

function skillDelete(args) {
  if (args.hard) {
    const result = skills.remove(args.name || args.id || args.slug);
    if (!result.ok) throw new Error(result.error);
    return `skill deleted permanent: ${result.removed}`;
  }
  const result = require('./skill_store').archive(args.name || args.id || args.slug, 'skill_delete_tool');
  if (!result.ok) throw new Error(result.error);
  return `skill archived: ${result.archived} (restore with /curator restore)`;
}

function skillSearch(args) {
  const items = skills.search(args.query, Math.min(50, Number(args.limit) || 20));
  if (!items.length) return 'No matching skills.';
  return items.map((skill) => `- ${skill.slug}: ${skill.description}`).join('\n');
}

async function skillInstall(args, ctx) {
  const result = await skills.install(args.source || args.id || args.url, ctx);
  if (!result.ok) throw new Error(result.error);
  return `skill installed: ${result.skill.name} (${result.skill.slug}) from ${result.origin}`;
}

function skillExport(args) {
  const result = skills.exportSkill(args.name || args.id || args.slug);
  if (!result.ok) throw new Error(result.error);
  return result.content;
}

function skillBundleList() {
  const items = skills.bundles();
  if (!items.length) return 'Belum ada bundle skill.';
  return items.map((bundle) => `- ${bundle.name}: ${bundle.description || '(no description)'} · ${bundle.skills.join(', ')}`).join('\n');
}

function skillBundleView(args) {
  const result = skills.bundleSkills(args.name);
  if (!result.ok) throw new Error(result.error);
  if (!result.skills.length) return `bundle ${result.bundle.name} has no installed skills.`;
  return result.skills.map((skill) => `# ${skill.name}\n${skill.body}`).join('\n\n---\n\n');
}

function scratchWrite(args, ctx = {}) {
  const turnId = ctx.state?.turnId || ctx.turnId;
  const result = require('./workspace_scratch').write(turnId, ctx.workspace, args.path, args.content);
  return `Scratch file written: ${result.relative} (${result.dir})`;
}

async function scratchRun(args, ctx = {}) {
  const turnId = ctx.state?.turnId || ctx.turnId;
  const cwd = args.cwd ? require('path').resolve(ctx.workspace || process.cwd(), args.cwd) : undefined;
  const result = await require('./workspace_scratch').run(turnId, ctx.workspace, args.path, args.args || [], {
    timeout: args.timeout,
    command: args.command,
    cwd,
  });
  const lines = [`exit ${result.code == null ? 'error' : result.code}`];
  if (result.stdout) lines.push(`stdout:\n${result.stdout}`);
  if (result.stderr) lines.push(`stderr:\n${result.stderr}`);
  return lines.join('\n');
}

function scratchKeep(args, ctx = {}) {
  const turnId = ctx.state?.turnId || ctx.turnId;
  const result = require('./workspace_scratch').keep(turnId, ctx.workspace, { artifacts: args.artifacts });
  const artifactLine = result.artifacts?.files?.length ? `\nArtifact disalin (${result.artifacts.files.length}): ${result.artifacts.dir}` : '';
  return `Scratch dipertahankan: ${result.dir}${artifactLine}`;
}

function scratchCleanup(args, ctx = {}) {
  const turnId = ctx.state?.turnId || ctx.turnId;
  const result = require('./workspace_scratch').cleanup(turnId, ctx.workspace, { force: args.force === true });
  return result.kept ? `Scratch dipertahankan: ${result.dir}` : `Scratch dibersihkan (${result.removed} file).`;
}

function scratchStatus(args, ctx = {}) {
  const turnId = ctx.state?.turnId || ctx.turnId;
  const result = require('./workspace_scratch').status(turnId, ctx.workspace);
  if (!result.exists) return 'This scratch turn is empty.';
  return `scratch: ${result.dir}\nkeep=${result.keep}\nfiles:\n${result.files.join('\n') || '(none)'}`;
}

async function codeExec(args, ctx = {}) {
  const result = await require('./code_exec').run(args.code, {
    language: args.language,
    timeout: args.timeout,
    cwd: ctx.workspace,
    rpc: args.rpc === true || Array.isArray(args.tools),
    tools: args.tools,
    ctx,
  });
  return require('./code_exec').format(result);
}

function projectList() {
  const active = projects.active();
  return projects.list().map((project) =>
    `${project.id === active?.id ? '*' : ' '} ${project.id} · ${project.name} · ${project.folders.map((folder) => `@${folder.name}`).join(', ')}`
  ).join('\n');
}

function projectInfo(args) {
  const project = args.id ? projects.get(args.id) : projects.active();
  if (!project) return `Project not found: ${args.id || '(active)'}`;
  return [
    `id: ${project.id}`,
    `name: ${project.name}`,
    `description: ${project.description || '-'}`,
    'folders:',
    ...project.folders.map((folder) => `  @${folder.name} → ${folder.path}`),
  ].join('\n');
}

function projectCreate(args) {
  const result = projects.create({
    name: args.name,
    description: args.description,
    path: args.path,
    folders: args.folders,
    activate: args.activate !== false,
  });
  if (!result.ok) throw new Error(result.error);
  return `Project created: ${result.project.id} (${result.project.name})`;
}

function projectUse(args) {
  const result = projects.use(args.id || args.name);
  if (!result.ok) throw new Error(result.error);
  return `Project active: ${result.project.id} (${result.project.name})`;
}

function projectAddFolder(args) {
  const folderPath = path.resolve(String(args.path || '.'));
  fs.mkdirSync(folderPath, { recursive: true });
  const result = projects.addFolder(args.project || null, args.name, folderPath);
  if (!result.ok) throw new Error(result.error);
  return `folder @${result.folder.name} ditambahkan to ${result.project.id}: ${result.folder.path}`;
}

function projectRemoveFolder(args) {
  const result = projects.removeFolder(args.project || null, args.name);
  if (!result.ok) throw new Error(result.error);
  return `folder @${args.name} removed from ${result.project.id}.`;
}

function projectDelete(args) {
  const result = projects.remove(args.id || args.name);
  if (!result.ok) throw new Error(result.error);
  return `Project deleted: ${result.project.id}. active: ${result.active}`;
}

function clarify(args, ctx) {
  const question = String(args.question || args.text || '').trim();
  if (!question) throw new Error('question is required.');
  if (ctx.state) ctx.state.clarification = question;
  return `PERTANYAAN for USER: ${question}`;
}


function uuid() {
  return crypto.randomUUID();
}

function randomValue(args) {
  const min = Number(args.min) || 0;
  const max = Number(args.max) || 100;
  if (max <= min) throw new Error('max must be greater than min.');
  if (args.integer !== false) return String(Math.floor(Math.random() * (max - min + 1)) + min);
  return String(Math.random() * (max - min) + min);
}

function hashText(args) {
  const text = String(args.text || args.content || '');
  const algorithm = String(args.algorithm || 'sha256');
  return crypto.createHash(algorithm).update(text).digest('hex');
}

function base64Tool(args) {
  const text = String(args.text || args.content || '');
  if (args.decode) return Buffer.from(text, 'base64').toString('utf8');
  return Buffer.from(text, 'utf8').toString('base64');
}

function jsonFormat(args) {
  const raw = String(args.text || args.json || '');
  const parsed = JSON.parse(raw);
  const mode = String(args.mode || 'pretty');
  if (mode === 'minify') return JSON.stringify(parsed);
  if (mode === 'keys') return Object.keys(parsed).join('\n');
  return JSON.stringify(parsed, null, Number(args.indent) || 2);
}

function regexTest(args) {
  const pattern = String(args.pattern || '');
  if (!pattern) throw new Error('pattern is required.');
  const flags = String(args.flags || 'g').replace(/[^gimsuy]/g, '');
  const regex = new RegExp(pattern, flags);
  const text = String(args.text || '');
  const matches = [];
  let match;
  while ((match = regex.exec(text)) && matches.length < 100) {
    matches.push({ match: match[0], index: match.index, groups: match.slice(1) });
    if (!regex.global) break;
  }
  return matches.length ? JSON.stringify(matches, null, 2) : 'No matches.';
}

function diffText(args) {
  const before = String(args.before || args.a || '').split('\n');
  const after = String(args.after || args.b || '').split('\n');
  const max = Math.max(before.length, after.length);
  const lines = [];
  for (let index = 0; index < max; index++) {
    if (before[index] === after[index]) lines.push(`  ${before[index] || ''}`);
    else {
      if (before[index] != null) lines.push(`- ${before[index]}`);
      if (after[index] != null) lines.push(`+ ${after[index]}`);
    }
  }
  return cap(lines.join('\n'), 12000);
}

function sortLines(args) {
  const lines = String(args.text || '').split('\n');
  lines.sort((a, b) => a.localeCompare(b));
  if (args.reverse) lines.reverse();
  return lines.join('\n');
}

function countTokens(args) {
  const text = String(args.text || args.content || '');
  return String(Math.ceil(text.length / 4));
}

function toolList(args, ctx) {
  return allTools().filter((tool) => isAllowed(tool, ctx))
    .map((tool) => `- [${tool.toolset}] ${tool.name}: ${tool.description}`)
    .join('\n');
}

function toolsetList() {
  return toolsets.summary().map((item) =>
    `${item.enabled ? '[x]' : '[ ]'} ${item.id.padEnd(10)} ${item.label} — ${item.description}`
  ).join('\n');
}

function toolsetEnable(args) {
  const result = toolsets.enable(args.name || args.id);
  if (!result.ok) throw new Error(result.error);
  return `Toolset active: ${result.enabled.join(', ')}`;
}

function toolsetDisable(args) {
  const result = toolsets.disable(args.name || args.id);
  if (!result.ok) throw new Error(result.error);
  return `Toolset active: ${result.enabled.join(', ')}`;
}

function cacheStats() {
  return JSON.stringify(cache.stats(), null, 2);
}

function cacheClear() {
  cache.clear();
  return 'Cache dibersihkan.';
}

function guardrailStats(args, ctx) {
  if (!ctx.state?.guard) return 'Guardrail is not active.';
  const guardrails = require('./guardrails');
  return JSON.stringify(guardrails.stats(ctx.state.guard), null, 2);
}

function termux() {
  return require('../tools/termux_api');
}

function ttsTool(args) {
  const text = String(args.text || args.content || '').trim();
  if (!text) throw new Error('text is required.');
  const ok = termux().speak(text, { lang: args.lang || 'id', rate: args.rate || '1.0', pitch: args.pitch || '1.0' });
  return ok ? `TTS: "${text}"` : 'TTS failed. Make sure Termux:API is installed.';
}

const AUDIO_MIME = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
};

async function transcribeAudio(args, ctx = {}) {
  const voice = require('../utils/voice');
  const action = String(args.action || 'transcribe').toLowerCase();
  if (action === 'status') return JSON.stringify(voice.available(), null, 2);
  const input = args.path || args.file;
  if (!input) throw new Error('path is required.');
  const file = safePath(input, ctx);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error(`${input} is not a file.`);
  const buffer = fs.readFileSync(file);
  const mime = AUDIO_MIME[path.extname(file).toLowerCase()] || 'audio/webm';
  const result = await voice.transcribe(buffer, mime, { language: args.language });
  return JSON.stringify({ ...result, file: rel(file, ctx), bytes: buffer.length }, null, 2);
}

function batteryStatus() {
  const battery = termux().getBattery();
  return battery ? JSON.stringify(battery, null, 2) : 'Battery is not available.';
}

function deviceInfo() {
  return JSON.stringify(termux().getDeviceInfo(), null, 2);
}

function clipboardGet() {
  return termux().getClipboard() || '(empty clipboard)';
}

function clipboardSet(args) {
  const text = String(args.text || args.content || '');
  return termux().setClipboard(text) ? 'Clipboard updated.' : 'Failed to set clipboard.';
}

function notify(args) {
  const title = String(args.title || 'Exelyn Babu');
  const content = String(args.content || args.text || '');
  return termux().notify(title, content, { sound: Boolean(args.sound) }) ? 'Notification sent.' : 'Failed to send notification.';
}

function vibrate(args) {
  return termux().vibrate(Number(args.duration) || 500) ? 'Vibration sent.' : 'Vibration failed.';
}

async function deviceLocation() {
  const loc = await termux().getLocation();
  return loc ? JSON.stringify(loc, null, 2) : 'Location is not available.';
}

function smsList(args) {
  const items = termux().getSMS({ limit: Math.min(50, Number(args.limit) || 10), type: args.type || 'inbox' });
  return items.length ? JSON.stringify(items, null, 2) : 'No SMS.';
}

function smsSend(args) {
  const number = String(args.number || '').trim();
  const message = String(args.message || '').trim();
  if (!number || !message) throw new Error('number and message are required.');
  return termux().sendSMS(number, message) ? `SMS sent to ${number}.` : 'Failed to send SMS.';
}

async function takePhoto(args, ctx) {
  const output = safePath(args.path || `output/foto_${Date.now()}.jpg`, ctx);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  return termux().takePicture(output, Number(args.camera) || 0) ? `Photo saved: ${rel(output, ctx)}` : 'Failed to take the photo.';
}

async function telegramPhoto(args, ctx) {
  const file = safePath(args.path || '', ctx);
  const result = await require('./autonomy/telegram').sendPhoto(file, {
    chatId: args.chat_id || args.chatId,
    caption: args.caption || 'Photo from Exelyn Babu',
  });
  if (!result.ok) throw new Error(`Failed to send photo to Telegram: ${result.error || 'all targets failed'}`);
  return `Photo sent to Telegram (${result.results.length} chats).`;
}

async function photoToTelegram(args, ctx) {
  const output = safePath(args.path || `output/foto_${Date.now()}.jpg`, ctx);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const captured = termux().takePicture(output, Number(args.camera) || 0);
  if (!captured || !fs.existsSync(output) || fs.statSync(output).size === 0) {
    throw new Error('Failed to take the photo. Make sure Termux:API and camera permission are active, then try again.');
  }
  const result = await require('./autonomy/telegram').sendPhoto(output, {
    chatId: args.chat_id || args.chatId,
    caption: args.caption || 'Photo from Exelyn Babu',
  });
  if (!result.ok) {
    throw new Error(`Photo saved at ${rel(output, ctx)} but failed to send to Telegram: ${result.error || 'all targets failed'}`);
  }
  return `Photo saved: ${rel(output, ctx)} · sent to Telegram (${result.results.length} chats).`;
}


async function mcpList() {
  const result = await mcp.listTools();
  if (result.missing) return `MCP is not configured. Create ${result.file} (example: mcp.json.example).`;
  if (!result.servers.length) return `No MCP servers in ${result.file}.`;
  const lines = [`MCP server: ${result.servers.join(', ')}`];
  for (const tool of result.tools) {
    if (tool.error) {
      lines.push(`- ${tool.server}: error ${tool.error}`);
    } else if (tool.name) {
      lines.push(`- ${tool.server}/${tool.name}${tool.description ? ` — ${tool.description}` : ''}`);
    }
  }
  return cap(lines.join('\n'), 12000);
}

async function mcpHealth() {
  const result = await mcp.health();
  if (result.missing) return `MCP is not configured. Create ${result.file}.`;
  const lines = [`MCP health: ${result.servers.length} server`];
  for (const server of result.servers) {
    lines.push(`- ${server.server} [${server.transport}] ${server.ok ? 'OK' : 'ERROR'} · ${server.tools} tool · ${server.latencyMs}ms${server.readOnly ? ' · read-only' : ''}${server.error ? ` · ${server.error}` : ''}`);
  }
  return cap(lines.join('\n'), 12000);
}

async function mcpCall(args) {
  const server = String(args.server || '').trim();
  const name = String(args.tool || args.name || '').trim();
  const input = args.args && typeof args.args === 'object' ? args.args : {};
  if (!server || !name) throw new Error('server dan tool wajib diisi.');
  return cap(await mcp.callTool(server, name, input), 12000);
}

function toolSearch(args, ctx = {}) {
  const capabilities = require('./capabilities');
  const query = String(args.query || args.q || '').trim();
  if (!query) throw new Error('query is required.');
  const limit = Math.max(1, Math.min(30, Number(args.limit) || 10));
  const entries = capabilities.search(query, {
    limit,
    kinds: args.kind ? [String(args.kind)] : ['tool', 'mcp'],
    includeSkills: false,
  });
  if (ctx.state && entries.length) {
    if (!ctx.state.discoveredTools) ctx.state.discoveredTools = new Set();
    for (const entry of entries) ctx.state.discoveredTools.add(entry.name);
  }
  if (!entries.length) return `No matching tools for: ${query}`;
  return [
    `Tools for "${query}" (${entries.length}):`,
    ...entries.map((entry) => {
      const tool = get(entry.name);
      const readOnly = (tool?.risk || entry.risk || 'read') === 'read';
      return `- ${entry.name} [${entry.toolset}/${entry.risk}; ${readOnly ? 'read-only' : 'mutating'}] ${entry.description} arguments: ${entry.args}`;
    }),
    '',
    'Use tool_describe for the full schema, then tool_call to invoke one or more tools in a batch. The selected tool will also be available directly on the next step.',
  ].join('\n');
}

function toolDescribe(args = {}) {
  const capabilities = require('./capabilities');
  let names = Array.isArray(args.names) ? args.names : [args.name || args.tool].filter(Boolean);
  if (!names.length && args.query) {
    names = capabilities.search(String(args.query), { limit: 8, kinds: ['tool', 'mcp'], includeSkills: false }).map((entry) => entry.name);
  }
  if (!names.length) throw new Error('name, names, or query is required.');
  const described = names.slice(0, 20).map((name) => {
    const tool = get(name);
    if (!tool) return { name, found: false, error: 'Tool not found.' };
    return {
      name: tool.name,
      found: true,
      description: tool.description,
      toolset: tool.toolset || 'core',
      risk: tool.risk || 'read',
      args_example: tool.args || '{}',
      input_schema: {
        type: 'object',
        properties: toolProperties(tool),
        required: tool.requiredArgs || REQUIRED_ARGS[tool.name] || [],
        additionalProperties: true,
      },
      annotations: {
        readOnlyHint: (tool.risk || 'read') === 'read',
        destructiveHint: (tool.risk || 'read') !== 'read',
        idempotentHint: false,
        openWorldHint: ['web', 'browser', 'channel'].includes(tool.toolset),
      },
    };
  });
  return JSON.stringify(described.length === 1 ? described[0] : described, null, 2);
}

function normalizeToolCalls(args = {}) {
  const raw = Array.isArray(args.calls) ? args.calls : [{ name: args.name || args.tool, arguments: args.arguments || args.args }];
  return raw.map((call) => {
    const name = String(call?.name || call?.tool || '').trim();
    let parsed = call?.arguments ?? call?.args ?? {};
    if (typeof parsed === 'string') {
      try { parsed = parsed.trim() ? JSON.parse(parsed) : {}; } catch { parsed = { input: parsed }; }
    }
    return { name, arguments: parsed && typeof parsed === 'object' ? parsed : {} };
  }).filter((call) => call.name);
}

async function toolCall(args = {}, ctx = {}) {
  const calls = normalizeToolCalls(args);
  if (!calls.length) throw new Error('calls must contain at least one {name, arguments}.');
  const scoped = {
    ...ctx,
    tools: [...new Set([...(Array.isArray(ctx.tools) ? ctx.tools : []), ...calls.map((call) => call.name)])],
  };
  const results = [];
  for (const call of calls) {
    const tool = get(call.name);
    if (!tool) {
      results.push({ name: call.name, ok: false, error: 'Tool not found.' });
      continue;
    }
    const normalized = normalizeToolArgs(call.name, call.arguments);
    const missing = (tool.requiredArgs || REQUIRED_ARGS[call.name] || []).filter((key) => normalized[key] === undefined || normalized[key] === null || normalized[key] === '');
    if (missing.length) {
      results.push({ name: call.name, ok: false, error: `Missing required arguments: ${missing.join(', ')}. tool was not executed.` });
      continue;
    }
    try {
      const result = await execute(call.name, normalized, scoped);
      results.push({ name: call.name, ok: true, result });
    } catch (err) {
      results.push({ name: call.name, ok: false, error: err.message });
    }
  }
  return JSON.stringify({ ok: results.every((item) => item.ok), results }, null, 2);
}

function capabilityList(args = {}) {
  const capabilities = require('./capabilities');
  const stats = capabilities.stats();
  const kind = String(args.kind || '').trim().toLowerCase();
  const domain = String(args.domain || args.toolset || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(100, Number(args.limit) || 30));
  let entries = capabilities.list({ includeMcp: true });
  if (kind) entries = entries.filter((entry) => entry.kind === kind);
  if (domain) entries = entries.filter((entry) => `${entry.toolset} ${entry.category || ''} ${entry.source}`.toLowerCase().includes(domain));
  const lines = [
    `Capabilities: ${stats.total}/${stats.target} (${Object.entries(stats.byKind).map(([key, value]) => `${key}=${value}`).join(', ')})`,
    `Profile: ${capabilities.activeProfile()}`,
  ];
  for (const entry of entries.slice(0, limit)) {
    lines.push(`- ${entry.kind} ${entry.name} [${entry.toolset}] ${entry.description}`);
  }
  if (entries.length > limit) lines.push(`… ${entries.length - limit} more`);
  return cap(lines.join('\n'), 12000);
}

function capabilityProfile(args = {}) {
  const capabilities = require('./capabilities');
  const name = String(args.name || args.profile || '').trim();
  if (name) {
    const result = capabilities.setProfile(name);
    if (!result.ok) throw new Error(result.error);
    return `Capability profile active: ${result.profile}`;
  }
  return [
    `Active profile: ${capabilities.activeProfile()}`,
    ...capabilities.profiles().map((item) => `- ${item.id}: ${item.description}`),
  ].join('\n');
}

function commandStatus(args = {}, ctx = {}) {
  const job = commandJobs.status(args.id, ctx);
  const lines = [
    `id=${job.id} running=${job.running ? 'yes' : 'no'} exit=${job.exitCode == null ? 'unknown' : job.exitCode}`,
    `command=${job.command}`,
    job.output ? `--- output ---\n${job.output}` : '--- output ---\n(no output yet)',
  ];
  return lines.join('\n');
}

function commandOutput(args = {}, ctx = {}) {
  const job = commandJobs.output(args.id, args, ctx);
  return `id=${job.id} log=${job.log}\n${job.output || '(no output yet)'}`;
}

function commandStop(args = {}, ctx = {}) {
  const job = commandJobs.stop(args.id, ctx);
  return job.stopped ? `Stopped ${job.id} (pid ${job.pid}).` : `${job.id} is not running (${job.reason || 'already exited'}).`;
}

function commandList(args = {}, ctx = {}) {
  const jobs = commandJobs.list(ctx, args.limit || 20);
  if (!jobs.length) return 'No background commands.';
  return jobs.map((job) => `- ${job.id} running=${job.running ? 'yes' : 'no'} pid=${job.pid} ${job.command}`).join('\n');
}

function finishTask(args = {}) {
  return String(args.message || args.answer || args.summary || 'Task finished.').trim();
}

const BASE_TOOLS = [
  {
    name: 'read_file',
    description: 'Read a file in the workspace. Use start/end for a line range.',
    args: '{"path":"relatif","start":1,"end":200}',
    risk: 'read',
    run: readFile,
  },
  {
    name: 'list_files',
    description: 'View the workspace folder structure.',
    args: '{"path":".","depth":2}',
    risk: 'read',
    run: listFiles,
  },
  {
    name: 'search_files',
    description: 'Search text/regex in workspace files.',
    args: '{"query":"regex","path":".","case_sensitive":false}',
    risk: 'read',
    run: searchFiles,
  },
  {
    name: 'write_file',
    description: 'Write a new file or overwrite a file. Requires approval and creates a checkpoint.',
    args: '{"path":"relatif","content":"isi lengkap"}',
    risk: 'write',
    approval: true,
    run: writeFile,
  },
  {
    name: 'edit_file',
    description: 'Replace text in a file. Old text must be unique unless replace_all=true. Requires approval and creates a checkpoint.',
    args: '{"path":"relatif","old":"teks lama","new":"teks baru","replace_all":false}',
    risk: 'write',
    approval: true,
    run: editFile,
  },
  {
    name: 'run_command',
    description: 'Run a shell command in the workspace. Set background=true for long builds and poll with command_status/command_output. Use stdin for prompts and env for temporary variables.',
    args: '{"command":"npm test","cwd":".","timeout":600000,"background":false,"stdin":"","env":{}}',
    risk: 'exec',
    approval: true,
    run: runCommand,
  },
  {
    name: 'finish',
    description: 'Signal that the task is complete or blocked. Send the final user-facing message.',
    args: '{"message":"summary of the result, verification, and next steps"}',
    risk: 'read',
    run: finishTask,
  },
  tool('command_status', 'terminal', 'Check a background command started with run_command background=true.', '{"id":"cmd-..."}', 'read', commandStatus, { cache: false }),
  tool('command_output', 'terminal', 'Read the latest output from a background command.', '{"id":"cmd-...","tail":8000}', 'read', commandOutput, { cache: false }),
  tool('command_stop', 'terminal', 'Stop a background command.', '{"id":"cmd-..."}', 'exec', commandStop, { cache: false }),
  tool('command_list', 'terminal', 'List background commands in this workspace.', '{"limit":20}', 'read', commandList, { cache: false }),
  {
    name: 'git_status',
    description: 'Git workspace status.',
    args: '{"path":"."}',
    risk: 'read',
    run: (args, ctx) => gitCommand(args, ctx, ['status', '--short', '--branch']),
  },
  {
    name: 'git_diff',
    description: 'Diff git workspace.',
    args: '{"path":".","staged":false,"stat":false,"ref":""}',
    risk: 'read',
    run: gitDiff,
  },
  {
    name: 'web_search',
    description: 'Search the web for information.',
    args: '{"query":"topik","limit":6}',
    risk: 'read',
    run: webSearch,
  },
  {
    name: 'fetch_url',
    description: 'Fetch and read the content of a web page.',
    args: '{"url":"https://..."}',
    risk: 'read',
    run: fetchUrl,
  },
  {
    name: 'memory_save',
    description: 'Save durable facts, preferences, or conventions to long-term memory (memory/MEMORY.md or memory/USER.md). Use this instead of write_file when the user asks you to remember something.',
    args: '{"content":"...","target":"memory|user","mode":"append"}',
    risk: 'read',
    run: memorySave,
  },
  {
    name: 'memory_read',
    description: 'Read the persistent MEMORY.md or USER.md.',
    args: '{"target":"memory|user"}',
    risk: 'read',
    run: memoryRead,
  },
  {
    name: 'memory_search',
    description: 'Search relevant memory.',
    args: '{"query":"...","limit":5}',
    risk: 'read',
    run: memorySearch,
  },
  {
    name: 'session_search',
    description: 'Search old conversations in saved sessions. Use offset for the next page of results.',
    args: '{"query":"...","session_id":"...","offset":0,"limit":10}',
    risk: 'read',
    run: sessionSearch,
  },
  {
    name: 'recall',
    description: 'Search old sessions or create a session digest to continue work without repeating context.',
    args: '{"query":"...","session_id":"...","limit":10}',
    risk: 'read',
    run: recall,
  },
  {
    name: 'semantic_search',
    description: 'Search code and documents by meaning, not just symbol name. The index is created automatically on first use.',
    args: '{"query":"...","limit":8}',
    risk: 'read',
    run: semanticSearch,
  },
  {
    name: 'ci_status',
    description: 'View the latest GitHub Actions workflow status for this branch.',
    args: '{"branch":"..."}',
    risk: 'read',
    run: ciStatus,
  },
  {
    name: 'pr_review',
    description: 'Review a GitHub pull request: diff, risks, missing tests, and security findings.',
    args: '{"number":1,"post":false,"ai":true}',
    risk: 'read',
    run: prReviewTool,
  },
  {
    name: 'security_scan',
    description: 'Scan secrets, dependency vulnerabilities, and copyleft licenses, and create an SBOM.',
    args: '{"audit":true,"license":true,"sbom":true}',
    risk: 'read',
    run: securityScan,
  },
  {
    name: 'web_audit',
    description: 'Static frontend audit: XSS/secret security, accessibility, anti-slop, design quality, responsive behavior, state, and placeholders. Set design=true for redesign/anti-generic tasks.',
    args: '{"path":".","include_tests":false,"max_files":1200,"design":false}',
    risk: 'read',
    run: webAudit,
  },
  {
    name: 'web_verify',
    description: 'Verify URL rendering in Chromium: overflow, contrast, labels, targets, focus, console, and 390/768/1440 px screenshots.',
    args: '{"url":"http://localhost:3000","viewports":[390,768,1440],"timeout":30000}',
    risk: 'read',
    run: webVerify,
  },
  {
    name: 'todo_write',
    description: 'Create or replace the todo list for a multi-step task.',
    args: '{"todos":[{"content":"...","status":"pending"}]}',
    risk: 'read',
    run: todoWrite,
  },
  {
    name: 'todo_read',
    description: 'Read the current todo list.',
    args: '{}',
    risk: 'read',
    run: todoRead,
  },
  {
    name: 'skill_list',
    description: 'View saved skills and procedures.',
    args: '{}',
    risk: 'read',
    run: skillList,
  },
  {
    name: 'skill_view',
    description: 'Read the full skill content (progressive disclosure). This is the only way to load a skill from available_skills.',
    args: '{"name":"...","file_path":"references/..."}',
    risk: 'read',
    run: skillView,
  },
  {
    name: 'invoke_skill',
    description: 'Alias for skill_view to load a skill by name from available_skills.',
    args: '{"name":"..."}',
    risk: 'read',
    run: invokeSkill,
  },
  {
    name: 'skill_run',
    description: 'Run a script included with the skill in scripts/. Requires approval.',
    args: '{"name":"...","script":"scripts/run.py","argv":[],"timeout":60000}',
    risk: 'exec',
    approval: true,
    run: skillRun,
  },
  {
    name: 'skill_save',
    description: 'Save a new procedure/skill.',
    args: '{"name":"...","content":"..."}',
    risk: 'read',
    run: skillSave,
  },
  {
    name: 'delegate_task',
    description: 'Hand a subtask to a subagent with isolated context.',
    args: '{"task":"...","model":"...","max_steps":8,"context":"...","tools":["read_file","search_files"],"tasks":[{"task":"...","model":"...","schema":{}}]}',
    risk: 'read',
    run: delegateTask,
  },
  {
    name: 'delegate_parallel',
    description: 'Run several independent subtasks in parallel using git worktrees; results are merged automatically.',
    args: '{"tasks":["subtask 1","subtask 2"],"max_steps":6}',
    risk: 'exec',
    approval: true,
    run: delegateParallel,
  },
  {
    name: 'job_create',
    description: 'Create a durable autonomous job for a subagent; it can be awaited or run in the background.',
    args: '{"prompt":"...","title":"...","context":"...","max_steps":12,"priority":0,"max_attempts":3,"wait":false}',
    risk: 'exec',
    approval: true,
    run: jobCreate,
  },
  {
    name: 'engine_status',
    description: 'View autonomy-engine status: jobs, delegation, Kanban, scheduler, goals, and loops.',
    args: '{}',
    risk: 'read',
    run: engineStatus,
  },
  {
    name: 'engine_recover',
    description: 'Recover jobs and cards with expired leases.',
    args: '{}',
    risk: 'write',
    approval: true,
    run: engineRecover,
  },
  {
    name: 'job_list',
    description: 'View autonomous jobs and their status.',
    args: '{"state":"queued|running|done|failed","limit":20}',
    risk: 'read',
    run: jobList,
  },
  {
    name: 'job_steer',
    description: 'Send new instructions to a running job.',
    args: '{"job_id":"...","message":"..."}',
    risk: 'write',
    approval: true,
    run: jobSteer,
  },
  {
    name: 'job_cancel',
    description: 'Batalkan job otonom.',
    args: '{"job_id":"...","reason":"..."}',
    risk: 'write',
    approval: true,
    run: jobCancel,
  },
  {
    name: 'job_result',
    description: 'Fetch the final result of an autonomous job: output, artifacts, and errors.',
    args: '{"job_id":"..."}',
    risk: 'read',
    run: jobResult,
  },
  {
    name: 'job_transcript',
    description: 'Read the live transcript of an autonomous job.',
    args: '{"job_id":"...","limit":50}',
    risk: 'read',
    run: jobTranscript,
  },
  {
    name: 'kanban_add',
    description: 'Add a local Kanban card.',
    args: '{"title":"...","prompt":"...","deps":["card-id"],"priority":0}',
    risk: 'write',
    approval: true,
    run: kanbanAdd,
  },
  {
    name: 'kanban_list',
    description: 'View the local Kanban board.',
    args: '{"column":"ready|running|review|done"}',
    risk: 'read',
    run: kanbanList,
  },
  {
    name: 'kanban_review',
    description: 'Approve or request changes on a Kanban card.',
    args: '{"card_id":"...","decision":"approve|changes","note":"..."}',
    risk: 'write',
    approval: true,
    run: kanbanReview,
  },
  {
    name: 'batch_run',
    description: 'Run a local batch of tasks with bounded concurrency and trajectories.',
    args: '{"tasks":["..."],"concurrency":2,"max_steps":5}',
    risk: 'exec',
    approval: true,
    run: batchRun,
  },
  {
    name: 'replay_show',
    description: 'Replay a trace or job, show the timeline, or jump to a specific step.',
    args: '{"id":"trace-or-job","step":4,"limit":20}',
    risk: 'read',
    run: replayTool,
  },
  {
    name: 'replay_fork',
    description: 'Fork a job from a specific step checkpoint for time travel.',
    args: '{"id":"job-id","step":4,"prompt":"...","title":"..."}',
    risk: 'write',
    approval: true,
    run: replayForkTool,
  },
  {
    name: 'impact_tests',
    description: 'Plan or run only the tests affected by changed files.',
    args: '{"action":"plan|run|last","changed_files":["src/a.js"]}',
    risk: 'exec',
    approval: true,
    run: impactTestsTool,
  },
  {
    name: 'memory_doctor',
    description: 'Check memory provenance, stale/expired entries, confidence, and duplicates; prune with control.',
    args: '{"action":"doctor|provenance|backfill|prune","low_confidence":false}',
    risk: 'write',
    approval: true,
    run: memoryDoctorTool,
  },
  {
    name: 'blackboard_list',
    description: 'View the local blackboard and task contracts.',
    args: '{"status":"open|review|done","limit":50}',
    risk: 'read',
    run: (args, ctx) => blackboardTool({ ...args, action: 'list' }, ctx),
  },
  {
    name: 'blackboard_add',
    description: 'Add a blackboard task with a contract and acceptance criteria.',
    args: '{"title":"...","prompt":"...","acceptance":["test lulus"],"priority":0}',
    risk: 'write',
    approval: true,
    run: (args, ctx) => blackboardTool({ ...args, action: 'add' }, ctx),
  },
  {
    name: 'blackboard_run',
    description: 'Run a blackboard task through the delegation worker and submit evidence.',
    args: '{"id":"task-id","max_steps":8}',
    risk: 'exec',
    approval: true,
    run: blackboardRunTool,
  },
  {
    name: 'blackboard_review',
    description: 'Approve or request changes on a blackboard task result.',
    args: '{"id":"task-id","decision":"approve|changes","note":"..."}',
    risk: 'write',
    approval: true,
    run: (args, ctx) => blackboardTool({ ...args, action: 'review' }, ctx),
  },
  {
    name: 'benchmark_run',
    description: 'Run a self-benchmark for latency, tokens, and pass rate; can gate against a baseline.',
    args: '{"action":"run|gate|compare|baseline|latest","id":"...","baseline":"..."}',
    risk: 'exec',
    approval: true,
    run: benchmarkTool,
  },
  {
    name: 'policy_check',
    description: 'Check the policy decision for a tool, path, command, and risk.',
    args: '{"tool":"run_command","command":"npm test","path":".","risk":"exec"}',
    risk: 'read',
    run: policyCheckTool,
  },
  {
    name: 'calculator',
    description: 'Hitung ekspresi matematika.',
    args: '{"expression":"2+2*3"}',
    risk: 'read',
    run: calculator,
  },
  {
    name: 'repo_map',
    description: 'Map the repo structure: files, symbols, imports, and an architecture summary.',
    args: '{"limit":80}',
    risk: 'read',
    run: repoMapTool,
  },
  {
    name: 'search_symbols',
    description: 'Find a function/class/symbol in the repo.',
    args: '{"query":"nama","limit":20}',
    risk: 'read',
    run: searchSymbolsTool,
  },
  {
    name: 'find_references',
    description: 'Find every reference to a symbol name in the repo.',
    args: '{"name":"nama","limit":40}',
    risk: 'read',
    run: findReferencesTool,
  },
  {
    name: 'impact_analysis',
    description: 'View files that depend on a given file.',
    args: '{"path":"src/app.ts","limit":40}',
    risk: 'read',
    run: impactAnalysisTool,
  },
  {
    name: 'agent_list',
    description: 'List custom agents from .exelyn/agents.',
    args: '{}',
    risk: 'read',
    run: agentListTool,
  },
  {
    name: 'agent_view',
    description: 'Read a custom agent definition.',
    args: '{"name":"reviewer"}',
    risk: 'read',
    run: agentViewTool,
  },
  {
    name: 'channel_send',
    description: 'Send results to a Discord/Slack/Telegram webhook.',
    args: '{"channel":"slack","text":"..."}',
    risk: 'exec',
    approval: true,
    run: channelSend,
  },
  {
    name: 'telegram_photo',
    description: 'Send a local photo file to Telegram through the bot. Requires approval.',
    args: '{"path":"output/foto.jpg","caption":"..."}',
    risk: 'exec',
    approval: true,
    run: telegramPhoto,
  },
  {
    name: 'photo_to_telegram',
    description: 'Take a camera photo and send it to Telegram in one step. Requires approval.',
    args: '{"camera":0,"caption":"..."}',
    risk: 'exec',
    approval: true,
    run: photoToTelegram,
  },
  {
    name: 'schedule_add',
    description: 'Create a natural-language schedule, for example every Monday 09:00.',
    args: '{"when":"setiap senin 09:00","task":"cek repo","channel":"slack"}',
    risk: 'write',
    approval: true,
    run: scheduleAdd,
  },
  {
    name: 'schedule_list',
    description: 'List automatic schedules.',
    args: '{}',
    risk: 'read',
    run: scheduleList,
  },
  {
    name: 'schedule_remove',
    description: 'Delete a schedule.',
    args: '{"id":"job-..."}',
    risk: 'write',
    approval: true,
    run: scheduleRemove,
  },
  {
    name: 'read_image',
    description: 'Read an image or screenshot with a vision model. Useful for UI debugging and OCR.',
    args: '{"path":"screenshot.png","prompt":"Jelaskan error UI ini"}',
    risk: 'read',
    run: readImage,
  },
  {
    name: 'image_info',
    description: 'Image format and size info.',
    args: '{"path":"screenshot.png"}',
    risk: 'read',
    run: imageInfo,
  },
  {
    name: 'browser_open',
    description: 'Open a URL in Chromium and take a page snapshot.',
    args: '{"url":"http://localhost:3000","headless":true}',
    risk: 'read',
    run: browserOpen,
  },
  {
    name: 'browser_snapshot',
    description: 'Fetch text and interactive elements from the active page.',
    args: '{"max":12000}',
    risk: 'read',
    run: browserSnapshot,
  },
  {
    name: 'browser_click',
    description: 'Click an element by selector or text.',
    args: '{"selector":"button.login"}',
    risk: 'exec',
    approval: true,
    run: browserClick,
  },
  {
    name: 'browser_type',
    description: 'Fill an input on the active page.',
    args: '{"selector":"input[name=email]","text":"...","enter":false}',
    risk: 'exec',
    approval: true,
    run: browserType,
  },
  {
    name: 'browser_press',
    description: 'Press a keyboard key on the active page, optionally with modifiers.',
    args: '{"key":"Enter","modifiers":["Control"]}',
    risk: 'exec',
    approval: true,
    run: browserPress,
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page, or scroll a selector into view.',
    args: '{"y":700}',
    risk: 'read',
    run: browserScroll,
  },
  {
    name: 'browser_hover',
    description: 'Hover an element by selector or text.',
    args: '{"selector":".menu"}',
    risk: 'exec',
    approval: true,
    run: browserHover,
  },
  {
    name: 'browser_select',
    description: 'Select an option in a native select element.',
    args: '{"selector":"select#country","value":"ID"}',
    risk: 'exec',
    approval: true,
    run: browserSelect,
  },
  {
    name: 'browser_click_at',
    description: 'Click at viewport coordinates for canvas or visual UI targets.',
    args: '{"x":420,"y":310}',
    risk: 'exec',
    approval: true,
    run: browserClickAt,
  },
  {
    name: 'browser_upload',
    description: 'Upload local files to a browser page file input (attach file in browser form).',
    args: '{"selector":"input[type=file]","files":["/path/file.pdf"]}',
    risk: 'exec',
    approval: true,
    run: browserUpload,
  },
  {
    name: 'browser_navigate',
    description: 'Go back, forward, reload, or open a URL in the active page.',
    args: '{"action":"back"}',
    risk: 'exec',
    approval: true,
    run: browserNavigate,
  },
  {
    name: 'browser_wait',
    description: 'Wait for a selector or duration.',
    args: '{"selector":"#app","timeout":10000}',
    risk: 'read',
    run: browserWait,
  },
  {
    name: 'browser_screenshot',
    description: 'Save a screenshot of the active page.',
    args: '{"path":"memory/screenshots/page.png","full_page":false}',
    risk: 'write',
    approval: true,
    run: browserScreenshot,
  },
  {
    name: 'browser_console',
    description: 'Read browser console logs and page errors.',
    args: '{"limit":50}',
    risk: 'read',
    run: browserConsole,
  },
  {
    name: 'browser_network',
    description: 'Read browser network requests/responses.',
    args: '{"limit":80}',
    risk: 'read',
    run: browserNetwork,
  },
  {
    name: 'browser_assert',
    description: 'Ensure a selector exists or has the expected count.',
    args: '{"selector":".success","count":1}',
    risk: 'read',
    run: browserAssert,
  },
  {
    name: 'browser_close',
    description: 'Close the active browser.',
    args: '{}',
    risk: 'read',
    run: browserClose,
  },
  {
    name: 'time',
    description: 'Current time and date.',
    args: '{}',
    risk: 'read',
    run: currentTime,
  },
];

const BASE_META = {
  read_file: { toolset: 'core' },
  list_files: { toolset: 'core' },
  search_files: { toolset: 'search' },
  write_file: { toolset: 'core' },
  edit_file: { toolset: 'core' },
  run_command: { toolset: 'core' },
  git_status: { toolset: 'core' },
  git_diff: { toolset: 'core' },
  web_search: { toolset: 'web' },
  fetch_url: { toolset: 'web' },
  memory_save: { toolset: 'memory', cache: false },
  memory_read: { toolset: 'memory', cache: false },
  memory_search: { toolset: 'memory', cache: false },
  session_search: { toolset: 'memory', cache: false },
  recall: { toolset: 'memory', cache: false },
  semantic_search: { toolset: 'code', cache: false },
  ci_status: { toolset: 'agent', cache: false },
  pr_review: { toolset: 'agent', cache: false },
  security_scan: { toolset: 'agent', cache: false },
  web_audit: { toolset: 'web', cache: false },
  web_verify: { toolset: 'browser', cache: false },
  todo_write: { toolset: 'todo', cache: false },
  todo_read: { toolset: 'todo', cache: false },
  skill_list: { toolset: 'skills', cache: false },
  skill_view: { toolset: 'skills', cache: false },
  invoke_skill: { toolset: 'skills', cache: false },
  skill_save: { toolset: 'skills', risk: 'write', approval: true },
  skill_run: { toolset: 'skills', risk: 'exec', approval: true },
  delegate_task: { toolset: 'agent' },
  delegate_parallel: { toolset: 'agent', cache: false },
  job_create: { toolset: 'agent', cache: false },
  engine_status: { toolset: 'agent', cache: false },
  engine_recover: { toolset: 'agent', cache: false },
  job_list: { toolset: 'agent', cache: false },
  job_steer: { toolset: 'agent', cache: false },
  job_cancel: { toolset: 'agent', cache: false },
  job_result: { toolset: 'agent', cache: false },
  job_transcript: { toolset: 'agent', cache: false },
  kanban_add: { toolset: 'agent', cache: false },
  kanban_list: { toolset: 'agent', cache: false },
  kanban_review: { toolset: 'agent', cache: false },
  batch_run: { toolset: 'agent', cache: false },
  calculator: { toolset: 'agent' },
  repo_map: { toolset: 'code', cache: false },
  search_symbols: { toolset: 'code', cache: false },
  find_references: { toolset: 'code', cache: false },
  impact_analysis: { toolset: 'code', cache: false },
  agent_list: { toolset: 'agent', cache: false },
  agent_view: { toolset: 'agent', cache: false },
  channel_send: { toolset: 'channel', cache: false },
  telegram_photo: { toolset: 'channel', cache: false },
  photo_to_telegram: { toolset: 'channel', cache: false },
  schedule_add: { toolset: 'schedule', cache: false },
  schedule_list: { toolset: 'schedule', cache: false },
  schedule_remove: { toolset: 'schedule', cache: false },
  read_image: { toolset: 'vision', cache: false },
  image_info: { toolset: 'vision', cache: false },
  browser_open: { toolset: 'browser', cache: false },
  browser_snapshot: { toolset: 'browser', cache: false },
  browser_click: { toolset: 'browser', cache: false },
  browser_type: { toolset: 'browser', cache: false },
  browser_press: { toolset: 'browser', cache: false },
  browser_scroll: { toolset: 'browser', cache: false },
  browser_hover: { toolset: 'browser', cache: false },
  browser_select: { toolset: 'browser', cache: false },
  browser_click_at: { toolset: 'browser', cache: false },
  browser_upload: { toolset: 'browser', cache: false },
  browser_navigate: { toolset: 'browser', cache: false },
  browser_wait: { toolset: 'browser', cache: false },
  browser_screenshot: { toolset: 'browser', cache: false },
  browser_console: { toolset: 'browser', cache: false },
  browser_network: { toolset: 'browser', cache: false },
  browser_assert: { toolset: 'browser', cache: false },
  browser_close: { toolset: 'browser', cache: false },
  a2a_card: { toolset: 'a2a', cache: false },
  a2a_send: { toolset: 'a2a', cache: false },
  a2a_get: { toolset: 'a2a', cache: false },
  a2a_list: { toolset: 'a2a', cache: false },
  a2a_cancel: { toolset: 'a2a', cache: false },
  a2a_verify_proof: { toolset: 'a2a', cache: false },
  structured_output: { toolset: 'utility', cache: false },
  runtime_os: { toolset: 'agent', cache: false },
  time: { toolset: 'agent', cache: false },
};

function tool(name, toolset, description, args, risk, run, options = {}) {
  return {
    name,
    toolset,
    description,
    args,
    risk,
    approval: risk === 'write' || risk === 'exec',
    run,
    ...options,
  };
}

function selfModelTool(args = {}, ctx = {}) {
  return require('./self_model').tool({ ...args, workspace: args.workspace || ctx.workspace });
}

async function scultaLint(bin, file) {
  try {
    const { stdout } = await execFileAsync(bin, ['lint', '--json', file], { timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
    const line = String(stdout || '').split('\n').reverse().find((row) => row.trim().startsWith('{'));
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

function cadQuality({ parts, tris, lint }) {
  const findings = ((lint && lint.findings) || []).map((entry) => `${entry.code}: ${entry.message}`.slice(0, 180));
  const blocking = ((lint && lint.findings) || []).filter((entry) => entry.severity === 'error');
  const advice = [];
  if (Number(parts) < 2) advice.push('one solid is not a deliverable: decompose into 6-12 named parts (shell, screen, camera, buttons, ports)');
  if (Number(tris) < 1500) advice.push('tris is low for a curved product: raise segs to 48-64 and add bevel/detail');
  if (blocking.length) advice.push('fix the blocking lint findings, then call sculta_model again');
  else if (findings.length) advice.push('review the findings: separate glass/lens parts may float, a floating or intersecting frame may not');
  return { ok: blocking.length === 0, parts: Number(parts) || 0, tris: Number(tris) || 0, findings, advice };
}

function modelReference(args = {}, ctx = {}) {
  const references = require('./model_reference');
  const action = String(args.action || 'get').toLowerCase();
  if (action === 'list') {
    const items = references.list();
    if (!items.length) return 'No saved references yet. Research the object, then save it with model_reference action=save.';
    return items.map((item) => `- ${item.object} [${item.source}] ${item.size.join(' x ')} mm, ${item.parts} parts, updated ${item.updated}`).join('\n');
  }
  const object = String(args.object || '').trim();
  if (!object) throw new Error('object is required, e.g. "iPhone 11".');
  if (action === 'get') {
    const spec = references.get(object);
    if (!spec) {
      return `No reference saved for "${object}". Get the real object data first (web_search + fetch_url, or the numbers the user gave), then save it with model_reference action=save before building.`;
    }
    if (ctx.state) ctx.state.reference = spec;
    return references.summarize(spec);
  }
  if (action === 'save') {
    const source = String(args.source || '').toLowerCase();
    const input = String((ctx.state && (ctx.state.input || ctx.state.request)) || '');
    const userGaveNumbers = /\d+(?:[.,]\d+)?\s*(?:mm|cm|m\b|in\b|inch|")/i.test(input) || /\d+(?:[.,]\d+)?\s*[x\u00d7]\s*\d+/i.test(input);
    if (source === 'user' && !userGaveNumbers && !references.get(object)) {
      throw new Error('source "user" needs the user to have given dimensions or a reference. Research the object with web_search/fetch_url and save with source "web", or save with source "model" and mark the numbers as estimates.');
    }
    const result = references.save({ object, spec: args.spec, source: args.source, sources: args.sources });
    if (ctx.state) {
      ctx.state.reference = result.spec;
      ctx.state.referenceInput = ctx.state.input;
    }
    const universal = require('./universal_3d');
    if (ctx.state && !(ctx.state.pipeline && ctx.state.pipeline.research)) universal.researchStart(ctx.state);
    universal.researchDone(ctx.state, result.spec);
    const warnings = universal.specWarnings(result.spec);
    return [`Saved ${result.file}`, references.summarize(result.spec), ...warnings.map((line) => `warning: ${line}`), 'Next: sculta_model with reference="<object>" to build every part from this spec.'].join('\n');
  }
  if (action === 'skeleton') {
    const spec = references.get(object) || (ctx.state && ctx.state.reference);
    if (!spec) throw new Error(`No reference saved for "${object}". Save one first.`);
    const code = references.skeleton(spec);
    if (ctx.state) ctx.state.skeleton = code;
    return `Spec-derived starter script for ${spec.object}. Keep the part names and sizes, then refine the shape (round the body, cut openings, add detail) before building. Do not submit it unchanged.\n${code}`;
  }
  throw new Error('action must be get, save, skeleton, or list.');
}

async function scultaModel(args, ctx = {}) {
  const universal = require('./universal_3d');
  let script = String(firstText(args.script, args.code, args.pipe) || '').trim();
  const scriptFile = String(firstText(args.script_file, args.file, args.path) || '').trim();
  if (!script && scriptFile) {
    const root = path.resolve(process.cwd());
    const target = path.resolve(root, scriptFile);
    if (!target.startsWith(root)) throw new Error('script_file must stay inside the workspace.');
    script = fs.readFileSync(target, 'utf8').trim();
  }
  const referenceName = String(firstText(args.reference, args.reference_name, args.object) || '').trim();
  if (!script && referenceName) {
    const references = require('./model_reference');
    // Never inherit the previous object's spec: a mug is not an iPhone.
    const sameObject = (candidate) => {
      if (!candidate || !candidate.object) return false;
      const norm = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
      const wanted = norm(referenceName);
      const saved = norm(candidate.object);
      return Boolean(wanted) && (wanted === saved || wanted.includes(saved) || saved.includes(wanted));
    };
    const inherited = ctx.state && ctx.state.reference;
    const spec = references.get(referenceName) || (sameObject(inherited) ? inherited : null);
    if (!spec) {
      const saved = references.list().map((entry) => entry.object).join(', ') || 'none';
      throw new Error(`No reference saved for "${referenceName}". Saved references: ${saved}. Pass the object name (not a file path) or save the spec with model_reference action=save first.`);
    }
    script = require('./sculta_build').generate(spec);
    if (ctx.state) {
      ctx.state.reference = spec;
      ctx.state.referenceInput = ctx.state.input;
    }
  }
  if (!script) {
    throw new Error('script or reference is required. Pass reference="<object>" to build straight from the saved spec, or script="<Sculta-Pipe source>".');
  }
  if (typeof args.script === 'object' && args.script !== null && !Array.isArray(args.script)) {
    throw new Error('script must be the Sculta-Pipe source string, not an object.');
  }
  script = script.replace(/\b(cube|cuboid|box3d)\s*\(/gi, 'box(').replace(/\bcylinder\s*\(/gi, 'cyl(').replace(/\bsphere3d\s*\(/gi, 'sphere(');
  // Every exported part needs a UV set for the PBR surface pass. Generated
  // scripts already add it; custom scripts get it here before the build.
  script = script.split('\n').map((line) => {
    if (!/\|\s*mat\(/.test(line) || /\bunwrap\(/.test(line)) return line;
    return line.replace(/\|\s*mat\(/, '| smooth(35) | unwrap(45, 0.01) | mat(');
  }).join('\n');
  const stages = require('./sculta_stages');
  const bin = process.env.SCULTA_BIN || stages.DEFAULT_BIN;
  const safeName = String(args.name || 'model').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'model';
  const outDir = path.join(__dirname, '..', 'memory', 'sculta');
  fs.mkdirSync(outDir, { recursive: true });

  const report = (stage) => stages.emitScultaEvent({
    type: 'sculta:build_step',
    index: stage.index,
    total: stage.total,
    label: stage.label,
    kind: stage.kind,
    line: stage.line,
    ok: stage.ok,
    error: stage.error || '',
    ms: stage.ms,
    size: stage.size,
    verts: stage.verts,
    tris: stage.tris,
    glb: stages.toWebPath(stage.glb),
    png: stages.toWebPath(stage.png),
    script,
  });

  universal.synthesisStart(ctx.state, ctx.state && ctx.state.reference);
  const result = await stages
    .buildProgressive({ script, name: safeName, outDir, bin, onStage: report })
    .catch((err) => ({ ok: false, error: err.message, stages: [] }));

  if (!result.ok) {
    stages.emitScultaEvent({ type: 'sculta:failed', error: result.error || 'build failed', stages: result.stages || [] });
    const detail = result.error === 'script kosong'
      ? 'the script had no Sculta-Pipe statements. Send real lines, for example: units("mm") then frame = box(W, H, T, z0=0) | bevel(vertical, R, segs=8)'
      : String(result.error || 'unknown error').slice(0, 600);
    throw new Error(`sculta failed: ${detail}\n${SCULTA_REMINDER}`);
  }

  const rel = (target) => path.relative(path.join(__dirname, '..'), target).split(path.sep).join('/');
  const payload = {
    ok: true,
    name: result.id,
    // web paths so the browser viewer can load the files directly
    glb: stages.toWebPath(result.glb),
    png: stages.toWebPath(result.png),
    stl: result.stl ? stages.toWebPath(result.stl) : '',
    step: result.step ? stages.toWebPath(result.step) : '',
    script: stages.toWebPath(result.sculta),
    paths: {
      glb: rel(result.glb),
      png: rel(result.png),
      stl: result.stl ? rel(result.stl) : '',
      step: result.step ? rel(result.step) : '',
      sculta: rel(result.sculta),
    },
    size: result.size,
    parts: result.parts,
    partList: (result.partList || []).map((part) => ({ name: part.name, size: part.size, bbox_min: part.bbox_min, bbox_max: part.bbox_max, watertight: part.watertight })),
    verts: result.verts,
    tris: result.tris,
    ms: result.totalMs,
    quality: cadQuality({ parts: result.parts, tris: result.tris, lint: await scultaLint(bin, result.sculta) }),
    stages: result.stages.map((stage) => ({
      index: stage.index,
      total: stage.total,
      label: stage.label,
      kind: stage.kind,
      ok: stage.ok,
      ms: stage.ms,
      glb: stages.toWebPath(stage.glb),
      png: stages.toWebPath(stage.png),
    })),
    files: {
      glb: stages.toWebPath(result.glb),
      png: stages.toWebPath(result.png),
      stl: stages.toWebPath(result.stl),
      step: stages.toWebPath(result.step),
      sculta: stages.toWebPath(result.sculta),
    },
  };
  try {
    const textured = require('./glb_texture').applyPbrTextures(result.glb);
    payload.textures = textured;
    if (textured.ok) payload.textureText = `PBR textures: ${textured.textures} maps across ${textured.materials} materials (${textured.variants.join(', ')}).`;
  } catch (error) {
    payload.textures = { ok: false, reason: error.message };
  }
  universal.synthesisDone(ctx.state, result);
  if (ctx.state && ctx.state.reference) {
    const verify = require('./sculta_verify').compare(result.partList, ctx.state.reference);
    payload.verify = verify;
    payload.verifyText = require('./sculta_verify').text(verify);
    if (!verify.ok) ctx.state.verifyRounds = Number(ctx.state.verifyRounds || 0) + 1;
    else ctx.state.verifyRounds = 0;
    ctx.state.scultaVerify = verify;
    if (verify.ok && result.png && !ctx.skipVisual) {
      universal.nextVisualRound(ctx.state);
      universal.visualStart(ctx.state);
      const critic = require('./visual_critic');
      // Judge the render against what the user asked for, not against the
      // reference name: a copied template would otherwise pass itself.
      const asked = String((ctx.state && ctx.state.input) || '').trim();
      const report = await critic.review({
        image: result.png,
        object: asked ? `${asked} (saved reference: ${ctx.state.reference.object})` : ctx.state.reference.object,
        spec: ctx.state.reference,
        previous: (ctx.state.visualCritic && ctx.state.visualCritic.issues) || [],
      });
      report.round = universal.visualRounds(ctx.state);
      ctx.state.visualCritic = report;
      universal.visualDone(ctx.state, report);
      payload.visual = report;
      payload.visualText = critic.text(report);
    }
  }
  if (ctx.state) {
    ctx.state.scultaUsed = true;
    ctx.state.scultaParts = payload.parts;
    ctx.state.scultaTris = payload.tris;
  }
  stages.emitScultaEvent({ type: 'sculta:complete', ...payload });
  if (ctx.compactSculta) {
    const compact = { ...payload };
    delete compact.stages;
    delete compact.files;
    delete compact.script;
    return JSON.stringify(compact);
  }
  return JSON.stringify(payload);
}

const SCULTA_REMINDER = [
  'Sculta-Pipe syntax, copy it exactly:',
  '- units("mm") first; one statement per line; `name = expr`.',
  '- Primitives: box(sx, sy, sz), cyl(r, h, segs=48), sphere(r), cone(r0, r1, h), torus(R, r). There is no cube() or cylinder().',
  '- Booleans: add(a, b) unions, cut(a, b) removes b from a, union([a, b, c]) unions a list. The first argument is the mesh you keep. Never use + or -.',
  '- Placement: at=(x, y, z) is the centre, z0=Z is the base.',
  '- Detail: box(...) | bevel(vertical, R, segs=8) rounds it, shell(t) hollows it, mat("name", color=(r, g, b), metallic=, roughness=) colours it.',
  '- Export: a plain name is a scene part, a _name is a helper.',
].join('\n');

const SCULTA_ARGS_EXAMPLE = JSON.stringify({
  script: [
    'units("mm")',
    'frame = box(W, H, T, at=(0, 0, 0)) | bevel(vertical, R, segs=8)',
    'screen_glass = box(W - 5.7, H - 5.7, 0.9, at=(0, 0, T / 2 - 0.5)) | bevel(vertical, R - 2, segs=8)',
  ].join('\n'),
  reference: 'iPhone 11',
  name: 'object',
  script_file: 'optional/path.sculta',
});

const EXTRA_TOOLS = [
  tool('model_reference', 'media', 'Save, read, or turn into a starter script the verified specification of the real object (overall size, one entry per part with its size/position/shape/material, colors, features, sources) before any 3D build. pos is the part centre relative to the object centre (0,0,0); every part must fit inside the overall envelope and the body must equal it. Declare the shape of every part from its real function and form: box (slabs, panels, frames), cyl (round body or detail, axis picks the direction), rod (bar or handle that is straight), loop (handle or ring that is a closed loop), sphere (ball), ellipsoid (bowl, spoon head, head), dome (helmet, cap, half sphere), cone (spout, lampshade, taper; radius_bottom/radius_top), profile (revolve a side silhouette for vases, bottles, cups, teapots; profile is [r,z] points, hollow plus wall makes it a vessel), sweep (tube along a curved path for ergonomic handles, straps, cables; path is [x,y,z] points and thickness the radius), loft (sections of closed outlines for shoes, wings, guitar bodies; sections are {z, points}). Profile, path and section numbers may be fractions of the part size (0..1) or millimetres. Never store geometry code, only facts and the shape type.', '{"action":"save|get|skeleton|list","object":"iPhone 11","source":"web|user|model","sources":["https://..."],"spec":{"size":[75.7,150.9,8.3],"parts":[{"name":"frame","role":"body","shape":"box","size":[75.7,150.9,8.3],"pos":[0,0,4.15],"material":"aluminium"},{"name":"teapot_body","role":"body","shape":"profile","hollow":true,"wall":4,"profile":[[0,0],[1,0.1],[0.95,0.55],[0.7,1],[0,1]],"size":[120,120,110],"pos":[0,0,0],"material":"ceramic"}],"colors":[{"name":"black","hex":"#1c1c1e"}],"features":["notch","dual camera"]}}', 'read', modelReference, { cache: false }),
  tool('sculta_model', 'media', 'Build a watertight multi-part 3D model from Sculta-Pipe code and export .glb/.stl/.step + .png. Build one exported part per reference part, using the exact reference names and sizes, in real mm. Round edges with bevel(vertical, R, segs=8), hollow with shell(t), cut only openings, add() everything that protrudes, and start with units("mm"). Returns parts, tris, size, quality.findings, and a verify block that compares the build with the saved reference; fix every mismatch before reporting.', SCULTA_ARGS_EXAMPLE, 'write', scultaModel, { cache: false, approval: true }),
  tool('ex_graph_search', 'search', 'Search the project knowledge graph (EX-Graph) for symbols and files before reading them one by one. Returns node_id, file_path and line range.', '{"query":"execute","node_type":"all|file|function|class|interface","limit":15}', 'read', (args, ctx) => require('./ex_graph/tools').search(args, ctx), { cache: false }),
  tool('ex_graph_neighbors', 'search', 'Callers and dependencies of a graph node (blast radius) before editing it.', '{"node_id":"path#function:name","direction":"both|incoming|outgoing","depth":1}', 'read', (args, ctx) => require('./ex_graph/tools').neighbors(args, ctx), { cache: false }),
  tool('ex_graph_trace_path', 'search', 'Shortest relation path between two symbols or files in the codebase graph.', '{"source_query_or_id":"a","target_query_or_id":"b"}', 'read', (args, ctx) => require('./ex_graph/tools').tracePath(args, ctx), { cache: false }),
  tool('ex_graph_architecture_overview', 'search', 'Architecture summary of an unfamiliar repository: file/node/edge counts, modules, and hub symbols. Use before scanning files.', '{"top_k":10}', 'read', (args, ctx) => require('./ex_graph/tools').architectureOverview(args, ctx), { cache: false }),
  tool('ask_oracle', 'agent', 'Second opinion.', '{"question":"...","context":""}', 'read', askOracle),
  tool('self_model', 'agent', 'Inspect this agent from its live source, config, registry, toolsets, and runtime. Use for questions about identity, capabilities, architecture, version, or tools; never guess.', '{"action":"snapshot|identity|capabilities|architecture|tools|skills|toolsets|profile|sources|runtime|docs|refresh","query":""}', 'read', selfModelTool, { cache: false }),
  tool('agent_metrics', 'agent', 'Token, cost, latency, and model error metrics.', '{"reset":false,"limit":10}', 'read', agentMetrics, { cache: false }),
  tool('structured_output', 'utility', 'Extract JSON from text, validate it against a JSON Schema, and return the normalized value or errors.', '{"text":"{\\"ok\\":true}","schema":{"type":"object","required":["ok"],"properties":{"ok":{"type":"boolean"}}}}', 'read', structuredOutput, { cache: false }),
  tool('plugin_manage', 'agent', 'Kelola plugin bundle: list, info, enable, disable, load, unload, reload.', '{"action":"list","name":"..."}', 'exec', pluginManage, { cache: false, approval: true }),
  tool('acp_agent', 'agent', 'Run an external ACP agent over stdio.', '{"prompt":"...","command":"...","acp_args":[],"cwd":".","timeout":120000}', 'exec', acpAgent, { cache: false, approval: true }),
  tool('a2a_card', 'a2a', 'Discover an A2A agent card from a base URL.', '{"url":"https://agent.example.com"}', 'read', a2aCard, { cache: false }),
  tool('a2a_send', 'a2a', 'Send an A2A message to a remote agent and return its task.', '{"url":"https://agent.example.com/a2a","message":"Review this repository"}', 'exec', a2aSend, { cache: false, approval: true }),
  tool('a2a_get', 'a2a', 'Read an A2A task by id.', '{"url":"https://agent.example.com/a2a","task_id":"task-..."}', 'read', a2aGet, { cache: false }),
  tool('a2a_list', 'a2a', 'List A2A tasks from a remote agent.', '{"url":"https://agent.example.com/a2a","page_size":20}', 'read', a2aList, { cache: false }),
  tool('a2a_cancel', 'a2a', 'Cancel an A2A task.', '{"url":"https://agent.example.com/a2a","task_id":"task-..."}', 'exec', a2aCancel, { cache: false, approval: true }),
  tool('a2a_verify_proof', 'a2a', 'Verify a signed A2A execution proof before trusting the result.', '{"proof":{},"url":"https://agent.example.com/a2a","task_id":"task-..."}', 'read', a2aVerifyProof, { cache: false }),
  tool('observability_status', 'agent', 'OTLP export and trace queue status.', '{}', 'read', observabilityStatus, { cache: false }),
  tool('speculate', 'agent', 'Run isolated candidate branches and select the best passing result.', '{"candidates":[{"name":"a","patch":"..."}],"test_command":"npm test"}', 'exec', speculateTool, { cache: false, approval: true }),
  tool('repro_forge', 'agent', 'Compile a failure into a verified regression test.', '{"action":"compile","command":"npm test"}', 'exec', reproForge, { cache: false, approval: true }),
  tool('behavior_diff', 'agent', 'Capture and compare runtime behavior baselines.', '{"action":"capture","label":"baseline","command":"npm test"}', 'read', behaviorDiff, { cache: false }),
  tool('causal_memory', 'agent', 'Query causal decisions, evidence, and impact history.', '{"action":"query","query":"why auth token","limit":10}', 'read', causalMemoryTool, { cache: false }),
  tool('redteam_scan', 'agent', 'Run adversarial security checks on changed files.', '{"target":"."}', 'read', redteamScan, { cache: false }),
  tool('night_shift', 'agent', 'Scan the workspace for verified improvement opportunities.', '{"action":"tick","command":""}', 'read', nightShiftTool, { cache: false }),
  tool('tool_forge', 'agent', 'Detect, build, test, and activate a new tool plugin.', '{"action":"build","name":"demo","description":"...","implementation":"return 1;"}', 'exec', toolForgeTool, { cache: false, approval: true }),
  tool('proof_attest', 'agent', 'Verify or finalize the signed proof ledger for a run.', '{"action":"verify","id":""}', 'read', proofAttest, { cache: false }),
  tool('intent_guard', 'agent', 'Inspect or check the active intent contract.', '{"action":"status"}', 'read', intentGuard, { cache: false }),
  tool('runtime_os', 'agent', 'Inspect or verify the automatic runtime OS: proof, replay, identity, contracts, mission control, and policy learning.', '{"action":"status|verify|replay|identity|mission|policy","run_id":"run-..."}', 'read', runtimeOSTool, { cache: false }),
  tool('hyper_autonomy', 'agent', 'Inspect the always-on adaptive router, shadow/swarm metrics, speculative staging cache, and A2A/MCP discovery.', '{"action":"status|route|staged|metrics|learning|discover|delivery-plan|canary|dependency|memory-consolidate|docs-audit|ops","op":"incident|flake|drift|hypothesis|experiment|contract|calibration|oncall|docs|environment","input":"..."}', 'read', hyperAutonomyTool, { cache: false }),
  tool('append_file', 'file', 'Tambahkan teks ke akhir file. Butuh approval.', '{"path":"...","content":"..."}', 'write', appendFile),
  tool('insert_file', 'file', 'Sisipkan teks di baris.', '{"path":"...","line":1,"content":"..."}', 'write', insertFile),
  tool('multi_edit', 'file', 'Edit many files atomically.', '{"edits":[]}', 'write', multiEdit),
  tool('prepend_file', 'file', 'Tambahkan teks ke awal file. Butuh approval.', '{"path":"...","content":"..."}', 'write', prependFile),
  tool('delete_file', 'file', 'Delete a file with a checkpoint. Requires approval.', '{"path":"..."}', 'write', deleteFile),
  tool('undo_edit', 'file', 'Pulihkan file ke checkpoint terakhir. Butuh approval.', '{"path":"..."}', 'write', undoEdit),
  tool('apply_patch', 'file', 'Apply a unified or structured patch.', '{"patch":"..."}', 'write', applyPatch),
  tool('remove_dir', 'file', 'Delete a folder. Use recursive=true for its contents. Requires approval.', '{"path":"...","recursive":false}', 'write', removeDir),
  tool('move_file', 'file', 'Pindahkan/rename file. Butuh approval.', '{"from":"...","to":"..."}', 'write', moveFile),
  tool('copy_file', 'file', 'Salin file. Butuh approval.', '{"from":"...","to":"..."}', 'write', copyFile),
  tool('make_dir', 'file', 'Create folders recursively. Requires approval.', '{"path":"..."}', 'write', makeDir),
  tool('file_info', 'file', 'File size, line count, mode, and hash info.', '{"path":"..."}', 'read', fileInfo),
  tool('read_json', 'file', 'Read and format a JSON file.', '{"path":"..."}', 'read', readJson),
  tool('write_json', 'file', 'Write a valid JSON file. Requires approval.', '{"path":"...","data":{}}', 'write', writeJson),
  tool('head_file', 'file', 'Read the first N lines.', '{"path":"...","lines":20}', 'read', headFile),
  tool('tail_file', 'file', 'Read the last N lines.', '{"path":"...","lines":20}', 'read', tailFile),
  tool('hash_file', 'file', 'Hash file (sha256 default).', '{"path":"...","algorithm":"sha256"}', 'read', hashFile),
  tool('replace_in_files', 'file', 'Replace text in many files. Requires approval.', '{"query":"...","replacement":"...","path":"."}', 'write', replaceInFiles),

  tool('run_script', 'terminal', 'Run a .js/.sh/.py script. Requires approval.', '{"path":"script.js","timeout":60000,"stdin":"","env":{}}', 'exec', runScript),
  tool('shell_session', 'terminal', 'Run a command in a persistent shell (cd/env persist). Requires approval.', '{"command":"...","reset":false,"timeout":120000}', 'exec', shellSession),
  tool('which', 'terminal', 'Cek lokasi executable.', '{"name":"node"}', 'read', which),
  tool('env_get', 'terminal', 'Read an environment variable (secrets are redacted).', '{"name":"HOME"}', 'read', envGet),
  tool('system_info', 'terminal', 'OS, CPU, memory, Node, and cwd info.', '{}', 'read', systemInfo),
  tool('disk_usage', 'terminal', 'Disk usage host.', '{}', 'read', diskUsage),
  tool('process_list', 'terminal', 'List running processes.', '{"limit":30}', 'read', processList),
  tool('kill_process', 'terminal', 'Send a signal to a process. Requires approval.', '{"pid":1234,"signal":"SIGTERM"}', 'exec', killProcess),
  tool('port_check', 'terminal', 'Check listeners on a port.', '{"port":3000}', 'read', portCheck),

  tool('git_log', 'git', 'Log commit terakhir.', '{"limit":15}', 'read', gitLog),
  tool('git_show', 'git', 'Tampilkan commit/tag.', '{"ref":"HEAD"}', 'read', gitShow),
  tool('git_branch', 'git', 'List git branches in the repository.', '{}', 'read', gitBranch),
  tool('git_remote', 'git', 'List git remotes and origin URLs in the repository.', '{}', 'read', gitRemote),
  tool('git_add', 'git', 'Stage git files for commit (git add). Butuh approval.', '{"paths":["."]}', 'write', gitAdd),
  tool('git_commit', 'git', 'Commit staged changes. Butuh approval.', '{"message":"..."}', 'write', gitCommit),
  tool('git_checkout', 'git', 'Checkout branch/ref. Butuh approval.', '{"ref":"main"}', 'write', gitCheckout),
  tool('git_stash', 'git', 'Operasi git stash. Butuh approval.', '{"action":"list"}', 'write', gitStash),

  tool('extract_links', 'web', 'Extract links from a web page.', '{"url":"https://..."}', 'read', extractLinks),
  tool('download_file', 'web', 'Download a file from a URL into the project. Requires approval.', '{"url":"https://...","path":"..."}', 'write', downloadFile),
  tool('http_request', 'web', 'HTTP request GET/POST dan lihat status/body.', '{"url":"https://...","method":"GET"}', 'read', httpRequest),

  tool('memory_list', 'memory', 'Lihat memory jangka panjang.', '{"limit":30}', 'read', memoryList, { cache: false }),
  tool('memory_delete', 'memory', 'Hapus memory berdasarkan id. Butuh approval.', '{"id":"..."}', 'write', memoryDelete),

  tool('skill_manage', 'skills', 'Create, change, or delete a skill: create, edit, patch, delete, write_file, remove_file. Requires approval.', '{"action":"create","name":"...","content":"---\\nname: ...\\ndescription: ...\\n---\\n# ...","category":"...","file_path":"references/...","file_content":"...","old_string":"...","new_string":"..."}', 'write', skillManage),
  tool('skill_delete', 'skills', 'Archive a skill (hard=true for permanent deletion). Requires approval.', '{"name":"...","hard":false}', 'write', skillDelete),
  tool('skill_search', 'skills', 'Search skills by text.', '{"query":"...","limit":20}', 'read', skillSearch, { cache: false }),
  tool('skill_install', 'skills', 'Install a skill from the catalog, URL, or path. Requires approval.', '{"source":"systematic-debugging"}', 'write', skillInstall),
  tool('skill_export', 'skills', 'Export a skill as markdown.', '{"name":"..."}', 'read', skillExport, { cache: false }),
  tool('skill_bundle_list', 'skills', 'List all installed skill bundles (catalog groups).', '{}', 'read', skillBundleList, { cache: false }),
  tool('skill_bundle_view', 'skills', 'Read every skill in a bundle.', '{"name":"engineering"}', 'read', skillBundleView, { cache: false }),

  tool('scratch_write', 'file', 'Write a temporary file in this turn scratch. Scratch files are cleaned automatically after a successful turn.', '{"path":"test.js","content":"..."}', 'write', scratchWrite, { cache: false }),
  tool('scratch_run', 'terminal', 'Run a scratch file from this turn (.js/.py/.sh) and return stdout/stderr.', '{"path":"test.js","args":[],"timeout":120000}', 'exec', scratchRun, { cache: false }),
  tool('scratch_keep', 'file', 'Keep this turn scratch and copy selected artifacts to .exelyn/artifacts.', '{"artifacts":["test.js"]}', 'read', scratchKeep, { cache: false }),
  tool('scratch_cleanup', 'file', 'Clean this turn scratch. Only files recorded in the manifest are deleted.', '{"force":false}', 'read', scratchCleanup, { cache: false }),
  tool('scratch_status', 'file', 'View scratch files from this turn.', '{}', 'read', scratchStatus, { cache: false }),
  tool('code_exec', 'terminal', 'Run JavaScript/Python code. rpc=true gives access to agent tools; only stdout enters the context. Requires approval.', '{"language":"javascript","code":"...","rpc":true,"tools":["read_file"],"timeout":30000}', 'exec', codeExec, { cache: false }),

  tool('todo_update', 'todo', 'Perbarui status/isi todo.', '{"id":1,"status":"done"}', 'read', todoUpdate, { cache: false }),
  tool('todo_clear', 'todo', 'Bersihkan todo list.', '{}', 'read', todoClear, { cache: false }),

  tool('project_list', 'project', 'List multi-folder projects.', '{}', 'read', projectList, { cache: false }),
  tool('project_info', 'project', 'Info about the active project or a project by id.', '{"id":"..."}', 'read', projectInfo, { cache: false }),
  tool('project_create', 'project', 'Create a multi-folder project. Requires approval.', '{"name":"...","folders":[{"name":"root","path":"..."}]}', 'write', projectCreate),
  tool('project_use', 'project', 'Aktifkan project.', '{"id":"..."}', 'read', projectUse, { cache: false }),
  tool('project_add_folder', 'project', 'Tambah folder ke project. Butuh approval.', '{"name":"api","path":"/path"}', 'write', projectAddFolder),
  tool('project_remove_folder', 'project', 'Remove a folder from the project. Requires approval.', '{"name":"api"}', 'write', projectRemoveFolder),
  tool('project_delete', 'project', 'Hapus project. Butuh approval.', '{"id":"..."}', 'write', projectDelete),

  tool('clarify', 'agent', 'Ajukan pertanyaan klarifikasi ke user.', '{"question":"..."}', 'read', clarify, { cache: false }),
  tool('uuid', 'utility', 'Generate a UUID v4.', '{}', 'read', uuid, { cache: false }),
  tool('random', 'utility', 'Generate a random number.', '{"min":1,"max":100,"integer":true}', 'read', randomValue, { cache: false }),
  tool('hash_text', 'utility', 'Hash teks (sha256 default).', '{"text":"...","algorithm":"sha256"}', 'read', hashText),
  tool('base64', 'utility', 'Encode/decode base64.', '{"text":"...","decode":false}', 'read', base64Tool),
  tool('json_format', 'utility', 'Format, minify, or extract JSON keys.', '{"text":"{}","mode":"pretty"}', 'read', jsonFormat),
  tool('regex_test', 'utility', 'Test a regex and view matches.', '{"pattern":"...","flags":"g","text":"..."}', 'read', regexTest),
  tool('diff_text', 'utility', 'Diff dua teks baris demi baris.', '{"before":"...","after":"..."}', 'read', diffText),
  tool('sort_lines', 'utility', 'Urutkan baris teks.', '{"text":"...","reverse":false}', 'read', sortLines),
  tool('count_tokens', 'utility', 'Estimasi token teks.', '{"text":"..."}', 'read', countTokens),
  tool('tool_list', 'utility', 'List tools active in this session.', '{}', 'read', toolList, { cache: false }),
  tool('tool_search', 'utility', 'Find the right tool in the capability catalog (BM25). Use this when the needed tool is not visible.', '{"query":"...","limit":10}', 'read', toolSearch, { cache: false }),
  tool('tool_describe', 'utility', 'View the schema, example arguments, and annotations for one or more tools before calling them.', '{"name":"tool_name","names":["tool_a"],"query":"..."}', 'read', toolDescribe, { cache: false }),
  tool('tool_call', 'utility', 'Call several tools in a batch.', '{"calls":[{"name":"read_file","arguments":{"path":"..."}}]}', 'read', toolCall, { cache: false }),
  tool('capability_list', 'utility', 'List and count every tool, skill, and MCP capability.', '{"kind":"tool","domain":"media","limit":30}', 'read', capabilityList, { cache: false }),
  tool('capability_profile', 'utility', 'View or change the capability profile: full, coder, reviewer, researcher, data, ops, creator.', '{"name":"coder"}', 'write', capabilityProfile, { cache: false }),

  tool('mcp_list', 'mcp', 'List tools from MCP servers configured in mcp.json.', '{}', 'read', mcpList, { cache: false }),
  tool('mcp_health', 'mcp', 'Check health, transport, latency, and tool count for each MCP server.', '{}', 'read', mcpHealth, { cache: false }),
  tool('mcp_call', 'mcp', 'Panggil tool MCP. Butuh approval.', '{"server":"...","tool":"...","args":{}}', 'exec', mcpCall, { cache: false }),

  tool('toolset_list', 'utility', 'List dynamic toolsets and their active status.', '{}', 'read', toolsetList, { cache: false }),
  tool('toolset_enable', 'utility', 'Aktifkan toolset.', '{"name":"media"}', 'write', toolsetEnable),
  tool('toolset_disable', 'utility', 'Matikan toolset.', '{"name":"media"}', 'write', toolsetDisable),
  tool('cache_stats', 'cache', 'Tool and prompt cache statistics.', '{}', 'read', cacheStats, { cache: false }),
  tool('cache_clear', 'cache', 'Bersihkan cache.', '{}', 'read', cacheClear, { cache: false }),
  tool('guardrail_stats', 'cache', 'Guardrail statistics for this turn.', '{}', 'read', guardrailStats, { cache: false }),

  tool('tts', 'media', 'Text-to-speech lewat Termux:API.', '{"text":"...","lang":"id"}', 'read', ttsTool),
  tool('transcribe_audio', 'media', 'Transcribe a local audio file or voice memo to text with Whisper (Groq, OpenAI, or a custom STT endpoint). Use action="status" to check the configured provider before relying on it.', '{"action":"transcribe","path":"voice.ogg","language":"id"}', 'read', transcribeAudio, { cache: false }),
  tool('battery_status', 'media', 'Baterai device lewat Termux:API.', '{}', 'read', batteryStatus, { cache: false }),
  tool('device_info', 'media', 'Device WiFi and battery info.', '{}', 'read', deviceInfo, { cache: false }),
  tool('clipboard_get', 'media', 'Read the device clipboard.', '{}', 'read', clipboardGet, { cache: false }),
  tool('clipboard_set', 'media', 'Write the device clipboard. Requires approval.', '{"text":"..."}', 'write', clipboardSet),
  tool('notify', 'media', 'Send a device notification. Requires approval.', '{"title":"...","content":"..."}', 'write', notify),
  tool('vibrate', 'media', 'Getarkan device. Butuh approval.', '{"duration":500}', 'write', vibrate),
  tool('location', 'media', 'Get the device location.', '{}', 'read', deviceLocation, { cache: false }),
  tool('sms_list', 'media', 'Read incoming SMS.', '{"limit":10,"type":"inbox"}', 'read', smsList, { cache: false }),
  tool('sms_send', 'media', 'Send an SMS. Requires approval.', '{"number":"...","message":"..."}', 'write', smsSend),
  tool('take_photo', 'media', 'Take a photo with the camera. Requires approval.', '{"path":"output/foto.jpg","camera":0}', 'write', takePhoto),
];

const BASE = BASE_TOOLS.map((item) => ({ ...item, ...(BASE_META[item.name] || { toolset: 'core' }) }));
const TOOLS = [...BASE, ...EXTRA_TOOLS];

const MAP = new Map(TOOLS.map((item) => [item.name, item]));
const dynamicTools = new Map();
const extensionTools = new Map();
let mcpRefresh = { at: 0, fingerprint: '', promise: null };

function allTools() {
  return [...TOOLS, ...dynamicTools.values(), ...extensionTools.values()];
}

function registerExtension(owner, definitions) {
  const key = String(owner || 'extension');
  for (const definition of definitions || []) {
    if (!definition || !definition.name) continue;
    extensionTools.set(definition.name, { ...definition, extension: key });
  }
  try { require('./capabilities').invalidate(); } catch {}
  return definitions || [];
}

function unregisterExtension(owner) {
  const key = String(owner || 'extension');
  for (const [name, definition] of extensionTools) {
    if (definition.extension === key) extensionTools.delete(name);
  }
  try { require('./capabilities').invalidate(); } catch {}
}

function mcpSlug(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'tool';
}

function dynamicToolName(server, tool) {
  const base = `mcp__${mcpSlug(server)}__${mcpSlug(tool)}`;
  let name = base;
  let suffix = 2;
  while (MAP.has(name) || dynamicTools.has(name)) {
    name = `${base}_${suffix}`;
    suffix += 1;
  }
  return name;
}

async function refreshMcp(options = {}) {
  const force = Boolean(options.force);
  let config;
  try {
    config = mcp.loadConfig();
  } catch {
    return [];
  }
  if (config.missing) {
    if (dynamicTools.size) dynamicTools.clear();
    mcpRefresh = { at: Date.now(), fingerprint: 'missing', promise: null };
    return [];
  }
  let fingerprint = `present:${mcp.revisionNumber()}`;
  try {
    fingerprint = `${config.file}:${fs.statSync(config.file).mtimeMs}:${mcp.revisionNumber()}`;
  } catch {}
  if (!force && mcpRefresh.fingerprint === fingerprint && dynamicTools.size && Date.now() - mcpRefresh.at < 60000) {
    return Array.from(dynamicTools.values());
  }
  if (mcpRefresh.promise) return mcpRefresh.promise;
  mcpRefresh.promise = (async () => {
    const result = await mcp.listTools();
    const next = new Map();
    for (const tool of result.tools) {
      if (!tool.name || tool.error) continue;
      const name = dynamicToolName(tool.server, tool.name);
      next.set(name, {
        name,
        toolset: 'mcp',
        description: tool.description || `MCP ${tool.server}/${tool.name}`,
        args: '{}',
        risk: 'exec',
        approval: true,
        cache: false,
        inputSchema: tool.inputSchema || null,
        mcp: { server: tool.server, tool: tool.name },
        run: async (args) => mcp.callTool(tool.server, tool.name, args || {}),
      });
    }
    dynamicTools.clear();
    for (const [name, tool] of next) dynamicTools.set(name, tool);
    mcpRefresh = { at: Date.now(), fingerprint, promise: null };
    return Array.from(dynamicTools.values());
  })().catch(() => {
    mcpRefresh = { at: Date.now(), fingerprint, promise: null };
    return Array.from(dynamicTools.values());
  });
  return mcpRefresh.promise;
}

function get(name) {
  return MAP.get(String(name || '')) || dynamicTools.get(String(name || '')) || extensionTools.get(String(name || '')) || null;
}

function isAllowed(tool, ctx = {}) {
  if (!tool) return false;
  if (Array.isArray(ctx.tools) && !ctx.tools.includes(tool.name)) return false;
  if (tool.requiresTradingMode) {
    try {
      const extension = require('../extensions/trading_agent');
      if (!extension.isLoaded() || !extension.mode.isEnabled(ctx)) return false;
    } catch {
      return false;
    }
  }
  return toolsets.isEnabled(tool.toolset, ctx);
}

function describe(allowed, ctx = {}) {
  const names = Array.isArray(allowed) ? new Set(allowed) : null;
  const compact = Boolean(ctx.fast);
  return allTools().filter((tool) => isAllowed(tool, ctx) && (!names || names.has(tool.name)))
    .map((tool) => {
      const description = compact ? String(tool.description || '').slice(0, 35) : tool.description;
      return `- ${tool.name} [${tool.toolset}] ${tool.args} — ${description}`;
    })
    .join('\n');
}

function requiredArgs(name) {
  const tool = get(name);
  return [...((tool && tool.requiredArgs) || REQUIRED_ARGS[name] || [])];
}

const REQUIRED_ARGS = {
  read_file: ['path'],
  read_json: ['path'],
  list_files: ['path'],
  search_files: ['query'],
  write_file: ['path', 'content'],
  append_file: ['path', 'content'],
  prepend_file: ['path', 'content'],
  edit_file: ['path', 'old'],
  undo_edit: ['path'],
  apply_patch: ['patch'],
  delete_file: ['path'],
  move_file: ['from', 'to'],
  copy_file: ['from', 'to'],
  make_dir: ['path'],
  remove_dir: ['path'],
  insert_file: ['path', 'content', 'line'],
  multi_edit: ['edits'],
  run_command: ['command'],
  finish: ['message'],
  command_status: ['id'],
  command_output: ['id'],
  command_stop: ['id'],
  run_script: ['path'],
  web_search: ['query'],
  fetch_url: ['url'],
  web_verify: ['url'],
  todo_write: ['todos'],
  skill_view: ['name'],
  invoke_skill: ['name'],
  model_reference: ['action', 'object'],
  skill_run: ['name', 'script'],
  tool_call: ['calls'],
  delegate_task: ['task'],
  job_create: ['prompt'],
  job_steer: ['job_id', 'message'],
  job_cancel: ['job_id'],
  job_result: ['job_id'],
  job_transcript: ['job_id'],
  kanban_add: ['prompt'],
  kanban_review: ['card_id'],
  batch_run: ['tasks'],
  acp_agent: ['prompt'],
  speculate: ['candidates'],
  repro_forge: ['action'],
  behavior_diff: ['action'],
  causal_memory: ['action'],
  redteam_scan: [],
  night_shift: ['action'],
  tool_forge: ['action'],
  proof_attest: ['action'],
  intent_guard: ['action'],
};

const NATIVE_PROPERTIES = {
  path: { type: 'string', description: 'Relative path inside the project.' },
  content: { type: 'string', description: 'File or text content.' },
  query: { type: 'string', description: 'Search query.' },
  command: { type: 'string', description: 'Shell command.' },
  cwd: { type: 'string', description: 'Relative working directory.' },
  url: { type: 'string', description: 'URL http/https.' },
  viewports: { type: 'array', items: { type: 'number' }, description: 'Viewport width for web_verify.' },
  include_tests: { type: 'boolean', description: 'Include test files in the audit.' },
  max_files: { type: 'number', description: 'Audit file limit.' },
  old: { type: 'string', description: 'Old text to replace.' },
  reset: { type: 'boolean', description: 'Reset the persistent shell session.' },
  stat: { type: 'boolean', description: 'Show diff stats.' },
  patch: { type: 'string', description: 'Unified diff for apply_patch.' },
  line: { type: 'number', description: 'Line number for insert_file.' },
  edits: { type: 'array', items: { type: 'object' }, description: 'Multi-edit list.' },
  new: { type: 'string', description: 'Replacement text.' },
  name: { type: 'string', description: 'Tool, skill, or project name.' },
  schema: { type: 'object', description: 'JSON schema for subagent output or tool input.' },
  output_schema: { type: 'object', description: 'Alias for the subagent output schema.' },
  script: { type: 'string', description: 'Script path inside the skill folder (scripts/...).' },
  argv: { type: 'array', items: { type: 'string' }, description: 'Arguments for the skill script.' },
  id: { type: 'string', description: 'Resource ID.' },
  task: { type: 'string', description: 'Subtask for the subagent.' },
  prompt: { type: 'string', description: 'Prompt for an external agent.' },
  auto_approve: { type: 'boolean', description: 'Automatically approve ACP permissions.' },
  acp_args: { type: 'array', items: { type: 'string' }, description: 'ACP arguments.' },
  question: { type: 'string', description: 'Pertanyaan klarifikasi.' },
  context: { type: 'string', description: 'Additional context.' },
  expression: { type: 'string', description: 'Ekspresi matematika.' },
  type: { type: 'string', description: 'Jenis memory/SMS.' },
  target: { type: 'string', description: 'Memory target: memory or user.' },
  start: { type: 'number', description: 'Baris awal.' },
  end: { type: 'number', description: 'Baris akhir.' },
  depth: { type: 'number', description: 'Kedalaman folder.' },
  limit: { type: 'number', description: 'Result limit.' },
  timeout: { type: 'number', description: 'Command timeout in ms.' },
  stdin: { type: 'string', description: 'Text sent to the command stdin.' },
  env: { type: 'object', additionalProperties: { type: 'string' }, description: 'Additional environment variables for the command.' },
  background: { type: 'boolean', description: 'Run the command in the background.' },
  max_steps: { type: 'number', description: 'Batas langkah subagent.' },
  replace_all: { type: 'boolean', description: 'Replace every match.' },
  case_sensitive: { type: 'boolean', description: 'Case-sensitive search.' },
  staged: { type: 'boolean', description: 'Diff staged git.' },
  tags: { type: 'array', items: { type: 'string' }, description: 'Tag.' },
  tools: { type: 'array', items: { type: 'string' }, description: 'Tools allowed for the subagent.' },
  tasks: { type: 'array', items: { type: 'string' }, description: 'List of parallel subtasks.' },
  calls: {
    type: 'array',
    description: 'Batch tool calls: [{name, arguments}].',
    items: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        arguments: { type: 'object', additionalProperties: true },
      },
      required: ['name'],
      additionalProperties: true,
    },
  },
  arguments: { type: 'object', additionalProperties: true, description: 'Argumen tool.' },
  job_id: { type: 'string', description: 'ID job otonom.' },
  card_id: { type: 'string', description: 'ID card Kanban.' },
  decision: { type: 'string', description: 'Review decision: approve or changes.' },
  note: { type: 'string', description: 'Review note.' },
  deps: { type: 'array', items: { type: 'string' }, description: 'Dependency card.' },
  priority: { type: 'number', description: 'Job/card priority.' },
  max_attempts: { type: 'number', description: 'Job attempt limit.' },
  concurrency: { type: 'number', description: 'Number of parallel workers.' },
  wait: { type: 'boolean', description: 'Wait for the job to finish.' },
  todos: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'blocked'] },
      },
    },
    description: 'Todo list.',
  },
  from: { type: 'string', description: 'Source path.' },
  to: { type: 'string', description: 'Destination path.' },
  source: { type: 'string', description: 'Skill source.' },
  category: { type: 'string', description: 'Skill category.' },
  file_path: { type: 'string', description: 'Supporting skill file path.' },
  file_content: { type: 'string', description: 'Supporting skill file content.' },
  old_string: { type: 'string', description: 'Old text for the patch.' },
  new_string: { type: 'string', description: 'Replacement text for the patch.' },
  operations: { type: 'array', items: { type: 'object' }, description: 'Batch of skill_manage operations.' },
  hard: { type: 'boolean', description: 'Delete the skill permanently instead of archiving it.' },
  destination: { type: 'string', description: 'Destination path.' },
  paths: { type: 'array', items: { type: 'string' }, description: 'List of paths.' },
  folders: { type: 'array', items: { type: 'object' }, description: 'List of project folders.' },
  project: { type: 'string', description: 'ID project.' },
  server: { type: 'string', description: 'MCP server name.' },
  tool: { type: 'string', description: 'MCP tool name.' },
  args: { type: 'object', description: 'MCP tool arguments.' },
  ref: { type: 'string', description: 'Git ref/branch.' },
  message: { type: 'string', description: 'Commit/SMS message.' },
  caption: { type: 'string', description: 'Photo caption.' },
  chat_id: { type: 'string', description: 'Target Telegram chat ID.' },
  action: { type: 'string', description: 'Action.' },
  candidates: { type: 'array', items: { type: 'object' }, description: 'Candidate branches.' },
  test_command: { type: 'string', description: 'Test command.' },
  label: { type: 'string', description: 'Snapshot label.' },
  implementation: { type: 'string', description: 'Tool body.' },
  risk: { type: 'string', description: 'Tool risk.' },
  test_args: { type: 'object', description: 'Tool test args.' },
  files: { type: 'array', items: { type: 'string' }, description: 'File list.' },
  kind: { type: 'string', description: 'Node, memory, or capability kind.' },
  confidence: { type: 'number', description: 'Confidence.' },
  args_schema: { type: 'object', description: 'Tool input schema alias.' },
  symbol: { type: 'string', description: 'MT5 symbol, for example XAUUSD.' },
  timeframes: { type: 'array', items: { type: 'string' }, description: 'MT5 timeframe: H4, H1, M15.' },
  sl_price: { type: 'number', description: 'Stop-loss price.' },
  tp_price: { type: 'number', description: 'Take-profit price.' },
  risk_percent: { type: 'number', description: 'Risk per trade in percent; bounded by the guardrail.' },
  rationale: { type: 'string', description: 'Order reason for the audit.' },
  ticket: { type: 'number', description: 'MT5 position ticket.' },
  new_sl: { type: 'number', description: 'New stop loss for MODIFY.' },
  new_tp: { type: 'number', description: 'New take profit for MODIFY.' },
  signal: { type: 'string', description: 'Process signal.' },
  pid: { type: 'number', description: 'Process PID.' },
  port: { type: 'number', description: 'Network port.' },
  number: { type: 'string', description: 'Phone number or numeric value.' },
  title: { type: 'string', description: 'Title.' },
  text: { type: 'string', description: 'Input text.' },
  data: { type: 'object', description: 'Data JSON.' },
  replacement: { type: 'string', description: 'Replacement text.' },
  min: { type: 'number', description: 'Minimum value.' },
  max: { type: 'number', description: 'Maximum value.' },
  integer: { type: 'boolean', description: 'Integer result.' },
  duration: { type: 'number', description: 'Duration in milliseconds.' },
  sound: { type: 'boolean', description: 'Enable sound.' },
  camera: { type: 'number', description: 'Camera index.' },
  algorithm: { type: 'string', description: 'Hash algorithm.' },
  decode: { type: 'boolean', description: 'Decode base64.' },
  indent: { type: 'number', description: 'JSON indentation.' },
  mode: { type: 'string', description: 'Operation mode or memory write mode: append/replace.' },
  flags: { type: 'string', description: 'Flag regex.' },
  before: { type: 'string', description: 'Text before.' },
  after: { type: 'string', description: 'Text after.' },
  reverse: { type: 'boolean', description: 'Reverse order.' },
  names: { type: 'array', items: { type: 'string' }, description: 'List of names.' },
  lines: { type: 'number', description: 'Line count.' },
  domain: { type: 'string', description: 'Capability domain or toolset.' },
  profile: { type: 'string', description: 'Capability profile name.' },
};

function compactProperty(property) {
  if (!property || typeof property !== 'object') return { type: 'string' };
  const next = { ...property };
  if (next.description) next.description = String(next.description).slice(0, 12);
  if (next.items && next.items.description) next.items = { ...next.items, description: String(next.items.description).slice(0, 12) };
  return next;
}

function toolProperties(tool) {
  try {
    const parsed = JSON.parse(tool.args || '{}');
    const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed) : [];
    if (!keys.length) return {};
    return Object.fromEntries(keys.map((key) => [key, compactProperty(NATIVE_PROPERTIES[key] || { type: 'string' })]));
  } catch {
    return {};
  }
}

function nativeSchemas(allowed, ctx = {}) {
  const names = Array.isArray(allowed) ? new Set(allowed) : null;
  return allTools().filter((tool) => isAllowed(tool, ctx) && (!names || names.has(tool.name))).map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema && typeof tool.inputSchema === 'object'
        ? { ...tool.inputSchema, type: tool.inputSchema.type || 'object' }
        : {
          type: 'object',
          properties: toolProperties(tool),
          required: tool.requiredArgs || REQUIRED_ARGS[tool.name] || [],
          additionalProperties: true,
        },
    },
  }));
}

function firstText(...values) {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      const joined = value.map((item) => String(item)).join(' ').trim();
      if (joined) return joined;
      continue;
    }
    const text = String(value).trim();
    if (text) return value;
  }
  return '';
}

// Models often use a synonym for the argument name (`cmd` for `command`,
// `file` for `path`). Normalize before policy checks and execution so a valid
// tool call is not rejected just because the key was named differently.
function normalizeToolArgs(name, args) {
  const source = args && typeof args === 'object' ? args : {};
  const next = { ...source };
  if (name === 'run_command') {
    next.command = firstText(next.command, next.cmd, next.script, next.shell, next.input, next.text);
  } else if (name === 'run_script') {
    next.path = firstText(next.path, next.file, next.script, next.input);
  } else if (name === 'write_file' || name === 'append_file' || name === 'prepend_file') {
    next.path = firstText(next.path, next.file, next.filename, next.target);
    if (next.content === undefined || next.content === null || next.content === '') {
      next.content = firstText(next.text, next.data, next.code, next.input);
    }
  } else if (name === 'write_json') {
    next.path = firstText(next.path, next.file, next.filename, next.target);
    if (next.data === undefined && next.content !== undefined) next.data = next.content;
  } else if (name === 'edit_file') {
    next.path = firstText(next.path, next.file, next.filename);
    next.old = firstText(next.old, next.old_string, next.search, next.find);
    next.new = firstText(next.new, next.new_string, next.replacement, next.replace);
  } else if (name === 'multi_edit') {
    next.edits = next.edits || next.changes || next.replacements;
  } else if (name === 'apply_patch') {
    next.patch = firstText(next.patch, next.diff, next.patch_text, next.patchText);
  } else if (name === 'delete_file' || name === 'make_dir' || name === 'remove_dir') {
    next.path = firstText(next.path, next.file, next.filename, next.target);
  } else if (name === 'move_file' || name === 'copy_file') {
    next.from = firstText(next.from, next.source, next.path, next.file);
    next.to = firstText(next.to, next.destination, next.target, next.dest);
  } else if (name === 'shell_session') {
    next.command = firstText(next.command, next.cmd, next.script, next.shell, next.input);
  } else if (name === 'finish') {
    next.message = firstText(next.message, next.answer, next.summary, next.result);
  } else if (name === 'read_file' || name === 'read_json' || name === 'head_file' || name === 'tail_file' || name === 'image_info') {
    next.path = firstText(next.path, next.file, next.filename);
  } else if (name === 'list_files') {
    next.path = firstText(next.path, next.dir, next.directory, next.folder);
  } else if (name === 'search_files') {
    next.query = firstText(next.query, next.q, next.pattern, next.search);
    next.path = firstText(next.path, next.dir, next.directory, next.folder);
  } else if (name === 'todo_write') {
    next.todos = next.todos || next.items || next.tasks;
  } else if (name === 'todo_update') {
    next.id = firstText(next.id, next.todo_id, next.todoId);
  } else if (name === 'web_search') {
    next.query = firstText(next.query, next.q, next.search);
  } else if (name === 'fetch_url' || name === 'web_verify') {
    next.url = firstText(next.url, next.link, next.href);
  } else if (name === 'web_audit') {
    next.path = firstText(next.path, next.dir, next.directory, next.folder, '.');
  } else if (name === 'skill_view') {
    next.name = firstText(next.name, next.skill, next.id, next.slug);
  } else if (name === 'delegate_task') {
    next.task = firstText(next.task, next.prompt, next.description, next.input);
  } else if (name === 'acp_agent') {
    next.prompt = firstText(next.prompt, next.task, next.input, next.text);
    next.acp_args = next.acp_args || next.args;
  } else if (name === 'speculate') {
    next.test_command = firstText(next.test_command, next.testCommand, next.command);
  } else if (name === 'repro_forge') {
    next.command = firstText(next.command, next.cmd, next.script);
  } else if (name === 'behavior_diff') {
    next.command = firstText(next.command, next.cmd, next.script);
    next.label = firstText(next.label, next.name, 'baseline');
  } else if (name === 'causal_memory') {
    next.query = firstText(next.query, next.text, next.question);
    next.target = firstText(next.target, next.path, next.file);
  } else if (name === 'redteam_scan') {
    next.target = firstText(next.target, next.path, next.file, '.');
  } else if (name === 'night_shift') {
    next.command = firstText(next.command, next.cmd, next.script);
  } else if (name === 'tool_forge') {
    next.name = firstText(next.name, next.tool, next.id);
    next.implementation = firstText(next.implementation, next.code, next.body);
  } else if (name === 'model_reference') {
    next.object = firstText(next.object, next.name, next.reference, next.reference_name, next.object_name, next.title);
    next.action = firstText(next.action, next.mode, next.op, 'list');
    const nested = next.spec || next.data || next.payload || next.reference_data;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      for (const key of ['size', 'parts', 'colors', 'features', 'sources', 'object']) {
        if (next[key] === undefined && nested[key] !== undefined) next[key] = nested[key];
      }
    }
  } else if (name === 'sculta_model') {
    next.reference = firstText(next.reference, next.object, next.name, next.reference_name);
    if (!next.script) next.script = firstText(next.code, next.source);
  } else if (name === 'plugin_manage') {
    next.action = firstText(next.action, next.command, next.mode, 'list');
    next.name = firstText(next.name, next.plugin, next.id);
  }
  return next;
}

function outsidePath(args = {}, ctx = {}) {
  const values = [args.path, args.file, args.target, args.source, args.from, args.to, args.destination, args.cwd]
    .filter((value) => value != null && String(value).trim() !== '');
  const workspace = path.resolve(ctx.workspace || process.cwd());
  for (const value of values) {
    const raw = String(value).trim();
    if (raw.startsWith('@')) continue;
    const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(workspace, raw);
    if (absolute !== workspace && !absolute.startsWith(workspace + path.sep)) return absolute;
  }
  return null;
}

async function execute(name, args, ctx = {}) {
  const tool = get(name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  require('./offline').guard(name);
  if (!isAllowed(tool, ctx)) throw new Error(`Tool ${name} is not allowed in this session/toolset.`);
  const parsed = typeof args === 'string' ? (args.trim().startsWith('{') ? JSON.parse(args) : { input: args }) : (args || {});
  const normalized = normalizeToolArgs(name, parsed);
  const missing = (tool.requiredArgs || REQUIRED_ARGS[name] || []).filter((key) => {
    if (name === 'run_command' && key === 'command' && normalized.path && normalized.content) return false;
    // The file writers report a more specific path/content error themselves.
    if ((name === 'write_file' || name === 'append_file' || name === 'prepend_file') && key === 'content') return false;
    return normalized[key] === undefined || normalized[key] === null || normalized[key] === '';
  });
  if (missing.length) throw new Error(`Missing required arguments for ${name}: ${missing.join(', ')}. Tool was not executed.`);
  const intent = require('./intent_firewall').check(name, normalized, ctx);
  if (!intent.ok) {
    if (ctx.audit) ctx.audit({ type: 'intent_firewall', tool: name, ok: false, reason: intent.reason });
    throw new Error(intent.reason);
  }
  const gateBlock = require('./tool_intent_gate').check(ctx.state || {}, ctx, name);
  if (gateBlock) {
    if (ctx.audit) ctx.audit({ type: 'intent_gate', tool: name, ok: false, reason: gateBlock });
    throw new Error(gateBlock);
  }
  const runtimeOS = require('./runtime_os');
  const runtimeGuard = runtimeOS.beforeTool(name, normalized, ctx);
  if (!runtimeGuard.ok) {
    if (ctx.audit) ctx.audit({ type: 'runtime_guard', tool: name, ok: false, reason: runtimeGuard.reason });
    throw new Error(runtimeGuard.reason);
  }
  const readTool = ['list_files', 'read_file', 'search_files'].includes(name);
  const targetReady = Boolean(ctx.creationTarget
    && fs.existsSync(ctx.creationTarget)
    && fs.readdirSync(ctx.creationTarget).some((entry) => !entry.startsWith('.')));
  const created = (Array.isArray(ctx.state?.savedFiles) && ctx.state.savedFiles.length > 0)
    || Boolean(ctx.state?.workspaceTouched)
    || targetReady;
  const initialWorkspace = ctx.workspaceState || workspaceState.inspect(ctx);
  const creationTarget = ctx.creationTarget ? path.resolve(String(ctx.creationTarget)) : '';
  const requestedPath = normalized.path || normalized.file || '.';
  const requestedAbsolute = path.resolve(String(ctx.workspace || process.cwd()), String(requestedPath));
  const listsTarget = name === 'list_files' && Boolean(creationTarget)
    && (requestedAbsolute === creationTarget || requestedAbsolute.startsWith(creationTarget + path.sep));
  if (readTool && ctx.creationMode && !created && !listsTarget) {
    const target = creationTarget || initialWorkspace.root;
    const first = path.relative(path.resolve(ctx.workspace || process.cwd()), path.join(target, 'README.md')).replace(/\\/g, '/');
    throw new Error(`New project mode: ${target} has no project files yet. Do not ${name}; existing files in the workspace are not the requested deliverable. NEXT REQUIRED ACTION: call write_file with {"path":"${first}","content":"# Project\n"} now, then continue with the next file.`);
  }
  if (name === 'list_files' && initialWorkspace.empty && ctx.state?.emptyWorkspaceListed && !created) {
    throw new Error(`Workspace is already confirmed empty: ${initialWorkspace.root}. Do not list again; create a file with write_file or report the blocker.`);
  }
  const security = require('./security_analyzer').analyze(name, normalized, ctx);
  if (!ctx.securityApproved && security.risk === 'HIGH' && !ctx.fullAccess && ctx.allowHighRisk !== true) {
    if (typeof ctx.approve !== 'function') {
      require('./policy_learning').recordDecision({ tool: name, risk: 'high', decision: 'deny', reason: security.summary, args: normalized }, ctx);
      throw new Error(`Aksi berisiko tinggi diblokir: ${security.summary}`);
    }
    const approval = await ctx.approve({ tool: name, args: normalized, risk: 'high', security, description: security.summary });
    require('./policy_learning').recordDecision({ tool: name, risk: 'high', decision: approval && approval.approved !== false ? 'allow' : 'deny', reason: security.summary, args: normalized }, ctx);
    if (!approval || approval.approved === false) throw new Error(`Aksi berisiko tinggi ditolak: ${security.summary}`);
    ctx = { ...ctx, securityApproved: true };
  }
  const outside = ctx.fullAccess ? null : outsidePath(normalized, ctx);
  if (outside && typeof ctx.approve === 'function') {
    const approval = await ctx.approve({
      tool: name,
      args: normalized,
      risk: 'outside',
      description: `Akses outside workspace: ${outside}`,
    });
    require('./policy_learning').recordDecision({ tool: name, risk: 'outside', decision: approval && approval.approved !== false ? 'allow' : 'deny', reason: `outside workspace: ${outside}`, args: normalized }, ctx);
    if (!approval || approval.approved === false) throw new Error(`Akses di luar workspace ditolak: ${outside}`);
    ctx = { ...ctx, allowOutside: true };
  }
  const policy = require('./access_policy');
  const verdict = policy.evaluate(name, normalized, { ...ctx, risk: tool.risk });
  if (verdict.decision === 'deny') {
    require('./policy_learning').recordDecision({ tool: name, risk: 'policy', decision: 'deny', reason: verdict.reason, rule: verdict.rule, args: normalized }, ctx);
    throw new Error(verdict.reason);
  }
  if (verdict.decision === 'ask') {
    const auto = ctx.fullAccess || ctx.autoApprove || process.env.EXELYN_AUTO_APPROVE === '1';
    const approval = auto
      ? { approved: true, always: true, source: 'policy-auto' }
      : (typeof ctx.approve === 'function'
        ? await ctx.approve({
          tool: name,
          args: normalized,
          risk: 'policy',
          description: verdict.reason,
          rule: verdict.rule,
        })
        : null);
    require('./policy_learning').recordDecision({ tool: name, risk: 'policy', decision: approval && approval.approved !== false ? 'allow' : 'deny', reason: verdict.reason, rule: verdict.rule, args: normalized }, ctx);
    if (!approval || approval.approved === false) throw new Error(`${verdict.reason} Tidak ada jalur approval.`);
    policy.audit({
      tool: name,
      args: redactSecrets(JSON.stringify(normalized || {})).slice(0, 2000),
      decision: 'allow',
      approved: true,
      rule: verdict.rule,
      sessionId: ctx.sessionId || '',
    }, ctx.workspace);
  }
  const hooks = require('./hooks');
  const preHook = await hooks.preToolUse(name, normalized, ctx);
  if (preHook.block) throw new Error(preHook.reason || `Tool ${name} diblokir hook.`);
  const cacheable = tool.cache !== false && tool.risk === 'read';
  if (cacheable) {
    const hit = cache.getTool(name, normalized, ctx);
    if (hit != null) {
      hooks.postToolUse(name, normalized, hit, ctx);
      try { require('./autonomic/core').onToolResult(name, normalized, hit, ctx, { cached: true }); } catch {}
      try { require('./hyper_autonomy/core').noteToolResult(name, normalized, hit, ctx); } catch {}
      runtimeOS.afterTool(name, normalized, hit, ctx, runtimeGuard.prediction);
      return hit;
    }
  }
  let raw;
  try {
    raw = await tool.run(normalized, ctx);
  } catch (error) {
    let recovery = null;
    try { require('./hyper_autonomy/core').noteToolError(name, normalized, error, ctx); } catch {}
    try { recovery = require('./autonomic/core').onToolError(name, normalized, error, ctx); } catch {}
    if (recovery?.recovery?.retry && !ctx.autonomicRetried) {
      await new Promise((resolve) => setTimeout(resolve, Number(recovery.recovery.delayMs) || 350));
      return execute(name, args, { ...ctx, autonomicRetried: true });
    }
    runtimeOS.afterTool(name, normalized, `ERROR: ${error.message}`, ctx, runtimeGuard.prediction);
    throw error;
  }
  const result = cap(redactSecrets(raw == null ? '' : String(raw)), Number(ctx.maxToolResult) || 12000);
  hooks.postToolUse(name, normalized, result, ctx);
  try { require('./causal_memory').observeTool(name, normalized, result, ctx); } catch {}
  try { require('./repro').observeFailure(name, normalized, result, ctx); } catch {}
  try { require('./autonomic/core').onToolResult(name, normalized, result, ctx, { risk: tool.risk }); } catch {}
  try { require('./hyper_autonomy/core').noteToolResult(name, normalized, result, ctx); } catch {}
  runtimeOS.afterTool(name, normalized, result, ctx, runtimeGuard.prediction);
  if (cacheable) cache.setTool(name, normalized, ctx, result);
  if (tool.risk !== 'read') {
    if (tool.name.startsWith('skill_') || tool.name.startsWith('project_')) cache.clear();
    else cache.invalidateTools();
  }
  return result;
}

module.exports = { commandTimeoutMs, validateSchema, parseJsonOutput, schemaFor, finishTask,
  cadQuality, scultaLint,
  TOOLS,
  registerExtension,
  unregisterExtension,
  allTools,
  refreshMcp,
  get,
  isAllowed,
  describe,
  nativeSchemas,
  execute,
  normalizeToolArgs,
  requiredArgs,
  normalizeTodos,
  isBackgroundCommand,
  foregroundCommand,
  workspace,
  safePath,
  rel,
};
