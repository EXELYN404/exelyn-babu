'use strict';

const { execFileSync } = require('child_process');
const github = require('./github_api');

function git(cwd, args, options = {}) {
  try {
    return {
      ok: true,
      output: execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: options.timeoutMs || 30000,
      }).trim(),
    };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message || '').trim() };
  }
}

function branch(cwd = process.cwd()) {
  const result = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return result.ok ? result.output : '';
}

function summarizeRun(run) {
  if (!run) return null;
  return {
    id: run.id,
    name: run.name,
    branch: run.head_branch,
    status: run.status,
    conclusion: run.conclusion,
    url: run.html_url,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
  };
}

async function status(cwd = process.cwd(), options = {}) {
  const info = github.repo(cwd);
  if (!info) return { ok: false, error: 'Remote GitHub tidak ditemukan.', code: 'NO_GITHUB_REMOTE' };
  const current = options.branch || branch(cwd);
  const run = await github.latestRun(cwd, { branch: current });
  return { ok: true, repo: info.full, branch: current, run: summarizeRun(run), green: run?.conclusion === 'success' };
}

async function failedLogs(cwd, run) {
  if (!run) return { ok: false, error: 'Run tidak ditemukan.' };
  const jobs = await github.runJobs(cwd, run.id);
  const failed = jobs.filter((job) => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(String(job.conclusion || '')));
  const selected = failed.length ? failed : jobs.filter((job) => job.status === 'completed');
  const parts = [];
  for (const job of selected.slice(0, 5)) {
    let log;
    try { log = await github.jobLog(cwd, job.id); } catch (err) { log = `Gagal mengambil log: ${err.message}`; }
    parts.push(`## ${job.name} (${job.conclusion || job.status})\n${String(log || '').slice(-8000)}`);
  }
  return {
    ok: true,
    run: summarizeRun(run),
    jobs: selected.map((job) => ({ id: job.id, name: job.name, conclusion: job.conclusion, status: job.status })),
    text: parts.join('\n\n') || 'Tidak ada log job yang bisa dibaca.',
  };
}

function fixPrompt(run, logs) {
  return [
    'CI gagal. Perbaiki penyebabnya sampai test lulus.',
    '',
    `Run: ${run?.name || '-'} #${run?.id || '-'}`,
    `Branch: ${run?.head_branch || '-'}`,
    `Kesimpulan: ${run?.conclusion || '-'}`,
    `URL: ${run?.html_url || '-'}`,
    '',
    'Log kegagalan:',
    String(logs || '').slice(0, 12000),
    '',
    'Instruksi:',
    '1. Baca log dan cari akar masalah, bukan hanya gejala.',
    '2. Perbaiki kode atau test yang relevan.',
    '3. Jalankan test yang gagal secara lokal.',
    '4. Jangan mengubah CI hanya untuk membuatnya hijau.',
    '5. Jangan commit atau push; proses luar akan melakukannya setelah perubahan bersih.',
  ].join('\n');
}

function commitAndPush(cwd, options = {}) {
  const statusResult = git(cwd, ['status', '--porcelain']);
  if (!statusResult.ok) return statusResult;
  if (!statusResult.output) return { ok: true, changed: false, message: 'Tidak ada perubahan untuk di-commit.' };
  const current = options.branch || branch(cwd);
  const added = git(cwd, ['add', '-A']);
  if (!added.ok) return added;
  const message = options.message || `fix(ci): perbaiki kegagalan workflow ${new Date().toISOString().slice(0, 10)}`;
  const committed = git(cwd, ['commit', '-m', message]);
  if (!committed.ok) return committed;
  const pushed = git(cwd, ['push', 'origin', current], { timeoutMs: 120000 });
  if (!pushed.ok) return { ...pushed, committed: true };
  return { ok: true, changed: true, branch: current, commit: git(cwd, ['rev-parse', 'HEAD']).output, push: pushed.output };
}

