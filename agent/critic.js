'use strict';

const CACHE = new Map();

function num(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function settings(ctx = {}) {
  return {
    enabled: ctx.critic !== false && process.env.EXELYN_CRITIC !== '0',
    threshold: Math.min(1, Math.max(0.1, Number(process.env.EXELYN_CRITIC_THRESHOLD) || 0.72)),
    maxIterations: num('EXELYN_CRITIC_ITERATIONS', 3),
    timeoutMs: num('EXELYN_CRITIC_TIMEOUT_MS', 8000),
  };
}

const NON_PROGRESS = new Set(['todo_write', 'todo_read', 'todo_update', 'todo_clear', 'clarify', 'plan', 'protocol', 'judge', 'lsp', 'todo_gate', 'action_gate', 'verify']);
const MUTATING = new Set(['write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file', 'delete_file', 'undo_edit', 'apply_patch', 'insert_file', 'multi_edit', 'replace_in_files', 'run_command', 'run_script', 'shell_session', 'git_commit', 'git_push']);

function pendingTodos(state) {
  return (state.todos || []).filter((todo) => todo && todo.status !== 'done' && todo.status !== 'blocked');
}

function progressSteps(state) {
  return (state.steps || []).filter((step) => step && step.role && !NON_PROGRESS.has(step.role));
}

function failedSteps(state) {
  return (state.steps || []).filter((step) => step && step.status === 'failed');
}

function verification(state) {
  const item = [...(state.observations || [])].reverse().find((entry) => entry && entry.tool === 'verify');
  if (!item) return null;
  return { ok: /^(?:Verification passed|Verifikasi lulus)/i.test(String(item.result || '')), result: String(item.result || '') };
}

function heuristic(state, answer) {
  const text = String(answer || '').trim();
  const reasons = [];
  let score = 1;
  if (!text) {
    return { score: 0, reasons: ['empty answer'], missing: ['write the final answer'] };
  }
  const progress = progressSteps(state);
  const hasMutation = progress.some((step) => MUTATING.has(String(step.role || '')));
  const actionLike = hasMutation || state.mustAct || pendingTodos(state).length > 0 || (state.observations || []).length > 0;
  if (!actionLike) return { score: 1, reasons: [], missing: [] };

  const pending = pendingTodos(state);
  if (pending.length) {
    score -= Math.min(0.5, pending.length * 0.22);
    reasons.push(`${pending.length} todo not complete`);
  }
  const failures = failedSteps(state);
  if (failures.length) {
    const last = failures[failures.length - 1];
    const index = (state.steps || []).indexOf(last);
    const recovery = (state.steps || []).slice(index + 1).some((step) => step && step.status === 'done');
    if (!recovery) {
      score -= 0.38;
      reasons.push(`tool terakhir failed: ${last.role}`);
    }
  }
  const verify = verification(state);
  if (verify && !verify.ok) {
    score -= 0.5;
    reasons.push('verifikasi not yet lulus');
  }
  if (hasMutation && !progress.some((step) => step && step.status === 'done')) {
    score -= 0.35;
    reasons.push('none yet langkah that succeeded');
  }
  if (hasMutation && text.length < 40) {
    score -= 0.15;
    reasons.push('laporan result terlalu tipis');
  }
  if (/\b(akan|sedang|masih proses|proses berjalan|nanti saya|selanjutnya saya)\b/i.test(text) && !/\b(gagal|blocker|tidak bisa|error)\b/i.test(text)) {
    score -= 0.2;
    reasons.push('jawaban still berupa rencana');
  }
  if (/\b(TODO|FIXME|placeholder|belum diimplementasikan)\b/i.test(text)) {
    score -= 0.15;
    reasons.push('jawaban menyisakan placeholder');
  }
  score = Math.max(0, Math.min(1, score));
  return {
    score: Math.round(score * 100) / 100,
    reasons,
    missing: reasons.slice(0, 5),
    hasMutation,
    progress: progress.length,
  };
}

function parseScore(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    const score = Number(value.score);
    if (!Number.isFinite(score)) return null;
    return {
      score: Math.max(0, Math.min(1, score)),
      reasons: Array.isArray(value.reasons) ? value.reasons.map(String).slice(0, 8) : [],
      missing: Array.isArray(value.missing) ? value.missing.map(String).slice(0, 8) : [],
    };
  } catch {
    return null;
  }
}

