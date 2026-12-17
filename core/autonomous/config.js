'use strict';

const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = process.env.EXELYN_AUTONOMY_DIR
  ? path.resolve(process.env.EXELYN_AUTONOMY_DIR)
  : path.join(ROOT, 'memory', 'autonomous');

function bool(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

function num(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function deviceName() {
  return process.env.EXELYN_DEVICE_NAME || `${os.hostname()} (${platform()})`;
}

function platform() {
  if (process.env.EXELYN_PLATFORM) return process.env.EXELYN_PLATFORM;
  if (process.env.TERMUX_VERSION || /android/i.test(os.release())) return 'android';
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

const state = {
  enabled: bool(process.env.EXELYN_AUTONOMY, true),
  dir: DIR,
  dbFile: path.join(DIR, 'exelyn.db'),
  vnDir: path.join(DIR, 'vn'),
  snapshotDir: path.join(DIR, 'snapshots'),
  deviceIdFile: path.join(DIR, 'device-id'),
  workspace: path.resolve(process.env.EXELYN_WORKSPACE || ROOT),
  deviceName: deviceName(),
  platform: platform(),
  quietHours: {
    start: num(process.env.EXELYN_QUIET_START, 22),
    end: num(process.env.EXELYN_QUIET_END, 6),
  },
  vnProbability: Math.min(0.6, Math.max(0, num(process.env.EXELYN_VN_PROBABILITY, 0.3))),
  vnCooldownMs: Math.max(60_000, num(process.env.EXELYN_VN_COOLDOWN_MS, 20 * 60_000)),
  proactiveIntervalMs: Math.max(60_000, num(process.env.EXELYN_PROACTIVE_INTERVAL_MS, 30 * 60_000)),
  scheduleTickMs: Math.max(15_000, num(process.env.EXELYN_SCHEDULE_TICK_MS, 60_000)),
  syncPort: num(process.env.EXELYN_SYNC_PORT, 41235),
  discoveryPort: num(process.env.EXELYN_DISCOVERY_PORT, 41234),
  notifyMode: process.env.EXELYN_NOTIFY || 'auto',
  token: process.env.EXELYN_SYNC_TOKEN || '',
  webPort: num(process.env.PORT, 12001),
  webTokenFile: path.join(ROOT, 'web', '.token'),
};

function syncToken() {
  if (state.token) return state.token;
  const file = path.join(DIR, 'sync-token');
  try {
    const fs = require('fs');
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    const token = crypto.randomBytes(18).toString('hex');
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, `${token}\n`, { mode: 0o600 });
    state.token = token;
    return token;
  } catch {
    state.token = crypto.randomBytes(18).toString('hex');
    return state.token;
  }
}

function webToken() {
  try {
    const fs = require('fs');
    if (fs.existsSync(state.webTokenFile)) return fs.readFileSync(state.webTokenFile, 'utf8').trim();
  } catch {}
  return process.env.EXELYN_WEB_TOKEN || '';
}

module.exports = { state, syncToken, webToken, bool, num, ROOT };
