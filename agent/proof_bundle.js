'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MEDIA_TYPE = 'application/vnd.exelyn.proof+json';
const VERSION = 1;

function attest() {
  return require('./attest');
}

function clean(value, max = 500) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function digest(value) {
  return attest().hash(typeof value === 'string' ? value : attest().stable(value));
}

function outputHash(value) {
  return digest(String(value == null ? '' : value));
}

function summarizeResult(result = {}) {
  const observations = Array.isArray(result.observations) ? result.observations : [];
  const savedFiles = Array.isArray(result.savedFiles) ? result.savedFiles : [];
  const evidence = result.evidence && typeof result.evidence === 'object'
    ? {
      seq: evidenceSeq(result.evidence),
      entries: Array.isArray(result.evidence.entries) ? result.evidence.entries.length : 0,
      lastMutation: result.evidence.lastMutation || null,
      lastVerification: result.evidence.lastVerification || null,
      lastWebAudit: result.evidence.lastWebAudit || null,
      lastWebVerify: result.evidence.lastWebVerify || null,
    }
    : null;
  return {
    success: result.success !== false,
    blocked: result.blocked === true,
    error: clean(result.error, 1200),
    output: String(result.output || ''),
    steps: Array.isArray(result.steps) ? result.steps.length : 0,
    savedFiles: savedFiles.map(String).slice(0, 80),
    observations: observations.slice(-60).map((item) => ({
      step: Number(item.step) || 0,
      tool: String(item.tool || ''),
      ok: item.ok !== false,
      args: clean(JSON.stringify(item.args || {}), 400),
      result: clean(item.result, 500),
    })),
    evidence,
    usage: result.usage && typeof result.usage === 'object' ? result.usage : null,
    model: result.model || null,
  };
}

function evidenceSeq(evidence) {
  return Number(evidence.seq) || (Array.isArray(evidence.entries) ? evidence.entries.length : 0);
}

function environment() {
  let version = '';
  try { version = require('../package.json').version; } catch {}
  return {
    runtime: 'exelyn-babu',
    version,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  };
}

function recordEvent(task, event = {}, options = {}) {
  if (!task?.metadata?.proofSession || !event?.type) return null;
  const type = String(event.type);
  if (!['start', 'tool_start', 'tool_result', 'final', 'blocked'].includes(type)) return null;
  const args = event.args && typeof event.args === 'object' ? event.args : {};
  const data = {
    taskId: task.id,
    sessionId: task.metadata.sessionId || '',
    ok: event.ok == null ? null : Boolean(event.ok),
    step: event.step ?? null,
    durationMs: Number(event.durationMs) || null,
    tool: event.tool || '',
    argsHash: Object.keys(args).length ? digest(args) : '',
    path: clean(args.path || args.file || args.to || '', 300),
    command: clean(args.command || args.cmd || '', 500),
    resultHash: event.result == null ? '' : digest(String(event.result)),
    resultChars: event.result == null ? 0 : String(event.result).length,
    resultPreview: clean(event.result, 500),
  };
  if (type === 'start') {
    data.inputHash = digest(String(event.input || task.input || ''));
    data.workspaceHash = digest(String(options.workspace || task.metadata.workspace || ''));
  }
  if (type === 'final' || type === 'blocked') {
    const summary = task.metadata.resultSummary || {};
    data.outputHash = outputHash(event.output || summary.output || '');
    data.outputChars = String(event.output || summary.output || '').length;
    data.savedFilesHash = digest(summary.savedFiles || []);
    data.evidenceHash = digest(summary.evidence || null);
    data.steps = Number(summary.steps) || 0;
    data.status = event.type === 'blocked' ? 'blocked' : (event.ok === false ? 'failed' : 'completed');
  }
  try {
    return attest().record({
      type: `a2a_${type}`,
      tool: data.tool,
      ok: data.ok,
      step: data.step,
      data,
    }, {
      sessionId: task.metadata.proofSession,
      turnId: task.id,
    });
  } catch {
    return null;
  }
}

