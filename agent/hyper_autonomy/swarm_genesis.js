'use strict';

const path = require('path');
const paths = require('./paths');
const metrics = require('./metrics');

const ROLE_LIMIT = 4;
const DEFAULT_TIMEOUT_MS = 120000;
const BLOCK = /\b(?:BLOCK|REJECT|FAIL|VULNERAB\w*|INSECURE|BROKEN)\b|CRITICAL\s*[:\-]|critical\s+(?:vulnerab|issue|bug)/i;

function domains(task) {
  const text = String(task || '');
  const found = [];
  if (/\b(?:backend|api|server|database|schema|auth|worker|queue|node|express)\b/i.test(text)) found.push('backend');
  if (/\b(?:frontend|ui|ux|react|next|vue|svelte|css|tailwind|component|page)\b/i.test(text)) found.push('frontend');
  if (/\b(?:security|audit|vulnerab|secret|permission|auth|encrypt|injection)\b/i.test(text)) found.push('security');
  if (/\b(?:test|qa|coverage|regression|unit|integration|e2e)\b/i.test(text)) found.push('testing');
  if (/\b(?:docs?|readme|openapi|swagger|documentation)\b/i.test(text)) found.push('docs');
  return found;
}

function synthesize(task, ctx = {}) {
  const found = domains(task);
  const roles = [
    {
      name: 'architect',
      title: 'Architect',
      scope: ['read'],
      prompt: `Design the smallest safe architecture for this task. Identify boundaries, risks, and a verification plan.\n\nTask: ${task}`,
    },
    {
      name: 'implementer',
      title: 'Implementer',
      scope: ['read', 'write'],
      prompt: `Implement the requested change. Return the concrete patch or file changes plus a short verification note.\n\nTask: ${task}`,
    },
  ];
  if (found.includes('security') || ctx.risk === 'high' || /\b(?:auth|token|secret|payment|permission)\b/i.test(task)) {
    roles.push({
      name: 'security',
      title: 'Adversarial Security Reviewer',
      scope: ['read'],
      prompt: `Review the implementation adversarially. Look for injection, secret leakage, unsafe permissions, and missing authorization. Start with BLOCK if it is unsafe.\n\nTask: ${task}`,
    });
  }
  if (found.includes('testing') || found.length >= 2 || ctx.risk === 'high') {
    roles.push({
      name: 'qa',
      title: 'QA Verifier',
      scope: ['read'],
      prompt: `Verify the implementation against the task. Identify missing tests, regressions, and edge cases. Start with BLOCK if it is not verifiable.\n\nTask: ${task}`,
    });
  }
  const selected = roles.slice(0, Math.max(2, Math.min(ROLE_LIMIT, Number(ctx.maxAgents) || ROLE_LIMIT)));
  return { task: String(task || ''), domains: found, roles: selected, createdAt: new Date().toISOString() };
}

function consensus(results) {
  const blockers = [];
  for (const result of results) {
    if (!result || result.role === 'implementer') continue;
    if (result.ok === false) {
      blockers.push({ role: result.role, reason: String(result.error || 'reviewer did not complete').slice(0, 800) });
      continue;
    }
    const text = String(result.output || '');
    if (BLOCK.test(text)) blockers.push({ role: result.role, reason: text.slice(0, 800) });
  }
  const implementer = results.find((item) => item.role === 'implementer');
  const approved = Boolean(implementer && implementer.ok !== false && blockers.length === 0);
  return {
    approved,
    blockers,
    final: approved ? String(implementer.output || '') : '',
    reason: approved ? 'adversarial reviewers approved the implementation' : (blockers[0]?.reason || 'implementer did not produce a result'),
  };
}

function roleTimeout(options = {}) {
  return Math.max(10, Number(options.timeoutMs) || Number(process.env.EXELYN_HYPER_SWARM_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function providerRunner(agent, ctx = {}) {
  const provider = require('../../provider/router');
  const text = await provider.call(agent.prompt, {
    role: agent.name === 'architect' ? 'planner' : (agent.name === 'implementer' ? 'builder' : 'checker'),
    maxTokens: Number(ctx.maxTokens) || 1800,
    temperature: 0.2,
  });
  return { output: text };
}

async function run(options = {}) {
  if (!paths.enabled()) return { ok: false, skipped: true, reason: 'hyper autonomy disabled' };
  const workspace = paths.root(options.workspace);
  const f = paths.ensure(workspace);
  const runId = options.runId || paths.id('swarm');
  const plan = synthesize(options.task || '', { ...options, maxAgents: options.maxAgents });
  const runner = typeof options.runner === 'function'
    ? options.runner
    : (options.useProvider ? providerRunner : null);
  if (!runner) {
    return { ok: false, skipped: true, reason: 'no swarm runner configured', plan, runId };
  }

  const results = [];
  const timeout = roleTimeout(options);
  try {
    for (const role of plan.roles) {
      const startedAt = Date.now();
      try {
        const value = await withTimeout(Promise.resolve(runner({ ...role, runId, task: plan.task }, options.ctx || {})), timeout, role.name);
        const output = typeof value === 'string' ? value : String(value?.output || value?.text || '');
        results.push({
          role: role.name,
          title: role.title,
          scope: role.scope,
          ok: value?.ok !== false && Boolean(output),
          output: output.slice(0, 12000),
          durationMs: Date.now() - startedAt,
          files: Array.isArray(value?.files) ? value.files.slice(0, 100) : [],
        });
      } catch (error) {
        results.push({ role: role.name, title: role.title, ok: false, output: '', error: String(error.message || error), durationMs: Date.now() - startedAt });
      }
    }
  } finally {
    // Ephemeral agents are descriptors only; there is no persistent process to kill.
    plan.teardown = new Date().toISOString();
  }

  const decision = consensus(results);
  const summary = {
    version: 1,
    runId,
    task: plan.task.slice(0, 2000),
    domains: plan.domains,
    roles: plan.roles.map((role) => ({ name: role.name, title: role.title, scope: role.scope })),
    results: results.map((item) => ({
      role: item.role,
      ok: item.ok,
      error: item.error || '',
      durationMs: item.durationMs,
      outputPreview: String(item.output || '').slice(0, 1200),
      files: item.files || [],
    })),
    consensus: { approved: decision.approved, reason: decision.reason, blockers: decision.blockers },
    teardown: plan.teardown,
    createdAt: plan.createdAt,
  };
  paths.writeJson(path.join(f.swarms, `${runId}.json`), summary);
  metrics.bump(workspace, 'swarmRuns');
  if (decision.approved) metrics.bump(workspace, 'swarmConsensus');
  return {
    ok: decision.approved,
    runId,
    approved: decision.approved,
    final: decision.final,
    consensus: decision,
    plan,
    results,
    teardown: plan.teardown,
    file: path.join(f.swarms, `${runId}.json`),
  };
}

module.exports = { run, synthesize, consensus, providerRunner, domains, roleTimeout, withTimeout };
