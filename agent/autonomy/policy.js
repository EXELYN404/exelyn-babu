'use strict';

const termux = require('./termux');

function hourInRange(hour, start, end) {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function evaluate(options = {}) {
  const config = options.config || {};
  const now = options.now ? new Date(options.now) : new Date();
  const status = options.termuxStatus || (config.termux?.enabled ? termux.status() : { termux: false });
  const reasons = [];

  if (config.enabled === false) reasons.push('autonomy dimatikan');

  if (config.termux?.enabled && status.termux) {
    const battery = status.battery;
    if (battery && !battery.charging && battery.percentage < Number(config.termux.minBattery || 25)) {
      reasons.push(`battery ${battery.percentage}% < ${config.termux.minBattery}%`);
    }
    if (config.termux.requireCharging && battery && !battery.charging) {
      reasons.push('requires charger');
    }
    if (status.network?.metered && !config.termux.allowMetered) {
      reasons.push('network metered');
    }
    const quiet = config.termux.quietHours;
    if (quiet && quiet.start != null && quiet.end != null && hourInRange(now.getHours(), Number(quiet.start), Number(quiet.end))) {
      reasons.push('hour tenang');
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
    termux: status,
    checkedAt: now.toISOString(),
  };
}

module.exports = { evaluate, hourInRange };
