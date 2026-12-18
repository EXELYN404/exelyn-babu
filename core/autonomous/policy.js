'use strict';

const path = require('path');

const DESTRUCTIVE = [
  /\brm\s+(-[a-z]*r[a-z]*f?|-[a-z]*f[a-z]*r?)\b/i,
  /\b(mkfs|fdisk|parted|dd\s+if=|shred)\b/i,
  /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\b(chmod|chown)\s+(-R\s+)?777\b/i,
  /\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh\b/i,
  /\bsudo\b/i,
  /\bgit\s+(push\s+--force|reset\s+--hard|clean\s+-[a-z]*f)/i,
  /\b(npm|pnpm|yarn)\s+publish\b/i,
  /\b(drop\s+(table|database)|truncate\s+table)\b/i,
  />\s*\/dev\/(sd|nvme|disk)/i,
];

const SAFE_COMMANDS = /^(ls|pwd|cat|head|tail|grep|rg|find|git (status|log|diff|show)|node --version|wc|du|df|ps|uname|whoami)\b/i;

const ZONES = {
  GREEN: { auto: true, rollback: false, notify: 'LOW' },
  YELLOW: { auto: true, rollback: true, notify: 'MEDIUM' },
  RED: { auto: false, rollback: false, notify: 'HIGH' },
};

const KIND_ZONE = {
  summarize: 'GREEN',
  morning_brief: 'GREEN',
  analyze_logs: 'GREEN',
  research: 'GREEN',
  sync_state: 'GREEN',
  tidy_files: 'YELLOW',
  cleanup: 'YELLOW',
  tidy: 'YELLOW',
  draft_reply: 'YELLOW',
  edit_file: 'YELLOW',
  reschedule: 'YELLOW',
  write_file: 'YELLOW',
  send_external: 'RED',
  delete_permanent: 'RED',
  run_command: 'GREEN',
  notify_user: 'GREEN',
};

function commandZone(command) {
  const value = String(command || '').trim();
  if (!value) return { zone: 'GREEN', reason: 'perintah kosong' };
  for (const pattern of DESTRUCTIVE) {
    if (pattern.test(value)) return { zone: 'RED', reason: `perintah berisiko: ${pattern.source}` };
  }
  if (SAFE_COMMANDS.test(value)) return { zone: 'GREEN', reason: 'perintah baca-saja' };
  if (/^\s*(npm|pnpm|yarn|node|python3?|go|cargo|make|bash|sh)\b/.test(value)) {
    return { zone: 'YELLOW', reason: 'menjalankan proses lokal' };
  }
  return { zone: 'YELLOW', reason: 'perintah tidak dikenali' };
}

function classify(action = {}) {
  const kind = String(action.kind || '');
  if (kind === 'run_command') {
    const result = commandZone(action.command);
    return { ...result, kind, rollback: false, requiresApproval: result.zone === 'RED' };
  }
  const zone = KIND_ZONE[kind] || 'RED';
  const reason = zone === 'GREEN'
    ? 'rutin dan aman'
    : zone === 'YELLOW'
      ? 'mengubah data tetapi dapat dibatalkan'
      : 'tindakan berisiko tinggi / tidak dapat dibatalkan';
  return { zone, reason, kind, rollback: zone === 'YELLOW', requiresApproval: zone === 'RED' };
}

function describe(zone) {
  if (zone === 'RED') return 'butuh persetujuan pengguna';
  if (zone === 'YELLOW') return 'dijalankan otomatis dengan opsi Undo';
  return 'dijalankan otomatis';
}

function quickActions(zone, taskId) {
  if (zone === 'YELLOW') return [{ id: 'undo', label: 'Undo', action: 'undo', taskId }];
  if (zone === 'RED') {
    return [
      { id: 'approve', label: 'Setuju', action: 'approve', taskId },
      { id: 'reject', label: 'Tolak', action: 'reject', taskId },
    ];
  }
  return [];
}

function isInsideWorkspace(file, workspace) {
  const root = path.resolve(workspace);
  const target = path.resolve(file);
  return target === root || target.startsWith(`${root}${path.sep}`);
}

module.exports = { classify, commandZone, describe, quickActions, isInsideWorkspace, ZONES, DESTRUCTIVE };
