'use strict';

const { execFileSync } = require('child_process');
const github = require('./github_api');

const RULES = [
  { id: 'private-key', severity: 'critical', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { id: 'secret', severity: 'critical', re: /\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*['"][^'"]{16,}['"]/i },
  { id: 'eval', severity: 'high', re: /\b(?:eval|new\s+Function)\s*\(/ },
  { id: 'shell-exec', severity: 'high', re: /\b(?:execSync|exec)\s*\([^)]*(?:req\.|input|body|query|params)/ },
  { id: 'debugger', severity: 'medium', re: /\bdebugger\b/ },
  { id: 'console-log', severity: 'low', re: /\bconsole\.log\s*\(/ },
  { id: 'focused-test', severity: 'high', re: /\b(?:describe|it|test)\.only\s*\(/ },
  { id: 'suppression', severity: 'medium', re: /\b(?:eslint-disable|@ts-ignore|@ts-nocheck)\b/ },
  { id: 'todo', severity: 'low', re: /\b(?:TODO|FIXME|HACK)\b/ },
  { id: 'plain-http', severity: 'medium', re: /['"]http:\/\/(?!localhost|127\.0\.0\.1)/ },
];

function git(cwd, args, options = {}) {
  try {
    return { ok: true, output: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: options.timeoutMs || 60000 }).trim() };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message || '').trim() };
  }
}

function parseDiff(diff) {
  const files = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;
  for (const line of String(diff || '').split('\n')) {
    const header = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (header) {
      current = { path: header[2], oldPath: header[1], added: [], removed: [], binary: false };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (/^Binary files /.test(line)) current.binary = true;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) {
      current.added.push({ line: newLine, text: line.slice(1) });
      newLine += 1;
    } else if (line.startsWith('-')) {
      current.removed.push({ line: oldLine, text: line.slice(1) });
      oldLine += 1;
    } else {
      oldLine += 1;
      newLine += 1;
    }
  }
  return files;
}

function heuristicReview(diff) {
  const files = parseDiff(diff);
  const comments = [];
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += file.added.length;
    deletions += file.removed.length;
    if (file.binary) continue;
    const isTest = /(?:^|\/)(?:test|tests|__tests__)\//.test(file.path) || /\.(?:test|spec)\.[^.]+$/.test(file.path);
    if (isTest && file.added.length === 0 && file.removed.length > 0) {
      comments.push({ path: file.path, line: 1, severity: 'high', body: 'Test file deleted without a replacement. Make sure coverage does not drop.' });
    }
    for (const item of file.added) {
      for (const rule of RULES) {
        if (!rule.re.test(item.text)) continue;
        if (rule.id === 'console-log' && /(?:^|\/)(?:scripts|bin|cli)\//.test(file.path)) continue;
        comments.push({ path: file.path, line: item.line, severity: rule.severity, body: `finding ${rule.id}: ${item.text.trim().slice(0, 220)}` });
      }
      if (/\b(?:password|secret|token)\b\s*=\s*['"][^'"]+['"]/i.test(item.text)) {
        comments.push({ path: file.path, line: item.line, severity: 'critical', body: 'Kredensial terlihat di-hardcode. Pindahkan ke env/vault.' });
      }
    }
  }
  if (additions + deletions > 900) {
    comments.push({ path: files[0]?.path || '', line: 1, severity: 'medium', body: `large diff (${additions} add, ${deletions} delete). Split it into smaller PRs so review stays safe.` });
  }
  const seen = new Set();
  const unique = comments.filter((item) => {
    const key = `${item.path}:${item.line}:${item.body}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 40);
  return { files, additions, deletions, comments: unique };
}

function parseAiJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function aiReview(diff) {
  const router = require('../provider/router');
  if (!router.hasAnyProvider()) return null;
  const prompt = [
    'Review the following pull request. Return valid JSON only, without markdown.',
    'Skema: {"summary":"...","comments":[{"path":"file","line":1,"severity":"critical|high|medium|low","body":"..."}]}',
    'Focus on real bugs, security risks, regressions, and missing tests. Do not comment on cosmetic style.',
    '',
    String(diff || '').slice(0, 18000),
  ].join('\n');
  try {
    const output = await router.call(prompt, { role: 'checker', temperature: 0.1, maxTokens: 1200, cache: false });
    const parsed = parseAiJson(output);
    if (!parsed || !Array.isArray(parsed.comments)) return null;
    return {
      summary: String(parsed.summary || '').slice(0, 2000),
      comments: parsed.comments.slice(0, 30).map((item) => ({
        path: String(item.path || ''),
        line: Math.max(1, Number(item.line) || 1),
        severity: ['critical', 'high', 'medium', 'low'].includes(item.severity) ? item.severity : 'medium',
        body: String(item.body || '').slice(0, 1200),
      })).filter((item) => item.path && item.body),
    };
  } catch {
    return null;
  }
}

function summaryBody(review, pr) {
  const counts = review.comments.reduce((acc, item) => {
    acc[item.severity] = (acc[item.severity] || 0) + 1;
    return acc;
  }, {});
  return [
    `## review automatically${pr?.number ? ` PR #${pr.number}` : ''}`,
    '',
    review.summary || 'No major findings from the automated check.',
    '',
    `File: ${review.files.length} · +${review.additions} / -${review.deletions}`,
    `finding: critical ${counts.critical || 0}, high ${counts.high || 0}, medium ${counts.medium || 0}, low ${counts.low || 0}`,
    '',
    '_This review was generated automatically. Manual verification is still required._',
  ].join('\n');
}

async function review(options = {}) {
  const cwd = options.cwd || process.cwd();
  let number = Number(options.number || options.pr || 0);
  if (!number) {
    const current = require('./ci_autofix').branch(cwd);
    const pr = await github.openPullForBranch(cwd, current);
    if (!pr) return { ok: false, error: 'No PR found for this branch.' };
    number = pr.number;
  }
  const pr = await github.pull(cwd, number);
  const diff = await github.pullDiff(cwd, number);
  const heuristic = heuristicReview(diff);
  let ai = null;
  if (options.ai !== false) ai = await aiReview(diff);
  const comments = [...(ai?.comments || []), ...heuristic.comments];
  const seen = new Set();
  const unique = comments.filter((item) => {
    const key = `${item.path}:${item.line}:${item.body}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 50);
  const result = {
    ok: true,
    pr: { number: pr.number, title: pr.title, url: pr.html_url, branch: pr.head?.ref, base: pr.base?.ref, draft: pr.draft },
    summary: ai?.summary || (unique.length ? `found ${unique.length} findings that need review.` : 'No major findings.'),
    files: heuristic.files.map((file) => file.path),
    additions: heuristic.additions,
    deletions: heuristic.deletions,
    comments: unique,
  };
  result.body = summaryBody(result, result.pr);
  if (options.post) {
    try {
      result.posted = await github.postReview(cwd, number, result.body, result.comments);
    } catch (err) {
      result.posted = await github.comment(cwd, number, `${result.body}\n\n_Inline comments cannot dipasang: ${err.message}_`);
      result.postError = err.message;
    }
  }
  return result;
}

async function prepareBranch(cwd, number) {
  const pr = await github.pull(cwd, number);
  const ref = `exelyn/pr-${number}`;
  const fetched = git(cwd, ['fetch', 'origin', `pull/${number}/head:${ref}`], { timeoutMs: 120000 });
  if (!fetched.ok) return { ok: false, error: fetched.error, pr };
  const checked = git(cwd, ['checkout', ref]);
  if (!checked.ok) return { ok: false, error: checked.error, pr };
  return { ok: true, pr, branch: ref, head: pr.head?.ref };
}

async function fix(options = {}) {
  const cwd = options.cwd || process.cwd();
  if (typeof options.fix !== 'function') return { ok: false, error: 'Callback fix wajib diisi.' };
  const prepared = await prepareBranch(cwd, Number(options.number || options.pr));
  if (!prepared.ok) return prepared;
  const reviewed = await review({ ...options, cwd, number: prepared.pr.number, post: false });
  const fixed = await options.fix({ pr: prepared.pr, review: reviewed, branch: prepared.branch });
  if (fixed && fixed.ok === false) return { ...fixed, pr: prepared.pr };
  const current = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).output;
  const status = git(cwd, ['status', '--porcelain']);
  if (!status.output) return { ok: true, changed: false, pr: prepared.pr, review: reviewed, message: 'Tidak ada perubahan.' };
  const added = git(cwd, ['add', '-A']);
  if (!added.ok) return { ok: false, error: added.error, pr: prepared.pr };
  const committed = git(cwd, ['commit', '-m', options.message || `fix(pr): alamatkan review PR #${prepared.pr.number}`]);
  if (!committed.ok) return { ok: false, error: committed.error, pr: prepared.pr };
  const head = prepared.pr.head?.ref;
  const pushed = head ? git(cwd, ['push', 'origin', `HEAD:${head}`], { timeoutMs: 120000 }) : { ok: false, error: 'PR branch is unknown.' };
  return { ok: pushed.ok, changed: true, pr: prepared.pr, review: reviewed, branch: current, push: pushed.output || pushed.error };
}

function format(result) {
  if (!result) return 'Review is not available.';
  if (!result.ok) return `review failed: ${result.error || 'unknown'}`;
  const lines = [];
  if (result.pr) lines.push(`PR      #${result.pr.number} ${result.pr.title || ''}`);
  if (result.summary) lines.push('', result.summary);
  lines.push(`File    ${result.files?.length || 0} · +${result.additions || 0} / -${result.deletions || 0}`);
  for (const item of result.comments || []) lines.push(`[${item.severity}] ${item.path}:${item.line} ${item.body}`);
  if (result.posted) lines.push('', `review dipublikasikan: ${result.posted.html_url || 'ok'}`);
  return lines.join('\n');
}

module.exports = { RULES, parseDiff, heuristicReview, parseAiJson, aiReview, review, prepareBranch, fix, format, summaryBody };
