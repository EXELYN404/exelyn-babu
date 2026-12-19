'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const provider = require('../provider/router');
const memory = require('../utils/memory_engine');
const workingMemory = require('../utils/working_memory');
const durableMemory = require('../utils/durable_memory');
const { buildSystemPrompt } = require('./system_prompt');
const tools = require('./modern_tools');
const toolCallArgs = require('./tool_call_args');
const providerPrompts = require('./provider_prompts');
const audit = require('./audit');
const safetyRails = require('./safety_rails');
const guardrails = require('./guardrails');
const stuckDetector = require('./stuck_detector');
const codingGuard = require('./coding_guard');
const cache = require('./cache');
const judge = require('./judge');
const thinking = require('./thinking');
const lsp = require('./lsp');
const skills = require('./skills');
const toolRouter = require('./tool_router');
const workspaceState = require('./workspace_state');
const projects = require('../utils/projects');
const { redactSecrets } = require('../utils/redact');
const { stripSystemPromptLeak } = require('../utils/prompt_leak');
const { looksLikeThinking } = require('../provider/reasoning');
const timeouts = require('../utils/timeouts');
const taskContract = require('./task_contract');
const contextIntegrity = require('./context_integrity');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_MAX_STEPS = 32;
const SMALL_TASK_MAX_STEPS = 16;
const FAST_TOOLS = [
  'read_file', 'write_file', 'edit_file', 'list_files', 'search_files',
  'run_command', 'shell_session', 'finish', 'todo_write', 'todo_read', 'web_search',
  'fetch_url', 'skill_list', 'skill_view', 'invoke_skill', 'tool_search', 'ask_oracle', 'capability_list', 'calculator', 'time',
  'agent_metrics', 'plugin_manage', 'observability_status',
];

// Fast turns still need the tools the request actually asks for. Restricting a
// camera/Telegram/SMS turn to file tools made the model narrate an action it
// could not call, so those domains keep the full registry.
const ACTION_TOOL_HINTS = /\b(kamera|camera|foto|photo|gambar|image|capture|potret|selfie|telegram|whatsapp|sms|notifikasi|notification|clipboard|baterai|battery|lokasi|location|gps|tts|suara|getar|vibrate|jadwal|schedule|browser|screenshot|kirim|send|upload|download|device|otonom|autonomy|job|kanban|batch|delegate|subagent|trajectory|cron|replay|undo|fork|budget|blackboard|benchmark|impact|memory doctor|memory|memori|ingat|remember|recall|long[- ]term|preferensi|konvensi|policy|plugin|acp|metrik|metrics|telemetry|observability|3d|3 d|mesh|glb|stl|cad|sculta)\b/i;

function needsActionTools(input) {
  return ACTION_TOOL_HINTS.test(String(input || ''));
}

function isSmallTask(input, ctx = {}) {
  if (ctx.planOnly || ctx.goal || ctx.verifyCommand) return false;
  const text = String(input || '').trim();
  if (!text || text.length > 320) return false;
  try {
    if (require('./web_quality').isWebBuildTask(text)) return false;
  } catch {}
  if (/\b(refactor|migrasi|migrate|seluruh|semua file|multi-file|arsitektur|deploy|debug|test suite|perbaiki bug|implementasi fitur|project ini|repo ini)\b/i.test(text)) return false;
  if (ctx.creationMode || ctx.workspaceState?.empty) return false;
  if (/\b(?:(?:project|proyek)\s+(?:baru|new)|(?:buat|buatkan|bikin)\s+(?:sebuah\s+)?(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform)|dari nol|from scratch|full.?stack|struktur\s+(?:project|proyek|folder)|scaffold|boilerplate|package\.json)\b/i.test(text)) return false;
  const files = text.match(/\.(?:js|jsx|ts|tsx|py|go|rs|java|php|rb|sh|md|json|ya?ml)\b/gi) || [];
  return files.length <= 1;
}

function hardMaxSteps(ctx = {}) {
  const value = Number(ctx.hardMaxSteps ?? process.env.EXELYN_HARD_MAX_STEPS);
  return Number.isFinite(value) && value > 0 ? Math.min(5000, value) : 0;
}

function maxStepsFor(input, ctx = {}) {
  const hard = hardMaxSteps(ctx);
  const configured = Number(ctx.maxSteps) || Number(process.env.EXELYN_MAX_STEPS);
  const base = configured ? Math.max(1, Math.min(80, configured)) : (isSmallTask(input, ctx) ? SMALL_TASK_MAX_STEPS : DEFAULT_MAX_STEPS);
  return hard ? Math.min(base, hard) : base;
}

function fastContext(input, ctx = {}) {
  if (ctx.fast === false) return { ...ctx, fast: false };
  const fast = ctx.fast === true || isSmallTask(input, ctx);
  if (!fast) return { ...ctx, fast: false };
  if (Array.isArray(ctx.tools)) return { ...ctx, fast: true, tools: ctx.tools };
  if (needsActionTools(effectiveInput(input, ctx.history))) return { ...ctx, fast: true };
  const text = effectiveInput(input, ctx.history);
  const extra = [];
  if (/\b(git|branch|commit|diff|status|repo|stage|push|pull|checkout|stash)\b/i.test(text)) {
    extra.push('git_status', 'git_diff', 'git_branch', 'git_log', 'git_show', 'git_remote', 'git_add', 'git_commit', 'git_checkout', 'git_stash');
  }
  return {
    ...ctx,
    fast: true,
    tools: [...FAST_TOOLS, ...extra],
  };
}
function freeProfileEnabled(ctx = {}) {
  if (ctx.freeProfile === false) return false;
  if (ctx.freeProfile === true) return true;
  if (/^(0|false|no|off)$/i.test(String(process.env.EXELYN_FREE_PROFILE || ''))) return false;
  if (/^(1|true|yes|on)$/i.test(String(process.env.EXELYN_FREE_PROFILE || ''))) return true;
  const model = ctx.model || require('./model_router').buildModel(ctx);
  return provider.isFreeModel(model) || provider.currentProvider() === 'groq';
}

function freeContext(input, ctx = {}) {
  if (!freeProfileEnabled(ctx)) return ctx;
  const next = { ...ctx, freeProfile: true };
  if (needsActionTools(input)) {
    next.toolBudget = Math.max(Number(next.toolBudget) || 20, 20);
    next.toolTokenBudget = Math.max(Number(next.toolTokenBudget) || 8000, 8000);
  } else {
    next.toolBudget = Math.min(Number(next.toolBudget) || 14, 14);
    next.toolTokenBudget = Math.min(Number(next.toolTokenBudget) || 6000, 6000);
  }
  next.skillLimit = Math.min(Number(next.skillLimit) || 2, 2);
  // The free profile favors turnaround time: a second judge call is the largest
  // avoidable latency after the model has already produced a verified answer.
  if (next.judge !== true) next.judge = false;
  if (next.maxSteps == null && !process.env.EXELYN_MAX_STEPS) {
    next.maxSteps = isSmallTask(input, next) ? 16 : 24;
  }
  return next;
}

function mergeDiscovered(state, ctx) {
  if (!state.discoveredTools || !state.discoveredTools.size) return false;
  const current = new Set(Array.isArray(ctx.tools) ? ctx.tools : []);
  const before = current.size;
  let selfQuery = false;
  try { selfQuery = require('./self_model').isSelfQuery(state.input); } catch {}
  for (const name of state.discoveredTools) {
    if (!selfQuery && name === 'self_model') continue;
    current.add(name);
  }
  ctx.tools = [...current];
  return current.size !== before;
}

function injectPathTriggeredSkills(state, ctx, messages) {
  if (!Array.isArray(state.savedFiles) || !state.savedFiles.length) return;
  try {
    const items = skills.triggeredByPaths(state.savedFiles, { limit: 3 });
    const fresh = items.filter((skill) => !state.loadedSkills?.has(skill.slug));
    for (const skill of fresh) {
      state.loadedSkills.add(skill.slug);
      const body = String(skill.body || '').slice(0, 3500);
      if (body) {
        messages.push({
          role: 'system',
          content: `[skill path TRIGGER] Touched files activate skill ${skill.slug}. Follow its procedure.\n\n### ${skill.slug}\nPath trigger: ${(skill.paths || []).join(', ')}\n${body}`,
        });
      }
      if (ctx.onEvent) ctx.onEvent({ type: 'skill_path_trigger', skill: skill.slug, paths: skill.paths });
    }
  } catch {}
}

function routeTools(state, ctx) {
  let selfQuery = false;
  try { selfQuery = require('./self_model').isSelfQuery(state.input); } catch {}
  if (Array.isArray(ctx.tools) && ctx.tools.length) {
    const tools = [...new Set([...ctx.tools, 'tool_search', 'finish', 'command_status', 'command_output', 'command_stop', 'command_list', ...(ctx.creationMode ? ['write_file', 'edit_file', 'run_command', 'todo_write'] : [])])];
    const routing = { profile: 'explicit', tools, skills: [], entries: [], skillEntries: [], tokens: 0, budget: null };
    ctx.tools = selfQuery ? tools : tools.filter((name) => name !== 'self_model');
    ctx.capabilityRouting = routing;
    return routing;
  }
  const routing = toolRouter.route(state.input, { ...ctx, state });
  ctx.tools = [...new Set([...routing.tools, 'finish', 'command_status', 'command_output', 'command_stop', 'command_list'])];
  if (!selfQuery) ctx.tools = ctx.tools.filter((name) => name !== 'self_model');
  if (ctx.creationMode) {
    ctx.tools = [...new Set([...ctx.tools, 'write_file', 'edit_file', 'run_command', 'todo_write'])];
  }
  ctx.capabilityRouting = routing;
  return routing;
}

const MAX_CONTEXT_CHARS = Math.max(8000, Number(process.env.EXELYN_MAX_CONTEXT_CHARS) || 20000);

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

function cap(text, max) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} karakter dipotong)` : value;
}

function capPreserveTail(text, max) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return value;
  const marker = `\n… (${value.length - max} characters truncated in the middle; start and end preserved) …\n`;
  const room = Math.max(0, max - marker.length);
  const head = Math.floor(room * 0.35);
  return `${value.slice(0, head)}${marker}${value.slice(-(room - head))}`;
}

function resolveProject(ctx = {}) {
  if (typeof ctx.project === 'string') return projects.get(ctx.project) || projects.active();
  if (ctx.project) return ctx.project;
  if (ctx.workspace) {
    return { id: 'session', name: 'Session', folders: [{ name: 'root', path: path.resolve(ctx.workspace) }] };
  }
  return projects.active();
}

function loadContextFiles(root = ROOT) {
  const base = path.resolve(root || ROOT);
  return cache.memo('context-files:' + base, 5000, () => {
    const candidates = ['AGENTS.md', '.exelyn.md', '.cursorrules'];
    const parts = [];
    for (const name of candidates) {
      const file = path.join(base, name);
      try {
        if (!fs.existsSync(file)) continue;
        const content = fs.readFileSync(file, 'utf8').trim();
        if (content) parts.push(`--- ${name} ---\n${cap(content, 2500)}`);
      } catch {}
    }
    return parts.join('\n\n');
  });
}

function selfModelPrompt(ctx = {}, compact = true, input = '') {
  const text = String(input || ctx.input || '');
  let selfQuery = false;
  try { selfQuery = require('./self_model').isSelfQuery(text); } catch {}
  if (!selfQuery) return '';
  try {
    return require('./self_model').render({
      workspace: ctx.workspace,
      compact,
      includeSkills: true,
    });
  } catch {
    return '';
  }
}

function scopeHistory(history, input, workingMemoryState = null) {
  return workingMemory.scopeHistory(history, input, workingMemoryState);
}

function historyText(history) {
  if (!Array.isArray(history) || !history.length) return '(empty)';
  return history
    .filter((message) => message && ['user', 'assistant', 'system'].includes(message.role))
    .slice(-10)
    .map((message) => `${message.role}: ${cap(message.content || '', 900)}`)
    .join('\n');
}

function initialWorkingMemory(input, ctx = {}) {
  const state = workingMemory.derive(
    ctx.sessionMessages || ctx.history || [],
    input,
    ctx.workingMemory || null
  );
  return workingMemory.applyTaskFrame(state, ctx.taskFrame);
}

function workingMemoryText(state, ctx = {}) {
  const current = state?.workingMemory || ctx.workingMemory
    || workingMemory.derive(ctx.sessionMessages || state?.history || [], state?.input || ctx.input || '', null);
  const parts = [workingMemory.render(current)];
  try {
    const durable = durableMemory.promptBlock();
    if (durable) parts.push(`## memory PERSISTEN\n${durable}`);
  } catch {}
  return parts.filter(Boolean).join('\n\n');
}

function observationText(observations, limit = 8, max = 3500) {
  if (!observations.length) return '(none)';
  return observations
    .slice(-limit)
    .map((item) => `[${item.step}] ${item.tool}(${JSON.stringify(item.args)})\n${cap(item.result, max)}`)
    .join('\n\n');
}

function olderObservationText(observations, keep = 8, limit = 12) {
  const older = observations.slice(0, Math.max(0, observations.length - keep));
  if (!older.length) return '';
  return contextIntegrity.dedupeObservations(older).slice(-limit).map((item) => {
    const args = cap(JSON.stringify(item.args || {}), 120);
    const result = String(item.result || '').replace(/\s+/g, ' ').trim();
    return `[${item.step}] ${item.tool}(${args}) => ${cap(result, 280)}`;
  }).join('\n');
}

function todoText(todos) {
  if (!todos.length) return '(none)';
  return todos.map((todo) => `[${todo.status}] ${todo.id}. ${todo.content}`).join('\n');
}

function pendingTodos(state) {
  return (state.todos || []).filter((todo) => todo.status !== 'done' && todo.status !== 'blocked');
}

function todoGateMessage(pending) {
  return [
    'todo IS NOT COMPLETE. Do not answer final until every item is done or marked blocked.',
    ...pending.map((todo) => `- [${todo.status}] ${todo.id}. ${todo.content}`),
    '',
    'Continue with one concrete step: pick one todo, run the required tool, then call todo_write to update its status. If a real blocker exists, mark that todo blocked and explain the evidence.',
  ].join('\n');
}

function verificationCommand(ctx) {
  if (ctx.verifyCommand === false) return '';
  return String(ctx.verifyCommand || process.env.EXELYN_VERIFY_COMMAND || '').trim();
}

function runShellCommand(command, options = {}) {
  return new Promise((resolve) => {
    const cwd = options.cwd || process.cwd();
    const timeout = Math.max(1000, Number(options.timeout) || 120000);
    const detached = process.platform !== 'win32';
    const child = spawn(process.env.SHELL || '/bin/bash', ['-lc', command], {
      cwd,
      env: options.env || { ...process.env, CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const append = (current, chunk) => (current.length < 20000 ? current + chunk.toString() : current);
    const killTree = (signal) => {
      if (!child.pid) return;
      try {
        if (detached) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 1500).unref();
    }, timeout);
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ status: null, signal: null, stdout, stderr, error, timedOut });
    });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, timedOut });
    });
  });
}

