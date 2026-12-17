'use strict';

const store = require('../store');
const { state } = require('../config');

const CAPS = () => {
  if (state.platform === 'android') return ['notifications', 'mobile', 'voice'];
  if (state.platform === 'windows' || state.platform === 'macos' || state.platform === 'linux') {
    return ['cli', 'files', 'desktop', 'ide', 'voice'];
  }
  return ['files'];
};

function capabilities() {
  return CAPS();
}

function score(device, kind) {
  const caps = device.caps || [];
  let value = 0;
  if (kind === 'run_command' || kind === 'edit_file' || kind === 'tidy_files') {
    if (caps.includes('cli')) value += 5;
    if (caps.includes('ide')) value += 2;
    if (caps.includes('desktop')) value += 1;
  } else if (kind === 'notify_user' || kind === 'draft_reply') {
    if (caps.includes('notifications')) value += 4;
  } else if (kind === 'research' || kind === 'summarize') {
    value += 1;
  }
  if (device.platform === state.platform) value += 0.5;
  return value;
}

function chooseTarget(kind, devices = store.listDevices()) {
  const fresh = devices.filter((device) => device.id !== state.deviceName && Date.now() - device.lastSeen < 60_000);
  if (!fresh.length) return null;
  const ranked = fresh
    .map((device) => ({ device, value: score(device, kind) }))
    .sort((a, b) => b.value - a.value);
  return ranked[0] && ranked[0].value > 0 ? ranked[0].device : null;
}

function shouldDelegate(kind, target) {
  if (!target) return false;
  if (target.platform === state.platform && !['notifications', 'mobile'].includes(target.platform)) return false;
  return ['run_command', 'edit_file', 'tidy_files', 'notify_user'].includes(kind);
}

function summarizeDevices() {
  return store.listDevices().map((device) => ({
    id: device.id,
    name: device.name,
    platform: device.platform,
    caps: device.caps,
    lastSeen: device.lastSeen,
    paired: device.paired,
  }));
}

module.exports = { capabilities, chooseTarget, shouldDelegate, score, summarizeDevices };
