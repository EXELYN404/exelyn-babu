'use strict';

const fs = require('fs');
const path = require('path');
const skills = require('./skills');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_SKILL_SUPPLY_DIR
  ? path.resolve(process.env.EXELYN_SKILL_SUPPLY_DIR)
  : path.join(ROOT, '.exelyn', 'skill-supply');
const LEDGER = path.join(DIR, 'ledger.jsonl');

function enabled(ctx = {}) {
  return process.env.EXELYN_SKILL_SUPPLY !== '0' && ctx.skillSupply !== false;
}

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function record(created, proof, ctx = {}) {
  if (!enabled(ctx) || !created) return null;
  const skill = created.skill || created;
  if (!skill || (!created.created && !created.updated)) return null;
  ensure();
  const entry = {
    ts: new Date().toISOString(),
    runId: ctx.runtimeId || '',
    slug: skill.slug || skill.id || '',
    name: skill.name || '',
    version: skill.version || '',
    quality: skill.quality ?? null,
    proofRoot: proof?.manifest?.root || '',
    proofSession: proof?.sessionId || '',
    created: Boolean(created.created),
    updated: Boolean(created.updated),
    provenance: 'agent',
  };
  fs.appendFileSync(LEDGER, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function observe(result, proof, ctx = {}) {
  return record(result?.skill || result?.createdSkill || null, proof, ctx);
}

function read(limit = 50) {
  try {
    return fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).slice(-limit).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function rollback(slug) {
  const key = String(slug || '').trim();
  if (!key) return { ok: false, error: 'Skill slug is required.' };
  const skill = skills.find(key);
  if (!skill) return { ok: false, error: `Skill not found: ${key}` };
  const removed = skills.remove(skill.slug || skill.name);
  return { ok: Boolean(removed?.ok !== false), slug: skill.slug || skill.name, removed };
}

function status() {
  const entries = read(200);
  const unique = new Set(entries.map((entry) => entry.slug).filter(Boolean));
  return {
    enabled: enabled({}),
    dir: DIR,
    events: entries.length,
    skills: unique.size,
    latest: entries.slice(-5).reverse(),
    autoCreate: true,
  };
}

module.exports = { enabled, DIR, LEDGER, record, observe, read, rollback, status };
