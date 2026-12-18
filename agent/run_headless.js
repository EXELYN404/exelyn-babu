'use strict';

const readline = require('readline');
const budgetFactory = require('./budget');
const trace = require('./trace');

function parseArgs(argv) {
  const args = { input: [], json: false, approval: 'auto', maxSteps: 32, budget: 0, budgetCost: 0, budgetMs: 0, budgetCommands: 0, budgetToolCalls: 0, cwd: '', trace: true, model: '', remote: '', intent: '', trading: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--trading' || arg === '--enable-trading') args.trading = true;
    else if ((arg === '--mode' || arg === '--agent') && String(argv[i + 1] || '').toLowerCase() === 'trading') { args.trading = true; i += 1; }
    else if (arg === '--no-trace') args.trace = false;
    else if (arg === '--approval') args.approval = String(argv[++i] || 'auto');
    else if (arg.startsWith('--approval=')) args.approval = arg.slice(11);
    else if (arg === '--max-steps') args.maxSteps = Number(argv[++i]) || 32;
    else if (arg.startsWith('--max-steps=')) args.maxSteps = Number(arg.slice(12)) || 32;
    else if (arg === '--budget') args.budget = Number(argv[++i]) || 0;
    else if (arg.startsWith('--budget=')) args.budget = Number(arg.slice(9)) || 0;
    else if (arg === '--budget-cost') args.budgetCost = Number(argv[++i]) || 0;
    else if (arg.startsWith('--budget-cost=')) args.budgetCost = Number(arg.slice(14)) || 0;
    else if (arg === '--budget-ms') args.budgetMs = Number(argv[++i]) || 0;
    else if (arg.startsWith('--budget-ms=')) args.budgetMs = Number(arg.slice(12)) || 0;
    else if (arg === '--budget-commands') args.budgetCommands = Number(argv[++i]) || 0;
    else if (arg.startsWith('--budget-commands=')) args.budgetCommands = Number(arg.slice(17)) || 0;
    else if (arg === '--budget-tool-calls') args.budgetToolCalls = Number(argv[++i]) || 0;
    else if (arg.startsWith('--budget-tool-calls=')) args.budgetToolCalls = Number(arg.slice(19)) || 0;
    else if (arg === '--cwd') args.cwd = String(argv[++i] || '');
    else if (arg.startsWith('--cwd=')) args.cwd = arg.slice(6);
    else if (arg === '--model') args.model = String(argv[++i] || '');
    else if (arg === '--remote') args.remote = String(argv[++i] || '');
    else if (arg.startsWith('--remote=')) args.remote = arg.slice(9);
    else if (arg.startsWith('--model=')) args.model = arg.slice(8);
    else if (arg === '--intent') args.intent = String(argv[++i] || '');
    else if (arg.startsWith('--intent=')) args.intent = arg.slice(9);
    else args.input.push(arg);
  }
  return args;
}

function askApproval(request) {
  if (!process.stdin.isTTY) return Promise.resolve({ approved: false, reason: 'Manual mode without a TTY. Use --approval auto.' });
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.question(`allow ${request.tool}? [y/N] `, (answer) => {
      rl.close();
      resolve({ approved: /^y(es)?$/i.test(String(answer).trim()) });
    });
  });
}

