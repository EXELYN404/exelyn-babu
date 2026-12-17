'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const STATE_DIR = process.env.EXELYN_WORKING_MEMORY_DIR
  ? path.resolve(process.env.EXELYN_WORKING_MEMORY_DIR)
  : path.join(ROOT, 'memory', 'working');
const TEST_MODE = Boolean(process.env.NODE_TEST_CONTEXT) && process.env.EXELYN_MEMORY_TEST_WRITES !== '1';

const MAX_MESSAGES = 120;
const MAX_REQUESTS = 6;
const MAX_ARTIFACTS = 12;
const MAX_COMMANDS = 8;
const MAX_DECISIONS = 4;
const MAX_EVIDENCE = 6;
const MAX_TEXT = 320;

const FILE_TOOLS = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file',
  'delete_file', 'remove_dir', 'copy_file', 'move_file', 'make_dir',
  'read_file', 'read_json', 'list_dir', 'search_files', 'replace_in_files',
]);
const SHELL_TOOLS = new Set(['run_command', 'bash', 'terminal', 'shell', 'exec', 'execute']);
const EVIDENCE_TOOLS = new Set(['web_audit', 'web_verify', 'security_scan', 'run_command', 'run_script', 'test_run', 'git_diff']);

const CONTINUATION = /^(bisa|bisakah|dapat|boleh|tolong|mohon|ubah|ubahkan|ganti|gantikan|tambah|tambahkan|kurangi|hapus|hapuskan|jadikan|lanjut|lanjutkan|terus|teruskan|sekarang|tadi|yang tadi|itu|ini|file|program|game|aplikasi|kode|script|versi|animasi|interaktif|tampilan|ui)\b/i;
// "3d" is not a continuation cue: "buatkan 3d model mug" is a new object, not an edit.
const CONTINUATION_BUAT = /^buat(?:kan)?\b.*\b(jadi|menjadi|versi|animasi|interaktif|ulang|lagi|tambahan|modifikasi)\b/i;
const QUESTION = /^(apa|apakah|bagaimana|gimana|kenapa|mengapa|jelaskan|ceritakan|what|how|why|explain|tell me)\b/i;
const QUESTION_WORD = /\b(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|siapa|mana|kapan|berapa|what|how|why|who|when|where|which)\b/i;
const QUESTION_REFERENCE = /\b(?:tadi|sebelumnya|di atas|tersebut|file|kode|program|aplikasi|project|proyek|hasil|hasilnya)\b/i;
const QUESTION_NEW_TOPIC = /\b(?:cara|contoh|langkah|tutorial|bedanya|perbedaan|pengertian|definisi|how to)\b/i;
const NEW_PROJECT = /\b(?:buat|buatkan|bikin|bikinin|scaffold|inisialisasi|init|generate|create)\s+(?:(?:a|an|the|sebuah|satu|new|baru|fresh)\s+)*(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\b/i;
const ARTIFACT = /(?:^|[\s`"'(])([\w./-]+\.(?:py|js|mjs|cjs|ts|tsx|jsx|html|css|json|md|sh|go|rs|java|c|h|cpp|rb|php|lua|sql|yml|yaml|toml|txt))(?=$|[\s`"')])/gi;

function isContinuation(text) {
  const value = String(text || '').trim();
  return Boolean(value && (CONTINUATION.test(value) || CONTINUATION_BUAT.test(value)));
}

function isQuestionOnly(text) {
  const value = String(text || '').trim();
  return Boolean(value && QUESTION_WORD.test(value) && (!QUESTION_REFERENCE.test(value) || QUESTION_NEW_TOPIC.test(value)));
}

function isNewProjectRequest(text) {
  const value = String(text || '').trim();
  if (/\b(?:project|proyek|aplikasi|app|website|web app|game|sistem|platform|tool|bot|api|library|package)\s+(?:ini|itu|tersebut)\b/i.test(value)) return false;
  return NEW_PROJECT.test(value);
}

function clean(text, max = MAX_TEXT) {
  const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function parseArgs(message) {
  const raw = message && message.content;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function fileFromArgs(args = {}) {
  return firstString(args.path, args.file, args.target, args.dest, args.destination, args.to, args.source);
}

function commandFromArgs(args = {}) {
  return firstString(args.command, args.cmd, args.script, args.shell);
}

function extractFiles(text) {
  const found = [];
  const value = String(text || '');
  let match;
  ARTIFACT.lastIndex = 0;
  while ((match = ARTIFACT.exec(value)) && found.length < 12) {
    const file = match[1].replace(/^\.\//, '');
    if (file.startsWith('http') || file.includes('node_modules/')) continue;
    if (!found.includes(file)) found.push(file);
  }
  return found;
}

function actionFor(tool) {
  if (/^write_|^append_|^prepend_|^make_dir$|^copy_|^move_/.test(tool)) return 'written';
  if (/^edit_|^replace_/.test(tool)) return 'edited';
  if (/^delete_|^remove_/.test(tool)) return 'deleted';
  if (/^read_|^list_|^search_/.test(tool)) return 'read';
  return 'mentioned';
}

function priority(action) {
  return { deleted: 5, edited: 4, written: 3, read: 2, mentioned: 1 }[action] || 0;
}

function addArtifact(map, file, action, tool, ts) {
  if (!file || file === '.' || file.startsWith('http')) return;
  const key = file.replace(/^\.\//, '');
  const previous = map.get(key);
  const nextAction = previous && priority(previous.action) > priority(action) ? previous.action : action;
  map.set(key, {
    path: key,
    action: nextAction,
    tool: previous && priority(previous.action) > priority(action) ? previous.tool : (tool || previous?.tool || ''),
    ts: ts || previous?.ts || Date.now(),
  });
}

function uniquePush(list, value, max) {
  if (!value) return;
  const index = list.findIndex((item) => item.toLowerCase() === value.toLowerCase());
  if (index !== -1) list.splice(index, 1);
  list.push(value);
  while (list.length > max) list.shift();
}

function create() {
  return {
    version: 1,
    goal: '',
    latest: '',
    continuation: false,
    requests: [],
    artifacts: [],
    commands: [],
    decisions: [],
    evidence: [],
    taskKind: '',
    newProject: false,
    constraints: [],
    acceptance: [],
    updatedAt: new Date().toISOString(),
  };
}

function lastUserIndex(messages, text) {
  const target = String(text || '').trim();
  if (!target) return -1;
  return [...messages].reverse().findIndex((message) => message && message.role === 'user' && String(message.content || '').trim() === target);
}

function lastTaskUserIndex(messages) {
  return [...messages].reverse().findIndex((message) => message && message.role === 'user' && String(message.content || '').trim() && !QUESTION.test(String(message.content || '').trim()));
}

function scopeMessages(messages, current, continuation, previous = null) {
  const all = Array.isArray(messages) ? messages.filter(Boolean) : [];
  if (!all.length) return all;
  const anchor = continuation ? String(previous?.goal || previous?.latest || '').trim() : current;
  let index = anchor ? lastUserIndex(all, anchor) : -1;
  if (index === -1 && continuation) index = lastTaskUserIndex(all);
  if (index === -1) return continuation ? all : [];
  return all.slice(all.length - index - 1);
}

function scopeHistory(messages, currentInput, state = null) {
  const continuation = Boolean(state && state.continuation && !state.newProject);
  if (!continuation) return [];
  return scopeMessages(messages, clean(currentInput, 700), true, state);
}

function derive(messages = [], currentInput = '', previous = null) {
  const state = previous && typeof previous === 'object'
    ? { ...create(), ...previous }
    : create();
  const all = (Array.isArray(messages) ? messages : []).filter(Boolean).slice(-MAX_MESSAGES);
  const current = clean(currentInput, 700);
  const questionOnly = isQuestionOnly(current);
  const continuationHint = Boolean(current && !isNewProjectRequest(current) && isContinuation(current) && !questionOnly);
  const artifacts = new Map((continuationHint ? (state.artifacts || []) : []).map((item) => [item.path, item]));
  const requests = continuationHint && Array.isArray(state.requests) ? [...state.requests] : [];
  const commands = continuationHint && Array.isArray(state.commands) ? [...state.commands] : [];
  const decisions = continuationHint && Array.isArray(state.decisions) ? [...state.decisions] : [];
  const list = current || continuationHint ? scopeMessages(all, current, continuationHint, state) : all;

  for (const message of list) {
    const role = message.role;
    const text = clean(message.content, 700);
    if (role === 'user' && text) uniquePush(requests, text, MAX_REQUESTS);
    if (role === 'assistant' && text) {
      uniquePush(decisions, text, MAX_DECISIONS);
      for (const file of extractFiles(message.content)) addArtifact(artifacts, file, 'mentioned', 'assistant', message.ts);
    }
    if (role === 'tool') {
      const args = parseArgs(message);
      const tool = String(message.name || 'tool');
      const file = fileFromArgs(args);
      if (file && FILE_TOOLS.has(tool)) addArtifact(artifacts, file, actionFor(tool), tool, message.ts);
      for (const found of extractFiles(message.content)) addArtifact(artifacts, found, actionFor(tool), tool, message.ts);
      if (SHELL_TOOLS.has(tool)) {
        const command = commandFromArgs(args);
        if (command) uniquePush(commands, clean(command, 240), MAX_COMMANDS);
      }
      if (message.result) {
        for (const found of extractFiles(message.result)) addArtifact(artifacts, found, actionFor(tool), tool, message.ts);
      }
    }
  }

  const latest = current || requests.at(-1) || '';
  if (latest) uniquePush(requests, latest, MAX_REQUESTS);
  const newProject = isNewProjectRequest(latest);
  const continuation = !newProject && isContinuation(latest) && !isQuestionOnly(latest);
  let goal = latest;
  if (continuation) {
    goal = [...requests].reverse().find((item) => item !== latest && !isContinuation(item) && !QUESTION.test(item))
      || state.goal
      || latest;
  }

  const freshTask = newProject || !continuation;
  state.goal = clean(goal, 700);
  state.latest = latest;
  state.continuation = continuation;
  state.newProject = newProject;
  state.requests = requests.slice(-MAX_REQUESTS);
  state.artifacts = [...artifacts.values()]
    .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .slice(-MAX_ARTIFACTS);
  state.commands = commands.slice(-MAX_COMMANDS);
  state.decisions = decisions.slice(-MAX_DECISIONS);
  if (freshTask) state.evidence = [];
  state.updatedAt = new Date().toISOString();
  return state;
}

function mergeObservations(state, observations = []) {
  const next = state && typeof state === 'object' ? state : create();
  const artifacts = new Map((next.artifacts || []).map((item) => [item.path, item]));
  const commands = Array.isArray(next.commands) ? [...next.commands] : [];
  const evidence = Array.isArray(next.evidence) ? [...next.evidence] : [];
  for (const item of observations) {
    if (!item || !item.tool) continue;
    const tool = String(item.tool);
    const args = item.args && typeof item.args === 'object' ? item.args : {};
    const file = fileFromArgs(args);
    if (file && FILE_TOOLS.has(tool)) addArtifact(artifacts, file, actionFor(tool), tool, Date.now());
    for (const found of extractFiles(JSON.stringify(args))) addArtifact(artifacts, found, actionFor(tool), tool, Date.now());
    if (SHELL_TOOLS.has(tool)) {
      const command = commandFromArgs(args);
      if (command) uniquePush(commands, clean(command, 240), MAX_COMMANDS);
    }
    if (EVIDENCE_TOOLS.has(tool) && item.result) uniquePush(evidence, clean(`${tool}: ${item.result}`, 280), MAX_EVIDENCE);
  }
  next.evidence = evidence.slice(-MAX_EVIDENCE);
  next.artifacts = [...artifacts.values()]
    .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .slice(-MAX_ARTIFACTS);
  next.commands = commands.slice(-MAX_COMMANDS);
  next.updatedAt = new Date().toISOString();
  return next;
}

function addAssistant(state, text) {
  const next = state && typeof state === 'object' ? state : create();
  const value = clean(text, 700);
  if (!value) return next;
  const decisions = Array.isArray(next.decisions) ? [...next.decisions] : [];
  uniquePush(decisions, value, MAX_DECISIONS);
  next.decisions = decisions;
  next.updatedAt = new Date().toISOString();
  return next;
}

function applyTaskFrame(state, frame) {
  const next = state && typeof state === 'object' ? state : create();
  if (!frame || typeof frame !== 'object') return next;
  if (frame.kind) next.taskKind = String(frame.kind);
  next.constraints = Array.isArray(frame.constraints) ? frame.constraints.map((item) => clean(item, 260)).slice(0, 10) : (next.constraints || []);
  next.acceptance = Array.isArray(frame.acceptance) ? frame.acceptance.map((item) => clean(item, 260)).slice(0, 8) : (next.acceptance || []);
  next.updatedAt = new Date().toISOString();
  return next;
}

function render(state) {
  if (!state || (!state.goal && !state.artifacts?.length && !state.commands?.length && !state.constraints?.length)) return '';
  const lines = ['## WORKING MEMORY — ACTIVE TASK'];
  if (state.goal) lines.push(`goal: ${state.goal}`);
  if (state.latest && state.latest !== state.goal) lines.push(`Latest request: ${state.latest}`);
  if (state.newProject) lines.push('Status: NEW PROJECT — previous artifacts are not evidence for this task.');
  else if (state.continuation) lines.push('Status: CONTINUATION of the previous task or artifact.');
  if (state.requests?.length) {
    lines.push('Recent user requests (verbatim, newest last):');
    for (const request of state.requests.slice(-4)) lines.push(`- ${request}`);
  }
  if (state.taskKind) lines.push(`Task kind: ${state.taskKind}`);
  const artifacts = (state.artifacts || []).filter((item) => item.path);
  if (artifacts.length) {
    lines.push('Active files/artifacts:');
    for (const item of artifacts.slice(-8)) lines.push(`- ${item.path} (${item.action}${item.tool ? ` · ${item.tool}` : ''})`);
  }
  if (state.constraints?.length) {
    lines.push('Active constraints:');
    for (const item of state.constraints.slice(0, 6)) lines.push(`- ${item}`);
  }
  if (state.acceptance?.length) {
    lines.push('Acceptance criteria:');
    for (const item of state.acceptance.slice(0, 6)) lines.push(`- ${item}`);
  }
  if (state.evidence?.length) {
    lines.push('Latest verification evidence:');
    for (const item of state.evidence.slice(-4)) lines.push(`- ${item}`);
  }
  if (state.commands?.length) {
    lines.push('Recent commands:');
    for (const command of state.commands.slice(-4)) lines.push(`- ${command}`);
  }
  if (state.decisions?.length) {
    lines.push('Latest decisions/results:');
    for (const decision of state.decisions.slice(-2)) lines.push(`- ${decision}`);
  }
  lines.push(
    'CONTINUITY RULES:',
    '- The latest request changes the artifact above; it is not permission to switch topics.',
    '- Read the active file before editing it; preserve existing behavior the user did not ask to change.',
    '- Do not create a new file, project, or object when the user only asks for a variation, fix, or extra mode.',
    '- If the user intent is ambiguous, name the target file you chose and continue on that file.'
  );
  return lines.join('\n');
}

function keyFor(workspace) {
  const base = path.resolve(workspace || ROOT);
  return crypto.createHash('sha1').update(base).digest('hex').slice(0, 12);
}

function load(workspace) {
  try {
    const file = path.join(STATE_DIR, `${keyFor(workspace)}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function hydrate(session, workspace) {
  const disk = load(workspace);
  const current = session && session.workingMemory;
  if (!current || (!current.goal && !current.artifacts?.length && !current.requests?.length)) {
    if (disk && (disk.goal || disk.artifacts?.length || disk.requests?.length)) {
      if (session) session.workingMemory = disk;
      return disk;
    }
  }
  return current || disk || null;
}

function save(state, workspace) {
  if (!state || typeof state !== 'object' || TEST_MODE) return false;
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const file = path.join(STATE_DIR, `${keyFor(workspace)}.json`);
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  STATE_DIR,
  create,
  derive,
  mergeObservations,
  addAssistant,
  applyTaskFrame,
  render,
  load,
  hydrate,
  save,
  isContinuation,
  isQuestionOnly,
  isNewProjectRequest,
  scopeHistory,
};
