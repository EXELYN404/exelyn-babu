'use strict';

const paths = require('./paths');
const policy = require('./policy');
const queue = require('./evolution_queue');
const telemetry = require('./telemetry');

const CLASSES = [
  'BUG_AGENT_CODE',
  'MISSING_ERROR_HANDLING',
  'MISSING_CAPABILITY',
  'ENVIRONMENT_DEPENDENCY',
  'MODEL_LIMITATION',
  'USER_INPUT_AMBIGUITY',
  'POLICY_DENIAL',
  'TRANSIENT_FAILURE',
  'UNKNOWN',
];

function classify({ error = '', tool = '' } = {}) {
  const text = String(error || '');
  if (/policy|denied|approval|blocked|dilarang|tidak diizinkan/i.test(text)) return 'POLICY_DENIAL';
  if (/timeout|timed out|ECONNRESET|ETIMEDOUT|429|rate.?limit|503|502|504/i.test(text)) return 'TRANSIENT_FAILURE';
  if (/Cannot find module|MODULE_NOT_FOUND|not a function|is not a constructor|unknown tool/i.test(text)) return 'MISSING_CAPABILITY';
  if (/ENOENT|no such file|not found|missing required/i.test(text)) return 'MISSING_ERROR_HANDLING';
  if (/TypeError|ReferenceError|SyntaxError|RangeError|undefined is not|null is not|Cannot read propert/i.test(text)) return 'BUG_AGENT_CODE';
  if (/ambiguous|unclear|clarify|butuh info|tidak jelas/i.test(text)) return 'USER_INPUT_AMBIGUITY';
  if (/provider|model|context length|token limit|API key/i.test(text)) return 'MODEL_LIMITATION';
  if (/dependency|npm|package|version mismatch/i.test(text)) return 'ENVIRONMENT_DEPENDENCY';
  if (tool) return 'BUG_AGENT_CODE';
  return 'UNKNOWN';
}