async function run(argv = [], io = {}) {
  const args = parseArgs(argv);
  const input = args.input.join(' ').trim();
  const write = io.write || ((line) => process.stdout.write(line));
  const writeErr = io.writeErr || ((line) => process.stderr.write(line));
  if (argv.includes('--help') || argv.includes('-h')) {
    write('Usage: exelyn run "task" [--json] [--approval auto|full|manual] [--max-steps 32] [--budget tokens] [--budget-cost usd] [--budget-ms ms] [--budget-commands n] [--cwd path] [--remote URL]\n');
    return 0;
  }
  if (args.trading) {
    writeErr('Fitur trading already deleted from Exelyn.\n');
    return 1;
  }
  if (!input) {
    writeErr('Usage: exelyn run "task" [--json] [--approval auto|full|manual] [--max-steps 32] [--budget tokens] [--budget-cost usd] [--budget-ms ms] [--budget-commands n] [--cwd path] [--remote URL]\n');
    return 2;
  }
  if (args.cwd) {
    try { process.chdir(args.cwd); } catch (err) { writeErr(`cwd error: ${err.message}\n`); return 2; }
  }
  if (args.remote) {
    const url = `${args.remote.replace(/\/$/, '')}/api/run`;
    const payload = JSON.stringify({ input, approval: args.approval });
    const http = require('http');
    const https = require('https');
    const target = new URL(url);
    const lib = target.protocol === 'https:' ? https : http;
    const body = await new Promise((resolve, reject) => {
      const req = lib.request({
        hostname: target.hostname,
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(process.env.EXELYN_SERVER_TOKEN ? { Authorization: `Bearer ${process.env.EXELYN_SERVER_TOKEN}` } : {}),
        },
      }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, text: data }); }
        });
      });
      req.on('error', reject);
      req.setTimeout(120000, () => req.destroy(new Error('remote timeout')));
      req.write(payload);
      req.end();
    });
    if (args.json) write(`${JSON.stringify(body.json || body)}\n`);
    else if (body.json?.ok) write(`${body.json.output || 'Selesai.'}\n`);
    else writeErr(`${body.json?.error || body.text || 'Remote request failed.'}\n`);
    return body.status >= 200 && body.status < 300 && body.json?.ok ? 0 : 1;
  }
  const sessionId = trace.newSessionId('run');
  const budget = budgetFactory.create({
    maxTokens: args.budget,
    maxCost: args.budgetCost,
    maxMs: args.budgetMs,
    maxCommands: args.budgetCommands,
    maxToolCalls: args.budgetToolCalls,
  });
  let budgetStopEmitted = false;
  const emit = (event) => {
    if (args.trace) trace.append(sessionId, event);
    if (args.json) write(`${JSON.stringify({ sessionId, ...event })}\n`);
  };
  emit({ type: 'start', input, approval: args.approval, maxSteps: args.maxSteps, model: args.model || null });

  // Live 3D build progress is emitted by the sculta tool mid-turn; surface it
  // on the same NDJSON channel so web/CLI consumers can stream stages.
  const stopScultaEvents = require('./sculta_stages').onScultaEvent((event) => emit(event));

  const orchestrator = require('../orchestrator');
  let result;
  try {
    result = await orchestrator.run(input, {
      stream: true,
      approvalMode: args.approval,
      autoApprove: args.approval === 'auto' || args.approval === 'full',
      fullAccess: args.approval === 'full',
      maxSteps: args.maxSteps,
      model: args.model || undefined,
      forceIntent: args.intent || undefined,
      workspace: process.cwd(),
      approve: args.approval === 'manual' ? askApproval : undefined,
      isCancelled: () => budget.stopped,
      onEvent: (event) => {
        if (event.type === 'tool_start') budget.tool(event.tool);
        if (event.type === 'tool_result' && event.result) budget.add(event.result);
        emit({ ...event, budget: budget.snapshot() });
        if (budget.stopped && !budgetStopEmitted) {
          budgetStopEmitted = true;
          emit({ type: 'budget_stop', budget: budget.snapshot() });
        }
      },
      onToken: (token) => {
        budget.add(token);
        emit({ type: 'token', text: token });
      },
    });
  } catch (err) {
    result = { success: false, error: err.message, output: null, steps: [] };
  }
  stopScultaEvents();
  const output = result?.output || '';
  if (output) budget.add(output);
  const ok = Boolean(result?.success) && result?.blocked !== true;
  emit({ type: 'final', ok, blocked: result?.blocked === true, output, error: result?.error || null, usage: result?.usage || null, budget: budget.snapshot(), steps: result?.steps?.length || 0 });
  if (!args.json) {
    if (ok) write(`${output || 'Selesai.'}\n`);
    else writeErr(`${result?.error || output || 'Task failed.'}\n`);
  }
  return ok ? 0 : 1;
}

module.exports = { run, parseArgs };