async function autoImpactVerification(state, ctx, step) {
  if (process.env.EXELYN_IMPACT_AUTO === '0' || ctx.impactTests === false) return { ok: true, skipped: true };
  const cwd = ctx.workspace || projects.primary(resolveProject(ctx)) || process.cwd();
  const root = path.resolve(cwd);
  const changed = Array.from(new Set([...(state.savedFiles || []), ...(state.createdFiles || [])]
    .map((file) => {
      const value = String(file || '');
      if (!value) return '';
      const absolute = path.isAbsolute(value) ? value : path.resolve(root, value);
      const relative = path.relative(root, absolute).replace(/\\/g, '/');
      return relative && !relative.startsWith('..') ? relative : '';
    })
    .filter((file) => /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|rb|php)$/i.test(file))));
  if (!changed.length) return { ok: true, skipped: true };
  const ledger = require('./evidence').derive(state.observations || []);
  const lastMutation = ledger.lastMutation;
  const lastVerification = ledger.lastVerification;
  const realVerification = Boolean(lastMutation)
    && lastVerification?.ok
    && Number(lastVerification.seq) > Number(lastMutation.seq)
    && (
      ['run_command', 'run_script', 'test_run', 'web_verify', 'web_audit', 'lsp'].includes(lastVerification.tool)
      || (lastVerification.tool === 'verify' && String(lastVerification.command || '').trim() && lastVerification.command !== 'auto-check')
    );
  if (realVerification) {
    const evidence = `${lastVerification.command || ''} ${lastVerification.path || ''} ${lastVerification.summary || ''}`
      .replace(/\\/g, '/');
    const mentions = (file) => {
      const target = String(file || '').replace(/\\/g, '/');
      const base = path.basename(target);
      return evidence.split(/\s+/).some((token) => {
        const clean = token.replace(/^[('"`]+|[)'"`,;]+$/g, '');
        return clean === target || clean === base || clean.endsWith(`/${target}`) || clean.endsWith(`/${base}`);
      });
    };
    if (changed.some(mentions)) {
      return { ok: true, skipped: true, cached: true, message: 'A newer verification already covers the changed file.' };
    }
  }
  let impact;
  try { impact = require('./impact_tests'); } catch { return { ok: true, skipped: true }; }
  const info = impact.plan({ workspace: cwd, changedFiles: changed });
  if (!info.ok || !info.tests.length || !info.command || info.fallback) return { ok: true, skipped: true };
  const cacheKey = `${lastMutation?.seq || 0}:${(state.observations || []).length}:${info.command}`;
  if (state.impactVerification?.key === cacheKey) return state.impactVerification.value;
  const started = Date.now();
  const result = await impact.runAsync({
    workspace: cwd,
    changedFiles: changed,
    timeout: Math.max(5000, Number(ctx.impactTimeoutMs || process.env.EXELYN_IMPACT_TIMEOUT_MS) || 120000),
  });
  const output = [result.output, result.reason].filter(Boolean).join('\n').trim();
  const message = result.ok
    ? `Impact verification passed: ${result.command} (${info.tests.length} test)`
    : `Impact verification failed: ${result.command}\n${cap(redactSecrets(output), 3000)}`;
  const observation = { step, tool: 'verify', args: { command: result.command, impact: true }, result: message, ok: result.ok };
  state.observations.push(observation);
  try { thinking.observe(state, ctx, observation); } catch {}
  if (ctx.onEvent) ctx.onEvent({ type: 'verification', ok: result.ok, command: result.command, output: cap(redactSecrets(output || message), 3000), durationMs: Date.now() - started, step, impact: true });
  const value = result.ok ? { ok: true, message } : { ok: false, message, kind: 'verify' };
  state.impactVerification = { key: cacheKey, value };
  return value;
}

async function runVerification(state, ctx, step) {
  const command = verificationCommand(ctx);
  if (!command) return autoImpactVerification(state, ctx, step);
  const ledger = state.evidenceLedger;
  const lastMutation = ledger?.lastMutation;
  const lastVerification = ledger?.lastVerification;
  if (lastVerification?.ok
    && lastVerification.command === command
    && (!lastMutation || Number(lastVerification.seq) > Number(lastMutation.seq))) {
    return { ok: true, skipped: true, cached: true };
  }
  const cwd = ctx.workspace || projects.primary(resolveProject(ctx)) || process.cwd();
  const started = Date.now();
  let result;
  try {
    result = await runShellCommand(command, {
      cwd,
      timeout: Math.max(5000, Number(ctx.verifyTimeoutMs || process.env.EXELYN_VERIFY_TIMEOUT_MS) || 120000),
    });
  } catch (err) {
    const message = `Verification failed: ${command} (${redactSecrets(err.message)})`;
    state.observations.push({ step, tool: 'verify', args: { command }, result: message });
    if (ctx.onEvent) ctx.onEvent({ type: 'verification', ok: false, command, output: message, step });
    return { ok: false, message, kind: 'verify' };
  }
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  const ok = result.status === 0;
  const reason = result.error
    ? redactSecrets(result.error.message)
    : result.timedOut
      ? 'timeout'
      : `exit ${result.status == null ? 'unknown' : result.status}`;
  const message = ok
    ? `Verification passed: ${command}`
    : `Verification failed: ${command} (${reason})\n${cap(redactSecrets(output), 3000)}`;
  state.observations.push({ step, tool: 'verify', args: { command }, result: message });
  if (ctx.onEvent) {
    ctx.onEvent({
      type: 'verification',
      ok,
      command,
      output: cap(redactSecrets(output || message), 3000),
      durationMs: Date.now() - started,
      step,
    });
  }
  return { ok, message, kind: 'verify' };
}

const NON_PROGRESS_TOOLS = new Set(['todo_write', 'todo_read', 'todo_update', 'todo_clear', 'clarify', 'plan', 'reflection', 'protocol', 'judge', 'finish', 'lsp', 'tool_search', 'skill_list', 'capability_list', 'todo_gate', 'action_gate', 'evidence_gate', 'web_gate', 'coding_gate', 'failure_gate', 'stop_gate', 'verify']);
const FOLLOW_UP = /^(ya|iya|yup|lanjut|terus|teruskan|gimana|bagaimana|mana|hasilnya|udah|sudah|selesai|kok|kenapa|masih|bisa|bisakah|dapat|boleh|tolong|mohon|ubah|ubahkan|ganti|gantikan|tambah|tambahkan|kurangi|hapus|hapuskan|jadikan|sekarang|tadi|yang tadi|itu|ini|file|program|game|aplikasi|kode|script|versi|animasi|interaktif|tampilan|ui)\b/i;
const FOLLOW_UP_BUAT = /^buat(?:kan)?\b.*\b(jadi|menjadi|versi|animasi|interaktif|3d|ulang|lagi|tambahan|modifikasi)\b/i;

function isFollowUpText(text) {
  const value = String(text || '').trim();
  return Boolean(value && (FOLLOW_UP.test(value) || FOLLOW_UP_BUAT.test(value)));
}

function lastActionRequest(history = [], workingMemoryState = null) {
  const users = (history || [])
    .filter((message) => message && message.role === 'user' && String(message.content || '').trim())
    .slice(-12)
    .reverse();
  for (const message of users) {
    const text = String(message.content || '').trim();
    if (/^(apa|apakah|bagaimana|gimana|kenapa|mengapa|jelaskan|ceritakan|what|how|why|explain|tell me)\b/i.test(text)) continue;
    if (TASK_WORDS.test(text)) return text;
  }
  const goal = String(workingMemoryState?.goal || '').trim();
  return goal && !isFollowUpText(goal) ? goal : '';
}

const QUESTION_REFERENCE = /\b(?:hasil|hasilnya|tadi|sebelumnya|di atas|tersebut|file|kode|program|aplikasi|project|proyek)\b/i;
const QUESTION_NEW_TOPIC = /\b(?:cara|contoh|langkah|tutorial|bedanya|perbedaan|pengertian|definisi|how to)\b/i;

function effectiveInput(input, history = [], workingMemoryState = null) {
  const current = String(input || '').trim();
  if (current.length > 180 || !isFollowUpText(current)) return current;
  if (workspaceState.isQuestionRequest(current) && (!QUESTION_REFERENCE.test(current) || QUESTION_NEW_TOPIC.test(current))) return current;
  const previous = lastActionRequest(history, workingMemoryState);
  return previous ? `${previous}\n${current}` : current;
}

function effectiveRequest(state) {
  return effectiveInput(state.input, state.history, state.workingMemory);
}

function historyHasAction(history = [], workingMemoryState = null) {
  return Boolean(lastActionRequest(history, workingMemoryState));
}

function isActionRequest(state) {
  const text = effectiveRequest(state);
  if (!text) return false;
  if (state.taskFrame?.question || workspaceState.isQuestionRequest(text)) return false;
  if (/^(apa|apakah|bagaimana|gimana|kenapa|mengapa|jelaskan|ceritakan|what|how|why|explain|tell me)\b/i.test(text)) return false;
  if (/^(bisa|bisakah|dapat|boleh)\b[^?]*\?/i.test(text)) return false;
  return TASK_WORDS.test(text);
}

function attemptedToolSteps(state) {
  return (state.steps || []).filter((step) => step && step.role && !NON_PROGRESS_TOOLS.has(step.role));
}

function missingRequiredActions(state) {
  const text = effectiveRequest(state);
  const evidence = [
    ...(state.observations || [])
      .filter((item) => item && !NON_PROGRESS_TOOLS.has(item.tool))
      .map((item) => `${item.tool || ''} ${JSON.stringify(item.args || {})} ${item.result || ''}`),
    ...(state.steps || [])
      .filter((step) => step && !NON_PROGRESS_TOOLS.has(step.role))
      .map((step) => `${step.role || ''} ${step.summary || ''}`),
  ].join('\n');
  const missing = [];
  if (/\b(kamera|camera|foto|photo|gambar|image|capture|potret|selfie)\b/i.test(text) && !/\b(take_photo|photo_to_telegram)\b|termux-camera-photo/i.test(evidence)) {
    missing.push('fetch foto camera (take_photo/photo_to_telegram)');
  }
  if (/\btelegram\b/i.test(text) && !/\b(telegram_photo|photo_to_telegram|telegram_send|channel_send)\b|api\.telegram\.org|sendPhoto/i.test(evidence)) {
    missing.push('send to Telegram (telegram_photo/photo_to_telegram)');
  }
  return missing;
}

const PENDING_CLAIM = /\b(akan|sedang|masih proses|proses berjalan|mencari|mencoba|menunggu|will|going to|currently|in progress|working on|trying|waiting)\b/i;
const BLOCKER_CLAIM = /\b(gagal|tidak bisa|tidak dapat|blocker|error|butuh persetujuan|menunggu persetujuan|failed|cannot|can't|blocked|needs approval|waiting for approval)\b/i;

function actionGateMessage(state, missing, pending = false) {
  if (missing.length) {
    return [
      'A required action has not been executed. Do not answer final or claim completion.',
      `missing evidence: ${missing.join('; ')}.`,
      'Call the correct tool now. Only after the tool returns may you report the real result from its output.',
    ].join('\n');
  }
  if (pending) {
    return [
      'The answer is still a plan or a process, not a result.',
      'Do not answer final with "will", "currently", or "in progress". Finish the required tool, then report the real result.',
    ].join('\n');
  }
  return [
    'You only described an action; you did not execute it. Do not answer final before calling the tool that actually performs it.',
    'Choose the relevant tool now, run it, and continue until the task is complete or a real blocker is proven by the tool.',
  ].join('\n');
}

const EXECUTION_MUTATION = /\b(?:perbaiki|fix|ubah|ganti|tambah|hapus|jalankan|run|build|test|uji|install|pasang|deploy|commit|push|refactor|migrate|implement|debug|kirim|upload|download|eksekusi)\b/i;

const READ_ONLY_TOOLS = new Set([
  'read_file', 'read_json', 'list_files', 'list_dir', 'search_files', 'search_symbols', 'find_references',
  'repo_map', 'root', 'git_status', 'git_diff', 'image_info', 'browser_snapshot', 'browser_console', 'browser_network',
  'web_search', 'fetch_url', 'skill_view', 'memory_read', 'memory_search', 'session_search', 'semantic_search',
  'recall', 'time', 'calculator', 'tool_search', 'skill_list', 'capability_list', 'observability_status', 'agent_metrics',
  'engine_status', 'ci_status',
]);

function actionGate(state, ctx, answer = '') {
  if (ctx.planOnly || ctx.actionGate === false) return { ok: true };
  if (!isActionRequest(state)) return { ok: true };
  const attempts = attemptedToolSteps(state);
  if (!attempts.length) {
    return { ok: false, kind: 'action', message: actionGateMessage(state, []) };
  }
  const missing = missingRequiredActions(state);
  if (missing.length) {
    return { ok: false, kind: 'action', message: actionGateMessage(state, missing) };
  }
  if (attempts.every((step) => READ_ONLY_TOOLS.has(step.role)) && EXECUTION_MUTATION.test(effectiveRequest(state))) {
    return { ok: false, kind: 'action', message: actionGateMessage(state, ['a state-changing action, not only read/search']) };
  }
  if (answer && PENDING_CLAIM.test(answer) && !BLOCKER_CLAIM.test(answer)) {
    return { ok: false, kind: 'action', message: actionGateMessage(state, [], true) };
  }
  return { ok: true };
}

function lastToolFailure(state) {
  const attempts = attemptedToolSteps(state);
  const last = attempts[attempts.length - 1];
  if (!last || (last.status !== 'failed' && last.status !== 'blocked')) return null;
  const observation = [...(state.observations || [])]
    .reverse()
    .find((item) => item && item.tool === last.role);
  if (observation && /^DITOLAK:/i.test(String(observation.result || ''))) return null;
  return { step: last, observation };
}

const MUTATION_WORDS = /\b(perbaiki|fix|buat|buatkan|bikin|tulis|tuliskan|ubah|ganti|tambah|hapus|jalankan|run|build|test|uji|debug|install|pasang|deploy|commit|push|refactor|migrate|implement|selesaikan|lanjut|lanjutkan|teruskan)\b/i;

function expectsRepair(state) {
  const text = [state.input, ...(state.history || []).slice(-4).map((item) => item && item.role === 'user' ? item.content : '')].filter(Boolean).join('\n');
  if (MUTATION_WORDS.test(text)) return true;
  return attemptedToolSteps(state).some((step) => EDIT_TOOLS.has(step.role) || step.role === 'run_command' || step.role === 'run_script');
}

function failureGate(state, ctx) {
  if (ctx.planOnly || ctx.failureGate === false) return { ok: true };
  if (!isActionRequest(state) || !expectsRepair(state)) return { ok: true };
  const failure = lastToolFailure(state);
  if (!failure) return { ok: true };
  const raw = failure.observation?.result || failure.step.summary || 'no output';
  const detail = cap(raw, 900);
  return {
    ok: false,
    kind: 'failure',
    message: [
      `LAST tool failed: ${failure.step.role}. The task is not complete.`,
      'Do not answer final, do not paste the raw error into chat, and do not repeat the same command.',
      codingGuard.repairText(raw),
      'Read the error below, fix the file, arguments, or strategy, then rerun until it succeeds or verification passes.',
      detail,
    ].filter(Boolean).join('\n'),
  };
}

function failureRecoveryHint(tool, result) {
  const text = String(result || '');
  const runtime = /(Traceback \(most recent call last\)|EOFError|SyntaxError|ModuleNotFoundError|ImportError|TypeError|ValueError|IndentationError|command not found|No such file or directory)/i.test(text);
  return [
    `[agent RECOVERY] ${tool} failed. The task is not complete.`,
    codingGuard.repairText(text),
    runtime
      ? 'This is a runtime error. Fix the relevant code or file, then rerun. For interactive programs, do not leave stdin waiting without a default: detect non-TTY stdin, provide arguments or a default, or change the input loop so it can be tested.'
      : 'Do not answer final and do not repeat the same arguments. Change the file, arguments, or strategy and try again.',
    'Do not show this raw error as the final answer; use it as evidence for the repair step.',
  ].filter(Boolean).join('\n');
}

function allowFreshRead(state, name, args, repeat) {
  if (!repeat.steer || !guardrails.isReadOnly(name)) return false;
  // A write invalidates cached reads for the whole workspace, not just the
  // written path. Let the agent re-read evidence instead of hard-stopping on a
  // stale observation; the repeat counter still limits a no-write loop.
  return Boolean(state.workspaceTouched || (state.savedFiles || []).length);
}

function parallelWriteTargets(spec, args = {}) {
  const values = [];
  for (const key of ['path', 'file', 'from', 'to', 'source', 'destination']) {
    if (typeof args[key] === 'string' && args[key].trim()) values.push(args[key].trim());
  }
  for (const key of ['paths', 'files']) {
    if (Array.isArray(args[key])) values.push(...args[key].filter((value) => typeof value === 'string' && value.trim()));
  }
  if (!values.length) return null;
  return values.map((value) => path.resolve(value).replace(/\\/g, '/'));
}

function canParallelWrites(calls, ctx = {}) {
  if (!ctx.autoApprove || ctx.parallelWrites === false) return false;
  const seen = new Set();
  for (const call of calls) {
    const spec = tools.get(call.function.name);
    if (!spec || spec.risk !== 'write' || !tools.isAllowed(spec, ctx)) return false;
    const targets = parallelWriteTargets(spec, parseToolArguments(call.function.arguments));
    if (!targets) return false;
    for (const target of targets) {
      if (seen.has(target)) return false;
      seen.add(target);
    }
  }
  return true;
}

function canRecover(state, ctx) {
  if (ctx.planOnly || ctx.autoContinue === false) return false;
  const hard = hardMaxSteps(ctx);
  if (hard && hard <= Number(ctx.maxSteps || 0)) return false;
  if (!isActionRequest(state)) return false;
  if (pendingTodos(state).length) return true;
  const recent = (state.observations || []).slice(-4).map((item) => String(item.tool || ''));
  const repeatedGate = recent.filter((tool) => ['action_gate', 'protocol', 'guardrail', 'verify', 'todo_gate', 'failure_gate', 'coding_gate', 'web_gate', 'evidence_gate', 'lsp_gate', 'stop_gate'].includes(tool)).length;
  if (repeatedGate >= 2) return false;
  if (state.mustAct || lastToolFailure(state)) return true;
  // A task that has already produced tool work is not finished just because the
  // first budget ran out. Continue it instead of asking the user to type "continue".
  return attemptedToolSteps(state).length > 0;
}

function extendBudget(state, ctx, maxSteps) {
  const configuredRounds = ctx.autoContinueRounds ?? process.env.EXELYN_RECOVERY_ROUNDS;
  const rounds = Number.isFinite(Number(configuredRounds)) ? Math.max(0, Number(configuredRounds)) : Infinity;
  if (rounds === 0 || (state.recoveryRounds || 0) >= rounds) return maxSteps;
  if (hardMaxSteps(ctx) && maxSteps >= hardMaxSteps(ctx)) return maxSteps;
  if (!canRecover(state, ctx)) return maxSteps;
  const observations = (state.observations || []).length;
  if ((state.recoveryRounds || 0) > 0 && state.lastRecoveryObservationCount === observations) return maxSteps;
  state.lastRecoveryObservationCount = observations;
  state.recoveryRounds = (state.recoveryRounds || 0) + 1;
  const configuredSteps = ctx.autoContinueSteps ?? process.env.EXELYN_RECOVERY_STEPS;
  const extra = Number.isFinite(Number(configuredSteps)) ? Math.max(1, Number(configuredSteps)) : 12;
  const configuredMax = Number(ctx.recoveryMaxTotal ?? process.env.EXELYN_RECOVERY_MAX_TOTAL);
  const maxTotal = Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 500;
  const hardCap = hardMaxSteps(ctx) || Infinity;
  const next = Math.min(maxTotal, hardCap, maxSteps + extra);
  if (next <= maxSteps) return maxSteps;
  if (ctx.onEvent) {
    const roundLabel = Number.isFinite(rounds) ? rounds : '∞';
    ctx.onEvent({
      type: 'guardrail',
      kind: 'recovery',
      message: `Task is not complete; continuing automatically for ${next - maxSteps} steps (round ${state.recoveryRounds}/${roundLabel}).`,
      step: maxSteps,
    });
  }
  return next;
}

function isTransientModelError(message) {
  return /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|overloaded|rate.?limit|429|50[234]|respons stream kosong|response kosong|empty response/i.test(String(message || ''));
}

function isProviderTimeout(message) {
  return /(?:first token|stream|provider|request)?\s*timeout|timed out|timeout setelah|deadline/i.test(String(message || ''));
}

const PROVIDER_TIMEOUT_LIMIT = 2;

function providerTimeoutBlock(state, ctx) {
  const count = Number(state.providerTimeouts) || 0;
  if (count < PROVIDER_TIMEOUT_LIMIT) return null;
  const message = `Provider timed out ${count}x in a row. Switch to a faster model with /model or check the provider connection; the agent stopped instead of retrying forever.`;
  if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'provider_timeout', message, step: state.steps.length });
  return finishBlocked(state, ctx, message);
}

function isTerminalModelError(message) {
  const text = String(message || '').trim();
  if (/Semua provider|Provider .* gagal|All (?:native )?providers failed/i.test(text)) return !isTransientModelError(text);
  return /Tidak ada provider|No provider|Kuota harian provider|daily quota|API key|NATIVE_UNSUPPORTED|HTTP (?:401|403|404)|model.*(?:not found|unsupported|invalid)/i.test(text);
}

function recoveryLimit(ctx = {}) {
  const configured = ctx.recoveryAttempts ?? process.env.EXELYN_RECOVERY_ATTEMPTS;
  const value = Number(configured);
  return Number.isFinite(value) && value > 0 ? Math.min(20, value) : 12;
}

function recoveryDirectiveText(details, attempt, max, complete = false) {
  return [
    `[RECOVERY automatically ${attempt}/${max}]`,
    `The previous approach cannot continue: ${details.reason}`,
    details.tool ? `tool ${details.tool} with the same arguments is blocked for the rest of the turn.` : '',
    details.hint || '',
    complete
      ? 'The requested deliverable already exists and was checked. Do not repeat the same tool or arguments; answer final now.'
      : 'Do not repeat the same tool, command, or arguments. Do not stop and do not give a final answer while the task is incomplete.',
    complete
      ? 'Report the file and the verification result in the final answer.'
      : 'Choose a different step: another tool, different arguments, read the error, repair the file, or write a new plan and execute it.',
    complete
      ? 'Do not call another read or write for this deliverable.'
      : 'The task remains active. Continue until todos are complete and verification passes; if there is a real blocker, explain the technical evidence.',
  ].filter(Boolean).join('\n');
}

function switchRecoveryModel(state, ctx, step) {
  if (ctx.recoveryModelSwitch === false || typeof ctx.callModel === 'function') return '';
  const current = ctx.model || provider.getModel('default');
  const next = provider.nextModel(current, { provider: provider.currentProvider() });
  if (!next || next === current) return '';
  ctx.model = next;
  state.observations.push({
    step,
    tool: 'recovery',
    args: { model: next },
    result: `model switched to ${next} to break the loop.`,
  });
  return next;
}

function bootstrapCreationTarget(state, ctx, step) {
  if (!ctx.creationMode || !ctx.creationTarget) return null;
  if ((state.savedFiles || []).length) return null;
  const target = path.resolve(String(ctx.creationTarget));
  try {
    if (fs.existsSync(target) && fs.readdirSync(target).some((entry) => !entry.startsWith('.'))) return null;
  } catch {}
  const root = path.resolve(ctx.workspace || process.cwd());
  const file = path.join(target, 'README.md');
  const relative = path.relative(root, file).replace(/\\/g, '/');
  const content = '# Project\n\n> Initial scaffold. Replace this file with the real project documentation.\n';
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  } catch {
    return null;
  }
  state.savedFiles.push(relative);
  state.workspaceTouched = true;
  const result = `File written: ${relative} (${content.length} characters) · bootstrap`;
  state.observations.push({ step, tool: 'write_file', args: { path: relative, content }, result, ok: true });
  state.steps.push({ role: 'write_file', status: 'done', ok: true, summary: result });
  if (typeof refreshWorkspaceState === 'function') refreshWorkspaceState(state, ctx);
  if (ctx.onEvent) ctx.onEvent({ type: 'tool_result', id: `bootstrap-${step}`, tool: 'write_file', ok: true, result, args: { path: relative }, step });
  return relative;
}

const DELIVERABLE_RE = /(?:^|[\s`"'(])([\w./-]+\.(?:py|pyw|js|mjs|cjs|ts|tsx|jsx|html|css|json|md|txt|sh|go|rs|java|kt|rb|php|c|h|cpp|cs|swift|sql|yml|yaml|toml|xml|svg))(?=$|[\s`"')])/gi;

function requestedDeliverables(input) {
  const found = [];
  const text = String(input || '');
  let match;
  DELIVERABLE_RE.lastIndex = 0;
  while ((match = DELIVERABLE_RE.exec(text))) {
    const file = match[1].replace(/^\.\//, '');
    if (/^https?:/i.test(file) || file.includes('node_modules/')) continue;
    if (!found.includes(file)) found.push(file);
  }
  return found;
}

function savedMatches(file, savedFiles = []) {
  const target = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return savedFiles.some((item) => {
    const value = String(item || '').replace(/\\/g, '/').replace(/^\.\//, '');
    return value === target || value.endsWith(`/${target}`) || path.basename(value) === target;
  });
}

function synthesizedFinal(state) {
  const requested = requestedDeliverables(state.input);
  const files = requested.length ? requested : (state.savedFiles || []).slice(-8);
  const checks = (state.observations || [])
    .filter((item) => item && item.ok !== false && ['run_command', 'run_script', 'verify', 'read_file', 'search_files', 'web_verify', 'web_audit'].includes(item.tool))
    .slice(-3)
    .map((item) => `- ${item.tool}: ${String(item.result || '').split('\n')[0].replace(/\s+/g, ' ').slice(0, 300)}`);
  return [
    'Selesai.',
    '',
    'File:',
    ...files.map((file) => `- ${file}`),
    '',
    'Verifikasi:',
    ...(checks.length ? checks : ['- Bukti tool tersedia di langkah sebelumnya.']),
  ].join('\n');
}

function verifyDeliverables(state, ctx, step, requested) {
  const root = path.resolve(ctx.workspace || process.cwd());
  const details = [];
  for (const file of requested) {
    const absolute = path.resolve(root, file);
    if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) return { ok: false, detail: `${file} is outside the workspace` };
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch {
      return { ok: false, detail: `${file} does not exist` };
    }
    if (!stat.isFile() || stat.size === 0) return { ok: false, detail: `${file} is empty` };
    const ext = path.extname(absolute).toLowerCase();
    if (ext === '.json') {
      try { JSON.parse(fs.readFileSync(absolute, 'utf8')); } catch (err) { return { ok: false, detail: `${file}: ${err.message}` }; }
    }
    if (['.js', '.mjs', '.cjs'].includes(ext)) {
      const checked = spawnSync(process.execPath, ['--check', absolute], { encoding: 'utf8', timeout: 15000 });
      if (checked.status !== 0) return { ok: false, detail: `${file}: ${String(checked.stderr || checked.stdout || 'syntax error').slice(0, 500)}` };
    }
    details.push(`${file} (${stat.size} bytes)`);
  }
  const observation = {
    step,
    tool: 'verify',
    args: { files: requested },
    result: `Verification passed: ${details.join(', ')}`,
    ok: true,
  };
  state.observations.push(observation);
  state.steps.push({ role: 'verify', status: 'done', ok: true, summary: observation.result });
  try { thinking.observe(state, ctx, observation); } catch {}
  if (ctx.onEvent) ctx.onEvent({ type: 'verification', ok: true, command: 'auto-check', output: observation.result, step });
  return { ok: true, detail: observation.result };
}

async function maybeAutoFinalize(state, ctx, step) {
  if (state.autoFinalTried || ctx.autoFinalize === false || ctx.planOnly || state.taskFrame?.question) return null;
  const requested = requestedDeliverables(state.input);
  if (!requested.length || !requested.every((file) => savedMatches(file, state.savedFiles || []))) return null;
  const observations = state.observations || [];
  const last = observations.at(-1);
  const repeated = last
    ? observations.filter((item) => item.tool === last.tool && JSON.stringify(item.args || {}) === JSON.stringify(last.args || {})).length
    : 0;
  const delegated = observations.some((item) => item && item.tool === 'delegate_task' && item.ok !== false);
  if (!ctx.isSubagent && !delegated && (state.recoveryAttempts || 0) < 1 && repeated < 3) return null;
  if ((state.autoFinalAttempts || 0) >= 3) return null;
  const checked = verifyDeliverables(state, ctx, step, requested);
  if (!checked.ok) return null;
  if (!completionEvidenceHint(state, ctx)) return null;
  if (pendingTodos(state).length) {
    state.todos = (state.todos || []).map((todo) => (todo.status === 'blocked' ? todo : { ...todo, status: 'done' }));
    if (ctx.onEvent) ctx.onEvent({ type: 'todo_gate', message: 'Auto-closed stale todos after evidence was complete.', step, ok: true });
  }
  try {
    const web = require('./web_quality');
    const uiSaved = (state.savedFiles || []).some((file) => /\.(?:html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro)$/i.test(String(file)));
    const audited = observations.some((item) => item && ['web_audit', 'web_verify'].includes(item.tool))
      || Boolean(state.webAudit || state.webVerify);
    if (web.isWebBuildTask(state.input) && uiSaved && !audited) {
      const result = await tools.execute('web_audit', { path: '.' }, toolContext(ctx, state, `auto-web-${step}`, 'web_audit', step));
      const observation = { step, tool: 'web_audit', args: { path: '.' }, result, ok: true };
      state.observations.push(observation);
      try { thinking.observe(state, ctx, observation); } catch {}
      if (ctx.onEvent) ctx.onEvent({ type: 'verification', ok: true, command: 'auto-web-audit', output: result, step });
    }
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'verification', ok: false, command: 'auto-web-audit', output: err.message, step });
  }
  state.autoFinalTried = true;
  state.autoFinalAttempts = (state.autoFinalAttempts || 0) + 1;
  if (ctx.onEvent && process.env.EXELYN_DEBUG_AUTO_FINAL) {
    ctx.onEvent({ type: 'recovery', kind: 'auto_final', message: `auto-final attempt ${state.autoFinalAttempts}: ${state.savedFiles.join(', ')}`, step });
  }
  const answer = synthesizedFinal(state);
  const gate = await completionGate(state, ctx, step, answer);
  if (!gate.ok) {
    state.finalFeedback = gate.message || 'Auto-final was blocked.';
    state.mustAct = true;
    state.observations.push({ step, tool: 'auto_final_gate', args: {}, result: state.finalFeedback });
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: gate.kind || 'auto_final', message: state.finalFeedback, step });
    state.autoFinalTried = false;
    return null;
  }
  const result = await finalAnswer(state, ctx, answer, {
    skipToken: false,
    allowRefine: false,
    skipJudge: true,
    skipCritic: true,
  });
  if (!result) {
    state.autoFinalTried = false;
    if (ctx.onEvent && process.env.EXELYN_DEBUG_AUTO_FINAL) {
      ctx.onEvent({ type: 'recovery', kind: 'auto_final', message: `auto-final rejected: ${state.finalFeedback || state.judgeFeedback || 'no feedback'}`, step });
    }
  }
  return result;
}

