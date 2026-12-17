'use strict';

const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { state } = require('./config');

let cache = { at: 0, value: null };
const CACHE_MS = 45_000;

function run(command, args, timeout = 1200) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, windowsHide: true }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
}

function quietNow(now = new Date(), config = state.quietHours) {
  const hour = now.getHours();
  const { start, end } = config;
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

async function battery() {
  try {
    if (state.platform === 'android') {
      const raw = await run('termux-battery-status', []);
      if (raw) {
        const data = JSON.parse(raw);
        return { percent: Number(data.percentage) || 100, charging: String(data.status || '').toUpperCase() === 'CHARGING' };
      }
    }
    if (state.platform === 'linux') {
      const base = '/sys/class/power_supply';
      const entries = fs.existsSync(base) ? fs.readdirSync(base).filter((name) => /^BAT/i.test(name)) : [];
      if (entries.length) {
        const dir = `${base}/${entries[0]}`;
        const percent = Number(fs.readFileSync(`${dir}/capacity`, 'utf8').trim());
        const status = fs.readFileSync(`${dir}/status`, 'utf8').trim().toLowerCase();
        return { percent: Number.isFinite(percent) ? percent : 100, charging: status === 'charging' || status === 'full' };
      }
    }
    if (state.platform === 'macos') {
      const raw = await run('pmset', ['-g', 'batt']);
      const percent = Number((raw.match(/(\d+)%/) || [])[1]);
      return { percent: Number.isFinite(percent) ? percent : 100, charging: /AC Power|charging/i.test(raw) };
    }
    if (state.platform === 'windows') {
      const raw = await run('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Battery).EstimatedChargeRemaining']);
      const percent = Number(raw.trim());
      return { percent: Number.isFinite(percent) ? percent : 100, charging: true };
    }
  } catch {}
  return { percent: 100, charging: true };
}

async function dnd() {
  try {
    if (state.platform === 'linux') {
      const raw = await run('gsettings', ['get', 'org.gnome.desktop.notifications', 'show-banners']);
      if (/false/i.test(raw)) return true;
    }
    if (state.platform === 'macos') {
      const raw = await run('defaults', ['-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb']);
      if (/1/.test(raw)) return true;
    }
    if (state.platform === 'windows') {
      const raw = await run('powershell', ['-NoProfile', '-Command', "(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings' -ErrorAction SilentlyContinue).NOC_GLOBAL_SETTING_TOASTS_ENABLED"]);
      if (/0/.test(raw)) return true;
    }
  } catch {}
  return false;
}

function network() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const list of Object.values(interfaces)) {
    for (const item of list || []) {
      if (!item.internal && item.family === 'IPv4') addresses.push(item.address);
    }
  }
  return { online: addresses.length > 0, addresses };
}

function levelFor({ batteryInfo, dndActive, net, quiet }) {
  if (dndActive) return 'quiet';
  if (!net.online) return 'reduced';
  if (!batteryInfo.charging && batteryInfo.percent <= 15) return 'paused';
  if (!batteryInfo.charging && batteryInfo.percent <= 35) return 'reduced';
  if (quiet) return 'quiet';
  return 'full';
}

async function detect(force = false) {
  if (!force && cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  const [batteryInfo, dndActive] = await Promise.all([battery(), dnd()]);
  const net = network();
  const quiet = quietNow();
  const level = levelFor({ batteryInfo, dndActive, net, quiet });
  const value = {
    platform: state.platform,
    battery: batteryInfo,
    network: net,
    dnd: dndActive,
    quiet,
    level,
    allowProactive: level !== 'paused',
    allowVoice: level === 'full',
    notify: dndActive ? 'silent' : quiet ? 'silent' : 'normal',
    intervalMs: level === 'full' ? state.proactiveIntervalMs : level === 'reduced' ? state.proactiveIntervalMs * 2 : state.proactiveIntervalMs * 4,
    at: Date.now(),
  };
  cache = { at: Date.now(), value };
  return value;
}

function resetCache() {
  cache = { at: 0, value: null };
}

module.exports = { detect, quietNow, battery, dnd, network, levelFor, resetCache };
