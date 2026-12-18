'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const STATE_DIR = process.env.EXELYN_IMPACT_DIR ? path.resolve(process.env.EXELYN_IMPACT_DIR) : path.join(ROOT, 'memory', 'impact');
const STATE = path.join(STATE_DIR, 'last.json');
const SKIP = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'coverage', '.exelyn', 'memory', 'logs', 'backups']);
const CODE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|rb|php)$/i;
const TEST = /(?:^|[/\\])(?:test|tests|__tests__|spec)(?:[/\\]|$)|\.(?:test|spec)\.[^.]+$|_test\.(?:py|go|rs)$/i;

function ensure() { fs.mkdirSync(STATE_DIR, { recursive: true }); }

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
}

function normalize(file) {
  return String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function relativeToRoot(root, file) {
  const value = normalize(file);
  if (!value) return '';
  const absolute = path.isAbsolute(value) ? value : path.resolve(root, value);
  const relative = normalize(path.relative(root, absolute));
  if (!relative || relative === '..' || relative.startsWith('../')) return '';
  return relative;
}

function changedFiles(ctx = {}) {
  const cwd = path.resolve(ctx.workspace || process.cwd());
  if (Array.isArray(ctx.changedFiles)) {
    return Array.from(new Set(ctx.changedFiles.map((file) => relativeToRoot(cwd, file)).filter(Boolean)));
  }
  const output = git(cwd, ['status', '--porcelain=v1', '--untracked-files=all']);
  const files = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const target = raw.includes(' -> ') ? raw.split(' -> ').pop() : raw;
    const value = normalize(target.replace(/^"|"$/g, ''));
    if (value && CODE.test(value)) files.push(value);
  }
  return Array.from(new Set(files));
}

function walk(dir, depth, visit) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.github') continue;
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, depth - 1, visit);
    else if (entry.isFile()) visit(full);
  }
}

function allTests(root) {
  const tests = [];
  walk(root, 6, (file) => {
    if (TEST.test(file) && CODE.test(file)) tests.push(normalize(path.relative(root, file)));
  });
  return tests;
}

function importsOf(file, root) {
  try {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const found = [];
    const regex = /(?:require\s*\(\s*|from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
    let match;
    while ((match = regex.exec(text))) found.push(match[1]);
    return found;
  } catch {
    return [];
  }
}

function related(changed, tests, root) {
  const selected = new Set();
  const stems = changed.map((file) => normalize(file).replace(/\.[^.]+$/, ''));
  const bases = changed.map((file) => path.basename(file, path.extname(file)));
  for (const test of tests) {
    const base = path.basename(test, path.extname(test)).replace(/\.(?:test|spec)$/i, '').replace(/_test$/i, '');
    if (bases.includes(base) || stems.some((stem) => stem.endsWith(`/${base}`))) {
      selected.add(test);
      continue;
    }
    const imports = importsOf(test, root).map((item) => {
      const local = item.startsWith('.') ? normalize(path.relative(root, path.resolve(root, path.dirname(test), item))) : normalize(item);
      return local.replace(/\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|rb|php)$/i, '');
    });
    if (imports.some((item) => stems.some((stem) => item === stem || item.endsWith(`/${stem}`) || stem.endsWith(`/${item}`)))) {
      selected.add(test);
    }
  }
  return [...selected].sort();
}

function transitive(changed, tests, root) {
  const selected = new Set(related(changed, tests, root));
  let queue = changed.slice();
  const seen = new Set(queue);
  for (let depth = 0; depth < 3 && queue.length; depth += 1) {
    const next = [];
    for (const file of queue) {
      let dependents = [];
      try { dependents = require('./repo_map').impact(file, { workspace: root }, 80).dependents || []; } catch {}
      for (const dep of dependents) {
        if (seen.has(dep)) continue;
        seen.add(dep);
        next.push(dep);
      }
    }
    for (const test of related(next, tests, root)) selected.add(test);
    queue = next;
  }
  return [...selected].sort();
}

function packageInfo(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return null; }
}

