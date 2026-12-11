'use strict';

const fs = require('fs');
const path = require('path');
const provider = require('../provider/router');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'memory', 'goals');

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function fileFor(sessionId) {
  return path.join(DIR, `${String(sessionId || 'default').replace(/[^A-Za-z0-9_.-]/g, '-')}.json`);
}

function load(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(fileFor(sessionId), 'utf8'));
  } catch {
    return null;
  }
}

function save(goal) {
  ensure();
  fs.writeFileSync(fileFor(goal.sessionId), `${JSON.stringify(goal, null, 2)}\n`, 'utf8');
  return goal;
}

function maxTurns() {
  const value = Number(process.env.EXELYN_GOAL_MAX_TURNS);
  return Number.isFinite(value) && value > 0 ? value : 20;
}

function parseArgs(input) {
  const parts = String(input || '').trim().split(/\s+/).filter(Boolean);
  const options = { contract: {}, gates: [], maxTurns: 0 };
  const prompt = [];
  const map = { '--outcome': 'outcome', '--verification': 'verification', '--constraints': 'constraints', '--boundaries': 'boundaries', '--stop': 'stopWhen' };
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (map[part]) {
      const value = [];
      while (index + 1 < parts.length && !parts[index + 1].startsWith('--')) value.push(parts[++index]);
      options.contract[map[part]] = value.join(' ');
      continue;
    }
    if (part === '--max') { options.maxTurns = Number(parts[index + 1]) || 0; index += 1; continue; }
    if (part === '--gate') {
      const value = [];
      while (index + 1 < parts.length && !parts[index + 1].startsWith('--')) value.push(parts[++index]);
      options.gates.push(value.join(' '));
      continue;
    }
    prompt.push(part);
  }
  options.text = prompt.join(' ');
  return options;
}