function completionEvidenceHint(state, ctx = {}) {
  if (ctx.planOnly || state.taskFrame?.question) return '';
  const files = (state.savedFiles || []).filter(Boolean);
  if (!files.length) return '';
  const observations = (state.observations || []).filter((item) => item && item.tool);
  const verification = [...observations].reverse().find((item) => ['verify', 'run_command', 'read_file', 'search_files', 'web_verify', 'web_audit'].includes(item.tool) && item.ok !== false);
  if (!verification) return '';
  return [
    'EVIDENCE COMPLETE: the requested deliverable already exists and was checked in this turn.',
    `files: ${files.slice(-8).join(', ')}`,
    `last check: ${verification.tool} => ${String(verification.result || '').replace(/\s+/g, ' ').slice(0, 500)}`,
    'Do not call read_file, list_files, search_files, or write_file again for this deliverable.',
    'Answer final now with a concise report of the files and the verification result.',
  ].join('\n');
}

function recover(state, ctx, step, details = {}) {
  const limit = recoveryLimit(ctx);
  const attempt = (state.recoveryAttempts || 0) + 1;
  state.recoveryAttempts = attempt;
  if (attempt > limit) {
    state.recoveryExhausted = true;
    return false;
  }
  state.mustAct = true;
  const completionHint = completionEvidenceHint(state, ctx);
  state.recoveryDirective = recoveryDirectiveText(details, attempt, limit, Boolean(completionHint));
  if (completionHint) state.recoveryDirective = `${completionHint}\n\n${state.recoveryDirective}`;
  const bootstrapped = details.kind === 'stuck' ? bootstrapCreationTarget(state, ctx, step) : null;
  if (bootstrapped) {
    state.recoveryDirective = [
      `NEW PROJECT BOOTSTRAP: created ${bootstrapped} to break the loop. Do not list or plan again.`,
      'Now write package.json, the entrypoint, and the real implementation under the target, then run verification.',
      state.recoveryDirective,
    ].join('\n');
  } else if (ctx.creationMode && ctx.creationTarget && !(state.savedFiles || []).length) {
    const first = path.relative(path.resolve(ctx.workspace || process.cwd()), path.join(path.resolve(String(ctx.creationTarget)), 'README.md')).replace(/\\/g, '/');
    state.recoveryDirective = [
      `NEW PROJECT BOOTSTRAP: the target has no files yet. Do not list, plan, or explain again.`,
      `Call write_file now with {"path":"${first}","content":"# Project\n"} and then continue with the real project files.`,
      state.recoveryDirective,
    ].join('\n');
  }
  if (Array.isArray(details.messages)) details.messages.push({ role: 'user', content: state.recoveryDirective });
  if (details.tool && details.args) guardrails.block(state.guard, details.tool, details.args);
  const switched = switchRecoveryModel(state, ctx, step);
  if (ctx.onEvent) {
    ctx.onEvent({
      type: 'recovery',
      kind: details.kind || 'strategy',
      attempt,
      max: limit,
      tool: details.tool || null,
      model: switched || null,
      message: `Trying another approach (${attempt}/${limit})${switched ? ` with ${switched}` : ''}.`,
      step,
    });
  }
  return true;
}

function recoverIfStuck(state, ctx, step, messages) {
  const stuck = stuckDetector.detect(state.observations);
  if (!stuck) return { stuck: false, recovered: false };
  const recovered = recover(state, ctx, step, {
    reason: stuck.reason,
    hint: stuck.hint,
    kind: 'stuck',
    tool: stuck.tool,
    args: stuck.args,
    messages,
  });
  return { stuck, recovered };
}

function ensureRecoveryBudget(state, ctx, step, maxSteps) {
  if (ctx.autoContinue === false) return maxSteps;
  if (hardMaxSteps(ctx) && maxSteps >= hardMaxSteps(ctx)) return maxSteps;
  const configuredMin = Number(ctx.recoveryMinSteps ?? process.env.EXELYN_RECOVERY_MIN_STEPS);
  const minRemaining = Number.isFinite(configuredMin) && configuredMin > 0 ? configuredMin : 6;
  if (maxSteps - step >= minRemaining) return maxSteps;
  const configuredExtra = Number(ctx.autoContinueSteps ?? process.env.EXELYN_RECOVERY_STEPS);
  const extra = Number.isFinite(configuredExtra) && configuredExtra > 0 ? configuredExtra : 12;
  const configuredMax = Number(ctx.recoveryMaxTotal ?? process.env.EXELYN_RECOVERY_MAX_TOTAL);
  const maxTotal = Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 500;
  const hardCap = hardMaxSteps(ctx) || Infinity;
  const next = Math.min(maxTotal, hardCap, maxSteps + extra);
  if (next > maxSteps && ctx.onEvent) {
    ctx.onEvent({
      type: 'recovery',
      kind: 'budget',
      message: `Adding ${next - maxSteps} steps so the task can finish.`,
      step,
    });
  }
  return next;
}

function resetRecovery(state) {
  state.recoveryAttempts = 0;
  state.recoveryDirective = '';
  state.recoveryExhausted = false;
}

async function completionGate(state, ctx, step, answer = '') {
  if (ctx.planOnly) return { ok: true };
  if (answer && ctx.stopHook !== false) {
    try {
      const hook = await require('./hooks').stop({
        input: effectiveRequest(state),
        output: String(answer).slice(0, 4000),
        files: (state.savedFiles || []).slice(-12),
        observations: (state.observations || []).slice(-10).map((item) => ({
          tool: item.tool,
          result: String(item.result || '').slice(0, 500),
        })),
      }, ctx);
      if (hook.block) {
        return {
          ok: false,
          kind: 'stop',
          message: `STOP HOOK: ${hook.reason || 'completion was denied; continue the task.'}`,
        };
      }
    } catch {}
  }
  const intentGate = require('./tool_intent_gate');
  if (intentGate.is3DModelRequest(state)) {
    if (!state.reference && intentGate.resolveReference) state.reference = intentGate.resolveReference(state) || state.reference;
    if (!state.reference) {
      return {
        ok: false,
        kind: 'reference',
        message: [
          'NO OBJECT REFERENCE: this is a 3D request and no verified spec was saved yet.',
          'Identify the exact object, get its real dimensions and part layout (web_search/fetch_url, or the numbers the user gave), then call model_reference action=save.',
          'If the request is generic and has no exact product, choose one clear design assumption, use estimated mm dimensions, and save it with source="model"; do not loop on research.',
          'Declare a shape for every part: a curved object (helmet, spoon, teapot, bottle, shoe, ball) must use dome, ellipsoid, profile or loft for its main body, never box.',
          'A model built from memory without a reference is not an acceptable answer.',
        ].join('\n'),
      };
    }
    if (!state.scultaUsed) {
      return {
        ok: false,
        kind: 'sculta',
        message: [
          'NO 3D MODEL BUILT: the reference exists but sculta_model has not produced a model in this turn.',
          `Build every reference part with sculta_model using these names: ${(state.reference.parts || []).map((part) => part.name).join(', ')}.`,
          'Never claim a model exists without a sculta_model result.',
        ].join('\n'),
      };
    }
    const visualGate = require('./universal_3d').gate(state);
    if (!visualGate.ok) return visualGate;
    if (state.scultaVerify && !state.scultaVerify.ok) {
      const verify = require('./sculta_verify');
      if (Number(state.verifyRounds || 0) < 2) {
        return {
          ok: false,
          kind: 'sculta_verify',
          message: [
            verify.text(state.scultaVerify),
            'Rebuild with the corrected parts, or fix the reference first if the spec itself was wrong.',
          ].join('\n'),
        };
      }
      if (!state.verifyAccepted) {
        state.verifyAccepted = true;
        if (ctx.onEvent) {
          ctx.onEvent({
            type: 'guardrail',
            kind: 'verify_tolerance',
            message: verify.minor(state.scultaVerify)
              ? `VERIFY accepted with a deviation under ${Math.round(verify.MINOR_RATIO * 100)}%: ${state.scultaVerify.object}.`
              : `VERIFY accepted after 2 repair rounds: ${state.scultaVerify.object} still reports ${(state.scultaVerify.mismatches || []).length} mismatch(es).`,
            step,
          });
        }
      }
    }
  }
  await flushDiagnostics(state, ctx, step);
  const pending = pendingTodos(state);
  if (pending.length && ctx.todoGate !== false) {
    return { ok: false, kind: 'todo', message: todoGateMessage(pending) };
  }
  const errors = (state.diagnostics || []).filter((item) => item.severity === 'error');
  if (errors.length && ctx.lspGate !== false) {
    return { ok: false, kind: 'lsp', message: `LSP still reports errors. Fix them before the final answer:\n${diagnosticText(errors)}` };
  }
  const verification = await runVerification(state, ctx, step);
  if (!verification.ok) return verification;
  const acceptance = await require('./acceptance_tests').run(state, ctx);
  if (!acceptance.ok) {
    return {
      ok: false,
      kind: 'acceptance',
      message: [
        'ACCEPTANCE TESTS failed: the implementation does not satisfy the examples in the task.',
        acceptance.command ? `Command: ${acceptance.command}` : '',
        acceptance.output ? acceptance.output : '',
        'Fix the implementation, rerun the example, and then answer final.',
      ].filter(Boolean).join('\n'),
    };
  }
  const contractTests = await require('./contract_tests').run(state, ctx);
  if (!contractTests.ok) {
    return {
      ok: false,
      kind: 'contract_tests',
      message: [
        'CONTRACT TESTS failed: the implementation does not satisfy the explicit rules in the task.',
        contractTests.command ? `Command: ${contractTests.command}` : '',
        contractTests.summary || contractTests.output || '',
        'Fix the failing rule, rerun the contract test, and then answer final.',
      ].filter(Boolean).join('\n'),
    };
  }
  const codeReview = require('./code_review_gate').check(state, ctx);
  if (!codeReview.ok) return codeReview;
  thinking.sync(state, ctx);
  const contract = taskContract.gate(state, ctx);
  if (!contract.ok) return contract;
  const failure = failureGate(state, ctx);
  if (!failure.ok) return failure;
  const coding = await codingGuard.codingGateAsync(state, ctx, effectiveRequest(state));
  if (!coding.ok) return coding;
  try {
    const webGate = require('./web_quality').gate(state, ctx);
    if (!webGate.ok) return webGate;
  } catch {}
  try {
    const designGate = await require('./web_quality').designLintGate(state, ctx);
    if (!designGate.ok) return designGate;
  } catch {}
  try {
    const evidenceGate = thinking.gate(state, ctx, answer);
    if (!evidenceGate.ok) return evidenceGate;
  } catch {}
  try {
    const behaviorGate = await require('./behavior_diff').gate(state, ctx);
    if (!behaviorGate.ok) return behaviorGate;
  } catch {}
  try {
    const redteamGate = await require('./redteam').gate(state, ctx);
    if (!redteamGate.ok) return redteamGate;
  } catch {}
  return actionGate(state, ctx, answer);
}

