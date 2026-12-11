'use strict';

const fs = require('fs');
const path = require('path');
const provider = require('../provider/router');
const skills = require('./skills');
const store = require('./skill_store');
const durableMemory = require('../utils/durable_memory');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const STATE_FILE = path.join(ROOT, 'memory', 'review_state.json');

function num(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function settings() {
  return {
    enabled: process.env.EXELYN_BACKGROUND_REVIEW !== '0' && !process.env.NODE_TEST_CONTEXT,
    memoryEvery: num('EXELYN_MEMORY_NUDGE_INTERVAL', 10),
    skillEvery: num('EXELYN_SKILL_NUDGE_INTERVAL', 10),
    maxInputTokens: num('EXELYN_REVIEW_MAX_INPUT', 48000),
    writeApproval: process.env.EXELYN_WRITE_APPROVAL === '1',
    model: process.env.EXELYN_REVIEW_MODEL || '',
    provider: process.env.EXELYN_REVIEW_PROVIDER || '',
    notify: process.env.EXELYN_REVIEW_NOTIFY !== '0',
  };
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { turns: 0, toolIters: 0, lastMemoryTurn: 0, lastSkillToolIters: 0 };
  }
}

function writeState(patch) {
  const next = { ...readState(), ...patch };
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

function cap(text, max) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} chars truncated)` : value;
}

function observationLines(observations = []) {
  return observations.slice(-30).map((item, index) => {
    const args = redactSecrets(JSON.stringify(item.args || {}));
    const result = redactSecrets(String(item.result || '')).replace(/\s+/g, ' ');
    return `${index + 1}. ${item.tool} ${cap(args, 240)} -> ${cap(result, 600)}`;
  }).join('\n');
}

function buildDigest({ input, result = {}, ctx = {} }) {
  const loaded = Array.from(ctx.state?.loadedSkills || result.loadedSkills || []);
  const recommended = skills.recommend(input, 5).map((skill) => skill.slug);
  const readSlugs = Array.from(new Set([...loaded, ...recommended]));
  const skillBodies = readSlugs
    .map((slug) => skills.find(slug))
    .filter(Boolean)
    .map((skill) => `### ${skill.slug}\n${cap(skill.body, 1800)}`)
    .join('\n\n');
  const index = skills.indexText(40);
  const memory = (() => { try { return cap(durableMemory.read('memory'), 3000); } catch { return ''; } })();
  const user = (() => { try { return cap(durableMemory.read('user'), 2000); } catch { return ''; } })();
  const steps = (result.steps || []).slice(-20).map((step) => `${step.role} [${step.status}] ${cap(step.summary || '', 240)}`).join('\n');
  return {
    text: `# Turn status\n${result.success === false ? 'FAILED' : 'SUCCESS'}${result.error ? `: ${cap(redactSecrets(result.error), 1200)}` : ''}\n\n# Turn input\n${cap(input, 2500)}\n\n# Final answer\n${cap(result.output, 4500)}\n\n# Tool observations\n${observationLines(result.observations) || '(none)'}\n\n# Step summary\n${steps || '(none)'}\n\n# Skills loaded this turn\n${loaded.join(', ') || '(none)'}\n\n# Skills recommended for this task\n${recommended.join(', ') || '(none)'}\n\n# Skill index\n${cap(index, 4000)}\n\n# Loaded/recommended skill bodies\n${skillBodies || '(none)'}\n\n# MEMORY.md\n${memory || '(empty)'}\n\n# USER.md\n${user || '(empty)'}`,
    readSlugs,
  };
}

