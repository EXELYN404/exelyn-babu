'use strict';

const fs = require('fs');
const path = require('path');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_POLICY_LEARNING_DIR
  ? path.resolve(process.env.EXELYN_POLICY_LEARNING_DIR)
  : path.join(ROOT, '.exelyn', 'policy-learning');
const EVENTS = path.join(DIR, 'events.jsonl');
const SUGGESTED = path.join(DIR, 'suggested.json');

function enabled(ctx = {}) {
  return process.env.EXELYN_POLICY_LEARNING !== '0' && ctx.policyLearning !== false;
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function record(event, ctx = {}) {
  if (!enabled(ctx)) return null;
  ensure();
  const entry = {
    ts: new Date().toISOString(),
    runId: ctx.runtimeId || '',
    sessionId: ctx.sessionId || '',
    ...event,
  };
  fs.appendFileSync(EVENTS, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function observeTool(tool, args, result, ctx = {}, prediction = null) {
  const text = redactSecrets(String(result == null ? '' : result)).slice(0, 800);
  return record({
    kind: 'tool',
    tool: String(tool || ''),
    risk: prediction?.risk || '',
    ok: !/^(?:ERROR|REJECTED|FAIL|FAILED|Verification failed):/i.test(text),
    path: String(args?.path || args?.file || args?.target || '').slice(0, 240),
    command: String(args?.command || args?.cmd || '').slice(0, 400),
    summary: text.slice(0, 240),
  }, ctx);
}

function recordDecision({ tool, risk, decision, reason, rule, args }, ctx = {}) {
  return record({
    kind: 'decision',
    tool: String(tool || ''),
    risk: String(risk || ''),
    decision: String(decision || ''),
    reason: String(reason || '').slice(0, 500),
    rule: String(rule || ''),
    path: String(args?.path || args?.file || args?.target || '').slice(0, 240),
    command: String(args?.command || args?.cmd || '').slice(0, 400),
  }, ctx);
}

function readEvents(limit = 2000) {
  try {
    return fs.readFileSync(EVENTS, 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function suggest() {
  const events = readEvents();
  const groups = new Map();
  for (const event of events) {
    if (event.kind !== 'decision') continue;
    const key = `${event.tool}|${event.risk}|${event.decision}`;
    const item = groups.get(key) || { tool: event.tool, risk: event.risk, decision: event.decision, count: 0, reasons: [] };
    item.count += 1;
    if (event.reason) item.reasons.push(event.reason);
    groups.set(key, item);
  }
  const suggestions = [...groups.values()]
    .filter((item) => item.count >= 2)
    .map((item) => ({
      ...item,
      reasons: [...new Set(item.reasons)].slice(0, 5),
      suggestion: item.decision === 'deny'
        ? `Pertimbangkan deny permanen untuk ${item.tool}${item.risk ? ` (${item.risk})` : ''}.`
        : `Pertimbangkan auto-approve untuk ${item.tool}${item.risk ? ` (${item.risk})` : ''} jika sesuai kebijakan.`,
    }))
    .sort((a, b) => b.count - a.count);
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    events: events.length,
    suggestions,
  };
  try {
    ensure();
    fs.writeFileSync(SUGGESTED, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } catch {}
  return payload;
}

function status(ctx = {}) {
  const events = readEvents(200);
  const decisions = events.filter((event) => event.kind === 'decision');
  const payload = suggest();
  return {
    enabled: enabled(ctx),
    dir: DIR,
    events: events.length,
    decisions: decisions.length,
    denied: decisions.filter((event) => event.decision === 'deny').length,
    approved: decisions.filter((event) => event.decision === 'allow').length,
    suggestions: payload.suggestions.slice(0, 10),
  };
}

module.exports = { enabled, DIR, EVENTS, SUGGESTED, record, observeTool, recordDecision, suggest, status, readEvents };
