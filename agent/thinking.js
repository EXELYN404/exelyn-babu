'use strict';

const evidence = require('./evidence');

const PHASES = {
  coding: [
    { id: 'understand', label: 'Understand files, symbols, and constraints' },
    { id: 'implement', label: 'Implement the minimal change' },
    { id: 'verify', label: 'Run real verification' },
    { id: 'report', label: 'Report results and evidence' },
  ],
  'coding-new': [
    { id: 'scaffold', label: 'Create the new project structure' },
    { id: 'implement', label: 'Implement the core feature' },
    { id: 'verify', label: 'Run real verification' },
    { id: 'report', label: 'Report results and evidence' },
  ],
  'web-new': [
    { id: 'scaffold', label: 'Create the new web project structure' },
    { id: 'build', label: 'Build or change the UI' },
    { id: 'audit', label: 'Audit source and anti-slop quality' },
    { id: 'verify', label: 'Verify render and accessibility' },
    { id: 'report', label: 'Report results and evidence' },
  ],
  'web-build': [
    { id: 'inspect', label: 'Inspect stack, entry points, tokens, and components' },
    { id: 'build', label: 'Build or change the UI' },
    { id: 'audit', label: 'Audit source and anti-slop quality' },
    { id: 'verify', label: 'Verify render and accessibility' },
    { id: 'report', label: 'Report results and evidence' },
  ],
  'web-question': [
    { id: 'scope', label: 'Define the question and context' },
    { id: 'inspect', label: 'Read relevant source or references' },
    { id: 'synthesize', label: 'Synthesize an evidence-based answer' },
    { id: 'report', label: 'Report results' },
  ],
  research: [
    { id: 'scope', label: 'Define the question and evidence criteria' },
    { id: 'gather', label: 'Gather sources actually opened' },
    { id: 'synthesize', label: 'Separate facts, inferences, and uncertainty' },
    { id: 'report', label: 'Report results and sources' },
  ],
  general: [
    { id: 'understand', label: 'Understand the request and context' },
    { id: 'execute', label: 'Execute the required steps' },
    { id: 'verify', label: 'Verify the result' },
    { id: 'report', label: 'Report results' },
  ],
};

const PHASE_ORDER = {
  coding: { understand: 0, implement: 1, verify: 2, report: 3 },
  'coding-new': { scaffold: 0, implement: 1, verify: 2, report: 3 },
  'web-new': { scaffold: 0, build: 1, audit: 2, verify: 3, report: 4 },
  'web-build': { inspect: 0, build: 1, audit: 2, verify: 3, report: 4 },
  'web-question': { scope: 0, inspect: 1, synthesize: 2, report: 3 },
  research: { scope: 0, gather: 1, synthesize: 2, report: 3 },
  general: { understand: 0, execute: 1, verify: 2, report: 3 },
};

function kindFor(state, ctx = {}) {
  const frame = state?.taskFrame || ctx.taskFrame || {};
  const creation = Boolean(state?.creationMode || ctx.creationMode);
  if (creation && frame.kind === 'coding') return 'coding-new';
  if (creation && frame.webBuild) return 'web-new';
  if (frame.kind && PHASES[frame.kind]) return frame.kind;
  if (frame.webBuild) return 'web-build';
  if (frame.web) return 'web-question';
  if (creation && !frame.kind) return 'coding-new';
  return 'general';
}

