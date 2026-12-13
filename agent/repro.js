'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sandbox = require('./sandbox');

const failures = new Map();

function enabled() {
  return process.env.EXELYN_REPRO !== '0';
}

function slug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'failure';
}

function looksLikeFailure(text) {
  return /\b(?:error|exception|traceback|failed|failure|assert|panic|segmentation|exit code [1-9])\b/i.test(String(text || ''));
}

async function capture(options = {}) {
  const command = String(options.command || '').trim();
  if (!command) throw new Error('A command is required.');
  const cwd = path.resolve(options.cwd || options.workspace || process.cwd());
  const result = await sandbox.run(command, {
    cwd,
    timeout: Math.max(1000, Number(options.timeout) || 120000),
    env: options.env || {},
    fullAccess: options.fullAccess === true,
  });
  const bundle = {
    id: `repro-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    command,
    cwd,
    code: result.code,
    killed: result.killed,
    stdout: String(result.stdout || '').slice(-12000),
    stderr: String(result.stderr || '').slice(-12000),
    failed: result.code !== 0 || result.killed,
    files: options.files || [],
  };
  failures.set(bundle.id, bundle);
  return bundle;
}

function testSource(bundle, label = '') {
  const name = label || `${bundle.command.slice(0, 80)} exits 0`;
  return `'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

test(${JSON.stringify(`regression: ${name}`)}, () => {
  const result = spawnSync(process.env.SHELL || '/bin/bash', ['-lc', ${JSON.stringify(bundle.command)}], {
    cwd: __dirname + '/..',
    encoding: 'utf8',
    timeout: ${Math.max(1000, Number(bundle.timeout) || 120000)},
  });
  assert.equal(result.status, 0, [result.stdout, result.stderr].filter(Boolean).join('\\n'));
});
`;
}

function forge(bundle, options = {}) {
  if (!bundle || !bundle.command) throw new Error('A reproduction bundle is required.');
  const cwd = path.resolve(options.cwd || bundle.cwd || process.cwd());
  const relative = options.testPath || path.join('test', `regression-${slug(bundle.command)}-${bundle.id.slice(-6)}.test.js`);
  const file = path.resolve(cwd, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const content = testSource(bundle, options.label);
  fs.writeFileSync(file, content, 'utf8');
  return { ok: true, file, relative, content, bundle };
}

async function runTest(file, options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const result = await sandbox.run(`node --test ${JSON.stringify(path.resolve(cwd, file))}`, {
    cwd,
    timeout: Math.max(1000, Number(options.timeout) || 120000),
    fullAccess: options.fullAccess === true,
  });
  return {
    ok: result.code === 0,
    code: result.code,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

async function compile(options = {}) {
  const bundle = await capture(options);
  const forged = forge(bundle, options);
  const verification = await runTest(forged.relative, options);
  return {
    ok: Boolean(bundle.failed && !verification.ok),
    bundle,
    test: { file: forged.file, relative: forged.relative },
    verification,
    message: bundle.failed
      ? (verification.ok ? 'The generated test passed unexpectedly; the reproduction is not causal.' : 'The generated regression test fails on the reproduced bug.')
      : 'The command passed; no failing reproduction was produced.',
  };
}

function observeFailure(tool, args, result, ctx = {}) {
  if (!enabled()) return null;
  if (!/^(run_command|run_script|shell_session)$/.test(String(tool || ''))) return null;
  const text = String(result || '');
  if (!looksLikeFailure(text)) return null;
  const bundle = {
    id: `repro-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    command: String(args?.command || args?.cmd || args?.script || ''),
    cwd: ctx.workspace || process.cwd(),
    code: 1,
    stdout: '',
    stderr: text.slice(-12000),
    failed: true,
    observed: true,
  };
  if (!bundle.command) return null;
  failures.set(bundle.id, bundle);
  return bundle;
}

function list(limit = 20) {
  return [...failures.values()].slice(-limit);
}

function get(id) {
  return failures.get(String(id || '')) || null;
}

module.exports = { enabled, capture, forge, runTest, compile, observeFailure, list, get, looksLikeFailure, testSource };
