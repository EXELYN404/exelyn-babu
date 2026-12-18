'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const HOME = process.env.EXELYN_HOME || path.join(os.homedir(), '.exelyn');
const DIR = process.env.EXELYN_SCREEN_HOME || path.join(HOME, 'screen');
const TOKEN_FILE = path.join(DIR, 'screen.token');
const CONFIG_FILE = path.join(DIR, 'screen.json');

function readFileConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function readToken() {
  if (process.env.EXELYN_SCREEN_TOKEN) return process.env.EXELYN_SCREEN_TOKEN.trim();
  try {
    const value = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (value) return value;
  } catch {}
  const value = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(TOKEN_FILE, `${value}\n`, { mode: 0o600 });
  return value;
}

function number(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

const file = readFileConfig();

const state = {
  dir: DIR,
  tokenFile: TOKEN_FILE,
  configFile: CONFIG_FILE,
  host: process.env.EXELYN_SCREEN_HOST || file.host || '127.0.0.1',
  port: number(process.env.EXELYN_SCREEN_PORT || file.port, 8765, 1, 65535),
  path: process.env.EXELYN_SCREEN_PATH || file.path || '/v1/session',
  token: readToken(),
  mode: file.mode || process.env.EXELYN_SCREEN_MODE || 'dry-run',
  frameIntervalMs: number(process.env.EXELYN_SCREEN_FRAME_MS || file.frameIntervalMs, 900, 100, 10000),
  frameMaxBytes: number(process.env.EXELYN_SCREEN_FRAME_BYTES || file.frameMaxBytes, 2 * 1024 * 1024, 64 * 1024, 12 * 1024 * 1024),
  maxSessions: number(file.maxSessions, 4, 1, 32),
  confirmTtlMs: number(file.confirmTtlMs, 120000, 5000, 900000),
  plannerRole: process.env.EXELYN_SCREEN_PLANNER_ROLE || file.plannerRole || 'planner',
  fastRole: process.env.EXELYN_SCREEN_FAST_ROLE || file.fastRole || 'decider',
  plannerMaxTokens: number(file.plannerMaxTokens, 700, 80, 4000),
  fastMaxTokens: number(file.fastMaxTokens, 160, 32, 800),
  capture: String(process.env.EXELYN_SCREEN_CAPTURE || file.capture || '1') !== '0',
  voice: String(process.env.EXELYN_SCREEN_VOICE || file.voice || '1') !== '0',
};

function publicState() {
  return {
    host: state.host,
    port: state.port,
    path: state.path,
    mode: state.mode,
    frameIntervalMs: state.frameIntervalMs,
    frameMaxBytes: state.frameMaxBytes,
    capture: state.capture,
    voice: state.voice,
    plannerRole: state.plannerRole,
    fastRole: state.fastRole,
  };
}

module.exports = { state, publicState, DIR, TOKEN_FILE, CONFIG_FILE, HOME };