async function waitForRun(cwd, options = {}) {
  const started = Date.now();
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 10 * 60 * 1000);
  const pollMs = Math.max(1000, Number(options.pollMs) || 8000);
  while (Date.now() - started < timeoutMs) {
    const run = await github.latestRun(cwd, { branch: options.branch });
    if (run && run.id !== options.afterRunId && run.status === 'completed') return summarizeRun(run);
    if (options.onEvent) {
      try {
        options.onEvent({ type: 'ci_wait', run: summarizeRun(run), elapsedMs: Date.now() - started });
      } catch {}
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return null;
}

async function watch(cwd = process.cwd(), options = {}) {
  const info = github.repo(cwd);
  if (!info) return { ok: false, error: 'Remote GitHub tidak ditemukan.', code: 'NO_GITHUB_REMOTE' };
  if (typeof options.fix !== 'function') return { ok: false, error: 'Callback fix wajib diisi.' };
  const current = options.branch || branch(cwd);
  const maxAttempts = Math.max(1, Math.min(8, Number(options.maxAttempts) || 3));
  const attempts = [];
  let lastRunId = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let run = await github.latestRun(cwd, { branch: current });
    if (!run) return { ok: true, status: 'no-run', repo: info.full, branch: current, attempts };
    if (run.status !== 'completed') {
      run = await waitForRun(cwd, { branch: current, afterRunId: null, timeoutMs: options.runTimeoutMs, pollMs: options.pollMs, onEvent: options.onEvent });
      if (!run) return { ok: false, status: 'timeout', error: 'Workflow tidak selesai dalam batas waktu.', attempts };
    }
    if (run.conclusion === 'success') return { ok: true, status: 'green', repo: info.full, branch: current, run, attempts };
    if (lastRunId === run.id) {
      return { ok: false, status: 'no-new-run', error: 'Tidak ada workflow baru setelah perbaikan. Pastikan perubahan sudah di-push.', run, attempts };
    }
    lastRunId = run.id;
    const logs = await failedLogs(cwd, run);
    if (options.onEvent) {
      try { options.onEvent({ type: 'ci_failure', run: logs.run, jobs: logs.jobs, attempt }); } catch {}
    }
    const fixed = await options.fix({ run: logs.run, logs: logs.text, attempt, repo: info.full, branch: current });
    if (fixed && fixed.ok === false) return { ok: false, status: 'fix-failed', error: fixed.error || 'Perbaikan gagal.', run, attempts };
    const pushed = options.commit === false ? { ok: true, changed: false } : commitAndPush(cwd, { branch: current, message: options.message });
    if (pushed && pushed.ok === false) return { ok: false, status: 'push-failed', error: pushed.error, run, attempts };
    attempts.push({ attempt, run: run.id, conclusion: run.conclusion, fixed: Boolean(pushed?.changed), commit: pushed?.commit || null });
    const next = await waitForRun(cwd, {
      branch: current,
      afterRunId: run.id,
      timeoutMs: options.waitTimeoutMs,
      pollMs: options.pollMs,
      onEvent: options.onEvent,
    });
    if (!next) return { ok: false, status: 'no-new-run', error: 'Workflow baru tidak muncul setelah push.', run, attempts };
    if (next.conclusion === 'success') return { ok: true, status: 'green', repo: info.full, branch: current, run: next, attempts };
    if (attempt === maxAttempts) return { ok: false, status: 'max-attempts', error: `Masih gagal setelah ${maxAttempts} percobaan.`, run: next, attempts };
  }
  return { ok: false, status: 'failed', error: 'Batas percobaan habis.', attempts };
}

function format(result) {
  if (!result) return 'CI tidak tersedia.';
  const lines = [];
  if (result.repo) lines.push(`repo    ${result.repo}`);
  if (result.branch) lines.push(`branch  ${result.branch}`);
  if (result.status) lines.push(`status  ${result.status}`);
  if (result.run) lines.push(`run     #${result.run.id} ${result.run.name || ''} · ${result.run.conclusion || result.run.status || ''}`);
  if (result.error) lines.push(`error   ${result.error}`);
  for (const attempt of result.attempts || []) lines.push(`attempt ${attempt.attempt}: run #${attempt.run} ${attempt.conclusion} · fixed=${attempt.fixed}${attempt.commit ? ` · ${attempt.commit.slice(0, 8)}` : ''}`);
  return lines.join('\n') || 'CI selesai.';
}

module.exports = { branch, status, failedLogs, fixPrompt, commitAndPush, waitForRun, watch, format, summarizeRun };
