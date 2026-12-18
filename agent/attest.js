'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_ATTEST_DIR ? path.resolve(process.env.EXELYN_ATTEST_DIR) : path.join(ROOT, 'memory', 'attest');
const KEY_FILE = path.join(DIR, 'ed25519-private.pem');
const pending = [];
const lastHash = new Map();

function enabled() {
  return process.env.EXELYN_ATTEST !== '0';
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function stable(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function sessionFile(id) {
  return path.join(DIR, `${String(id || 'default').replace(/[^A-Za-z0-9_.-]/g, '-')}.jsonl`);
}

function manifestFile(id) {
  return path.join(DIR, `${String(id || 'default').replace(/[^A-Za-z0-9_.-]/g, '-')}-manifest.json`);
}

function keyPair() {
  ensure();
  if (fs.existsSync(KEY_FILE)) {
    return {
      privateKey: crypto.createPrivateKey(fs.readFileSync(KEY_FILE)),
      publicKey: crypto.createPublicKey(crypto.createPrivateKey(fs.readFileSync(KEY_FILE))),
    };
  }
  const pair = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(KEY_FILE, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return pair;
}

function publicKeyPem() {
  return keyPair().publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

function previous(id) {
  if (lastHash.has(id)) return lastHash.get(id);
  let prev = '';
  try {
    const file = sessionFile(id);
    const size = fs.statSync(file).size;
    const span = Math.min(size, 256 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(span);
    try { fs.readSync(fd, buf, 0, span, size - span); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').trim().split('\n').filter(Boolean);
    if (lines.length) prev = JSON.parse(lines[lines.length - 1]).hash || '';
  } catch {}
  lastHash.set(id, prev);
  return prev;
}

// The session log can hold tens of thousands of entries. Walk it line by line
// and keep only the running chain state instead of materialising every object.
function scanEntries(id, visit) {
  let text = '';
  try { text = fs.readFileSync(sessionFile(id), 'utf8'); } catch { return { count: 0, first: '', root: '' }; }
  let count = 0;
  let first = '';
  let root = '';
  for (const line of text.split('\n')) {
    if (!line) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    count += 1;
    if (!first) first = entry.hash || '';
    root = entry.hash || root;
    if (visit && visit(entry) === false) break;
  }
  return { count, first, root };
}

function flush() {
  pending.length = 0;
}

function record(entry = {}, ctx = {}) {
  if (!enabled()) return null;
  const sessionId = String(ctx.sessionId || entry.sessionId || 'default');
  const type = entry.type || 'event';
  const tool = entry.tool || '';
  const ok = entry.ok == null ? null : Boolean(entry.ok);
  const step = entry.step ?? null;
  const data = entry.data ?? null;
  const payload = {
    ts: new Date().toISOString(),
    sessionId,
    turnId: ctx.turnId || entry.turnId || '',
    type,
    tool,
    ok,
    step,
    dataHash: hash(stable({ type, tool, ok, step, data })),
  };
  const prev = previous(sessionId);
  const digest = hash(`${prev}${stable(payload)}`);
  const line = { seq: (lastHash.get(`${sessionId}:seq`) || 0) + 1, ...payload, data, prev, hash: digest };
  lastHash.set(`${sessionId}:seq`, line.seq);
  lastHash.set(sessionId, digest);
  try {
    ensure();
    fs.appendFileSync(sessionFile(sessionId), `${JSON.stringify(line)}\n`, 'utf8');
  } catch {}
  return line;
}

function finalize(ctx = {}, result = {}, prepared = null) {
  if (!enabled()) return null;
  flush();
  const sessionId = String(ctx.sessionId || 'default');
  const scan = Array.isArray(prepared)
    ? { count: prepared.length, first: prepared[0]?.hash || '', root: prepared[prepared.length - 1]?.hash || '' }
    : scanEntries(sessionId);
  if (!scan.count) return null;
  const manifest = {
    version: 1,
    sessionId,
    createdAt: new Date().toISOString(),
    ok: result?.success !== false,
    entries: scan.count,
    root: scan.root,
    first: scan.first,
    publicKey: keyPair().publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  const payload = stable(manifest);
  manifest.signature = crypto.sign(null, Buffer.from(payload), keyPair().privateKey).toString('base64');
  fs.writeFileSync(manifestFile(sessionId), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

function verifyEntries(entries = [], manifest = null) {
  if (!Array.isArray(entries) || !entries.length) return { ok: false, error: 'No attested entries found.' };
  let prev = '';
  for (const entry of entries) {
    if (entry.prev !== prev) return { ok: false, error: `Hash chain broken at sequence ${entry.seq}.` };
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
    if (hash(`${prev}${stable(payload)}`) !== entry.hash) return { ok: false, error: `invalid hash at sequence ${entry.seq}.` };
    if (entry.data != null && hash(stable({ type: entry.type, tool: entry.tool, ok: entry.ok, step: entry.step, data: entry.data })) !== entry.dataHash) {
      return { ok: false, error: `invalid data hash at sequence ${entry.seq}.` };
    }
    prev = entry.hash;
  }
  if (!manifest) return { ok: false, error: 'Manifest is missing; the chain is valid but not signed.' };
  const unsigned = { ...manifest };
  delete unsigned.signature;
  let signatureOk = false;
  try {
    signatureOk = crypto.verify(null, Buffer.from(stable(unsigned)), crypto.createPublicKey(manifest.publicKey), Buffer.from(manifest.signature, 'base64'));
  } catch {}
  return {
    ok: signatureOk && manifest.root === prev,
    sessionId: manifest.sessionId,
    entries: entries.length,
    root: prev,
    signatureOk,
    manifestOk: manifest.root === prev,
  };
}

function verify(id, manifestOverride = null) {
  const sessionId = String(id || 'default');
  let signed = manifestOverride;
  if (!signed) {
    try { signed = JSON.parse(fs.readFileSync(manifestFile(sessionId), 'utf8')); } catch { signed = null; }
  }
  let prev = '';
  let error = '';
  const scan = scanEntries(sessionId, (entry) => {
    if (entry.prev !== prev) { error = `Hash chain broken at sequence ${entry.seq}.`; return false; }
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
    if (hash(`${prev}${stable(payload)}`) !== entry.hash) { error = `invalid hash at sequence ${entry.seq}.`; return false; }
    if (entry.data != null && hash(stable({ type: entry.type, tool: entry.tool, ok: entry.ok, step: entry.step, data: entry.data })) !== entry.dataHash) {
      error = `invalid data hash at sequence ${entry.seq}.`;
      return false;
    }
    prev = entry.hash;
    return true;
  });
  if (!scan.count) return { ok: false, error: 'No attested run found.' };
  if (error) return { ok: false, error };
  if (!signed) return { ok: false, error: 'Manifest is missing; the chain is valid but not signed.' };
  const unsigned = { ...signed };
  delete unsigned.signature;
  let signatureOk = false;
  try {
    signatureOk = crypto.verify(null, Buffer.from(stable(unsigned)), crypto.createPublicKey(signed.publicKey), Buffer.from(signed.signature, 'base64'));
  } catch {}
  return {
    ok: signatureOk && signed.root === prev,
    sessionId: signed.sessionId,
    entries: scan.count,
    root: prev,
    signatureOk,
    manifestOk: signed.root === prev,
  };
}

function sign(value) {
  return crypto.sign(null, Buffer.from(stable(value)), keyPair().privateKey).toString('base64');
}

function verifyValue(value, signature, publicKey) {
  try {
    return crypto.verify(null, Buffer.from(stable(value)), crypto.createPublicKey(publicKey), Buffer.from(String(signature || ''), 'base64'));
  } catch {
    return false;
  }
}

function entries(id) {
  try {
    return fs.readFileSync(sessionFile(id), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

function manifest(id) {
  try {
    return JSON.parse(fs.readFileSync(manifestFile(id), 'utf8'));
  } catch {
    return null;
  }
}

function list(limit = 20) {
  try {
    return fs.readdirSync(DIR)
      .filter((name) => name.endsWith('-manifest.json'))
      .map((name) => {
        try { return JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')); } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, limit);
  } catch {
    return [];
  }
}

process.once('exit', () => {
  try { flush(); } catch {}
});

module.exports = { DIR, KEY_FILE, enabled, record, finalize, verify, verifyEntries, entries, manifest, list, hash, stable, sign, verifyValue, publicKeyPem, flush };