function recordGate(state, ctx, step, gate) {
  if (gate.message) state.finalFeedback = gate.message;
  if (gate.kind === 'todo') {
    state.observations.push({ step, tool: 'todo_gate', args: {}, result: gate.message });
    if (ctx.onEvent) ctx.onEvent({ type: 'todo_gate', message: gate.message, step, ok: false });
  } else if (gate.kind === 'lsp') {
    state.observations.push({ step, tool: 'lsp_gate', args: {}, result: gate.message });
    if (ctx.onEvent) ctx.onEvent({ type: 'diagnostics', ok: false, message: gate.message, step });
  } else if (gate.kind === 'action') {
    state.observations.push({ step, tool: 'action_gate', args: {}, result: gate.message });
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'action', message: gate.message, step });
  } else if (gate.kind === 'failure') {
    state.observations.push({ step, tool: 'failure_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'failure', message: gate.message, step });
  } else if (gate.kind === 'coding') {
    state.observations.push({ step, tool: 'coding_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'coding', message: gate.message, step });
  } else if (gate.kind === 'web') {
    state.observations.push({ step, tool: 'web_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'web', message: gate.message, step });
  } else if (gate.kind === 'evidence') {
    state.observations.push({ step, tool: 'evidence_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'evidence', message: gate.message, step });
  } else if (gate.kind === 'contract') {
    state.observations.push({ step, tool: 'contract_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'contract', message: gate.message, step });
  } else if (gate.kind === 'code_review') {
    state.observations.push({ step, tool: 'code_review_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'code_review', message: gate.message, step });
  } else if (gate.kind === 'acceptance') {
    state.observations.push({ step, tool: 'acceptance_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'acceptance', message: gate.message, step });
  } else if (gate.kind === 'contract_tests') {
    state.observations.push({ step, tool: 'contract_tests_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'contract_tests', message: gate.message, step });
  } else if (gate.kind === 'stop') {
    state.observations.push({ step, tool: 'stop_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'stop', message: gate.message, step });
  } else if (gate.kind === 'behavior') {
    state.observations.push({ step, tool: 'behavior_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'behavior', message: gate.message, step });
  } else if (gate.kind === 'redteam') {
    state.observations.push({ step, tool: 'redteam_gate', args: {}, result: gate.message });
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'redteam', message: gate.message, step });
  }
  if (gate.kind === 'action' || gate.kind === 'todo' || gate.kind === 'lsp' || gate.kind === 'verify' || gate.kind === 'coding' || gate.kind === 'web' || gate.kind === 'evidence' || gate.kind === 'contract' || gate.kind === 'stop') {
    state.mustAct = true;
  }
}

function skillVisibilityContext(ctx = {}) {
  return {
    availableTools: Array.isArray(ctx.tools) ? ctx.tools : undefined,
    availableToolsets: (() => {
      try { return require('./toolsets').enabled(ctx); } catch { return undefined; }
    })(),
  };
}

function visibleSkills(items, ctx = {}) {
  const visibility = skillVisibilityContext(ctx);
  return (items || []).filter((skill) => skills.visible(skill, visibility));
}

function recommendSkillsText(ctx = {}, limit = 8, descriptionLimit = 220) {
  const items = visibleSkills(skills.recommend(ctx.input || '', limit * 2), ctx).slice(0, limit);
  if (!items.length) return '(no matching skills)';
  return items.map((skill) => `- ${skill.slug}: ${String(skill.description || skill.name).slice(0, descriptionLimit)}`).join('\n');
}

function preloadSkills(query, ctx = {}) {
  const picked = visibleSkills(skills.recommend(query, 4), ctx).slice(0, 2);
  const verify = skills.find('verification-before-completion');
  let model3d = [];
  try {
    if (require('./tool_intent_gate').is3DModelRequest({ input: query })) {
      model3d = [skills.find('universal-3d-architect'), skills.find('sculta-cad-precision')].filter(Boolean);
    }
  } catch {}
  const debugging = /\b(?:bug|error|debug|failure|gagal|traceback|exception)\b/i.test(String(query || ''))
    ? skills.find('systematic-debugging')
    : null;
  const ordered = [...model3d];
  if (debugging) ordered.push(debugging);
  if (verify) ordered.push(verify);
  for (const skill of picked) if (!ordered.some((item) => item.slug === skill.slug)) ordered.push(skill);
  const visible = visibleSkills(ordered, ctx);
  if (!visible.length) return '(no matching skills)';
  return visible
    .map((skill) => `### ${skill.slug}\n${cap(skill.body, 1200)}`)
    .join('\n\n');
}

function buildPrompt(state, ctx) {
  const relevant = Array.isArray(ctx.memoryRelevant) ? ctx.memoryRelevant : [];
  const autoBudget = Math.max(2500, Math.min(6000, Math.floor(MAX_CONTEXT_CHARS * 0.3)));
  const autoContextBlock = ctx.autoContext ? capPreserveTail(ctx.autoContext, autoBudget) : '';
  const thinkingBlock = thinking.promptBlock(state);
  const compact = Boolean(ctx.fast || isSmallTask(state.input, ctx) || Number(ctx.maxSteps) <= 1);
  const project = resolveProject(ctx);
  const contextFiles = compact ? '' : loadContextFiles(project ? projects.primary(project) : ROOT);
  const researchLocked = Number((ctx.state || {}).researchCalls || 0) > RESEARCH_CAP;
  const allowed = Array.isArray(ctx.tools)
    ? ctx.tools.filter((name) => !(researchLocked && RESEARCH_TOOLS.has(name)))
    : null;
  const skillContext = skillVisibilityContext({ ...ctx, tools: allowed || ctx.tools });
  const skillLimit = compact ? 5 : (ctx.autoContext ? 6 : 12);
  const skillIndex = skills.promptBlock(state.input, { ...skillContext, limit: skillLimit, descriptionLimit: compact ? 100 : 90 });
  const recommendedSkills = recommendSkillsText({ ...ctx, input: state.input }, compact ? 2 : 5, compact ? 120 : 160);
  const triggeredSkills = skills.triggeredBlock(state.input, { ...skillContext, limit: 3, maxChars: compact ? 1600 : 1800 });
  let repoMapText = '';
  if (!compact) {
    try {
      const map = require('./repo_map').summary(ctx, 10);
      repoMapText = [`files=${map.files} symbols=${map.symbols}`, ...map.byFile.slice(0, 12)].join('\n');
    } catch {}
  }
  let prompt = `You are running one autonomous agent turn. reply with exactly one valid JSON object, with no markdown and no text outside the JSON.

PROTOCOL
- To use a tool:
  {"thought":"short reason","action":"tool_name","args":{...}}
- To answer the user:
  {"thought":"short reason","action":"final","answer":"complete answer"}
- finish is accepted as an alias for final; use one completion action only.
- In this JSON protocol, final is the canonical completion action.
- Never invent tool results. Wait for the observation.
- Never write "I will...", "working on it", "already sent", or "camera active" before a tool has actually been called and returned that result. For camera, photo, Telegram, SMS, notification, or device actions, call the concrete tool now: take_photo, photo_to_telegram, telegram_photo, notify, or sms_send.
- Never call the same tool with the same arguments twice. If the result already exists, use it.
- If the task needs more than one step, create a todo list once with todo_write, then execute the work. Simple tasks do not need todos.
- When the evidence is sufficient, answer final. Do not call unnecessary tools.
- Keep working until the task is complete. Do NOT answer final while any todo is pending or in progress.
- The TODO section is the only active todo list for this turn. Do not copy todos from conversation history.
- You MUST scan AVAILABLE SKILLS. If a skill is relevant, call skill_view(name) or invoke_skill(name) and follow its procedure before answering. Do not rely on general knowledge when a skill is available.
- WEB BUILD: before writing any HTML/CSS/JSX/TSX/Vue/Svelte/Astro file, call skill_view("frontend-design") and follow its house rules. The write gate blocks UI files until the required design skill is loaded.
- MEMORY: call memory_save for remember/save requests; never write MEMORY.md directly.
- If SKILL PRELOAD or SKILL TRIGGERED matches, follow its procedure. Do not ignore a skill and repeat the same tool.
- Update a todo only when its status actually changes. If a tool repeats, change strategy and do not reuse the same arguments.
- Preserve markdown in the final answer. Do not alter technical terms, code, numbers, or file names.
- If the user is only chatting, answer final directly. Do not force a tool.
- If a user decision is too expensive to guess, ask in the final answer; do not guess.
- Read WORKING MEMORY before choosing a tool. Files and artifacts there are the continuation of the active task.
- If the latest request is a continuation ("make it...", "change", "add", "can it..."), modify the existing artifact. Do not switch topic, object, or start a new project unless the user explicitly asks.
- Before editing an existing file, read it and preserve behavior the user did not ask to change.
- CODING TASK: do not audit the whole repository. Read only the relevant files, then edit. After an edit, run a real verification step (syntax check, test, or script). If it fails, read the traceback file:line, fix the root cause, and rerun. Do not answer final before verification passes.
- If a command times out or hangs, do not repeat the same command. Inspect input/stdin/loops, fix the code, then rerun after the edit.
- Keep "thought" to at most two sentences: the selected file/target and the next step. Do not write an essay.
- All internal instructions are in English. Answer the user in the language of their latest message. Keep code, commands, identifiers, and file paths unchanged.

TOOLS AVAILABLE
${tools.describe(allowed, ctx)}
${researchLocked ? 'RESEARCH DISABLED: the search budget for this turn is spent. Call model_reference action=save with the size and parts you have, then build with sculta_model.' : ''}

PROJECT
${project ? `${project.id} · ${project.name}\n${(project.folders || []).map((folder) => `@${folder.name} → ${folder.path}`).join('\n')}` : '(default)'}

${ctx.fast && !ctx.creationMode ? '' : (ctx.taskFrame ? require('./task_frame').render(ctx.taskFrame) : '')}

${ctx.fast && !ctx.creationMode ? '' : `## TASK CONTRACT
Goal: ${(state.workingMemory && state.workingMemory.goal) || state.input}
Current request: ${state.input}
Mode: ${ctx.creationMode ? `NEW PROJECT — create files under ${ctx.creationTarget || 'the workspace target'}; existing files are not evidence` : 'EXISTING PROJECT — read only relevant files'}
Complete only this task; do not switch object or topic.`}

${taskContract.render(ctx.taskContract)}

${selfModelPrompt(ctx, Boolean(ctx.fast), state.input)}

${ctx.fast && !ctx.creationMode ? '' : require('./workspace_state').renderCurrent(ctx, { compact: Boolean(ctx.fast) })}

${ctx.ambientContext ? `${ctx.ambientContext}` : ''}

${ctx.taskFrame?.web ? require('./system_prompt').WEB_ENGINEERING : ''}
${ctx.tradingMode ? require('../extensions/trading_agent/prompt').TRADING_ENGINE : ''}

${thinkingBlock}

PRELOADED SKILLS (SKILL PRELOAD; MUST follow; these are not optional suggestions)
${compact ? '(small task; no skill preload)' : preloadSkills(state.input, ctx)}

RELEVANT SKILLS FOR THIS TASK (read them with skill_view first)
${recommendedSkills}

TRIGGERED SKILLS (automatically active from keywords/task; MUST follow)
${triggeredSkills || '(no automatic trigger)'}

AVAILABLE SKILLS (progressive disclosure; call skill_view for the full body)
${skillIndex}

CONTEXT FILES
${contextFiles || '(none)'}

REPO MAP
${repoMapText || '(not available)'}

RELEVANT MEMORY
${relevant.length ? relevant.map((item) => `- ${cap(item.content, 400)}`).join('\n') : '(none)'}

${workingMemoryText(state, ctx) || '## WORKING MEMORY\n(no active task)'}

CONVERSATION HISTORY
${historyText(scopeHistory(state.history, state.input, state.workingMemory))}

TODO
${todoText(state.todos)}

${codingGuard.buildPromptBlock(state, ctx, effectiveRequest(state)) || ''}

EXECUTION STATUS
${state.mustAct ? 'TASK NOT COMPLETE. Do not answer final. Call a tool to fix the issue and verify the result.' : 'No active failure status.'}
${state.recoveryDirective ? `\n${state.recoveryDirective}` : ''}
${state.lastFailure ? `Last failure: ${state.lastFailure.tool} — ${cap(state.lastFailure.result, 700)}` : ''}
${state.finalFeedback ? `Latest verification feedback:\n${cap(state.finalFeedback, 1200)}` : (state.judgeFeedback ? `Judge rejected the previous final answer:\n${cap(state.judgeFeedback, 1200)}` : '')}

${ctx.plan && ctx.plan.length ? `USER-approved plan:
${ctx.plan.map((item, index) => `${index + 1}. ${item}`).join('\n')}
Follow this plan; if a blocker appears, explain it and adapt.` : ''}

PREVIOUS OBSERVATION SUMMARY
${state.observationSummary || olderObservationText(state.observations, ctx.fast ? 4 : 8, ctx.fast ? 6 : 12) || '(none)'}

TOOL OBSERVATIONS
${observationText(state.observations, ctx.fast ? 4 : 8, ctx.fast ? 1400 : 3500)}

AUTO CONTEXT (PRESERVE; do not guess project structure)
${autoContextBlock || '(none)'}

USER TASK
${effectiveRequest(state)}

## CURRENT TASK (verbatim)
${state.input}

${ctx.planOnly ? 'PLAN-ONLY MODE: do not call tools. Reply final with a concrete, ordered, verifiable plan.' : ''}
${ctx.agentPrompt ? `SPECIAL agent INSTRUCTIONS:\n${ctx.agentPrompt}` : ''}

Now reply with JSON for the next step.`;

  return capPreserveTail(prompt, MAX_CONTEXT_CHARS);
}

function extractJson(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1].trim() : text;
  try {
    const parsed = JSON.parse(source);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  const start = source.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, index + 1));
          if (parsed && typeof parsed === 'object') return parsed;
        } catch {}
        return null;
      }
    }
  }
  return null;
}

const SKILL_LOAD_TOOLS = new Set(['invoke_skill', 'skill_view']);
const RESEARCH_TOOLS = new Set(['web_search', 'fetch_url']);

// The agent loop only pays off a skill or a search when the model then acts on
// it. Without a closing instruction a small model keeps re-loading skills and
// re-searching, which is the main source of slow 3D turns.
const RESEARCH_CAP = 4;
const ORACLE_CAP = 1;

// Research is the step that eats a 3D turn: the model keeps searching instead
// of building. The cap is enforced on the tool, not asked for in the prompt.
function researchBudget(state, name) {
  if (name === 'ask_oracle') {
    state.oracleCalls = (state.oracleCalls || 0) + 1;
    if (state.oracleCalls > ORACLE_CAP) return 'ORACLE BUDGET EXHAUSTED: decide from what you already know and continue with model_reference or sculta_model.';
    return '';
  }
  if (!RESEARCH_TOOLS.has(name)) return '';
  state.researchCalls = (state.researchCalls || 0) + 1;
  if (state.researchCalls > RESEARCH_CAP) {
    return 'RESEARCH BUDGET EXHAUSTED: stop searching. Call model_reference action=save with the size and parts you already have, then build with sculta_model.';
  }
  return '';
}

function skillOrResearchNudge(name, result, state = {}) {
  const text = typeof result === 'string' ? result : String(result == null ? '' : result);
  if (SKILL_LOAD_TOOLS.has(name)) {
    return `${text}\n\nSKILL LOADED. Do not call invoke_skill or skill_view again this turn; apply this skill and move on to the build or verify tool.`;
  }
  if (RESEARCH_TOOLS.has(name) && state.researchCalls === RESEARCH_CAP) {
    return `${text}\n\nRESEARCH BUDGET: one search left. Use it only if a size is still unknown, then save the reference and build.`;
  }
  return text;
}

function normalizeDecision(raw) {
  const parsed = extractJson(raw);
  if (!parsed) {
    const text = String(raw || '').trim();
    if (!text) return { action: 'invalid', error: 'The model returned nothing.' };
    if (!text.includes('{')) return { action: 'final', answer: text, thought: '' };
    return { action: 'invalid', error: 'Invalid JSON.' };
  }
  const action = String(parsed.action || parsed.tool || parsed.type || '').trim();
  const thought = String(parsed.thought || parsed.reasoning || '').trim();
  const answer = parsed.answer != null
    ? parsed.answer
    : parsed.final != null
      ? parsed.final
      : parsed.message != null
        ? parsed.message
        : parsed.args && parsed.args.message != null
          ? parsed.args.message
          : null;
  if (['final', 'finish', 'done', 'answer'].includes(action.toLowerCase()) || (answer != null && !action)) {
    return { action: 'final', answer: String(answer == null ? '' : answer), thought };
  }
  if (parsed.plan && !action) {
    return { action: 'plan', plan: parsed.plan, thought };
  }
  return {
    action: action || 'invalid',
    args: parsed.args || parsed.arguments || parsed.params || {},
    answer: answer == null ? null : String(answer),
    thought,
  };
}

function modelWait(ctx = {}, step = 0, fn) {
  if (!ctx || typeof ctx.onEvent !== 'function' || ctx.noModelWait) return fn();
  const started = Date.now();
  const pollMs = Math.max(10, Number(ctx.modelWaitPollMs) || 1000);
  let lastEmit = started;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setInterval(() => {
      if (ctx.isCancelled && ctx.isCancelled()) {
        cleanup();
        const err = new Error('Dibatalkan.');
        err.cancelled = true;
        reject(err);
        return;
      }
      const now = Date.now();
      if (now - lastEmit < 5000) return;
      lastEmit = now;
      try {
        ctx.onEvent({ type: 'model_wait', elapsedMs: now - started, step });
      } catch {}
    }, pollMs);
    const cleanup = () => {
      settled = true;
      clearInterval(timer);
    };
    if (typeof timer.unref === 'function') timer.unref();
    Promise.resolve().then(fn).then(
      (value) => { if (!settled) { cleanup(); resolve(value); } },
      (err) => { if (!settled) { cleanup(); reject(err); } }
    );
  });
}

async function callModel(prompt, systemPrompt, ctx, maxTokens = 1400) {
  return modelWait(ctx, 0, () => callModelInner(prompt, systemPrompt, ctx, maxTokens));
}

async function callModelInner(prompt, systemPrompt, ctx, maxTokens = 1400) {
  if (typeof ctx.callModel === 'function') {
    return ctx.callModel({ prompt, systemPrompt, maxTokens, temperature: 0.2 });
  }
  return provider.call(prompt, {
    maxTokens,
    temperature: 0.2,
    systemPrompt,
    model: ctx.model,
    fast: Boolean(ctx.fast),
  });
}

const REVIEWED_MUTATIONS = new Set(['write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file', 'delete_file']);

async function approve(spec, args, ctx) {
  if (!spec.approval) return { approved: true };
  const security = require('./security_analyzer').analyze(spec.name, args, ctx);
  const highRisk = security.risk === 'HIGH' && !ctx.fullAccess && ctx.allowHighRisk !== true;
  if (highRisk) {
    if (typeof ctx.approve !== 'function') {
      return {
        approved: false,
        reason: `high-risk action blocked without approval: ${security.summary}`,
      };
    }
    try {
      const result = await ctx.approve({
        tool: spec.name,
        args,
        risk: 'high',
        security,
        description: security.summary,
      });
      return result || { approved: false, reason: 'Approval was not granted.' };
    } catch (err) {
      return { approved: false, reason: `Approval error: ${err.message}` };
    }
  }
  if (typeof ctx.reviewDiff === 'function' && REVIEWED_MUTATIONS.has(spec.name)) return { approved: true, deferred: true };
  if (ctx.fullAccess || ctx.autoApprove || process.env.EXELYN_AUTO_APPROVE === '1') return { approved: true, always: true, security };
  if (typeof ctx.approve !== 'function') {
    return {
      approved: false,
      reason: 'This tool requires approval, but this session has no approval UI. Set EXELYN_AUTO_APPROVE=1 or run it from the TUI.',
    };
  }
  try {
    const result = await ctx.approve({ tool: spec.name, args, risk: spec.risk, security, description: spec.description });
    return result || { approved: false, reason: 'Approval was not granted.' };
  } catch (err) {
    return { approved: false, reason: `Approval error: ${err.message}` };
  }
}

async function finalAnswer(state, ctx, answer, options = {}) {
  if (looksLikeThinking(answer)) {
    state.finalFeedback = 'The model returned its thinking instead of an answer. Answer the request directly.';
    state.mustAct = true;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'reasoning_leak', message: state.finalFeedback, step: state.steps?.length || 0 });
    return null;
  }
  const checked = safetyRails.checkOutput(stripSystemPromptLeak(redactSecrets(String(answer == null ? '' : answer))));
  if (checked.action === 'redact' && ctx.audit) ctx.audit({ type: 'safety_rail', rail: checked.rail, action: 'redact', step: state.steps?.length || 0 });
  const text = checked.text.trim();
  if (!text) return null;
  const evidenceGate = thinking.gate(state, ctx, text);
  if (!evidenceGate.ok) {
    state.finalFeedback = evidenceGate.message;
    state.mustAct = true;
    state.observations.push({ step: state.steps?.length || 0, tool: 'evidence_gate', args: {}, result: evidenceGate.message });
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'evidence', message: evidenceGate.message, step: state.steps?.length || 0 });
    return null;
  }
  if (!options.skipJudge && !ctx.planOnly) {
    const verdict = await judge.evaluate(state, text, ctx);
    if (!verdict.ok) {
      state.judgeFeedback = [verdict.reason, ...(verdict.missing || []).map((item) => `- ${item}`)].filter(Boolean).join('\n');
      state.finalFeedback = `Judge menolak jawaban final:\n${state.judgeFeedback}`;
      state.mustAct = true;
      state.observations.push({ step: 'judge', tool: 'judge', args: {}, result: `JUDGE FAIL: ${state.judgeFeedback}` });
      if (ctx.onEvent) ctx.onEvent({ type: 'judge', ok: false, reason: verdict.reason, missing: verdict.missing || [] });
      return null;
    }
    if (verdict.verdict === 'pass') {
      state.judgeVerdict = verdict;
      if (ctx.onEvent) ctx.onEvent({ type: 'judge', ok: true, reason: verdict.reason || '' });
    }
  }
  if (options.skipCritic !== true && !ctx.planOnly) {
    const critic = require('./critic');
    const verdict = await critic.evaluate(state, text, ctx);
    state.criticVerdict = verdict;
    if (ctx.onEvent) {
      ctx.onEvent({
        type: 'critic',
        ok: verdict.ok !== false,
        score: verdict.score,
        threshold: verdict.threshold,
        reasons: verdict.reasons || [],
        source: verdict.source || 'heuristic',
        skipped: Boolean(verdict.skipped),
      });
    }
    if (verdict.ok === false && options.allowRefine !== false && critic.shouldRefine(state, verdict, ctx)) {
      state.criticIterations = (state.criticIterations || 0) + 1;
      state.finalFeedback = critic.followup(verdict);
      state.mustAct = true;
      state.observations.push({ step: 'critic', tool: 'critic', args: {}, result: `CRITIC REFINE: ${state.finalFeedback}` });
      return null;
    }
  }
  memory.saveShortTerm(state.input, text, ctx.workspace);
  if (!ctx.isSubagent) {
    memory.recordTask({
      input: effectiveRequest(state),
      output: text,
      status: 'done',
      files: state.savedFiles || [],
      workspace: ctx.workspace,
      commands: (state.observations || [])
        .filter((item) => /^(run_command|bash|terminal|shell|exec|execute)$/.test(String(item.tool || '')))
        .map((item) => JSON.stringify(item.args || {})),
    });
  }
  state.workingMemory = workingMemory.addAssistant(
    workingMemory.mergeObservations(state.workingMemory, state.observations || []),
    text
  );
  const failed = (state.steps || []).filter((step) => step.status === 'failed');
  let scratchInfo = null;
  try {
    const scratch = require('./workspace_scratch');
    scratchInfo = scratch.status(state.turnId, ctx.workspace);
    if (scratchInfo.exists) {
      if (failed.length) scratch.keep(state.turnId, ctx.workspace);
      else if (ctx.keepScratch !== true && ctx.autoScratch !== false) scratch.cleanup(state.turnId, ctx.workspace);
      scratchInfo = scratch.status(state.turnId, ctx.workspace);
    }
  } catch {}
  for (const key of state.loadedSkills || []) {
    try { require('./skill_store').bump(key, 'use'); } catch {}
  }
  let createdSkill = null;
  if (ctx.autoSkills && !ctx.isSubagent) {
    const created = skills.autoCreate({
      input: state.input,
      output: text,
      observations: state.observations,
      steps: state.steps,
      project: resolveProject(ctx),
      enabled: true,
    });
    if (created.created || created.updated) {
      createdSkill = created;
      if (ctx.onEvent) ctx.onEvent({ type: created.created ? 'skill_created' : 'skill_updated', ...created });
    }
  }
  thinking.complete(state);
  if (ctx.onEvent) ctx.onEvent({ type: 'final', text, plan: state.plan });
  if (typeof ctx.onToken === 'function' && !options.skipToken) ctx.onToken(text);
  return {
    success: true,
    output: text,
    steps: state.steps,
    todos: state.todos,
    savedFiles: state.savedFiles || [],
    workingMemory: state.workingMemory || null,
    taskContract: state.taskContract || null,
    createdFiles: state.createdFiles || [],
    creationMode: Boolean(state.creationMode),
    creationTarget: state.creationTarget || null,
    observations: state.observations,
    loadedSkills: Array.from(state.loadedSkills || []),
    scratch: scratchInfo,
    diagnostics: state.diagnostics || [],
    judge: state.judgeVerdict || null,
    critic: state.criticVerdict || null,
    plan: state.plan || null,
    reflection: state.reflection || '',
    evidence: state.evidenceLedger || null,
    condensations: state.condensations || [],
    autoContext: Array.isArray(ctx.autoContextFiles) ? ctx.autoContextFiles : [],
    skill: createdSkill,
    budget: ctx.budget ? ctx.budget.snapshot() : null,
    usage: (() => {
      const tokens = estimateTokens(text) + estimateTokens(JSON.stringify(state.observations));
      const route = ctx.costRoute || null;
      const estimatedCost = route ? require('./cost_router').estimate(tokens, route.model) : 0;
      return {
        steps: state.steps.length,
        tools: state.observations.length,
        elapsedMs: Date.now() - state.startedAt,
        estimatedTokens: tokens,
        estimatedCost,
        costRoute: route,
        guardrails: state.guard ? guardrails.stats(state.guard) : null,
        cache: cache.stats(),
      };
    })(),
    error: null,
  };
}

function isHardStopReason(reason) {
  return /^(?:Budget |Hard stop:|Tool .* diblokir)/i.test(String(reason || '').trim());
}

function isRecoverableStopReason(reason) {
  return /^(?:Hard stop:|Tool .* diblokir)/i.test(String(reason || '').trim());
}

function isNonRetryableStopReason(reason) {
  return /hanya menjelaskan aksi|belum dijalankannya|Jawaban final kosong|Model tidak menghasilkan jawaban|tidak menghasilkan jawaban atau tool call|only described an action|did not execute it|empty final answer|model produced no answer|produced no answer or tool call|still a plan or a process/i.test(String(reason || ''));
}

function budgetReason(ctx) {
  if (!ctx || !ctx.budget || typeof ctx.budget.check !== 'function') return '';
  const result = ctx.budget.check();
  return result.ok ? '' : (result.reason || 'Budget habis.');
}

function isRetryableModelError(error) {
  const message = String(error?.message || error || '');
  if (/HTTP (?:401|403|404|400|422)/.test(message)) return false;
  return /timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|overloaded|rate.?limit|429|502|503|504/i.test(message);
}

function blockerReport(state, reason) {
  const last = (state.steps || []).filter((step) => step && step.role && !NON_PROGRESS_TOOLS.has(step.role)).at(-1);
  const files = Array.from(new Set(state.savedFiles || [])).slice(-5);
  const headline = (String(reason || 'unknown blocker').split('\n').map((line) => line.trim()).filter(Boolean)[0] || 'unknown blocker').replace(/[.。]+$/, '');
  const budget = (String(reason || '').match(/batas \d+ langkah/) || [])[0];
  return [
    `I stopped the loop because ${headline}${budget && !headline.includes(budget) ? ` (${budget})` : ''}.`,
    last ? `Last step: ${last.role} ${last.ok === false ? 'failed' : 'completed'}${last.summary ? ` — ${cap(last.summary, 180)}` : ''}` : '',
    files.length ? `Files already touched: ${files.join(', ')}` : '',
    /^Budget /i.test(String(reason || ''))
      ? 'Turn budget reached. Task status and checkpoint were saved; the agent continues automatically if the budget still allows it. Raise /budget only if the hard budget is truly exhausted.'
      : isRecoverableStopReason(reason)
        ? `The agent tried ${state.recoveryAttempts || 0} different approaches without finding a successful step. Task status, active files, and the last step were saved; this is a real blocker that needs intervention.`
        : isHardStopReason(reason)
          ? 'The task stopped because the provider or model failed. Task status, active files, and the last step were saved; the agent continues automatically after the provider recovers.'
          : state.recoveryExhausted || /EVIDENCE GATE|Agent produced|Tool .* diblokir|Model error|Context condensation failed/i.test(String(reason || ''))
            ? `The agent tried ${state.recoveryAttempts || 0} different approaches without finding a successful step. Task status, active files, and the last step were saved; this is a real blocker that needs intervention.`
            : 'The initial step limit was reached. Task status, active files, and the last step were saved; the agent continues automatically in the next round without repeating completed work.',
  ].filter(Boolean).join('\n');
}

async function finishBlocked(state, ctx, reason) {
  const output = blockerReport(state, reason);
  if (!ctx.isSubagent) {
    memory.recordTask({
      input: effectiveRequest(state),
      output,
      status: 'blocked',
      error: reason,
      files: state.savedFiles || [],
      workspace: ctx.workspace,
      commands: (state.observations || [])
        .filter((item) => /^(run_command|bash|terminal|shell|exec|execute)$/.test(String(item.tool || '')))
        .map((item) => JSON.stringify(item.args || {})),
    });
  }
  if (ctx.onEvent) ctx.onEvent({ type: 'blocked', reason, output, steps: state.steps });
  return {
    success: true,
    blocked: true,
    retryable: !state.recoveryExhausted && !isTerminalModelError(reason) && !isNonRetryableStopReason(reason) && (!isHardStopReason(reason) || isRecoverableStopReason(reason)),
    error: reason,
    output,
    steps: state.steps,
    todos: state.todos,
    savedFiles: state.savedFiles || [],
    workingMemory: state.workingMemory || null,
    taskContract: state.taskContract || null,
    createdFiles: state.createdFiles || [],
    creationMode: Boolean(state.creationMode),
    creationTarget: state.creationTarget || null,
    observations: state.observations,
    diagnostics: state.diagnostics || [],
    judge: state.judgeVerdict || null,
    critic: state.criticVerdict || null,
    plan: state.plan || null,
    reflection: state.reflection || '',
    evidence: state.evidenceLedger || null,
    condensations: state.condensations || [],
    autoContext: Array.isArray(ctx.autoContextFiles) ? ctx.autoContextFiles : [],
    skill: null,
    budget: ctx.budget ? ctx.budget.snapshot() : null,
    usage: {
      steps: (state.steps || []).length,
      tools: (state.observations || []).length,
      elapsedMs: Date.now() - state.startedAt,
      guardrails: state.guard ? guardrails.stats(state.guard) : null,
      cache: cache.stats(),
    },
  };
}

function toolTimeoutMs(ctx = {}) {
  const configured = Number(ctx.toolTimeoutMs);
  return Number.isFinite(configured) && configured > 0 ? Math.max(1000, configured) : timeouts.toolTimeout();
}

let mcpQuickPromise = null;
let mcpQuickStartedAt = 0;

async function refreshMcpQuickly() {
  if (!mcpQuickPromise || Date.now() - mcpQuickStartedAt > 60000) {
    mcpQuickStartedAt = Date.now();
    mcpQuickPromise = Promise.resolve(tools.refreshMcp()).catch(() => []);
  }
  let timer;
  try {
    await Promise.race([
      mcpQuickPromise,
      new Promise((resolve) => { timer = setTimeout(resolve, 300); timer.unref?.(); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function redirectGitTool(name, args, ctx) {
  if (name !== 'run_command') return null;
  const command = String(args && args.command || '').trim();
  if (!/^git\s+/.test(command) || /[;&|]/.test(command)) return null;
  const rest = command.replace(/^git\s+/, '');
  const first = rest.split(/\s+/)[0];
  const target = ({ status: 'git_status', diff: 'git_diff', branch: 'git_branch', log: 'git_log', show: 'git_show', remote: 'git_remote' })[first];
  if (!target) return null;
  if (Array.isArray(ctx.tools) && !ctx.tools.includes(target)) return null;
  const next = {};
  if (target === 'git_diff') {
    if (/--(cached|staged)\b/.test(rest)) next.staged = true;
    if (/--stat\b/.test(rest)) next.stat = true;
  }
  if (target === 'git_log') {
    const match = rest.match(/(?:-n\s*|\s-)(\d+)/);
    if (match) next.limit = Number(match[1]);
  }
  if (target === 'git_show') {
    const ref = rest.split(/\s+/).slice(1).find((part) => !part.startsWith('-'));
    if (ref) next.ref = ref;
  }
  return { name: target, args: next, reason: `${command} -> ${target}` };
}

const MUTATING_TOOLS = new Set(['write_file', 'edit_file', 'append_file', 'prepend_file', 'delete_file', 'move_file', 'apply_patch', 'sculta_model', 'run_command']);

// A rebuild with the same arguments is legitimate when the saved reference
// changed, so the repeat signature carries the reference revision.
function repeatArgs(name, args, state) {
  if (name !== 'sculta_model' || !state || !state.reference) return args;
  const ref = state.reference;
  const stamp = `${ref.updated || ref.created || ''}:${Array.isArray(ref.size) ? ref.size.join('x') : ''}`;
  return { ...(args || {}), _reference: stamp };
}

async function executeWithTimeout(name, args, ctx) {
  const redirected = redirectGitTool(name, args, ctx);
  if (redirected) {
    if (ctx.audit) ctx.audit({ type: 'tool_redirect', from: name, to: redirected.name, reason: redirected.reason });
    name = redirected.name;
    args = redirected.args;
  }
  const intentGate = require('./tool_intent_gate');
  const blocked = intentGate.check(ctx.state, ctx, name);
  if (blocked) {
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'intent_gate', message: blocked.split('\n')[0], tool: name, step: ctx.step });
    throw new Error(blocked);
  }
  intentGate.note(ctx.state, name);
  const critique = await require('./action_critic').review(ctx.state, name, args, ctx);
  if (!critique.ok) {
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'action_critic', message: critique.reason, tool: name, step: ctx.step });
    throw new Error(`ACTION CRITIC: ${critique.reason}`);
  }
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Tool ${name} timed out after ${toolTimeoutMs(ctx)} ms.`)), toolTimeoutMs(ctx));
  });
  const target = taskContract.targetFromArgs(name, args);
  let absolute = null;
  let existed = true;
  if (target) {
    try {
      absolute = tools.safePath(target, ctx);
      existed = fs.existsSync(absolute);
    } catch {}
  }
  const signature = `${name}:${JSON.stringify(args || {})}`;
  const failures = (ctx.state && (ctx.state.failedCalls = ctx.state.failedCalls || {})) || null;
  if (failures && failures[signature]) {
    failures[signature] += 1;
    throw new Error(`DUPLICATE CALL: ${name} already failed ${failures[signature] - 1} time(s) with these exact arguments. The result will not change. Use different arguments or a different tool, or finish with what you have.`);
  }
  const researchStop = researchBudget(ctx.state || {}, name);
  if (researchStop) throw new Error(researchStop);
  try {
    const raw = await Promise.race([tools.execute(name, args, ctx), timeout]);
    const result = skillOrResearchNudge(name, raw, ctx.state);
    if (failures && MUTATING_TOOLS.has(name)) ctx.state.failedCalls = {};
    if (absolute && !existed && ctx.state && !/^ERROR:/i.test(String(result || '')) && fs.existsSync(absolute)) {
      ctx.state.createdFiles = [...new Set([...(ctx.state.createdFiles || []), absolute])];
    }
    return result;
  } catch (err) {
    if (failures) failures[signature] = 1;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function refreshWorkspaceState(state, ctx, messages = null) {
  try {
    const next = require('./workspace_state').inspect({ workspace: ctx.workspace });
    const wasEmpty = Boolean(state.workspaceState && state.workspaceState.empty);
    state.workspaceState = next;
    if (messages && wasEmpty && !next.empty) {
      messages.push({ role: 'system', content: require('./workspace_state').render(next) });
    }
  } catch {}
}

function toolContext(ctx, state, id, tool, step) {
  return {
    ...ctx,
    state,
    securityApproved: true,
    onToolOutput: (chunk, stream) => {
      if (!ctx.onEvent) return;
      const text = String(chunk == null ? '' : chunk).slice(0, 4000);
      if (!text) return;
      ctx.onEvent({ type: 'tool_output', id, tool, chunk: text, stream: stream || 'stdout', step });
    },
  };
}

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'insert_file', 'append_file', 'prepend_file', 'write_json', 'replace_in_files', 'apply_patch', 'multi_edit', 'delete_file', 'move_file', 'copy_file', 'undo_edit']);
const MUTATION_TOOLS = new Set([...EDIT_TOOLS, 'shell_session']);
const RECOVERY_PROGRESS_TOOLS = new Set([...EDIT_TOOLS, 'apply_patch', 'multi_edit', 'run_command', 'run_script', 'shell_session', 'git_commit', 'git_push', 'delete_file']);

function resultMutationPaths(name, result) {
  if (!['apply_patch', 'multi_edit'].includes(name)) return [];
  const text = String(result || '');
  const tail = text.slice(text.lastIndexOf(':') + 1).trim();
  return tail.split(',')
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter((item) => item && !item.includes('·'));
}

async function recordMutation(state, ctx, name, args, result, messages = null) {
  const ok = !/^(?:ERROR|Error|error:)/.test(String(result || '').trim());
  if (!ok) return false;
  const added = [];
  const removed = [];
  const source = args?.from || args?.source || args?.path;
  const destination = args?.to || args?.destination;
  if (name === 'delete_file' && source) removed.push(String(source));
  else if (name === 'move_file') {
    if (source) removed.push(String(source));
    if (destination) added.push(String(destination));
  } else if (name === 'copy_file') {
    if (destination) added.push(String(destination));
  } else if (name === 'apply_patch' || name === 'multi_edit') {
    added.push(...resultMutationPaths(name, result));
  } else if (MUTATION_TOOLS.has(name) && args?.path) {
    added.push(String(args.path));
  } else if (name === 'delegate_task' || name === 'delegate_parallel') {
    const match = /\[SUBAGENT RESULT\][^\n]*\bfiles=([^\n]+)/i.exec(String(result || ''));
    if (match) added.push(...match[1].split(' · ')[0].split(',').map((item) => item.trim()).filter(Boolean));
  }
  if (name === 'run_command' && /^File written:/i.test(String(result || '')) && args?.path) added.push(String(args.path));
  const commandMutation = name === 'run_script'
    || name === 'shell_session'
    || (name === 'run_command' && /(?:>|mkdir|touch|tee|\bcp\b|\bmv\b|install)/.test(String(args?.command || '')));
  if (!MUTATION_TOOLS.has(name) && !commandMutation && !added.length && !removed.length) return false;
  const root = path.resolve(ctx.workspace || process.cwd());
  for (const file of removed) {
    const index = state.savedFiles.indexOf(file);
    if (index !== -1) state.savedFiles.splice(index, 1);
  }
  for (const file of added) {
    let exists = true;
    try { exists = fs.existsSync(path.resolve(root, file)); } catch {}
    if (exists) {
      if (!state.savedFiles.includes(file)) state.savedFiles.push(file);
    } else {
      const index = state.savedFiles.indexOf(file);
      if (index !== -1) state.savedFiles.splice(index, 1);
    }
  }
  if (commandMutation || MUTATION_TOOLS.has(name) || added.length || removed.length) state.workspaceTouched = true;
  guardrails.clearAfterEdit(state.guard);
  if (messages) injectPathTriggeredSkills(state, ctx, messages);
  for (const file of added) {
    try {
      const absolute = tools.safePath(file, ctx);
      if (fs.existsSync(absolute)) await diagnoseEdits(state, ctx, state.steps.length || 1, absolute, file);
    } catch {}
  }
  refreshWorkspaceState(state, ctx, messages);
  return true;
}

function diagnosticText(diagnostics) {
  return diagnostics
    .map((item) => `${item.file}:${item.line}:${item.column} ${item.severity}: ${item.message}`)
    .join('\n');
}

async function diagnoseEdits(state, ctx, step, file, displayPath) {
  if (!file || ctx.lsp === false) return;
  if (ctx.lspImmediate === true) {
    await flushDiagnostics(state, ctx, step, [{ file, displayPath }]);
    return;
  }
  if (!state.pendingDiagnostics) state.pendingDiagnostics = new Map();
  state.pendingDiagnostics.set(file, displayPath || file);
}

async function flushDiagnostics(state, ctx, step, extra = []) {
  const pending = new Map(state.pendingDiagnostics || []);
  for (const item of extra) pending.set(item.file, item.displayPath || item.file);
  if (state.pendingDiagnostics) state.pendingDiagnostics.clear();
  if (!pending.size) return;
  for (const [file, displayPath] of pending) {
    const result = await lsp.diagnoseFile(file, { workspace: ctx.workspace });
    if (result.skipped) continue;
    const diagnostics = result.diagnostics.map((item) => ({ ...item, file: displayPath }));
    state.diagnostics = (state.diagnostics || []).filter((item) => item.file !== displayPath);
    state.diagnostics.push(...diagnostics);
    if (!diagnostics.length) continue;
    state.observations.push({ step, tool: 'lsp', args: { path: displayPath }, result: diagnosticText(diagnostics) });
    if (ctx.onEvent) ctx.onEvent({
      type: 'diagnostics',
      ok: !diagnostics.some((item) => item.severity === 'error'),
      file: displayPath,
      diagnostics,
      step,
    });
  }
}

async function runJson(input, ctx = {}) {
  ctx = audit.attach(ctx);
  const startedAt = Date.now();
  const state = {
    input: String(input || '').trim(),
    history: Array.isArray(ctx.history) ? ctx.history : [],
    observations: [],
    todos: Array.isArray(ctx.todos) ? ctx.todos : [],
    steps: [],
    savedFiles: [],
    diagnostics: [],
    calls: new Map(),
    callResults: new Map(),
    loadedSkills: new Set(),
    guard: guardrails.create(ctx),
    autoSkills: Boolean(ctx.autoSkills),
    workingMemory: initialWorkingMemory(String(input || '').trim(), ctx),
    taskFrame: ctx.taskFrame || null,
    workspaceState: ctx.workspaceState || null,
    creationMode: Boolean(ctx.creationMode),
    creationTarget: ctx.creationTarget || null,
    taskContract: ctx.taskContract || null,
    createdFiles: taskContract.createdFromDisk(ctx.taskContract),
    mustAct: false,
    lastFailure: null,
    recoveryRounds: 0,
    recoveryAttempts: 0,
    recoveryDirective: '',
    recoveryExhausted: false,
    condensationFailures: 0,
    providerTimeouts: 0,
    turnId: ctx.turnId || ('turn-' + Date.now().toString(36)),
    startedAt,
  };
  if (!state.input) return { success: false, error: 'Empty input.', steps: [], output: null };
  await thinking.preparePlan(state, ctx);
  thinking.start(state, ctx);
  ctx = { ...ctx, thinkingBlock: thinking.promptBlock(state) };
  if (ctx.onEvent) ctx.onEvent({ type: 'plan', plan: state.plan, steps: state.plan.phases.map((phase) => phase.label) });
  const resume = ctx.resume && typeof ctx.resume === 'object' ? ctx.resume : autoResumeState(state.input, ctx);
  if (resume) {
    if (Array.isArray(resume.observations)) state.observations = resume.observations;
    if (Array.isArray(resume.steps)) state.steps = resume.steps;
    if (Array.isArray(resume.savedFiles)) state.savedFiles = resume.savedFiles;
    if (Array.isArray(resume.todos)) state.todos = resume.todos;
    if (resume.plan && typeof resume.plan === 'object') state.plan = resume.plan;
    if (resume.evidenceLedger && typeof resume.evidenceLedger === 'object') state.evidenceLedger = resume.evidenceLedger;
    if (resume.taskContract && typeof resume.taskContract === 'object') state.taskContract = resume.taskContract;
    if (Array.isArray(resume.createdFiles)) state.createdFiles = resume.createdFiles;
    if (resume.reflection) state.reflection = resume.reflection;
    if (resume.observationSummary) state.observationSummary = resume.observationSummary;
    if (typeof resume.evidenceCursor === 'number') state.evidenceCursor = resume.evidenceCursor;
    if (resume.reference && typeof resume.reference === 'object') state.reference = resume.reference;
    if (resume.scultaUsed) state.scultaUsed = true;
    if (resume.scultaVerify && typeof resume.scultaVerify === 'object') state.scultaVerify = resume.scultaVerify;
    if (typeof resume.referenceInput === 'string') state.referenceInput = resume.referenceInput;
    if (resume.visualCritic && typeof resume.visualCritic === 'object') state.visualCritic = resume.visualCritic;
    if (Number.isFinite(resume.visualRounds)) state.visualRounds = resume.visualRounds;
  }
  ctx = freeContext(state.input, fastContext(state.input, ctx));
  await refreshMcpQuickly();
  routeTools(state, ctx);

  let maxSteps = ctx.planOnly
    ? 1
    : maxStepsFor(state.input, ctx);
  const project = resolveProject(ctx);
  const systemPrompt = buildSystemPrompt({
    role: 'agent',
    compact: compactBasePrompt(ctx),
    tone: ctx.tone || 'santai',
    mode: ctx.forceIntent || ctx.mode || 'chat',
    memoryRelevant: ctx.memoryRelevant || [],
    extra: [
      providerPrompts.nvidiaToolProtocol(ctx),
      'You are in the agent loop. Use tools only when needed, and never show the JSON protocol to the user.',
      'Follow the guardrails: do not repeat a tool with the same arguments. If a tool fails, read the error and try another approach or arguments; do not give up after one failure.',
      ctx.forceIntent && ctx.forceIntent !== 'chat' ? `The user selected intent "${ctx.forceIntent}". Prioritize that flow, but still verify with tools.` : '',
      require('./tool_intent_gate').is3DModelRequest({ input: state.input }) ? require('./system_prompt').REFERENCE_FIRST_PROTOCOL : '',
      ctx.isSubagent ? 'You are a subagent: focus on the subtask, summarize the result, and do not change the main objective.' : '',
      ctx.agentPrompt ? `INSTRUKSI agent custom:\n${ctx.agentPrompt}` : '',
      ctx.autonomicReflections || '',
      ctx.ambientContext || '',
    ].filter(Boolean).join('\n'),
  });
  cache.warm({ ctx, systemPrompt, toolsDescription: tools.describe(ctx.tools, ctx), contextFiles: loadContextFiles(project ? projects.primary(project) : ROOT) });

  if (ctx.onEvent) ctx.onEvent({ type: 'start', input: state.input, maxSteps });

  const startStep = resume ? Math.max(1, Number(resume.step) + 1) : 1;
  if (resume) maxSteps = Math.max(maxSteps, startStep + Math.max(4, maxSteps - startStep + 1));
  for (let step = startStep; ; step++) {
    if (step > maxSteps) {
      const next = extendBudget(state, ctx, maxSteps);
      if (next <= maxSteps) break;
      maxSteps = next;
    }
    for (const message of takeSteeringMessages(ctx)) {
      state.observations.push({ step: step - 1, tool: 'steering', args: {}, result: message.content });
    }
    persistCheckpoint(state, ctx, step - 1, [{ role: 'user', content: state.input }]);
    if (ctx.isCancelled && ctx.isCancelled()) {
      return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
    }
    if (ctx.budget && typeof ctx.budget.step === 'function') ctx.budget.step();
    const budgetStop = budgetReason(ctx);
    if (budgetStop) return finishBlocked(state, ctx, budgetStop);
    const autoFinal = await maybeAutoFinalize(state, ctx, step);
    if (autoFinal) return autoFinal;

    if (state.observations.length) {
      state.workingMemory = workingMemory.mergeObservations(state.workingMemory, state.observations);
    }
    const sync = thinking.sync(state, ctx);
    if (sync.boundary) thinking.compactObservations(state, ctx);
    const reflection = thinking.maybeReflect(state, ctx, step, state.lastFailure ? 'failure' : '');
    if (reflection) {
      state.observations.push({ step, tool: 'reflection', args: {}, result: reflection });
      if (ctx.onEvent) ctx.onEvent({ type: 'reflection', text: reflection, step });
    }
    ctx = { ...ctx, thinkingBlock: thinking.promptBlock(state) };
    const thinkingText = liveThinkingText(state, step);
    if (ctx.onEvent) ctx.onEvent({ type: 'thinking', text: thinkingText, step, done: false, live: true, kind: 'status' });
    let raw;
    const promptForModel = buildPrompt(state, ctx);
    const jsonTokens = jsonMaxTokens(ctx);
    if (ctx.audit) ctx.audit({ type: 'model_request', step, model: ctx.model || '', prompt: promptForModel, maxTokens: jsonTokens });
    try {
      raw = await callModel(promptForModel, systemPrompt, ctx, jsonTokens);
    } catch (err) {
      if (ctx.isCancelled && ctx.isCancelled()) {
        return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
      }
      const reason = `Model error: ${redactSecrets(err.message)}`;
      if (isProviderTimeout(reason)) state.providerTimeouts = (state.providerTimeouts || 0) + 1;
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: reason, step });
      const timeoutBlock = providerTimeoutBlock(state, ctx);
      if (timeoutBlock) return timeoutBlock;
      if (!isTerminalModelError(reason) && recover(state, ctx, step, { reason, kind: 'model' })) {
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue;
      }
      return finishBlocked(state, ctx, reason);
    }

    state.providerTimeouts = 0;
    if (ctx.audit) ctx.audit({ type: 'model_response', step, raw });
    const decision = normalizeDecision(raw);
    if (decision.thought && ctx.onEvent) ctx.onEvent({ type: 'thought', text: decision.thought, step });

    if (decision.action === 'final') {
      const gate = await completionGate(state, ctx, step, decision.answer);
      if (!gate.ok) {
        recordGate(state, ctx, step, gate);
        const stuckState = recoverIfStuck(state, ctx, step);
        if (stuckState.stuck) {
          if (!stuckState.recovered) return finishBlocked(state, ctx, stuckState.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        }
        continue;
      }
      const result = await finalAnswer(state, ctx, decision.answer);
      if (result) return result;
      state.observations.push({ step, tool: 'protocol', args: {}, result: state.finalFeedback || (state.judgeFeedback ? `The judge rejected the final answer. Fix this before the final answer:\n${state.judgeFeedback}` : 'The final answer is empty. Write a final answer that contains the result for the user.') });
      const stuckAfterFinal = recoverIfStuck(state, ctx, step);
      if (stuckAfterFinal.stuck) {
        if (!stuckAfterFinal.recovered) return finishBlocked(state, ctx, stuckAfterFinal.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }

    if (decision.action === 'plan') {
      const plan = Array.isArray(decision.plan) ? decision.plan.map(String) : [String(decision.plan)];
      state.modelPlan = plan;
      thinking.setPlan(state, plan);
      if (ctx.onEvent) ctx.onEvent({ type: 'plan', steps: plan });
      state.observations.push({ step, tool: 'plan', args: {}, result: `Rencana dicatat:\n${plan.map((item, index) => `${index + 1}. ${item}`).join('\n')}` });
      const stuckAfterPlan = recoverIfStuck(state, ctx, step);
      if (stuckAfterPlan.stuck) {
        if (!stuckAfterPlan.recovered) return finishBlocked(state, ctx, stuckAfterPlan.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }

    if (decision.action === 'invalid') {
      state.observations.push({
        step,
        tool: 'protocol',
        args: {},
        result: `${decision.error || 'Invalid response.'} Reply with JSON ONLY containing a tool action or final.`,
        ok: false,
      });
      const stuckAfterInvalid = recoverIfStuck(state, ctx, step);
      if (stuckAfterInvalid.stuck) {
        if (!stuckAfterInvalid.recovered) return finishBlocked(state, ctx, stuckAfterInvalid.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }
    if (ctx.planOnly) {
      state.observations.push({
        step,
        tool: 'protocol',
        args: {},
        result: 'Mode plan only: jangan memanggil tool. Balas final berisi rencana.',
      });
      continue;
    }

    const spec = tools.get(decision.action);
    if (!spec) {
      const message = `tool "${decision.action}" does not exist. Choose from the tool list or give a final answer.`;
      state.observations.push({ step, tool: 'protocol', args: {}, result: message, ok: false });
      state.steps.push({ role: 'protocol', status: 'failed', ok: false, summary: cap(message, 160) });
      state.lastFailure = { tool: 'protocol', args: {}, result: message, step };
      state.mustAct = true;
      const stuckAfterUnknown = recoverIfStuck(state, ctx, step);
      if (stuckAfterUnknown.stuck) {
        if (!stuckAfterUnknown.recovered) return finishBlocked(state, ctx, stuckAfterUnknown.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }
    if (!tools.isAllowed(spec, ctx)) {
      const message = `tool ${spec.name} is not allowed in this session/toolset.`;
      state.observations.push({ step, tool: spec.name, args: decision.args, result: message, ok: false });
      state.steps.push({ role: spec.name, status: 'failed', ok: false, summary: cap(message, 160) });
      state.lastFailure = { tool: spec.name, args: decision.args || {}, result: message, step };
      state.mustAct = true;
      const stuckAfterBlockedTool = recoverIfStuck(state, ctx, step);
      if (stuckAfterBlockedTool.stuck) {
        if (!stuckAfterBlockedTool.recovered) return finishBlocked(state, ctx, stuckAfterBlockedTool.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }

    const checkedArgs = toolCallArgs.validate(spec.name, decisionToolArgs(decision.args), tools);
    if (!checkedArgs.ok) {
      const message = toolCallArgs.repairMessage(spec.name, checkedArgs.error);
      state.observations.push({ step, tool: spec.name, args: checkedArgs.args, result: message, ok: false });
      state.steps.push({ role: spec.name, status: 'failed', ok: false, summary: cap(checkedArgs.error, 160) });
      state.lastFailure = { tool: spec.name, args: checkedArgs.args, result: message, step };
      state.mustAct = true;
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'invalid_arguments', message, tool: spec.name, step });
      const stuckAfterInvalidArgs = recoverIfStuck(state, ctx, step);
      if (stuckAfterInvalidArgs.stuck) {
        if (!stuckAfterInvalidArgs.recovered) return finishBlocked(state, ctx, stuckAfterInvalidArgs.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      }
      continue;
    }
    const args = checkedArgs.args;
    const repeat = guardrails.checkRepeat(state.guard, spec.name, repeatArgs(spec.name, args, state));
    if (repeat.steer && !allowFreshRead(state, spec.name, args, repeat)) {
      const previous = guardrails.previous(state.guard, spec.name, args);
      const previousSucceeded = previous != null && !/^(ERROR|DITOLAK):/i.test(String(previous));
      state.observations.push({
        step,
        tool: spec.name,
        args,
        result: previousSucceeded
          ? `${repeat.message}\nPREVIOUS RESULT (success, not re-run):\n${cap(previous, 2500)}`
          : `${repeat.message}\n${cap(previous || '(previous result unavailable)', 2500)}`,
      });
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: repeat.hardStop ? 'hard_stop' : 'repeat', message: repeat.message, tool: spec.name, step });
      state.steps.push({
        role: spec.name,
        status: previousSucceeded ? 'done' : 'blocked',
        ok: previousSucceeded,
        summary: cap(previousSucceeded ? 'Using the previous successful result.' : repeat.message, 160),
      });
      if (previousSucceeded) state.lastFailure = null;
      if (repeat.hardStop) {
        if (recover(state, ctx, step, { reason: repeat.message, kind: 'repeat', tool: spec.name, args })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue;
        }
        return finishBlocked(state, ctx, repeat.message);
      }
      continue;
    }
    const signature = guardrails.signature(spec.name, args);
    const toolId = `${Date.now().toString(36)}-${step}`;
    if (ctx.onEvent) ctx.onEvent({ type: 'tool_start', id: toolId, tool: spec.name, args, risk: spec.risk, step });
    if (ctx.budget && typeof ctx.budget.tool === 'function') ctx.budget.tool(spec.name);

    const permission = await approve(spec, args, ctx);
    if (!permission.approved) {
      const reason = permission.reason || 'Ditolak user.';
      state.steps.push({ role: spec.name, status: 'failed', ok: false, summary: reason });
      state.observations.push({ step, tool: spec.name, args, result: `rejected: ${reason}` });
      if (ctx.onEvent) ctx.onEvent({ type: 'tool_result', id: toolId, tool: spec.name, ok: false, result: reason, args, step });
      continue;
    }

    const toolStarted = Date.now();
    let result;
    let ok = true;
    try {
      result = await executeWithTimeout(spec.name, args, toolContext(ctx, state, toolId, spec.name, step));
    } catch (err) {
      ok = false;
      result = `error: ${redactSecrets(err.message)}`;
    }
    const durationMs = Date.now() - toolStarted;
    if (ctx.budget && typeof ctx.budget.add === 'function') ctx.budget.add(result);
    state.callResults.set(signature, result);
    const failure = guardrails.recordResult(state.guard, spec.name, repeatArgs(spec.name, args, state), ok, result);
    if (ok) await recordMutation(state, ctx, spec.name, args, result);
    state.steps.push({
      role: spec.name,
      status: ok ? 'done' : 'failed',
      ok,
      summary: cap(result, 160),
      durationMs,
    });
    state.observations.push({
      step,
      tool: spec.name,
      args,
      result: ok ? cap(result, 5000) : `${cap(result, 5000)}\n\n${failureRecoveryHint(spec.name, result)}`,
    });
    if (ok) {
      state.lastFailure = null;
      if (!NON_PROGRESS_TOOLS.has(spec.name)) {
        state.mustAct = false;
        if (RECOVERY_PROGRESS_TOOLS.has(spec.name)) resetRecovery(state);
      }
    } else {
      state.lastFailure = { tool: spec.name, args, result: cap(result, 900), step };
      state.mustAct = true;
    }
    mergeDiscovered(state, ctx);
    if (ctx.onEvent) {
      ctx.onEvent({ type: 'tool_result', id: toolId, tool: spec.name, ok, result, args, durationMs, step });
      if (failure.hardStop) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: failure.message, tool: spec.name, step });
    }
    persistCheckpoint(state, ctx, step, [{ role: 'user', content: state.input }]);
    if (failure.hardStop) {
      if (recover(state, ctx, step, { reason: failure.message, kind: 'failure', tool: spec.name, args })) {
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue;
      }
      return finishBlocked(state, ctx, failure.message);
    }
    const stuckState = recoverIfStuck(state, ctx, step);
    if (stuckState.stuck) {
      if (!stuckState.recovered) return finishBlocked(state, ctx, stuckState.stuck.reason);
      maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
      continue;
    }
  }

  if (ctx.isCancelled && ctx.isCancelled()) {
    return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
  }

  thinking.sync(state, ctx);
  const budgetGate = await completionGate(state, ctx, maxSteps);
  if (!budgetGate.ok) {
    recordGate(state, ctx, maxSteps, budgetGate);
    return finishBlocked(state, ctx, `${budgetGate.message} (limit ${maxSteps} steps)`);
  }

  const finalPrompt = `User task: ${state.input}

You have reached the step limit. Produce a final answer for the user based on the observations below. Do not call any more tools. Do not invent results. Preserve markdown and technical detail.

PREVIOUS OBSERVATION SUMMARY:
${olderObservationText(state.observations) || '(none yet)'}

OBSERVATIONS:
${observationText(state.observations)}

TODO:
${todoText(state.todos)}

FINAL ANSWER:`;

  try {
    const answer = await callModel(finalPrompt, systemPrompt, ctx, 1800);
    const decision = normalizeDecision(answer);
    if (decision.action === 'final' && decision.answer) {
      const result = await finalAnswer(state, ctx, decision.answer, { allowRefine: false });
      if (result) return result;
    }
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: `model final error: ${redactSecrets(err.message)}`, step: maxSteps });
  }

  return finishBlocked(state, ctx, `the ${maxSteps}-step limit was reached without a valid final answer.`);
}

function compactBasePrompt(ctx = {}) {
  if (ctx.fullSystemPrompt === true || ctx.compactBase === false) return false;
  if (/^(1|true|yes|on)$/i.test(String(process.env.EXELYN_FULL_SYSTEM_PROMPT || ''))) return false;
  if (/^(0|false|no|off)$/i.test(String(process.env.EXELYN_COMPACT_BASE || ''))) return false;
  return true;
}

function nativeSystemPrompt(ctx) {
  const compact = Boolean(ctx.fast || ctx.freeProfile);
  const relevant = Array.isArray(ctx.memoryRelevant) ? ctx.memoryRelevant : [];
  const project = resolveProject(ctx);
  const context = [
    `PROJECT: ${project ? `${project.id} · ${project.name}` : '(default)'}`,
    project ? (project.folders || []).map((folder) => `@${folder.name} → ${folder.path}`).join('\n') : '',
    compact && !ctx.creationMode ? '' : (ctx.taskFrame ? require('./task_frame').render(ctx.taskFrame) : ''),
    compact && !ctx.creationMode ? '' : `TASK CONTRACT\nGoal: ${(ctx.workingMemory && ctx.workingMemory.goal) || ctx.input || ''}\nCurrent request: ${ctx.input || ''}\nMode: ${ctx.creationMode ? `NEW PROJECT — create files under ${ctx.creationTarget || 'the workspace target'}; existing files are not evidence` : 'EXISTING PROJECT — read only relevant files'}`,
    taskContract.render(ctx.taskContract),
    selfModelPrompt(ctx, compact, ctx.input),
    compact && !ctx.creationMode ? '' : require('./workspace_state').renderCurrent(ctx, { compact }),
    ctx.autonomicReflections || '',
    ctx.ambientContext || '',
    ctx.taskFrame?.web ? require('./system_prompt').WEB_ENGINEERING : '',
    ctx.tradingMode ? require('../extensions/trading_agent/prompt').TRADING_ENGINE : '',
    require('./tool_intent_gate').is3DModelRequest(ctx) ? require('./system_prompt').REFERENCE_FIRST_PROTOCOL : '',
    ctx.thinkingBlock || '',
    compact ? '' : (loadContextFiles(project ? projects.primary(project) : ROOT) || ''),
    `available SKILLS (progressive disclosure; MUST call skill_view/invoke_skill when relevant):\n${skills.promptBlock(ctx.input || '', { ...skillVisibilityContext(ctx), limit: compact ? 8 : (ctx.autoContext ? 6 : 12), descriptionLimit: compact ? 100 : 90 })}`,
    `RELEVANT SKILLS FOR THIS TASK (read with skill_view):\n${recommendSkillsText(ctx, compact ? 3 : 5, compact ? 120 : 160)}`,
    `TRIGGERED SKILLS (automatically active; MUST follow):\n${skills.triggeredBlock(ctx.input || '', { ...skillVisibilityContext(ctx), limit: 3, maxChars: compact ? 1600 : 1800 }) || '(no automatic trigger)'}`,
    `PRELOADED SKILLS (skill PRELOAD; MUST follow):\n${compact ? '(small task; no skill preload)' : preloadSkills(ctx.input || '', ctx)}`,
    !compact ? (() => { try { const map = require('./repo_map').summary(ctx, 10); return `repo MAP:\n${map.byFile.join('\n')}`; } catch { return ''; } })() : '',
    ctx.autoContext ? `AUTO context (PRESERVE):\n${cap(ctx.autoContext, 6000)}` : '',
    relevant.length ? `RELEVANT memory:\n${relevant.map((item) => `- ${cap(item.content, 400)}`).join('\n')}` : '',
    workingMemoryText({ workingMemory: ctx.workingMemory, input: ctx.input }, ctx),
    ctx.codingContext || '',
  ].filter(Boolean).join('\n\n');
  return capPreserveTail(buildSystemPrompt({
    role: 'agent',
    compact: compactBasePrompt(ctx),
    tone: ctx.tone || 'santai',
    mode: ctx.forceIntent || ctx.mode || 'chat',
    memoryRelevant: relevant,
    extra: [
      providerPrompts.nvidiaToolProtocol(ctx),
      'Use native tool calls. Do not show JSON actions to the user.',
      'Read WORKING MEMORY before choosing a tool. Files and artifacts there are the continuation of the active task.',
      'If the latest request is a continuation ("make it...", "change", "add", "can it..."), modify the existing artifact. Do not switch topic, object, or start a new project unless the user explicitly asks.',
      'Before editing an existing file, read it and preserve behavior the user did not ask to change.',
      'If the user names a file, folder, command, repository, or data source that must be checked, you MUST call the relevant tool first. Do not answer as if you already read or ran something.',
      'Never write "I will...", "working on it", "already sent", or "camera active" before a tool is actually called. For camera/photo/Telegram, call take_photo, photo_to_telegram, or telegram_photo now.',
      'Do not repeat a tool with the same arguments; use the previous result.',
      'If a needed tool is not visible, call tool_search with a concrete task description. The discovered tool will appear on the next step.',
      'For long tasks, create a todo list first and keep its status current.',
      'Keep working until the task is complete. Do not answer final while any todo is pending or in progress. Update a todo only when its status actually changes; simple tasks do not need todos.',
      'When the acceptance criteria and verification are satisfied, call finish with the final user-facing result. If finish is rejected, repair the missing evidence and call it again.',
      'The TODO section is the only active todo list for this turn. Do not copy todos from conversation history.',
      'You MUST scan AVAILABLE SKILLS. If a skill is relevant, call skill_view(name) or invoke_skill(name) and follow its procedure before answering.',
      'WEB BUILD: before writing any HTML/CSS/JSX/TSX/Vue/Svelte/Astro file, call skill_view("frontend-design") and follow its house rules. The write gate blocks UI files until the required design skill is loaded.',
      'MEMORY: call memory_save for remember/save requests; never write MEMORY.md directly.',
      'If SKILL PRELOAD or SKILL TRIGGERED matches, follow its procedure. Do not ignore a skill and repeat the same tool.',
      ctx.planOnly ? 'PLAN-ONLY MODE: do not call tools. Answer with a concrete, ordered plan.' : '',
      ctx.plan && ctx.plan.length ? `USER-approved plan:\n${ctx.plan.map((item, index) => `${index + 1}. ${item}`).join('\n')}` : '',
      ctx.agentPrompt ? `SPECIAL agent INSTRUCTIONS:\n${ctx.agentPrompt}` : '',
      context,
    ].filter(Boolean).join('\n\n'),
  }), MAX_CONTEXT_CHARS);
}

function liveThinkingText(state, step) {
  const plan = state && state.plan;
  let phaseLabel = '';
  try {
    const index = thinking.activeIndex(plan);
    const phase = index >= 0 ? plan.phases[index] : plan?.phases?.[plan.phases.length - 1];
    phaseLabel = String(phase?.label || phase?.title || phase?.id || '').trim();
  } catch {}
  const observations = Array.isArray(state?.observations) ? state.observations : [];
  const last = observations.length ? observations[observations.length - 1] : null;
  const parts = [`Langkah ${step}`];
  if (phaseLabel) parts.push(phaseLabel);
  if (last?.tool && step > 1) {
    const summary = String(last.result == null ? '' : last.result).replace(/\s+/g, ' ').trim().slice(0, 90);
    parts.push(`${last.tool}${summary ? ` → ${summary}` : ''}`);
  }
  return parts.join(' · ');
}

function reasoningText(response) {
  const message = response && response.message && typeof response.message === 'object' ? response.message : {};
  const value =
    message.reasoning_content ||
    message.reasoning ||
    message.thinking ||
    (response && (response.reasoning_content || response.reasoning)) ||
    '';
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : item && (item.text || item.content) || ''))
      .join('\n')
      .trim();
  }
  if (value && typeof value === 'object') return String(value.text || value.content || '').trim();
  return String(value || '').replace(/\[REDACTED\]/g, '').trim();
}

function parseToolArguments(raw) {
  const parsed = toolCallArgs.parse(raw);
  return parsed.ok ? parsed.args : {};
}

function decisionToolArgs(value) {
  if (typeof value === 'string') {
    const parsed = toolCallArgs.parse(value);
    return parsed.ok ? parsed.args : {};
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function nativeContextChars() {
  const configured = Number(process.env.EXELYN_NATIVE_CONTEXT_CHARS);
  return Number.isFinite(configured) && configured > 0 ? configured : 36000;
}

function nativeMaxTokens(ctx = {}) {
  const configured = Number(process.env.EXELYN_NATIVE_MAX_TOKENS);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return ctx.creationMode ? 16384 : 8192;
}

function jsonMaxTokens(ctx = {}) {
  const configured = Number(process.env.EXELYN_JSON_MAX_TOKENS);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return ctx.creationMode ? 12288 : 6144;
}

function trimNativeMessages(messages, maxChars = nativeContextChars(), ctx = {}) {
  let extra = '';
  try {
    if (ctx.taskFrame) extra = require('./task_frame').render(ctx.taskFrame);
  } catch {}
  if (ctx.thinkingBlock) extra = [extra, String(ctx.thinkingBlock).slice(0, 1200)].filter(Boolean).join('\n\n');
  return contextIntegrity.trimNativeMessages(messages, maxChars, { extra });
}

function turnStateFile(ctx = {}) {
  return path.join(ctx.workspace || process.cwd(), '.exelyn', 'turn-state.json');
}

function persistCheckpoint(state, ctx, step, messages) {
  const checkpoint = {
    input: state.input,
    turnId: state.turnId,
    step,
    messages: messages.slice(-40),
    observations: state.observations.slice(-20),
    steps: state.steps.slice(-40),
    savedFiles: state.savedFiles.slice(-50),
    todos: state.todos,
    plan: state.plan || null,
    evidenceLedger: state.evidenceLedger || null,
    taskContract: state.taskContract || null,
    createdFiles: state.createdFiles || [],
    evidenceCursor: state.evidenceCursor || 0,
    reference: state.reference || null,
    referenceInput: state.referenceInput || '',
    scultaUsed: state.scultaUsed || false,
    scultaVerify: state.scultaVerify || null,
    visualCritic: state.visualCritic || null,
    visualRounds: state.visualRounds || 0,
    reflection: state.reflection || '',
    observationSummary: state.observationSummary || '',
    summary: state.observations.at(-1)?.result?.slice(0, 500) || '',
    updatedAt: new Date().toISOString(),
  };
  if (typeof ctx.onCheckpoint === 'function') {
    try { ctx.onCheckpoint(checkpoint); } catch {}
  }
  if (ctx.autoResume === false) return;
  try {
    const file = turnStateFile(ctx);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(checkpoint)}\n`, 'utf8');
    fs.renameSync(temp, file);
  } catch {}
}

function autoResumeState(input, ctx = {}) {
  if (ctx.autoResume === false || process.env.EXELYN_AUTO_RESUME === '0') return null;
  try {
    const file = turnStateFile(ctx);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || data.input !== String(input || '').trim()) return null;
    if (!Array.isArray(data.messages) || !data.messages.length) return null;
    const age = Date.now() - Date.parse(data.updatedAt || 0);
    if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) return null;
    return data;
  } catch {
    return null;
  }
}

function clearTurnState(ctx = {}) {
  try { fs.rmSync(turnStateFile(ctx), { force: true }); } catch {}
}

function takeSteeringMessages(ctx) {
  if (typeof ctx.takeSteering !== 'function') return [];
  try {
    const items = ctx.takeSteering() || [];
    return items.map((item) => ({ role: 'user', content: `[STEERING] ${item.text || item}` }));
  } catch {
    return [];
  }
}

async function runNative(input, ctx = {}) {
  ctx = audit.attach(ctx);
  const startedAt = Date.now();
  const state = {
    input: String(input || '').trim(),
    history: Array.isArray(ctx.history) ? ctx.history : [],
    observations: [],
    todos: Array.isArray(ctx.todos) ? ctx.todos : [],
    steps: [],
    savedFiles: [],
    diagnostics: [],
    calls: new Map(),
    callResults: new Map(),
    loadedSkills: new Set(),
    guard: guardrails.create(ctx),
    autoSkills: Boolean(ctx.autoSkills),
    workingMemory: initialWorkingMemory(String(input || '').trim(), ctx),
    taskFrame: ctx.taskFrame || null,
    workspaceState: ctx.workspaceState || null,
    creationMode: Boolean(ctx.creationMode),
    creationTarget: ctx.creationTarget || null,
    taskContract: ctx.taskContract || null,
    createdFiles: taskContract.createdFromDisk(ctx.taskContract),
    mustAct: false,
    lastFailure: null,
    recoveryRounds: 0,
    recoveryAttempts: 0,
    recoveryDirective: '',
    recoveryExhausted: false,
    condensationFailures: 0,
    providerTimeouts: 0,
    turnId: ctx.turnId || ('turn-' + Date.now().toString(36)),
    startedAt,
  };
  if (!state.input) return { success: false, error: 'Empty input.', steps: [], output: null };
  await thinking.preparePlan(state, ctx);
  thinking.start(state, ctx);
  ctx = { ...ctx, thinkingBlock: thinking.promptBlock(state) };
  if (ctx.onEvent) ctx.onEvent({ type: 'plan', plan: state.plan, steps: state.plan.phases.map((phase) => phase.label) });
  ctx = freeContext(state.input, fastContext(state.input, { ...ctx, input: state.input, workingMemory: state.workingMemory }));
  await refreshMcpQuickly();
  routeTools(state, ctx);

  let maxSteps = ctx.planOnly
    ? 1
    : maxStepsFor(state.input, ctx);
  const project = resolveProject(ctx);
  ctx.codingContext = codingGuard.buildPromptBlock(state, ctx, state.input);
  const resume = ctx.resume && typeof ctx.resume === 'object' ? ctx.resume : autoResumeState(state.input, ctx);
  if (resume) {
    if (Array.isArray(resume.observations)) state.observations = resume.observations;
    if (Array.isArray(resume.steps)) state.steps = resume.steps;
    if (Array.isArray(resume.savedFiles)) state.savedFiles = resume.savedFiles;
    if (Array.isArray(resume.todos)) state.todos = resume.todos;
    if (resume.plan && typeof resume.plan === 'object') state.plan = resume.plan;
    if (resume.evidenceLedger && typeof resume.evidenceLedger === 'object') state.evidenceLedger = resume.evidenceLedger;
    if (resume.taskContract && typeof resume.taskContract === 'object') state.taskContract = resume.taskContract;
    if (Array.isArray(resume.createdFiles)) state.createdFiles = resume.createdFiles;
    if (resume.reflection) state.reflection = resume.reflection;
    if (resume.observationSummary) state.observationSummary = resume.observationSummary;
    if (typeof resume.evidenceCursor === 'number') state.evidenceCursor = resume.evidenceCursor;
  }
  ctx.thinkingBlock = thinking.promptBlock(state);
  const systemPrompt = nativeSystemPrompt(ctx);
  const messages = Array.isArray(resume?.messages) && resume.messages.length
    ? [...resume.messages]
    : [
        { role: 'system', content: systemPrompt },
        ...scopeHistory(state.history, state.input, state.workingMemory)
          .filter((message) => message && ['user', 'assistant'].includes(message.role) && String(message.content || '').trim())
          .slice(-12)
          .map((message) => ({ role: message.role, content: String(message.content) })),
        { role: 'user', content: state.input },
      ];
  state.thinkingDirty = false;
  cache.warm({ ctx, systemPrompt, toolsDescription: tools.describe(ctx.tools, ctx), contextFiles: loadContextFiles(project ? projects.primary(project) : ROOT) });

  if (ctx.onEvent) ctx.onEvent({ type: 'start', input: state.input, maxSteps, native: true });

  const startStep = resume ? Math.max(1, Number(resume.step) + 1) : 1;
  if (resume) maxSteps = Math.max(maxSteps, startStep + Math.max(4, maxSteps - startStep + 1));
  agentLoop: for (let step = startStep; ; step++) {
    if (step > maxSteps) {
      const next = extendBudget(state, ctx, maxSteps);
      if (next <= maxSteps) break;
      maxSteps = next;
    }
    for (const message of takeSteeringMessages(ctx)) messages.push(message);
    const autoFinal = await maybeAutoFinalize(state, ctx, step);
    if (autoFinal) return autoFinal;
    try {
      const condenser = require('./condenser');
      if (condenser.shouldCondense(messages, ctx)) {
        const hooks = require('./hooks');
        const before = condenser.totalChars(messages);
        const recent = messages.slice(-4).map((message) => ({
          role: message.role,
          content: String(message.content || '').slice(0, 500),
        }));
        const preCompact = await hooks.preCompact({ messages: recent, chars: before }, ctx);
        if (preCompact.block) throw new Error(`Context condensation blocked by hook: ${preCompact.reason || 'no reason'}`);
        const condensed = await condenser.condense(messages, { ...ctx, state });
        if (condensed.changed) {
          messages.splice(0, messages.length, ...condensed.messages);
          state.condensed = true;
          state.condensationFailures = 0;
          hooks.postCompact({
            beforeChars: before,
            afterChars: condensed.afterChars,
            dropped: condensed.dropped,
            source: condensed.source,
          }, ctx);
        } else {
          state.condensationFailures = (state.condensationFailures || 0) + 1;
        }
      }
      if ((state.condensationFailures || 0) >= 2) {
        const reason = `context condensation failed ${state.condensationFailures}x; context is still too large.`;
        if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'context', message: reason, step });
        if (recover(state, ctx, step, { reason, kind: 'context', messages })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        return finishBlocked(state, ctx, reason);
      }
    } catch (err) {
      state.condensationFailures = (state.condensationFailures || 0) + 1;
      if (ctx.onEvent) ctx.onEvent({ type: 'condensation', ok: false, error: redactSecrets(err.message) });
      if (state.condensationFailures >= 2) {
        const reason = `context condensation failed ${state.condensationFailures}x: ${redactSecrets(err.message)}`;
        if (recover(state, ctx, step, { reason, kind: 'context', messages })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        return finishBlocked(state, ctx, reason);
      }
    }
    persistCheckpoint(state, ctx, step - 1, messages);
    if (ctx.isCancelled && ctx.isCancelled()) {
      return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
    }
    if (ctx.budget && typeof ctx.budget.step === 'function') ctx.budget.step();
    const budgetStop = budgetReason(ctx);
    if (budgetStop) return finishBlocked(state, ctx, budgetStop);

    if (state.observations.length) {
      state.workingMemory = workingMemory.mergeObservations(state.workingMemory, state.observations);
    }
    const sync = thinking.sync(state, ctx);
    if (sync.boundary) {
      thinking.compactObservations(state, ctx);
      if (ctx.boundaryCompaction !== false) {
        try {
          const condenser = require('./condenser');
          const compacted = await condenser.compactAtBoundary(messages, {
            ...ctx,
            state,
            taskFrame: state.taskFrame,
            thinkingBlock: thinking.promptBlock(state),
          });
          if (compacted.changed) {
            messages.splice(0, messages.length, ...compacted.messages);
            if (ctx.onEvent) ctx.onEvent({ type: 'condensation', boundary: true, dropped: compacted.dropped, beforeChars: compacted.beforeChars, afterChars: compacted.afterChars });
          }
        } catch (err) {
          if (ctx.onEvent) ctx.onEvent({ type: 'condensation', boundary: true, ok: false, error: redactSecrets(err.message) });
        }
      }
    }
    const reflection = thinking.maybeReflect(state, ctx, step, state.lastFailure ? 'failure' : '');
    if (reflection) {
      state.observations.push({ step, tool: 'reflection', args: {}, result: reflection });
      messages.push({ role: 'system', content: reflection });
      if (ctx.onEvent) ctx.onEvent({ type: 'reflection', text: reflection, step });
    }
    if (state.thinkingDirty) {
      messages.push({ role: 'system', content: thinking.promptBlock(state) });
      state.thinkingDirty = false;
    }
    ctx = { ...ctx, thinkingBlock: thinking.promptBlock(state) };
    const thinkingText = liveThinkingText(state, step);
    if (ctx.onEvent) ctx.onEvent({ type: 'thinking', text: thinkingText, step, done: false, live: true, kind: 'status' });
    const nativeTools = tools.nativeSchemas(ctx.tools, ctx).filter((schema) => {
      const toolName = schema && schema.function ? schema.function.name : '';
      return !(Number((ctx.state || {}).researchCalls || 0) > RESEARCH_CAP && RESEARCH_TOOLS.has(toolName));
    });
    const canStream = Boolean(
      ctx.stream &&
      typeof ctx.onToken === 'function' &&
      typeof provider.chatStream === 'function'
    );
    let response;
    let modelError = null;
    let streamedThisStep = false;
    let reasoningLive = '';
    let reasoningEmitAt = 0;
    const emitLiveReasoning = (delta) => {
      reasoningLive += delta;
      const now = Date.now();
      if (now - reasoningEmitAt < 90) return;
      reasoningEmitAt = now;
      if (ctx.onEvent) ctx.onEvent({ type: 'thinking', text: reasoningLive, step, done: false, live: true, kind: 'reasoning' });
    };
    const resetStream = () => {
      reasoningLive = '';
      reasoningEmitAt = 0;
      if (!streamedThisStep) return;
      streamedThisStep = false;
      if (ctx.onEvent) ctx.onEvent({ type: 'assistant_reset', step });
    };
    try {
      const requestOptions = {
        tools: nativeTools,
        toolChoice: ctx.planOnly ? 'none' : (state.forceToolName ? { type: 'function', function: { name: state.forceToolName } } : (state.forceTool ? 'required' : 'auto')),
        maxTokens: nativeMaxTokens(ctx),
        temperature: 0.2,
        model: ctx.model,
        fast: Boolean(ctx.fast),
        onReasoning: emitLiveReasoning,
      };
      if (ctx.audit) {
        ctx.audit({
          type: 'model_request',
          step,
          model: ctx.model || '',
          prompt: trimNativeMessages(messages, undefined, ctx).slice(-8),
          toolCount: nativeTools.length,
        });
      }
      response = await modelWait(ctx, step, () => canStream
        ? provider.chatStream(trimNativeMessages(messages, undefined, ctx), requestOptions, (delta) => {
            streamedThisStep = true;
            try {
              ctx.onToken(delta);
            } catch {}
          }, resetStream)
        : provider.chat(trimNativeMessages(messages, undefined, ctx), requestOptions));
    } catch (err) {
      if (ctx.isCancelled && ctx.isCancelled()) {
        resetStream();
        return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
      }
      if (err.code === 'NATIVE_UNSUPPORTED') throw err;
      resetStream();
      modelError = err;
    }
    if (!response) {
      const reason = `Model error: ${redactSecrets(modelError?.message || 'no response')}`;
      if (isProviderTimeout(reason)) state.providerTimeouts = (state.providerTimeouts || 0) + 1;
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: reason, step });
      const timeoutBlock = providerTimeoutBlock(state, ctx);
      if (timeoutBlock) return timeoutBlock;
      if (!isTerminalModelError(reason) && recover(state, ctx, step, { reason, kind: 'model', messages })) {
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      return finishBlocked(state, ctx, reason);
    }

    state.providerTimeouts = 0;
    if (ctx.audit && response) {
      ctx.audit({
        type: 'model_response',
        step,
        model: response.model || ctx.model || '',
        content: response.content || '',
        reasoning: reasoningText(response),
        tool_calls: Array.isArray(response.tool_calls) ? response.tool_calls : [],
      });
    }
    const reasoning = reasoningText(response);
    if (reasoning && ctx.onEvent) ctx.onEvent({ type: 'thinking', text: reasoning, step, done: false });

    if (response.finish_reason === 'length') {
      state.outputTruncations = (state.outputTruncations || 0) + 1;
      const note = 'The model response hit the output token limit and may be incomplete. Do not send a partial tool call. For large files, write a smaller complete file first, then use append_file for the next chunk. Keep each tool call complete and valid.';
      messages.push({ role: 'user', content: note });
      state.observations.push({ step, tool: 'protocol', args: {}, result: note, ok: false });
      state.lastFailure = { tool: 'protocol', args: {}, result: note, step };
      state.mustAct = true;
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'truncated', message: note, step });
      if (state.outputTruncations >= 3 && recover(state, ctx, step, { reason: note, kind: 'model', messages })) {
        state.outputTruncations = 0;
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      continue agentLoop;
    }

    const calls = Array.isArray(response.tool_calls) ? response.tool_calls.filter((call) => call?.function?.name) : [];
    const content = String(response.content || '').trim();
    if (calls.length && content && !reasoning && ctx.onEvent) {
      ctx.onEvent({ type: 'thinking', text: cap(content, 4000), step, done: false });
    }
    if (!calls.length && !content) {
      const reason = 'The model produced no answer or tool call.';
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: reason, step });
      if (recover(state, ctx, step, { reason, kind: 'model', messages })) {
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      return finishBlocked(state, ctx, reason);
    }
    if (!calls.length) {
      const gate = await completionGate(state, ctx, step, content);
      if (!gate.ok) {
        resetStream();
        recordGate(state, ctx, step, gate);
        messages.push({ role: 'user', content: gate.message });
        state.noToolResponses = (state.noToolResponses || 0) + 1;
        if (state.noToolResponses >= 2) {
          const intentGate = require('./tool_intent_gate');
          const stage = intentGate.is3DModelRequest(state) ? intentGate.stageOf(state) : '';
          state.forceToolName = stage === 'reference' ? 'model_reference' : stage ? 'sculta_model' : '';
          state.forceTool = true;
          state.mustAct = true;
          const note = state.forceToolName
            ? `NO TOOL CALL: the answer was rejected. Call ${state.forceToolName} now with the required arguments; do not explain or search again.`
            : 'NO TOOL CALL: the answer was rejected. Call one concrete tool now; do not explain or repeat the same reasoning.';
          messages.push({ role: 'user', content: note });
          state.observations.push({ step, tool: 'protocol', args: {}, result: note, ok: false });
          if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'force_action', message: note, step });
        }
        if (state.noToolResponses >= 5) return finishBlocked(state, ctx, 'The model did not call a tool after repeated rejections.');
        const stuckAfterGate = recoverIfStuck(state, ctx, step, messages);
        if (stuckAfterGate.stuck) {
          if (!stuckAfterGate.recovered) return finishBlocked(state, ctx, stuckAfterGate.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        continue;
      }
      state.noToolResponses = 0;
      state.forceTool = false;
      state.forceToolName = '';
      const result = await finalAnswer(state, ctx, content, { skipToken: streamedThisStep });
      if (result) return result;
      resetStream();
      messages.push({ role: 'user', content: state.finalFeedback || `Judge rejected the final answer. Fix this before finalizing:\n${state.judgeFeedback || 'Insufficient evidence.'}` });
      const stuckAfterFinal = recoverIfStuck(state, ctx, step, messages);
      if (stuckAfterFinal.stuck) {
        if (!stuckAfterFinal.recovered) return finishBlocked(state, ctx, stuckAfterFinal.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      continue;
    }

    // A tool call means the streamed text was only preamble; clear it so the
    // final answer does not concatenate with narration from earlier steps.
    resetStream();
    state.noToolResponses = 0;
    state.forceTool = false;
    state.forceToolName = '';

    const ollamaNative = provider.currentProvider() === 'ollama';
    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: calls.map((call) => ({
        id: call.id || `call-${step}-${Math.random().toString(36).slice(2, 7)}`,
        type: 'function',
        function: {
          name: call.function.name,
          arguments: ollamaNative
            ? tools.normalizeToolArgs(call.function.name, parseToolArguments(call.function.arguments))
            : JSON.stringify(tools.normalizeToolArgs(call.function.name, parseToolArguments(call.function.arguments))),
        },
      })),
    });

    const nativeCalls = messages.at(-1).tool_calls;
    const finishCalls = nativeCalls.filter((call) => call.function?.name === 'finish');
    const finishCall = finishCalls[0];
    if (finishCall && nativeCalls.length === 1) {
      const args = parseToolArguments(finishCall.function.arguments);
      const message = String(args.message || args.answer || args.summary || '').trim();
      const toolId = finishCall.id || `call-finish-${step}`;
      if (!message) {
        const note = 'finish requires a non-empty message with the result, verification, and next steps.';
        messages.push({ role: 'tool', tool_call_id: toolId, name: 'finish', tool_name: 'finish', content: note });
        state.observations.push({ step, tool: 'protocol', args: {}, result: note, ok: false });
        state.lastFailure = { tool: 'protocol', args: {}, result: note, step };
        state.mustAct = true;
        const stuckAfterEmptyFinish = recoverIfStuck(state, ctx, step, messages);
        if (stuckAfterEmptyFinish.stuck) {
          if (!stuckAfterEmptyFinish.recovered) return finishBlocked(state, ctx, stuckAfterEmptyFinish.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        continue;
      }
      const gate = await completionGate(state, ctx, step, message);
      if (!gate.ok) {
        messages.push({ role: 'tool', tool_call_id: toolId, name: 'finish', tool_name: 'finish', content: gate.message });
        recordGate(state, ctx, step, gate);
        persistCheckpoint(state, ctx, step, messages);
        const stuckAfterFinish = recoverIfStuck(state, ctx, step, messages);
        if (stuckAfterFinish.stuck) {
          if (!stuckAfterFinish.recovered) return finishBlocked(state, ctx, stuckAfterFinish.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        continue;
      }
      const result = await finalAnswer(state, ctx, message, { skipToken: false });
      if (result) return result;
      messages.push({
        role: 'tool',
        tool_call_id: toolId,
        name: 'finish',
        tool_name: 'finish',
        content: state.finalFeedback || 'The final answer was rejected by verification. Fix the evidence or verification, then call finish again.',
      });
      const stuckAfterFinishAnswer = recoverIfStuck(state, ctx, step, messages);
      if (stuckAfterFinishAnswer.stuck) {
        if (!stuckAfterFinishAnswer.recovered) return finishBlocked(state, ctx, stuckAfterFinishAnswer.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      continue;
    }
    if (finishCalls.length && nativeCalls.length > 1) {
      for (const call of finishCalls) {
        const toolId = call.id || `call-finish-${step}`;
        const message = 'finish must be called alone. The other tool calls in this response are handled separately; inspect their results, then call finish again with the final answer.';
        messages.push({ role: 'tool', tool_call_id: toolId, name: 'finish', tool_name: 'finish', content: message });
        state.observations.push({ step, tool: 'finish', args: {}, result: message, ok: false });
        state.steps.push({ role: 'finish', status: 'blocked', ok: false, summary: message });
        state.lastFailure = { tool: 'finish', args: {}, result: message, step };
        state.mustAct = true;
        if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'invalid_arguments', message, tool: 'finish', step });
      }
    }
    const runnableCalls = [];
    for (const call of nativeCalls.filter((item) => item.function?.name !== 'finish')) {
      const checked = toolCallArgs.parseAndValidate(call.function.arguments, call.function.name, tools);
      if (checked.ok) {
        runnableCalls.push(call);
        continue;
      }
      const toolId = call.id || `call-invalid-${step}-${runnableCalls.length}`;
      const message = toolCallArgs.repairMessage(call.function.name, checked.error);
      messages.push({ role: 'tool', tool_call_id: toolId, name: call.function.name, tool_name: call.function.name, content: message });
      state.steps.push({ role: call.function.name, status: 'failed', ok: false, summary: checked.error });
      state.observations.push({ step, tool: call.function.name, args: {}, result: message, ok: false });
      state.lastFailure = { tool: call.function.name, args: {}, result: message, step };
      state.mustAct = true;
      if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'invalid_arguments', message, tool: call.function.name, step });
    }
    if (!runnableCalls.length) {
      const stuckState = recoverIfStuck(state, ctx, step, messages);
      if (stuckState.stuck) {
        if (!stuckState.recovered) return finishBlocked(state, ctx, stuckState.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      continue;
    }
    const readOnlyParallel = runnableCalls.length > 1 && runnableCalls.every((call) => {
      const spec = tools.get(call.function.name);
      return spec && spec.risk === 'read' && !spec.approval && tools.isAllowed(spec, ctx);
    });
    const parallelReady = readOnlyParallel || canParallelWrites(runnableCalls, ctx);
    if (parallelReady) {
      const prepared = [];
      let blockedHardStop = null;
      for (const call of runnableCalls) {
        const spec = tools.get(call.function.name);
        const args = parseToolArguments(call.function.arguments);
        if (blockedHardStop) {
          messages.push({ role: 'tool', tool_call_id: call.id, name: spec.name, tool_name: spec.name, content: 'Not executed because the agent switched to another approach.' });
          continue;
        }
        const repeat = guardrails.checkRepeat(state.guard, spec.name, repeatArgs(spec.name, args, state));
        if (repeat.steer && !allowFreshRead(state, spec.name, args, repeat)) {
          const previous = guardrails.previous(state.guard, spec.name, args);
          const previousSucceeded = previous != null && !/^(ERROR|DITOLAK):/i.test(String(previous));
          const body = previousSucceeded
            ? `${repeat.message}\nPREVIOUS RESULT (success, not re-run):\n${cap(previous, 2500)}`
            : `${repeat.message}\n${cap(previous || '(unavailable)', 2500)}`;
          messages.push({ role: 'tool', tool_call_id: call.id, name: spec.name, tool_name: spec.name, content: body });
          if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: repeat.hardStop ? 'hard_stop' : 'repeat', message: repeat.message, tool: spec.name, step });
          state.steps.push({ role: spec.name, status: previousSucceeded ? 'done' : 'blocked', ok: previousSucceeded, summary: cap(previousSucceeded ? 'Using the previous successful result.' : repeat.message, 160) });
          if (previousSucceeded) state.lastFailure = null;
          if (repeat.hardStop) {
            blockedHardStop = { reason: repeat.message, tool: spec.name, args };
            continue;
          }
          continue;
        }
        prepared.push({ call, spec, args, startedAt: Date.now() });
      }
      if (blockedHardStop) {
        for (const item of prepared) {
          messages.push({ role: 'tool', tool_call_id: item.call.id, name: item.spec.name, tool_name: item.spec.name, content: 'Not executed because the agent switched to another approach.' });
        }
        if (recover(state, ctx, step, { ...blockedHardStop, kind: 'repeat', messages })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        return finishBlocked(state, ctx, blockedHardStop.reason);
      }
      const approved = [];
      for (const item of prepared) {
        if (!readOnlyParallel && item.spec.approval) {
          const permission = await approve(item.spec, item.args, ctx);
          if (!permission.approved) {
            const reason = permission.reason || 'Ditolak user.';
            messages.push({ role: 'tool', tool_call_id: item.call.id, name: item.spec.name, tool_name: item.spec.name, content: `rejected: ${reason}` });
            state.steps.push({ role: item.spec.name, status: 'failed', ok: false, summary: reason });
            state.observations.push({ step, tool: item.spec.name, args: item.args, result: `rejected: ${reason}`, ok: false });
            continue;
          }
        }
        approved.push(item);
        if (ctx.budget && typeof ctx.budget.tool === 'function') ctx.budget.tool(item.spec.name);
        if (ctx.onEvent) ctx.onEvent({ type: 'tool_start', id: item.call.id, tool: item.spec.name, args: item.args, risk: item.spec.risk, step });
      }
      prepared.length = 0;
      prepared.push(...approved);
      const executed = await Promise.all(prepared.map(async (item) => {
        try {
          const result = await executeWithTimeout(item.spec.name, item.args, toolContext(ctx, state, item.call.id, item.spec.name, step));
          return { ...item, ok: true, result, durationMs: Date.now() - item.startedAt };
        } catch (err) {
          return { ...item, ok: false, result: `error: ${redactSecrets(err.message)}`, durationMs: Date.now() - item.startedAt };
        }
      }));
      let hardStop = null;
      for (const item of executed) {
        const signature = `${item.spec.name}:${JSON.stringify(item.args)}`;
        if (ctx.budget && typeof ctx.budget.add === 'function') ctx.budget.add(item.result);
        state.callResults.set(signature, item.result);
        const failure = guardrails.recordResult(state.guard, item.spec.name, repeatArgs(item.spec.name, item.args, state), item.ok, item.result);
        const recovery = item.ok ? '' : `\n\n${failureRecoveryHint(item.spec.name, item.result)}`;
        state.steps.push({ role: item.spec.name, status: item.ok ? 'done' : 'failed', ok: item.ok, summary: cap(item.result, 160), durationMs: item.durationMs });
        state.observations.push({ step, tool: item.spec.name, args: item.args, result: `${cap(item.result, 5000)}${recovery}`, ok: item.ok });
        messages.push({ role: 'tool', tool_call_id: item.call.id, name: item.spec.name, tool_name: item.spec.name, content: `${cap(item.result, 10000)}${recovery}` });
        if (item.ok) {
          state.lastFailure = null;
          if (!NON_PROGRESS_TOOLS.has(item.spec.name)) {
            state.mustAct = false;
            if (RECOVERY_PROGRESS_TOOLS.has(item.spec.name)) resetRecovery(state);
          }
        } else {
          state.lastFailure = { tool: item.spec.name, args: item.args, result: cap(item.result, 900), step };
          state.mustAct = true;
        }
        if (ctx.onEvent) {
          ctx.onEvent({ type: 'tool_result', id: item.call.id, tool: item.spec.name, ok: item.ok, result: item.result, args: item.args, durationMs: item.durationMs, step });
          if (failure.hardStop) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: failure.message, tool: item.spec.name, step });
        }
        if (failure.hardStop) hardStop = { reason: failure.message, tool: item.spec.name, args: item.args };
      }
      for (const item of executed) {
        if (item.ok) await recordMutation(state, ctx, item.spec.name, item.args, item.result, messages);
      }
      injectPathTriggeredSkills(state, ctx, messages);
      mergeDiscovered(state, ctx);
      persistCheckpoint(state, ctx, step, messages);
      if (hardStop) {
        if (recover(state, ctx, step, { ...hardStop, kind: 'failure', messages })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        return finishBlocked(state, ctx, hardStop.reason);
      }
      const stuckState = recoverIfStuck(state, ctx, step, messages);
      if (stuckState.stuck) {
        if (!stuckState.recovered) return finishBlocked(state, ctx, stuckState.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
      continue;
    }

    for (const call of runnableCalls) {
      const spec = tools.get(call.function.name);
      const args = parseToolArguments(call.function.arguments);
      const toolId = call.id;
      const signature = `${call.function.name}:${JSON.stringify(args)}`;

      if (!spec) {
        const message = `tool "${call.function.name}" does not exist.`;
        messages.push({ role: 'tool', tool_call_id: toolId, name: call.function.name, tool_name: call.function.name, content: message });
        state.observations.push({ step, tool: call.function.name, args, result: message, ok: false });
        state.steps.push({ role: call.function.name, status: 'failed', ok: false, summary: message });
        state.lastFailure = { tool: call.function.name, args, result: message, step };
        state.mustAct = true;
        const stuckAfterUnknown = recoverIfStuck(state, ctx, step, messages);
        if (stuckAfterUnknown.stuck) {
          if (!stuckAfterUnknown.recovered) return finishBlocked(state, ctx, stuckAfterUnknown.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        continue;
      }
      if (!tools.isAllowed(spec, ctx)) {
        const message = `tool ${spec.name} is not allowed in this session/toolset.`;
        messages.push({ role: 'tool', tool_call_id: toolId, name: spec.name, tool_name: spec.name, content: message });
        state.observations.push({ step, tool: spec.name, args, result: message, ok: false });
        state.steps.push({ role: spec.name, status: 'failed', ok: false, summary: message });
        state.lastFailure = { tool: spec.name, args, result: message, step };
        state.mustAct = true;
        const stuckAfterBlocked = recoverIfStuck(state, ctx, step, messages);
        if (stuckAfterBlocked.stuck) {
          if (!stuckAfterBlocked.recovered) return finishBlocked(state, ctx, stuckAfterBlocked.stuck.reason);
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        continue;
      }
      const repeat = guardrails.checkRepeat(state.guard, spec.name, repeatArgs(spec.name, args, state));
      if (repeat.steer && !allowFreshRead(state, spec.name, args, repeat)) {
        const previous = guardrails.previous(state.guard, spec.name, args);
        const previousSucceeded = previous != null && !/^(ERROR|DITOLAK):/i.test(String(previous));
        const body = previousSucceeded
          ? `${repeat.message}\nPREVIOUS RESULT (success, not re-run):\n${cap(previous, 2500)}`
          : `${repeat.message}\n${cap(previous || '(unavailable)', 2500)}`;
        messages.push({ role: 'tool', tool_call_id: toolId, name: spec.name, tool_name: spec.name, content: body });
        if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: repeat.hardStop ? 'hard_stop' : 'repeat', message: repeat.message, tool: spec.name, step });
        state.steps.push({ role: spec.name, status: previousSucceeded ? 'done' : 'blocked', ok: previousSucceeded, summary: cap(previousSucceeded ? 'Using the previous successful result.' : repeat.message, 160) });
        if (previousSucceeded) state.lastFailure = null;
        if (repeat.hardStop) {
          if (recover(state, ctx, step, { reason: repeat.message, kind: 'repeat', tool: spec.name, args, messages })) {
            maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
            continue agentLoop;
          }
          return finishBlocked(state, ctx, repeat.message);
        }
        continue;
      }

      if (ctx.onEvent) ctx.onEvent({ type: 'tool_start', id: toolId, tool: spec.name, args, risk: spec.risk, step });
      if (ctx.budget && typeof ctx.budget.tool === 'function') ctx.budget.tool(spec.name);
      const permission = await approve(spec, args, ctx);
      if (!permission.approved) {
        const reason = permission.reason || 'Ditolak user.';
        state.steps.push({ role: spec.name, status: 'failed', ok: false, summary: reason });
        state.observations.push({ step, tool: spec.name, args, result: `rejected: ${reason}` });
        messages.push({ role: 'tool', tool_call_id: toolId, name: spec.name, tool_name: spec.name, content: `rejected: ${reason}` });
        if (ctx.onEvent) ctx.onEvent({ type: 'tool_result', id: toolId, tool: spec.name, ok: false, result: reason, args, step });
        continue;
      }

      const toolStarted = Date.now();
      let result;
      let ok = true;
      try {
        result = await executeWithTimeout(spec.name, args, toolContext(ctx, state, toolId, spec.name, step));
      } catch (err) {
        ok = false;
        result = `error: ${redactSecrets(err.message)}`;
      }
      const durationMs = Date.now() - toolStarted;
      if (ctx.budget && typeof ctx.budget.add === 'function') ctx.budget.add(result);
      state.callResults.set(signature, result);
      const failure = guardrails.recordResult(state.guard, spec.name, repeatArgs(spec.name, args, state), ok, result);
      const recovery = ok ? '' : `\n\n${failureRecoveryHint(spec.name, result)}`;
      state.steps.push({ role: spec.name, status: ok ? 'done' : 'failed', ok, summary: cap(result, 160), durationMs });
      state.observations.push({ step, tool: spec.name, args, result: `${cap(result, 5000)}${recovery}`, ok });
      messages.push({ role: 'tool', tool_call_id: toolId, name: spec.name, tool_name: spec.name, content: `${cap(result, 10000)}${recovery}` });
      if (ok) await recordMutation(state, ctx, spec.name, args, result, messages);
      mergeDiscovered(state, ctx);
      if (ok) {
        state.lastFailure = null;
        if (!NON_PROGRESS_TOOLS.has(spec.name)) {
          state.mustAct = false;
          if (RECOVERY_PROGRESS_TOOLS.has(spec.name)) resetRecovery(state);
        }
      } else {
        state.lastFailure = { tool: spec.name, args, result: cap(result, 900), step };
        state.mustAct = true;
      }
      if (ctx.onEvent) ctx.onEvent({ type: 'tool_result', id: toolId, tool: spec.name, ok, result, args, durationMs, step });
      persistCheckpoint(state, ctx, step, messages);
      if (failure.hardStop) {
        if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: failure.message, tool: spec.name, step });
        if (recover(state, ctx, step, { reason: failure.message, kind: 'failure', tool: spec.name, args, messages })) {
          maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
          continue agentLoop;
        }
        return finishBlocked(state, ctx, failure.message);
      }
      const stuckState = recoverIfStuck(state, ctx, step, messages);
      if (stuckState.stuck) {
        if (!stuckState.recovered) return finishBlocked(state, ctx, stuckState.stuck.reason);
        maxSteps = ensureRecoveryBudget(state, ctx, step, maxSteps);
        continue agentLoop;
      }
    }

    if (ctx.isCancelled && ctx.isCancelled()) {
      return { success: false, error: 'Dibatalkan.', steps: state.steps, output: null, cancelled: true };
    }
  }

  thinking.sync(state, ctx);
  const budgetGate = await completionGate(state, ctx, maxSteps);
  if (!budgetGate.ok) {
    recordGate(state, ctx, maxSteps, budgetGate);
    return finishBlocked(state, ctx, `${budgetGate.message} (limit ${maxSteps} steps)`);
  }

  try {
    const finalMessages = trimNativeMessages([
      ...messages,
      { role: 'user', content: 'Write a final answer for the user based on the results above. Do not call tools again.' },
    ], undefined, ctx);
    const finalOptions = { maxTokens: 4096, temperature: 0.2, model: ctx.model, fast: Boolean(ctx.fast) };
    let streamedFinal = false;
    const resetFinal = () => {
      if (!streamedFinal) return;
      streamedFinal = false;
      if (ctx.onEvent) ctx.onEvent({ type: 'assistant_reset', step: maxSteps });
    };
    const final = (ctx.stream && typeof ctx.onToken === 'function' && typeof provider.chatStream === 'function')
      ? await provider.chatStream(finalMessages, finalOptions, (delta) => {
          streamedFinal = true;
          try {
            ctx.onToken(delta);
          } catch {}
        }, resetFinal)
      : await provider.chat(finalMessages, finalOptions);
    const reasoning = reasoningText(final);
    if (reasoning && ctx.onEvent) ctx.onEvent({ type: 'thinking', text: reasoning, step: maxSteps, done: true });
    const answer = String(final.content || '').trim();
    if (looksLikeThinking(answer)) {
      resetFinal();
      return finishBlocked(state, ctx, 'the model returned its thinking instead of an answer');
    }
    if (answer) {
      const result = await finalAnswer(state, ctx, answer, { skipToken: streamedFinal, allowRefine: false });
      if (result) return result;
      resetFinal();
      return finishBlocked(state, ctx, `verification rejected the final answer: ${state.finalFeedback || state.judgeFeedback || 'insufficient evidence'}`);
    }
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: `model final error: ${redactSecrets(err.message)}`, step: maxSteps });
  }

  return finishBlocked(state, ctx, `the ${maxSteps}-step limit was reached without a valid final answer.`);
}

const TASK_WORDS = /\b(buat|buatkan|tulis|tuliskan|perbaiki|fix|debug|error|bug|test|tes|repo|project|proyek|file|folder|kode|script|install|pasang|jalankan|audit|analisa|analisis|cari|cari tahu|research|riset|deploy|commit|push|review|refactor|optimize|desain|ui|todo|verifikasi|verify|npm|git|python|node|api|database|supabase|telegram|selesaikan|kerjakan|lakukan|lanjut|lanjutkan|teruskan|langkah|baca|lihat|cek|periksa|buka|simpan|hapus|ubah|ganti|eksekusi|download|upload|kirim|ambil)\b/i;

function isSimpleChat(input, ctx = {}) {
  if (ctx.planOnly || ctx.goal || ctx.verifyCommand) return false;
  if (Array.isArray(ctx.contextRefs) && ctx.contextRefs.length) return false;
  if (ctx.autoContext) return false;
  if (ctx.forceIntent && ctx.forceIntent !== 'chat') return false;
  if (ctx.forceIntent === 'chat') return true;
  const text = String(input || '').trim().toLowerCase();
  if (!text || text.length > 140) return false;
  try {
    if (require('./web_quality').isWebTask(text)) return false;
  } catch {}
  if (/^(bisa apa|kamu bisa apa|bisa bantu apa|apa yang bisa)\b/.test(text)) return true;
  if (isFollowUpText(text) && historyHasAction(ctx.history, ctx.workingMemory)) return false;
  if (isFollowUpText(text) && ctx.workingMemory?.goal) return false;
  if (TASK_WORDS.test(text)) return false;
  if (/^(halo|hai|hi|hello|hey|pagi|siang|malam|selamat|assalam|salam|apa kabar|kabar|thanks|makasih|terima kasih|oke|ok|siap|siapa kamu|kamu siapa|bisa apa|kamu bisa apa|lagi apa)\b/i.test(text)) return true;
  return text.split(/\s+/).filter(Boolean).length <= 8;
}

async function runSimpleChat(input, ctx = {}) {
  ctx = audit.attach(ctx);
  try {
    const live = require('./self_model').answer(input, { workspace: ctx.workspace });
    if (live) {
      if (ctx.onEvent) ctx.onEvent({ type: 'self_model', source: 'runtime', chars: live.length });
      return { success: true, output: live, steps: [], observations: [], selfModel: true };
    }
  } catch {}
  const startedAt = Date.now();
  const state = {
    input: String(input || '').trim(),
    history: Array.isArray(ctx.history) ? ctx.history : [],
    observations: [],
    todos: [],
    steps: [],
    savedFiles: [],
    loadedSkills: new Set(),
    guard: null,
    autoSkills: Boolean(ctx.autoSkills),
    workingMemory: initialWorkingMemory(String(input || '').trim(), ctx),
    turnId: ctx.turnId || ('turn-' + Date.now().toString(36)),
    startedAt,
  };
  const systemPrompt = buildSystemPrompt({
    role: 'agent',
    compact: compactBasePrompt(ctx),
    tone: ctx.tone || 'santai',
    mode: 'chat',
    memoryRelevant: ctx.memoryRelevant || [],
    extra: [
      'Ini percakapan biasa, bukan task agent.',
      'Answer the user directly, warmly and concisely.',
      'Do NOT call tools, do NOT create todos, do NOT audit the project, and do NOT mention the JSON protocol.',
      'If the user is only greeting you, return the greeting and offer help. Do not do work that was not requested.',
      selfModelPrompt(ctx, true, state.input),
      workingMemoryText(state, ctx),
      ctx.autonomicReflections || '',
      ctx.ambientContext || '',
    ].filter(Boolean).join('\n'),
  });
  if (ctx.onEvent) ctx.onEvent({ type: 'start', input: state.input, maxSteps: 1, direct: true });
  const prompt = `Normal conversation. answer directly without tools, todos, or a project audit.\n\nHISTORY:\n${historyText(scopeHistory(state.history, state.input, state.workingMemory))}\n\nUSER:\n${state.input}\n\nANSWER:`;
  let raw;
  let streamed = false;
  const resetStream = () => {
    if (!streamed) return;
    streamed = false;
    if (ctx.onEvent) ctx.onEvent({ type: 'assistant_reset', step: 1 });
  };
  try {
    const customModel = typeof ctx.callModel === 'function';
    if (!customModel && typeof provider.chat === 'function' && provider.supportsNativeTools()) {
      const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ];
      const options = { model: ctx.model, maxTokens: 900, temperature: 0.2, fast: Boolean(ctx.fast) };
      if (ctx.stream && typeof ctx.onToken === 'function' && typeof provider.chatStream === 'function') {
        const response = await provider.chatStream(messages, options, (delta) => {
          streamed = true;
          try {
            ctx.onToken(delta);
          } catch {}
        }, resetStream);
        raw = response.content || '';
      } else {
        const response = await provider.chat(messages, options);
        raw = response.content || '';
      }
    } else {
      raw = await callModel(prompt, systemPrompt, ctx, 900);
    }
  } catch (err) {
    resetStream();
    const reason = `Model error: ${redactSecrets(err.message)}`;
    if (ctx.onEvent) ctx.onEvent({ type: 'guardrail', kind: 'hard_stop', message: reason, step: 1 });
    return { success: false, error: reason, steps: [], output: null };
  }
  const decision = normalizeDecision(raw);
  const fallback = String(raw || '').trim();
  const answer = decision.action === 'final'
    ? decision.answer
    : (fallback.startsWith('{') ? 'Hello! How can I help?' : fallback);
  if (!answer) {
    resetStream();
    return { success: false, error: 'The model produced no answer.', steps: [], output: null };
  }
  if (decision.action !== 'final') resetStream();
  return finalAnswer(state, ctx, answer, { skipToken: streamed, allowRefine: false });
}

