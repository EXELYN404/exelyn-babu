'use strict';

const fs = require('fs');
const path = require('path');
const trace = require('./trace');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_EVALS_DIR ? path.resolve(process.env.EXELYN_EVALS_DIR) : path.join(ROOT, 'memory', 'evals');

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function fromTrace(traceId, options = {}) {
  const events = trace.read(traceId, 20000);
  if (!events.length) return { ok: false, error: `Trace tidak ditemukan: ${traceId}` };
  const start = events.find((event) => event.type === 'start') || {};
  const final = events.slice().reverse().find((event) => event.type === 'final') || {};
  const tools = Array.from(new Set(events
    .filter((event) => event.type === 'tool_start' || event.type === 'tool')
    .map((event) => event.tool)
    .filter(Boolean)));
  const testCase = {
    id: options.id || traceId,
    traceId,
    input: start.input || options.input || '',
    output: final.output || '',
    success: final.ok !== false,
    tools,
    expectedTools: tools,
    createdAt: new Date().toISOString(),
    source: 'trace',
  };
  ensure();
  fs.writeFileSync(path.join(DIR, `${testCase.id}.json`), JSON.stringify(testCase, null, 2));
  return { ok: true, case: testCase };
}

function list() {
  ensure();
  return fs.readdirSync(DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      try { return JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')); }
      catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function load(id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}

async function run(id, options = {}) {
  const testCase = typeof id === 'string' ? load(id) : id;
  if (!testCase) return { ok: false, error: `Eval tidak ditemukan: ${id}` };
  const runner = options.runner || ((input, ctx) => require('../orchestrator').run(input, ctx));
  const startedAt = Date.now();
  let result;
  try {
    result = await runner(testCase.input, {
      stream: false,
      autoApprove: true,
      approvalMode: 'auto',
      ...(options.ctx || {}),
    });
  } catch (err) {
    result = { success: false, error: err.message, output: '' };
  }
  const tools = Array.from(new Set((result?.steps || [])
    .map((step) => step.tool || step.name)
    .filter(Boolean)));
  const expected = testCase.expectedTools || testCase.tools || [];
  const missing = expected.filter((tool) => !tools.includes(tool));
  const successMatch = Boolean(result?.success) === Boolean(testCase.success);
  const pass = successMatch && missing.length === 0;
  return {
    ok: true,
    pass,
    id: testCase.id,
    successMatch,
    expectedTools: expected,
    tools,
    missing,
    durationMs: Date.now() - startedAt,
    output: result?.output || '',
    error: result?.error || null,
  };
}

function format(result) {
  if (!result.ok) return result.error;
  return [
    `eval ${result.id}: ${result.pass ? 'PASS' : 'FAIL'}`,
    `success match: ${result.successMatch ? 'yes' : 'no'} · tools: ${result.tools.length}/${result.expectedTools.length} · ${result.durationMs}ms`,
    result.missing.length ? `missing tools: ${result.missing.join(', ')}` : '',
    result.error ? `error: ${result.error}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { DIR, fromTrace, list, load, run, format };
