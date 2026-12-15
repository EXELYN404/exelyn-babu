'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sandbox = require('./sandbox');

const EXCLUDED = new Set(['.git', 'node_modules', '.exelyn', 'output', 'logs']);
const EXCLUDED_FILE = /^\.exelyn-(?:acceptance|contract)\.test\.(?:js|py)$|^\.env$/;

function attempts(ctx = {}) {
  return Math.max(1, Math.min(4, Number(ctx.bestOfNAttempts) || Number(process.env.EXELYN_BEST_OF_N) || 1));
}

function verifyCommand(ctx = {}) {
  return String(ctx.bestOfNVerify || process.env.EXELYN_VERIFY_COMMAND || ctx.verifyCommand || '').trim();
}

function detectVerifyCommand(root) {
  const packageFile = path.join(root, 'package.json');
  if (fs.existsSync(packageFile)) {
    try {
      const scripts = JSON.parse(fs.readFileSync(packageFile, 'utf8')).scripts || {};
      if (scripts.test && !/no test specified/i.test(scripts.test)) return 'npm test';
    } catch {}
  }
  if (fs.existsSync(path.join(root, 'pytest.ini'))) return 'pytest -q';
  if (fs.existsSync(path.join(root, 'pyproject.toml'))) {
    try {
      if (/\[tool\.pytest/.test(fs.readFileSync(path.join(root, 'pyproject.toml'), 'utf8'))) return 'pytest -q';
    } catch {}
  }
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo test';
  if (fs.existsSync(path.join(root, 'go.mod'))) return 'go test ./...';
  if (fs.existsSync(path.join(root, 'Makefile'))) {
    try {
      if (/^test:/m.test(fs.readFileSync(path.join(root, 'Makefile'), 'utf8'))) return 'make test';
    } catch {}
  }
  return '';
}

function copyWorkspace(root) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-best-'));
  fs.cpSync(root, temp, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(root, source);
      if (!relative) return true;
      return !EXCLUDED.has(relative.split(path.sep)[0]);
    },
  });
  const modules = path.join(root, 'node_modules');
  if (fs.existsSync(modules)) {
    try { fs.symlinkSync(modules, path.join(temp, 'node_modules'), 'dir'); } catch {}
  }
  return temp;
}


function fileHash(file) {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return '';
  }
}

function changedFiles(root, source) {
  const changed = [];
  const walk = (directory, relative = '') => {
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const next = relative ? path.join(relative, entry.name) : entry.name;
      if (EXCLUDED.has(next.split(path.sep)[0]) || EXCLUDED_FILE.test(entry.name)) continue;
      const from = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(from, next);
        continue;
      }
      if (!entry.isFile()) continue;
      const to = path.join(root, next);
      if (!fs.existsSync(to) || fileHash(from) !== fileHash(to)) changed.push(next);
    }
  };
  walk(source);
  return changed;
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function applyFiles(root, source, files) {
  const copied = [];
  for (const file of [...new Set(files || [])]) {
    const relative = String(file || '').replace(/\\/g, '/');
    if (!relative || relative.startsWith('/') || relative.includes('\0')) continue;
    const from = path.resolve(source, relative);
    const to = path.resolve(root, relative);
    if (!inside(source, from) || !inside(root, to) || !fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    copied.push(relative);
  }
  return copied;
}

async function evaluate(workspace, command, ctx) {
  const result = await sandbox.run(command, {
    cwd: workspace,
    timeout: Math.max(5000, Number(ctx.bestOfNTimeoutMs) || 120000),
    fullAccess: true,
  });
  return {
    ok: result.code === 0,
    code: result.code,
    output: [result.stdout, result.stderr].filter(Boolean).join('\n').trim().slice(-4000),
  };
}

async function run(input, ctx = {}, runOne) {
  const count = attempts(ctx);
  const root = path.resolve(ctx.workspace || process.cwd());
  const command = verifyCommand(ctx) || detectVerifyCommand(root);
  const customEvaluate = typeof ctx.bestOfNEvaluate === 'function';
  if (count <= 1 || (!command && !customEvaluate) || typeof runOne !== 'function') return runOne(input, ctx);
  const candidates = [];
  const eager = String(process.env.EXELYN_BEST_OF_N_EAGER || '1') !== '0';
  const started = Date.now();
  try {
    for (let index = 0; index < count; index += 1) {
      const workspace = copyWorkspace(root);
      const begin = Date.now();
      let result = null;
      let error = '';
      let check = { ok: false, code: null, output: '' };
      try {
        result = await runOne(input, {
          ...ctx,
          workspace,
          isSubagent: true,
          bestOfN: 1,
          _bestOfN: true,
          onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, bestOfN: index + 1 }),
        });
        check = customEvaluate ? await ctx.bestOfNEvaluate(workspace, result) : await evaluate(workspace, command, ctx);
      } catch (err) {
        error = err.message;
      }
      candidates.push({
        index,
        workspace,
        result,
        error,
        check,
        durationMs: Date.now() - begin,
        score: (check.ok ? 100 : 0) + (result?.success ? 10 : 0) + Math.min(9, (result?.savedFiles || []).length),
      });
      if (eager && check.ok) break;
    }
    candidates.sort((a, b) => b.score - a.score || a.durationMs - b.durationMs);
    const winner = candidates[0];
    const changed = winner.result ? changedFiles(root, winner.workspace) : [];
    const copied = winner.result ? applyFiles(root, winner.workspace, [...(winner.result.savedFiles || []), ...(winner.result.createdFiles || []), ...changed]) : [];
    return {
      ...(winner.result || { success: false, output: winner.error || 'best-of-n produced no result.', steps: [] }),
      bestOfN: {
        attempts: candidates.length,
        configuredAttempts: count,
        chosen: winner.index + 1,
        durationMs: Date.now() - started,
        appliedFiles: copied,
        candidates: candidates.map((item) => ({
          attempt: item.index + 1,
          score: item.score,
          verified: item.check.ok,
          success: Boolean(item.result?.success),
          error: item.error || undefined,
        })),
      },
    };
  } finally {
    for (const item of candidates) {
      try { fs.rmSync(item.workspace, { recursive: true, force: true }); } catch {}
    }
  }
}

module.exports = { run, attempts, verifyCommand, detectVerifyCommand, copyWorkspace, changedFiles, applyFiles, evaluate };
