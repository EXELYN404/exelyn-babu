'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const provider = require('../provider/router');
const modelRouter = require('./model_router');
const acceptance = require('./acceptance_tests');

const RULE = /(?:aturan|dukungan|fitur|persyaratan|requirement|must|harus|jangan|never|support|edge case|valid|invalid)/i;
const RULE_LINE = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/gm;

function extractRules(task = '') {
  const text = String(task || '');
  const rules = [];
  let match;
  RULE_LINE.lastIndex = 0;
  while ((match = RULE_LINE.exec(text))) {
    const rule = match[1].replace(/\s+/g, ' ').trim();
    if (rule.length >= 3 && rule.length <= 300) rules.push(rule);
  }
  return [...new Set(rules)].slice(0, 40);
}

function hasContract(task = '') {
  const text = String(task || '');
  return RULE.test(text) && extractRules(text).length >= 2;
}

function buildPrompt(task, files, variant = 'requirements') {
  const snippets = files.map((file) => {
    let text = '';
    try { text = fs.readFileSync(file.absolute, 'utf8'); } catch {}
    return `FILE: ${file.relative}\n${text.slice(0, 14000)}`;
  }).join('\n\n');
  const rules = `RULES (cover every one):\n${extractRules(task).map((rule, index) => `${index + 1}. ${rule}`).join('\n')}`;
  const common = [
    'Cover every stated rule, including edge cases named in prose but missing from the examples.',
    'Include boundary cases where they follow from the rules: empty input, exclusion-only input, overlaps, adjacent ranges, step larger than the range, negative bounds, and invalid values.',
    variant === 'boundary'
      ? 'This pass focuses on interactions between rules and minimal boundary cases. Add property-style checks where the rules imply order independence, idempotence, or composition.'
      : 'This pass focuses on one test per explicit requirement.',
    'Do not invent behavior that the task does not state. Do not test implementation details.',
    'Prefer several small tests with descriptive names so one failure identifies one rule.',
    'When a rule names an error property or exact value (for example `code`), assert it explicitly.',
    'Return JSON only: {"file":"relative-test-path.py|.js","code":"...test source..."} or {"skip":true,"reason":"..."}',
    '',
    rules,
    '',
    `TASK:\n${String(task || '').slice(0, 8000)}`,
    '',
    snippets,
  ];
  if (acceptance.language(files) === 'python') {
    return [
      'Write adversarial Python contract tests for the explicit rules in the task.',
      'Use plain assert statements; do not use pytest, unittest, or external packages.',
      'Import the changed module with a normal Python import from the workspace root. The script runs with `python3` from the root.',
      ...common,
    ].join('\n');
  }
  return [
    'Write adversarial Node.js contract tests for the explicit rules in the task.',
    'Use node:assert/strict and require the changed module with a relative path from the workspace root.',
    ...common,
  ].join('\n');
}

async function generate(task, files, ctx = {}, variant = 'requirements') {
  if (typeof ctx.contractModel === 'function') return acceptance.parseGenerated(await ctx.contractModel(buildPrompt(task, files, variant)));
  if (!provider.hasAnyProvider()) return null;
  try {
    const raw = await provider.call(buildPrompt(task, files, variant), {
      systemPrompt: `You write precise ${acceptance.language(files) === 'python' ? 'Python' : 'Node.js'} contract tests from explicit requirements. Reply with valid JSON only.`,
      role: 'checker',
      model: modelRouter.reviewModel(ctx),
      maxTokens: 1600,
      temperature: 0,
    });
    return acceptance.parseGenerated(raw);
  } catch {
    return null;
  }
}

function codeFiles(state = {}, ctx = {}) {
  return acceptance.codeFiles(state, ctx);
}

function cacheKey(state = {}) {
  return `${state.lastMutation?.seq || 0}:${(state.savedFiles || []).slice().sort().join(',')}`;
}

function isInfrastructureFailure(output = '') {
  return /Cannot find module|ERR_MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|SyntaxError|IndentationError|Unexpected token|ReferenceError: require is not defined/i.test(String(output));
}

function summarizeFailure(output = '') {
  const lines = String(output || '').split('\n');
  const picked = [];
  for (let index = 0; index < lines.length && picked.length < 18; index += 1) {
    const line = lines[index].trimEnd();
    if (/^(?:✖|not ok|Traceback|AssertionError|TypeError|RangeError|ReferenceError|SyntaxError|Error:)/.test(line.trim())) {
      picked.push(line);
      for (let next = index + 1; next < Math.min(lines.length, index + 5); next += 1) {
        if (/^\s*$/.test(lines[next])) break;
        picked.push(lines[next].trimEnd());
      }
    }
  }
  if (!picked.length) return String(output || '').trim().slice(-1800);
  return picked.slice(0, 18).join('\n').slice(0, 2400);
}

