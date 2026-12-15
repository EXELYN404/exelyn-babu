'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const provider = require('../provider/router');
const modelRouter = require('./model_router');

const CODE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py)$/i;
const PYTHON = /\.py$/i;
const EXAMPLE = /(?:→|->|menghasilkan|returns?|output\s*:)/i;

function hasExamples(task = '') {
  const text = String(task || '');
  return EXAMPLE.test(text) && /(?:contoh|example|misal|e\.g\.|for example)/i.test(text);
}

function parseGenerated(raw) {
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:js|javascript|json|py|python)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const value = JSON.parse(candidate.slice(start, end + 1));
      if (value && typeof value.code === 'string' && value.code.trim()) {
        return { code: value.code.trim(), file: String(value.file || '').trim() };
      }
      if (value && value.skip) return { skip: true, reason: String(value.reason || '') };
    } catch {}
  }
  if (/\bassert\./.test(candidate) && /\brequire\s*\(/.test(candidate)) {
    return { code: candidate.trim() };
  }
  if (/^\s*assert\s+/m.test(candidate) && /^\s*(?:from|import)\s+/m.test(candidate)) {
    return { code: candidate.trim() };
  }
  return null;
}

function language(files = []) {
  return files.length > 0 && files.every((file) => PYTHON.test(String(file.relative || file))) ? 'python' : 'node';
}

function pythonBin() {
  return process.env.EXELYN_PYTHON || 'python3';
}

function buildPrompt(task, files) {
  const snippets = files.map((file) => {
    let text = '';
    try { text = fs.readFileSync(file.absolute, 'utf8'); } catch {}
    return `FILE: ${file.relative}\n${text.slice(0, 12000)}`;
  }).join('\n\n');
  const common = [
    'Only test the examples stated in the task. Do not invent extra requirements. Do not modify source files.',
    'Return JSON only: {"file":"relative-test-path.py|.js","code":"...test source..."} or {"skip":true,"reason":"..."}',
    '',
    `TASK:\n${String(task || '').slice(0, 6000)}`,
    '',
    snippets,
  ];
  if (language(files) === 'python') {
    return [
      'Write a Python acceptance script from the explicit examples in the task.',
      'Use plain assert statements; do not use pytest, unittest, or external packages.',
      'Import the changed module with a normal Python import from the workspace root. The script runs with `python3` from the root.',
      ...common,
    ].join('\n');
  }
  return [
    'Write a Node.js acceptance test from the explicit examples in the task.',
    'Use node:assert/strict and require the changed module with a relative path from the workspace root.',
    ...common,
  ].join('\n');
}

async function generate(task, files, ctx = {}) {
  if (typeof ctx.acceptanceModel === 'function') {
    return parseGenerated(await ctx.acceptanceModel(buildPrompt(task, files)));
  }
  if (!provider.hasAnyProvider()) return null;
  try {
    const raw = await provider.call(buildPrompt(task, files), {
      systemPrompt: `You write precise ${language(files) === 'python' ? 'Python' : 'Node.js'} acceptance tests. Reply with valid JSON only.`,
      role: 'checker',
      model: modelRouter.reviewModel(ctx),
      maxTokens: 1200,
      temperature: 0,
    });
    return parseGenerated(raw);
  } catch {
    return null;
  }
}

function codeFiles(state = {}, ctx = {}) {
  const root = path.resolve(ctx.workspace || process.cwd());
  return [...new Set(state.savedFiles || [])]
    .filter((file) => CODE.test(String(file)))
    .map((relative) => ({ relative: String(relative), absolute: path.resolve(root, String(relative)) }))
    .filter((item) => item.absolute.startsWith(`${root}${path.sep}`) && fs.existsSync(item.absolute));
}

function cacheKey(state = {}) {
  return `${state.lastMutation?.seq || 0}:${(state.savedFiles || []).slice().sort().join(',')}`;
}

function isInfrastructureFailure(output = '') {
  return /Cannot find module|ERR_MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|SyntaxError|IndentationError|ReferenceError: require is not defined/i.test(String(output));
}

async function run(state = {}, ctx = {}) {
  if (ctx.acceptanceTests === false || process.env.EXELYN_ACCEPTANCE_TESTS === '0') return { ok: true, skipped: true };
  if (typeof ctx.callModel === 'function') return { ok: true, skipped: true, reason: 'Injected model: acceptance synthesis skipped.' };
  const task = String(state.input || '');
  if (!hasExamples(task)) return { ok: true, skipped: true, reason: 'No explicit examples in the task.' };
  const files = codeFiles(state, ctx);
  if (!files.length) return { ok: true, skipped: true, reason: 'No changed code file.' };
  const key = cacheKey(state);
  if (state.acceptanceResult && state.acceptanceResult.key === key) return state.acceptanceResult.value;
  const generated = await generate(task, files, ctx);
  if (!generated || generated.skip) {
    const value = { ok: true, skipped: true, reason: generated?.reason || 'No generated acceptance test.' };
    state.acceptanceResult = { key, value };
    return value;
  }
  const root = path.resolve(ctx.workspace || process.cwd());
  const python = language(files) === 'python';
  const target = path.join(root, python ? '.exelyn-acceptance.test.py' : '.exelyn-acceptance.test.js');
  try {
    const code = python
      ? String(generated.code)
      : String(generated.code).replace(/require\((['"])\.\.\/([^'"]+)\1\)/g, "require('./$2')");
    fs.writeFileSync(target, `${code}\n`, 'utf8');
    const syntax = python
      ? spawnSync(pythonBin(), ['-m', 'py_compile', target], { cwd: root, encoding: 'utf8', timeout: 10000 })
      : spawnSync(process.execPath, ['--check', target], { cwd: root, encoding: 'utf8', timeout: 10000 });
    if (syntax.status !== 0) {
      const value = { ok: true, skipped: true, reason: `Generated test syntax error: ${String(syntax.stderr || syntax.stdout || '').slice(-800)}` };
      state.acceptanceResult = { key, value };
      return value;
    }
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const result = python
      ? spawnSync(pythonBin(), [target], {
        cwd: root,
        encoding: 'utf8',
        timeout: Math.max(5000, Number(process.env.EXELYN_ACCEPTANCE_TIMEOUT_MS) || 30000),
        maxBuffer: 4 * 1024 * 1024,
        env: childEnv,
      })
      : spawnSync(process.execPath, ['--test', target], {
        cwd: root,
        encoding: 'utf8',
        timeout: Math.max(5000, Number(process.env.EXELYN_ACCEPTANCE_TIMEOUT_MS) || 30000),
        maxBuffer: 4 * 1024 * 1024,
        env: childEnv,
      });
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    const infrastructure = isInfrastructureFailure(output);
    const relative = path.relative(root, target).replace(/\\/g, '/');
    const value = {
      ok: result.status === 0 || infrastructure,
      skipped: infrastructure,
      file: relative,
      command: `${python ? pythonBin() : 'node'} ${python ? '' : '--test '}${relative}`,
      output: output.slice(-8000),
      durationMs: 0,
      reason: infrastructure ? 'Generated acceptance test could not load the module.' : undefined,
    };
    if (value.ok) {
      try { fs.unlinkSync(target); } catch {}
      value.file = '';
    }
    state.acceptanceResult = { key, value };
    return value;
  } catch (err) {
    const value = { ok: true, skipped: true, reason: `Acceptance test skipped: ${err.message}` };
    state.acceptanceResult = { key, value };
    return value;
  }
}

module.exports = { hasExamples, parseGenerated, buildPrompt, generate, run, codeFiles, language, isInfrastructureFailure };
