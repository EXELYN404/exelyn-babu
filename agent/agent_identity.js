'use strict';

const fs = require('fs');
const path = require('path');
const attest = require('./attest');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_IDENTITY_DIR ? path.resolve(process.env.EXELYN_IDENTITY_DIR) : path.join(ROOT, '.exelyn', 'identity');
const CARD_FILE = path.join(DIR, 'card.json');
const REPUTATION_FILE = path.join(DIR, 'reputation.json');

function ensureDir() {
  fs.mkdirSync(DIR, { recursive: true });
}

function didFor(publicKey) {
  return `did:exelyn:${attest.hash(publicKey).slice(0, 40)}`;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir();
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function ensure(ctx = {}) {
  const publicKey = attest.publicKeyPem();
  const did = didFor(publicKey);
  const existing = readJson(CARD_FILE, null);
  if (existing && existing.did === did && verify(existing).ok) return existing;
  const card = {
    version: 1,
    did,
    name: 'Exelyn Agent',
    kind: 'autonomous-runtime',
    createdAt: new Date().toISOString(),
    publicKey,
    capabilities: [
      'proof-carrying-runtime',
      'capability-tokens',
      'deterministic-replay',
      'behavior-ci',
      'causal-ledger',
      'agent-contracts',
      'skill-supply-chain',
      'local-first-runtime',
      'world-model-dry-run',
      'policy-learning',
    ],
    endpoints: {
      a2a: '/.well-known/agent-card.json',
      agui: '/agui',
      mcp: '/mcp',
    },
    workspace: ctx.workspace ? path.resolve(String(ctx.workspace)) : null,
  };
  card.signature = attest.sign(card);
  writeJson(CARD_FILE, card);
  return card;
}

function verify(card) {
  if (!card || !card.publicKey || !card.signature) return { ok: false, error: 'Agent identity card is incomplete.' };
  const unsigned = { ...card };
  delete unsigned.signature;
  const signatureOk = attest.verifyValue(unsigned, card.signature, card.publicKey);
  const didOk = didFor(card.publicKey) === card.did;
  return { ok: signatureOk && didOk, signatureOk, didOk, did: card.did };
}

function reputation() {
  const data = readJson(REPUTATION_FILE, { runs: 0, verified: 0, failed: 0, lastRunAt: null, updatedAt: null });
  return { ...data, score: data.runs ? Number((data.verified / data.runs).toFixed(3)) : 0 };
}

function recordOutcome(ok, proof) {
  const data = reputation();
  data.runs += 1;
  if (ok) data.verified += 1;
  else data.failed += 1;
  data.lastRunAt = new Date().toISOString();
  data.updatedAt = data.lastRunAt;
  if (proof?.runId) data.lastRunId = proof.runId;
  if (proof?.manifest?.root) data.lastProofRoot = proof.manifest.root;
  writeJson(REPUTATION_FILE, data);
  return data;
}

function status(ctx = {}) {
  const card = ensure(ctx);
  return {
    dir: DIR,
    card: { did: card.did, name: card.name, createdAt: card.createdAt, capabilities: card.capabilities },
    verified: verify(card).ok,
    reputation: reputation(),
  };
}

module.exports = { DIR, CARD_FILE, REPUTATION_FILE, ensure, verify, reputation, recordOutcome, status, didFor };
