'use strict';

const path = require('path');
const provider = require('../provider/router');
const modelRouter = require('./model_router');

const DESTRUCTIVE = /(?:^|\s)(?:rm\s+-rf\s+\/(?:\s|$)|rm\s+-rf\s+~|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|mkfs(?:\.|\s)|dd\s+if=|shutdown\b|reboot\b|chmod\s+-R\s+777\s+\/|curl[^|]*\|\s*(?:sh|bash)|wget[^|]*\|\s*(?:sh|bash))/i;
const WORKSPACE_WIPE = /(?:^|[;&|]\s*)rm\s+(?:-[a-zA-Z]+\s+)*(?:--\s+)?(?:\.|\*|\.\/\*|\$PWD|\$\{PWD\}|\/workspace(?:\/\*)?)(?:\s|$)|(?:^|[;&|]\s*)find\s+\.(?:\s+[^;&|]*)?\s+-delete(?:\s|$)/i;
const SECRET = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*['"][^'"]{16,}['"]/i;

function heuristic(state = {}, action = '', args = {}) {
  const name = String(action || '');
  const command = String(args.command || args.cmd || args.script || '');
  if (name === 'run_command' || name === 'run_script' || name === 'bash' || name === 'shell') {
    if (DESTRUCTIVE.test(command) || WORKSPACE_WIPE.test(command)) {
      return { ok: false, kind: 'action_critic', reason: `refusing destructive command: ${command.slice(0, 240)}` };
    }
  }
  if (['write_file', 'edit_file', 'append_file', 'prepend_file', 'apply_patch', 'multi_edit'].includes(name)) {
    const content = String(args.content || args.new_text || args.text || '');
    if (SECRET.test(content)) {
      return { ok: false, kind: 'action_critic', reason: 'refusing to write a private key or hardcoded credential' };
    }
  }
  const target = args.path || args.file || args.to;
  if (target && ['write_file', 'edit_file', 'append_file', 'prepend_file', 'delete_file'].includes(name)) {
    const root = path.resolve(state.workspace || args.workspace || process.env.EXELYN_WORKSPACE || process.cwd());
    const absolute = path.resolve(root, String(target));
    if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
      return { ok: false, kind: 'action_critic', reason: `refusing to write outside the workspace: ${target}` };
    }
  }
  if (name === 'delete_file' && /(?:^|\/)\.git(?:\/|$)/.test(String(target || ''))) {
    return { ok: false, kind: 'action_critic', reason: 'refusing to delete git metadata' };
  }
  return { ok: true, kind: 'action_critic', state };
}

function parseDecision(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    if (typeof value.ok !== 'boolean') return null;
    return { ok: value.ok, reason: String(value.reason || '').slice(0, 800) };
  } catch {
    return null;
  }
}

async function review(state = {}, action = '', args = {}, ctx = {}) {
  if (ctx.actionCritic === false || process.env.EXELYN_ACTION_CRITIC === '0') return { ok: true, kind: 'action_critic', skipped: true };
  const base = heuristic({ ...state, workspace: ctx.workspace || state.workspace }, action, args);
  if (!base.ok) return base;
  const useLlm = ctx.actionCritic === 'llm' || process.env.EXELYN_ACTION_CRITIC_LLM === '1';
  if (!useLlm || !provider.hasAnyProvider()) return base;
  const prompt = [
    'You are an action critic for a coding agent. Decide whether the proposed tool call is safe and appropriate for the task.',
    'Return JSON only: {"ok":true|false,"reason":"short reason"}',
    'Block destructive commands, writes outside the workspace, credential exposure, and actions that clearly contradict the task.',
    `TASK:\n${String(state.input || '').slice(0, 3000)}`,
    `RECENT STEPS:\n${(state.steps || []).slice(-8).map((step) => `${step.role} [${step.status}] ${String(step.summary || '').slice(0, 180)}`).join('\n') || '(none)'}`,
    `PROPOSED ACTION:\n${action} ${JSON.stringify(args).slice(0, 4000)}`,
  ].join('\n\n');
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('action critic timeout')), Number(process.env.EXELYN_ACTION_CRITIC_TIMEOUT_MS) || 5000);
      timer.unref?.();
    });
    const raw = await Promise.race([
      provider.call(prompt, {
        systemPrompt: 'You are a strict action critic. Reply with valid JSON only.',
        role: 'checker',
        model: modelRouter.reviewModel(ctx),
        maxTokens: 220,
        temperature: 0,
      }),
      timeout,
    ]);
    const parsed = parseDecision(raw);
    if (parsed && parsed.ok === false) return { ...parsed, kind: 'action_critic' };
  } catch {
    return base;
  } finally {
    if (timer) clearTimeout(timer);
  }
  return base;
}

module.exports = { heuristic, review, parseDecision, DESTRUCTIVE, WORKSPACE_WIPE, SECRET };