function createPlan(state, ctx = {}) {
  const kind = kindFor(state, ctx);
  const phases = PHASES[kind].map((phase, index) => ({
    ...phase,
    status: index === 0 ? 'active' : 'pending',
    evidence: 0,
  }));
  const frame = state?.taskFrame || ctx.taskFrame || {};
  const notes = [];
  if (Array.isArray(frame.acceptance) && frame.acceptance[0]) notes.push(`Primary criterion: ${String(frame.acceptance[0]).slice(0, 220)}`);
  if (ctx.workspaceState?.empty) notes.push('Empty workspace: start from scaffold; do not scan outside folders.');
  if (Array.isArray(ctx.autoContextFiles) && ctx.autoContextFiles.length) notes.push(`Initial context files: ${ctx.autoContextFiles.slice(0, 5).join(', ')}`);
  return {
    kind,
    goal: String(state?.input || ctx.input || '').slice(0, 500),
    phases,
    notes,
    replans: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function activeIndex(plan) {
  if (!plan || !Array.isArray(plan.phases)) return -1;
  const index = plan.phases.findIndex((phase) => phase.status === 'active');
  if (index !== -1) return index;
  return plan.phases.findIndex((phase) => phase.status === 'pending');
}

function phaseFor(tool, args = {}) {
  const name = String(tool || '');
  const kind = evidence.classify(name, args);
  if (kind === 'read') return 'understand';
  if (kind === 'mutation') return 'implement';
  if (kind === 'source') return 'gather';
  if (kind === 'web') return name === 'web_audit' ? 'audit' : 'verify';
  if (kind === 'verify') return 'verify';
  if (kind === 'execute') return 'execute';
  return '';
}

function normalizePhase(kind, phase) {
  if (phase === 'understand' && kind === 'web-build') return 'inspect';
  if (phase === 'understand' && kind === 'web-question') return 'inspect';
  if (phase === 'implement' && kind === 'web-build') return 'build';
  if (phase === 'implement' && kind === 'web-new') return 'build';
  if (phase === 'execute' && kind === 'research') return 'gather';
  return phase;
}

function start(state, ctx = {}) {
  if (!Array.isArray(state.observations)) state.observations = [];
  if (!state.plan || !Array.isArray(state.plan.phases)) state.plan = createPlan(state, ctx);
  if (!state.evidenceLedger) state.evidenceLedger = evidence.create();
  if (!state.reflection) state.reflection = '';
  if (typeof state.evidenceCursor !== 'number') state.evidenceCursor = 0;
  state.thinkingDirty = true;
  return state.plan;
}

function observe(state, ctx, observation) {
  const plan = state.plan || start(state, ctx);
  state.evidenceLedger = evidence.record(state.evidenceLedger, observation);
  const kind = plan.kind || kindFor(state, ctx);
  const raw = phaseFor(observation.tool, observation.args || {});
  let phaseId = normalizePhase(kind, raw);
  if ((kind === 'coding-new' && phaseId === 'implement' && !state.scaffolded)
    || (kind === 'web-new' && phaseId === 'build' && !state.scaffolded)) {
    phaseId = 'scaffold';
    state.scaffolded = true;
  }
  const order = PHASE_ORDER[kind] || PHASE_ORDER.general;
  const index = order[phaseId];
  if (index == null) return { changed: true, phase: '', boundary: false };
  const previous = activeIndex(plan);
  for (let i = 0; i < index; i += 1) {
    if (plan.phases[i] && plan.phases[i].status !== 'done') plan.phases[i].status = 'done';
  }
  const target = plan.phases[index];
  if (!target) return { changed: true, phase: phaseId, boundary: false };
  target.evidence = Number(target.evidence || 0) + 1;
  if (target.status !== 'done') target.status = 'active';
  if (previous !== -1 && previous < index && plan.phases[previous]) plan.phases[previous].status = 'done';
  plan.updatedAt = new Date().toISOString();
  state.thinkingDirty = true;
  const boundary = previous !== -1 && index > previous && ['audit', 'verify', 'synthesize', 'report'].includes(phaseId);
  return { changed: true, phase: phaseId, boundary, previous };
}

function sync(state, ctx = {}) {
  const observations = Array.isArray(state.observations) ? state.observations : [];
  if (!state.plan) start(state, ctx);
  const startAt = Math.min(Number(state.evidenceCursor) || 0, observations.length);
  let boundary = false;
  let phase = '';
  let changed = false;
  for (let index = startAt; index < observations.length; index += 1) {
    const item = observations[index];
    if (!item || !item.tool) continue;
    const result = observe(state, ctx, item);
    if (result.changed) changed = true;
    if (result.boundary) boundary = true;
    if (result.phase) phase = result.phase;
  }
  state.evidenceCursor = observations.length;
  return { changed, boundary, phase };
}


function compactObservations(state, ctx = {}) {
  const observations = Array.isArray(state?.observations) ? state.observations : [];
  if (observations.length <= 16) return { changed: false };
  const keep = 10;
  const older = observations.slice(0, -keep);
  if (!older.length) return { changed: false };
  try {
    const summary = require('./condenser').deterministicSummary(older, 6000);
    state.observationSummary = [state.observationSummary, summary].filter(Boolean).join('\n\n').slice(-9000);
    if (ctx.onEvent) ctx.onEvent({ type: 'observation_compaction', dropped: older.length, chars: summary.length });
    return { changed: true, dropped: older.length };
  } catch {
    return { changed: false };
  }
}

function setPlan(state, items) {
  if (!state.plan) state.plan = createPlan(state, {});
  const notes = (Array.isArray(items) ? items : [items]).map(String).filter(Boolean).slice(0, 8);
  state.plan.notes = notes;
  state.plan.updatedAt = new Date().toISOString();
  state.thinkingDirty = true;
  return state.plan;
}

function lastFailure(state) {
  const ledger = state?.evidenceLedger;
  const entries = ledger?.entries || [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (!entries[index].ok) return entries[index];
  }
  return null;
}

function reflect(state, ctx = {}, step = 0, trigger = '') {
  const plan = state.plan || start(state, ctx);
  const index = activeIndex(plan);
  const current = index === -1 ? plan.phases.at(-1) : plan.phases[index];
  const ledger = state.evidenceLedger || evidence.create();
  const failure = lastFailure(state);
  const mutation = ledger.lastMutation;
  const verification = ledger.lastVerification;
  const lines = [`[PLAN REFLECTION step ${step}]`];
  lines.push(`Phase: ${current?.label || 'unknown'} (${current?.id || '-'})`);
  lines.push(`Evidence: ${ledger.entries.length} steps, ${mutation ? 'changes present' : 'no changes yet'}, ${verification ? `last verification ${verification.ok ? 'passed' : 'failed'}` : 'no verification yet'}.`);
  if (failure) {
    lines.push(`Last failure: ${failure.tool}${failure.path ? ` ${failure.path}` : ''} — ${failure.summary}`);
    lines.push('Do not repeat the same arguments. Read the error, fix the root cause, then verify again.');
  }
  if (current?.id === 'implement' || current?.id === 'build') {
    if (!mutation) lines.push('No file changes yet. Pick a concrete target and write the minimal change now.');
  }
  if (current?.id === 'verify' || current?.id === 'audit') {
    if (!verification) lines.push('The verification phase has no evidence yet. Run the relevant test, build, or audit.');
    else if (!verification.ok) lines.push('Verification failed. Fix the cause before answering final.');
    else lines.push('Verification passed. Check the acceptance criteria, then answer final with evidence.');
  }
  if (plan.phases.every((phase) => phase.status === 'done')) {
    lines.push('All main phases are complete. Answer final with a summary of results and real evidence.');
  } else if (!failure && !trigger) {
    lines.push(`Next step: finish the ${current?.label || 'active'} phase before moving on.`);
  }
  if (failure && (current?.id === 'verify' || current?.id === 'audit')) {
    plan.replans = Number(plan.replans || 0) + 1;
    plan.notes = [`Verification failed; focus on fixing the root cause before re-auditing.`, ...(plan.notes || [])].slice(0, 8);
  }
  state.reflection = lines.join('\n').slice(0, 2400);
  state.lastReflectionAt = step;
  state.lastReflectionKey = trigger === 'failure'
    ? `failure:${failure?.tool || ''}:${failure?.summary?.slice(0, 80) || ''}:${activeIndex(plan)}`
    : `${step}:${failure?.tool || ''}:${failure?.summary?.slice(0, 80) || ''}:${current?.id || ''}`;
  state.thinkingDirty = true;
  return state.reflection;
}

function maybeReflect(state, ctx = {}, step = 0, trigger = '') {
  const plan = state.plan;
  if (!plan) return '';
  const failure = lastFailure(state);
  const every = Math.max(2, Number(process.env.EXELYN_REFLECT_EVERY) || 4);
  const due = trigger || failure || step % every === 0;
  if (!due) return '';
  const key = trigger === 'failure'
    ? `failure:${failure?.tool || ''}:${failure?.summary?.slice(0, 80) || ''}:${activeIndex(plan)}`
    : `${step}:${failure?.tool || ''}:${failure?.summary?.slice(0, 80) || ''}:${activeIndex(plan)}`;
  if (state.lastReflectionKey === key) return '';
  return reflect(state, ctx, step, trigger);
}

function renderPlan(plan) {
  if (!plan || !Array.isArray(plan.phases)) return '';
  const lines = ['## ACTIVE PLAN'];
  plan.phases.forEach((phase, index) => {
    const mark = phase.status === 'done' ? 'x' : phase.status === 'active' ? '>' : ' ';
    lines.push(`${index + 1}. [${mark}] ${phase.label}${phase.evidence ? ` (${phase.evidence} bukti)` : ''}`);
  });
  if (plan.notes?.length) {
    lines.push('Plan notes:');
    for (const note of plan.notes.slice(0, 4)) lines.push(`- ${note}`);
  }
  return lines.join('\n');
}

function promptBlock(state, limit = 6000) {
  if (!state) return '';
  const parts = [renderPlan(state.plan), state.reflection || '', evidence.render(state.evidenceLedger, 8)].filter(Boolean);
  return parts.join('\n\n').slice(0, limit);
}

function complete(state) {
  if (!state?.plan?.phases) return state?.plan || null;
  for (const phase of state.plan.phases) phase.status = 'done';
  state.plan.completedAt = new Date().toISOString();
  state.plan.updatedAt = state.plan.completedAt;
  state.thinkingDirty = true;
  return state.plan;
}

function gate(state, ctx = {}, answer = '') {
  return evidence.gate(state, ctx, answer);
}

function markDirty(state) {
  if (state) state.thinkingDirty = true;
}

module.exports = {
  PHASES,
  createPlan,
  start,
  observe,
  sync,
  setPlan,
  compactObservations,
  reflect,
  maybeReflect,
  renderPlan,
  promptBlock,
  gate,
  complete,
  markDirty,
  activeIndex,
  phaseFor,
};