async function llmScore(state, answer, ctx, base) {
  if (!base.hasMutation || process.env.EXELYN_CRITIC_LLM !== '1') return null;
  const key = require('crypto').createHash('sha256').update(`${state.input}\n${answer}`).digest('hex');
  const cached = CACHE.get(key);
  if (cached && Date.now() - cached.at < 300000) return cached.value;
  const prompt = `Evaluate whether the following agent answer actually completes the task, based on tool evidence. Do not judge writing style.

TASK:
${String(state.input || '').slice(0, 4000)}

JAWABAN:
${String(answer || '').slice(0, 5000)}

LANGKAH:
${(state.steps || []).slice(-24).map((step) => `${step.role} [${step.status}] ${String(step.summary || '').slice(0, 240)}`).join('\n') || '(none)'}

OBSERVASI:
${(state.observations || []).slice(-10).map((item) => `${item.tool}: ${String(item.result || '').slice(0, 700)}`).join('\n') || '(none)'}

Balas JSON: {"score":0..1,"reasons":["..."],"missing":["..."]}`;
  let timer;
  try {
    const provider = require('../provider/router');
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('critic timeout')), settings(ctx).timeoutMs);
      timer.unref?.();
    });
    const raw = await Promise.race([
      provider.call(prompt, {
        systemPrompt: 'You are a strict and factual critic. Reply with valid JSON only.',
        role: 'critic',
        model: process.env.EXELYN_CRITIC_MODEL || undefined,
        maxTokens: 500,
        temperature: 0,
      }),
      timeout,
    ]);
    const parsed = parseScore(raw);
    if (parsed) {
      CACHE.set(key, { at: Date.now(), value: parsed });
      if (CACHE.size > 80) CACHE.delete(CACHE.keys().next().value);
    }
    return parsed;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function evaluate(state, answer, ctx = {}) {
  const cfg = settings(ctx);
  if (!cfg.enabled || ctx.planOnly) return { ok: true, skipped: true, score: 1 };
  const base = heuristic(state, answer);
  const llm = await llmScore(state, answer, ctx, base);
  const score = llm ? Math.min(base.score, llm.score) : base.score;
  const reasons = Array.from(new Set([...(base.reasons || []), ...((llm && llm.reasons) || [])]));
  const missing = Array.from(new Set([...(base.missing || []), ...((llm && llm.missing) || [])]));
  return {
    ok: score >= cfg.threshold,
    skipped: false,
    score,
    threshold: cfg.threshold,
    reasons,
    missing,
    source: llm ? 'llm+heuristic' : 'heuristic',
  };
}

function shouldRefine(state, result, ctx = {}) {
  const cfg = settings(ctx);
  if (!cfg.enabled || result?.ok !== false) return false;
  if ((state.criticIterations || 0) >= cfg.maxIterations) return false;
  return Boolean(result.missing?.length || result.reasons?.length);
}

function followup(result) {
  return [
    `Critic menilai result this not complete (skor ${Math.round((result.score || 0) * 100)}%, ambang ${Math.round((result.threshold || 0.72) * 100)}%).`,
    ...(result.reasons || []).map((reason) => `- ${reason}`),
    '',
    'Fix the gaps above with real tool evidence. Do not repeat completed work, do not claim completion without verification, then give a concise final result.',
  ].join('\n');
}

module.exports = { settings, heuristic, evaluate, shouldRefine, followup, parseScore, pendingTodos };