function create(sessionId, text, options = {}) {
  const contract = options.contract && typeof options.contract === 'object' ? options.contract : options;
  return save({
    id: `goal-${Date.now().toString(36)}`,
    sessionId: sessionId || 'default',
    text: String(text || '').trim(),
    contract: {
      outcome: String(contract.outcome || '').trim(),
      verification: String(contract.verification || '').trim(),
      constraints: String(contract.constraints || '').trim(),
      boundaries: String(contract.boundaries || '').trim(),
      stopWhen: String(contract.stopWhen || '').trim(),
    },
    gates: Array.isArray(options.gates) ? options.gates.map(String).filter(Boolean) : [],
    maxTurns: Number(options.maxTurns) || maxTurns(),
    turnsUsed: 0,
    status: 'active',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function update(sessionId, patch) {
  const goal = load(sessionId);
  if (!goal) return null;
  Object.assign(goal, patch, { updatedAt: new Date().toISOString() });
  return save(goal);
}

function status(sessionId) {
  return load(sessionId);
}

function pause(sessionId) {
  return update(sessionId, { status: 'paused' });
}

function resume(sessionId) {
  return update(sessionId, { status: 'active' });
}

function clear(sessionId) {
  try { fs.unlinkSync(fileFor(sessionId)); return { ok: true }; } catch { return { ok: false, error: 'goal not found' }; }
}

function addGate(sessionId, command) {
  const goal = load(sessionId);
  if (!goal) return { ok: false, error: 'goal not found' };
  goal.gates.push(String(command || '').trim());
  goal.updatedAt = new Date().toISOString();
  save(goal);
  return { ok: true, goal };
}

function parseVerdict(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    const verdict = String(value.verdict || '').toLowerCase();
    if (!['done', 'continue', 'blocked', 'wait'].includes(verdict)) return null;
    return {
      verdict,
      reason: String(value.reason || '').slice(0, 1200),
      next: String(value.next || '').slice(0, 1200),
    };
  } catch {
    return null;
  }
}

async function judge(goal, result, ctx = {}) {
  void ctx;
  const prompt = `You are the goal judge for a coding agent. Decide whether the standing goal is complete.

GOAL:
${goal.text}

COMPLETION CONTRACT:
- outcome: ${goal.contract.outcome || '(not specified)'}
- verification: ${goal.contract.verification || '(not specified)'}
- constraints: ${goal.contract.constraints || '(not specified)'}
- boundaries: ${goal.contract.boundaries || '(not specified)'}
- stop_when: ${goal.contract.stopWhen || '(not specified)'}

TURN RESULT:
${String(result.output || result.error || '').slice(0, 5000)}

TOOL EVIDENCE:
${(result.observations || []).slice(-12).map((item) => `- ${item.tool}: ${String(item.result || '').slice(0, 500)}`).join('\n') || '(none)'}

QUALITY GATES:
${goal.gates.length ? goal.gates.join('\n') : '(none)'}

Verdicts:
- done: the goal is actually achieved and verified.
- continue: more work is needed; provide the next concrete instruction.
- blocked: a hard blocker requires the user or an external change.
- wait: waiting on a long-running external process; do not consume more turns.

Be strict. Do not accept a plan or a promise as done. Do not accept fabricated output. Reply with JSON only:
{"verdict":"done|continue|blocked|wait","reason":"...","next":"..."}`;
  try {
    const raw = await provider.call(prompt, {
      systemPrompt: 'You are a strict goal judge. Return valid JSON only. Never invent evidence.',
      role: 'judge',
      model: process.env.EXELYN_GOAL_JUDGE_MODEL || undefined,
      provider: process.env.EXELYN_GOAL_JUDGE_PROVIDER || undefined,
      maxTokens: 700,
      temperature: 0,
    });
    return parseVerdict(raw) || { verdict: 'continue', reason: 'judge returned invalid JSON' };
  } catch (err) {
    return { verdict: 'continue', reason: `judge error: ${redactSecrets(err.message)}` };
  }
}

async function runGates(goal, ctx = {}) {
  if (!goal.gates.length) return { ok: true, results: [] };
  const tools = require('./modern_tools');
  const results = [];
  for (const command of goal.gates) {
    try {
      const output = await tools.execute('run_command', { command, timeout: 120000 }, ctx);
      results.push({ command, ok: true, output: String(output).slice(0, 2000) });
    } catch (err) {
      results.push({ command, ok: false, error: redactSecrets(err.message) });
    }
  }
  return { ok: results.every((item) => item.ok), results };
}

async function runGoal(goal, ctx = {}) {
  const orchestrator = require('../orchestrator');
  let current = goal;
  let last = null;
  let continuation = '';
  while (current.status === 'active' && current.turnsUsed < current.maxTurns) {
    if (typeof ctx.isCancelled === 'function' && ctx.isCancelled()) break;
    const input = continuation || current.text;
    last = await orchestrator.run(input, {
      ...ctx,
      autoContinue: false,
      goalActive: true,
      history: Array.isArray(ctx.history) ? ctx.history : [],
    });
    current.turnsUsed += 1;
    current.updatedAt = new Date().toISOString();
    save(current);
    if (last?.success === false && last?.error) {
      current.status = 'blocked';
      current.lastError = last.error;
      save(current);
      break;
    }
    const gates = await runGates(current, ctx);
    if (!gates.ok) {
      continuation = `The goal is not complete because a quality gate failed. Fix it and continue.\n\n${gates.results.map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.command}\n${item.output || item.error || ''}`).join('\n\n')}`;
      continue;
    }
    const verdict = await judge(current, last, ctx);
    current.lastVerdict = verdict;
    save(current);
    if (verdict.verdict === 'done') { current.status = 'done'; save(current); break; }
    if (verdict.verdict === 'blocked') { current.status = 'blocked'; save(current); break; }
    if (verdict.verdict === 'wait') { current.status = 'waiting'; save(current); break; }
    continuation = `Continue working toward the standing goal. Do not repeat completed work.\n\nGoal: ${current.text}\n\nJudge feedback: ${verdict.reason}\nNext: ${verdict.next || 'Take the next concrete step and verify it.'}`;
  }
  if (current.turnsUsed >= current.maxTurns && current.status === 'active') current.status = 'paused';
  save(current);
  return { goal: current, result: last };
}

function format(goal) {
  if (!goal) return 'Tidak ada goal aktif. Pakai /goal <objective>.';
  return [
    `Goal: ${goal.text}`,
    `status: ${goal.status} · turn ${goal.turnsUsed}/${goal.maxTurns}`,
    goal.contract.outcome ? `outcome: ${goal.contract.outcome}` : '',
    goal.gates.length ? `gates: ${goal.gates.join(' · ')}` : '',
    goal.lastVerdict ? `last verdict: ${goal.lastVerdict.verdict} · ${goal.lastVerdict.reason}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { DIR, fileFor, parseArgs, create, load, save, update, status, pause, resume, clear, addGate, judge, runGates, runGoal, format, parseVerdict };
