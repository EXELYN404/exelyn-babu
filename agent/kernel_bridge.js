'use strict';

// Bridge to the Exelyn Kernel (the Lyn-compiled local daemon).
//
// The kernel owns policy decisions, the hash-chained memory ledger, evidence,
// the mission queue, and the forged-tool registry. This module supervises the
// process and exposes small async helpers. When the kernel is not running every
// helper degrades to a no-op so the agent still works without it.

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

// The kernel runtime serves each persistent connection from one of its eight
// worker threads, so the client must not open more sockets than the pool.
const keepAliveAgent = new http.Agent({
  keepAlive: true,
  maxSockets: Math.max(1, Number(process.env.EXELYN_KERNEL_MAX_SOCKETS) || 8),
  maxFreeSockets: Math.max(1, Number(process.env.EXELYN_KERNEL_MAX_SOCKETS) || 8),
  timeout: 30000,
});

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 7420;
const HEALTH_TIMEOUT_MS = 800;
const REQUEST_TIMEOUT_MS = 5000;

const state = {
  enabled: false,
  external: false,
  starting: null,
  child: null,
  port: DEFAULT_PORT,
  token: '',
  url: '',
  dataDir: '',
  restarts: [],
  stopping: false,
  lastError: '',
};

function truthy(value) {
  return /^(1|true|yes|on)$/i.test(String(value || ''));
}

