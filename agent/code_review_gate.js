'use strict';

const fs = require('fs');
const path = require('path');
const prReview = require('./pr_review');

const CODE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|kt|rb|php)$/i;
const BLOCKING = new Set(['critical', 'high']);

function check(state = {}, ctx = {}) {
  if (ctx.codeReviewGate === false) return { ok: true, skipped: true };
  const root = path.resolve(ctx.workspace || process.cwd());
  const files = [...new Set(state.savedFiles || [])]
    .filter((file) => CODE.test(String(file)))
    .map((file) => ({ file: String(file), absolute: path.resolve(root, String(file)) }))
    .filter((item) => item.absolute.startsWith(`${root}${path.sep}`) || item.absolute === root);
  const findings = [];
  for (const item of files) {
    let text;
    try { text = fs.readFileSync(item.absolute, 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, index) => {
      for (const rule of prReview.RULES) {
        if (!BLOCKING.has(rule.severity) || !rule.re.test(line)) continue;
        findings.push({ path: item.file, line: index + 1, severity: rule.severity, rule: rule.id, text: line.trim().slice(0, 240) });
      }
    });
  }
  if (!findings.length) return { ok: true, skipped: false, findings };
  const lines = findings.slice(0, 12).map((item) => `- [${item.severity}] ${item.path}:${item.line} ${item.rule}: ${item.text}`);
  return {
    ok: false,
    kind: 'code_review',
    findings,
    message: [
      'CODE REVIEW failed: the changed code contains blocking findings.',
      ...lines,
      '',
      'Remove the unsafe pattern, use a safe alternative, then verify again before answering final.',
    ].join('\n'),
  };
}

module.exports = { check, CODE, BLOCKING };
