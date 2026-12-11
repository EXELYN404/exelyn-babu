'use strict';

const { spawn } = require('child_process');
const { redactSecrets } = require('../utils/redact');

const MAX_CODE = Number(process.env.EXELYN_CODE_EXEC_MAX) || 20000;
const DEFAULT_TIMEOUT = Number(process.env.EXELYN_CODE_EXEC_TIMEOUT) || 30000;

function enabled() {
  return process.env.EXELYN_CODE_EXEC !== '0';
}

function remote() {
  return process.env.EXELYN_CODE_EXEC_URL ? {
    url: process.env.EXELYN_CODE_EXEC_URL,
    token: process.env.EXELYN_CODE_EXEC_TOKEN || '',
  } : null;
}

function describe() {
  if (!enabled()) return 'disabled';
  return remote() ? `remote ${remote().url}` : 'local';
}

function safeEnv(extra = {}) {
  try { return require('./sandbox').safeEnv(extra); } catch { return { ...process.env, ...extra }; }
}

function local(code, language, options = {}) {
  const command = language === 'python' ? 'python3' : process.execPath;
  const args = language === 'python' ? ['-c', code] : ['-e', code];
  const cwd = options.cwd || process.cwd();
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: safeEnv(options.env || {}), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, Math.max(1000, Number(options.timeout) || DEFAULT_TIMEOUT));
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (codeValue) => {
      clearTimeout(timer);
      resolve({ ok: codeValue === 0, exit_code: codeValue, stdout: stdout.slice(0, 20000), stderr: stderr.slice(0, 8000), mode: 'local' });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, exit_code: null, stdout, stderr: redactSecrets(err.message), mode: 'local' });
    });
  });
}

async function run(code, options = {}) {
  if (!enabled()) throw new Error('code_exec dinonaktifkan (EXELYN_CODE_EXEC=0).');
  const source = String(code || '');
  if (!source.trim()) throw new Error('code wajib diisi.');
  if (source.length > MAX_CODE) throw new Error(`code terlalu panjang (maks ${MAX_CODE} karakter).`);
  const language = String(options.language || 'javascript').toLowerCase();
  if (!['javascript', 'js', 'node', 'python', 'py'].includes(language)) throw new Error('language harus javascript atau python.');
  const normalized = language === 'python' || language === 'py' ? 'python' : 'javascript';
  const endpoint = remote();
  if (endpoint) {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(endpoint.token ? { authorization: `Bearer ${endpoint.token}` } : {}),
      },
      body: JSON.stringify({ code: source, language: normalized, timeout: Math.max(1000, Number(options.timeout) || DEFAULT_TIMEOUT) }),
      signal: AbortSignal.timeout(Math.max(5000, (Number(options.timeout) || DEFAULT_TIMEOUT) + 5000)),
    });
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = { stdout: text }; }
    const exitCode = payload.exit_code ?? (response.ok ? 0 : 1);
    return {
      ok: response.ok && (payload.ok ?? exitCode === 0),
      exit_code: exitCode,
      stdout: String(payload.stdout || '').slice(0, 20000),
      stderr: String(payload.stderr || (response.ok ? '' : text)).slice(0, 8000),
      mode: 'remote',
    };
  }
  return local(source, normalized, options);
}

function format(result) {
  const lines = [`${result.mode} · exit ${result.exit_code == null ? 'error' : result.exit_code}`];
  if (result.stdout) lines.push(`stdout:\n${result.stdout}`);
  if (result.stderr) lines.push(`stderr:\n${result.stderr}`);
  return lines.join('\n');
}

module.exports = { enabled, remote, describe, run, format };