const SYSTEM_PROMPT = `You are the background self-improvement reviewer for a coding agent. You never talk to the user and you never produce a user-facing answer. Your job is to decide whether this turn produced durable knowledge worth saving.

Return JSON only:
{
  "memory": [{"action":"add|patch|remove","target":"memory|user","content":"...","old_text":"..."}],
  "skills": [{"action":"create|patch|write_file","name":"...","category":"...","content":"...","old_string":"...","new_string":"...","file_path":"references/...","file_content":"..."}],
  "notes": "short reason"
}

Memory rules:
- USER.md is for who the user is: name, role, preferences, communication style, recurring goals.
- MEMORY.md is for the environment: project conventions, paths, commands, credentials locations (never secrets), recurring pitfalls, decisions.
- Only save facts that will matter in a future session. Never save one-off task details.
- Prefer patch over add when an existing entry is close. Use exact old_text from the current file.
- Do not invent facts. If nothing is worth saving, return empty arrays.

Skill rules:
- A skill is a reusable procedure for a CLASS of task, not a log of one session.
- Prefer a class-level umbrella skill with always-on rules in SKILL.md and topical depth in references/.
- Order of preference: patch a skill that was loaded this turn, patch an existing umbrella, create a new umbrella.
- Patch only skills whose body is shown above. Use exact old_string from the shown body.
- Put user style preferences into the skill that governs that task, not only into memory.
- Never delete a skill. Never write incident narratives, dates, PR numbers, or file-by-file changelogs.
- Keep descriptions short and trigger-oriented. Keep SKILL.md focused; move long detail to references/.
- If nothing is worth changing, return empty arrays.
- If the turn FAILED, record the root cause and the corrected procedure as a skill patch or a concise memory entry. Do not record incident narratives, blame, or one-off dates.`;

function parseReview(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return {
      memory: Array.isArray(value.memory) ? value.memory : [],
      skills: Array.isArray(value.skills) ? value.skills : [],
      notes: String(value.notes || '').slice(0, 500),
    };
  } catch {
    return null;
  }
}

function applyMemory(action) {
  const target = String(action.target || 'memory').toLowerCase();
  const kind = String(action.action || 'add').toLowerCase();
  const content = String(action.content || '').trim();
  if (kind === 'add') {
    if (!content) return { action: kind, target, ok: false, error: 'content required' };
    const result = durableMemory.append(target, content, { source: 'background-review', confidence: 0.7 });
    return { action: kind, target, ok: true, duplicate: result.duplicate };
  }
  if (kind === 'patch') {
    const result = durableMemory.patch(target, action.old_text, content, { source: 'background-review', confidence: 0.7 });
    return { action: kind, target, ok: true, length: result.length };
  }
  if (kind === 'remove') {
    const result = durableMemory.remove(target, action.old_text);
    return { action: kind, target, ok: true, length: result.length };
  }
  if (kind === 'replace') {
    if (!content) return { action: kind, target, ok: false, error: 'content required' };
    const result = durableMemory.write(target, content);
    return { action: kind, target, ok: true, length: result.length };
  }
  return { action: kind, target, ok: false, error: 'unknown memory action' };
}

function applySkill(action, readSlugs = new Set()) {
  const kind = String(action.action || '').toLowerCase();
  const name = String(action.name || '').trim();
  if (!name) return { action: kind, name, ok: false, error: 'name required' };
  if (kind === 'delete') return { action: kind, name, ok: false, error: 'delete is not allowed in review' };
  if (kind === 'patch' || kind === 'edit') {
    const skill = skills.find(name);
    if (!skill) return { action: kind, name, ok: false, error: 'skill not found' };
    if (!readSlugs.has(skill.slug)) return { action: kind, name, ok: false, error: 'read-before-write: skill body was not shown to the reviewer' };
    const result = store.manage({
      action: kind,
      name: skill.slug,
      content: action.content,
      old_string: action.old_string,
      new_string: action.new_string,
      file_path: action.file_path,
    }, { actor: 'agent', forceSkillWrite: true });
    return { action: kind, name: skill.slug, ok: result.ok, error: result.error };
  }
  if (kind === 'create') {
    const content = String(action.content || '').trim();
    if (!content) return { action: kind, name, ok: false, error: 'content required' };
    const result = store.manage({
      action: 'create',
      name,
      category: action.category,
      content,
    }, { actor: 'agent', forceSkillWrite: true });
    return { action: kind, name, ok: result.ok, error: result.error };
  }
  if (kind === 'write_file') {
    const result = store.manage({
      action: 'write_file',
      name,
      file_path: action.file_path,
      file_content: action.file_content,
    }, { actor: 'agent' });
    return { action: kind, name, ok: result.ok, error: result.error };
  }
  return { action: kind, name, ok: false, error: 'unknown skill action' };
}