function stackFiles(error = '') {
  const files = new Set();
  const text = String(error || '');
  const regex = /(?:\(|\s)([A-Za-z0-9_./-]+\.(?:js|ts|json|md))(?::\d+:\d+)?/g;
  let match;
  while ((match = regex.exec(text))) {
    const file = match[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (!file.startsWith('/') && !file.includes('node_modules')) files.add(file);
  }
  return [...files].slice(0, 8);
}

function lessonFor(rootCause, error, tool) {
  const text = String(error || '').replace(/\s+/g, ' ').slice(0, 300);
  const prefix = {
    BUG_AGENT_CODE: 'Read the failing path and add a guard before the throwing operation.',
    MISSING_ERROR_HANDLING: 'Wrap the missing resource or null input in explicit error handling.',
    MISSING_CAPABILITY: 'Add or compose the missing capability instead of retrying the same tool.',
    TRANSIENT_FAILURE: 'Retry transient failures with backoff; do not patch code for a transient error.',
    POLICY_DENIAL: 'Respect the policy boundary and request approval when the action is legitimate.',
    MODEL_LIMITATION: 'Reduce context or switch model before changing code.',
    USER_INPUT_AMBIGUITY: 'Ask one focused clarifying question before acting.',
    ENVIRONMENT_DEPENDENCY: 'Fix the environment or dependency, not the agent loop.',
    UNKNOWN: 'Collect more evidence before proposing a code change.',
  }[rootCause] || 'Collect more evidence.';
  return `${prefix}${tool ? ` Tool: ${tool}.` : ''}${text ? ` Error: ${text}` : ''}`;
}

function appendReflection(entry) {
  paths.append(paths.FILES.reflections, `${JSON.stringify(entry)}\n`);
  return entry;
}

function proposalFor({ input, tool, error, rootCause, affectedFiles, recurrence = 1 }) {
  const kind = rootCause === 'MISSING_CAPABILITY' ? 'capability' : rootCause === 'MISSING_ERROR_HANDLING' ? 'reliability' : 'bugfix';
  const files = affectedFiles && affectedFiles.length ? affectedFiles : [];
  const classification = files.length ? policy.classify(files) : { zone: 'yellow', requiresHuman: false, reason: 'no file evidence yet' };
  const problem = `${rootCause}: ${String(error || input || 'unknown failure').slice(0, 300)}`;
  return queue.enqueue({
    kind,
    problem,
    rootCause,
    evidence: [
      { type: 'error', text: String(error || '').slice(0, 2000) },
      { type: 'tool', name: tool || '' },
      { type: 'input', text: String(input || '').slice(0, 1000) },
    ],
    affectedFiles: files,
    proposedChange: kind === 'capability'
      ? 'Add the missing capability as a generated tool or skill, verify it in a worktree, then register it.'
      : 'Patch the failing path with explicit handling, add a regression test, verify in a worktree, then merge or roll back.',
    risk: classification.zone,
    zone: classification.zone,
    requiresHuman: classification.requiresHuman,
    blastRadius: classification.zone === 'red' ? 'high' : classification.zone === 'yellow' ? 'medium' : 'low',
    expectedBenefit: `Prevent recurrence of ${rootCause.toLowerCase().replace(/_/g, ' ')}.`,
    confidence: files.length ? 0.7 : 0.35,
    impact: 0.7,
    recurrence,
    tests: [],
  });
}

function reflectFailure({ input = '', tool = '', error = '' } = {}) {
  if (!paths.enabled()) return null;
  paths.ensure();
  const rootCause = classify({ error, tool });
  const affectedFiles = stackFiles(error);
  const recurrence = tool ? telemetry.failures(tool, 10 * 60 * 1000).length : 1;
  const entry = {
    id: paths.id('reflection'),
    ts: new Date().toISOString(),
    rootCause,
    tool,
    input: String(input || '').slice(0, 1000),
    error: String(error || '').slice(0, 3000),
    affectedFiles,
    lesson: lessonFor(rootCause, error, tool),
    proposalId: '',
  };
  let proposal = null;
  if (['BUG_AGENT_CODE', 'MISSING_ERROR_HANDLING', 'MISSING_CAPABILITY'].includes(rootCause)) {
    proposal = proposalFor({ input, tool, error, rootCause, affectedFiles, recurrence });
    entry.proposalId = proposal?.id || '';
  }
  appendReflection(entry);
  return { reflection: entry, proposal };
}

function reflectTurn({ input = '', result = null, error = '', ctx = {} } = {}) {
  const text = error || result?.error || result?.output || '';
  if (!text) return null;
  return reflectFailure({ input, tool: '', error: text, ctx });
}

function reflectGap({ tool = '', error = '', input = '' } = {}) {
  return reflectFailure({ input, tool, error });
}

function scan() {
  if (!paths.enabled()) return [];
  const failures = telemetry.rows(500, 'tool').filter((row) => row.ok === 0);
  const map = new Map();
  for (const row of failures) {
    const item = map.get(row.name) || { tool: row.name, count: 0, error: '' };
    item.count += 1;
    if (!item.error) item.error = row.error || '';
    map.set(row.name, item);
  }
  const created = [];
  for (const item of map.values()) {
    if (item.count < 3) continue;
    const reflected = reflectFailure({ tool: item.tool, error: item.error });
    if (reflected?.proposal) created.push(reflected.proposal);
  }
  return created;
}

function recent(limit = 20) {
  try {
    return require('fs').readFileSync(paths.FILES.reflections, 'utf8')
      .split('\n').filter(Boolean).slice(-Math.max(1, Number(limit) || 20))
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean)
      .reverse();
  } catch {
    return [];
  }
}

function context() {
  const items = recent(8).filter((item) => item.lesson);
  if (!items.length) return '';
  const seen = new Set();
  const lessons = [];
  for (const item of items) {
    const lesson = String(item.lesson || '').trim();
    if (!lesson || seen.has(lesson)) continue;
    seen.add(lesson);
    lessons.push(lesson);
  }
  const text = lessons.slice(0, 4).map((lesson) => `- ${lesson}`).join('\n');
  return `AUTONOMIC REFLECTIONS (learn from these; do not repeat the same failure):\n${text.slice(0, 900)}`;
}

function status() {
  const items = recent(100);
  const counts = {};
  for (const item of items) counts[item.rootCause] = (counts[item.rootCause] || 0) + 1;
  return { file: paths.FILES.reflections, total: items.length, classes: counts, recent: items.slice(0, 5) };
}

module.exports = { CLASSES, classify, reflectFailure, reflectTurn, reflectGap, scan, recent, context, status, lessonFor, stackFiles };
