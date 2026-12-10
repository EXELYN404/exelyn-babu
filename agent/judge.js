'use strict';

const provider = require('../provider/router');
const { redactSecrets } = require('../utils/redact');

function enabled(ctx = {}) {
  return ctx.judge !== false && process.env.EXELYN_JUDGE !== '0';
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
  return `Kamu adalah judge independen untuk task software agent.

TASK USER:
${state.input}

JAWABAN FINAL:
${answer}

LANGKAH TOOL:
${steps || '(tidak ada)'}

OBSERVASI TERAKHIR:
${observations || '(tidak ada)'}

Nilai apakah jawaban benar-benar menyelesaikan task berdasarkan bukti di atas. Jangan menilai gaya bahasa. Jangan mengarang hasil. Kalau task hanya percakapan biasa, pass.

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
  if (!enabled(ctx) || ctx.isSubagent) return { ok: true, skipped: true };
  const minSteps = Math.max(1, Number(process.env.EXELYN_JUDGE_MIN_STEPS) || 2);
  if (!state.steps || state.steps.length < minSteps) return { ok: true, skipped: true };
  const prompt = buildPrompt(state, answer);
  let raw;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Judge timeout')), Number(process.env.EXELYN_JUDGE_TIMEOUT_MS) || 20000);
    });
    raw = await Promise.race([
      provider.call(prompt, {
        systemPrompt: 'Kamu judge kritis. Balas JSON valid saja. Jangan memuji. Jangan mengarang bukti.',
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
  if (!verdict) return { ok: true, skipped: true, error: 'Judge tidak mengembalikan JSON valid.' };
  return verdict;
}

module.exports = { enabled, judgeModel, buildPrompt, parseVerdict, evaluate };
