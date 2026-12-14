'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const attest = require('./attest');
const identity = require('./agent_identity');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_CONTRACTS_DIR
  ? path.resolve(process.env.EXELYN_CONTRACTS_DIR)
  : path.join(ROOT, '.exelyn', 'contracts');

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function safeId(value) {
  return String(value || 'contract').replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 160);
}

function fileFor(id) {
  return path.join(DIR, `${safeId(id)}.json`);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function write(contract) {
  ensure();
  const file = fileFor(contract.id);
  fs.writeFileSync(file, `${JSON.stringify(contract, null, 2)}\n`, 'utf8');
  return file;
}

function create({ runId, goal, workspace, identity: card, scope, requiredProof = true, deadlineMs } = {}) {
  const owner = card || identity.ensure({ workspace });
  const now = Date.now();
  const contract = {
    version: 1,
    id: `ctr-${String(runId || now).replace(/[^A-Za-z0-9_.-]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`,
    runId: String(runId || ''),
    goal: String(goal || '').slice(0, 4000),
    workspace: path.resolve(workspace || process.cwd()),
    createdAt: new Date(now).toISOString(),
    deadlineAt: new Date(now + (Number(deadlineMs) || 24 * 60 * 60 * 1000)).toISOString(),
    status: 'open',
    requiredProof: requiredProof !== false,
    acceptance: ['result:ok', 'proof:verified'],
    escrow: {
      state: 'held',
      amount: Number(scope?.budget?.amount) || 0,
      currency: String(scope?.budget?.currency || 'credits'),
    },
    issuer: owner.did,
    issuerPublicKey: owner.publicKey,
    scope: scope || null,
  };
  contract.signature = attest.sign(contract);
  write(contract);
  return contract;
}

function verify(contract) {
  if (!contract || !contract.signature || !contract.issuerPublicKey) {
    return { ok: false, error: 'Contract is incomplete.' };
  }
  const unsigned = { ...contract };
  delete unsigned.signature;
  const signatureOk = attest.verifyValue(unsigned, contract.signature, contract.issuerPublicKey);
  return { ok: signatureOk, signatureOk, id: contract.id, status: contract.status };
}

function get(id) {
  return readJson(fileFor(id), null);
}

function fulfill(contract, proof, result = {}) {
  if (!contract) return { ok: false, error: 'Contract is missing.' };
  const checked = verify(contract);
  if (!checked.ok) return { ok: false, error: 'Contract signature is invalid.' };
  if (Date.now() > Date.parse(contract.deadlineAt)) {
    contract.status = 'expired';
    write(contract);
    return { ok: false, error: 'Contract deadline has passed.', contract };
  }
  if (contract.requiredProof && !proof?.manifest?.root) {
    return { ok: false, error: 'Contract requires a signed proof root.' };
  }
  const fulfillment = {
    contractId: contract.id,
    runId: contract.runId,
    status: result.success === false || result.blocked ? 'failed' : 'fulfilled',
    proofRoot: proof?.manifest?.root || '',
    proofSession: proof?.sessionId || '',
    outputHash: proof?.result?.outputHash || '',
    at: new Date().toISOString(),
  };
  fulfillment.signature = attest.sign(fulfillment);
  contract.status = fulfillment.status;
  contract.fulfilledAt = fulfillment.at;
  contract.proofRoot = fulfillment.proofRoot;
  contract.fulfillment = fulfillment;
  contract.escrow = {
    ...(contract.escrow || {}),
    state: fulfillment.status === 'fulfilled' ? 'released' : 'refunded',
    settledAt: fulfillment.at,
  };
  write(contract);
  return { ok: contract.status === 'fulfilled', contract, fulfillment };
}

function list(limit = 20) {
  try {
    return fs.readdirSync(DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readJson(path.join(DIR, name), null))
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, limit);
  } catch {
    return [];
  }
}

function status() {
  const contracts = list(50);
  return {
    dir: DIR,
    total: contracts.length,
    open: contracts.filter((item) => item.status === 'open').length,
    fulfilled: contracts.filter((item) => item.status === 'fulfilled').length,
    failed: contracts.filter((item) => item.status === 'failed').length,
    latest: contracts[0] || null,
  };
}

module.exports = { DIR, create, verify, get, fulfill, list, status, fileFor };