function disabledByEnv() {
  return /^(0|false|no|off)$/i.test(String(process.env.EXELYN_KERNEL || ''));
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function logPath() {
  return path.join(state.dataDir || path.join(ROOT, 'memory', 'kernel'), 'kernel.log');
}

function appendLog(chunk) {
  try {
    fs.appendFileSync(logPath(), chunk);
  } catch {}
}

function request(method, route, body, options = {}) {
  return new Promise((resolve, reject) => {
    if (!state.url) {
      reject(new Error('kernel is not running'));
      return;
    }
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const url = new URL(route, state.url);
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      agent: keepAliveAgent,
      timeout: Number(options.timeout || REQUEST_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'content-length': payload ? payload.length : 0,
        ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
        if (res.statusCode >= 400) {
          const error = new Error((parsed && (parsed.error || parsed.reason)) || `kernel HTTP ${res.statusCode}`);
          error.status = res.statusCode;
          error.body = parsed;
          reject(error);
          return;
        }
        resolve(parsed);
      });
    });
    req.on('timeout', () => req.destroy(new Error('kernel request timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function healthy() {
  if (!state.url) return false;
  try {
    const body = await request('GET', '/v1/health', null, { timeout: HEALTH_TIMEOUT_MS });
    return Boolean(body && body.ok);
  } catch {
    return false;
  }
}

async function waitForHealth(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthy()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

function scheduleRestart() {
  if (state.stopping || state.external) return;
  const now = Date.now();
  state.restarts = state.restarts.filter((ts) => now - ts < 60000);
  if (state.restarts.length >= 3) {
    state.lastError = 'kernel crashed repeatedly; restart suppressed';
    return;
  }
  state.restarts.push(now);
  setTimeout(() => {
    start({ silent: true }).catch(() => {});
  }, 500).unref();
}

function start(options = {}) {
  if (state.starting) return state.starting;
  if (state.enabled && state.url) return Promise.resolve(true);
  if (disabledByEnv()) return Promise.resolve(false);

  state.starting = (async () => {
    state.dataDir = process.env.EXELYN_KERNEL_DATA
      ? path.resolve(process.env.EXELYN_KERNEL_DATA)
      : path.join(ROOT, 'memory', 'kernel');
    try { fs.mkdirSync(state.dataDir, { recursive: true }); } catch {}
    state.token = process.env.EXELYN_KERNEL_TOKEN || crypto.randomBytes(24).toString('hex');

    const externalUrl = String(process.env.EXELYN_KERNEL_URL || '').trim();
    if (externalUrl) {
      state.url = externalUrl.replace(/\/+$/, '');
      state.port = Number(new URL(state.url).port || 80);
      state.external = true;
      state.enabled = await waitForHealth(3000);
      return state.enabled;
    }

    const binary = path.join(ROOT, 'dist', 'exelyn-kernel');
    if (!fs.existsSync(binary)) {
      state.lastError = `kernel binary missing at ${binary}`;
      if (!options.silent) console.warn(`[kernel] ${state.lastError}; run core_lyn/build.sh`);
      return false;
    }

    state.port = Number(process.env.EXELYN_KERNEL_PORT || DEFAULT_PORT);
    state.url = `http://127.0.0.1:${state.port}`;
    state.external = false;

    if (await healthy()) {
      // Another supervisor already owns this port; attach instead of fighting.
      state.external = true;
      state.enabled = true;
      return true;
    }

    const child = spawn(binary, [], {
      cwd: ROOT,
      env: {
        ...process.env,
        EXELYN_KERNEL_DATA: state.dataDir,
        EXELYN_KERNEL_TOKEN: state.token,
        EXELYN_KERNEL_PORT: String(state.port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    state.child = child;
    state.stopping = false;
    const forward = (chunk) => {
      appendLog(chunk);
      if (truthy(process.env.EXELYN_KERNEL_LOG)) process.stderr.write(chunk);
    };
    child.stdout.on('data', forward);
    child.stderr.on('data', forward);
    child.on('exit', (code, signal) => {
      state.enabled = false;
      state.child = null;
      if (!state.stopping) {
        state.lastError = `kernel exited (code=${code}, signal=${signal})`;
        appendLog(`\n[kernel] exited code=${code} signal=${signal}\n`);
        scheduleRestart();
      }
    });

    state.enabled = await waitForHealth(5000);
    if (!state.enabled) {
      state.lastError = 'kernel did not become healthy';
      if (!options.silent) console.warn('[kernel] failed to become healthy');
    }
    return state.enabled;
  })().finally(() => {
    state.starting = null;
  });

  return state.starting;
}

function stop() {
  state.stopping = true;
  state.enabled = false;
  const child = state.child;
  state.child = null;
  if (!child || state.external) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
}

function isEnabled() {
  return Boolean(state.enabled && state.url);
}

function turnId(ctx = {}) {
  return String(
    ctx.kernelTurnId
    || ctx.sessionId
    || (ctx.state && (ctx.state.sessionId || ctx.state.turnId))
    || process.env.EXELYN_KERNEL_TURN
    || 'session'
  );
}

function workspaceOf(ctx = {}) {
  return String(ctx.workspace || (ctx.state && ctx.state.workspace) || process.cwd());
}

function budgetBody(ctx = {}) {
  const budget = ctx.budget && typeof ctx.budget === 'object' ? ctx.budget : {};
  return {
    tokens_limit: Number(budget.tokensLimit ?? budget.tokenLimit ?? process.env.EXELYN_TOKEN_BUDGET ?? 200000),
    tokens_spent: Number(budget.tokensSpent ?? budget.tokens ?? 0),
    steps_limit: Number(budget.stepsLimit ?? process.env.EXELYN_STEP_BUDGET ?? 100),
    steps: Number(budget.steps ?? ctx.step ?? 0),
    commands_limit: Number(budget.commandsLimit ?? process.env.EXELYN_COMMAND_BUDGET ?? 200),
    commands: Number(budget.commands ?? 0),
    tool_calls_limit: Number(budget.toolCallsLimit ?? process.env.EXELYN_TOOL_CALL_BUDGET ?? 400),
    tool_calls: Number(budget.toolCalls ?? 0),
  };
}

async function policyCheck(tool, args = {}, ctx = {}) {
  if (!isEnabled()) return { decision: 'ALLOW', reason: 'kernel disabled', skipped: true };
  if (ctx.fullAccess === true) return { decision: 'ALLOW', reason: 'full access', skipped: true };
  const command = String(args.command || args.cmd || args.script || args.shell || '');
  const target = String(args.path || args.file || args.target || '');
  try {
    const body = await request('POST', '/v1/policy/evaluate', {
      tool: String(tool || ''),
      path: target,
      command,
      workspace: workspaceOf(ctx),
      ...budgetBody(ctx),
    });
    return body || { decision: 'ALLOW', reason: 'empty kernel response', skipped: true };
  } catch (error) {
    state.lastError = error.message;
    const failClosed = truthy(process.env.EXELYN_KERNEL_FAIL_CLOSED);
    return {
      decision: failClosed ? 'DENY' : 'ALLOW',
      reason: failClosed ? `kernel unavailable: ${error.message}` : `kernel unavailable: ${error.message}`,
      skipped: true,
      error: error.message,
    };
  }
}

function classifyEvidence(tool, args = {}, ok = true) {
  const name = String(tool || '');
  const command = String(args.command || args.cmd || '');
  if (/^(write_file|edit_file|append_file|prepend_file|insert_file|write_json|delete_file|move_file|copy_file|apply_patch|multi_edit|replace_in_files|undo_edit|make_dir)$/.test(name)) {
    return 'mutation';
  }
  if (['verify', 'test_run', 'web_audit', 'web_verify', 'security_scan', 'lsp'].includes(name)) {
    return 'verification';
  }
  if (['run_command', 'run_script', 'shell_session', 'bash', 'terminal'].includes(name)) {
    if (/(^|[;&|])\s*(rm|mv|cp|install|touch|mkdir|rmdir|chmod|chown|sed\s+-i|perl\s+-i|tee|truncate|dd|git\s+(add|commit|push|apply|checkout|restore|reset|clean))\b|>>?\s*\S/.test(command)) {
      return 'mutation';
    }
    if (/\b(test|tests|spec|lint|typecheck|tsc|build|compile|check|audit|verify)\b/i.test(command)) return 'verification';
  }
  return ok ? 'observation' : 'failure';
}

function recordEvidence(payload) {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  return request('POST', '/v1/evidence/record', payload).catch((error) => {
    state.lastError = error.message;
    return { skipped: true, error: error.message };
  });
}

function observeTool(tool, args, ctx, result, ok) {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  const kind = classifyEvidence(tool, args, ok);
  return recordEvidence({
    turn_id: turnId(ctx),
    kind,
    tool: String(tool || ''),
    path: String(args.path || args.file || ''),
    command: String(args.command || args.cmd || ''),
    ok: ok !== false,
    summary: String(result == null ? '' : result).slice(0, 500),
  });
}

async function verifyEvidence(ctx = {}, claimSuccess = true) {
  if (!isEnabled()) return { decision: 'ALLOW', reason: 'kernel disabled', skipped: true };
  try {
    return await request('POST', '/v1/evidence/verify', {
      turn_id: turnId(ctx),
      claim_success: claimSuccess !== false,
    });
  } catch (error) {
    state.lastError = error.message;
    return { decision: 'ALLOW', reason: `kernel unavailable: ${error.message}`, skipped: true, error: error.message };
  }
}

function appendMemory(entry = {}) {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  const payload = String(entry.payload ?? entry.content ?? '');
  if (!payload) return Promise.resolve({ skipped: true });
  return request('POST', '/v1/memory/append', {
    kind: String(entry.kind || entry.type || 'note'),
    workspace: String(entry.workspace || ''),
    session_id: String(entry.sessionId || entry.session_id || ''),
    payload,
    idem_key: String(entry.idemKey || entry.idem_key || sha256(`${entry.kind || entry.type || 'note'}|${payload}`)),
  }).catch((error) => {
    state.lastError = error.message;
    return { skipped: true, error: error.message };
  });
}

async function queryMemory(query = '', limit = 20) {
  if (!isEnabled()) return { entries: [], skipped: true };
  try {
    const params = new URLSearchParams({ q: String(query || ''), limit: String(limit || 20) });
    const body = await request('GET', `/v1/memory/query?${params}`);
    return (body && body.data) || { entries: [] };
  } catch (error) {
    state.lastError = error.message;
    return { entries: [], error: error.message };
  }
}

function verifyLedger() {
  if (!isEnabled()) return Promise.resolve({ ok: false, skipped: true });
  return request('GET', '/v1/memory/ledger/verify').catch((error) => ({ ok: false, error: error.message }));
}

function enqueueMission(mission = {}) {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  return request('POST', '/v1/missions/enqueue', mission).catch((error) => ({ skipped: true, error: error.message }));
}

function claimMission(worker, leaseMs = 60000) {
  if (!isEnabled()) return Promise.resolve({ has_mission: false, skipped: true });
  return request('POST', '/v1/missions/claim', { worker: String(worker || 'worker'), lease_ms: Number(leaseMs) })
    .then((body) => (body && body.data) || { has_mission: false })
    .catch((error) => ({ has_mission: false, error: error.message }));
}

function completeMission(id, status = 'completed', result = '', error = '') {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  return request('POST', '/v1/missions/complete', { id, status, result, error }).catch((err) => ({ skipped: true, error: err.message }));
}

function missionStats() {
  if (!isEnabled()) return Promise.resolve({ skipped: true });
  return request('GET', '/v1/missions/stats').then((body) => (body && body.data) || {}).catch((error) => ({ error: error.message }));
}

function forgeStage(name, source) {
  if (!isEnabled()) return Promise.resolve({ ok: false, skipped: true });
  return request('POST', '/v1/forge/build', { name, source }).catch((error) => ({ ok: false, error: error.message }));
}

function forgeComplete(payload = {}) {
  if (!isEnabled()) return Promise.resolve({ ok: false, skipped: true });
  return request('POST', '/v1/forge/complete', payload).catch((error) => ({ ok: false, error: error.message }));
}

function forgeList() {
  if (!isEnabled()) return Promise.resolve({ tools: [], skipped: true });
  return request('GET', '/v1/forge/list').then((body) => (body && body.data) || { tools: [] }).catch((error) => ({ tools: [], error: error.message }));
}

async function status() {
  if (!isEnabled()) return { enabled: false, lastError: state.lastError };
  try {
    const health = await request('GET', '/v1/health', null, { timeout: HEALTH_TIMEOUT_MS });
    return { enabled: true, url: state.url, external: state.external, health };
  } catch (error) {
    return { enabled: false, url: state.url, error: error.message, lastError: state.lastError };
  }
}

module.exports = {
  start,
  stop,
  isEnabled,
  status,
  policyCheck,
  classifyEvidence,
  recordEvidence,
  observeTool,
  verifyEvidence,
  appendMemory,
  queryMemory,
  verifyLedger,
  enqueueMission,
  claimMission,
  completeMission,
  missionStats,
  forgeStage,
  forgeComplete,
  forgeList,
  turnId,
  _state: state,
};
