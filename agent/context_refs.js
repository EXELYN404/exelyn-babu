'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { redactSecrets } = require('../utils/redact');

const MAX_REFS = Math.max(1, Number(process.env.EXELYN_CONTEXT_REFS_MAX) || 12);
const MAX_REF_CHARS = Math.max(1000, Number(process.env.EXELYN_CONTEXT_REF_CHARS) || 16000);
const MAX_TOTAL_CHARS = Math.max(4000, Number(process.env.EXELYN_CONTEXT_REFS_TOTAL) || 60000);
const MAX_FOLDER_FILES = Math.max(20, Number(process.env.EXELYN_CONTEXT_FOLDER_FILES) || 300);

const SENSITIVE = [
  /(^|\/)\.env(?!\.(example|sample|template|dist|test)(?:\.|$))(?:\..*)?$/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)/i,
  /(^|\/)(credentials|secrets?|tokens?)(\.|$)/i,
  /(^|\/)\.git\/config$/i,
  /(^|\/)\.exelyn\/.*(key|token|secret)/i,
];

const REFERENCE = /(?<![\w/])@(?:(?<simple>diff|staged)\b|(?<kind>file|folder|url):(?<value>`[^`\n]+`|"[^"\n]+"|'[^'\n]+'|\S+))/g;

function enabled(ctx = {}) {
  return ctx.contextRefs !== false && process.env.EXELYN_CONTEXT_REFS !== '0';
}

function unquote(value) {
  const text = String(value || '').trim();
  if (text.length >= 2 && ((text.startsWith('`') && text.endsWith('`')) || (text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1);
  }
  return text.replace(/[.,;!?]+$/, '');
}

function isSensitivePath(target) {
  const normalized = String(target || '').replace(/\\/g, '/');
  return SENSITIVE.some((pattern) => pattern.test(normalized));
}

function within(root, target) {
  const base = path.resolve(root || process.cwd());
  const absolute = path.resolve(base, target);
  return absolute === base || absolute.startsWith(base + path.sep);
}

function safeRead(file, ctx = {}, maxChars = MAX_REF_CHARS) {
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const absolute = path.resolve(workspace, file);
  if (isSensitivePath(file) || isSensitivePath(absolute)) {
    return { ok: false, error: 'file sensitif diblokir' };
  }
  if (!ctx.fullAccess && !within(workspace, absolute)) {
    return { ok: false, error: 'di luar workspace' };
  }
  let stat;
  try {
    stat = fs.statSync(absolute);
  } catch {
    return { ok: false, error: 'file tidak ditemukan' };
  }
  if (!stat.isFile()) return { ok: false, error: 'bukan file' };
  try {
    const real = fs.realpathSync(absolute);
    if (!ctx.fullAccess && !within(workspace, real)) return { ok: false, error: 'di luar workspace (symlink)' };
  } catch {
    return { ok: false, error: 'file tidak dapat dibaca' };
  }
  if (stat.size > Math.max(maxChars * 4, 1024 * 1024)) {
    return { ok: false, error: `file terlalu besar (${stat.size} byte)` };
  }
  let content;
  try {
    content = fs.readFileSync(absolute, 'utf8');
  } catch (err) {
    return { ok: false, error: redactSecrets(err.message) };
  }
  if (content.includes('\u0000')) return { ok: false, error: 'file biner' };
  const truncated = content.length > maxChars;
  return {
    ok: true,
    file: path.relative(workspace, absolute).split(path.sep).join('/') || path.basename(absolute),
    content: redactSecrets(content.slice(0, maxChars)),
    truncated,
    lines: content.split('\n').length,
  };
}

function parseLineRange(value) {
  const text = unquote(value);
  const match = text.match(/^(.*?)(?::(\d+)(?:-(\d+))?)$/);
  if (!match) return { target: text, start: 0, end: 0 };
  const target = match[1];
  if (!target || /^[A-Za-z]:$/.test(target)) return { target: text, start: 0, end: 0 };
  return { target, start: Math.max(1, Number(match[2]) || 1), end: Math.max(0, Number(match[3]) || Number(match[2]) || 0) };
}

function sliceLines(content, start, end) {
  if (!start) return content;
  const lines = content.split('\n');
  return lines.slice(start - 1, end || start).join('\n');
}

function folderList(dir, ctx = {}) {
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const absolute = path.resolve(workspace, unquote(dir));
  if (isSensitivePath(dir) || isSensitivePath(absolute)) return { ok: false, error: 'folder sensitif diblokir' };
  if (!ctx.fullAccess && !within(workspace, absolute)) return { ok: false, error: 'di luar workspace' };
  try {
    const real = fs.realpathSync(absolute);
    if (!ctx.fullAccess && !within(workspace, real)) return { ok: false, error: 'di luar workspace (symlink)' };
  } catch {
    return { ok: false, error: 'folder tidak ditemukan' };
  }
  const files = [];
  const walk = (current, depth) => {
    if (depth > 6 || files.length >= MAX_FOLDER_FILES) return;
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= MAX_FOLDER_FILES) break;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (['node_modules', 'dist', 'build', 'coverage', '.git', '.cache'].includes(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) files.push(path.relative(workspace, full).split(path.sep).join('/'));
    }
  };
  walk(absolute, 0);
  return { ok: true, files, truncated: files.length >= MAX_FOLDER_FILES };
}

function gitDiff(staged, ctx = {}) {
  const cwd = path.resolve(ctx.workspace || process.cwd());
  try {
    const args = ['diff', '--no-ext-diff', '--'];
    if (staged) args.splice(1, 0, '--staged');
    const output = execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 8000, maxBuffer: 4 * 1024 * 1024 });
    return { ok: true, content: redactSecrets(output).slice(0, MAX_REF_CHARS), truncated: output.length > MAX_REF_CHARS };
  } catch (err) {
    return { ok: false, error: redactSecrets(err.message) };
  }
}

function privateHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^(fc|fd|fe80):/i.test(host)) return true;
  return false;
}

async function fetchUrl(url, ctx = {}) {
  let parsed;
  try {
    parsed = new URL(unquote(url));
  } catch {
    return { ok: false, error: 'URL tidak valid' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { ok: false, error: 'hanya http/https' };
  if (!ctx.allowPrivateUrls && privateHost(parsed.hostname)) return { ok: false, error: 'host privat diblokir' };
  try {
    const response = await fetch(parsed.href, {
      headers: { 'user-agent': 'Exelyn-Babu/context-ref' },
      signal: AbortSignal.timeout(Math.max(1000, Number(process.env.EXELYN_CONTEXT_URL_TIMEOUT) || 8000)),
    });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      content: redactSecrets(text).slice(0, MAX_REF_CHARS),
      truncated: text.length > MAX_REF_CHARS,
      error: response.ok ? '' : `HTTP ${response.status}`,
    };
  } catch (err) {
    return { ok: false, error: redactSecrets(err.message) };
  }
}

function fenceFor(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  return {
    '.js': 'javascript', '.jsx': 'jsx', '.ts': 'typescript', '.tsx': 'tsx', '.json': 'json',
    '.py': 'python', '.sh': 'bash', '.md': 'markdown', '.yml': 'yaml', '.yaml': 'yaml',
    '.html': 'html', '.css': 'css', '.go': 'go', '.rs': 'rust', '.java': 'java',
  }[ext] || '';
}

async function expand(input, ctx = {}) {
  const source = String(input == null ? '' : input);
  if (!enabled(ctx) || !source.includes('@')) return { ok: true, changed: false, text: source, refs: [], warnings: [] };
  const matches = Array.from(source.matchAll(REFERENCE));
  if (!matches.length) return { ok: true, changed: false, text: source, refs: [], warnings: [] };
  const blocks = [];
  const refs = [];
  const warnings = [];
  let total = 0;
  for (const match of matches.slice(0, MAX_REFS)) {
    if (total >= MAX_TOTAL_CHARS) {
      warnings.push('Batas total referensi tercapai; sebagian referensi tidak diperluas.');
      break;
    }
    const simple = match.groups.simple;
    const kind = simple || match.groups.kind;
    const value = unquote(match.groups.value || '');
    const label = simple ? `@${simple}` : `@${kind}:${value}`;
    if (simple) {
      const result = gitDiff(simple === 'staged', ctx);
      if (!result.ok) { warnings.push(`${label}: ${result.error}`); continue; }
      const body = result.content || '(tidak ada perubahan)';
      blocks.push(`### ${label}\n\`\`\`diff\n${body}\n\`\`\`${result.truncated ? '\n… output dipotong' : ''}`);
      refs.push({ kind, target: simple, chars: body.length, ok: true });
      total += body.length;
      continue;
    }
    if (kind === 'url') {
      const result = await fetchUrl(value, ctx);
      if (!result.ok) { warnings.push(`${label}: ${result.error}`); continue; }
      blocks.push(`### ${label}\n${result.content}${result.truncated ? '\n… output dipotong' : ''}`);
      refs.push({ kind, target: value, chars: result.content.length, ok: true, status: result.status });
      total += result.content.length;
      continue;
    }
    if (kind === 'folder') {
      const result = folderList(value, ctx);
      if (!result.ok) { warnings.push(`${label}: ${result.error}`); continue; }
      const body = result.files.join('\n') || '(folder kosong)';
      blocks.push(`### ${label}\n${body}${result.truncated ? `\n… maksimal ${MAX_FOLDER_FILES} file` : ''}`);
      refs.push({ kind, target: value, files: result.files.length, ok: true });
      total += body.length;
      continue;
    }
    if (kind === 'file') {
      const range = parseLineRange(value);
      const result = safeRead(range.target, ctx, Math.min(MAX_REF_CHARS, Math.max(1000, MAX_TOTAL_CHARS - total)));
      if (!result.ok) { warnings.push(`${label}: ${result.error}`); continue; }
      const content = range.start ? sliceLines(result.content, range.start, range.end) : result.content;
      const body = `${result.file}${range.start ? ` (baris ${range.start}-${range.end || range.start})` : ''}`;
      blocks.push(`### ${label} — ${body}\n\`\`\`${fenceFor(result.file)}\n${content}\n\`\`\`${result.truncated ? '\n… file dipotong' : ''}`);
      refs.push({ kind, target: result.file, chars: content.length, ok: true, truncated: result.truncated, lines: result.lines });
      total += content.length;
    }
  }
  if (!blocks.length) {
    return { ok: true, changed: false, text: source, refs, warnings };
  }
  const text = `${source}\n\n## REFERENSI KONTEKS\n${blocks.join('\n\n')}`;
  return { ok: true, changed: true, text, refs, warnings, chars: total };
}

function parse(input) {
  const source = String(input || '');
  return Array.from(source.matchAll(REFERENCE)).map((match) => ({
    raw: match[0],
    kind: match.groups.simple || match.groups.kind,
    value: unquote(match.groups.value),
  }));
}

module.exports = { REFERENCE, MAX_REFS, MAX_REF_CHARS, MAX_TOTAL_CHARS, enabled, expand, parse, isSensitivePath, safeRead, folderList, gitDiff, fetchUrl, privateHost };
