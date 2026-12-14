'use strict';

const paths = require('./paths');
const trust = require('./trust_kernel');

const GREEN = [
  /^\.exelyn\/plugins\//,
  /^agent\/generated(_tools)?\//,
  /^skills\//,
  /^docs\//,
  /^assets\//,
  /^README\.md$/,
  /^CHANGELOG\.md$/,
];

const YELLOW = [
  /^agent\//,
  /^test\//,
  /^tui\//,
  /^gateway\//,
  /^core\//,
  /^server\//,
  /^utils\//,
  /^provider\//,
];

const RED = [
  /^package(-lock)?\.json$/,
  /^\.github\//,
  /^scripts\/(release|install|deploy)/,
  /^migrations?\//,
  /(^|\/)\.env(\.|$)/,
  /(^|\/)(secret|secrets|auth|credential|token)s?(\/|\.|$)/i,
  /(^|\/)safety[_-]/i,
  /(^|\/)firewall[_-]/i,
  /^agent\/autonomic\//,
  /^agent\/hyper_autonomy\//,
  /^agent\/(runtime_os|attest|agent_identity|agent_contracts|behavior_ci|world_model|policy_learning|modern_tools|modern_loop)\.js$/,
  /^orchestrator\.js$/,
];

function normalize(file) {
  return trust.normalize(file);
}

function isRed(file) {
  const normalized = normalize(file);
  if (!normalized) return false;
  return trust.isProtected(normalized) || RED.some((pattern) => pattern.test(normalized));
}

function isGreen(file) {
  const normalized = normalize(file);
  return Boolean(normalized) && !isRed(normalized) && GREEN.some((pattern) => pattern.test(normalized));
}

function isYellow(file) {
  const normalized = normalize(file);
  return Boolean(normalized) && !isRed(normalized) && !isGreen(normalized) && YELLOW.some((pattern) => pattern.test(normalized));
}

function classify(files = []) {
  const list = (Array.isArray(files) ? files : [files]).map(normalize).filter(Boolean);
  const red = list.filter(isRed);
  if (red.length) return { zone: 'red', requiresHuman: true, files: list, red, reason: 'protected or high-risk files' };
  const yellow = list.filter(isYellow);
  if (yellow.length) return { zone: 'yellow', requiresHuman: false, files: list, yellow, reason: 'core non-safety changes require canary' };
  const green = list.filter(isGreen);
  if (green.length) return { zone: 'green', requiresHuman: false, files: list, green, reason: 'safe generated or documentation paths' };
  return { zone: 'yellow', requiresHuman: false, files: list, yellow: list, reason: 'unclassified paths require canary' };
}

function isFrozen() {
  const state = paths.readJson(paths.FILES.freeze, { frozen: false });
  return Boolean(state.frozen);
}

function setFrozen(frozen, by = 'system', reason = '') {
  const state = {
    frozen: Boolean(frozen),
    by: String(by || 'system'),
    reason: String(reason || ''),
    updatedAt: new Date().toISOString(),
  };
  paths.writeJson(paths.FILES.freeze, state);
  return state;
}

function canAuto(zone) {
  return !isFrozen() && zone !== 'red';
}

function status() {
  const frozen = paths.readJson(paths.FILES.freeze, { frozen: false });
  return {
    frozen: Boolean(frozen.frozen),
    frozenBy: frozen.by || '',
    frozenReason: frozen.reason || '',
    green: GREEN.map((pattern) => String(pattern)),
    yellow: YELLOW.map((pattern) => String(pattern)),
    red: RED.map((pattern) => String(pattern)),
    trust: trust.status(),
  };
}

module.exports = { GREEN, YELLOW, RED, classify, isRed, isGreen, isYellow, isFrozen, setFrozen, canAuto, status, normalize };
