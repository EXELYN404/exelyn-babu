'use strict';

const MUTATION = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file',
  'delete_file', 'undo_edit', 'apply_patch', 'insert_file', 'multi_edit', 'replace_in_files', 'copy_file', 'move_file', 'make_dir',
]);
const VERIFY = new Set([
  'verify', 'test_run', 'web_audit', 'web_verify', 'security_scan', 'lsp',
]);
const SOURCE = new Set([
  'web_search', 'fetch_url', 'browser_open', 'browser_snapshot', 'browser_text',
  'browser_click', 'browser_fill_and_submit', 'browser_back', 'browser_type', 'browser_eval',
]);
const READ = new Set([
  'read_file', 'read_json', 'list_files', 'list_dir', 'search_files', 'search_content',
  'repo_map', 'symbol_search', 'semantic_search', 'find_references', 'impact',
]);
const VERIFY_COMMAND = /\b(?:test|tests|spec|lint|typecheck|tsc|build|compile|check|audit|verify|verifikasi)\b/i;
const SCRIPT_RUN = /(?:^|[\s;&|])(?:node|python3?|ruby|php|bash|sh|deno|bun)\s+(?:--check\s+)?[^\s]+\.(?:js|mjs|cjs|py|rb|php|sh)\b/i;
const MUTATING_COMMAND = /(^|[;&|])\s*(rm|mv|cp|install|touch|mkdir|rmdir|chmod|chown|sed\s+-i|perl\s+-i|tee|truncate|dd|git\s+(add|commit|push|apply|checkout|restore|reset|clean|rm|mv))\b|>>?\s*\S/;
const SUCCESS_CLAIM = /\b(?:lulus|passed?|passing|verified|terverifikasi|berhasil|sukses|success|selesai|done|fixed|siap)\b/i;
const FAILURE_CLAIM = /\b(?:gagal|failed?|error|blocked|tidak bisa|belum|bukan)\b/i;

const MAX_ENTRIES = 40;
const MAX_SUMMARY = 360;

function clean(value, max = MAX_SUMMARY) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function create() {
  return {
    version: 1,
    seq: 0,
    entries: [],
    lastMutation: null,
    lastVerification: null,
    lastSource: null,
    lastWebAudit: null,
    lastWebVerify: null,
    updatedAt: new Date().toISOString(),
  };
}

function classify(tool, args = {}) {
  const name = String(tool || '');
  if (MUTATION.has(name)) return 'mutation';
  if (VERIFY.has(name)) return name.startsWith('web_') ? 'web' : 'verify';
  if (name === 'run_command' || name === 'run_script' || name === 'shell_session' || name === 'bash' || name === 'terminal') {
    const command = String(args.command || args.cmd || args.script || args.shell || '');
    if (VERIFY_COMMAND.test(command) || SCRIPT_RUN.test(command)) return 'verify';
    return MUTATING_COMMAND.test(command) ? 'mutation' : 'execute';
  }
  if (SOURCE.has(name)) return 'source';
  if (READ.has(name)) return 'read';
  return 'other';
}

function failed(result) {
  return /^(?:ERROR|REJECTED|FAIL|FAILED|Verification failed):/i.test(String(result || '').trim());
}

function mutates(tool, args = {}) {
  if (MUTATION.has(String(tool || ''))) return true;
  const name = String(tool || '');
  if (name === 'run_command' || name === 'run_script' || name === 'shell_session' || name === 'bash' || name === 'terminal') {
    return MUTATING_COMMAND.test(String(args.command || args.cmd || args.script || args.shell || ''));
  }
  return false;
}

function entryFor(observation, kind) {
  const args = observation.args && typeof observation.args === 'object' ? observation.args : {};
  const result = String(observation.result || '');
  const ok = observation.ok == null ? !failed(result) : observation.ok !== false;
  return {
    tool: String(observation.tool || ''),
    kind,
    mutation: mutates(observation.tool, args),
    ok,
    step: Number(observation.step) || 0,
    at: Date.now(),
    path: clean(args.path || args.file || args.target || '', 180),
    command: clean(args.command || args.cmd || '', 240),
    summary: clean(result, MAX_SUMMARY),
  };
}

function record(ledger, observation) {
  const next = ledger && typeof ledger === 'object' ? ledger : create();
  if (!observation || !observation.tool) return next;
  const kind = classify(observation.tool, observation.args || {});
  if (kind === 'other') return next;
  next.seq = Number(next.seq || 0) + 1;
  const entry = entryFor(observation, kind);
  entry.seq = next.seq;
  next.entries.push(entry);
  while (next.entries.length > MAX_ENTRIES) next.entries.shift();
  if (kind === 'mutation' || entry.mutation) next.lastMutation = entry;
  if (kind === 'verify' || (kind === 'web' && (entry.tool === 'web_audit' || entry.tool === 'web_verify'))) next.lastVerification = entry;
  if (kind === 'source') next.lastSource = entry;
  if (kind === 'web' && entry.tool === 'web_audit') next.lastWebAudit = entry;
  if (kind === 'web' && entry.tool === 'web_verify') next.lastWebVerify = entry;
  next.updatedAt = new Date().toISOString();
  return next;
}