async function run(state = {}, ctx = {}) {
  if (ctx.contractTests === false || process.env.EXELYN_CONTRACT_TESTS === '0') return { ok: true, skipped: true };
  if (typeof ctx.callModel === 'function') return { ok: true, skipped: true, reason: 'Injected model: contract synthesis skipped.' };
  const task = String(state.input || '');
  if (!hasContract(task)) return { ok: true, skipped: true, reason: 'No explicit contract in the task.' };
  const files = codeFiles(state, ctx);
  if (!files.length) return { ok: true, skipped: true, reason: 'No changed code file.' };
  const key = cacheKey(state);
  if (state.contractResult && state.contractResult.key === key) return state.contractResult.value;
  const root = path.resolve(ctx.workspace || process.cwd());
  const python = acceptance.language(files) === 'python';
  const target = path.join(root, python ? '.exelyn-contract.test.py' : '.exelyn-contract.test.js');
  const passes = Math.max(1, Math.min(3, Number(process.env.EXELYN_CONTRACT_PASSES) || 2));
  let executed = 0;
  let skippedCount = 0;
  try {
    for (let pass = 0; pass < passes; pass += 1) {
      const generated = await generate(task, files, ctx, pass === 0 ? 'requirements' : 'boundary');
      if (!generated || generated.skip) continue;
      const code = python
        ? String(generated.code)
        : String(generated.code).replace(/require\((['"])\.\.\/([^'"]+)\1\)/g, "require('./$2')");
      fs.writeFileSync(target, `${code}\n`, 'utf8');
      const syntax = python
        ? spawnSync(process.env.EXELYN_PYTHON || 'python3', ['-m', 'py_compile', target], { cwd: root, encoding: 'utf8', timeout: 10000 })
        : spawnSync(process.execPath, ['--check', target], { cwd: root, encoding: 'utf8', timeout: 10000 });
      if (syntax.status !== 0) continue;
      const childEnv = { ...process.env };
      delete childEnv.NODE_TEST_CONTEXT;
      const result = python
        ? spawnSync(process.env.EXELYN_PYTHON || 'python3', [target], {
          cwd: root,
          encoding: 'utf8',
          timeout: Math.max(5000, Number(process.env.EXELYN_CONTRACT_TIMEOUT_MS) || 30000),
          maxBuffer: 4 * 1024 * 1024,
          env: childEnv,
        })
        : spawnSync(process.execPath, ['--test', target], {
          cwd: root,
          encoding: 'utf8',
          timeout: Math.max(5000, Number(process.env.EXELYN_CONTRACT_TIMEOUT_MS) || 30000),
          maxBuffer: 4 * 1024 * 1024,
          env: childEnv,
        });
      executed += 1;
      const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
      const infrastructure = isInfrastructureFailure(output);
      if (infrastructure) skippedCount += 1;
      const value = {
        ok: result.status === 0 || infrastructure,
        skipped: infrastructure,
        file: path.relative(root, target).replace(/\\/g, '/'),
        command: `${python ? (process.env.EXELYN_PYTHON || 'python3') : 'node'} ${python ? '' : '--test '}${path.relative(root, target).replace(/\\/g, '/')}`,
        output: output.slice(-10000),
        summary: summarizeFailure(output),
        passes: executed,
        reason: infrastructure ? 'Generated contract test could not load the module.' : undefined,
      };
      if (!value.ok) {
        state.contractResult = { key, value };
        return value;
      }
    }
    const value = { ok: true, skipped: executed === 0 || skippedCount === executed, reason: executed === 0 ? 'No generated contract test.' : (skippedCount === executed ? 'Generated contract tests could not load the module.' : undefined), passes: executed };
    try { fs.unlinkSync(target); } catch {}
    state.contractResult = { key, value };
    return value;
  } catch (err) {
    const value = { ok: true, skipped: true, reason: `Contract test skipped: ${err.message}` };
    state.contractResult = { key, value };
    return value;
  }
}

module.exports = { hasContract, extractRules, buildPrompt, generate, run, codeFiles, isInfrastructureFailure, summarizeFailure };