async function runCore(input, ctx = {}) {
  ctx = audit.attach(ctx);
  const rail = safetyRails.checkInput(input);
  if (!rail.allowed) {
    if (ctx.audit) ctx.audit({ type: 'safety_rail', rail: rail.rail, action: 'block', reason: rail.reason });
    return { success: false, error: rail.reason, output: null, steps: [], observations: [], blocked: true, retryable: false, rail: rail.rail };
  }
  try { require('./plugins').loadEnabled(); } catch {}
  const firewall = require('./intent_firewall');
  const intentContract = firewall.compile(input, ctx);
  firewall.begin(ctx.sessionId, intentContract);
  ctx = { ...ctx, intentContract };
  if (ctx.onEvent) ctx.onEvent({ type: 'intent_contract', id: intentContract.id, summary: firewall.summary(intentContract) });
  try {
    const baseline = await require('./behavior_diff').autoBaseline(ctx);
    if (baseline) ctx = { ...ctx, behaviorBaseline: baseline };
  } catch {}
  const hooks = require('./hooks');
  const pre = await hooks.preTurn(input, ctx);
  if (pre.block) {
    firewall.end(ctx.sessionId);
    return { success: false, error: pre.reason || 'Turn blocked by hook.', output: null, steps: [], observations: [] };
  }
  const result = await runInner(input, ctx);
  if (result && result.success && !result.blocked) clearTurnState(ctx);
  try { require('./causal_memory').observeTurn(input, result, ctx); } catch {}
  try { require('./attest').finalize(ctx, result || {}); } catch {}
  firewall.end(ctx.sessionId);
  hooks.postTurn(input, result, ctx);
  return result;
}

