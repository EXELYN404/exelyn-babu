'use strict';

const path = require('path');

const LOW = 'LOW';
const MEDIUM = 'MEDIUM';
const HIGH = 'HIGH';

const READ_TOOLS = new Set([
  'read_file', 'read_json', 'list_files', 'search_files', 'head_file', 'tail_file',
  'git_status', 'git_diff', 'git_log', 'web_search', 'fetch_url', 'memory_read',
  'memory_search', 'session_search', 'recall', 'semantic_search', 'skill_list',
  'skill_view', 'invoke_skill', 'tool_search', 'tool_describe', 'capability_list',
  'repo_map', 'search_symbols', 'find_references', 'impact_analysis', 'agent_list',
  'agent_view', 'time', 'calculator', 'image_info', 'browser_snapshot', 'browser_console',
  'browser_network', 'browser_screenshot',
]);

const EXEC_TOOLS = new Set(['run_command', 'run_script', 'skill_run', 'git_commit', 'git_push', 'deploy', 'batch_run', 'delegate_parallel']);

const HIGH_RULES = [
  { id: 'recursive-root-delete', re: /\brm\s+(-[a-z]*[rf][a-z]*\s+)*(\/|~|\$HOME|\/\*)(\s|$)/i, reason: 'menghapus root/home secara rekursif' },
  { id: 'filesystem-format', re: /\b(mkfs(\.\w+)?|wipefs|fdisk|parted|dd\s+if=.*\bof=\/dev\/)/i, reason: 'memformat atau menulis perangkat disk' },
  { id: 'disk-overwrite', re: />\s*\/dev\/(sd|nvme|hd|mmcblk)/i, reason: 'menimpa perangkat disk' },
  { id: 'fork-bomb', re: /:\(\)\s*\{\s*:\|:&\s*\};:/, reason: 'fork bomb' },
  { id: 'pipe-to-shell', re: /\b(curl|wget)\b[^|;\n]*\|\s*(sh|bash|zsh|python3?|node|perl|ruby)\b/i, reason: 'menjalankan script dari internet langsung ke shell' },
  { id: 'shell-from-process', re: /\b(bash|sh|zsh)\s+<\(\s*(curl|wget)\b/i, reason: 'menjalankan script dari internet' },
  { id: 'base64-shell', re: /\bbase64\s+(-d|--decode)\b[^|;\n]*\|\s*(sh|bash|zsh)\b/i, reason: 'menjalankan payload base64' },
  { id: 'privilege-escalation', re: /^\s*(sudo|doas|su\s+-)\b/i, reason: 'eskalasi hak akses' },
  { id: 'world-writable-root', re: /\bchmod\s+(-R\s+)?777\s+(\/|~|\/etc|\/usr|\/var)(\s|$)/i, reason: 'membuka izin sistem secara global' },
  { id: 'recursive-chown-root', re: /\bchown\s+-R\s+[^\s]+\s+(\/|~)(\s|$)/i, reason: 'mengubah kepemilikan seluruh sistem' },
  { id: 'force-push', re: /\bgit\s+push\b[^\n]*(--force|-f)(\s|$)/i, reason: 'force push dapat menimpa riwayat remote' },
  { id: 'hard-reset', re: /\bgit\s+reset\s+--hard\b/i, reason: 'hard reset membuang perubahan lokal' },
  { id: 'publish-package', re: /\b(npm\s+publish|pnpm\s+publish|yarn\s+npm\s+publish|cargo\s+publish|twine\s+upload)\b/i, reason: 'menerbitkan paket ke registry publik' },
  { id: 'database-drop', re: /\b(drop\s+(database|schema|table)|truncate\s+table)\b/i, reason: 'menghapus data database' },
  { id: 'cloud-destroy', re: /\b(terraform\s+destroy|kubectl\s+delete|aws\s+\w+\s+delete|gcloud\s+\w+\s+delete|az\s+\w+\s+delete)\b/i, reason: 'menghapus resource cloud' },
  { id: 'container-privileged', re: /\bdocker\s+run\b[^\n]*--privileged\b/i, reason: 'container privileged membuka akses host' },
  { id: 'reverse-shell', re: /\b(nc|ncat|netcat)\b[^\n]*\s-e\s+|\b\/dev\/tcp\//i, reason: 'pola reverse shell' },
  { id: 'system-power', re: /^\s*(shutdown|reboot|halt|poweroff)\b/i, reason: 'mematikan atau reboot sistem' },
  { id: 'kill-everything', re: /\bkill\s+-9\s+-1\b/i, reason: 'membunuh seluruh proses' },
  { id: 'credential-exfiltration', re: /\b(curl|wget|nc|scp|rsync)\b[^\n]*(\/\.ssh|\.env|id_rsa|credentials|\.aws)/i, reason: 'mengirim file kredensial keluar' },
];

const MEDIUM_RULES = [
  { id: 'delete', re: /\brm\s+-[a-z]*[rf]/i, reason: 'menghapus file secara rekursif' },
  { id: 'move-bulk', re: /\b(mv|cp)\s+-[a-z]*r/i, reason: 'menyalin/memindahkan banyak file' },
  { id: 'install-package', re: /\b(npm|pnpm|yarn|pip|pip3|apt|apt-get|brew|pacman|apk)\s+(install|add|i)\b/i, reason: 'memasang dependency' },
  { id: 'network-write', re: /\b(curl|wget)\b[^\n]*(-X\s*(POST|PUT|PATCH|DELETE)|--data|-d\s|--upload-file|-T\s)/i, reason: 'mengirim data ke jaringan' },
  { id: 'permission-change', re: /\bchmod\b|\bchown\b/i, reason: 'mengubah izin/kepemilikan file' },
  { id: 'process-kill', re: /\b(kill|pkill|killall)\b/i, reason: 'menghentikan proses' },
  { id: 'git-rewrite', re: /\bgit\s+(rebase|filter-branch|filter-repo|clean\s+-[a-z]*f)/i, reason: 'menulis ulang riwayat/bersihkan file' },
  { id: 'docker-build', re: /\bdocker\s+(build|push|rm|system\s+prune)\b/i, reason: 'operasi docker yang mengubah state' },
  { id: 'redirect-overwrite', re: /(?<![>])>(?!>)\s*[^&\s]+/i, reason: 'menimpa file lewat redirection' },
];

const SENSITIVE = [
  /(^|\/)\.env(?!\.(example|sample|template|dist|test)(?:\.|$))(?:\..*)?$/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)/i,
  /(^|\/)(credentials|secrets?)(\.|$)/i,
];

function enabled(ctx = {}) {
  return ctx.securityAnalyzer !== false && process.env.EXELYN_SECURITY_ANALYZER !== '0';
}

function isSensitivePath(value) {
  const normalized = String(value || '').replace(/\\/g, '/');
  return SENSITIVE.some((pattern) => pattern.test(normalized));
}

function outsideWorkspace(value, ctx = {}) {
  if (ctx.fullAccess || !value) return false;
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const absolute = path.isAbsolute(String(value)) ? path.resolve(String(value)) : path.resolve(workspace, String(value));
  return absolute !== workspace && !absolute.startsWith(workspace + path.sep);
}

function commandOf(args = {}) {
  return String(args.command || args.cmd || args.script || args.input || '').trim();
}

function analyze(tool, args = {}, ctx = {}) {
  if (!enabled(ctx)) return { risk: LOW, reasons: [], requiresConfirmation: false, summary: 'analyzer disabled' };
  const name = String(tool || '');
  const command = commandOf(args);
  const reasons = [];
  let risk = READ_TOOLS.has(name) ? LOW : MEDIUM;

  for (const rule of HIGH_RULES) {
    if (rule.re.test(command)) {
      risk = HIGH;
      reasons.push(rule.reason);
    }
  }
  for (const rule of MEDIUM_RULES) {
    if (rule.re.test(command)) {
      if (risk !== HIGH) risk = MEDIUM;
      reasons.push(rule.reason);
    }
  }

  const paths = [args.path, args.file, args.target, args.source, args.from, args.to, args.destination, args.cwd]
    .filter((value) => value != null && String(value).trim());
  for (const value of paths) {
    if (isSensitivePath(value)) {
      risk = HIGH;
      reasons.push(`menyentuh file sensitif: ${value}`);
    } else if (outsideWorkspace(value, ctx)) {
      if (risk !== HIGH) risk = MEDIUM;
      reasons.push(`path di luar workspace: ${value}`);
    }
  }
  if (EXEC_TOOLS.has(name) && !command && !args.path && name === 'run_command') {
    reasons.push('perintah kosong');
  }
  const unique = Array.from(new Set(reasons));
  return {
    risk,
    reasons: unique,
    requiresConfirmation: risk === HIGH || (risk === MEDIUM && (ctx.confirmationMode === true || ctx.securityAnalyzer === 'strict')),
    summary: unique.length ? `${risk}: ${unique.join('; ')}` : `${risk}: tidak ada pola berisiko`,
  };
}

function shouldAsk(analysis, ctx = {}) {
  if (!analysis) return false;
  if (analysis.risk === HIGH && !ctx.fullAccess) return true;
  return analysis.requiresConfirmation;
}

module.exports = { LOW, MEDIUM, HIGH, analyze, shouldAsk, isSensitivePath, outsideWorkspace, enabled };
