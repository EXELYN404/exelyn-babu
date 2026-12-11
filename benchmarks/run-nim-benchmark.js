#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const FIXTURE = path.join(__dirname, 'fixtures', 'coding-task');
const SUITE = path.join(__dirname, 'nim-suite.json');

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  return process.argv[index + 1] || fallback;
}

function flag(name) { return process.argv.includes(name); }

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

function configure(provider, options) {
  process.env.AI_PROVIDER = provider;
  if (provider === 'nvidia') {
    if (options.baseUrl) process.env.NIM_BASE_URL = options.baseUrl;
    if (options.apiKey) process.env.NIM_API_KEY = options.apiKey;
    if (options.model) process.env.EXELYN_MODEL = options.model;
  } else if (provider === 'local') {
    if (options.baseUrl) process.env.EXELYN_LOCAL_BASE_URL = options.baseUrl;
    if (options.apiKey) process.env.EXELYN_LOCAL_API_KEY = options.apiKey;
    if (options.model) process.env.EXELYN_LLM_MODEL = options.model;
  } else if (options.model) {
    process.env.EXELYN_MODEL = options.model;
  }
}

async function runProvider(provider, options, suite) {
  configure(provider, options);
  const benchmark = require('../agent/benchmark');
  const results = [];
  const workspaces = [];
  const started = Date.now();
  try {
    for (const testCase of suite.cases) {
      const workspace = fs.mkdtempSync(path.join(os.tmpdir(), `exelyn-nim-${provider}-`));
      workspaces.push(workspace);
      copyDir(FIXTURE, workspace);
      const run = await benchmark.run({
        workspace,
        model: options.model || process.env.EXELYN_MODEL || '',
        cases: [testCase],
        ctx: { autoApprove: true, approvalMode: 'auto', nativeTools: true, history: [{ role: 'assistant', content: 'benchmark isolated run' }], sessionMessages: [] },
      });
      results.push(...(run.results || []));
    }
    const durationMs = Date.now() - started;
    const result = {
      id: `provider-${provider}-${Date.now().toString(36)}`,
      at: new Date().toISOString(),
      summary: benchmark.summarize(results, durationMs),
      results,
    };
    return { provider, result, workspace: workspaces[0] };
  } finally {
    if (!flag('--keep-workspace')) {
      for (const workspace of workspaces) fs.rmSync(workspace, { recursive: true, force: true });
    }
  }
}

function table(rows) {
  const header = '| Provider | Pass | Coding | Tool accuracy | Avg latency | Tokens/sec |';
  const divider = '| --- | ---: | ---: | ---: | ---: | ---: |';
  return [header, divider, ...rows.map(({ provider, result }) => {
    const summary = result.summary;
    return `| ${provider} | ${summary.passed}/${summary.total} (${Math.round(summary.passRate * 100)}%) | ${summary.coding.passed}/${summary.coding.total} | ${Math.round((summary.toolAccuracy || 0) * 100)}% | ${summary.avgMs}ms | ${summary.tokensPerSecond} |`;
  })].join('\n');
}

async function main() {
  const providers = String(arg('--providers', arg('--provider', 'nvidia'))).split(',').map((item) => item.trim()).filter(Boolean);
  const options = {
    baseUrl: arg('--base-url', ''),
    apiKey: arg('--api-key', ''),
    model: arg('--model', ''),
  };
  const suite = JSON.parse(fs.readFileSync(arg('--suite', SUITE), 'utf8'));
  const rows = [];
  for (const provider of providers) {
    console.log(`\n[benchmark] provider=${provider}${options.baseUrl ? ` base=${options.baseUrl}` : ''}`);
    const row = await runProvider(provider, options, suite);
    rows.push(row);
    console.log(require('../agent/benchmark').format(row.result));
    if (flag('--json')) console.log(JSON.stringify(row.result, null, 2));
  }
  if (rows.length > 1) console.log(`\n${table(rows)}`);
  const output = arg('--out', '');
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(path.resolve(output), `${JSON.stringify({ at: new Date().toISOString(), suite: suite.name, rows: rows.map(({ provider, result }) => ({ provider, summary: result.summary, id: result.id })) }, null, 2)}\n`);
    console.log(`\nSaved: ${path.resolve(output)}`);
  }
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exitCode = 1;
});
