'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function enabled() {
  return !/^(0|false|no|off)$/i.test(String(process.env.EXELYN_HYPER || '1'));
}

function root(workspace) {
  return path.resolve(workspace || process.cwd());
}

function stateDir(workspace) {
  if (process.env.EXELYN_HYPER_DIR) return path.resolve(process.env.EXELYN_HYPER_DIR);
  return path.join(root(workspace), '.agents', 'hyper_state');
}

function files(workspace) {
  const base = stateDir(workspace);
  return {
    base,
    metrics: path.join(base, 'autonomy_metrics.json'),
    staging: path.join(base, 'staging_cache.json'),
    learning: path.join(base, 'learning.json'),
    guardian: path.join(base, 'guardian.json'),
    a2aAudit: path.join(base, 'a2a_audit.jsonl'),
    shadows: path.join(base, 'shadows'),
    proofs: path.join(base, 'proofs'),
    swarms: path.join(base, 'swarms'),
  };
}

function ensure(workspace) {
  const f = files(workspace);
  for (const dir of [f.base, f.shadows, f.proofs, f.swarms]) fs.mkdirSync(dir, { recursive: true });
  return f;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
  return value;
}

function append(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, String(text), 'utf8');
}

function id(prefix = 'hyper') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function relative(workspace, file) {
  return path.relative(root(workspace), path.resolve(file)).replace(/\\/g, '/');
}

module.exports = { enabled, root, stateDir, files, ensure, readJson, writeJson, append, id, relative };
