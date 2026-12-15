'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DESTRUCTIVE = /\b(?:rm\s+-rf\s+(?:\/|\.|\.\.|\*)|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|mkfs|dd\s+if=|shutdown|reboot)/i;
const SECRET_PATH = /(?:^|\/)(?:\.env(?:\..*)?|id_rsa|id_ed25519|\.npmrc|\.pypirc|credentials|secrets?)(?:$|\/)/i;

function settings() {
  return {
    enabled: process.env.EXELYN_AUTONOMY !== '0',
    level: Math.max(1, Math.min(4, Number(process.env.EXELYN_AUTONOMY_LEVEL) || 3)),
    publish: /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_AUTONOMY_PUBLISH || '0')),
    allowMain: /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_AUTONOMY_ALLOW_MAIN || '0')),
    maxMissions: Math.max(1, Number(process.env.EXELYN_AUTONOMY_MAX_MISSIONS) || 4),
    maxMinutes: Math.max(1, Number(process.env.EXELYN_AUTONOMY_MAX_MINUTES) || 20),
  };
}

function classify(input = {}) {
  const text = `${input.goal || ''}\n${input.command || ''}\n${JSON.stringify(input.context || {})}`;
  const risk = String(input.risk || (DESTRUCTIVE.test(text) ? 'high' : 'low')).toLowerCase();
  const files = Array.isArray(input.files) ? input.files : [];
  const secret = files.some((file) => SECRET_PATH.test(String(file)));
  const destructive = DESTRUCTIVE.test(text);
  const reversible = input.reversible !== false && !destructive && !secret;
  return { risk, reversible, destructive, secret, files };
}

function evaluate(input = {}) {
  const cfg = settings();
  const classified = classify(input);
  const reasons = [];
  if (!cfg.enabled) reasons.push('autonomy disabled');
  if (classified.destructive) reasons.push('destructive command');
  if (classified.secret) reasons.push('secret-bearing path');
  if (classified.risk === 'high' && cfg.level < 3) reasons.push('high risk requires level 3');
  const allowed = reasons.length === 0;
  return {
    ...cfg,
    ...classified,
    allowed,
    reasons,
    canApply: allowed && cfg.level >= 3,
    canPublish: allowed && cfg.level >= 4 && cfg.publish,
  };
}

function checkpoint(workspace, label = 'mission') {
  const root = path.resolve(workspace || process.cwd());
  const git = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0) return null;
  const diff = spawnSync('git', ['diff', '--binary'], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (diff.status !== 0) return null;
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const dir = path.join(root, '.exelyn', 'autonomy', 'checkpoints');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.patch`);
  fs.writeFileSync(file, diff.stdout || '', 'utf8');
  return { id, file, label, createdAt: new Date().toISOString(), empty: !diff.stdout };
}

function rollback(workspace, checkpointValue) {
  if (!checkpointValue?.file || !fs.existsSync(checkpointValue.file)) return { ok: false, reason: 'checkpoint missing' };
  const root = path.resolve(workspace || process.cwd());
  const patch = fs.readFileSync(checkpointValue.file);
  if (!patch.length) return { ok: true, skipped: true, reason: 'empty checkpoint' };
  const applied = spawnSync('git', ['apply', '--reverse', checkpointValue.file], { cwd: root, encoding: 'utf8' });
  return { ok: applied.status === 0, error: applied.stderr?.trim() || '' };
}

module.exports = { DESTRUCTIVE, SECRET_PATH, settings, classify, evaluate, checkpoint, rollback };
