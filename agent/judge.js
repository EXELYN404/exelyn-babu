'use strict';

const crypto = require('crypto');
const provider = require('../provider/router');
const { redactSecrets } = require('../utils/redact');

const cache = new Map();
const MUTATING = /^(?:write_file|edit_file|apply_patch|multi_edit|run_command|run_script|bash|shell|exec|execute|git_commit|git_push|delete_file)$/i;

function enabled(ctx = {}) {
  return ctx.judge !== false;
}

function hasMutation(state = {}) {
  return (state.steps || []).some((step) => MUTATING.test(String(step.role || '')) && step.status !== 'failed')
    || (state.observations || []).some((item) => MUTATING.test(String(item.tool || '')));
}

function hasPassingVerification(state = {}) {
  const latest = [...(state.observations || [])].reverse().find((item) => item.tool === 'verify');
  return Boolean(latest && /^(?:Verification passed|Verifikasi lulus)/i.test(String(latest.result || '')));
}

function shouldEvaluate(state, ctx = {}) {
  const fast = ctx.judgeFast !== false && process.env.EXELYN_JUDGE_FAST !== '0';
  if (!enabled(ctx) || ctx.isSubagent || ctx.planOnly || ctx.judgeFast === false) return false;
  if ((state.steps || []).length < Math.max(1, Number(process.env.EXELYN_JUDGE_MIN_STEPS) || 2)) return false;
  if (fast && hasPassingVerification(state)) return false;
  if (ctx.judgeChat === false && !hasMutation(state) && !state.judgeFeedback) return false;
  return true;
}

function judgeModel() {
  return process.env.EXELYN_JUDGE_MODEL || provider.getModel('checker');
}

function buildPrompt(state, answer) {
  const steps = (state.steps || [])
    .map((step, index) => `${index + 1}. ${step.role} [${step.status}] ${step.summary || ''}`.slice(0, 500))
    .join('\n');
  const observations = (state.observations || [])
    .slice(-8)
    .map((item) => `- ${item.tool}: ${String(item.result || '').slice(0, 900)}`)
    .join('\n');
  const contract = state.taskContract || {};
  const memory = state.workingMemory || {};
  const frame = state.taskFrame || {};
  const acceptance = Array.isArray(frame.acceptance) ? frame.acceptance : [];
  return `You are an independent judge for a software agent task.

TASK USER (verbatim):
${state.input}

ACTIVE GOAL:
${memory.goal || '(none)'}

RECENT USER REQUESTS:
${(memory.requests || []).slice(-4).map((item) => `- ${item}`).join('\n') || '(none)'}

TASK CONTRACT:
${contract.newProject ? `NEW PROJECT at ${contract.target || '(target unknown)'}. Existing files do not count; new files under the target and a passing verification are required.` : '(not a new project)'}
Created files this turn: ${(state.createdFiles || []).join(', ') || '(none)'}

ACCEPTANCE CRITERIA:
${acceptance.length ? acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n') : '(none beyond the task text)'}

JAWABAN FINAL:
${answer}

LANGKAH TOOL:
${steps || '(none)'}

OBSERVASI TERAKHIR:
${observations || '(none)'}

Judge whether the answer actually completes the task based on the evidence above. Check every acceptance criterion and list any that are unmet. Do not judge writing style. Do not invent results. If the task is ordinary conversation, pass.

Balas HANYA JSON:
{"verdict":"pass"|"fail","reason":"...","missing":["..."]}`;
}

function parseVerdict(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    const verdict = String(value.verdict || '').toLowerCase();
    if (verdict !== 'pass' && verdict !== 'fail') return null;
    return {
      ok: verdict === 'pass',
      verdict,
      reason: String(value.reason || '').slice(0, 1200),
      missing: Array.isArray(value.missing) ? value.missing.map(String).slice(0, 8) : [],
    };
  } catch {
    return null;
  }
}

async function evaluate(state, answer, ctx = {}) {
  if (!shouldEvaluate(state, ctx)) return { ok: true, skipped: true };
  if (state.taskContract?.newProject && !(state.createdFiles || []).length) {
    return {
      ok: false,
      verdict: 'fail',
      reason: 'new project request has no newly created files; existing workspace files are not the deliverable.',
      missing: ['create new project files under the target', 'run verification after the last change'],
    };
  }
  const prompt = buildPrompt(state, answer);
  const cacheKey = crypto.createHash('sha256').update(`${state.input}\n${answer}`).digest('hex');
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < 600000) return { ...cached.value, cached: true };
  let raw;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Judge timeout')), Number(process.env.EXELYN_JUDGE_TIMEOUT_MS) || 4000);
    });
    raw = await Promise.race([
      provider.call(prompt, {
        systemPrompt: 'You are a critical judge. reply with valid JSON only. Do not praise. Do not invent evidence.',
        model: judgeModel(),
        role: 'checker',
        provider: process.env.EXELYN_JUDGE_PROVIDER || undefined,
        maxTokens: 600,
        temperature: 0,
      }),
      timeout,
    ]);
  } catch (err) {
    return { ok: true, skipped: true, error: redactSecrets(err.message) };
  } finally {
    clearTimeout(timer);
  }
  const verdict = parseVerdict(raw);
  if (!verdict) return { ok: true, skipped: true, error: 'Judge did not return valid JSON.' };
  cache.set(cacheKey, { at: Date.now(), value: verdict });
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return verdict;
}

module.exports = { enabled, shouldEvaluate, hasMutation, hasPassingVerification, judgeModel, buildPrompt, parseVerdict, evaluate };
