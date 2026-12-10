'use strict';

const fs = require('fs');
const path = require('path');
const runner = require('./runner');
const reports = require('./reports');
const store = require('./store');

const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'logs', 'memory', 'coverage', '.cache', '.exelyn-agent']);
const TEXT_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt', '.yml', '.yaml', '.sh', '.py', '.env', '.example', '.css', '.html']);

function walk(dir, options = {}, result = []) {
  const limit = Number(options.limit) || 5000;
  if (result.length >= limit) return result;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    if (result.length >= limit) break;
    if (entry.name === '.env' || entry.name.startsWith('.env.')) continue;
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, options, result);
      continue;
    }
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (stat.isFile()) result.push({ file: full, size: stat.size });
  }
  return result;
}

function secretFindings(files) {
  const patterns = [
    { kind: 'private-key', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { kind: 'api-key', regex: /\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*['"][^'"]{12,}['"]/i },
    { kind: 'bearer', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i },
  ];
  const findings = [];
  for (const item of files) {
    const base = path.basename(item.file);
    if (/\.(test|spec)\.[^.]+$/.test(base) || base === 'README.md') continue;
    if (!TEXT_EXT.has(path.extname(item.file)) && !/^\.env\.example$/.test(base)) continue;
    if (item.size > 200 * 1024) continue;
    let text;
    try {
      text = fs.readFileSync(item.file, 'utf8');
    } catch {
      continue;
    }
    for (const pattern of patterns) {
      if (pattern.regex.test(text)) findings.push({ file: item.file, kind: pattern.kind });
    }
  }
  return findings;
}

function todoFindings(files) {
  const findings = [];
  for (const item of files) {
    if (!TEXT_EXT.has(path.extname(item.file)) || item.size > 200 * 1024) continue;
    try {
      const text = fs.readFileSync(item.file, 'utf8');
      const count = (text.match(/\b(TODO|FIXME|HACK)\b/g) || []).length;
      if (count) findings.push({ file: item.file, count });
    } catch {}
  }
  return findings.sort((a, b) => b.count - a.count).slice(0, 30);
}

async function staleBranches(cwd) {
  const inside = await runner.run('git', ['rev-parse', '--is-inside-work-tree'], { cwd, timeoutMs: 5000 });
  if (!inside.ok) return [];
  const current = await runner.run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeoutMs: 5000 });
  const result = await runner.run('git', ['branch', '--merged', 'HEAD', '--format=%(refname:short)'], { cwd, timeoutMs: 5000 });
  if (!result.ok) return [];
  const skip = new Set(['main', 'master', 'HEAD', current.stdout.trim()]);
  return result.stdout.split('\n').map((line) => line.trim()).filter((name) => name && !skip.has(name));
}

async function audit(cwd) {
  const result = await runner.npm(['audit', '--json', '--audit-level=high'], { cwd, timeoutMs: 45000, maxOutput: 100000 });
  try {
    const data = JSON.parse(result.stdout || '{}');
    const counts = data.metadata?.vulnerabilities || {};
    return {
      ok: true,
      total: Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0),
      counts,
    };
  } catch {
    return { ok: false, error: result.stderr || 'npm audit tidak mengembalikan JSON' };
  }
}

function fixWhitespace(files) {
  const changed = [];
  for (const item of files) {
    if (!TEXT_EXT.has(path.extname(item.file)) || item.size > 200 * 1024) continue;
    try {
      const text = fs.readFileSync(item.file, 'utf8');
      const next = text.replace(/[ \t]+$/gm, '');
      if (next !== text) {
        runner.snapshot([item.file], 'janitor: trim whitespace');
        fs.writeFileSync(item.file, next, 'utf8');
        changed.push(item.file);
      }
    } catch {}
  }
  return changed;
}

async function runJanitor(options = {}) {
  const started = Date.now();
  const cwd = path.resolve(options.cwd || store.ROOT);
  const config = { ...store.getConfig().janitor, ...(options.config || {}) };
  const files = walk(cwd, { limit: config.maxFiles || 5000 });
  const large = files.filter((item) => item.size > Number(config.largeFileMb || 5) * 1024 * 1024);
  const secrets = secretFindings(files);
  const todos = todoFindings(files);
  const branches = await staleBranches(cwd);
  const vulnerabilities = options.audit === false || config.audit === false ? null : await audit(cwd);
  const actions = [];
  if (config.autoFix) {
    const fixed = fixWhitespace(files);
    if (fixed.length) actions.push(`trim whitespace: ${fixed.length} file`);
  }
  const issues = [];
  if (large.length) issues.push(`${large.length} file besar`);
  if (secrets.length) issues.push(`${secrets.length} indikasi secret`);
  if (branches.length) issues.push(`${branches.length} branch stale`);
  if (vulnerabilities?.total) issues.push(`${vulnerabilities.total} vulnerability`);
  const status = issues.length ? 'failed' : 'success';
  return reports.make({
    feature: 'janitor',
    status,
    summary: issues.length ? issues.join(' · ') : `Workspace bersih (${files.length} file dipindai).`,
    detail: [
      large.length ? `File besar:\n${large.slice(0, 10).map((item) => `- ${path.relative(cwd, item.file)} (${(item.size / 1024 / 1024).toFixed(1)} MB)`).join('\n')}` : '',
      secrets.length ? `Indikasi secret:\n${secrets.slice(0, 10).map((item) => `- ${path.relative(cwd, item.file)} [${item.kind}]`).join('\n')}` : '',
      branches.length ? `Branch stale: ${branches.join(', ')}` : '',
      todos.length ? `TODO/FIXME teratas:\n${todos.slice(0, 5).map((item) => `- ${path.relative(cwd, item.file)} (${item.count})`).join('\n')}` : '',
      vulnerabilities?.ok ? `Audit: ${JSON.stringify(vulnerabilities.counts)}` : vulnerabilities ? `Audit error: ${vulnerabilities.error}` : '',
    ].filter(Boolean).join('\n\n'),
    actions,
    files: [...large, ...secrets].map((item) => path.relative(cwd, item.file)),
    durationMs: Date.now() - started,
    risk: 'low',
    notify: issues.length > 0 || actions.length > 0,
  });
}

module.exports = { runJanitor, walk, secretFindings, todoFindings, staleBranches, audit, fixWhitespace };
