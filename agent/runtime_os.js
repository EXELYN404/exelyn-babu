'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const attest = require('./attest');
const trajectory = require('./trajectory');
const replay = require('./replay');
const evidence = require('./evidence');
const identity = require('./agent_identity');
const capabilityTokens = require('./capability_tokens');
const contracts = require('./agent_contracts');
const behaviorCI = require('./behavior_ci');
const mission = require('./mission_control');
const hybrid = require('./hybrid_runtime');
const skillSupply = require('./skill_supply');
const policyLearning = require('./policy_learning');
const decisionLedger = require('./decision_ledger');
const worldModel = require('./world_model');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_RUNTIME_DIR ? path.resolve(process.env.EXELYN_RUNTIME_DIR) : path.join(ROOT, 'memory', 'runtime');
const PROOF_DIR = path.join(DIR, 'proofs');

function enabled(ctx = {}) {
  if (process.env.EXELYN_RUNTIME_OS === '0') return false;
  if (ctx.runtimeOS === false) return false;
  if (process.env.NODE_TEST_CONTEXT && process.env.EXELYN_RUNTIME_OS_TEST !== '1') return false;
  return true;
}

function ensure() {
  fs.mkdirSync(PROOF_DIR, { recursive: true });
}

function safeId(value) {
  return String(value || 'run').replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 180);
}

