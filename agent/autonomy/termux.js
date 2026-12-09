'use strict';

const { execFileSync } = require('child_process');

function isTermux() {
  return Boolean(process.env.TERMUX_VERSION) || String(process.env.PREFIX || '').includes('com.termux');
}

function command(name, args = [], timeout = 1500) {
  try {
    const output = execFileSync(name, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] });
    return output.trim();
  } catch {
    return '';
  }
}

function battery() {
  const raw = command('termux-battery-status', [], 1800);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return {
      percentage: Number(data.percentage),
      charging: Boolean(data.plugged && data.plugged !== 'UNPLUGGED') || data.status === 'CHARGING',
      status: data.status || '',
      temperature: Number(data.temperature) || null,
    };
  } catch {
    return null;
  }
}

function network() {
  const raw = command('termux-wifi-connectioninfo', [], 1800);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return {
      connected: Boolean(data.supplicant_state === 'COMPLETED' || data.ip),
      ssid: data.ssid || '',
      metered: Boolean(data.metered),
    };
  } catch {
    return null;
  }
}

function status() {
  const termux = isTermux();
  return {
    termux,
    battery: termux ? battery() : null,
    network: termux ? network() : null,
    timestamp: new Date().toISOString(),
  };
}

module.exports = { isTermux, status, battery, network };
