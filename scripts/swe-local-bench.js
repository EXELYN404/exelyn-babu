#!/usr/bin/env node
'use strict';

process.env.DOTENV_CONFIG_QUIET = 'true';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const loop = require('../agent/modern_loop');
const bestOfN = require('../agent/best_of_n');

const CASES_DIR = path.join(__dirname, '..', 'benchmarks', 'swe-local', 'cases');

function arg(name, fallback = '') {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (process.argv[index + 1] || '');
}

function flag(name) {
  return process.argv.includes(`--${name}`);
}

function cases() {
  return fs.readdirSync(CASES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(CASES_DIR, name, 'task.md')))
    .sort();
}

function copyRepo(source, target) {
  fs.cpSync(source, target, { recursive: true });
}

async function runCase(name, options) {
  const base = path.join(CASES_DIR, name);
  const task = fs.readFileSync(path.join(base, 'task.md'), 'utf8').trim();
  const verifyFile = path.join(base, 'verify.js');
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), `exelyn-swe-${name}-`));
  const events = [];
  const started = Date.now();
  let result;
  let error;
  try {
    copyRepo(path.join(base, 'repo'), workspace);
    const ctx = {
      workspace,
      autoApprove: true,
      fullAccess: true,
      maxSteps: options.maxSteps,
      judge: options.judge,
      autoSkills: false,
      onEvent: (event) => events.push({ type: event.type, tool: event.tool, ok: event.ok }),
    };
    if (options.bestOfN > 1) {
      result = await bestOfN.run(task, {
        ...ctx,
        bestOfNAttempts: options.bestOfN,
        bestOfNEvaluate: async (candidate) => {
          const target = path.join(candidate, '.exelyn-verify.js');
          fs.copyFileSync(verifyFile, target);
          const check = spawnSync(process.execPath, [target], {
            cwd: candidate,
            encoding: 'utf8',
            timeout: options.verifyTimeout,
            env: { ...process.env },
          });
          return {
            ok: check.status === 0,
            code: check.status,
            output: String([check.stdout, check.stderr].filter(Boolean).join('\n')).trim().slice(-3000),
          };
        },
      }, loop.run);
    } else {
      result = await loop.run(task, ctx);
    }
    const verifyTarget = path.join(workspace, '.exelyn-verify.js');
    fs.copyFileSync(verifyFile, verifyTarget);
    const verify = spawnSync(process.execPath, [verifyTarget], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: options.verifyTimeout,
      env: { ...process.env },
    });
    const verifyOk = verify.status === 0;
    return {
      id: name,
      pass: verifyOk,
      agentSuccess: result?.success === true,
      blocked: Boolean(result?.blocked),
      durationMs: Date.now() - started,
      steps: result?.steps?.length || 0,
      tools: [...new Set(events.filter((event) => event.tool).map((event) => event.tool))],
      verify: {
        status: verify.status,
        output: String([verify.stdout, verify.stderr].filter(Boolean).join('\n')).trim().slice(-3000),
      },
      output: String(result?.output || '').slice(-2000),
      error: result?.error || '',
      bestOfN: result?.bestOfN || null,
      workspace: options.keep ? workspace : undefined,
    };
  } catch (err) {
    error = err.message;
    return { id: name, pass: false, agentSuccess: false, durationMs: Date.now() - started, error };
  } finally {
    if (!options.keep) {
      try { fs.rmSync(workspace, { recursive: true, force: true }); } catch {}
    }
  }
}

async function main() {
  if (flag('list')) {
    console.log(cases().join('\n'));
    return;
  }
  const provider = arg('provider');
  const model = arg('model');
  if (provider) process.env.AI_PROVIDER = provider;
  if (model) process.env.EXELYN_MODEL = model;
  const selected = arg('case');
  const names = selected ? [selected] : cases();
  const options = {
    maxSteps: Math.max(4, Number(arg('max-steps', '18')) || 18),
    judge: flag('judge'),
    verifyTimeout: Math.max(10000, Number(arg('verify-timeout', '30000')) || 30000),
    keep: flag('keep'),
    bestOfN: Math.max(1, Math.min(4, Number(arg('best-of-n', '1')) || 1)),
  };
  const results = [];
  for (const name of names) {
    process.stderr.write(`[swe-local] ${name} ... `);
    const result = await runCase(name, options);
    process.stderr.write(`${result.pass ? 'PASS' : 'FAIL'} (${Math.round(result.durationMs / 1000)}s)\n`);
    results.push(result);
  }
  const passed = results.filter((item) => item.pass).length;
  const report = {
    at: new Date().toISOString(),
    provider: process.env.AI_PROVIDER || '',
    model: process.env.EXELYN_MODEL || '',
    total: results.length,
    passed,
    ok: passed === results.length,
    results,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
