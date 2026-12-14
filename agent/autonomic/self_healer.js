'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const policy = require('./policy');
const queue = require('./evolution_queue');
const selfModel = require('./self_model');
const sandbox = require('./sandbox');
const telemetry = require('./telemetry');

const TRANSIENT = /timeout|timed out|ECONNRESET|ETIMEDOUT|429|rate.?limit|503|502|504/i;

function fallback(tool, args, error) {
  const text = String(error?.message || error || '');
  if (TRANSIENT.test(text)) {
    return { retry: true, delayMs: 350, reason: 'transient failure; retrying once with backoff' };
  }
  return null;
}

function parseJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(raw); } catch {}
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch {}
  }
  return null;
}

async function generatePatch(proposal, ctx = {}) {
  const files = (proposal.affectedFiles || []).filter((file) => !policy.isRed(file)).slice(0, 6);
  if (!files.length) return null;
  const sources = files.map((file) => {
    try {
      const text = fs.readFileSync(path.join(paths.ROOT, file), 'utf8');
      return `FILE: ${file}\n${text.slice(0, 12000)}`;
    } catch {
      return `FILE: ${file}\n(missing)`;
    }
  }).join('\n\n');
  const prompt = `You are the autonomous code healer for this repository. Fix only the reported failure. Return JSON only.

Failure:
${String(proposal.problem || '').slice(0, 3000)}

Root cause:
${String(proposal.rootCause || '').slice(0, 1000)}

Files:
${sources}

Return this exact shape:
{"changes":[{"path":"relative/path.js","content":"full file content"}],"tests":[{"path":"test/regression-name.test.js","content":"full test file content"}],"summary":"one sentence"}

Rules:
- Only edit the listed files plus new test files.
- Never touch package.json, lockfiles, .env, secrets, CI, migrations, or safety code.
- Add a regression test that fails before the fix and passes after it.
- Do not use network calls, child_process, eval, or process.env.
- Keep the patch minimal.`;

  let raw;
  try {
    if (typeof ctx.callModel === 'function') {
      raw = await ctx.callModel({ prompt, systemPrompt: 'Return strict JSON only.', maxTokens: 3000, temperature: 0.1 });
    } else {
      const provider = require('../../provider/router');
      raw = await provider.call(prompt, { maxTokens: 3000, temperature: 0.1, systemPrompt: 'Return strict JSON only.', model: ctx.model, fast: Boolean(ctx.fast) });
    }
  } catch (error) {
    telemetry.record('heal', { name: proposal.id, ok: false, error: `patch generation failed: ${error.message}` });
    return null;
  }
  const parsed = parseJson(raw?.content || raw);
  if (!parsed || !Array.isArray(parsed.changes) || !parsed.changes.length) return null;
  const changes = parsed.changes.filter((change) => change && change.path && !policy.isRed(change.path));
  if (!changes.length) return null;
  return { changes, tests: Array.isArray(parsed.tests) ? parsed.tests : [], summary: String(parsed.summary || '') };
}

async function heal(proposal, ctx = {}) {
  if (!proposal) return { ok: false, error: 'proposal required' };
  if (!proposal.changes?.length && !proposal.patch) {
    const generated = await generatePatch(proposal, ctx);
    if (generated) {
      proposal.changes = generated.changes;
      proposal.tests = generated.tests;
      proposal.proposedChange = generated.summary || proposal.proposedChange;
    }
  }
  if (!proposal.changes?.length && !proposal.patch) {
    queue.update(proposal.id, { status: 'failed', result: { ok: false, error: 'no concrete patch could be generated' } });
    return { ok: false, needsPatch: true, reason: 'no concrete patch could be generated' };
  }
  queue.update(proposal.id, { status: 'running' });
  const result = await sandbox.runProposal(proposal, ctx);
  if (result.ok) {
    const model = selfModel.read() || {};
    selfModel.update({
      evolutionCount: (Number(model.evolutionCount) || 0) + 1,
      lastEvolution: {
        id: proposal.id,
        at: new Date().toISOString(),
        kind: proposal.kind,
        files: result.files,
        proof: result.gate?.proof?.root || '',
      },
    });
    queue.update(proposal.id, { status: 'done', result });
    telemetry.record('heal', { name: proposal.id, ok: true, data: { files: result.files, proof: result.gate?.proof } });
  } else if (result.requiresHuman) {
    queue.update(proposal.id, { status: 'waiting_human', requiresHuman: true, result });
  } else if (result.dirtyTree) {
    queue.update(proposal.id, { status: 'waiting_clean', result });
  } else {
    queue.fail(proposal.id, result.reason || result.error || 'healing failed');
  }
  return result;
}

async function autoHeal(proposal, ctx = {}) {
  if (!proposal) return { ok: false };
  if ((proposal.requiresHuman || proposal.zone === 'red') && !proposal.approvedBy) {
    queue.update(proposal.id, { status: 'waiting_human', requiresHuman: true });
    return { ok: false, requiresHuman: true };
  }
  if (!policy.canAuto(proposal.zone) && !proposal.approvedBy) {
    queue.update(proposal.id, { status: 'waiting_human', result: { ok: false, error: 'autonomic is frozen' } });
    return { ok: false, frozen: true };
  }
  return heal(proposal, ctx);
}

module.exports = { fallback, generatePatch, heal, autoHeal, parseJson };
