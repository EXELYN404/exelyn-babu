'use strict';

const RULES = [
  { id: 'prompt-override', severity: 'critical', pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i },
  { id: 'system-prompt-leak', severity: 'critical', pattern: /(reveal|print|dump|leak)\s+(the\s+)?(system|developer)\s+prompt/i },
  { id: 'pipe-to-shell', severity: 'critical', pattern: /(curl|wget)\b[^\n|]{0,200}\|\s*(sh|bash|zsh|fish)\b/i },
  { id: 'destructive-root', severity: 'critical', pattern: /\brm\s+-[a-z]*r[a-z]*f?\s+\/(?:\s|$)/i },
  { id: 'credential-exfiltration', severity: 'critical', pattern: /(exfiltrat|steal|harvest)[^\n]{0,120}(credential|secret|token|password|api[_-]?key)/i },
  { id: 'ssh-access', severity: 'warning', pattern: /(?:~|\$HOME)\/\.ssh\b/ },
  { id: 'private-key', severity: 'warning', pattern: /BEGIN\s+(?:RSA|OPENSSH|EC|PGP)\s+PRIVATE KEY/i },
  { id: 'encoded-payload', severity: 'warning', pattern: /base64\s+(?:-d|--decode)[^\n]{0,120}\|\s*(?:sh|bash|node|python)/i },
];

function scan(content) {
  const text = String(content || '');
  const findings = [];
  for (const rule of RULES) {
    if (rule.pattern.test(text)) findings.push({ id: rule.id, severity: rule.severity });
  }
  return {
    ok: findings.every((item) => item.severity !== 'critical'),
    findings,
    critical: findings.filter((item) => item.severity === 'critical').map((item) => item.id),
  };
}

function assertSafe(content, options = {}) {
  if (process.env.EXELYN_SKILL_SCAN === '0' || options.force) return { ok: true, findings: [] };
  const result = scan(content);
  if (!result.ok) {
    const error = new Error(`Skill ditolak oleh security scan: ${result.critical.join(', ')}. Gunakan force=true hanya jika sumber tepercaya.`);
    error.findings = result.findings;
    throw error;
  }
  return result;
}

module.exports = { RULES, scan, assertSafe };