function create(task, options = {}) {
  const sessionId = task?.metadata?.proofSession;
  if (!sessionId) return { ok: false, error: 'Task has no proof session.' };
  const state = task.status?.state || '';
  const completed = state === 'TASK_STATE_COMPLETED';
  if (!attest().entries(sessionId).length) {
    recordEvent(task, { type: 'final', ok: completed, output: task.metadata.output || '' }, options);
  }
  const manifest = attest().finalize({ sessionId }, { success: completed });
  const entries = attest().entries(sessionId);
  if (!manifest || !entries.length) return { ok: false, error: 'No attested entries were recorded.' };

  const summary = task.metadata.resultSummary || {};
  const output = String(task.metadata.output || summary.output || '');
  const bundle = {
    version: VERSION,
    type: MEDIA_TYPE,
    taskId: task.id,
    contextId: task.contextId,
    sessionId,
    createdAt: new Date().toISOString(),
    state,
    ok: completed,
    manifest,
    entries,
    result: {
      outputHash: outputHash(output),
      outputChars: output.length,
      outputPreview: clean(output, 1500),
      steps: Number(summary.steps) || 0,
      savedFiles: Array.isArray(summary.savedFiles) ? summary.savedFiles : [],
      evidence: summary.evidence || null,
      usage: summary.usage || null,
      error: summary.error || '',
    },
    environment: environment(),
    verifier: {
      algorithm: 'ed25519',
      chain: 'sha256',
      canonical: 'json-stable',
      mediaType: MEDIA_TYPE,
    },
  };
  const unsignedBundle = { ...bundle };
  bundle.proofHash = digest(unsignedBundle);
  bundle.bundleSignature = attest().sign(bundle.proofHash);
  return { ok: true, bundle };
}

function verify(bundle) {
  const errors = [];
  if (!bundle || typeof bundle !== 'object') return { ok: false, errors: ['Proof bundle is missing.'] };
  if (bundle.version !== VERSION) errors.push(`Unsupported proof version: ${bundle.version}`);
  if (bundle.type !== MEDIA_TYPE) errors.push(`Unexpected proof media type: ${bundle.type}`);
  const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
  const manifest = bundle.manifest;
  if (!entries.length) errors.push('Proof has no entries.');
  if (!manifest || typeof manifest !== 'object') errors.push('Proof manifest is missing.');
  if (errors.length) return { ok: false, errors, present: true };

  let prev = '';
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      errors.push('Proof entry is invalid.');
      break;
    }
    if (entry.prev !== prev) {
      errors.push(`Hash chain broken at sequence ${entry.seq}.`);
      break;
    }
    const payload = {
      ts: entry.ts,
      sessionId: entry.sessionId,
      turnId: entry.turnId,
      type: entry.type,
      tool: entry.tool,
      ok: entry.ok,
      step: entry.step,
      dataHash: entry.dataHash,
    };
    if (attest().hash(`${prev}${attest().stable(payload)}`) !== entry.hash) {
      errors.push(`Invalid hash at sequence ${entry.seq}.`);
      break;
    }
    if (entry.data != null && attest().hash(attest().stable({
      type: entry.type,
      tool: entry.tool,
      ok: entry.ok,
      step: entry.step,
      data: entry.data,
    })) !== entry.dataHash) {
      errors.push(`Invalid data hash at sequence ${entry.seq}.`);
      break;
    }
    prev = entry.hash;
  }

  if (manifest.root !== prev) errors.push('Manifest root does not match the entry chain.');
  if (Number(manifest.entries) !== entries.length) errors.push('Manifest entry count does not match the proof.');
  let signatureOk = false;
  try {
    const unsigned = { ...manifest };
    delete unsigned.signature;
    signatureOk = crypto.verify(
      null,
      Buffer.from(attest().stable(unsigned)),
      crypto.createPublicKey(manifest.publicKey),
      Buffer.from(manifest.signature, 'base64')
    );
  } catch (err) {
    errors.push(`Signature verification failed: ${err.message}`);
  }
  if (!signatureOk) errors.push('Manifest signature is invalid.');

  const finalEntry = [...entries].reverse().find((entry) => /a2a_(final|blocked)$/.test(String(entry.type)));
  if (finalEntry?.data) {
    if (bundle.result?.outputHash && finalEntry.data.outputHash && bundle.result.outputHash !== finalEntry.data.outputHash) {
      errors.push('Result output hash does not match the attested final event.');
    }
    if (bundle.result?.savedFiles && finalEntry.data.savedFilesHash) {
      if (digest(bundle.result.savedFiles) !== finalEntry.data.savedFilesHash) errors.push('Saved file list does not match the attested final event.');
    }
  }
  if (bundle.proofHash) {
    const unsignedBundle = { ...bundle };
    delete unsignedBundle.proofHash;
    delete unsignedBundle.bundleSignature;
    const expected = digest(unsignedBundle);
    if (expected !== bundle.proofHash) errors.push('Proof bundle digest is invalid.');
    if (!bundle.bundleSignature) errors.push('Proof bundle signature is missing.');
    else if (!attest().verifyValue(bundle.proofHash, bundle.bundleSignature, manifest.publicKey)) errors.push('Proof bundle signature is invalid.');
  }
  return {
    ok: errors.length === 0,
    present: true,
    errors,
    taskId: bundle.taskId,
    sessionId: bundle.sessionId,
    entries: entries.length,
    root: prev,
    signatureOk,
    manifestOk: manifest.root === prev,
  };
}