function derive(observations = []) {
  const ledger = create();
  for (const observation of observations) record(ledger, observation);
  return ledger;
}

function latest(ledger, kind) {
  const entries = ledger?.entries || [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].kind === kind) return entries[index];
  }
  return null;
}

function required(state, ctx = {}) {
  const frame = state?.taskFrame || ctx.taskFrame || {};
  const ledger = state?.evidenceLedger || derive(state?.observations || []);
  const missing = [];
  const requireVerification = ctx.requireEvidence === true
    || Boolean(ctx.verifyCommand)
    || Boolean(ctx.creationMode || frame.creation)
    || (frame.kind === 'web-build' && ctx.webGate !== false)
    || (frame.kind === 'coding' && frame.complexity === 'high' && ctx.codingGate !== false);
  if (requireVerification) {
    const mutation = ledger.lastMutation;
    const verification = ledger.lastVerification;
    if (!mutation && (ctx.creationMode || frame.creation)) {
      missing.push('file changes for the requested creation task (write_file/edit_file)');
    }
    if (mutation && mutation.ok && (!verification || (verification.seq || 0) < (mutation.seq || 0) || !verification.ok)) {
      missing.push('verifikasi after perubahan terakhir (test/build/audit)');
    }
  }
  if (frame.kind === 'web-build' && ctx.webGate !== false) {
    if (!ledger.lastWebAudit && !ledger.lastWebVerify) missing.push('web_audit or web_verify');
    const audit = ledger.lastWebAudit;
    if (audit && !audit.ok) missing.push('perbaiki finding high from web_audit lalu audit repeat');
  }
  if (frame.kind === 'research' && ctx.requireSources === true && !ledger.lastSource) {
    missing.push('sources that were actually opened (web_search/fetch_url)');
  }
  return [...new Set(missing)];
}

function contradictions(state, answer = '') {
  const ledger = state?.evidenceLedger || derive(state?.observations || []);
  const text = String(answer || '');
  const claimsSuccess = SUCCESS_CLAIM.test(text) && !FAILURE_CLAIM.test(text);
  const issues = [];
  const verification = ledger.lastVerification;
  const audit = ledger.lastWebAudit;
  const webVerify = ledger.lastWebVerify;
  if (claimsSuccess && verification && !verification.ok) {
    issues.push(`the answer claims success, but the latest verification failed: ${verification.command || verification.tool}`);
  }
  if (claimsSuccess && audit && !audit.ok) {
    issues.push('jawaban mengklaim succeeded, but web_audit terakhir still menemukan problem high');
  }
  if (claimsSuccess && webVerify && !webVerify.ok) {
    issues.push('the answer claims success, but the latest web_verify still failed');
  }
  const renderClaim = /\b(?:390|768|1440|viewport|console\s*error|horizontal overflow|rendered|render)\b/i.test(text);
  if (claimsSuccess && renderClaim && !webVerify) {
    issues.push('the answer claims rendered/viewport verification, but no web_verify evidence exists');
  }
  const mutation = ledger.lastMutation;
  if (claimsSuccess && mutation && mutation.ok && verification && verification.ok && (mutation.seq || 0) > (verification.seq || 0)) {
    issues.push('the latest change happened after verification; run verification again before claiming completion');
  }
  if (claimsSuccess && mutation && !mutation.ok) {
    issues.push(`the latest change failed: ${mutation.tool}`);
  }
  return [...new Set(issues)];
}

function gate(state, ctx = {}, answer = '') {
  if (ctx.planOnly || ctx.evidenceGate === false) return { ok: true };
  const issues = contradictions(state, answer);
  const missing = required(state, ctx);
  if (!issues.length && !missing.length) return { ok: true };
  return {
    ok: false,
    kind: 'evidence',
    message: [
      'EVIDENCE GATE: the claim is not supported by consistent evidence.',
      ...issues.map((item) => `- ${item}`),
      ...missing.map((item) => `- missing: ${item}`),
      'Fix it or run the required verification, then repeat the final answer.',
    ].join('\n'),
    contradictions: issues,
    missing,
  };
}

function render(ledger, limit = 8) {
  const current = ledger && typeof ledger === 'object' ? ledger : create();
  const entries = (current.entries || []).slice(-limit);
  if (!entries.length) return '';
  const lines = ['## EVIDENCE LEDGER'];
  for (const entry of entries) {
    const status = entry.ok ? 'ok' : 'failed';
    const target = entry.path || entry.command || '';
    lines.push(`- [${status}] ${entry.tool}${target ? ` ${target}` : ''}: ${clean(entry.summary, 180)}`);
  }
  return lines.join('\n');
}

module.exports = {
  create,
  classify,
  failed,
  mutates,
  record,
  derive,
  latest,
  required,
  contradictions,
  gate,
  render,
  MUTATION,
  VERIFY,
  SOURCE,
  READ,
};