function applyActions(review, options = {}) {
  if (!review) return { ok: false, error: 'invalid review payload' };
  const readSlugs = new Set(options.readSlugs || []);
  if (options.writeApproval) {
    const staged = store.stage('review', { ...review, readSlugs: Array.from(readSlugs) });
    return { ok: true, staged: true, id: staged.id };
  }
  const memory = [];
  for (const action of review.memory) {
    try { memory.push(applyMemory(action)); } catch (err) { memory.push({ action: action.action, ok: false, error: redactSecrets(err.message) }); }
  }
  const skillResults = [];
  for (const action of review.skills) {
    try { skillResults.push(applySkill(action, readSlugs)); } catch (err) { skillResults.push({ action: action.action, name: action.name, ok: false, error: redactSecrets(err.message) }); }
  }
  return { ok: true, memory, skills: skillResults, notes: review.notes || '' };
}

async function reviewTurn({ input, result, ctx = {} }) {
  const cfg = settings();
  if (!cfg.enabled || ctx.backgroundReview === false || ctx.isSubagent || ctx.planOnly) return { ok: true, skipped: true };
  if (!result) return { ok: true, skipped: true, reason: 'no result' };
  const failed = result.success === false;
  const observations = Array.isArray(result.observations) ? result.observations : [];
  if (!observations.length) return { ok: true, skipped: true, reason: 'no tool observations' };
  const state = readState();
  const turns = (Number(state.turns) || 0) + 1;
  const toolIters = (Number(state.toolIters) || 0) + observations.length;
  const memoryDue = cfg.memoryEvery > 0 && turns - (Number(state.lastMemoryTurn) || 0) >= cfg.memoryEvery;
  const skillDue = failed || (cfg.skillEvery > 0 && toolIters - (Number(state.lastSkillToolIters) || 0) >= cfg.skillEvery);
  writeState({ turns, toolIters, lastActivityAt: Date.now() });
  if (!memoryDue && !skillDue) return { ok: true, skipped: true, reason: 'nudge interval not reached' };

  const digest = buildDigest({ input, result, ctx });
  const prompt = `${digest.text}\n\nReview the turn above. ${failed ? 'This turn FAILED: capture the root cause and the corrected procedure. ' : ''}${memoryDue ? 'Memory review is due. ' : ''}${skillDue ? 'Skill review is due. ' : ''}Return the JSON object now.`;
  let raw;
  try {
    raw = await provider.call(prompt, {
      systemPrompt: SYSTEM_PROMPT,
      role: 'review',
      model: cfg.model || undefined,
      provider: cfg.provider || undefined,
      maxTokens: 1600,
      temperature: 0,
    });
  } catch (err) {
    return { ok: false, skipped: true, error: redactSecrets(err.message) };
  }
  const review = parseReview(raw);
  if (!review) return { ok: false, skipped: true, error: 'reviewer returned no JSON' };
  const applied = applyActions(review, { writeApproval: cfg.writeApproval, readSlugs: digest.readSlugs });
  if (memoryDue) writeState({ lastMemoryTurn: turns });
  if (skillDue) writeState({ lastSkillToolIters: toolIters });
  if (cfg.notify && ctx.onEvent && (applied.memory?.length || applied.skills?.length || applied.staged)) {
    ctx.onEvent({ type: 'background_review', ...applied });
  }
  return applied;
}

function schedule(args) {
  setImmediate(() => {
    reviewTurn(args).catch(() => {});
  });
}

function pending() {
  return store.listPending().filter((item) => item.op === 'review' || item.op === 'memory');
}

function approve(id) {
  const item = store.listPending().find((entry) => entry.id === id);
  if (!item) return { ok: false, error: 'pending review not found' };
  let applied;
  if (item.op === 'memory') {
    try {
      applied = { ok: true, memory: [applyMemory(item.payload)], skills: [] };
    } catch (err) {
      applied = { ok: false, error: redactSecrets(err.message) };
    }
  } else {
    const readSlugs = Array.isArray(item.payload?.readSlugs) ? item.payload.readSlugs : [];
    const review = { ...item.payload };
    delete review.readSlugs;
    applied = applyActions(review, { writeApproval: false, readSlugs });
  }
  store.dropPending(id);
  return applied;
}

function reject(id) {
  return { ok: store.dropPending(id) };
}

module.exports = {
  STATE_FILE,
  settings,
  buildDigest,
  parseReview,
  applyActions,
  reviewTurn,
  schedule,
  pending,
  approve,
  reject,
};