function proofFile(runId) {
  return path.join(PROOF_DIR, `${safeId(runId)}.json`);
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

function newRunId() {
  return `run-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function preview(value, limit = 1200) {
  return redactSecrets(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function beginTurn(input, ctx = {}) {
  if (!enabled(ctx)) return { ctx, runtime: null };
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const runId = ctx.runtimeId || newRunId();
  const proofSession = ctx.proofSession || `runtime-${runId}`;
  const card = identity.ensure({ workspace, runId });
  const token = capabilityTokens.issue({
    runId,
    workspace,
    creationTarget: ctx.creationTarget,
    input,
    identity: card,
    budget: ctx.budget,
  });
  const contract = contracts.create({
    runId,
    goal: input,
    workspace,
    identity: card,
    scope: token.scope,
    requiredProof: true,
  });
  const next = {
    ...ctx,
    runtimeId: runId,
    proofSession,
    runtimeGoal: String(input || ''),
    agentIdentity: card,
    capabilityToken: token,
    runtimeContract: contract,
    autoSkills: ctx.autoSkills === true || process.env.EXELYN_AUTO_SKILLS === '1',
  };
  attest.record({
    type: 'runtime_start',
    data: {
      runId,
      goal: preview(input, 1000),
      workspace,
      identity: card.did,
      contractId: contract.id,
      tokenId: token.id,
    },
  }, { sessionId: proofSession, turnId: runId });
  trajectory.append(runId, { type: 'turn_start', input: preview(input, 2000), workspace, identity: card.did, contractId: contract.id });
  mission.start(next, { input, contract, identity: card });
  if (ctx.onEvent) ctx.onEvent({ type: 'runtime_start', runId, proofSession, contractId: contract.id, identity: card.did });
  return {
    ctx: next,
    runtime: { runId, proofSession, identity: card, token: token.id, contract: contract.id },
  };
}

function beforeTool(name, args = {}, ctx = {}) {
  if (!enabled(ctx) || !ctx.runtimeId) return { ok: true, skipped: true };
  const maxCalls = Number(ctx.capabilityToken?.scope?.maxToolCalls || 0);
  const calls = Number(ctx.runtimeToolCalls || 0) + 1;
  if (maxCalls && calls > maxCalls) {
    return { ok: false, reason: `CAPABILITY TOKEN max tool calls reached: ${maxCalls}.` };
  }
  ctx.runtimeToolCalls = calls;
  const checked = capabilityTokens.check(ctx.capabilityToken, name, args, ctx);
  if (!checked.ok) {
    policyLearning.recordDecision({ tool: name, risk: 'scope', decision: 'deny', reason: checked.reason, args }, ctx);
    mission.toolEnd(ctx, name, false);
    return { ok: false, reason: checked.reason, token: checked };
  }
  const prediction = worldModel.predict(name, args, ctx);
  const gate = worldModel.gate(prediction, ctx);
  if (!gate.ok) {
    policyLearning.recordDecision({ tool: name, risk: prediction.risk, decision: 'deny', reason: gate.reason, args }, ctx);
    mission.toolEnd(ctx, name, false);
    return { ok: false, reason: gate.reason, prediction };
  }
  mission.toolStart(ctx, name, prediction);
  if (ctx.onEvent && (prediction.risk !== 'LOW' || prediction.warnings.length)) {
    ctx.onEvent({ type: 'world_model', tool: name, risk: prediction.risk, warnings: prediction.warnings, summary: prediction.summary });
  }
  return { ok: true, prediction, token: checked };
}

function afterTool(name, args = {}, result = '', ctx = {}, prediction = null) {
  if (!enabled(ctx) || !ctx.runtimeId) return { ok: true, skipped: true };
  const ok = !evidence.failed(result);
  const text = String(result == null ? '' : result);
  const data = {
    argsHash: attest.hash(JSON.stringify(args || {})),
    argsPreview: preview(JSON.stringify(args || {}), 1000),
    resultHash: attest.hash(text),
    resultPreview: preview(text, 1000),
    path: String(args?.path || args?.file || args?.target || '').slice(0, 300),
    command: String(args?.command || args?.cmd || '').slice(0, 500),
    risk: prediction?.risk || '',
  };
  attest.record({ type: 'tool', tool: String(name || ''), ok, data }, { sessionId: ctx.proofSession, turnId: ctx.runtimeId });
  trajectory.append(ctx.runtimeId, {
    type: 'tool',
    tool: String(name || ''),
    ok,
    args: preview(JSON.stringify(args || {}), 1200),
    result: preview(text, 1600),
    risk: prediction?.risk || '',
  });
  behaviorCI.observe(ctx.runtimeId, name, args, result, ctx);
  policyLearning.observeTool(name, args, result, ctx, prediction);
  mission.toolEnd(ctx, name, ok);
  return { ok: true };
}

function finishTurn(input, result = {}, ctx = {}) {
  if (!enabled(ctx) || !ctx.runtimeId) return result;
  const success = result?.success !== false && !result?.blocked;
  const output = String(result?.output || '');
  const finalData = {
    outputHash: attest.hash(output),
    outputPreview: preview(output, 1200),
    error: preview(result?.error || '', 800),
    success,
    blocked: Boolean(result?.blocked),
    savedFiles: Array.isArray(result?.savedFiles) ? result.savedFiles.slice(0, 200) : [],
    steps: Array.isArray(result?.steps) ? result.steps.length : 0,
    observations: Array.isArray(result?.observations) ? result.observations.length : 0,
  };
  attest.record({ type: 'runtime_final', ok: success, data: finalData }, { sessionId: ctx.proofSession, turnId: ctx.runtimeId });
  const entries = attest.entries(ctx.proofSession);
  const manifest = attest.finalize({ sessionId: ctx.proofSession, turnId: ctx.runtimeId }, { success }, entries);
  const verification = attest.verifyEntries(entries, manifest);
  const proof = {
    version: 1,
    runId: ctx.runtimeId,
    sessionId: ctx.proofSession,
    goal: String(input || ctx.runtimeGoal || '').slice(0, 4000),
    workspace: path.resolve(ctx.workspace || process.cwd()),
    createdAt: new Date().toISOString(),
    identity: ctx.agentIdentity || null,
    contractId: ctx.runtimeContract?.id || null,
    manifest,
    entries,
    verified: verification,
    result: finalData,
  };
  const file = proofFile(ctx.runtimeId);
  writeJson(file, proof);

  let replaySummary;
  try {
    replaySummary = replay.snapshot(ctx.runtimeId);
  } catch (err) {
    replaySummary = { ok: false, error: err.message };
  }
  const behavior = behaviorCI.finish(ctx.runtimeId, result, { ...ctx, runtimeGoal: input || ctx.runtimeGoal });
  const fulfillment = contracts.fulfill(ctx.runtimeContract, proof, result);
  identity.recordOutcome(success, proof, ctx);
  const decision = decisionLedger.record({
    runId: ctx.runtimeId,
    goal: input || ctx.runtimeGoal,
    decision: output,
    alternatives: [],
    evidence: entries.map((entry) => `${entry.type}:${entry.tool || ''}:${entry.ok === false ? 'failed' : 'ok'}`),
    outcome: success ? 'success' : (result?.blocked ? 'blocked' : 'failed'),
    proofRoot: manifest?.root || '',
    confidence: success ? 0.8 : 0.4,
  }, ctx);
  const skill = skillSupply.observe(result, proof, ctx);
  const mirror = hybrid.mirror(ctx.runtimeId, {
    proof: file,
    replay: replaySummary?.file,
  }, ctx);
  mission.finish(ctx, result, proof, behavior);

  const proofSummary = {
    ok: verification.ok,
    runId: ctx.runtimeId,
    file,
    root: manifest?.root || '',
    entries: entries.length,
    signatureOk: Boolean(verification.signatureOk),
    manifestOk: Boolean(verification.manifestOk),
  };
  const runtime = {
    enabled: true,
    automatic: true,
    runId: ctx.runtimeId,
    proof: proofSummary,
    replay: replaySummary,
    behavior: behavior ? { ok: behavior.ok, changed: behavior.changed, summary: behavior.summary } : null,
    contract: fulfillment?.contract ? {
      id: fulfillment.contract.id,
      status: fulfillment.contract.status,
      ok: fulfillment.ok,
    } : null,
    identity: {
      did: ctx.agentIdentity?.did || '',
      verified: Boolean(ctx.agentIdentity?.did),
    },
    skill: skill ? { slug: skill.slug, version: skill.version, created: skill.created, updated: skill.updated } : null,
    decision: decision ? { id: decision.id, outcome: decision.outcome } : null,
    mirror: mirror?.ok ? { ok: true, file: mirror.file, root: mirror.root, mode: mirror.mode } : mirror,
    stages: {
      proof: proofSummary.ok,
      capability: true,
      replay: Boolean(replaySummary?.ok),
      behaviorCI: Boolean(behavior?.ok),
      causalLedger: Boolean(decision),
      identity: Boolean(ctx.agentIdentity?.did),
      contract: Boolean(fulfillment?.ok),
      skillSupply: true,
      hybrid: Boolean(mirror?.ok),
      missionControl: true,
      worldModel: true,
      policyLearning: true,
    },
  };
  if (ctx.onEvent) ctx.onEvent({ type: 'runtime_final', ...runtime });
  return { ...result, runtime };
}

function failTurn(input, error, ctx = {}) {
  return finishTurn(input, {
    success: false,
    blocked: true,
    error: String(error?.message || error || 'runtime error'),
    output: '',
    steps: [],
    observations: [],
  }, ctx);
}

function verify(runId) {
  const bundle = readJson(proofFile(runId), null);
  if (!bundle) return { ok: false, error: `Runtime proof not found: ${runId}` };
  const chain = attest.verifyEntries(bundle.entries, bundle.manifest);
  const card = bundle.identity?.signature ? identity.verify(bundle.identity) : { ok: false, error: 'identity card missing' };
  return {
    ok: Boolean(chain.ok && bundle.manifest?.root && bundle.result?.outputHash),
    runId: bundle.runId,
    root: bundle.manifest?.root || '',
    entries: chain.entries,
    signatureOk: Boolean(chain.signatureOk),
    manifestOk: Boolean(chain.manifestOk),
    identity: card,
    contractId: bundle.contractId,
    result: bundle.result,
    file: proofFile(runId),
  };
}

function inspectReplay(runId) {
  return replay.inspect(runId);
}

function listProofs(limit = 20) {
  try {
    return fs.readdirSync(PROOF_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const file = path.join(PROOF_DIR, name);
        const stat = fs.statSync(file);
        return { runId: name.replace(/\.json$/, ''), file, bytes: stat.size, updatedAt: stat.mtime.toISOString() };
      })
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function status(ctx = {}) {
  return {
    enabled: enabled(ctx),
    automatic: true,
    dir: DIR,
    proofs: listProofs(8),
    identity: identity.status(ctx),
    capability: ctx.capabilityToken ? capabilityTokens.describe(ctx.capabilityToken) : null,
    replay: { dir: replay.DIR, recent: replay.list(5) },
    behavior: behaviorCI.status(),
    contracts: contracts.status(),
    skills: skillSupply.status(),
    hybrid: hybrid.status(),
    mission: mission.status(),
    policy: policyLearning.status(ctx),
    decisions: decisionLedger.status(ctx),
    worldModel: { enabled: worldModel.enabled(ctx), mode: 'automatic' },
  };
}

function command(args = '', ctx = {}) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const action = (parts.shift() || 'status').toLowerCase();
  if (action === 'status') return { ok: true, title: 'Runtime OS', body: formatStatus(status(ctx)), value: status(ctx) };
  if (action === 'verify') {
    const runId = parts[0];
    if (!runId) return { ok: false, title: 'Runtime OS', body: 'Use: runtime_os verify <run-id>' };
    const value = verify(runId);
    return { ok: value.ok, title: 'Runtime proof', body: JSON.stringify(value, null, 2), value };
  }
  if (action === 'replay') {
    const runId = parts[0];
    if (!runId) return { ok: false, title: 'Runtime OS', body: 'Use: runtime_os replay <run-id>' };
    const value = inspectReplay(runId);
    return { ok: Boolean(value.ok), title: 'Runtime replay', body: replay.format(value), value };
  }
  if (action === 'policy') {
    const value = policyLearning.suggest(ctx);
    return { ok: true, title: 'Policy learning', body: JSON.stringify(value, null, 2), value };
  }
  if (action === 'identity') {
    const value = identity.status(ctx);
    return { ok: value.verified, title: 'Agent identity', body: JSON.stringify(value, null, 2), value };
  }
  if (action === 'mission') {
    const value = mission.status();
    return { ok: true, title: 'Mission control', body: JSON.stringify(value, null, 2), value };
  }
  return { ok: false, title: 'Runtime OS', body: 'Use: runtime_os status|verify|replay|policy|identity|mission' };
}

function formatStatus(value) {
  const s = value;
  const stages = [
    ['1 proof', s.proofs.length > 0],
    ['2 capability', Boolean(s.capability)],
    ['3 replay', s.replay.recent.length > 0],
    ['4 identity', s.identity.verified],
    ['5 contracts', s.contracts.total > 0],
    ['6 hybrid', s.hybrid.mirrors > 0],
    ['7 world model', s.worldModel.enabled],
  ];
  return [
    `Runtime OS : ${s.enabled ? 'ACTIVE' : 'OFF'} · automatic=${s.automatic}`,
    `Proofs     : ${s.proofs.length} recent · ${s.proofs[0]?.runId || '-'}`,
    `Identity   : ${s.identity.card?.did || '-'} · reputation ${s.identity.reputation?.score ?? 0}`,
    `Contracts  : ${s.contracts.total} · open ${s.contracts.open} · fulfilled ${s.contracts.fulfilled}`,
    `Mission    : ${s.mission.current?.status || '-'} · ${s.mission.current?.lastTool || '-'}`,
    `Policy     : ${s.policy.suggestions.length} suggestions`,
    '',
    ...stages.map(([name, ok]) => `${ok ? '[x]' : '[ ]'} ${name}`),
  ].join('\n');
}

module.exports = {
  DIR,
  PROOF_DIR,
  enabled,
  beginTurn,
  beforeTool,
  afterTool,
  finishTurn,
  failTurn,
  verify,
  inspectReplay,
  listProofs,
  status,
  command,
  formatStatus,
  proofFile,
};
