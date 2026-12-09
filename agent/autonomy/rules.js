'use strict';

const PATTERNS = [
  { kind: 'missing-module', repair: 'install', retryable: true, regex: /Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/i },
  { kind: 'lockfile', repair: 'lockfile', retryable: true, regex: /lockfile|package-lock|npm ci can only install/i },
  { kind: 'missing-dependency', repair: 'install', retryable: true, regex: /not found in node_modules|missing dependency|peer dep/i },
  { kind: 'network', repair: null, retryable: true, regex: /ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|socket hang up/i },
  { kind: 'permission', repair: null, retryable: false, regex: /EACCES|EPERM|permission denied/i },
  { kind: 'disk', repair: null, retryable: false, regex: /ENOSPC|no space left/i },
  { kind: 'syntax', repair: null, retryable: false, regex: /SyntaxError|Unexpected token|Unexpected end of input/i },
  { kind: 'lint', repair: 'format', retryable: true, regex: /eslint|prettier|format|lint/i },
  { kind: 'test', repair: null, retryable: false, regex: /failing|failed|assertion|AssertionError|test failed/i },
  { kind: 'timeout', repair: null, retryable: true, regex: /timed out|timeout|killed/i },
];

function classify(input = {}) {
  const text = [input.command, input.stdout, input.stderr, input.error]
    .filter(Boolean)
    .join('\n')
    .slice(0, 20000);
  for (const pattern of PATTERNS) {
    if (pattern.regex.test(text)) {
      return {
        kind: pattern.kind,
        repair: pattern.repair,
        retryable: pattern.retryable,
        summary: summarize(text, pattern.kind),
      };
    }
  }
  return { kind: 'unknown', repair: null, retryable: false, summary: summarize(text, 'unknown') };
}

function summarize(text, kind) {
  const line = String(text || '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
    .find((item) => /error|fail|denied|not found|cannot|timeout/i.test(item)) || String(text || '').split('\n')[0] || '';
  return `${kind}: ${line.replace(/\s+/g, ' ').slice(0, 240)}`;
}

function repairCommand(kind) {
  if (kind === 'install' || kind === 'missing-module' || kind === 'missing-dependency') {
    return { command: 'npm', args: ['install'], label: 'npm install' };
  }
  if (kind === 'lockfile') {
    return { command: 'npm', args: ['install', '--package-lock-only'], label: 'regenerate package-lock' };
  }
  if (kind === 'format') {
    return { command: 'npx', args: ['--no-install', 'prettier', '--write', '.'], label: 'prettier --write' };
  }
  return null;
}

function isSafeRepair(kind, config = {}) {
  if (config.autoRepair === false) return false;
  return ['install', 'missing-module', 'missing-dependency', 'lockfile', 'format'].includes(kind);
}

module.exports = { classify, repairCommand, isSafeRepair, PATTERNS };
