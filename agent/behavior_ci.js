'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_BEHAVIOR_CI_DIR
  ? path.resolve(process.env.EXELYN_BEHAVIOR_CI_DIR)
  : path.join(ROOT, '.exelyn', 'behavior-ci');
const INDEX = path.join(DIR, 'index.json');

function enabled(ctx = {}) {
  return process.env.EXELYN_BEHAVIOR_CI !== '0' && ctx.behaviorCI !== false;
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function normalize(value) {
  return String(value == null ? '' : value)
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, '<time>')
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>')
    .replace(/\b\d+(?:\.\d+)?ms\b/g, '<duration>')
    .replace(/\b\d{4,}\b/g, '<number>')
    .replace(/\s+/g, ' ')
    .trim();
}

function digest(value) {
  return crypto.createHash('sha256').update(normalize(value)).digest('hex');
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  ensure();
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function fileFor(runId) {
  return path.join(DIR, `${String(runId || 'run').replace(/[^A-Za-z0-9_.-]/g, '-')}.jsonl`);
}

function observe(runId, tool, args, result, ctx = {}) {
  if (!enabled(ctx) || !runId) return null;
  ensure();
  const entry = {
    ts: Date.now(),
    tool: String(tool || ''),
    argsHash: digest(JSON.stringify(args || {})),
    resultHash: digest(result),
    ok: !/^(?:ERROR|REJECTED|FAIL|FAILED|Verification failed):/i.test(String(result || '')),
    summary: normalize(result).slice(0, 400),
  };
  fs.appendFileSync(fileFor(runId), `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function readRun(runId) {
  try {
    return fs.readFileSync(fileFor(runId), 'utf8').split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function goalHash(goal) {
  return digest(goal).slice(0, 24);
}

function finish(runId, result, ctx = {}) {
  if (!enabled(ctx) || !runId) return { ok: true, skipped: true };
  const events = readRun(runId);
  const current = {
    runId,
    goalHash: goalHash(ctx.runtimeGoal || ctx.input || ''),
    createdAt: new Date().toISOString(),
    ok: result?.success !== false && !result?.blocked,
    tools: events.map((event) => ({ tool: event.tool, argsHash: event.argsHash, resultHash: event.resultHash, ok: event.ok })),
  };
  const index = readJson(INDEX, { version: 1, runs: [] });
  const previous = (index.runs || []).find((item) => item.goalHash === current.goalHash && item.runId !== runId) || null;
  const changed = [];
  if (previous) {
    const length = Math.max(previous.tools.length, current.tools.length);
    for (let i = 0; i < length; i += 1) {
      const before = previous.tools[i];
      const after = current.tools[i];
      if (!before || !after) changed.push(`tool[${i}] ${before ? 'removed' : 'added'}`);
      else if (before.resultHash !== after.resultHash || before.ok !== after.ok) changed.push(`tool[${i}] ${after.tool} changed`);
    }
  }
  const report = {
    ok: !previous || changed.length === 0,
    runId,
    previousRunId: previous?.runId || null,
    changed,
    tools: current.tools.length,
    summary: previous
      ? (changed.length ? `Behavior drift: ${changed.slice(0, 5).join(', ')}` : 'Behavior identical to previous run.')
      : 'Baseline recorded.',
  };
  index.runs = [current, ...(index.runs || [])].slice(0, 100);
  writeJson(INDEX, index);
  writeJson(path.join(DIR, `${runId}.report.json`), report);
  return report;
}

function status() {
  const index = readJson(INDEX, { version: 1, runs: [] });
  return {
    enabled: enabled({}),
    dir: DIR,
    runs: (index.runs || []).length,
    latest: index.runs?.[0] || null,
  };
}

module.exports = { enabled, DIR, observe, finish, status, digest, normalize, readRun, goalHash };