function proofArtifact(task) {
  const artifacts = Array.isArray(task?.artifacts) ? task.artifacts : [];
  return artifacts.find((artifact) => artifact?.metadata?.mediaType === MEDIA_TYPE
    || artifact?.name === 'proof'
    || artifact?.parts?.some((part) => part?.data?.type === MEDIA_TYPE)) || null;
}

function bundleFromTask(task) {
  const artifact = proofArtifact(task);
  if (!artifact) return null;
  for (const part of artifact.parts || []) {
    if (part?.data && typeof part.data === 'object') return part.data;
    if (part?.text) {
      try { return JSON.parse(part.text); } catch {}
    }
  }
  return null;
}

function verifyTask(task) {
  const bundle = bundleFromTask(task);
  if (!bundle) return { ok: false, present: false, errors: ['Task has no proof artifact.'] };
  return verify(bundle);
}

function addProofArtifact(task, options = {}) {
  const created = create(task, options);
  if (!created.ok) {
    task.metadata = task.metadata || {};
    task.metadata.proof = { ok: false, error: created.error };
    return { ok: false, error: created.error };
  }
  const bundle = created.bundle;
  const artifact = {
    artifactId: `proof-${task.id}`,
    name: 'proof',
    description: 'Signed, replayable execution proof for this A2A task.',
    metadata: { mediaType: MEDIA_TYPE, version: VERSION },
    parts: [{ data: bundle }],
  };
  task.artifacts = [...(task.artifacts || []), artifact];
  task.metadata = task.metadata || {};
  task.metadata.proof = {
    ok: true,
    artifactId: artifact.artifactId,
    mediaType: MEDIA_TYPE,
    root: bundle.manifest.root,
    entries: bundle.entries.length,
    signatureOk: true,
    proofHash: bundle.proofHash,
  };
  try {
    const dir = process.env.EXELYN_A2A_PROOF_DIR
      ? path.resolve(process.env.EXELYN_A2A_PROOF_DIR)
      : path.resolve(__dirname, '..', 'memory', 'a2a', 'proofs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${task.id}.json`), `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
  } catch {}
  return { ok: true, artifact, bundle };
}

module.exports = {
  MEDIA_TYPE,
  VERSION,
  clean,
  digest,
  outputHash,
  summarizeResult,
  environment,
  recordEvent,
  create,
  verify,
  proofArtifact,
  bundleFromTask,
  verifyTask,
  addProofArtifact,
};