function quote(file) {
  return /^[A-Za-z0-9_./@+-]+$/.test(file) ? file : `'${file.replace(/'/g, `'\\''`)}'`;
}

function commandFor(tests, root) {
  if (process.env.EXELYN_IMPACT_TEST_COMMAND) {
    return process.env.EXELYN_IMPACT_TEST_COMMAND.replace(/\{files\}/g, tests.map(quote).join(' '));
  }
  if (!tests.length) return '';
  const pkg = packageInfo(root);
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const files = tests.map(quote).join(' ');
  if (tests.every((file) => /\.(?:py)$/i.test(file))) return `pytest ${files}`;
  if (tests.every((file) => /\.go$/i.test(file))) {
    const dirs = [...new Set(tests.map((file) => `./${path.dirname(file)}`))];
    return `go test ${dirs.join(' ')}`;
  }
  if (tests.every((file) => /\.rs$/i.test(file))) return 'cargo test';
  if (tests.some((file) => /\.(?:ts|tsx|jsx)$/i.test(file))) {
    if (deps.vitest) return `npx vitest run ${files}`;
    if (deps.jest) return `npx jest --runTestsByPath ${files}`;
  }
  if (tests.every((file) => /\.(?:js|mjs|cjs)$/i.test(file))) {
    if (pkg?.scripts?.test && /node\s+--test/.test(pkg.scripts.test)) return `node --test ${files}`;
    if (deps.vitest) return `npx vitest run ${files}`;
    if (deps.jest) return `npx jest --runTestsByPath ${files}`;
    return `node --test ${files}`;
  }
  return pkg?.scripts?.test ? `${pkg.scripts.test} ${files}` : '';
}

function fallbackCommand(root) {
  if (process.env.EXELYN_IMPACT_TEST_COMMAND) return process.env.EXELYN_IMPACT_TEST_COMMAND.replace(/\{files\}/g, '');
  return packageInfo(root)?.scripts?.test || '';
}

function plan(ctx = {}) {
  const root = path.resolve(ctx.workspace || process.cwd());
  const changed = changedFiles({ ...ctx, workspace: root });
  if (!changed.length) return { ok: true, root, changed, tests: [], command: '', reason: 'No file changed.' };
  const tests = allTests(root);
  const selected = transitive(changed, tests, root);
  const command = selected.length ? commandFor(selected, root) : fallbackCommand(root);
  return {
    ok: true,
    root,
    changed,
    tests: selected,
    command,
    reason: selected.length ? `${selected.length} test terkait ${changed.length} file berubah.` : 'No test terkait; run suite full.',
    fallback: !selected.length,
  };
}

function run(ctx = {}) {
  const info = plan(ctx);
  if (!info.ok) return info;
  if (!info.command) {
    const result = { ...info, ok: true, skipped: true, pass: true, output: info.reason, durationMs: 0, at: new Date().toISOString() };
    save(result);
    return result;
  }
  const started = Date.now();
  const timeout = Math.max(1000, Number(ctx.timeout) || Number(process.env.EXELYN_IMPACT_TIMEOUT_MS) || 300000);
  const child = spawnSync(info.command, {
    shell: true,
    cwd: info.root,
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...(ctx.env || {}) },
  });
  const output = [child.stdout, child.stderr].filter(Boolean).join('\n').trim();
  const result = {
    ...info,
    ok: child.status === 0,
    pass: child.status === 0,
    code: child.status,
    signal: child.signal || null,
    timedOut: Boolean(child.error && child.error.code === 'ETIMEDOUT'),
    output: output.slice(-12000),
    durationMs: Date.now() - started,
    at: new Date().toISOString(),
  };
  save(result);
  return result;
}

function runCommandAsync(command, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.env.SHELL || '/bin/bash', ['-lc', command], {
      cwd: options.cwd || process.cwd(),
      env: { ...process.env, ...(options.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const append = (current, chunk) => (current.length < 16000 ? current + chunk.toString() : current);
    const killTree = (signal) => {
      if (!child.pid) return;
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 1500).unref();
    }, Math.max(1000, Number(options.timeout) || 300000));
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ status: null, signal: null, stdout, stderr, error, timedOut });
    });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, timedOut });
    });
  });
}

async function runAsync(ctx = {}) {
  const info = plan(ctx);
  if (!info.ok) return info;
  if (!info.command) {
    const result = { ...info, ok: true, skipped: true, pass: true, output: info.reason, durationMs: 0, at: new Date().toISOString() };
    save(result);
    return result;
  }
  const started = Date.now();
  const child = await runCommandAsync(info.command, {
    cwd: info.root,
    timeout: Math.max(1000, Number(ctx.timeout) || Number(process.env.EXELYN_IMPACT_TIMEOUT_MS) || 300000),
    env: ctx.env || {},
  });
  const output = [child.stdout, child.stderr].filter(Boolean).join('\n').trim();
  const result = {
    ...info,
    ok: child.status === 0,
    pass: child.status === 0,
    code: child.status,
    signal: child.signal || null,
    timedOut: Boolean(child.timedOut),
    output: output.slice(-12000),
    durationMs: Date.now() - started,
    at: new Date().toISOString(),
  };
  save(result);
  return result;
}

function save(result) {
  ensure();
  fs.writeFileSync(STATE, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}

function last() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; }
}

function format(result) {
  if (!result) return 'No impact test. Run /tests run.';
  const lines = [
    `Impact tests: ${result.pass ? 'PASS' : 'FAIL'}${result.skipped ? ' (skip)' : ''}`,
    `changed: ${(result.changed || []).join(', ') || '-'}`,
    `tests: ${(result.tests || []).join(', ') || '-'}`,
    `command: ${result.command || '-'}`,
    `duration: ${result.durationMs || 0}ms`,
  ];
  if (result.output) lines.push('', result.output.slice(0, 6000));
  return lines.join('\n');
}

module.exports = { STATE, changedFiles, allTests, related, transitive, plan, run, runAsync, last, format, commandFor };
