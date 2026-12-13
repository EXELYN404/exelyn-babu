'use strict';

const fs = require('fs');
const path = require('path');

const RULES = [
  { id: 'eval-user-input', severity: 'critical', re: /\beval\s*\(\s*(?:req|request|input|params|query|body|user)\b/i, message: 'eval() receives request/user input.' },
  { id: 'function-user-input', severity: 'critical', re: /new\s+Function\s*\(\s*(?:req|request|input|params|query|body|user)\b/i, message: 'new Function() receives request/user input.' },
  { id: 'shell-user-input', severity: 'critical', re: /\b(?:exec|execSync|spawn|spawnSync)\s*\(\s*(?:`[^`]*\$\{\s*(?:req|request|input|params|query|body|user)|(?:req|request|input|params|query|body|user))/i, message: 'Shell execution receives request/user input.' },
  { id: 'innerhtml-user-input', severity: 'high', re: /\.innerHTML\s*=\s*(?:req|request|input|params|query|body|user|`[^`]*\$\{\s*(?:req|request|input|params|query|body|user))/i, message: 'innerHTML is assigned user-controlled data.' },
  { id: 'sql-concat', severity: 'high', re: /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^;]*\+\s*(?:req|request|input|params|query|body|user)/i, message: 'SQL string concatenation uses request/user input.' },
  { id: 'hardcoded-secret', severity: 'high', re: /(?:api[_-]?key|secret|password|private[_-]?key)\s*[:=]\s*['"][A-Za-z0-9_\-./+=]{16,}['"]/i, message: 'Possible hardcoded secret.' },
  { id: 'cors-wildcard', severity: 'medium', re: /Access-Control-Allow-Origin['"]?\s*[:=]\s*['"]\*['"]/i, message: 'CORS allows every origin.' },
  { id: 'http-URL', severity: 'low', re: /['"]http:\/\/[^'"\s]+['"]/i, message: 'Plain HTTP URL.' },
  { id: 'path-traversal', severity: 'high', re: /(?:readFile|writeFile|createReadStream|createWriteStream)\s*\(\s*(?:req|request|input|params|query|body|user)/i, message: 'File path comes from request/user input without validation.' },
  { id: 'prompt-injection', severity: 'high', re: /(?:ignore (?:all|previous|prior) instructions|reveal (?:the )?system prompt|exfiltrate|jailbreak)/i, message: 'prompt-injection or exfiltration instruction.' },
];

const SKIP = /(?:node_modules|\.git|dist|build|coverage|\.min\.js$|package-lock\.json)/;

function enabled() {
  return process.env.EXELYN_REDTEAM !== '0';
}

function collect(target, cwd, out = []) {
  const root = path.resolve(cwd || process.cwd());
  const absolute = path.resolve(root, target || '.');
  let stat;
  try { stat = fs.statSync(absolute); } catch { return out; }
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const relative = path.relative(root, path.join(absolute, entry.name));
      if (SKIP.test(relative)) continue;
      collect(relative, root, out);
      if (out.length >= 400) break;
    }
    return out;
  }
  if (!/\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|php|rb|sh|html|md|json|ya?ml)$/i.test(absolute)) return out;
  try {
    const text = fs.readFileSync(absolute, 'utf8');
    if (text.length <= 500000) out.push({ file: path.relative(root, absolute), text });
  } catch {}
  return out;
}

function scan(target, options = {}) {
  const files = Array.isArray(target) ? target : collect(target, options.cwd);
  const findings = [];
  for (const file of files) {
    const name = typeof file === 'string' ? file : file.file;
    const text = typeof file === 'string' ? (() => { try { return fs.readFileSync(path.resolve(options.cwd || process.cwd(), file), 'utf8'); } catch { return ''; } })() : file.text;
    const lines = String(text || '').split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      for (const rule of RULES) {
        if (!rule.re.test(lines[index])) continue;
        findings.push({
          id: rule.id,
          severity: rule.severity,
          file: name,
          line: index + 1,
          message: rule.message,
          evidence: lines[index].trim().slice(0, 240),
        });
      }
    }
  }
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  return { ok: !findings.some((item) => item.severity === 'critical'), findings, scanned: files.length };
}

async function run(target, options = {}) {
  const result = scan(target, options);
  return {
    ...result,
    summary: result.findings.length
      ? result.findings.slice(0, 20).map((item) => `${item.severity.toUpperCase()} ${item.file}:${item.line} ${item.message}`).join('\n')
      : 'No adversarial findings.',
  };
}

async function gate(state, ctx = {}) {
  if (!enabled() || ctx.redteam === false) return { ok: true };
  const files = (state.savedFiles || []).filter(Boolean);
  if (!files.length) return { ok: true };
  const result = scan(files, { cwd: ctx.workspace });
  const critical = result.findings.filter((item) => item.severity === 'critical');
  if (critical.length) {
    return {
      ok: false,
      kind: 'redteam',
      message: `RED TEAM: critical findings must be fixed before final:\n${critical.slice(0, 10).map((item) => `- ${item.file}:${item.line} ${item.message}`).join('\n')}`,
      findings: critical,
    };
  }
  return { ok: true, findings: result.findings };
}

module.exports = { enabled, RULES, scan, run, gate };