async function run(input, ctx = {}) {
  if (!ctx.workspace && !ctx.project) ctx = { ...ctx, workspace: process.cwd() };
  const autonomic = require('./autonomic/core');
  const autoCtx = autonomic.beginTurn(input, ctx);
  const hyper = require('./hyper_autonomy/core');
  const hyperCtx = hyper.beginTurn(input, autoCtx);
  const runtimeOS = require('./runtime_os');
  const started = runtimeOS.beginTurn(input, hyperCtx);
  const runtimeCtx = started.ctx;
  try {
    const result = await runCore(input, runtimeCtx);
    autonomic.finishTurn(input, result, runtimeCtx);
    hyper.finishTurn(input, result, runtimeCtx);
    return runtimeOS.finishTurn(input, result, runtimeCtx);
  } catch (error) {
    autonomic.failTurn(input, error, runtimeCtx);
    hyper.failTurn(input, error, runtimeCtx);
    runtimeOS.failTurn(input, error, runtimeCtx);
    throw error;
  }
}

async function runInner(input, ctx = {}) {
  ctx = audit.attach(ctx);
  const rail = safetyRails.checkInput(input);
  if (!rail.allowed) {
    if (ctx.audit) ctx.audit({ type: 'safety_rail', rail: rail.rail, action: 'block', reason: rail.reason });
    return { success: false, error: rail.reason, output: null, steps: [], observations: [], blocked: true, retryable: false, rail: rail.rail };
  }
  try {
    const live = require('./self_model').answer(input, { workspace: ctx.workspace });
    if (live) {
      if (ctx.onEvent) ctx.onEvent({ type: 'self_model', source: 'runtime', chars: live.length });
      return { success: true, output: live, steps: [], observations: [], selfModel: true };
    }
  } catch {}
  let preparedInput = input;
  let contextRefs = null;
  try {
    const refs = require('./context_refs');
    const expanded = await refs.expand(input, ctx);
    if (expanded.changed) {
      preparedInput = expanded.text;
      contextRefs = expanded;
      ctx = { ...ctx, contextRefs: expanded.refs, originalInput: input };
      if (ctx.onEvent) {
        ctx.onEvent({
          type: 'context_refs',
          refs: expanded.refs,
          warnings: expanded.warnings,
          chars: expanded.chars,
        });
      }
    }
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'context_refs', ok: false, error: redactSecrets(err.message) });
  }
  const autoContextText = workspaceState.isQuestionRequest(input) ? input : preparedInput;
  let newProjectRequest = false;
  try { newProjectRequest = workspaceState.isNewProjectRequest(autoContextText); } catch {}
  if (!contextRefs && !newProjectRequest) {
    try {
      const auto = await require('./auto_context').discoverAsync(autoContextText, {
        ...ctx,
        autoContextCompact: Boolean(ctx.fast || isSmallTask(autoContextText, ctx)),
      });
      if (auto.changed) {
        ctx = { ...ctx, autoContext: auto.text, autoContextFiles: auto.files };
        if (ctx.onEvent) ctx.onEvent({ type: 'auto_context', files: auto.files, chars: auto.chars });
      }
    } catch (err) {
      if (ctx.onEvent) ctx.onEvent({ type: 'auto_context', ok: false, error: redactSecrets(err.message) });
    }
  }
  try {
    const state = workspaceState.inspect({ workspace: ctx.workspace });
    const creationText = workspaceState.isQuestionRequest(input) ? input : preparedInput;
    const creationMode = workspaceState.creationMode(creationText, { ...ctx, workspaceState: state });
    const reusable = ctx.taskContract && ctx.taskContract.goal === String(creationText || '').trim()
      ? ctx.taskContract
      : null;
    const creationTarget = reusable?.target || (creationMode
      ? workspaceState.creationTarget(creationText, { ...ctx, workspaceState: state })
      : null);
    const contract = reusable || taskContract.create({
      input: creationText,
      ctx: { ...ctx, creationMode, creationTarget },
      workspaceState: state,
    });
    ctx = { ...ctx, workspaceState: state, creationMode, creationTarget, taskContract: contract };
    if (creationMode && creationTarget && ctx.intentContract) {
      const aligned = { ...ctx.intentContract, allowedPaths: [creationTarget] };
      ctx = { ...ctx, intentContract: aligned };
      require('./intent_firewall').begin(ctx.sessionId, aligned);
      if (ctx.onEvent) ctx.onEvent({ type: 'intent_contract', id: aligned.id, summary: require('./intent_firewall').summary(aligned) });
    }
    if (ctx.onEvent) ctx.onEvent({ type: 'workspace_state', ...state, creationMode, creationTarget });
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'workspace_state', ok: false, error: redactSecrets(err.message) });
  }
  try {
    const previousMemory = ctx.workingMemory || workingMemory.load(ctx.workspace);
    const scopedMemory = workingMemory.derive(ctx.sessionMessages || ctx.history || [], preparedInput, previousMemory);
    const frame = require('./task_frame').analyze(preparedInput, {
      ...ctx,
      workingMemory: scopedMemory,
      questionInput: input,
    });
    ctx = { ...ctx, workingMemory: scopedMemory, taskFrame: frame };
    if (ctx.onEvent) ctx.onEvent({ type: 'task_frame', frame });
  } catch (err) {
    if (ctx.onEvent) ctx.onEvent({ type: 'task_frame', ok: false, error: redactSecrets(err.message) });
  }
  ctx = { ...ctx, input: preparedInput };
  const simpleChat = isSimpleChat(preparedInput, { ...ctx, contextRefs: contextRefs?.refs });
  if (!simpleChat && !ctx.fast && !ctx.creationMode) {
    try {
      await require('./repo_map').ensureAsync({ workspace: ctx.workspace, project: ctx.project });
    } catch {}
  }
  if (simpleChat) return runSimpleChat(preparedInput, ctx);
  const nativeEnabled = ctx.nativeTools !== false;
  if (
    nativeEnabled &&
    typeof ctx.callModel !== 'function' &&
    typeof provider.chat === 'function' &&
    typeof provider.supportsNativeTools === 'function' &&
    provider.supportsNativeTools()
  ) {
    try {
      return await runNative(preparedInput, ctx);
    } catch (err) {
      if (err.code !== 'NATIVE_UNSUPPORTED') throw err;
    }
  }
  return runJson(preparedInput, ctx);
}

module.exports = {
  run, runJson, runNative, runSimpleChat,
  isSimpleChat, isSmallTask, maxStepsFor, fastContext, needsActionTools,
  effectiveRequest, isActionRequest, actionGate, isFollowUpText,
  buildPrompt, trimNativeMessages, capPreserveTail, olderObservationText, normalizeDecision, estimateTokens, reasoningText, scopeHistory,
  autoResumeState, clearTurnState,
  freeProfileEnabled, freeContext, isHardStopReason, isRetryableModelError, isTerminalModelError, isTransientModelError,
};
